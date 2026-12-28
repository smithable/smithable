import { expect, test } from "vitest";
import { STACK_INSTALL_INPUTS, STACK_PROFILE } from "./stack.js";
import { STACK_PINS_HASH, stackPinsHash } from "./stack-pins.js";

test("the pins fingerprint is stable across input order and excludes profile metadata", () => {
  const inputs = {
    ...STACK_PROFILE,
    id: "another-label",
    dependencies: Object.fromEntries(Object.entries(STACK_INSTALL_INPUTS.dependencies).reverse()),
    retiredOverrides: [
      ...STACK_INSTALL_INPUTS.retiredOverrides,
      ...STACK_INSTALL_INPUTS.retiredOverrides,
    ],
  };
  expect(stackPinsHash(inputs)).toBe(STACK_PINS_HASH);
  expect(STACK_PINS_HASH).toMatch(/^[a-f0-9]{64}$/);
});

test("a managed override changes the pins fingerprint", () => {
  expect(
    stackPinsHash({
      ...STACK_INSTALL_INPUTS,
      overrides: { ...STACK_INSTALL_INPUTS.overrides, esbuild: "0.0.0" },
    }),
  ).not.toBe(STACK_PINS_HASH);
});
