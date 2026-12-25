import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { ModelTimeoutError } from "@smithable/ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { bedrock } from "./bedrock.js";

// A stand-in `aws` on the PATH, run as a real command: nothing is reached and no model is called.

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "smithable-aws-run-"));
  vi.stubEnv("PATH", `${dir}${delimiter}${process.env.PATH}`);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** Puts an `aws` on the PATH that runs `body`, given `seen(value)`, which it is read by here. */
function standIn(body: string) {
  const file = join(dir, "aws");
  writeFileSync(
    file,
    `#!${process.execPath}
const fs = require("node:fs");
const seen = (value) => {
  fs.writeFileSync(${JSON.stringify(join(dir, "new"))}, JSON.stringify(value));
  fs.renameSync(${JSON.stringify(join(dir, "new"))}, ${JSON.stringify(join(dir, "seen"))});
};
${body}
`,
  );
  chmodSync(file, 0o755);
}
const seen = () => JSON.parse(readFileSync(join(dir, "seen"), "utf8"));

const call = () =>
  bedrock("eu.anthropic.claude-haiku-5-5", "eu-north-1").complete({
    system: "s",
    user: "u",
    schema: {},
  });

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("aws makes one attempt with no time limit of its own", async () => {
  standIn(`seen({ attempts: process.env.AWS_MAX_ATTEMPTS, args: process.argv.slice(2) });
fs.writeSync(1, JSON.stringify({ output: { message: { content: [{ toolUse: { input: { a: 1 } } }] } } }));`);
  expect((await call()).text).toBe('{"a":1}');
  expect(seen().attempts).toBe("1");
  expect(seen().args.join(" ")).toContain("--cli-read-timeout 0");
});

test("a silent aws is stopped after three minutes, also when what it started holds its pipes", async () => {
  // The helper ends by itself, should the test fail.
  standIn(`const { spawn } = require("node:child_process");
const helper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { stdio: "inherit" });
seen({ aws: process.pid, helper: helper.pid });
setInterval(() => {}, 1000);`);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const answer = call().catch((error) => error);
  while (!existsSync(join(dir, "seen"))) await new Promise((r) => setImmediate(r));
  const { aws, helper } = seen();
  try {
    vi.advanceTimersByTime(179_999);
    expect(alive(aws)).toBe(true);
    vi.advanceTimersByTime(1);
    const error = await answer;
    expect(error).toBeInstanceOf(ModelTimeoutError);
    expect(error.message).toBe(
      "The frontier model (eu.anthropic.claude-haiku-5-5) did not finish its answer within 3 minutes and was stopped.",
    );
    while (alive(aws)) await new Promise((r) => setImmediate(r));
  } finally {
    if (alive(helper)) process.kill(helper);
  }
});
