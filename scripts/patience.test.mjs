// The wait for a server a check started (patience.mjs, T3581).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { answers } from "./patience.mjs";

/** A server whose answer comes after a while, or never; how often it was asked. */
async function serving(t, afterMs, status = 200) {
  const asked = { times: 0 };
  const server = createServer((_request, response) => {
    asked.times++;
    if (afterMs !== undefined) setTimeout(() => response.writeHead(status).end(), afterMs);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { url: `http://127.0.0.1:${server.address().port}/health`, asked };
}

test("a first answer that takes longer than two seconds is waited for, not cut off and asked again", async (t) => {
  const { url, asked } = await serving(t, 2500);
  assert.equal(await answers(url), true);
  assert.equal(asked.times, 1);
});

test("a server that never answers, or only refuses, ends the wait when its time is up", async (t) => {
  const silent = await serving(t, undefined);
  assert.equal(await answers(silent.url, { seconds: 1 }), false);
  const failing = await serving(t, 0, 500);
  assert.equal(await answers(failing.url, { seconds: 1 }), false);
  assert.ok(failing.asked.times > 1, "asked again after a refusal");
});

test("a server that has ended is not waited for", async () => {
  const started = Date.now();
  assert.equal(await answers("http://127.0.0.1:9/health", { gone: () => true }), false);
  assert.ok(Date.now() - started < 1000);
});
