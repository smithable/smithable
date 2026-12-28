import {
  CutOffAnswerError,
  DeclinedAnswerError,
  FailedAnswerError,
  type Provider,
} from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { generationBudget } from "./generation-budget.js";

const request = { system: "", user: "", schema: {} };
const answer = { model: "fixture", text: "{}", inputTokens: 2, outputTokens: 3 };
const provider = (complete: Provider["complete"]): Provider => ({
  name: "fixture",
  tier: "local",
  location: "local",
  price: { input: 0, output: 0 },
  complete,
});

test("an attempted call counts even when it fails, including fallback and repair calls", async () => {
  const first = vi.fn().mockRejectedValue(new Error("provider unavailable"));
  const second = vi.fn().mockResolvedValue(answer);
  const onCall = vi.fn();
  const onUsage = vi.fn();
  const budget = generationBudget([provider(first), provider(second)], {
    maxCalls: 2,
    onCall,
    onUsage,
  });

  await expect(budget.providers[0]?.complete(request)).rejects.toThrow("provider unavailable");
  await expect(budget.providers[1]?.complete({ ...request, repair: true })).resolves.toEqual(
    answer,
  );
  await expect(budget.providers[0]?.complete(request)).rejects.toMatchObject({ bound: "calls" });
  expect(onCall).toHaveBeenCalledTimes(2);
  expect(onUsage).toHaveBeenCalledTimes(1);
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  expect(budget.failure()?.bound).toBe("calls");
});

test("an incomplete paid answer counts before a token-limited repair", async () => {
  const complete = vi.fn().mockRejectedValue(new CutOffAnswerError(answer));
  const onUsage = vi.fn();
  const budget = generationBudget([provider(complete)], { maxTokens: 5, onUsage });

  await expect(budget.providers[0]?.complete(request)).rejects.toBeInstanceOf(CutOffAnswerError);
  await expect(budget.providers[0]?.complete({ ...request, repair: true })).rejects.toMatchObject({
    bound: "tokens",
  });
  expect(complete).toHaveBeenCalledTimes(1);
  expect(onUsage).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ inputTokens: 2, outputTokens: 3 }),
  );
});

test("an exhausted job never dispatches, and ordinary calls keep the original providers", async () => {
  const complete = vi.fn().mockResolvedValue(answer);
  const providers = [provider(complete)];
  expect(generationBudget(providers, {}).providers).toBe(providers);
  const exhausted = generationBudget(providers, { maxTokens: 0 });
  await expect(exhausted.providers[0]?.complete(request)).rejects.toMatchObject({
    bound: "tokens",
  });
  expect(complete).not.toHaveBeenCalled();
});

test("retries inside a provider share the attempt budget with later stages", async () => {
  const onCall = vi.fn();
  const send = vi.fn();
  const wrapped = generationBudget(
    [
      provider(async ({ beforeRetry }) => {
        send();
        beforeRetry?.();
        send();
        beforeRetry?.();
        send();
        return answer;
      }),
    ],
    { maxCalls: 2, onCall },
  );

  await expect(wrapped.providers[0]?.complete(request)).rejects.toMatchObject({ bound: "calls" });
  expect(onCall).toHaveBeenCalledTimes(2);
  expect(send).toHaveBeenCalledTimes(2);
});

test("a token stop says the call's estimate and what was used, so it can be told from growth (T2629)", async () => {
  const budget = generationBudget([provider(vi.fn().mockResolvedValue(answer))], {
    maxTokens: 10,
  });
  await expect(budget.providers[0]?.complete(request)).resolves.toEqual(answer);
  await expect(budget.providers[0]?.complete({ ...request, user: "x".repeat(30) })).rejects.toThrow(
    "token limit for this app was reached before call 2 (local model), estimated at 11 tokens, with 5 used and 0 in flight of 10.",
  );
});

test.each([
  ["an answer", undefined],
  ["a cut-off answer", new CutOffAnswerError(answer)],
  ["a failed run", new FailedAnswerError("It ended.", "error", answer)],
  ["a refusal", new DeclinedAnswerError(answer)],
])("%s is in the receipt with its tokens, an unknown price as unknown", async (_, error) => {
  const onUsage = vi.fn();
  const complete = async () => {
    if (error) throw error;
    return answer;
  };
  const { price: _price, ...unpriced } = provider(complete);
  const { providers } = generationBudget([provider(complete), unpriced], { onUsage });
  for (const asked of providers) await asked.complete(request).catch(() => {});
  const used = { provider: "fixture", tier: "local", model: "fixture", currency: "EUR" };
  expect(onUsage.mock.calls).toStrictEqual([
    [{ ...used, inputTokens: 2, outputTokens: 3, cost: 0 }],
    [{ ...used, inputTokens: 2, outputTokens: 3 }],
  ]);
});

test("failed runs that cost stop at the token limit", async () => {
  const run = { ...answer, inputTokens: 16_000, outputTokens: 1_000 };
  const complete = vi.fn().mockRejectedValue(new FailedAnswerError("It ended.", "error", run));
  const budget = generationBudget([provider(complete)], { maxTokens: 20_000 });
  for (let i = 0; i < 4; i++) await budget.providers[0]?.complete(request).catch(() => {});
  expect(complete).toHaveBeenCalledTimes(2);
  expect(budget.failure()?.bound).toBe("tokens");
});
