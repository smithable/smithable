import type { Provider } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { type ModelProgress, nextModelHint, withProgress } from "./model-progress.js";

const model = (tier: Provider["tier"], complete: Provider["complete"]): Provider => ({
  name: tier,
  tier,
  location: tier === "local" ? "local" : "eu",
  model: "qwen2.5:7b",
  price: { input: 0, output: 0 },
  complete,
});

test("a slow local model's progress is said every half minute while it works (T2453)", async () => {
  vi.useFakeTimers();
  try {
    const lines: string[] = [];
    const io = { out: (text: string) => lines.push(text), err: () => {} };
    let finish: () => void = () => {};
    let told: ((n: number) => void) | undefined;
    const [provider] = withProgress(
      [
        model("local", async (request) => {
          told = request.onProgress;
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
          return { text: "{}", model: "qwen2.5:7b", inputTokens: 1, outputTokens: 1 };
        }),
      ],
      io,
    );
    const call = provider?.complete({ system: "s", user: "u", schema: {} });
    await vi.advanceTimersByTimeAsync(30_000);
    told?.(1234);
    await vi.advanceTimersByTimeAsync(60_000);
    finish();
    await call;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(lines).toEqual([
      "The local model (qwen2.5:7b) is reading the request: 30s so far.\n",
      "The local model (qwen2.5:7b) is answering: 1m00s, 1,234 characters so far.\n",
      "The local model (qwen2.5:7b) is answering: 1m30s, 1,234 characters so far.\n",
    ]);
  } finally {
    vi.useRealTimers();
  }
});

test("a screen is told the local model's progress every five seconds, and when it ends (T2913)", async () => {
  vi.useFakeTimers();
  try {
    const told: (ModelProgress | undefined)[] = [];
    let finish: () => void = () => {};
    let write: ((n: number) => void) | undefined;
    const [provider] = withProgress(
      [
        model("local", async (request) => {
          write = request.onProgress;
          await new Promise<void>((resolve) => {
            finish = resolve;
          });
          return { text: "{}", model: "qwen2.5:7b", inputTokens: 1, outputTokens: 1 };
        }),
      ],
      { out: () => {}, err: () => {} },
      { tell: (progress) => told.push(progress) },
    );
    const call = provider?.complete({ system: "s", user: "u", schema: {} });
    await vi.advanceTimersByTimeAsync(5_000);
    write?.(80);
    await vi.advanceTimersByTimeAsync(5_000);
    finish();
    await call;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(told).toEqual([
      { model: "qwen2.5:7b", seconds: 0, characters: 0 },
      { model: "qwen2.5:7b", seconds: 5, characters: 0 },
      { model: "qwen2.5:7b", seconds: 10, characters: 80 },
      undefined,
    ]);
  } finally {
    vi.useRealTimers();
  }
});

test("a hosted model is left as it is", () => {
  const hosted = model("smithable", async () => ({
    text: "",
    model: "m",
    inputTokens: 0,
    outputTokens: 0,
  }));
  expect(withProgress([hosted], { out: () => {}, err: () => {} })).toEqual([hosted]);
});

test("a failed local model is followed by the next model the AI policy allows, or why none (T2453)", () => {
  const local = model("local", async () => ({
    text: "",
    model: "m",
    inputTokens: 0,
    outputTokens: 0,
  }));
  const base = { SMITHABLE_LOCAL_MODEL: "qwen2.5:7b" };
  expect(nextModelHint([local], { ...base, SMITHABLE_AI_POLICY: "local-only" }, ".")).toMatch(
    /^The AI policy is local-only, so no other model was asked\./,
  );
  expect(
    nextModelHint(
      [local],
      {
        ...base,
        SMITHABLE_AI_POLICY: "eu-only",
        SMITHABLE_FRONTIER: "claude-code",
      },
      ".",
    ),
  ).toMatch(/^The AI policy \(eu-only\) allows none of the other models set up/);
  expect(nextModelHint([local], base, ".")).toMatch(/^Only a local model is set up\./);
  expect(nextModelHint([local], { ...base, SMITHABLE_AI_POLICY: "eu-only" }, ".")).toMatch(
    /^Only a local model is set up, and the AI policy \(eu-only\) allows EU-hosted models only/,
  );
  // A hosted model was asked too, or one is allowed: nothing to add.
  expect(nextModelHint([local, model("smithable", local.complete)], base, ".")).toBeUndefined();
  expect(
    nextModelHint([local], { ...base, SMITHABLE_FRONTIER: "claude-code" }, "."),
  ).toBeUndefined();
});
