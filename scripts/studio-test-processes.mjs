import { execFileSync, spawn } from "node:child_process";
import { readdirSync, readlinkSync, realpathSync } from "node:fs";
import { createServer } from "node:net";
import { sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/** Live processes in a test's own temporary project, including detached previews. */
export function fixturePids(directory) {
  const root = realpathSync(directory);
  const inside = (cwd) => cwd === root || cwd.startsWith(root + sep);
  if (process.platform === "linux") {
    return readdirSync("/proc")
      .filter((name) => /^\d+$/.test(name))
      .filter((pid) => {
        try {
          return inside(readlinkSync(`/proc/${pid}/cwd`));
        } catch (error) {
          if (["ENOENT", "ESRCH", "EACCES", "EPERM"].includes(error.code)) return false;
          throw error;
        }
      })
      .map(Number);
  }
  // macOS has no /proc. Ask lsof for the same working-directory evidence.
  const paths = execFileSync("lsof", ["-nP", "-d", "cwd", "-Fpn"], { encoding: "utf8" });
  return paths
    .split(/^p/m)
    .filter((record) => record.split("\n").some((line) => line[0] === "n" && inside(line.slice(1))))
    .map((record) => Number.parseInt(record, 10));
}

async function waitFor(check, milliseconds) {
  const deadline = Date.now() + milliseconds;
  while (!check()) {
    if (Date.now() >= deadline) return false;
    await delay(100);
  }
  return true;
}

/** Stop Studio through its shutdown handler first, then stop and verify its fixture processes. */
export async function stopStudioFixture(studio, directory) {
  const stopped = () => !studio?.pid || studio.exitCode !== null || studio.signalCode !== null;
  let graceful = true;
  if (!stopped()) {
    studio.kill("SIGTERM");
    // Wide, for a machine under load (T1561): the wait ends as soon as Studio has, so only a
    // failure costs it. A caller's timeout must cover about 60 s.
    graceful = await waitFor(stopped, 30_000);
    if (!graceful) {
      console.warn("Studio was still running 30 s after SIGTERM");
      studio.kill("SIGKILL");
    }
  }
  await waitFor(stopped, 2000);
  const empty = () => fixturePids(directory).length === 0;
  if (await waitFor(() => stopped() && empty(), 15_000)) return graceful;
  console.warn(
    `Not stopped: Studio ${stopped() ? "exited" : "running"}, PIDs ${fixturePids(directory).join(", ")}`,
  );

  // Once Studio is stopped it cannot restart a preview. Signal only processes in this fixture.
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    for (const pid of fixturePids(directory)) {
      if (pid === process.pid || pid === process.ppid) continue;
      if (!fixturePids(directory).includes(pid)) continue;
      try {
        process.kill(pid, signal);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    if (await waitFor(() => stopped() && empty(), 2000)) return false;
  }
  throw new Error(
    `Studio fixture did not stop: ${directory} (PIDs: ${fixturePids(directory).join(", ")})`,
  );
}

const free = (port) =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });

/**
 * A port for a fixture's Studio, new each time: it and the next one, its preview's, are free. Off
 * the gates' port ranges, and below the ports a system gives to connections (from 32768 on Linux):
 * one of those stays taken for a minute after its connection closed, and Studio, which does not
 * start on a taken port, then ended at once in a test run that makes many connections (T6115).
 */
export async function studioPort(pick = () => 20000 + Math.floor(Math.random() * 6000) * 2) {
  for (let tries = 0; tries < 50; tries++) {
    const port = pick();
    if ((await free(port)) && (await free(port + 1))) return port;
  }
  throw new Error("No two free ports for Studio in 50 tries");
}

const SECRET = /TOKEN|SECRET|PASSWORD|KEY/i;
const told = new WeakMap();

/**
 * Starts a fixture's Studio (`args` after node), in a process group of its own, and keeps what it
 * says for studioReady. `input` is written to its standard input.
 */
export function startStudioFixture(args, { env = process.env, input, ...options } = {}) {
  const studio = spawn(process.execPath, args, {
    ...options,
    env,
    detached: true,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
  studio.stdin?.end(input);
  const began = Date.now();
  // Each stream by itself: mixed as they come, one could stand inside a secret said on the other.
  const said = { stdout: "", stderr: "" };
  for (const name of ["stdout", "stderr"])
    studio[name].setEncoding("utf8").on("data", (text) => {
      said[name] += text;
    });
  let ended;
  studio.once("error", (error) => {
    ended ??= `could not be started: ${error.message}`;
  });
  // On "close", when all it said has been read.
  studio.once("close", (code, signal) => {
    ended ??= `ended by itself after ${Date.now() - began} ms (${signal ?? `exit ${code}`})`;
  });
  told.set(studio, {
    ended: () => ended,
    // A secret the fixture was given, in its environment or its input, is never in a test's log: it
    // is taken out first, and the end is cut after, so no part of one is left.
    said: () => {
      const secrets = [
        ...Object.entries(env).flatMap(([name, value]) => (SECRET.test(name) ? [value ?? ""] : [])),
        // Each text in it as it was sent, and as a program that read the JSON says it.
        ...[...(input ?? "").matchAll(/"((?:[^"\\]|\\.)*)"/g)].flatMap(([sent, raw]) => [
          raw,
          JSON.parse(sent),
        ]),
      ]
        .filter(Boolean)
        .sort((a, b) => b.length - a.length);
      return Object.values(said)
        .map((text) =>
          secrets
            .reduce((left, secret) => left.replaceAll(secret, "***"), text)
            .slice(-4000)
            .trim(),
        )
        .filter(Boolean)
        .join("\n");
    },
  });
  return studio;
}

/**
 * Waits until `ready` answers true. A Studio that ended is a failure at once, not a slow one after
 * the whole wait, and either says which it was and what Studio said last.
 */
export async function studioReady(studio, ready, milliseconds = 60_000) {
  const { ended, said } = told.get(studio);
  const words = () => (said() ? `It said:\n${said()}` : "It said nothing.");
  const until = Date.now() + milliseconds;
  for (;;) {
    if (await ready()) return;
    if (ended()) throw new Error(`Studio ${ended()} before it was ready. ${words()}`);
    if (Date.now() > until)
      throw new Error(`Studio still runs but was not ready after ${milliseconds} ms. ${words()}`);
    await delay(100);
  }
}
