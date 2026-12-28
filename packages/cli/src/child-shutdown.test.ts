import { spawn } from "node:child_process";
import { constants } from "node:os";
import { expect, test, vi } from "vitest";
import { SHUTDOWN_SIGNALS } from "./child-shutdown.js";

const helper = new URL("./child-shutdown.ts", import.meta.url).href;
const leaf = `
  console.log("ready");
  process.send?.("ready");
  setInterval(() => {}, 1_000);
`;

function fixture(leaderEnds: boolean, hostSignal?: (typeof SHUTDOWN_SIGNALS)[number]) {
  const leader = `
    const { spawn } = require("node:child_process");
    console.log("group", process.pid);
    const leaf = spawn(process.execPath, ["-e", ${JSON.stringify(leaf)}], {
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    if (${leaderEnds}) leaf.once("message", () => process.exit(0));
    setInterval(() => {}, 1_000);
  `;
  const cli = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { spawn } from "node:child_process";
       import { ownedChild } from ${JSON.stringify(helper)};
       ${
         hostSignal
           ? `process.once(${JSON.stringify(hostSignal)}, () => {
                setTimeout(() => console.log("host cleanup complete"), 50);
              });`
           : ""
       }
       ownedChild((detached) => spawn(process.execPath, ["-e", ${JSON.stringify(leader)}],
         { detached, stdio: "inherit" }));`,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  cli.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  cli.stderr.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
  let status: number | null | undefined;
  cli.on("close", (code) => {
    status = code;
  });
  return {
    cli,
    ready: () =>
      vi.waitFor(() => expect(output).toContain("ready"), { timeout: 5000, interval: 20 }),
    // Both the leader and its child inherit this pipe. "close" waits for every writer to go.
    async closed(code: number) {
      await vi.waitFor(() => expect(status, output).toBeDefined(), { timeout: 8000, interval: 20 });
      expect(status, output).toBe(code);
    },
    output: () => output,
    clean() {
      if (status !== undefined) return;
      const group = /\bgroup (\d+)/.exec(output)?.[1];
      if (group)
        try {
          process.kill(-Number(group), "SIGKILL");
        } catch {}
      cli.kill("SIGKILL");
    },
  };
}

test.skipIf(process.platform === "win32").each(SHUTDOWN_SIGNALS)(
  "forward %s and leave no child holding the pipe",
  async (signal) => {
    const running = fixture(false);
    try {
      await running.ready();
      expect(running.cli.kill(signal)).toBe(true);
      await running.closed(128 + constants.signals[signal]);
    } finally {
      running.clean();
    }
  },
);

test.skipIf(process.platform === "win32").each(SHUTDOWN_SIGNALS)(
  "leave %s cleanup to a host that registered a once listener before spawning",
  async (signal) => {
    const running = fixture(false, signal);
    try {
      await running.ready();
      expect(running.cli.kill(signal)).toBe(true);
      await running.closed(0);
      expect(running.output()).toContain("host cleanup complete");
    } finally {
      running.clean();
    }
  },
);

test.skipIf(process.platform === "win32")(
  "a child's exit ends the group it leaves behind",
  async () => {
    const running = fixture(true);
    try {
      await running.ready();
      await running.closed(0);
    } finally {
      running.clean();
    }
  },
);
