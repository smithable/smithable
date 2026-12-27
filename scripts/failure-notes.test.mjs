import assert from "node:assert/strict";
import { createServer } from "node:http";
import { afterEach, test } from "node:test";
import { failedStep, failureNotes, shownAlerts } from "./failure-notes.mjs";

/** A page with these folded texts, showing the preview's "Starting…" or not, and these alerts. */
const pageWith = (folded, starting, alerts = []) => ({
  locator: () => ({
    locator: () => ({ allTextContents: async () => folded }),
    evaluateAll: async () => alerts,
  }),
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
  // This server answers. The separate stalled-server case checks the abort path.
  const [answers, log, ...more] = await failureNotes(pageWith([], true), base, 30_000);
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

test("a step that fails while Studio shows a refused change begins with that refusal (T5233)", async () => {
  const folded = [
    'Add "pages: all" under roles.teacher in smithable.auth.yml.',
    "Migration #14 is applied in the database but not in the journal; the change is stopped.",
    "",
    "Migrating the development database failed. Nothing was changed.",
  ].join("\n");
  const sentence = "Smithable could not finish this change, so it was not applied.";
  const page = pageWith([folded], false, [`${sentence}\n${folded}\n\n`]);
  const file = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");
  const said = failedStep(
    "Who can: each tick one grant",
    new Error(`no defaultRole: teacher in smithable.auth.yml:\n${file}`),
    {
      alerts: await shownAlerts(page),
      after: ["see failure.png"],
      notes: await failureNotes(page, "http://localhost:1"),
    },
  ).split("\n");
  assert.deepEqual(said.slice(0, 7), [
    "  ✗ Who can: each tick one grant",
    `    Studio's alert: ${sentence}`,
    '      Add "pages: all" under roles.teacher in smithable.auth.yml.',
    "      Migration #14 is applied in the database but not in the journal; the change is stopped.",
    "      Migrating the development database failed. Nothing was changed.",
    "    no defaultRole: teacher in smithable.auth.yml:",
    "    line 0",
  ]);
  // Twelve lines of the step's own message as before, and the folded text is not said twice.
  assert.deepEqual(said.slice(-2), ["    line 10", "    see failure.png"]);
});

test("without an alert a failed step says what it said before", async () => {
  const error = new Error("fetch failed", { cause: { code: "ECONNREFUSED" } });
  const page = pageWith(["EBUSY: app.db\nretried"], false);
  assert.equal(
    failedStep("a step", error, {
      alerts: await shownAlerts(page),
      after: ["see failure.png"],
      notes: await failureNotes(page, "http://localhost:1"),
    }),
    [
      "  ✗ a step",
      "    fetch failed (ECONNREFUSED)",
      "    see failure.png",
      "    Technical details: EBUSY: app.db",
      "      retried",
    ].join("\n"),
  );
});

test("alerts of a page that is gone or never answers hold nothing up", async () => {
  const gone = async () => {
    throw new Error("Target closed");
  };
  assert.deepEqual(await shownAlerts({ locator: () => ({ evaluateAll: gone }) }, 50), []);
  const never = () => new Promise(() => {});
  assert.deepEqual(await shownAlerts({ locator: () => ({ evaluateAll: never }) }, 50), []);
});
