import { type Provider, parsePolicy } from "@smithable/ai";
import { aiProviders, providersFor, unsaidLocations } from "./ask.js";
import type { Io } from "./io.js";

/** How often a slow local model's progress is said. */
const EVERY = 30_000;

const elapsed = (ms: number) => {
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s`;
};

/** Where a local model's call is, for a screen that shows it (Studio's making, T2913). */
export interface ModelProgress {
  model: string;
  /** Since the call began. */
  seconds: number;
  /** Of the answer so far: 0 while the model still reads the request. */
  characters: number;
}

/**
 * The providers, with a local model's progress said every half minute while it works (T2453):
 * a 7B model on a laptop takes minutes, and a first build that says nothing for ten of them looks
 * stuck. Hosted models answer within three minutes and say nothing extra. `tell` is told the
 * same every `tellEvery` (five seconds), and once with nothing when the call ends (T2913).
 */
export function withProgress(
  providers: Provider[],
  io: Io,
  {
    every = EVERY,
    tell,
    tellEvery = 5_000,
  }: { every?: number; tell?: (progress?: ModelProgress) => void; tellEvery?: number } = {},
): Provider[] {
  return providers.map((provider) =>
    provider.tier !== "local"
      ? provider
      : {
          ...provider,
          async complete(request) {
            const started = Date.now();
            let characters = 0;
            const model = provider.model ?? provider.name;
            const name = `The local model (${model})`;
            const now = (): ModelProgress => ({
              model,
              seconds: Math.round((Date.now() - started) / 1000),
              characters,
            });
            tell?.(now());
            const told = tell ? setInterval(() => tell(now()), tellEvery) : undefined;
            const timer = setInterval(() => {
              const time = elapsed(Date.now() - started);
              io.out(
                characters
                  ? `${name} is answering: ${time}, ${characters.toLocaleString("en")} characters so far.\n`
                  : `${name} is reading the request: ${time} so far.\n`,
              );
            }, every);
            try {
              return await provider.complete({
                ...request,
                onProgress: (n) => {
                  characters = n;
                  request.onProgress?.(n);
                },
              });
            } finally {
              clearInterval(timer);
              clearInterval(told);
              tell?.();
            }
          },
        },
  );
}

/**
 * What to do when only a local model was asked and it failed: the next model the AI policy
 * allows, or why none is (T2453). Nothing when a hosted model was asked too.
 */
export function nextModelHint(
  asked: Provider[],
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  if (asked.length === 0 || asked.some((p) => p.tier !== "local")) return undefined;
  // Another model the policy allows, left out for another reason (a private website): not this.
  if (providersFor(env).some((p) => p.tier !== "local")) return undefined;
  const policy = env.SMITHABLE_AI_POLICY?.trim() || "best-available";
  if (parsePolicy(env.SMITHABLE_AI_POLICY) === "local-only")
    return "The AI policy is local-only, so no other model was asked. To let a hosted model take over, set SMITHABLE_AI_POLICY=eu-only (EU-hosted models) or best-available, with that model set up (docs/ai.md).";
  if (aiProviders(env).some((p) => p.tier !== "local")) {
    const unsaid = unsaidLocations(env);
    return `The AI policy (${policy}) allows none of the other models set up, so no other model was asked (docs/ai.md, Policy).${unsaid ? ` ${unsaid}` : ""}`;
  }
  if (parsePolicy(env.SMITHABLE_AI_POLICY) === "eu-only")
    return "Only a local model is set up, and the AI policy (eu-only) allows EU-hosted models only: set up the Smithable model (SMITHABLE_MODEL and SMITHABLE_MODEL_URL), or Claude through Bedrock with an eu. inference profile (SMITHABLE_FRONTIER=bedrock), as docs/ai.md says.";
  return "Only a local model is set up. A hosted model takes over when it fails: set up the Smithable model (SMITHABLE_MODEL and SMITHABLE_MODEL_URL) or a frontier model (SMITHABLE_FRONTIER), as docs/ai.md says.";
}
