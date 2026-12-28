import { FailedAnswerError } from "@smithable/ai";
import { expect, test } from "vitest";
import { answerOf } from "./claude-code.js";

const envelope = (extra: Record<string, unknown>) =>
  JSON.stringify({
    type: "result",
    usage: { input_tokens: 100, cache_read_input_tokens: 20, output_tokens: 7 },
    total_cost_usd: 0.002,
    modelUsage: { "claude-haiku-5-5": {} },
    ...extra,
  });

test("an answer is read from its envelope", () => {
  const answer = answerOf(0, envelope({ subtype: "success", structured_output: { a: 1 } }));
  expect(answer).toMatchObject({ text: '{"a":1}', model: "claude-haiku-5-5", inputTokens: 120 });
});

test.each([
  ["a non-zero exit", 1],
  ["a zero exit", 0],
])("%s with an error envelope keeps the reason and the usage", (_, code) => {
  let thrown: unknown;
  try {
    answerOf(code, envelope({ subtype: "error_max_structured_output_retries", is_error: true }));
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(FailedAnswerError);
  const failed = thrown as FailedAnswerError;
  expect(failed.reason).toBe("error_max_structured_output_retries");
  expect(failed.malformed).toBe(true);
  expect(failed.message).toContain("error_max_structured_output_retries");
  expect(failed.completion).toMatchObject({ inputTokens: 120, outputTokens: 7 });
  expect(failed.completion.cost?.amount).toBe(0.002);
});

test("another error subtype is a failure that is not asked again", () => {
  expect(() => answerOf(1, envelope({ subtype: "error_during_execution" }))).toThrow(
    expect.objectContaining({ reason: "error_during_execution", malformed: false }),
  );
});

test("a non-zero exit with no envelope says the exit", () => {
  expect(() => answerOf(2, "")).toThrow(/^claude exited with 2$/);
});

test("a run stopped by a signal says the signal", () => {
  expect(() => answerOf(null, "", undefined, "SIGTERM")).toThrow(/^claude was stopped by SIGTERM$/);
});

test("an error flag with a success subtype fails, and keeps no answer text", () => {
  expect(() =>
    answerOf(0, envelope({ subtype: "success", is_error: true, result: "echo" })),
  ).toThrow(
    expect.objectContaining({ reason: "error", completion: expect.objectContaining({ text: "" }) }),
  );
});

test("output that is not a result envelope is not an answer", () => {
  expect(() => answerOf(0, JSON.stringify({ type: "system", result: "{}" }))).toThrow(
    "Claude Code's answer could not be read.",
  );
});

test("a success envelope from a run stopped by a signal says the signal", () => {
  expect(() =>
    answerOf(null, envelope({ subtype: "success", result: "ok" }), undefined, "SIGTERM"),
  ).toThrow(expect.objectContaining({ reason: "stopped by SIGTERM" }));
});

test("a run that reports no cost has none, never zero", () => {
  const answer = answerOf(0, envelope({ subtype: "success", total_cost_usd: undefined }));
  expect(answer).not.toHaveProperty("cost");
});
