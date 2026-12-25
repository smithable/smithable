import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import {
  type Completion,
  FailedAnswerError,
  ModelTimeoutError,
  type Provider,
} from "@smithable/ai";
import { childOptions, scratchDir } from "./secrets.js";

/** How long an answer may take: a first draft's takes about a minute. */
const ANSWER_LIMIT = 600_000;

/** How long a stopped `claude` has to end by itself before it is killed. */
const STOP_GRACE = 5_000;

/**
 * Runs `claude -p` in `dir` and reads what it answered (`answerOf`): the one way to run it, for the
 * provider and the coder. The prompt goes on standard input: an argument holds at most 128 KiB on
 * Linux, and others on the machine can read it in the process list. A run that takes longer than
 * `limit` milliseconds is stopped.
 */
export async function runClaude(
  dir: string,
  prompt: string,
  args: string[],
  limit: number,
  model?: string,
): Promise<Completion> {
  const { code, signal, stdout } = await new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    stdout: string;
  }>((resolve, reject) => {
    const child = spawn(
      "claude",
      ["-p", "--output-format", "json", ...args, ...(model ? ["--model", model] : [])],
      { ...childOptions(), cwd: dir, stdio: ["pipe", "pipe", "pipe"] },
    );
    let late = false;
    let hard: ReturnType<typeof setTimeout> | undefined;
    const tooLate = () => {
      clearTimeout(hard);
      // What it started may still hold the pipes: they are not waited for.
      child.stdout.destroy();
      child.stderr.destroy();
      reject(new ModelTimeoutError("frontier", model ?? "claude", limit / 1000, false));
    };
    const clock = setTimeout(() => {
      late = true;
      if (child.exitCode !== null || child.signalCode !== null) return tooLate();
      child.kill();
      hard = setTimeout(() => child.kill("SIGKILL"), STOP_GRACE);
    }, limit);
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => (stdout += d));
    // Drained so the CLI never blocks on a full pipe, and not kept (T2839): it may echo the
    // prompt, and nothing here reads it.
    child.stderr.resume();
    child.on("error", (error) => {
      clearTimeout(clock);
      clearTimeout(hard);
      reject(error);
    });
    child.on("exit", () => {
      if (late) tooLate();
    });
    child.on("close", (code, signal) => {
      clearTimeout(clock);
      resolve({ code, signal, stdout });
    });
    // It may end before it has read its prompt: its exit and its answer say why.
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
  return answerOf(code, stdout, model, signal);
}

/**
 * A frontier model through the user's own Claude Code (ARCHITECTURE §9.5): `claude -p`
 * headless, with no tools, no MCP servers and an empty working directory, so it only answers.
 * Smithable never reads or copies its credentials. Outside the EU: only a policy that allows
 * it (best-available, or an allowlist naming "claude-code") uses it.
 */
export function claudeCode(model?: string, limit = ANSWER_LIMIT): Provider {
  return {
    name: "claude-code",
    tier: "frontier",
    location: "elsewhere",
    async complete({ system, user, schema }) {
      const dir = scratchDir("smithable-claude-");
      try {
        const args = [
          "--system-prompt",
          system,
          "--json-schema",
          JSON.stringify(schema),
          "--tools",
          "",
          "--strict-mcp-config",
          "--no-session-persistence",
        ];
        return await runClaude(dir, user, args, limit, model);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

/** What `claude -p --output-format json` printed: an answer, or an error envelope. */
interface Envelope {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  structured_output?: unknown;
  total_cost_usd?: number;
  usage?: Record<string, number>;
  modelUsage?: Record<string, unknown>;
}

/**
 * Reads Claude Code's output whatever its exit code (T2457): the envelope says why a run failed
 * and what it used, even when the CLI exits non-zero with warnings on stderr. A failed run
 * throws `FailedAnswerError` with the reason and the usage, never the prompt; a structured answer
 * that was not valid JSON is marked `malformed`, so a draft asks once more.
 */
export function answerOf(
  code: number | null,
  stdout: string,
  model?: string,
  signal?: NodeJS.Signals | null,
): Completion {
  let result: Envelope | undefined;
  try {
    const parsed = JSON.parse(stdout) as unknown;
    if (parsed && typeof parsed === "object" && (parsed as Envelope).type === "result")
      result = parsed as Envelope;
  } catch {
    // Not an envelope: said below.
  }
  if (!result) {
    // The exit alone: the CLI's stderr is not kept (it may echo the prompt).
    throw new Error(
      code === 0
        ? "Claude Code's answer could not be read."
        : signal && code === null
          ? `claude was stopped by ${signal}`
          : `claude exited with ${code}`,
    );
  }
  const u = result.usage ?? {};
  const completion: Completion = {
    text:
      result.structured_output !== undefined
        ? JSON.stringify(result.structured_output)
        : (result.result ?? ""),
    model: Object.keys(result.modelUsage ?? {})[0] ?? model ?? "claude",
    inputTokens:
      (u.input_tokens ?? 0) +
      (u.cache_creation_input_tokens ?? 0) +
      (u.cache_read_input_tokens ?? 0),
    outputTokens: u.output_tokens ?? 0,
    ...(result.total_cost_usd === undefined
      ? {}
      : { cost: { amount: result.total_cost_usd, currency: "USD" as const } }),
  };
  const subtype = result.subtype ?? "success";
  const failed = result.is_error === true || subtype !== "success";
  if (!failed && code === 0) return completion;
  // A success envelope from a run then stopped by a signal says the signal, not "exit null" (T2839).
  const reason =
    subtype !== "success"
      ? subtype
      : failed
        ? "error"
        : signal && code === null
          ? `stopped by ${signal}`
          : `exit ${code}`;
  throw new FailedAnswerError(
    `Claude Code ended without an answer (${reason}).`,
    reason,
    // Only the usage is kept: a failed answer's text may echo the prompt.
    { ...completion, text: "" },
    reason === "error_max_structured_output_retries",
  );
}
