import assert from "node:assert/strict";
import { createServer } from "node:http";
import { afterEach, test } from "node:test";
import { failureNotes } from "./failure-notes.mjs";

/** A page with these folded texts, showing the preview's "Starting…" or not. */
const pageWith = (folded, starting) => ({
  locator: () => ({ locator: () => ({ allTextContents: async () => folded }) }),
  getByText: () => ({ count: async () => (starting ? 1 : 0) }),
});
let server;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});
const studio = (answer) =>
  new Promise((resolve) => {
    server = createServer(answer).listen(0, () =>
      resolve(`http://localhost:${server.address().port}`),
    );
  });

test("a notice's folded text is said, and nothing of a preview that is up (T4735)", async () => {
  assert.deepEqual(await failureNotes(pageWith(["EBUSY: app.db\n"], false), "http://localhost:1"), [
    "Technical details: EBUSY: app.db",
  ]);
  assert.deepEqual(await failureNotes(pageWith([], false), "http://localhost:1"), []);
});

test("a preview that is not up: what it answers and its last lines (T4669)", async () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
  const base = await studio((request, response) =>
    response.end(JSON.stringify(request.url === "/api/logs" ? lines : { ok: false })),
  );
  const [answers, log, ...more] = await failureNotes(pageWith([], true), base);
  assert.match(answers, /^The preview is not up; it answers: \{"ok":false\} \(\d+ ms\)$/);
  assert.equal(log, `Its last lines: ${lines.slice(-20).join("\n")}`);
  assert.deepEqual(more, []);
});

test("a Studio that never answers, and a page that is gone, hold nothing up", async () => {
  const base = await studio(() => {});
  const [answers, log] = await failureNotes(pageWith([], true), base, 50);
  assert.match(answers, /timeout/);
  assert.match(log, /timeout/);
  const gone = async () => {
    throw new Error("Target closed");
  };
  const closed = {
    locator: () => ({ locator: () => ({ allTextContents: gone }) }),
    getByText: () => ({ count: gone }),
  };
  assert.deepEqual(await failureNotes(closed, base, 50), []);
  const never = () => new Promise(() => {});
  const stalled = {
    locator: () => ({ locator: () => ({ allTextContents: never }) }),
    getByText: () => ({ count: never }),
  };
  assert.deepEqual(await failureNotes(stalled, base, 50), []);
});
