import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { draftTranslation } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { translate } from "./translate.js";

vi.mock("@smithable/ai", async (load) => ({
  ...(await load<typeof import("@smithable/ai")>()),
  draftTranslation: vi.fn(),
}));
vi.mock(import("./ask.js"), async (load) => ({
  ...(await load()),
  providersFor: () => [{ name: "fixture" }],
}));
vi.mock(import("./generate.js"), async (load) => ({ ...(await load()), generate: async () => 0 }));

test("a translation draft keeps text filled by a person while the model was drafting", async () => {
  const dir = tempDir("smithable-translation-order-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields: { title: string! }
pages:
  tasks: { crud: Task }
`,
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  expect(await runOperation(dir, captureIo(), "addLanguage", { language: "sv" }, {})).toBe(0);
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<Awaited<ReturnType<typeof draftTranslation>>>();
  vi.mocked(draftTranslation).mockImplementationOnce(async ({ texts }) => {
    expect(texts["pages.tasks.title"]).toBeDefined();
    started.resolve();
    return finish.promise;
  });
  const draft = translate(dir, captureIo(), "sv");
  try {
    expect(
      await Promise.race([started.promise.then(() => "drafting"), draft.then(() => "finished")]),
    ).toBe("drafting");
    const person = captureIo();
    expect(
      await runOperation(
        dir,
        person,
        "setText",
        {
          path: ["pages", "tasks", "title"],
          text: "Mina uppgifter",
          language: "sv",
        },
        {},
      ),
      person.stderr,
    ).toBe(0);
  } finally {
    finish.resolve({ texts: { "pages.tasks.title": "Modellens uppgifter" }, usage: [] });
    await draft;
  }
  expect(readFileSync(join(dir, "smithable.content.sv.yml"), "utf8")).toContain("Mina uppgifter");
});
