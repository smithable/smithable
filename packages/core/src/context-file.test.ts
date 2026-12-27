import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { validateContext } from "./context-file.js";

const check = (text: string) =>
  validateContext({ path: "smithable.context.yml", text }).map((d) => [d.line, d.message]);

test("smithable.context.yml is checked against its schema, each problem on its key", () => {
  expect(
    check("smithableContext: 0.1\nplugins: [newsletter]\npackages: { chart.js: 4.4.1 }\n"),
  ).toEqual([]);
  expect(check("smithableContext: 0.1\nplugins: newsletter\nstack: next\n")).toEqual([
    [2, 'smithable.context.yml: "plugins" must be a list.'],
    [3, 'smithable.context.yml: Unknown key "stack".'],
  ]);
  expect(check("adapter: tanstack\n")).toEqual([
    [1, 'smithable.context.yml: "smithableContext" is missing.'],
  ]);
  // A hand edit may not ask for a range, a tag or an address: builds would differ.
  expect(
    check("smithableContext: 0.1\npackages: { chart.js: latest, dayjs: ^1, luxon: 3.4 }\n"),
  ).toEqual([
    [2, 'smithable.context.yml: "packages.chart.js" must be an exact version like 4.4.1.'],
    [2, 'smithable.context.yml: "packages.dayjs" must be an exact version like 4.4.1.'],
    [2, 'smithable.context.yml: "packages.luxon" must be a string.'],
  ]);
});

test("an operation cannot leave smithable.context.yml with errors, also when it had them", () => {
  const spec = Object.values(
    import.meta.glob("../../../examples/crm/smithable.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  )[0] as string;
  const context = "smithableContext: 0.1\nstack: next\n";
  const result = applyOperation({ spec, context }, "setPackage", {
    name: "dayjs",
    version: "1.11.13",
  });
  expect(result).toMatchObject({
    ok: false,
    message: "smithable.context.yml had errors before this change; fix them first.",
  });
});

test("a context file that still names a map is warned to take it out, once", () => {
  const said = check(
    'smithableContext: 0.1\nmap: { kind: frame, frame: "https://maps.example.com/?q={pluscode}" }\n',
  );
  expect(said).toEqual([
    [
      2,
      'smithable.context.yml: "map" is no longer read: a contact section shows its address and a link to a map. Take "map" out.',
    ],
  ]);
  const [warned] = validateContext({
    path: "smithable.context.yml",
    text: "smithableContext: 0.1\nmap: {}\n",
  });
  expect([warned?.severity, warned?.code]).toEqual(["warning", "removed-key"]);
});

test("a context file that is a list, not a mapping, keeps the schema's own message", () => {
  const said = validateContext({ path: "smithable.context.yml", text: "- map\n" });
  expect(said.map((d) => d.severity)).toEqual(["error"]);
  expect(said[0]?.message).not.toContain("no longer read");
});

test("a key that only starts with map is still refused as unknown", () => {
  const said = check(`smithableContext: 0.1\n"map.foo": 1\n`);
  expect(said).toHaveLength(1);
  expect(said[0]?.[1]).toContain("map.foo");
});
