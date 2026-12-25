// Studio's Undo names the change it was shown for: when another one came since, that one is not
// undone in its place (T5149).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { git } from "./git.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { undoRoute } from "./studio-routes-undo.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const spec = (name: string) => `smithable: 0.1\napp:\n  name: ${name}\n`;

/** An app with two changes, oldest first. */
function app() {
  const dir = tempDir("smithable-undo-route-");
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  const commit = (name: string, message: string) => {
    writeFileSync(join(dir, "smithable.yml"), spec(name));
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", message]);
    return git(dir, ["rev-parse", "HEAD"]).out;
  };
  commit("One", "smithable: start of history");
  const changes = ["Two", "Three"].map((name) =>
    commit(name, `smithable: Name it ${name}\n\nSmithable-Snapshot: none\n`),
  );
  return { dir, first: changes[0] as string, second: changes[1] as string };
}

async function undo(dir: string, data: Record<string, unknown>) {
  let answer: Record<string, unknown> = {};
  let status = 200;
  const undoResult = vi.fn();
  const ctx = {
    dir,
    installed: () => [],
    timeChange: () => ({}),
    undoing: (_: unknown, work: () => unknown) => work(),
    capture: async (work: (io: object) => Promise<number>) => {
      const io = captureIo();
      const code = await work(io);
      return { ok: code === 0, output: io.stdout + io.stderr };
    },
    restored: vi.fn(),
    changed: vi.fn(),
    undoResult,
  } as unknown as StudioContext;
  const x = {
    req: { method: "POST" },
    url: new URL("http://studio/api/undo"),
    json: (value: Record<string, unknown>, code = 200) => {
      answer = value;
      status = code;
      return true;
    },
    body: async () => data,
  } as unknown as Exchange;
  expect(await undoRoute(ctx, x)).toBe(true);
  return { answer, status, undoResult };
}
const head = (dir: string) => git(dir, ["log", "-1", "--format=%s"]).out;

test("a change that is no longer the newest is refused, and nothing is undone", async () => {
  const { dir, first } = app();
  const { answer, undoResult } = await undo(dir, { newest: first });
  expect(answer).toMatchObject({ ok: false });
  expect(answer.output).toContain("Another change came between.");
  expect(head(dir)).toBe("smithable: Name it Three");
  expect(undoResult).not.toHaveBeenCalled();
});

test("the newest change is undone by its id, and without one as before", async () => {
  const { dir, first, second } = app();
  expect((await undo(dir, { newest: second })).answer).toMatchObject({
    ok: true,
    summary: "Undid: Name it Three.",
  });
  // The one before it is the newest in place now.
  expect((await undo(dir, { newest: second })).answer).toMatchObject({ ok: false });
  expect((await undo(dir, { newest: first })).answer).toMatchObject({ ok: true });
  const other = app();
  expect((await undo(other.dir, {})).answer).toMatchObject({ ok: true });
});

test("what is no change's id is refused", async () => {
  const { dir } = app();
  for (const newest of ["HEAD", "abc123", 7]) {
    const { status, answer } = await undo(dir, { newest });
    expect(status).toBe(400);
    expect(answer.ok).toBe(false);
  }
  expect(head(dir)).toBe("smithable: Name it Three");
});
