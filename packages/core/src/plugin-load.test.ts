import { expect, test } from "vitest";

// context-file.ts first, and alone: it imports plugin.ts, so a path from there back to it (the
// companions read its constants) fails here, while the modules load.
test("a module that imports plugin.ts loads ahead of everything else", async () => {
  await import("./context-file.js");
  const { COMPANIONS } = await import("./companion.js");
  const { builtInKey } = await import("./index.js");
  expect(COMPANIONS.every((c) => builtInKey(c.key))).toBe(true);
});
