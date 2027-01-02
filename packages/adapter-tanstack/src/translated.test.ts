// biome-ignore lint/correctness/noNodejsModules: the test runs the generated server module on Node
import { stripTypeScriptTypes } from "node:module";
import {
  type AuthIR,
  type ContentIR,
  emptyContent,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

function build(text: string, content: ContentIR) {
  const spec = validateSpec({ path: "smithable.yml", text });
  if (!spec.ir) throw new Error(JSON.stringify(spec.diagnostics));
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: {} }\n",
    },
    spec.ir,
  ).auth as AuthIR;
  return generateApp(spec.ir, { auth, content, smithableVersion: "0.0.0" });
}

const spec = `smithable: 0.1
app: { name: Gifts }
models:
  Fund:
    fields: { name: string!, kind: local | global, gifts: 'Gift[]' }
  Gift:
    fields: { name: string!, email: email!, fund: Fund!, amount: money!, receipt: file, photo: picture }
actions:
  give: { on: Fund, add: { Gift: { name: , email: , amount: } } }
pages:
  funds: { crud: Fund, actions: [give] }
  gifts: { crud: Gift, search: [name], filters: [fund.kind], sortable: [name, amount, createdAt] }
  overview:
    dashboard:
      raised: { sum: Gift.amount }
      latest: { list: Gift }
  privacy: { legal: privacy }
`;

test("every marked label in a page or action is read in the current language", () => {
  const files = build(spec, {
    ...emptyContent(),
    languages: ["sv"],
    models: {
      Gift: {
        label: "MARKgift",
        pluralLabel: "MARKgifts",
        fields: { name: { label: "MARKname" }, fund: { label: "MARKfund" } },
      },
      Fund: { fields: { kind: { label: "MARKkind" }, gifts: { label: "MARKlist" } } },
    },
    pages: {
      overview: { sections: { raised: { label: "MARKraised" }, latest: { label: "MARKlatest" } } },
    },
  });
  const pages = files.filter(
    (f) => f.path.startsWith("src/routes/") || f.path === "src/generated/actions/give.ts",
  );
  const seen = new Set<string>();
  for (const { path, content } of pages) {
    // The generator also puts a model's name in explanatory comments.
    const code = content
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\btx\("(mark\w+)"\)/gi, (_, name: string) => {
        seen.add(name.toLowerCase());
        return "";
      });
    expect(code.match(/mark(?:gifts?|name|fund|kind|list|raised|latest)\b/gi), path).toBeNull();
  }
  expect(seen).toEqual(
    new Set([
      "markgift",
      "markgifts",
      "markname",
      "markfund",
      "markkind",
      "marklist",
      "markraised",
      "marklatest",
    ]),
  );
  expect(pages.find((f) => f.path.endsWith("/give.ts"))?.content).toContain(
    "get fields() { return [",
  );
});

test("a Swedish app uses its own words for lists and failed uploads", () => {
  const files = build(spec, { ...emptyContent(), language: "sv" });
  const code = files.map((f) => f.content.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "")).join("\n");
  expect(
    code.match(
      /A to Z|oldest first|low to high|Search by name|match the search and filters|The request is larger than|The source image could not be decoded/g,
    ),
  ).toBeNull();
  expect(code).toContain("w.searchBy(");
  expect(code).toContain("w.noneMatchFilters(");
  for (const [file, word] of [
    ["FileInput", "fileTooLarge"],
    ["PictureInput", "pictureTooLarge"],
  ]) {
    const input = files.find((f) => f.path === `src/kit/${file}.tsx`)?.content;
    expect(input).toContain(`if (response.status === 413) throw new Error(w.${word})`);
  }
});

test("a visitor's message follows the page and each administrator's follows their own language", async () => {
  const files = build(
    `smithable: 0.1
app: { name: Gifts }
models:
  Gift: { fields: { name: string!, email: email! } }
pages:
  gifts: { crud: Gift }
outgoing:
  thanks: { when: Gift created, to: mail, recipient: email }
  notice: { when: Gift created, to: mail, recipient: admin }
`,
    {
      ...emptyContent(),
      languages: ["sv"],
      outgoing: {
        thanks: { subject: "Thanks {name}", text: "Welcome {name}" },
        notice: { subject: "New gift from {name}", text: "Read it" },
      },
      translations: {
        sv: {
          ...emptyContent(),
          language: "sv",
          outgoing: {
            thanks: { subject: "Tack {name}", text: "Välkommen {name}" },
            notice: { subject: "Ny gåva från {name}", text: "Läs den" },
          },
        },
      },
    },
  );
  const source = files.find((f) => f.path === "src/generated/outgoing.server.ts")?.content ?? "";
  const kit = (name: string) => import(`../templates/src/kit/${name}.ts` as string);
  const { language } = await kit("words");
  const { speaking } = await kit("language.server");
  const sent: string[][] = [];
  const imports = {
    ...(await kit("outgoing")),
    language,
    speaking,
    translate: (s: string) => s,
    schema: { user: {} },
    eq: () => true,
    app: {},
    formatValue: (_: unknown, v: string) => v,
    shownFields: () => [],
    roleMail: (people: unknown[]) => people,
    queueMail: (
      _: unknown,
      _viewer: unknown,
      message: { subject: string; text: string },
      to: { email: string }[],
    ) => {
      for (const person of to) sent.push([person.email, language(), message.subject, message.text]);
    },
  };
  const code = stripTypeScriptTypes(source)
    .replace(/^import [^;]*;$/gm, "")
    .replace(/^export /gm, "");
  const outgoing = new Function(...Object.keys(imports), `${code}\nreturn outgoing;`)(
    ...Object.values(imports),
  );
  const people = [
    { id: "1", email: "a@example.test", language: null, role: "admin" },
    { id: "2", email: "b@example.test", language: "sv", role: "admin" },
  ];
  const db = {
    select: () => db,
    from: () => db,
    where: () => db,
    all: () => people,
    get: () => undefined,
  };
  speaking("sv", () =>
    outgoing(db, null, "Gift", "created", { id: 1, name: "Kim", email: "k@example.test" }),
  );
  expect(sent).toEqual([
    ["k@example.test", "sv", "Tack Kim", "Välkommen Kim"],
    ["a@example.test", "en", "New gift from Kim", "Read it"],
    ["b@example.test", "sv", "Ny gåva från Kim", "Läs den"],
  ]);
  expect(language()).toBe("en");
});
