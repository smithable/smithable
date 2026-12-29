import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { saveNotFoundTrace } from "./not-found-trace.mjs";

const scratch = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-not-found-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// A stand-in for Playwright's page: a main frame and one preview frame showing `text`.
const pageShowing = (text, url) => {
  const main = { isDetached: () => false };
  const preview = {
    isDetached: () => false,
    url: () => url,
    locator: () => ({ innerText: async () => text }),
  };
  return { mainFrame: () => main, frames: () => [main, preview] };
};

/**
 * The times the trace gives its fetches. A fetch without one never ends here, which the test's own
 * timeout tells; how long the rest takes is the machine's load and says nothing (T5201).
 */
const deadlines = (t) => {
  const { mock } = t.mock.method(AbortSignal, "timeout");
  return () => mock.calls.map((call) => call.arguments[0]);
};

test("a preview answering Not found leaves the log, the answer, the route tree and the load", async (t) => {
  const server = createServer((req, res) => {
    if (req.url === "/api/logs") return res.end(JSON.stringify([{ line: "regenerated" }]));
    res.writeHead(404, { "x-from": "dev", "set-cookie": "session=s3cret" }).end("<p>Not Found</p>");
  });
  await new Promise((done) => server.listen(0, done));
  t.after(() => server.close());
  const studio = `http://localhost:${server.address().port}`;
  const into = scratch(t);
  const appDir = join(into, "app");
  mkdirSync(join(appDir, "src"), { recursive: true });
  writeFileSync(join(appDir, "src/routeTree.gen.ts"), "// the tree\n");

  const saved = await saveNotFoundTrace({
    page: pageShowing("Not Found", "/preview/customers/new"),
    studio,
    appDir,
    into,
  });
  assert.equal(saved.length, 4);
  assert.match(readFileSync(join(into, "not-found-logs.json"), "utf8"), /regenerated/);
  const answer = readFileSync(join(into, "not-found-answer.txt"), "utf8");
  assert.match(answer, /^GET http:\/\/localhost:\d+\/preview\/customers\/new\n404 /);
  assert.match(answer, /x-from: dev/);
  assert.match(answer, /set-cookie: \(left out\)/);
  assert.doesNotMatch(answer, /s3cret/);
  assert.match(answer, /<p>Not Found<\/p>/);
  assert.equal(readFileSync(join(into, "not-found-routeTree.gen.ts"), "utf8"), "// the tree\n");
  assert.match(readFileSync(join(into, "not-found-load.txt"), "utf8"), /^at .*\nload [\d.]+ /);
});

test("a preview showing its page leaves nothing", async (t) => {
  const into = scratch(t);
  const saved = await saveNotFoundTrace({
    page: pageShowing("Customers", "/preview/customers"),
    studio: "http://localhost:9",
    appDir: into,
    into,
  });
  assert.deepEqual(saved, []);
});

test("a server that never answers costs the deadline, and its parts say so", {
  timeout: 60_000,
}, async (t) => {
  const given = deadlines(t);
  const server = createServer(() => {});
  await new Promise((done) => server.listen(0, done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const into = scratch(t);
  const saved = await saveNotFoundTrace({
    page: pageShowing("Not Found", "/preview/x"),
    studio: `http://localhost:${server.address().port}`,
    appDir: into,
    into,
    deadline: 200,
  });
  assert.deepEqual(given(), [200, 200]);
  assert.equal(saved.length, 3);
  assert.match(readFileSync(join(into, "not-found-logs.json"), "utf8"), /^could not be read: /);
  assert.match(readFileSync(join(into, "not-found-answer.txt"), "utf8"), /^could not be read: /);
});

test("an answer whose body stalls after its headers still ends at the deadline", {
  timeout: 60_000,
}, async (t) => {
  const given = deadlines(t);
  const sent = [];
  const server = createServer((req, res) => {
    res.writeHead(404, { "content-type": "text/html" });
    res.write("<p>Not");
    sent.push(req.url);
  });
  await new Promise((done) => server.listen(0, done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const into = scratch(t);
  await saveNotFoundTrace({
    page: pageShowing("Not Found", "/preview/x"),
    studio: `http://localhost:${server.address().port}`,
    appDir: into,
    into,
    // Long enough for the headers to come first on a loaded machine.
    deadline: 2000,
  });
  assert.deepEqual(given(), [2000, 2000]);
  // A deadline that ran out before the headers came leaves the same file, and tells nothing here.
  assert.ok(sent.includes("/preview/x"), "the page's headers were not sent before the deadline");
  assert.match(readFileSync(join(into, "not-found-answer.txt"), "utf8"), /^could not be read: /);
});
