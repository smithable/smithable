import { PLUGIN_INTERFACE, PLUGIN_INTERFACE_OLDEST } from "@smithable/core";
import { expect, test } from "vitest";
import { teachPrompt } from "./teach.js";

test("teach asks for the version of the plugin interface, one this Smithable runs", () => {
  const section = "newsletter:\n  from: hello@stillwater.ax\n";
  const prompt = teachPrompt("newsletter", "smithable/plugins/newsletter", section, section);
  const asked = /export default \{\n {2}for: (\d+),/.exec(prompt)?.[1];
  expect(asked).toBe("1");
  expect(Number(asked)).toBeGreaterThanOrEqual(PLUGIN_INTERFACE_OLDEST);
  expect(Number(asked)).toBeLessThanOrEqual(PLUGIN_INTERFACE);
});
