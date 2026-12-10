import { CutOffAnswerError, type Provider, type Usage } from "@smithable/ai";

export type GenerationBound = "calls" | "tokens";

export type GenerationBudget = {
  /** The number of provider attempts remaining, including retries and repairs. */
  maxCalls?: number;
  /** The measured token budget remaining. An in-flight answer can finish over this bound. */
  maxTokens?: number;
  /** Called before an attempt so a durable receipt can count it even if the attempt fails. */
  onCall?: () => void;
  onUsage?: (usage: Usage) => void;
};

export class GenerationBudgetError extends Error {
  constructor(
    readonly bound: GenerationBound,
    detail = "",
  ) {
    super(
      `The model ${bound === "calls" ? "call" : "token"} limit for this app was reached${detail}.`,
    );
  }
}

/** One budget across all providers and all stages of creating an app. */
export function generationBudget(available: Provider[], options: GenerationBudget) {
  const { maxCalls, maxTokens, onCall, onUsage } = options;
  let calls = 0;
  let used = 0;
  let pending = 0;
  let stopped: GenerationBudgetError | undefined;

  const stop = (bound: GenerationBound, detail?: string): never => {
    stopped = new GenerationBudgetError(bound, detail);
    throw stopped;
  };

  const checkCalls = () => {
    if (stopped) throw stopped;
    if (maxCalls !== undefined && calls >= maxCalls) stop("calls");
  };
  const takeCall = () => {
    checkCalls();
    calls += 1;
    onCall?.();
  };

  const providers =
    maxCalls === undefined && maxTokens === undefined && !onCall && !onUsage
      ? available
      : available.map((provider) => ({
          ...provider,
          async complete(request: Parameters<Provider["complete"]>[0]) {
            checkCalls();
            const estimate =
              maxTokens === undefined
                ? 0
                : Math.ceil(
                    (request.system.length +
                      request.user.length +
                      JSON.stringify(request.schema).length) /
                      3,
                  );
            if (
              maxTokens !== undefined &&
              (used >= maxTokens || used + pending + estimate > maxTokens)
            )
              // Said in full, so a stop before a large call can be told from growth (T2629).
              stop(
                "tokens",
                ` before call ${calls + 1} (${provider.tier} model), estimated at ${estimate} tokens, with ${used} used and ${pending} in flight of ${maxTokens}`,
              );

            const record = (completion: Awaited<ReturnType<Provider["complete"]>>) => {
              const { inputTokens, outputTokens, model, cost, cached } = completion;
              used += inputTokens + outputTokens;
              onUsage?.({
                provider: provider.name,
                tier: provider.tier,
                model,
                inputTokens,
                outputTokens,
                cost:
                  cost?.amount ??
                  (inputTokens * provider.price.input + outputTokens * provider.price.output) /
                    1_000_000,
                currency: cost?.currency ?? provider.currency ?? "EUR",
                ...(cached ? { cached: true } : {}),
              });
            };

            takeCall();
            pending += estimate;
            let answer: Awaited<ReturnType<Provider["complete"]>>;
            try {
              answer = await provider.complete({
                ...request,
                beforeRetry: () => {
                  request.beforeRetry?.();
                  if (maxTokens !== undefined && (used >= maxTokens || used + pending > maxTokens))
                    stop("tokens");
                  takeCall();
                },
              });
            } catch (error) {
              if (error instanceof CutOffAnswerError) record(error.completion);
              throw error;
            } finally {
              pending -= estimate;
            }
            record(answer);
            return answer;
          },
        }));

  return { providers, failure: () => stopped };
}
