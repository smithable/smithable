import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { type Completion, FailedAnswerError, type Provider } from "@smithable/ai";
import { childOptions, scratchDir } from "./secrets.js";

/**
 * A frontier model through the user's own Claude Code (ARCHITECTURE §9.5): `claude -p`
 * headless, with no tools, no MCP servers and an empty working directory, so it only answers.
 * Smithable never reads or copies its credentials. Outside the EU: only a policy that allows
 * it (best-available, or an allowlist naming "claude-code") uses it.
 */
export function claudeCode(model?: string): Provider {
  return {
    name: "claude-code",
    tier: "frontier",
    location: "elsewhere",
    price: { input: 0, output: 0 },
    async complete({ system, user, schema }) {
      const dir = scratchDir("smithable-claude-");
      try {
        const args = [
          "-p",
          user,
          "--system-prompt",
          system,
          "--json-schema",
          JSON.stringify(schema),
          "--output-format",
          "json",
          "--tools",
          "",
          "--strict-mcp-config",
          "--no-session-persistence",
          ...(model ? ["--model", model] : []),
        ];
        const { code, signal, stdout, stderr } = await new Promise<{
          code: number | null;
          signal: NodeJS.Signals | null;
          stdout: string;
          stderr: string;
        }>((resolve, reject) => {
          const child = spawn("claude", args, {
            ...childOptions(),
            cwd: dir,
            stdio: ["ignore", "pipe", "pipe"],
          });
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (d) => (stdout += d));
          child.stderr.on("data", (d) => (stderr += d));
          child.on("error", reject);
          child.on("close", (code, signal) => resolve({ code, signal, stdout, stderr }));
        });
        return answerOf(code, stdout, stderr, model, signal);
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
  stderr: string,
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
    // The exit alone: stderr may echo the prompt or more, and it does not leave this process.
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
    cost: { amount: result.total_cost_usd ?? 0, currency: "USD" },
  };
  const subtype = result.subtype ?? "success";
  const failed = result.is_error === true || subtype !== "success";
  if (!failed && code === 0) return completion;
  const reason = subtype !== "success" ? subtype : failed ? "error" : `exit ${code}`;
  throw new FailedAnswerError(
    `Claude Code ended without an answer (${reason}).`,
    reason,
    // Only the usage is kept: a failed answer's text may echo the prompt.
    { ...completion, text: "" },
    reason === "error_max_structured_output_retries",
  );
}
