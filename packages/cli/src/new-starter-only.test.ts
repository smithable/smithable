// A starter made instead of a description asks no model, also while one is set up (T4956).
import { expect, test, vi } from "vitest";
import { create } from "./new.js";
import { tempDir } from "./test-dir.js";

test("starterOnly with a model set up asks it nothing, sample records included", async () => {
  vi.stubEnv("SMITHABLE_MODEL", "stand-in");
  vi.stubEnv("SMITHABLE_MODEL_URL", "http://127.0.0.1:1/v1");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  vi.stubEnv("SMITHABLE_NO_SAMPLES", "");
  const asked = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("A model was asked"));
  try {
    const code = await create(tempDir("smithable-new-"), { out: () => {}, err: () => {} }, "crm", {
      describe: "A booking app for my hair salon",
      starterOnly: "The draft was interrupted",
      admin: "owner@example.org",
      yes: true,
      stopAt: "content",
    });
    expect(code).toBe(0);
    expect(asked).not.toHaveBeenCalled();
  } finally {
    asked.mockRestore();
    vi.unstubAllEnvs();
  }
});
