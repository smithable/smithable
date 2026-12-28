import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { test } from "node:test";
import { op, passOn, stop, studioEnv, write } from "./studio-fixture.mjs";

test("the fixture's environment holds no keys, mail or Smithable settings, and its own config", () => {
  process.env.SMITHABLE_FIXTURE_PROBE = "1";
  process.env.SMTP_FIXTURE_PROBE = "1";
  try {
    const env = studioEnv("/fixture");
    assert.equal(env.SMITHABLE_FIXTURE_PROBE, undefined);
    assert.equal(env.SMTP_FIXTURE_PROBE, undefined);
    assert.equal(env.XDG_CONFIG_HOME, join("/fixture", "config"));
    assert.equal(env.PATH, process.env.PATH);
  } finally {
    delete process.env.SMITHABLE_FIXTURE_PROBE;
    delete process.env.SMTP_FIXTURE_PROBE;
  }
});

test("op sends what Studio's client sends and fails on a refusal", async () => {
  const seen = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    seen.push({
      path: request.url,
      header: request.headers["x-smithable"],
      body: JSON.parse(body),
    });
    const ok = seen.at(-1).body.name === "addField";
    response.end(JSON.stringify({ ok, output: ok ? "" : "refused here" }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await op(base, "addField", { model: "A" })).ok, true);
    await assert.rejects(op(base, "removeModel", { model: "A" }), /refused here/);
    assert.deepEqual(seen[0], {
      path: "/api/op",
      header: "1",
      body: { name: "addField", args: { model: "A" } },
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("a write has a connection of its own and is sent once, also when that is reset (T3712)", async () => {
  const ports = [];
  let headers;
  const server = createServer((request, response) => {
    ports.push(request.socket.remotePort);
    headers = request.headers;
    if (request.url === "/silent") return;
    if (request.url === "/reset") return request.socket.resetAndDestroy();
    response.statusCode = request.url === "/empty" ? 205 : 409;
    response.setHeader("set-cookie", ["a=1", "b=2"]);
    response.end(JSON.stringify({ method: request.method }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const method of ["POST", "DELETE"]) {
      const answer = await write(`${base}/api/op`, { method, body: "{}" });
      assert.equal(answer.ok, false);
      assert.equal(answer.status, 409);
      assert.deepEqual(await answer.json(), { method });
      assert.deepEqual(answer.headers.getSetCookie(), ["a=1", "b=2"]);
    }
    assert.notEqual(ports[0], ports[1]);
    await assert.rejects(write(`${base}/reset`), { code: "ECONNRESET" });
    assert.equal(ports.length, 3);
    await assert.rejects(write(`${base}/silent`, { limit: 50 }), { name: "AbortError" });
    assert.ok(ports.length <= 4); // on a loaded machine the limit can end it before it arrives
    assert.equal(await (await write(`${base}/empty`)).text(), "");
    const postDataBuffer = () => Buffer.from("{}");
    const own = { method: () => "PUT", url: () => `${base}/api/op`, postDataBuffer };
    await passOn({ ...own, allHeaders: async () => ({ "accept-encoding": "br", origin: "o" }) });
    assert.equal(headers.origin, "o");
    assert.equal(headers["accept-encoding"], undefined);
    assert.equal(headers["x-smithable"], undefined, "a header the page left out stays out");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("stop ends the whole process group, and nothing started is no error", {
  skip: !existsSync("/proc"),
}, async () => {
  await stop(undefined);
  const stubborn =
    "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('up')";
  const studio = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(stubborn)}], { stdio: "inherit" }); setInterval(() => {}, 1000)`;
  const leader = spawn(process.execPath, ["-e", studio], {
    detached: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  await new Promise((resolve) => leader.stdout.once("data", resolve));
  // Studio exits on SIGTERM; what it started and ignores SIGTERM still goes with the group.
  await stop({ server: leader });
  assert.notEqual(leader.exitCode ?? leader.signalCode, null);
  // Killed processes linger as zombies until reaped, longer where PID 1 reaps slowly: count only
  // the group's processes that still run.
  const gone = () =>
    readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .every((pid) => {
        try {
          const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
          const [state, , group] = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
          return state === "Z" || Number(group) !== leader.pid;
        } catch {
          return true;
        }
      });
  for (let wait = 0; wait < 40 && !gone(); wait++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(gone(), "the group outlived stop");
});
