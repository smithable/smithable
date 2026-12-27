import { emptyContent, type SpecIR, type SpecPlugin, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { hooksModule, hooksStub, pluginsWithHooks } from "./hooks.js";
import { texts } from "./shared.js";

const spec = `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields: { name: string! }
  Order:
    fields: { number: string!, customer: Customer! }
pages:
  customers: { crud: Customer }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const t = texts(emptyContent());

test("the hooks module types a hook per model over its stored row and reads the custom hooks", () => {
  const source = hooksModule(ir, t);
  expect(source).toContain('import type * as schema from "#/db/schema";');
  expect(source).toContain("Customer: typeof schema.customers.$inferSelect;");
  expect(source).toContain("Order: typeof schema.orders.$inferSelect;");
  expect(source).toContain('import * as custom from "#/custom/hooks";');
  expect(source).toContain("const sources = (): Hooks[] => [custom.hooks];");
  expect(hooksStub()).toContain('import type { Hooks } from "#/generated/hooks";');
});

test("a plugin that emits a hooks file in its folder is read too", () => {
  const plugin: SpecPlugin = {
    key: "newsletter",
    description: "d",
    schema: { type: "object" },
    generate: () => [
      { path: "src/generated/plugins/newsletter/hooks.ts", content: "export const hooks = {};\n" },
    ],
  };
  const withSection = { ...ir, extensions: { newsletter: { from: "x" } } };
  expect(pluginsWithHooks(withSection, [plugin]).map((p) => p.key)).toEqual(["newsletter"]);
  expect(pluginsWithHooks(ir, [plugin])).toEqual([]);
  const source = hooksModule(withSection, t, [plugin]);
  expect(source).toContain('import * as plugin1 from "./plugins/newsletter/hooks";');
  expect(source).toContain("[custom.hooks, plugin1.hooks]");
});

test("plugins whose keys make no name of their own are imported by their place", () => {
  const keys = ["a-b", "a_b", "9x", "custom"];
  const plugins: SpecPlugin[] = keys.map((key) => ({
    key,
    description: "d",
    schema: { type: "object" },
    generate: () => [{ path: `src/generated/plugins/${key}/hooks.ts`, content: "" }],
  }));
  const extensions = Object.fromEntries(keys.map((key) => [key, {}]));
  const source = hooksModule({ ...ir, extensions }, t, plugins);
  keys.forEach((key, i) => {
    expect(source).toContain(`import * as plugin${i + 1} from "./plugins/${key}/hooks";`);
  });
  expect(source).toContain(
    "[custom.hooks, plugin1.hooks, plugin2.hooks, plugin3.hooks, plugin4.hooks]",
  );
});
