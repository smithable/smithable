import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Assumption, Provider } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { create } from "./new.js";
import { inZone } from "./new-files.js";
import { tempDir } from "./test-dir.js";

const calls = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("./ask.js", async (original) => ({
  ...(await original<typeof import("./ask.js")>()),
  providersFor: (): Provider[] => [
    {
      name: "fixture",
      tier: "local",
      location: "local",
      price: { input: 0, output: 0 },
      complete: calls.complete,
    },
  ],
}));
// Only the draft and what is said of it: the build after it needs installed packages.
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

test("what the draft says it chose names the zone the app gets (T7339)", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const operations = [
    {
      op: "setApp",
      args: { name: "Bread Orders", currency: "SEK", timezone: "Europe/Stockholm" },
    },
    { op: "addModel", args: { model: "Bread", fields: { name: "string!" } } },
    { op: "addPage", args: { page: "breads", model: "Bread" } },
  ];
  const assumption = {
    part: "app",
    question: "Which money and time?",
    chosen: "SEK, Europe/Stockholm",
    options: ["EUR"],
  };
  calls.complete.mockImplementation(async ({ user }: { user: string }) => ({
    text: JSON.stringify(
      user.includes("The app is valid")
        ? { operations: [] }
        : { operations, starter: "records", questions: [], assumptions: [assumption] },
    ),
    model: "fixture",
    inputTokens: 1,
    outputTokens: 1,
  }));
  const dir = join(tempDir("smithable-zone-"), "app");
  const asked: Assumption[] = [];
  const told: string[] = [];
  try {
    const io = { out: (t: string) => told.push(t), err: (t: string) => told.push(t) };
    await create(dir, io, undefined, {
      describe: "The breads a bakery takes orders for.",
      yes: true,
      installed: true,
      sampleData: false,
      timezone: "Europe/Helsinki",
      onAssumptions: (all) => asked.push(...all),
    });
  } finally {
    vi.unstubAllEnvs();
  }
  expect(asked.map((a) => a.chosen).join(" | "), told.join("")).toContain("SEK, Europe/Helsinki");
  expect(JSON.stringify(asked)).not.toContain("Stockholm");
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain("Europe/Helsinki");
});

test("only the app's guessed zone is replaced; with none guessed, any zone said (T7339)", () => {
  const said = (chosen: string, timezone?: string) =>
    inZone([{ part: "app", question: "?", chosen, options: [] }], "Europe/Helsinki", {
      "smithable.yml": `smithable: 0.1\napp: { name: A${timezone ? `, timezone: ${timezone}` : ""} }\nmodels:\n  Bread:\n    fields: { name: string! }\npages:\n  breads: { crud: Bread }\n`,
    })[0]?.chosen;
  expect(said("SEK, UTC.", "UTC")).toBe("SEK, Europe/Helsinki.");
  expect(said("Europe/Stockholm; the miller keeps Asia/Tokyo", "Europe/Stockholm")).toBe(
    "Europe/Helsinki; the miller keeps Asia/Tokyo",
  );
  expect(said("UTC+02:00 or GMT-5")).toBe("UTC+02:00 or GMT-5");
  expect(said("UTC +02:00 or GMT \u2212 5")).toBe("UTC +02:00 or GMT \u2212 5");
  expect(said("Etc/UTC, Antarctica/Troll and in/out")).toBe(
    "Europe/Helsinki, Europe/Helsinki and in/out",
  );
});
