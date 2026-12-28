import assert from "node:assert/strict";
import { test } from "node:test";
import { heldRoute } from "./held-route.mjs";

test("a held request is answered before its route is removed (T4719)", async () => {
  const order = [];
  const hold = Promise.withResolvers();
  const handler = heldRoute(async (route) => {
    await hold.promise;
    order.push(`answered ${route}`);
  });
  const page = {
    unroute: async (url, removed) => order.push(`removed ${url} ${removed === handler}`),
  };
  handler("first");
  handler("second");
  const removal = handler.remove(page, "**/api/op");
  await Promise.resolve();
  assert.deepEqual(order, []);
  hold.resolve();
  await removal;
  assert.deepEqual(order, ["answered first", "answered second", "removed **/api/op true"]);
});

test("a request that comes while another is waited for is answered first too", async () => {
  const order = [];
  const holds = [Promise.withResolvers(), Promise.withResolvers()];
  const handler = heldRoute(async (i) => {
    await holds[i].promise;
    order.push(i);
  });
  handler(0);
  const removal = handler.remove({ unroute: async () => order.push("removed") }, "**/x");
  handler(1);
  holds[0].resolve();
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(order, [0]);
  holds[1].resolve();
  await removal;
  assert.deepEqual(order, [0, 1, "removed"]);
});

test("a removal that fails, on a page that is gone, is no failure of its own", async () => {
  const gone = async () => {
    throw new Error("Target closed");
  };
  await heldRoute(async () => {}).remove({ unroute: gone, isClosed: () => true }, "**/x");
});

test("a request that never gets its answer does not hold the removal for ever", async (t) => {
  const said = t.mock.method(console, "error", () => {});
  const removed = [];
  const handler = heldRoute(() => new Promise(() => {}), 20);
  handler("request");
  await handler.remove({ unroute: async (url) => removed.push(url) }, "**/x");
  assert.deepEqual(removed, ["**/x"]);
  assert.match(said.mock.calls[0].arguments[0], /1 held without an answer/);
});

test("an answer after the removal gave up on it is no failure, and a removal that stalls ends", async (t) => {
  const said = t.mock.method(console, "error", () => {});
  const hold = Promise.withResolvers();
  const handler = heldRoute(async () => {
    await hold.promise;
    throw new Error("Route is already handled!");
  }, 20);
  const answering = handler("request");
  await handler.remove({ unroute: () => new Promise(() => {}) }, "**/x");
  assert.match(said.mock.calls[1].arguments[0], /removal did not end/);
  hold.resolve();
  await answering;
});

test("an answer that fails still lets the route go, and its error stays the handler's", async () => {
  const removed = [];
  const handler = heldRoute(async () => {
    throw new Error("page closed");
  });
  const failing = assert.rejects(handler("request"), /page closed/);
  await handler.remove({ unroute: async (url) => removed.push(url) }, "**/x");
  await failing;
  assert.deepEqual(removed, ["**/x"]);
});
