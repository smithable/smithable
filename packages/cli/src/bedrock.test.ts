import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { completeJson, DeclinedAnswerError, type Usage } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { bedrock } from "./bedrock.js";

const sent = vi.hoisted(() => [] as { inferenceConfig: { maxTokens: number } }[]);
const response = vi.hoisted(() => ({ stopReason: "tool_use" }));
/** What `aws` says on its error output before it answers, one call each. */
const failures = vi.hoisted(() => [] as string[]);
vi.mock("node:child_process", () => ({
  spawn: (_command: string, args: string[]) => {
    const file = args[args.indexOf("--cli-input-json") + 1]?.replace(/^file:\/\//, "");
    if (!file) throw new Error("Missing request file");
    sent.push(JSON.parse(readFileSync(file, "utf8")));
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
    });
    const failure = failures.shift();
    queueMicrotask(() => {
      if (failure) {
        child.stderr.emit("data", failure);
        child.emit("close", 254);
        return;
      }
      child.stdout.emit(
        "data",
        JSON.stringify({
          stopReason: response.stopReason,
          output: { message: { content: [{ toolUse: { input: {} } }] } },
          usage: { inputTokens: 1, outputTokens: 1 },
        }),
      );
      child.emit("close", 0);
    });
    return child;
  },
}));

test("Bedrock keeps the default allowance and forwards a larger draft allowance", async () => {
  const provider = bedrock("eu.anthropic.claude-haiku-5-5-v1:0", "eu-north-1");
  const request = { system: "Return JSON", user: "A draft", schema: {} };
  await provider.complete(request);
  await provider.complete({ ...request, maxOutputTokens: 32000 });
  expect(sent.map((request) => request.inferenceConfig.maxTokens)).toEqual([16000, 32000]);
});

test.each(["max_tokens", "model_context_window_exceeded"])(
  "Bedrock reports %s as cut-off output with usage",
  async (stopReason) => {
    response.stopReason = stopReason;
    try {
      await expect(
        bedrock("eu.anthropic.claude-haiku-5-5-v1:0", "eu-north-1").complete({
          system: "s",
          user: "u",
          schema: {},
        }),
      ).rejects.toMatchObject({
        message: "The model's answer was cut off.",
        completion: { text: "{}", inputTokens: 1, outputTokens: 1 },
      });
    } finally {
      response.stopReason = "tool_use";
    }
  },
);

const model = "eu.anthropic.claude-haiku-5-5-v1:0";
const request = { system: "s", user: "u", schema: {} };
const failed = (name: string) =>
  `\nAn error occurred (${name}) when calling the Converse operation: Try later.`;

test.each([
  "ThrottlingException",
  "ModelNotReadyException",
  "InternalServerException",
  "ServiceUnavailableException",
])("Bedrock's %s is tried again, each try counted, then said", async (name) => {
  vi.useFakeTimers();
  try {
    sent.length = 0;
    const beforeRetry = vi.fn();
    failures.push(failed(name));
    const call = bedrock(model, "eu-north-1").complete({ ...request, beforeRetry });
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await call).text).toBe("{}");
    expect(sent).toHaveLength(2);
    expect(beforeRetry).toHaveBeenCalledTimes(1);

    failures.push(...Array(4).fill(failed(name)));
    const given = expect(bedrock(model, "eu-north-1").complete(request)).rejects.toThrow(
      `aws exited with 254: ${failed(name)}`,
    );
    await vi.advanceTimersByTimeAsync(7_000);
    await given;
    expect(sent).toHaveLength(6);
  } finally {
    vi.useRealTimers();
  }
});

test("Bedrock's refusal of the request itself is not tried again", async () => {
  sent.length = 0;
  failures.push(failed("ValidationException"));
  await expect(bedrock(model, "eu-north-1").complete(request)).rejects.toThrow(
    /ValidationException/,
  );
  expect(sent).toHaveLength(1);
});

test.each(["refusal", "guardrail_intervened", "content_filtered"])(
  "Bedrock's %s is said as a refusal, with what it used counted",
  async (stopReason) => {
    response.stopReason = stopReason;
    sent.length = 0;
    try {
      const usage: Usage[] = [];
      const call = completeJson(bedrock(model, "eu-north-1"), request, usage);
      await expect(call).rejects.toBeInstanceOf(DeclinedAnswerError);
      await expect(call).rejects.toMatchObject({
        message: "The model declined the request.",
        completion: { text: "" },
      });
      expect(usage).toMatchObject([{ inputTokens: 1, outputTokens: 1, currency: "USD" }]);
      expect(sent).toHaveLength(1);
    } finally {
      response.stopReason = "tool_use";
    }
  },
);
