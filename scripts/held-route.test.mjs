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
