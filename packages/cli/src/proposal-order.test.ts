import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { applyProposal } from "./ask.js";
import { generate } from "./generate.js";
import { ensureRepository } from "./git.js";
import { runOperation } from "./op.js";
import { projectRevision } from "./project-revision.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock(import("./generate.js"), async (original) => ({
  ...(await original()),
  generate: vi.fn(async () => 0),
}));

test("the second proposal step waits for renewed approval when a person changes the project between steps", async () => {
  const dir = tempDir("smithable-proposal-order-");
  const spec = join(dir, "smithable.yml");
  writeFileSync(
    spec,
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
  ensureRepository(dir);
  const started = Promise.withResolvers<void>();
  const finishFirst = Promise.withResolvers<void>();
  vi.mocked(generate).mockImplementationOnce(async () => {
    started.resolve();
    await finishFirst.promise;
    return 0;
  });
  const proposal = applyProposal(
    dir,
    captureIo(),
    "Add notes and description",
    {
      kind: "change",
      operations: [
        {
          op: "addField",
          args: { model: "Task", field: "notes", type: "string" },
          description: "Add notes",
          destructive: false,
        },
        {
          op: "addField",
          args: { model: "Task", field: "description", type: "string" },
          description: "Add description",
          destructive: false,
        },
      ],
      files: { spec: readFileSync(spec, "utf8") },
      usage: [],
    },
    projectRevision(dir),
  );
  expect(
    await Promise.race([started.promise.then(() => "generating"), proposal.then(() => "finished")]),
  ).toBe("generating");
  const personIo = captureIo();
  const person = runOperation(
    dir,
    personIo,
    "addField",
    { model: "Task", field: "reviewMemo", type: "string" },
    {},
  );
  finishFirst.resolve();
  expect(await person, personIo.stderr).toBe(0);
  const status = await proposal;
  const text = readFileSync(spec, "utf8");
  expect(text).toContain("notes: string");
  expect(text).toContain("reviewMemo: string");
  expect(status).toBe(1);
  expect(text).not.toContain("description: string");
});
