import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { test } from "node:test";
import { gatePorts, listening } from "./gate-ports.mjs";
import { APP_LIMIT, APP_OFFSETS, appBases, claimPort, devServerArgs } from "./ports.mjs";

test("the gate checks each example's six ports and Studio's six", () => {
  assert.deepEqual(
    gatePorts(7000, 7600, 2),
    [
      7000, 7100, 7200, 7300, 7400, 7450, 7001, 7101, 7201, 7301, 7401, 7451, 7600, 7601, 7602,
      7603, 7604, 7605,
    ],
  );
});

test("no two examples share a port, for every example there is and up to the limit", () => {
  const examples = readdirSync(new URL("../examples", import.meta.url), {
    withFileTypes: true,
  }).filter((e) => e.isDirectory()).length;
  assert.ok(examples <= APP_LIMIT, `${examples} examples, room for ${APP_LIMIT}`);
  for (const base of [4400, 6400, 7000, 8600])
    for (const count of [examples, APP_LIMIT]) {
      const ports = appBases(base, count).flatMap((b) => APP_OFFSETS.map((offset) => b + offset));
      assert.equal(new Set(ports).size, count * APP_OFFSETS.length);
    }
  assert.throws(() => appBases(4400, APP_LIMIT + 1), /do not fit apart/);
});

test("test-apps.mjs takes every port it adds from APP_PORT", () => {
  const script = readFileSync(new URL("test-apps.mjs", import.meta.url), "utf8");
  assert.deepEqual(script.match(/\bport\s*[+-]\s*\d+/g), null);
});

test("a server is not started on a port that already answers", async (t) => {
  for (const host of ["127.0.0.1", "::1"]) {
    const server = createServer((socket) => socket.destroy());
    t.after(() => {
      if (server.listening) server.close();
    });
    // Choose a port below the usual ephemeral ranges so the kernel does not hand it back
    // to another socket between the close and the next probe.
    for (let attempt = 0; ; attempt++) {
      server.listen(randomInt(10_000, 30_000), host);
      try {
        await once(server, "listening");
        break;
      } catch (error) {
        if (error.code !== "EADDRINUSE" || attempt === 9) throw error;
      }
    }
    const { port } = server.address();
    await assert.rejects(claimPort(port, "support", 300), new RegExp(`port ${port} .*support`));
    // Release only after a retry actually reaches the held port.
    let probes = 0;
    server.on("connection", () => {
      if (++probes === 2) server.close();
    });
    await claimPort(port, "support");
    assert.equal(probes, 2);
  }
});

test("an app's dev server listens on 127.0.0.1, on the port it is given and no other", () => {
  const args = devServerArgs(4500);
  assert.equal(args[args.indexOf("--host") + 1], "127.0.0.1");
  assert.equal(args[args.indexOf("--port") + 1], "4500");
  assert.ok(args.includes("--strictPort"));
});

test("the scripts that start a dev server and ask it on localhost take its arguments from there", () => {
  for (const name of ["test-apps", "dev-app", "test-visual", "bench-m7", "bench-ten-changes"]) {
    const script = readFileSync(new URL(`${name}.mjs`, import.meta.url), "utf8");
    assert.match(script, /\.\.\.devServerArgs\(port\)/i, name);
    assert.doesNotMatch(script, /"--strictPort"/, name);
  }
});

test("a base whose ports include a refused one is passed over, as test-apps-parallel does", () => {
  // 6000 (X11) is refused: 5700's +300 reaches it, so the first example moves on.
  assert.deepEqual(appBases(5700, 2), [5701, 5702]);
});

test("ss's listening sockets are read with their pids, any address form", () => {
  const held = listening(
    [
      'LISTEN 0      511        127.0.0.1:7200       0.0.0.0:*    users:(("node",pid=949219,fd=21))',
      "LISTEN 0      511             [::1]:7201          [::]:*",
      'LISTEN 0      4096                *:7202             *:*    users:(("vite",pid=12,fd=3))',
      "",
    ].join("\n"),
  );
  assert.deepEqual(
    [...held],
    [
      [7200, { name: "node", pid: 949219 }],
      [7201, undefined],
      [7202, { name: "vite", pid: 12 }],
    ],
  );
});
