import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import type { OperationArgs } from "./operation.js";
import { askedOf } from "./sections/asked.js";
import { validateSpec } from "./spec.js";

const spec = `smithable: 0.1
app: { name: Loans }
pages:
  home:
    route: /
    landing:
      hero:
      repayment: { custom: RepaymentChart }
  planner: { custom: Planner }
`;
const read = (text: string) => validateSpec({ path: "smithable.yml", text });

test("a page and a landing section of your own name their components", () => {
  const { ir, diagnostics } = read(spec);
  expect(diagnostics).toEqual([]);
  expect(ir?.pages.find((p) => p.id === "planner")?.pattern).toEqual({
    kind: "custom",
    component: "Planner",
  });
  const home = ir?.pages.find((p) => p.id === "home")?.pattern;
  expect(home?.kind === "landing" && home.sections[1]).toEqual({
    name: "repayment",
    kind: "custom",
    component: "RepaymentChart",
  });
  const bad = read(spec.replace("custom: Planner", "custom: planner-page")).diagnostics;
  expect(bad.map((d) => d.message).join()).toContain("names a component, like Planner");
  // A calculator or custom section is known by its options, not by its name.
  const named = read(spec.replace("hero:", "custom:")).diagnostics;
  expect(named.map((d) => d.message).join()).toContain('There is no section kind "custom"');
});

test("addCustomPage and addSection --custom write them, and refuse a bad component name", () => {
  const page = applyOperation({ spec }, "addCustomPage", { page: "map", component: "SiteMap" });
  if (!page.ok) throw new Error(page.message);
  expect(page.files.spec).toContain("map:\n    custom: SiteMap");
  const section = applyOperation(page.files, "addSection", {
    page: "home",
    section: "video",
    custom: "Intro",
  });
  if (!section.ok) throw new Error(section.message);
  expect(section.files.spec).toMatch(/video:\s*\n?\s*custom: Intro/);
  const refused = applyOperation({ spec }, "addCustomPage", { page: "map", component: "map" });
  expect(refused.ok).toBe(false);
  expect(!refused.ok && refused.message).toContain("named like Planner");
});

const asked = `smithable: 0.1
app: { name: Loans }
models:
  Visit: { fields: { title: string!, on: date } }
pages:
  home:
    route: /
    landing:
      hero:
      rates: { custom: Rates, input: { day: date, status: open | closed } }
      other: { custom: Other, input: { day: date } }
  planner: { custom: Planner, input: { day: date, search: string, people: int, part: decimal, mine: bool } }
  visits: { crud: Visit, filters: [on], sections: { board: { custom: Board, input: { week: int } } } }
`;

test("a page and a section of your own say what they can be asked, each value optional", () => {
  const { ir, diagnostics } = read(asked);
  expect(diagnostics).toEqual([]);
  const planner = ir?.pages.find((p) => p.id === "planner");
  expect(planner?.input?.map((f) => [f.name, f.required])).toEqual([
    ["day", false],
    ["search", false],
    ["people", false],
    ["part", false],
    ["mine", false],
  ]);
  // Two sections that ask for a day share the page's one day.
  const home = ir?.pages.find((p) => p.id === "home");
  expect(home && askedOf(home).map((f) => f.name)).toEqual(["day", "status"]);
});

test.each([
  ["planner: { custom: Planner, input: { day: date! } }", "always optional"],
  ["planner: { custom: Planner, input: { day: date = today } }", "defaults do not apply"],
  ["planner: { custom: Planner, input: { visit: Visit } }", "not Visit"],
  ["planner: { custom: Planner, input: { photo: picture } }", "not picture"],
  ["planner: { custom: Planner, input: { at: datetime } }", "not datetime"],
  ["planner: { custom: Planner, input: { Day: date } }", "lowercase letter"],
  ["planner: { custom: Planner, input: { a: { type: bool } } }", "false or left out"],
  [
    "planner: { custom: Planner, input: { a: { type: bool, address: true } } }",
    "false or left out",
  ],
  ["planner: { custom: Planner, input: { a: { address: false } } }", "must be a non-empty text"],
  ["planner: { custom: Planner, input: { a: { type: Visit, address: false } } }", "not Visit"],
  ["planner: { custom: Planner, input: { a: { type: bool, address: false, x: 1 } } }", 'key "x"'],
  [
    "planner: { sections: { a: { custom: A, input: { on: bool } }, b: { custom: B, input: { on: { type: bool, address: false } } } } }",
    "in the address and never in it",
  ],
  ["planner: { crud: Visit, input: { day: date } }", 'page of your own ("custom")'],
  [
    "planner: { sections: { a: { text: , input: { day: date } } } }",
    'section of your own ("custom")',
  ],
  [
    "planner: { sections: { a: { custom: A, input: { day: date } }, b: { custom: B, input: { day: int } } } }",
    "two kinds of value",
  ],
])("%s is refused", (page, said) => {
  const text = asked.replace(/ {2}planner: .*/, `  ${page}`);
  const errors = read(text).diagnostics.filter((d) => d.severity === "error");
  expect(errors.map((d) => d.message).join()).toContain(said);
});

test.each([
  ["crud: Visit, search: [title], filters: [on]", ["q", "sort", "view", "page", "unread", "on"]],
  ["calendar: { model: Visit, starts: on }", ["day", "week", "month", "from", "time", "open"]],
])("a name the page uses in its address already is no input: %s", (kind, names) => {
  for (const name of names) {
    const page = `visits: { ${kind}, sections: { board: { custom: Board, input: { ${name}: string } } } }`;
    const { diagnostics } = read(asked.replace(/ {2}visits: .*/, `  ${page}`));
    expect(diagnostics.map((d) => d.message).join()).toContain(
      `"${name}" cannot be an input on page "visits"`,
    );
  }
});

test("an input the address cannot give says so, and may have a name the address uses", () => {
  const own = "{ type: bool, address: false }";
  const { ir, diagnostics } = read(
    asked
      .replace("mine: bool", `mine: ${own}`)
      .replace("input: { week: int }", `input: { week: int, page: ${own} }`),
  );
  expect(diagnostics).toEqual([]);
  const planner = ir?.pages.find((p) => p.id === "planner");
  expect(planner?.input?.filter((f) => f.address === false).map((f) => f.name)).toEqual(["mine"]);
});

test("setPageInput gives a page its first input, another, and one the address cannot give", () => {
  const bare = asked
    .replace(/custom: Planner, input: .*\}/, "custom: Planner }")
    .replace("{ custom: Other, input: { day: date } }", "{ custom: Other }");
  const set = (spec: string, args: OperationArgs) => {
    const done = applyOperation({ spec }, "setPageInput", args);
    if (!done.ok) throw new Error(done.message);
    return done.files.spec;
  };
  const inputOf = (spec: string) => read(spec).ir?.pages.find((p) => p.id === "planner")?.input;
  const adults = { type: "bool", address: false };
  const first = set(bare, { page: "planner", input: { strip: "int" } });
  expect(inputOf(first)?.map((f) => f.name)).toEqual(["strip"]);
  const both = set(first, { page: "planner", input: { strip: "int", adults } });
  expect(inputOf(both)?.map((f) => [f.name, f.address])).toEqual([
    ["strip", undefined],
    ["adults", false],
  ]);
  expect(set(both, { page: "planner", input: {} })).toBe(bare);
  // None to take away is no fault, and a section's first one is set the same way.
  expect(set(bare, { page: "planner", input: {} })).toBe(bare);
  const section = set(bare, { page: "home", section: "other", input: { adults } });
  const home = read(section).ir?.pages.find((p) => p.id === "home");
  expect(home?.sections.find((s) => s.name === "other")?.input).toMatchObject([
    { name: "adults", address: false },
  ]);
  const refused = applyOperation({ spec: bare }, "setPageInput", {
    page: "planner",
    input: { adults: { type: "bool", address: true } },
  });
  expect(refused.ok).toBe(false);
});

test("setPageInput says what a page or a section can be asked, and takes it away", () => {
  const set = (args: OperationArgs) => applyOperation({ spec: asked }, "setPageInput", args);
  const page = set({ page: "planner", input: { month: "string" } });
  if (!page.ok) throw new Error(page.message);
  expect(read(page.files.spec).ir?.pages.find((p) => p.id === "planner")?.input).toHaveLength(1);
  const section = set({ page: "home", section: "other", input: {} });
  if (!section.ok) throw new Error(section.message);
  expect(section.files.spec).toContain("other: { custom: Other }");
  for (const args of [
    { page: "visits", input: { day: "date" } },
    { page: "home", section: "hero", input: { day: "date" } },
    { page: "home", section: "none", input: { day: "date" } },
    { page: "planner", input: { day: "date!" } },
  ])
    expect(set(args).ok).toBe(false);
});
