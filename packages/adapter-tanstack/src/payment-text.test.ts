// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import { type AuthIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// What the payer sees at the provider (docs/design/payments.md §3.1): the generated module, run
// over rows as Drizzle gives them.
type Row = Record<string, unknown>;
const file = "format";
const format = await import(`../templates/src/kit/${file}.ts`);
function texts(models: string, payments: string, rows: Record<string, Row[]> = {}) {
  const read = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Paying, currency: EUR }\nmodels:\n${models}payments:\n${payments}pages: { fees: { crud: Fee } }\n`,
  });
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  if (!read.ir) throw new Error("no spec");
  const signedOut = { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" };
  const auth = validateAuth(signedOut, read.ir).auth as AuthIR;
  const files = generateApp(read.ir, { smithableVersion: "0.0.0", auth, paymentProvider: "fake" });
  const file = (path: string) => files.find((f) => f.path === `src/generated/${path}`)?.content;
  const bare = (code: string) =>
    stripTypeScriptTypes(code)
      .replace(/^import .*;$/gm, "")
      .replace(/^export /gm, "");
  const code = file("payments.text.server.ts") ?? "";
  const names = [...code.matchAll(/from "\.\/(.*\.name)"/g)].map((m) => file(`${m[1]}.ts`) ?? "");
  const asked: string[] = [];
  const query = Object.fromEntries(
    Object.entries(rows).map(([table, all]) => [
      table,
      {
        findFirst: ({ where }: { where: (t: Row, o: Row) => (row: Row) => boolean }) => ({
          sync: () => {
            asked.push(table);
            return all.find(
              where({ id: "id" }, { eq: (_: unknown, id: unknown) => (r: Row) => r.id === id }),
            );
          },
        }),
      },
    ]),
  );
  const describe = new Function(
    "db",
    "format",
    `const { formatValue, isEmpty, nameOf, titleOf } = format;\nconst app = { currency: "EUR", timeZone: "Europe/Mariehamn" };\n${names.map(bare).join("\n")}\n${bare(code)}\nreturn describePayment;`,
  )({ query }, format) as Record<string, (row: Row, tx?: unknown) => string>;
  return { describe, code, asked, query };
}

const FEE = "  Fee: { fields: { name: string!, amount: { type: money!, min: 1, max: 10000 } } }\n";
const pay = (on: string, description?: string) =>
  `  one: { on: ${on}, when: created, amount: amount${description === undefined ? "" : `, description: ${JSON.stringify(description)}`} }\n`;

test("a reference shows its record's title, and what names it one by one", () => {
  const { describe, asked, query } = texts(
    `${FEE}  Fund: { trash: true, namedBy: [title, goal, lead], fields: { title: string!, goal: money, lead: Fee } }
  Gift: { fields: { fund: Fund!, amount: { type: money!, min: 1, max: 10000 } } }
`,
    pay("Gift", "{fund.title} ({fund.goal}, {fund.lead}): {amount}"),
    {
      gifts: [
        { id: 1, fund: { id: 5, title: "Roof", deletedAt: null } },
        { id: 2, fund: { id: 6, title: "Old", deletedAt: new Date() } },
      ],
      funds: [
        { id: 5, title: "Roof", goal: 250000, lead: { id: 9, name: "Ann" }, deletedAt: null },
        { id: 6, title: "Old", goal: 100, lead: null, deletedAt: new Date() },
      ],
    },
  );
  expect(describe.one?.({ id: 1, fundId: 5, amount: 2500 })).toBe("Roof (€2,500.00, Ann): €25.00");
  // One in the trash tells the payer nothing.
  expect(describe.one?.({ id: 2, fundId: 6, amount: 100 })).toBe(" (, ): €1.00");
  // Read in the transaction it is given, and each record once.
  asked.length = 0;
  expect(describe.one?.({ id: 1, fundId: 5, amount: 1 }, { query })).toContain("Roof");
  expect(asked).toEqual(["gifts", "funds"]);
});

test("{title} and no text show the record's name, one made of parts included", () => {
  const models = `${FEE}  Gift: { fields: { giver: string!, town: string!, amount: { type: money!, min: 1, max: 10000 } }, namedBy: [giver, town] }
`;
  const rows = { gifts: [{ id: 1, giver: "Ann", town: "Mariehamn" }] };
  for (const said of ["{title}", undefined])
    expect(texts(models, pay("Gift", said), rows).describe.one?.({ id: 1 })).toBe(
      "Ann · Mariehamn",
    );
  for (const said of ["{title}", undefined])
    expect(texts(FEE, pay("Fee", said)).describe.one?.({ id: 1, name: "Entry" })).toBe("Entry");
});

test("a text is shown as written, its placeholders filled", () => {
  const written = "`A` \\\\ costs $";
  const { describe, code } = texts(FEE, pay("Fee", written));
  expect(describe.one?.({ id: 1 })).toBe(written);
  // Nothing is read, so nothing is named that goes unused.
  expect(code).toContain("one: () =>");
  expect(code).toContain('import type { db } from "#/db";');
  expect(texts(FEE, pay("Fee", `${written}{ name }`)).describe.one?.({ name: "Entry" })).toBe(
    `${written}Entry`,
  );
});

test("a value reads as its page shows it, and an empty one as nothing", () => {
  const { describe } = texts(
    `${FEE}  Gift: { fields: { kind: { type: oneTime | monthly }, on: date, at: datetime, thanks: bool, seats: int, year: { type: int, numberFormat: plain }, amount: { type: money!, min: 1, max: 10000 } } }
`,
    pay("Gift", "{kind}|{on}|{at}|{thanks}|{seats}|{year}|{amount}"),
  );
  const gift = { id: 1, kind: "oneTime", on: "2026-11-05", at: new Date("2026-11-05T10:00:00Z") };
  expect(
    describe.one?.({ ...gift, thanks: true, seats: 1200, year: 2026, amount: 123450 }).split("|"),
  ).toEqual(["One time", "5 Nov 2026", "5 Nov 2026, 12:00", "Yes", "1,200", "2026", "€1,234.50"]);
  expect(describe.one?.({ id: 1, amount: 100 })).toBe("||||||€1.00");
});
