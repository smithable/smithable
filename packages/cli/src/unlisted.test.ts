import { expect, test } from "vitest";
import { takesFunctions } from "./unlisted.js";

const START = "@tanstack/react-start";
const line = (text: string) => takesFunctions({ path: "src/custom/parts/Own.tsx", text })?.line;

test.each([
  `import { createServerFn } from "${START}";`,
  `import { createServerFn as make } from "${START}";`,
  `import { type Register, createServerFn } from "${START}";`,
  `import * as start from "${START}";`,
  `export { createServerFn } from "${START}";`,
  `export * from "${START}";`,
  `const start = await import("${START}");`,
])("%s makes a server function", (text) => {
  expect(line(`// Own.\n${text}\n`)).toBe(2);
});

test.each([
  `import "${START}/server-only";`,
  `import "${START}/client-only";`,
  `import { useServerFn } from "${START}";`,
  `import type * as start from "${START}";`,
  `import type { createServerFn } from "${START}";`,
  `import { type createServerFn } from "${START}";`,
  `export type { createServerFn } from "${START}";`,
  `type Make = typeof import("${START}").createServerFn;`,
  'import { createServerFn } from "./start";',
])("%s makes none", (text) => {
  expect(line(text)).toBeUndefined();
});
