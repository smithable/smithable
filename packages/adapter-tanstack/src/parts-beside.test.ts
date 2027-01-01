// biome-ignore lint/correctness/noNodejsModules: the test reads the fixture typecheck-app.sh generates.
import { readFileSync } from "node:fs";
import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { describe, expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { PAGE_GENERATORS } from "./pages/index.js";

// Records sections beside a page's own section (docs/design/page-sections.md §2): every page kind
// that takes parts draws them, loaded by its route before the page (T5880).

// The app scripts/typecheck-app.sh type-checks: one page of every kind, each with a list of
// people and a calendar of visits beside its own part.
const fixture = (file: string) =>
  readFileSync(new URL(`../../../scripts/fixtures/parts-beside/${file}`, import.meta.url), "utf8");
const SPEC = fixture("smithable.yml");
const KINDS = [...SPEC.matchAll(/^ {2}(\w+)page:$/gm)].map((m) => m[1] as string);

const read = validateSpec({ path: "smithable.yml", text: SPEC });
const auth = validateAuth(
  { path: "smithable.auth.yml", text: fixture("smithable.auth.yml") },
  read.ir as SpecIR,
).auth as AuthIR;
const files = () => generateApp(read.ir as SpecIR, { smithableVersion: "0.0.0", auth });

describe("records beside a page's own section", () => {
  test("the spec has every kind that takes parts, and no warning", () => {
    expect([...KINDS].sort()).toEqual(
      Object.keys(PAGE_GENERATORS)
        .filter((k) => k !== "landing" && k !== "sections")
        .sort(),
    );
    expect(read.diagnostics).toEqual([]);
  });

  test.each(KINDS)("a %s page loads and draws them", (kind) => {
    const all = files();
    const route = all.find((f) => f.path === `src/routes/${kind}page/index.tsx`)?.content;
    const parts = all.find((f) => f.path.endsWith(`-${kind}page-parts.tsx`))?.content;
    expect(route).toContain("parts: await loadParts(search)");
    // One check of the address, the parts' keys in it.
    expect(route?.match(/\n {2}validateSearch:/g)).toHaveLength(1);
    expect(route).toMatch(
      /validateSearch: (partsSearch|\(s: Search\) => optional\(\{\s*\.\.\.partsSearch\(s\))/,
    );
    expect(route).toContain("<PartsAfter />");
    expect(parts).toContain('"team": await personData.list(');
    expect(parts).toContain(".catch(unlessRefused)");
    const named = `${kind.slice(0, 1).toUpperCase()}${kind.slice(1)}pageDiaryRange`;
    expect(parts).toContain(`get${named}(`);
    expect(parts).toContain("<Calendar");
    // Its range too is left out where the viewer may not read it, never the page's error.
    expect(parts).toContain("if (!rows) return null");
    expect(parts).toContain('search["diary.week"]');
    expect(parts).toContain("const search = useSearch(");
  });

  test("a kind's route keeps the check of its own address, whatever its shape", () => {
    const all = files();
    for (const [page, own] of [
      ["finder", "q: text(s.q)"],
      ["periods", "period: text(s.period)"],
    ]) {
      const route = all.find((f) => f.path === `src/routes/${page}/index.tsx`)?.content;
      expect(route?.match(/\n {2}validateSearch:/g)).toHaveLength(1);
      expect(route).toContain("...partsSearch(s)");
      expect(route).toContain(own);
      expect(route).toContain("parts: await loadParts(search)");
    }
    // The filtered list reads its filters without the parts' keys.
    const list = all.find((f) => f.path === "src/routes/finder/index.tsx")?.content;
    expect(list).toContain("...values } = pageSearch(Route.useSearch());");
    expect(list).toContain("=> pageSearch(search),");
  });

  test("a part of your own with a load file is loaded the same way", () => {
    const ir = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Loans }
models:
  Rate: { fields: { percent: decimal! } }
pages:
  rates:
    crud: Rate
    sections:
      repayment: { custom: RepaymentChart }
`,
    }).ir as SpecIR;
    const open = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [rates], read: [Rate] }\n",
      },
      ir,
    ).auth as AuthIR;
    const made = generateApp(ir, {
      smithableVersion: "0.0.0",
      auth: open,
      sectionLoads: ["RepaymentChart"],
    }).find((f) => f.path === "src/routes/rates/-rates-parts.tsx")?.content;
    expect(made).toContain("data: await loadRepaymentChart(caller)");
    expect(made).toContain('data={data["repayment"].data}');
    expect(made).toContain("export async function loadParts()");
  });
});

// A kind's own navigation keeps what its parts hold in the address, and drops an unknown key as
// before. The generated navigations and the parts' check of their keys are run as written.
describe("a page's own navigation beside a calendar part", () => {
  const params = "../templates/src/kit/params.ts";
  const address = { "diary.week": "2026-W41", week: "4", page: 3, stray: "x" };
  const input = "../templates/src/kit/page-input.ts";

  const run = async (page: string, found: RegExp) => {
    const { count, optional, shaped } = await import(params);
    const all = files();
    const route = all.find((f) => f.path === `src/routes/${page}/index.tsx`)?.content ?? "";
    const parts = all.find((f) => f.path.endsWith(`-${page}-parts.tsx`))?.content ?? "";
    const [, check = ""] =
      /export const partsSearch = \(s: Search\) => (optional\(\{[\s\S]*?\}\));/.exec(parts) ?? [];
    // What the page's own sections are asked, where it has any.
    const [, asks = "{}"] =
      /const asked = \(s: Search\) => (optional\(\{[\s\S]*?\}\));/.exec(parts) ?? [];
    const { askedWhole } = await import(input);
    const partsSearch = new Function(
      "optional",
      "shaped",
      "count",
      "askedWhole",
      "s",
      `const asked = (s) => (${asks}); return ${check};`,
    ).bind(null, optional, shaped, count, askedWhole);
    const [, written = ""] = found.exec(route) ?? [];
    return new Function("partsSearch", "next", "text", "prev", `return (${written})(prev);`)(
      partsSearch,
      { period: "thisWeek" },
      "oak",
      address,
    );
  };

  test("a list's search keeps the calendar's week, and drops the page and an unknown key", async () => {
    expect(await run("crudpage", /onSearch=.*?search: (.*?), replace/)).toEqual({
      "diary.week": "2026-W41",
      q: "oak",
    });
  });

  test("a list's paging keeps the calendar's week", async () => {
    expect(
      await run("crudpage", /paging=.*?search: (\(prev\) => \(.*?\)) \}\) \}\}/),
    ).toMatchObject({
      "diary.week": "2026-W41",
    });
  });

  test("a dashboard's period keeps the calendar's week, what a section is asked, and no more", async () => {
    expect(await run("periods", /onChange=\{\(next\).*?search: (.*?) \}\)\}/)).toEqual({
      "diary.week": "2026-W41",
      week: 4,
      period: "thisWeek",
    });
  });

  // The calendar page hands the kit's move to the router, which gives it the address in force.
  test("a calendar page's period keeps the part's week", () => {
    const route = files().find((f) => f.path === "src/routes/calendarpage/index.tsx")?.content;
    expect(route).toMatch(/\(next, replace\) => navigate\(\{ to: "\/calendarpage", search: next, /);
    const kit = readFileSync(new URL("../templates/src/kit/Calendar.tsx", import.meta.url), "utf8");
    const [, move = ""] =
      /const go = .*\n\s*onNavigate\((\(now\) => \{[\s\S]*?\n {4}\})\);/.exec(kit) ?? [];
    const moved = new Function("to", `return ${move};`)({ week: "2026-W50" });
    expect(moved({ week: "2026-W49", "diary.week": "2026-W41" })).toEqual({
      week: "2026-W50",
      "diary.week": "2026-W41",
    });
  });
});
