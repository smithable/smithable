// What a page or section of your own can be asked in its address (`input`): one check for the
// route and the server, the types its code writes against, and names that meet nothing else's.
import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { surfaceOf } from "./surface.js";

const HEAD = `smithable: 0.1
app: { name: Loans }
models:
  Visit: { fields: { title: string!, on: date, kind: first | second, hour: datetime } }
  Post: { fields: { title: string!, body: markdown!, day: date! } }
  Dish: { fields: { name: string!, price: money!, lines: "Line[]" } }
  Order: { fields: { name: string!, lines: "Line[]", number: { type: int!, sequence: true } } }
  Line: { fields: { order: Order!, dish: Dish!, quantity: int!, unitPrice: money! } }
pages:
`;
const read = (pages: string) => validateSpec({ path: "smithable.yml", text: HEAD + pages });

function app(pages: string, loads: { pageLoads?: string[]; sectionLoads?: string[] } = {}) {
  const { ir, diagnostics } = read(pages);
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { admin: {}, staff: {} }
defaultRole: staff
`,
    },
    ir as SpecIR,
  ).auth as AuthIR;
  const files = generateApp(ir as SpecIR, { auth, smithableVersion: "0.0.0", ...loads });
  return (path: string) => files.find((f) => f.path === path)?.content;
}

const PLANNER =
  "  planner: { custom: Planner, input: { day: date, search: string, status: open | closed, people: int } }\n";

test("a page is asked in its address, checked once for its route and its server function", () => {
  const at = app(PLANNER, { pageLoads: ["Planner"] });
  const route = at("src/routes/planner/index.tsx") ?? "";
  expect(route).toContain("day: askedDay(s.day)");
  // The limit is the one an action's text has.
  expect(route).toContain("search: askedText(s.search, 200)");
  expect(route).toContain('status: oneOf(s.status, ["open", "closed"] as const)');
  expect(route.match(/const asked = /g)).toHaveLength(1);
  expect(route).toContain(".validator((data: unknown) => asked((data ?? {}) as Search))");
  expect(route).toContain("loaderDeps: ({ search }) => asked(search)");
  // The page's rule first, then its code.
  expect(route.indexOf('check(pageAccess["planner"], viewer)')).toBeGreaterThan(0);
  expect(route.indexOf('check(pageAccess["planner"], viewer)')).toBeLessThan(
    route.indexOf("load(caller, input)"),
  );
  // As a list's search: what is shown stays, and no step in the history.
  expect(route).toContain("pendingMs: Number.POSITIVE_INFINITY");
  expect(route).toContain("replace: true, resetScroll: false");
  expect(at("src/generated/custom.ts")).toContain(
    '"planner": { day?: string | undefined; search?: string | undefined; status?: "open" | "closed" | undefined; people?: number | undefined };',
  );
  const entries = JSON.parse(at(".smithable/answers.json") ?? "{}").entries;
  const page = entries.find((e: { name: string }) => e.name === "page:planner");
  expect(page.input).toEqual({
    day: "date",
    search: "string",
    status: "open | closed",
    people: "int",
  });
});

test("without a load file the component has its input and no server function", () => {
  const route = app(PLANNER)("src/routes/planner/index.tsx") ?? "";
  expect(route).toContain("input: { day: search.day");
  expect(route).toContain("setInput: (next: PageInput");
  expect(route).not.toMatch(/createServerFn|load\(|loaderDeps/);
});

test("a section is asked for its own, on a landing page and beside a page's own part", () => {
  const board = "{ custom: Board, input: { week: int } }";
  const at = app(
    `  home: { route: /, landing: { hero: , board: ${board} } }\n  visits: { crud: Visit, search: [title], filters: [on], sections: { board: ${board} } }\n`,
    { sectionLoads: ["Board"] },
  );
  const home = at("src/routes/index.tsx") ?? "";
  expect(home).toContain("loadBoard(caller, { week: input.week })");
  expect(home).toContain("...asked(s)");
  expect(home).toContain('setInput: (next: SectionInput["home.board"])');
  const parts = at("src/routes/visits/-visits-parts.tsx") ?? "";
  expect(parts).toContain("loadBoard(caller, { week: input.week })");
  // The list takes every other key of the address as a filter: not the section's.
  expect(parts).toContain("const { week: _0, ...own }");
  expect(at("src/generated/custom.ts")).toContain('"visits.board": { week?: number | undefined };');
});

test("what only a component reads loads nothing again, beside a section that loads", () => {
  const sections = "picker: { custom: Picker, input: { day: date } }, tally: { custom: Tally }";
  const at = app(
    `  home: { route: /, landing: { hero: , ${sections} } }
  parts: { sections: { ${sections} } }
  visits: { crud: Visit, search: [title], sections: { ${sections} } }
`,
    { sectionLoads: ["Tally"] },
  );
  for (const path of ["src/routes/index.tsx", "src/routes/parts/index.tsx"]) {
    const route = at(path) ?? "";
    expect(route).toContain("...asked(s)");
    expect(route).toMatch(/\n {2}loader: \(\) => get\w+Rows\(\),\n/);
    expect(route).not.toContain("loaderDeps");
  }
  expect(at("src/routes/visits/-visits-parts.tsx")).toContain("function loadParts() {");
  const list = at("src/routes/visits/index.tsx") ?? "";
  expect(list).toContain("beforeLoad: async ({ context, location }) =>");
  expect(list).toContain("await loadParts()");
  expect(list).toContain("...partsSearch(s)");
});

const OWN = "{ type: bool, address: false }";

test("what only the component gives is in no address, and is checked when it reads again", () => {
  const at = app(`  reader: { custom: Reader, input: { strip: int, adults: ${OWN} } }\n`, {
    pageLoads: ["Reader"],
  });
  const route = at("src/routes/reader/index.tsx") ?? "";
  const asked = /const asked = [\s\S]*?\n\}\);\n/.exec(route)?.[0] ?? "";
  expect(asked).toContain("strip: askedWhole(s.strip)");
  // Neither the address nor what the first page loads can hold it.
  expect(asked).not.toContain("adults");
  expect(route).toContain("validateSearch: (s: Search) => optional({ ...asked(s) })");
  expect(route).toContain("loaderDeps: ({ search }) => asked(search)");
  expect(route).toContain("({ data: deps })");
  expect(route).toContain(".validator((data: unknown) => given((data ?? {}) as Search))");
  expect(route).toContain("adults: askedYesNo(s.adults)");
  expect(route).toContain(
    'refresh: async (own?: Pick<PageInput["reader"], "adults">) => (await getReaderData({ data: { ...asked(search), ...own } })).data',
  );
  expect(route).toContain("input: { strip: search.strip }");
  expect(at("src/generated/custom.ts")).toContain(
    '"reader": { strip?: number | undefined; adults?: boolean | undefined };',
  );
  const entries = JSON.parse(at(".smithable/answers.json") ?? "{}").entries;
  expect(entries.find((e: { name: string }) => e.name === "page:reader")).toMatchObject({
    input: { strip: "int" },
    componentInput: { adults: "bool" },
  });
});

test("a page asked only by its component has nothing in its address", () => {
  const at = app(`  reader: { custom: Reader, input: { adults: ${OWN} } }\n`, {
    pageLoads: ["Reader"],
  });
  const route = at("src/routes/reader/index.tsx") ?? "";
  expect(route).not.toMatch(/validateSearch|useSearch|loaderDeps|const asked|setInput/);
  expect(route).toContain("loader: () => getReaderData({ data: {} })");
  expect(route).toContain("{ data: { ...own } }");
});

test("a section's component gives its own, and the other sections read as before", () => {
  const at = app(
    `  home: { route: /, landing: { hero: , strips: { custom: Strips, input: { adults: ${OWN} } }, board: { custom: Board, input: { week: int } } } }
  visits: { crud: Visit, search: [title], sections: { strips: { custom: Strips, input: { adults: ${OWN} } } } }
`,
    { sectionLoads: ["Strips", "Board"] },
  );
  const home = at("src/routes/index.tsx") ?? "";
  expect(home).toContain("loadStrips(caller, { adults: input.adults })");
  expect(home).toContain('refresh: async (own?: Pick<SectionInput["home.strips"], "adults">) => {');
  expect(home).toContain("{ data: { ...asked(search), ...own } }");
  expect(home).toContain("refresh: async () => {");
  expect(home).toContain("({ data: asked(search) })");
  const parts = at("src/routes/visits/-visits-parts.tsx") ?? "";
  expect(parts).not.toMatch(/partsSearch|const asked/);
  expect(parts).toContain("export async function loadParts() {");
  // The list beside it takes every key of the address as a filter, as it did.
  expect(at("src/routes/visits/index.tsx")).not.toContain("partsSearch");
});

test("an app has the check of a component's own only when it uses it", () => {
  const kit = (pages: string, loads = {}) => app(pages, loads)("src/kit/given-input.ts");
  expect(kit(PLANNER, { pageLoads: ["Planner"] })).toBeUndefined();
  expect(kit(`  reader: { custom: Reader, input: { adults: ${OWN} } }\n`)).toBeUndefined();
  expect(
    kit(`  reader: { custom: Reader, input: { adults: ${OWN} } }\n`, { pageLoads: ["Reader"] }),
  ).toBeDefined();
});

test("a component's own value of another kind, and a name nobody asked for, are refused", async () => {
  const { givenInput } = (await import("../templates/src/kit/given-input.ts" as string)) as {
    givenInput: (sent: object, address: object, own: object) => object;
  };
  const { askedWhole, askedYesNo } = (await import(
    "../templates/src/kit/page-input.ts" as string
  )) as Record<"askedWhole" | "askedYesNo", (value: unknown) => unknown>;
  const { text } = (await import("../templates/src/kit/params.ts" as string)) as {
    text: (value: unknown, max: number) => unknown;
  };
  const given = (s: Record<string, unknown>) =>
    givenInput(
      s,
      { strip: askedWhole(s.strip) },
      { adults: askedYesNo(s.adults), count: askedWhole(s.count), language: text(s.language, 5) },
    );
  expect(given({})).toEqual({});
  expect(given({ strip: 3, adults: true })).toEqual({ strip: 3, adults: true });
  expect(given({ strip: undefined, adults: undefined, language: "" })).toEqual({ language: "" });
  expect(given({ adults: false, count: 0, language: "sv" })).toEqual({
    adults: false,
    count: 0,
    language: "sv",
  });
  // The address's are read as an address is: a number as text, and a wrong one as not given.
  expect(given({ strip: "4" })).toEqual({ strip: 4 });
  expect(given({ strip: "x" })).toEqual({});
  for (const wrong of [
    { adults: 1 },
    { adults: null },
    { adults: "true" },
    { adults: "" },
    { count: "4" },
    { count: 1.5 },
    { language: 42 },
    { language: "svenska" },
    { toString: 1 },
    { drafts: true },
    { drafts: "" },
    { drafts: undefined },
  ])
    expect(() => given(wrong)).toThrow("not what this page is asked");
});

test("code may import the types of what its app is asked, and no others", () => {
  const types = (pages: string) =>
    surfaceOf(read(pages).ir as SpecIR)
      .filter((e) => e.module === "#/generated/custom")
      .flatMap((e) => e.names ?? [])
      .slice(2);
  expect(types(PLANNER)).toEqual(["PageInput"]);
  expect(types("  planner: { custom: Planner }\n")).toEqual([]);
  expect(
    types("  about: { sections: { board: { custom: Board, input: { week: int } } } }\n"),
  ).toEqual(["SectionInput"]);
});

test("an app that is asked has the kit's search box for its code, and no other app gets one by it", () => {
  expect(app(PLANNER)("src/kit/SearchBox.tsx")).toBeDefined();
  expect(app("  planner: { custom: Planner }\n")("src/kit/SearchBox.tsx")).toBeUndefined();
});

test("an app that asks nothing has none of it", () => {
  const at = app("  planner: { custom: Planner }\n");
  expect(at("src/kit/page-input.ts")).toBeUndefined();
  expect(at("src/generated/custom.ts")).not.toContain("PageInput");
  expect(at(".smithable/answers.json")).not.toContain('"input"');
});

// The names core refuses (sections/asked.ts) are those the generated routes read: a new one in a
// route has to be refused there too.
test.each([
  ["crud: Visit, search: [title], filters: [on, kind], sortable: [on], favorites: true", "crud"],
  ["crud: Visit, search: [title]", "crud"],
  ["calendar: { model: Visit, starts: hour }, filters: [kind]", "calendar"],
  ["dashboard: { visits: { count: Visit } }, period: on", "dashboard"],
  ["articles: { model: Post, title: title, body: body, date: day }", "articles"],
  ["order: { from: Dish, into: Order, ask: [name] }", "order"],
  ["data: all", "data"],
  ["review: all", "review"],
  ["users: manage", "users"],
  ["legal: privacy", "legal"],
])("every name a page reads in its address is refused as an input: %s", (kind, label) => {
  const route = app(`  thing: { ${kind} }\n`)("src/routes/thing/index.tsx") ?? "";
  const check = /validateSearch: \(s: Search\) => optional\(\{([\s\S]*?)\}\),\n/.exec(route)?.[1];
  const names = [...new Set([...(check ?? "").matchAll(/\bs\.([a-z]\w*)/g)].map((m) => m[1]))];
  if (["crud", "calendar", "dashboard", "articles", "order"].includes(label))
    expect(names.length).toBeGreaterThan(0);
  for (const name of names) {
    const asked = `  thing: { ${kind}, sections: { board: { custom: Board, input: { ${name}: string } } } }\n`;
    expect(
      read(asked)
        .diagnostics.map((d) => d.message)
        .join(),
    ).toContain(`"${name}" cannot be an input on page "thing"`);
  }
});

test("the names a page's first calendar section reads are refused, and free where it has its own", () => {
  const diary = "diary: { records: Visit, view: calendar, starts: hour }";
  const asked = (name: string) => `board: { custom: Board, input: { ${name}: string } }`;
  for (const [page, file] of [
    [(more: string) => `landing: { hero: , ${diary}${more} }`, "src/routes/thing/index.tsx"],
    [(more: string) => `sections: { ${diary}${more} }`, "src/routes/thing/index.tsx"],
  ] as const) {
    const route = app(`  thing: { ${page("")} }\n`)(file) ?? "";
    const check = /validateSearch: \(s: Search\) => optional\(\{([\s\S]*?)\}\),\n/.exec(route)?.[1];
    const names = [...new Set([...(check ?? "").matchAll(/\bs\.([a-z]\w*)/g)].map((m) => m[1]))];
    expect(names).toContain("week");
    for (const name of names as string[])
      expect(
        read(`  thing: { ${page(`, ${asked(name)}`)} }\n`)
          .diagnostics.map((d) => d.message)
          .join(),
      ).toContain(`"${name}" cannot be an input on page "thing": its calendar uses ${name}`);
  }
  // Beside a list the calendar's names carry its own.
  const beside = app(`  thing: { crud: Visit, sections: { ${diary}, ${asked("week")} } }\n`);
  const parts = beside("src/routes/thing/-thing-parts.tsx") ?? "";
  expect(parts).toContain("week: askedText(s.week, 200)");
  expect(parts).toContain('"diary.week": shaped(');
});
