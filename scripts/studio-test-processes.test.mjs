// A fixture's Studio that does not start says which it was, at once, and why (T6115).
import { once } from "node:events";
import { connect, createServer } from "node:net";
import { afterEach, expect, test } from "vitest";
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
  await expect(
    studioReady(
      node('console.error("Port 5 is taken by another program."); process.exit(1)'),
      never,
    ),
  ).rejects.toThrow(
    /^Studio ended by itself after \d+ ms \(exit 1\) before it was ready\. It said:\nPort 5 is taken by another program\.$/,
  );
  expect(Date.now() - began).toBeLessThan(20_000);
});

test("one that runs and is not ready in time is said to run, and to have said nothing", async () => {
  await expect(studioReady(node("setInterval(() => {}, 1000)"), never, 300)).rejects.toThrow(
    "Studio still runs but was not ready after 300 ms. It said nothing.",
  );
});

test("a secret it was given is not in the failure", async () => {
  const env = { ...process.env, SMITHABLE_STUDIO_TOKEN: "a-token-of-the-test" };
  const failed = await studioReady(
    node('console.log("it has " + process.env.SMITHABLE_STUDIO_TOKEN); process.exit(3)', { env }),
    never,
  ).catch((error) => error.message);
  expect(failed).toContain("it has ***");
  expect(failed).not.toContain("a-token-of-the-test");
});

// Linux keeps such a port for a minute; other systems give it at once.
test.runIf(process.platform === "linux")(
  "a port whose connection has just closed is passed over, and so is one whose next is taken",
  async () => {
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
    expect(await studioPort(() => picks.shift())).toBe(ready);
    expect(picks).toEqual([]);
  },
);

test("the ports are below the ones a system gives to connections", async () => {
  for (let i = 0; i < 20; i++) {
    const port = await studioPort();
    expect(port).toBeGreaterThanOrEqual(20000);
    expect(port + 1).toBeLessThan(32768);
  }
});
