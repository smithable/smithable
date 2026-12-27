import { applyOperation, PLUGIN_INTERFACE, PLUGIN_INTERFACE_OLDEST } from "@smithable/core";
import { expect, test } from "vitest";
import { teachPrompt } from "./teach.js";

const section = "newsletter:\n  from: hello@stillwater.ax\n";
const prompt = teachPrompt("newsletter", "smithable/plugins/newsletter", section, section);

test("teach asks for the version of the plugin interface, one this Smithable runs", () => {
  const asked = /export default \{\n {2}for: (\d+),/.exec(prompt)?.[1];
  expect(asked).toBe("2");
  expect(Number(asked)).toBeGreaterThanOrEqual(PLUGIN_INTERFACE_OLDEST);
  expect(Number(asked)).toBeLessThanOrEqual(PLUGIN_INTERFACE);
});

test("teach asks for a follow when the section names something in the spec, and its example works", () => {
  expect(prompt).toContain("Needed when the section names something in the spec");
  expect(prompt).toContain("If the section names something in the spec, write follow");
  const example = /^ {2}follow\(value, effect\) \{\n[\s\S]*?^ {2}\},$/m.exec(prompt)?.[0];
  const { follow } = new Function(`return {${example}};`)();
  const plugin = { for: 2, key: "loyalty", description: "Points.", schema: {}, follow };
  const spec = `smithable: 0.1
app: { name: Shop }
models:
  Customer: { fields: { name: string!, tier: gold | silver } }
pages:
  customers: { crud: Customer }
loyalty: { model: Customer, level: tier }
`;
  const change = (op: string, args: Record<string, unknown>) =>
    applyOperation({ spec, plugins: [plugin] }, op, args);
  expect(change("renameModel", { from: "Customer", to: "Member" })).toMatchObject({
    files: { spec: expect.stringContaining("loyalty: { model: Member, level: tier }") },
  });
  expect(change("renameField", { model: "Customer", from: "tier", to: "level" })).toMatchObject({
    files: { spec: expect.stringContaining("loyalty: { model: Customer, level: level }") },
  });
  expect(change("removeField", { model: "Customer", field: "tier" })).toMatchObject({
    ok: false,
    message:
      "Loyalty reads Customer.tier to say how fast points are earned; choose another field for it first.",
  });
});
