import { spawn } from "node:child_process";
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CutOffAnswerError, DeclinedAnswerError, modelCall, type Provider } from "@smithable/ai";
import { childOptions, scratchDir } from "./secrets.js";

/**
 * Prices per million tokens of Claude through Amazon Bedrock's EU inference profiles (eu-north-1,
 * AWS Price List, 2026-10-04; Haiku 5.5 from Anthropic's list price plus the EU profiles' tenth,
 * 2026-10-16, for prompts under 100k tokens, which every call of ours is), in dollars: input,
 * output, a cache write, a cache read.
 */
const PRICES: [RegExp, { input: number; output: number; write: number; read: number }][] = [
  [/claude-haiku-5-5/, { input: 0.11, output: 0.55, write: 0.1375, read: 0.011 }],
  [/claude-sonnet-5-5/, { input: 2.2, output: 11, write: 2.75, read: 0.22 }],
  [/claude-sonnet-4-6/, { input: 3.3, output: 16.5, write: 4.125, read: 0.33 }],
  [/claude-haiku-4-5/, { input: 1.1, output: 5.5, write: 1.375, read: 0.11 }],
];

/**
 * Claude through Amazon Bedrock (SMITHABLE_FRONTIER=bedrock, SMITHABLE_FRONTIER_MODEL=<inference
 * profile id>, AWS_REGION or SMITHABLE_BEDROCK_REGION), with the `aws` command already signed in:
 * no key in any file. The answer's schema is the one tool the model must call, so the output is
 * structured; the system text is marked for prompt caching, since it is the same in every call.
 * An `eu.` profile keeps the request in the EU. Time limits and second tries are every provider's
 * (`modelCall`).
 */
export function bedrock(model: string, region: string, usageLog?: string): Provider {
  const price = PRICES.find(([name]) => name.test(model))?.[1];
  return {
    name: "bedrock",
    tier: "frontier",
    location: model.startsWith("eu.") ? "eu" : "elsewhere",
    model,
    price: price ? { input: price.input, output: price.output } : { input: 0, output: 0 },
    currency: "USD",
    async complete({ system, user, schema, maxOutputTokens, beforeRetry }) {
      const dir = scratchDir("smithable-bedrock-");
      try {
        const input = join(dir, "input.json");
        writeFileSync(
          input,
          JSON.stringify({
            modelId: model,
            system: [{ text: system }, { cachePoint: { type: "default" } }],
            messages: [{ role: "user", content: [{ text: user }] }],
            toolConfig: {
              tools: [
                {
                  toolSpec: {
                    name: "answer",
                    description: "The answer.",
                    inputSchema: { json: schema },
                  },
                },
              ],
              toolChoice: { tool: { name: "answer" } },
            },
            inferenceConfig: { maxTokens: maxOutputTokens ?? 16000, temperature: 0 },
          }),
          { flag: "wx" },
        );
        const { code, stdout, stderr } = await modelCall(
          { name: "bedrock", tier: "frontier", model, beforeRetry },
          (call) =>
            call.send(
              (signal) => converse(region, input, signal),
              ({ code, stderr }) => {
                const failure = code !== 0 && /\((\w+)\) when calling/.exec(stderr)?.[1];
                const status = failure ? BUSY.get(failure) : undefined;
                return status === undefined ? undefined : { status };
              },
            ),
        );
        if (code !== 0) throw new Error(`aws exited with ${code}: ${stderr || stdout}`);
        const result = JSON.parse(stdout) as {
          stopReason?: string;
          output?: { message?: { content?: { toolUse?: { input?: unknown }; text?: string }[] } };
          usage?: {
            inputTokens?: number;
            outputTokens?: number;
            cacheReadInputTokens?: number;
            cacheWriteInputTokens?: number;
          };
        };
        const content = result.output?.message?.content ?? [];
        const answer = content.find((c) => c.toolUse)?.toolUse?.input;
        const u = result.usage ?? {};
        const fresh = u.inputTokens ?? 0;
        const read = u.cacheReadInputTokens ?? 0;
        const write = u.cacheWriteInputTokens ?? 0;
        const output = u.outputTokens ?? 0;
        // The bench's record of each call's tokens by kind (SMITHABLE_USAGE_LOG=<file>).
        if (usageLog)
          appendFileSync(usageLog, `${JSON.stringify({ model, fresh, read, write, output })}\n`);
        const completion = {
          text:
            answer !== undefined
              ? JSON.stringify(answer)
              : content.map((c) => c.text ?? "").join(""),
          model,
          inputTokens: fresh + read + write,
          outputTokens: output,
          ...(price
            ? {
                cost: {
                  amount:
                    (fresh * price.input +
                      write * price.write +
                      read * price.read +
                      output * price.output) /
                    1_000_000,
                  currency: "USD" as const,
                },
              }
            : {}),
        };
        if (DECLINED.has(result.stopReason ?? "")) throw new DeclinedAnswerError(completion);
        if (
          result.stopReason === "max_tokens" ||
          result.stopReason === "model_context_window_exceeded"
        )
          throw new CutOffAnswerError(completion);
        return completion;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * The failures that pass, by the name `aws` gives them, with their HTTP status: a busy service, and
 * the faults that the command would itself have tried again. It never says how long to wait.
 */
const BUSY = new Map([
  ["ThrottlingException", 429],
  ["ModelNotReadyException", 429],
  ["InternalServerException", 500],
  ["ServiceUnavailableException", 503],
]);

/** The stop reasons of an answer that the model, a guardrail or a content filter held back. */
const DECLINED = new Set(["refusal", "guardrail_intervened", "content_filtered"]);

/**
 * One request through the `aws` command, which ends when `signal` does. The command makes a single
 * attempt and sets no time limit of its own: by itself it gives up on an answer after a minute and
 * asks again, uncounted.
 */
function converse(
  region: string,
  input: string,
  signal: AbortSignal,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "aws",
      [
        "bedrock-runtime",
        "converse",
        "--region",
        region,
        "--cli-input-json",
        `file://${input}`,
        "--cli-read-timeout",
        "0",
        "--output",
        "json",
      ],
      {
        ...childOptions(process.env, { AWS_MAX_ATTEMPTS: "1" }),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    signal.addEventListener("abort", () => {
      child.kill("SIGKILL");
      // What it started may still hold the pipes: they are not waited for.
      child.stdout.destroy();
      child.stderr.destroy();
      reject(signal.reason);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}
