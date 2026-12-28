import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { FailedAnswerError, ModelTimeoutError } from "@smithable/ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { claudeCode } from "./claude-code.js";
import { claudeCodeCoder, coderFromEnv } from "./code.js";

// A stand-in `claude` on the PATH, run as the provider and as the coder: no model is called.

/** More than Linux takes in one argument (128 KiB). */
const PROMPT = "Prompt å. ".repeat(25_000);

const ENVELOPE = {
  type: "result",
  subtype: "success",
  result: "done",
  structured_output: { a: 1 },
  usage: { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 7 },
  total_cost_usd: 0.002,
  modelUsage: { "claude-haiku-5-5": {} },
};

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "smithable-claude-run-"));
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "app"));
  vi.stubEnv("PATH", `${join(dir, "bin")}${delimiter}${process.env.PATH}`);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

/** Puts a `claude` on the PATH that runs `body`, given `seen(name, text)`, `prompt()` and `answer`. */
function standIn(body: string) {
  const file = join(dir, "bin", "claude");
  writeFileSync(
    file,
    `#!${process.execPath}
const fs = require("node:fs");
const seen = (name, text) => fs.writeFileSync(${JSON.stringify(dir)} + "/" + name, text);
const prompt = () => fs.readFileSync(0, "utf8");
const answer = (extra) => fs.writeSync(1, JSON.stringify({ ...${JSON.stringify(ENVELOPE)}, ...extra }));
${body}
`,
  );
  chmodSync(file, 0o755);
}

const seen = (name: string) => readFileSync(join(dir, name), "utf8");

const provider = (limit?: number) =>
  claudeCode(undefined, limit).complete({ system: "Answer.", user: PROMPT, schema: {} });
const coder = (limit?: number) => {
  vi.stubEnv("SMITHABLE_CODER", "claude-code");
  const as = limit === undefined ? coderFromEnv() : claudeCodeCoder(undefined, limit);
  if (!as) throw new Error("no coder");
  return as.run(join(dir, "app"), PROMPT, "src/custom");
};

const failure = (call: Promise<unknown>): Promise<Error> =>
  call.then(
    () => {
      throw new Error("it did not fail");
    },
    (error) => error,
  );

const both: [string, (limit?: number) => Promise<unknown>][] = [
  ["the provider", provider],
  ["the coder", coder],
];

test.each(both)("%s sends the prompt on standard input, never as an argument", async (_, call) => {
  standIn(
    `seen("args", JSON.stringify(process.argv.slice(2))); seen("prompt", prompt()); answer();`,
  );
  expect(await call()).toMatchObject({
    model: "claude-haiku-5-5",
    inputTokens: 120,
    outputTokens: 7,
  });
  expect(PROMPT).toHaveLength(250_000);
  expect(seen("prompt") === PROMPT).toBe(true);
  expect(seen("args")).toContain('"-p"');
  expect(seen("args")).not.toContain("Prompt å");
});

test.each(both)("%s keeps error output apart from the answer", async (_, call) => {
  standIn(`prompt(); fs.writeSync(2, "Warning: an old setting\\n"); answer();`);
  expect(await call()).toMatchObject({ model: "claude-haiku-5-5" });
});

test.each(both.flatMap(([who, call]) => [0, 1].map((exit) => [who, exit, call] as const)))(
  "%s reads a failed run's verdict at exit %i, without the prompt",
  async (_, exit, call) => {
    standIn(
      `const text = prompt(); fs.writeSync(2, text.slice(0, 1000)); answer({ is_error: true, subtype: "error_during_execution", result: text.slice(0, 1000) }); process.exitCode = ${exit};`,
    );
    const error = await failure(call());
    expect(error).toBeInstanceOf(FailedAnswerError);
    expect(error.message).toBe("Claude Code ended without an answer (error_during_execution).");
    expect((error as FailedAnswerError).completion).toMatchObject({ text: "", inputTokens: 120 });
  },
);

test.each(both)("%s outlives a claude that ends before it reads its prompt", async (_, call) => {
  standIn("process.exit(3);");
  expect((await failure(call())).message).toBe("claude exited with 3");
});

test.each(both)("%s stops a claude that takes too long", async (_, call) => {
  standIn(
    `prompt(); process.on("SIGTERM", () => { seen("stopped", ""); process.exit(0); }); setInterval(() => {}, 1000);`,
  );
  const error = await failure(call(1500));
  expect(error).toBeInstanceOf(ModelTimeoutError);
  expect(error.message).toContain("1.5 seconds");
  expect(existsSync(join(dir, "stopped"))).toBe(true);
});

test("a run that is stopped does not wait for what claude started", async () => {
  standIn(
    `prompt(); require("node:child_process").spawn("sleep", ["8"], { stdio: "inherit" }); setInterval(() => {}, 1000);`,
  );
  const started = Date.now();
  expect(await failure(provider(1500))).toBeInstanceOf(ModelTimeoutError);
  expect(Date.now() - started).toBeLessThan(6000);
});

test("a coder's own command may end before it reads its prompt", async () => {
  vi.stubEnv("SMITHABLE_CODER", "");
  vi.stubEnv("SMITHABLE_CODER_COMMAND", "exit 0");
  await expect(coderFromEnv()?.run(join(dir, "app"), PROMPT, "src/custom")).resolves.toMatchObject({
    provider: "command",
  });
});
