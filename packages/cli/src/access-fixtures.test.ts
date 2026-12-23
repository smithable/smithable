import { stripTypeScriptTypes } from "node:module";
import { runInNewContext } from "node:vm";
import { generateApp } from "@smithable/adapter-tanstack";
import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";

const spec = `smithable: 0.1
app: { name: Hours }
models:
  ServiceHour:
    unique: [[weekday, service]]
    fields:
      weekday: { type: monday | tuesday, required: true }
      service: { type: lunch | dinner, required: true }
pages:
  hours: { crud: ServiceHour }
`;

function source(text = spec, authText = "smithableAuth: 0.1\nsignIn: none\n") {
  const parsed = validateSpec({ path: "smithable.yml", text });
  if (!parsed.ir) throw new Error(JSON.stringify(parsed.diagnostics));
  const { auth } = validateAuth({ path: "smithable.auth.yml", text: authText }, parsed.ir);
  if (!auth) throw new Error("Invalid test auth");
  const generated = generateApp(parsed.ir, { smithableVersion: "0.0.0", auth }).find(
    (file) => file.path === "src/generated/access.test.ts",
  );
  if (!generated) throw new Error("Missing generated access tests");
  return generated.content;
}

test("the second and later fixtures use an unused pair of choice values", () => {
  const generated = source();
  expect(generated).toContain(
    'existing, [["weekday", "service"]], { weekday: ["monday", "tuesday"], service: ["lunch", "dinner"] }',
  );
  const start = generated.indexOf("function distinctFixture");
  const end = generated.indexOf("\n}", start);
  expect(end).toBeGreaterThan(start);
  const definition = generated.slice(start, end + 2);
  type Row = { weekday: string; service: string };
  const choose = runInNewContext(`${stripTypeScriptTypes(definition)}\ndistinctFixture;`) as (
    row: Row,
    fixed: Partial<Row>,
    existing: Row[],
    groups: string[][],
    alternatives: Record<string, string[]>,
    allowed?: Record<string, string[]>,
  ) => Row | undefined;
  const row = { weekday: "monday", service: "lunch" };
  const groups = [["weekday", "service"]];
  const alternatives = { weekday: ["monday", "tuesday"], service: ["lunch", "dinner"] };
  const existing: Row[] = [];
  for (let i = 0; i < 4; i++) {
    const next = choose(row, {}, existing, groups, alternatives);
    if (!next) throw new Error("All four pairs must be available");
    existing.push(next);
  }
  expect(existing).toEqual([
    { weekday: "monday", service: "lunch" },
    { weekday: "monday", service: "dinner" },
    { weekday: "tuesday", service: "lunch" },
    { weekday: "tuesday", service: "dinner" },
  ]);
  expect(choose(row, {}, existing, groups, alternatives)).toBeUndefined();
  expect(
    choose(row, { weekday: "monday" }, existing.slice(0, 2), groups, alternatives),
  ).toBeUndefined();
  expect(choose(row, row, [row], groups, alternatives, { weekday: ["monday", "tuesday"] })).toEqual(
    { weekday: "tuesday", service: "lunch" },
  );
  expect(choose(row, row, [row], groups, alternatives, { weekday: ["monday"] })).toBeUndefined();
});

test("access checks use separate fixtures when the only compound value fits just one row", () => {
  const fixed = spec
    .replace("type: monday | tuesday, required: true", "type: int!, min: 1, max: 1")
    .replace("type: lunch | dinner, required: true", "type: int!, min: 2, max: 2")
    .replace("    unique:", "    trash: true\n    unique:")
    .concat("actions:\n  mergeHours: { merge: ServiceHour }\n");
  const generated = source(fixed);
  expect(generated).toContain("{ weekday: [1], service: [2] }");
  expect(generated).toContain("const others = await isolatedFixture(async () => {");
  expect(generated).toContain("create: await isolatedFixture(() => can(() => serviceHours.create(");
  expect(generated).toContain("const two = tryInsertServiceHour(");
  expect(generated).toContain("runMergeHours(viewer, [one.id]");
});

test("generated merge fixtures can vary only among permitted compound-key values", () => {
  const conditional = spec
    .replace("monday | tuesday", "monday | tuesday | wednesday")
    .replace("    unique:", "    trash: true\n    unique:")
    .concat("actions:\n  mergeHours: { merge: ServiceHour }\n");
  const generated = source(
    conditional,
    `smithableAuth: 0.1
signIn: none
public:
  read:
    - ServiceHour: { where: { weekday: [monday, tuesday], service: lunch } }
`,
  );
  expect(generated).toMatch(
    /const two = tryInsertServiceHour\([^\n]+, \{ weekday: \["monday", "tuesday"\] \}\);/,
  );
});

test("a show window's records are tried one at a time where a compound key leaves room for one", () => {
  const windowed = spec
    .replace("    unique:", "    window: true\n    unique:")
    .concat("  news: { articles: ServiceHour }\n")
    .replace("    fields:\n", "    fields:\n      title: string!\n      body: markdown!\n");
  const access = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
public:
  pages: [hours, news]
  read:
    - ServiceHour: { where: { weekday: monday, service: lunch } }
`;
  const generated = source(windowed, access);
  const window = generated.slice(
    generated.indexOf('describe("ServiceHour: on show between its times"'),
  );
  // Three that fit the public condition at once would find no unused key (T4769).
  expect(window).not.toMatch(/const (before|after) = insertServiceHour/);
  for (const name of ["seen", "shown", "found"])
    expect(window).toContain(
      `const ${name} = (times: { windowFrom?: Date; windowUntil?: Date }) => isolatedFixture(`,
    );
  // Without the key they are made together, as before.
  const roomy = source(windowed.replace("    unique: [[weekday, service]]\n", ""), access);
  expect(roomy).toMatch(/const before = insertServiceHour/);
  expect(roomy).not.toContain("isolatedFixture");
});
