import { expect, test } from "vitest";
import { STARTERS } from "./starters.gen.js";

// Johan's H554 (T4065): dictation in Ask is off until an app's owner switches it on, so no starter
// the CLI or the website offers may ship with it on.
test("no starter ships with Ask's dictation on", () => {
  const found = Object.entries(STARTERS).flatMap(([name, files]) =>
    Object.entries(files as Record<string, string | Uint8Array>)
      .filter(([path]) => path.endsWith("smithable.ux.yml"))
      .filter(([, text]) => /\bdictation:\s*true\b/.test(String(text)))
      .map(() => name),
  );
  expect(found).toEqual([]);
});
