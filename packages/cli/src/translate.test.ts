import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { draftTranslation } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import * as ask from "./ask.js";
import { ensureRepository } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { translate } from "./translate.js";

vi.mock("@smithable/ai", async (original) => ({
  ...(await original<typeof import("@smithable/ai")>()),
  draftTranslation: vi.fn(),
}));
vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

function project() {
  const dir = tempDir("smithable-translate-");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels: { Item: { fields: { name: string! } } }\npages: { items: { crud: Item } }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(
    join(dir, "smithable.content.yml"),
    "smithableContent: 0.1\nlanguage: en\nlanguages: [sv]\nmodels: { Item: { label: Item, pluralLabel: Items } }\n",
  );
  const target = join(dir, "smithable.content.sv.yml");
  writeFileSync(target, "smithableContent: 0.1\n");
  ensureRepository(dir);
  return { dir, target };
}

function oneModel() {
  return vi.spyOn(ask, "providersFor").mockReturnValue([
    {
      name: "test",
      tier: "local",
      location: "local",
      price: { input: 0, output: 0 },
      async complete() {
        throw new Error("The draft is supplied by the test.");
      },
    },
  ]);
}

test("a draft leaves edited source and filled target texts alone", async () => {
  const { dir, target } = project();
  const providers = oneModel();
  const requested = Promise.withResolvers<void>();
  const draft = Promise.withResolvers<Awaited<ReturnType<typeof draftTranslation>>>();
  vi.mocked(draftTranslation).mockImplementationOnce(async ({ texts }) => {
    expect(texts["models.Item.pluralLabel"]).toBe("Items");
    requested.resolve();
    return draft.promise;
  });
  const io = captureIo();
  const translating = translate(dir, io, "sv");
  try {
    await Promise.race([
      requested.promise,
      translating.then((code) => {
        throw new Error(`The draft was not requested (${code}): ${io.stderr}`);
      }),
    ]);
    for (const [language, texts] of [
      ["sv", { "models.Item.label": "Vara" }],
      ["en", { "models.Item.pluralLabel": "Products" }],
    ] as const) {
      const edit = captureIo();
      expect(
        await runOperation(dir, edit, "setTexts", { texts, language }, { yes: true }),
        edit.stderr,
      ).toBe(0);
    }
    draft.resolve({
      texts: {
        "models.Item.label": "Old draft",
        "models.Item.pluralLabel": "Old plural",
        "models.Item.fields.name.label": "Namn",
      },
      missing: {},
      models: [],
      usage: [],
    });
    expect(await translating, io.stderr).toBe(0);
    const saved = readFileSync(target, "utf8");
    expect(saved).toContain("Vara");
    expect(saved).toContain("Namn");
    expect(saved).not.toContain("Old");
    expect(io.stdout).toContain("1 of ");
  } finally {
    draft.resolve({ texts: {}, missing: {}, models: [], usage: [] });
    await translating;
    providers.mockRestore();
  }
});

test("what a draft left empty is said with why, and a pause as a pause", async () => {
  const { dir, target } = project();
  const providers = oneModel();
  const paused = { reason: "day", until: "2027-01-02T00:00:00Z" } as const;
  try {
    vi.mocked(draftTranslation).mockResolvedValueOnce({
      texts: {},
      missing: { paused: ["models.Item.label", "models.Item.pluralLabel"] },
      paused,
      models: [],
      usage: [],
    });
    const stopped = captureIo();
    expect(await translate(dir, stopped, "sv")).toBe(1);
    expect(stopped.stderr).toContain(
      "nothing was changed. Still empty: 2 (free building is paused)",
    );
    expect(stopped.stderr).toContain("Your free building for this day is used up");

    vi.mocked(draftTranslation).mockResolvedValueOnce({
      texts: { "models.Item.label": "Vara" },
      missing: {
        "cut-off": ["models.Item.pluralLabel"],
        unreachable: ["models.Item.fields.name.label"],
      },
      models: ["small", "large"],
      usage: [],
    });
    const partly = captureIo();
    expect(await translate(dir, partly, "sv"), partly.stderr).toBe(0);
    expect(readFileSync(target, "utf8")).toContain("Vara");
    expect(partly.stdout).toContain("the model's answer was cut off: models.Item.pluralLabel\n");
    // Studio shows the last line only.
    const last = partly.stdout.trim().split("\n").at(-1);
    expect(last).toContain("drafted in sv by small and large");
    expect(last).toContain(
      "Still empty: 1 (the model's answer was cut off), 1 (the model could not be reached or did not answer in time).",
    );
  } finally {
    providers.mockRestore();
  }
});
