import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { ensureRepository, git } from "./git.js";
import { ProjectBusyError, withProjectMutationSync } from "./project-mutation.js";
import { redo } from "./redo.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undo, undoChange } from "./undo.js";

const { afterGit } = vi.hoisted(() => ({
  afterGit: { current: undefined as ((dir: string, args: string[]) => void) | undefined },
}));

vi.mock(import("./git.js"), async (load) => {
  const gitModule = await load();
  return {
    ...gitModule,
    git(dir: string, args: string[]) {
      const result = gitModule.git(dir, args);
      afterGit.current?.(dir, args);
      return result;
    },
  };
});

vi.mock(import("./generate.js"), async (load) => ({ ...(await load()), generate: async () => 0 }));

function project() {
  const dir = tempDir("smithable-history-order-");
  const spec = join(dir, "smithable.yml");
  writeFileSync(
    spec,
    `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields:
      title: string!
pages:
  tasks: { crud: Task }
`,
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  ensureRepository(dir);
  const commitField = (field: string) => {
    const current = readFileSync(spec, "utf8");
    writeFileSync(spec, current.replace("pages:", `      ${field}: string\npages:`));
    expect(git(dir, ["add", "smithable.yml"]).ok).toBe(true);
    const trailer = JSON.stringify({
      op: "addField",
      args: { model: "Task", field, type: "string" },
    });
    expect(
      git(dir, ["commit", "-m", `smithable: Add ${field}\n\nSmithable-Op: ${trailer}`]).ok,
    ).toBe(true);
    return git(dir, ["rev-parse", "HEAD"]).out;
  };
  return { dir, spec, commitField };
}

function competingCommit(fixture: ReturnType<typeof project>, after: "log" | "show") {
  let committed = false;
  afterGit.current = (dir, args) => {
    if (dir !== fixture.dir || args[0] !== after) return;
    if (after === "log" && args[1] !== "--format=%H%x1f%s%x1f%b%x1e") return;
    if (after === "show" && args[2] !== "--format=%b") return;
    afterGit.current = undefined;
    try {
      withProjectMutationSync(fixture.dir, () => fixture.commitField("review"));
      committed = true;
    } catch (error) {
      if (!(error instanceof ProjectBusyError)) throw error;
    }
  };
  return () => {
    afterGit.current = undefined;
    if (!committed) withProjectMutationSync(fixture.dir, () => fixture.commitField("review"));
    return committed;
  };
}

test("undo by ID does not undo a newer change committed after the target was read", async () => {
  const p = project();
  const target = p.commitField("notes");
  const finish = competingCommit(p, "log");
  try {
    await undoChange(p.dir, captureIo(), target);
  } finally {
    finish();
  }
  expect(readFileSync(p.spec, "utf8")).toContain("review: string");
});

test("redo does not reuse an old redo target after another writer commits", async () => {
  const p = project();
  p.commitField("notes");
  expect(undo(p.dir, captureIo())).toBe(0);
  const finish = competingCommit(p, "show");
  let otherWentFirst = false;
  try {
    await redo(p.dir, captureIo());
  } finally {
    otherWentFirst = finish();
  }
  const spec = readFileSync(p.spec, "utf8");
  expect(spec).toContain("review: string");
  if (otherWentFirst) expect(spec).not.toContain("notes: string");
});
