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

// A wait that never ends fails here in a minute, on a loaded machine too (T5201).
const ENDS = { timeout: 60_000 };

test(
  "a first answer that takes longer than two seconds is waited for, not cut off and asked again",
  ENDS,
  async (t) => {
    const { url, asked } = await serving(t, 2500);
    assert.equal(await answers(url), true);
    assert.equal(asked.times, 1);
  },
);

// One server each: a test cut off by its time would start its second with nobody left to close it.
test("a server that never answers ends the wait when its time is up", ENDS, async (t) => {
  const { url } = await serving(t, undefined);
  assert.equal(await answers(url, { seconds: 1 }), false);
});

test("a server that only refuses ends the wait when its time is up", ENDS, async (t) => {
  const { url } = await serving(t, 0, 500);
  assert.equal(await answers(url, { seconds: 1 }), false);
});

test("a server that refuses is asked again", ENDS, async (t) => {
  const { url, asked } = await serving(t, 0, 500);
  // Ended by the second question, not by a time a loaded machine may use up on the first (T5201).
  assert.equal(await answers(url, { seconds: 50, gone: () => asked.times > 1 }), false);
  assert.equal(asked.times, 2);
});

test("a server that has ended is not waited for", ENDS, async (t) => {
  const { url, asked } = await serving(t, 0);
  const { mock } = t.mock.method(globalThis, "setTimeout");
  assert.equal(await answers(url, { gone: () => true }), false);
  assert.equal(asked.times, 0);
  assert.equal(mock.callCount(), 0);
});
