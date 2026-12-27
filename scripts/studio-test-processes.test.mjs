// A fixture's Studio that does not start says which it was, at once, and why (T6115).
import assert from "node:assert/strict";
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { afterEach, test } from "node:test";
import { startStudioFixture, studioPort, studioReady } from "./studio-test-processes.mjs";

let studio;
let server;
afterEach(() => {
  studio?.kill("SIGKILL");
  server?.close();
  studio = server = undefined;
});
const node = (code, options) => {
  studio = startStudioFixture(["-e", code], options);
  return studio;
};
const never = () => false;

test("one that ends before it is ready fails at once, with its exit and its last words", async () => {
  const began = Date.now();
  await assert.rejects(
    studioReady(
      node('console.error("Port 5 is taken by another program."); process.exit(1)'),
      never,
    ),
    {
      message:
        /^Studio ended by itself after \d+ ms \(exit 1\) before it was ready\. It said:\nPort 5 is taken by another program\.$/,
    },
  );
  assert.ok(Date.now() - began < 20_000);
});

test("one that runs and is not ready in time is said to run, and to have said nothing", async () => {
  await assert.rejects(studioReady(node("setInterval(() => {}, 1000)"), never, 300), {
    message: "Studio still runs but was not ready after 300 ms. It said nothing.",
  });
});

test("a secret it was given is not in the failure", async () => {
  const env = { ...process.env, SMITHABLE_STUDIO_TOKEN: "a-token-of-the-test" };
  await assert.rejects(
    studioReady(
      node('console.log("it has " + process.env.SMITHABLE_STUDIO_TOKEN); process.exit(3)', { env }),
      never,
    ),
    ({ message }) => message.includes("it has ***") && !message.includes("a-token-of-the-test"),
  );
});

// Linux keeps such a port for a minute; other systems give it at once.
test("a port whose connection has just closed is passed over, and so is one whose next is taken", {
  skip: process.platform !== "linux",
}, async () => {
  server = createServer((socket) => socket.resume()).listen(0, "127.0.0.1");
  await once(server, "listening");
  const taken = server.address().port;
  const client = connect({ host: "127.0.0.1", port: taken });
  await once(client, "connect");
  const closed = client.localPort;
  client.end();
  await once(client, "close");
  const ready = await studioPort();
  const picks = [closed, taken - 1, taken, ready];
  assert.equal(await studioPort(() => picks.shift()), ready);
  assert.deepEqual(picks, []);
});

test("the ports are below the ones a system gives to connections", async () => {
  for (let i = 0; i < 20; i++) {
    const port = await studioPort();
    assert.ok(port >= 20000 && port + 1 < 32768, String(port));
  }
});
