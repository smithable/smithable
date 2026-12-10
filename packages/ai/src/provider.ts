// Model providers and the AI policy (ARCHITECTURE §9.5). Every tier speaks the same operation
// schemas, so swapping the model behind a tier never changes the product.

/** Tier 1 runs on the user's machine, tier 2 is the Smithable model, tier 3 a frontier model. */
export type Tier = "local" | "smithable" | "frontier";

/** Where a model runs: what the AI policy decides on. */
export type Location = "local" | "eu" | "elsewhere";

export interface CompletionRequest {
  system: string;
  user: string;
  /** The answer must be JSON matching this schema (constrained decoding where supported). */
  schema: object;
  /**
   * A simpler schema for a server that refuses `schema` (JSON Schema support differs: some
   * take a full argument schema per operation, some only an enum of names). A provider that
   * had to fall back keeps using the simpler form.
   */
  fallbackSchema?: object;
  /**
   * A second try after an answer that could not be applied: sent with `X-Smithable-Repair: 1`,
   * so a gateway that cascades to a stronger model knows without reading the prompt.
   */
  repair?: boolean;
  /** Output allowance for a first draft, which can contain many operations. */
  maxOutputTokens?: number;
  /** Reserve another attempt before a provider resends an HTTP request. */
  beforeRetry?: () => void;
}

export interface Completion {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** What the call cost, when the provider reports it (e.g. Claude Code, in dollars). */
  cost?: { amount: number; currency: Currency };
  /** Answered from a response cache: nothing was paid for it. */
  cached?: boolean;
}

/** An incomplete answer still consumed tokens; callers must account for it before retrying. */
export class CutOffAnswerError extends Error {
  constructor(readonly completion: Completion) {
    super("The model's answer was cut off.");
  }
}

/**
 * A model run that ended without an answer but reported why and what it used (Claude Code's
 * error envelope, T2457): the reason is shown, the usage is recorded, no prompt text is kept.
 * `malformed` marks a structured answer that was not valid JSON, which a draft may ask again.
 */
export class FailedAnswerError extends Error {
  constructor(
    message: string,
    readonly reason: string,
    readonly completion: Completion,
    readonly malformed = false,
  ) {
    super(message);
  }
}

export type Currency = "EUR" | "USD";

export interface Provider {
  name: string;
  tier: Tier;
  location: Location;
  /** Per million input and output tokens, in `currency`; 0 for a local model. */
  price: { input: number; output: number };
  /** The currency of `price`: euros unless said. */
  currency?: Currency;
  /** The model asked, when the provider names one: a response cache keys on it. */
  model?: string;
  complete(request: CompletionRequest): Promise<Completion>;
}

/**
 * List prices per million tokens, in US dollars, for a model given no price of its own: Mistral's
 * (mistral.ai/pricing/api, 2026-10-04; a "-latest" name follows Mistral's current version, so
 * mistral-medium-latest is Mistral Medium 3.5) and Anthropic's for the Claude models the hosted
 * service answers with (2026-11).
 */
const LIST_PRICES: [RegExp, { input: number; output: number }][] = [
  [/^mistral-medium/, { input: 1.5, output: 7.5 }],
  [/^mistral-large/, { input: 0.5, output: 1.5 }],
  [/^mistral-small/, { input: 0.15, output: 0.6 }],
  [/^claude-haiku-5-5/, { input: 0.1, output: 0.5 }],
  [/^claude-sonnet-5-5/, { input: 2, output: 10 }],
];

/** A model's list price in US dollars per million tokens, when it is one Smithable knows. */
export function listPrice(model: string): { input: number; output: number } | undefined {
  return LIST_PRICES.find(([name]) => name.test(model))?.[1];
}

export interface OpenAICompatibleOptions {
  name: string;
  /** E.g. http://localhost:11434/v1 for Ollama, https://api.mistral.ai/v1 for Mistral. */
  baseUrl: string;
  model: string;
  apiKey?: string;
  tier: Tier;
  location: Location;
  price?: { input: number; output: number };
}

/**
 * A provider for any OpenAI-compatible chat completions API: Ollama, llama.cpp, vLLM, Mistral
 * and most EU hosts. The answer is constrained to the JSON schema where the server supports it.
 */
/** Why free building is paused, and until when (the hosted gateway's refusal, B's T745). */
export interface Paused {
  /** The account's own day or month, or the ceiling over every free account. */
  reason: "day" | "month" | "shared";
  /** When it lifts, as an exact UTC time. */
  until: string;
  /** The service's page for inviting someone: an absolute address, shown as a link. */
  invite?: string;
}

/** A model call refused because free building is paused: not an error of the model's. */
export class PausedError extends Error {
  constructor(readonly paused: Paused) {
    super(`Free building is paused (${paused.reason}) until ${paused.until}.`);
  }
}

/** The gateway's paused refusal from a 402's body, or nothing when it is another 402. */
export function pausedOf(text: string): Paused | undefined {
  try {
    const error = (JSON.parse(text) as { error?: Record<string, unknown> }).error;
    if (error?.type !== "paused") return undefined;
    const reason = error.reason;
    if (reason !== "day" && reason !== "month" && reason !== "shared") return undefined;
    if (typeof error.until !== "string" || Number.isNaN(Date.parse(error.until))) return undefined;
    // Only a well-formed https address is shown as the invite link.
    const invite =
      typeof error.invite === "string" && URL.parse(error.invite)?.protocol === "https:"
        ? error.invite
        : undefined;
    return { reason, until: error.until, ...(invite ? { invite } : {}) };
  } catch {
    return undefined;
  }
}

export function openAICompatible(options: OpenAICompatibleOptions): Provider {
  // Whether this server took the strict answer schema; unknown until the first call.
  let strict: boolean | undefined;
  // Temperature 0 for the same answer to the same request, unless the server refuses it (some
  // reasoning models take only their default): then it is left out, for this server.
  let steady = true;
  // A price given wins; otherwise a known model's list price, in dollars.
  const listed = options.price ? undefined : listPrice(options.model);
  return {
    name: options.name,
    tier: options.tier,
    location: options.location,
    model: options.model,
    price: options.price ?? listed ?? { input: 0, output: 0 },
    currency: listed ? "USD" : "EUR",
    async complete({ system, user, schema, fallbackSchema, repair, maxOutputTokens, beforeRetry }) {
      const post = (answerSchema: object) =>
        fetch(`${options.baseUrl.replace(/\/$/, "")}/chat/completions`, {
          method: "POST",
          // A model that never answers must not hang a change or a first build for good; a local
          // model on a slow machine still gets long enough for a large answer.
          signal: AbortSignal.timeout(options.tier === "local" ? 600_000 : 180_000),
          headers: {
            "Content-Type": "application/json",
            ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
            ...(repair ? { "X-Smithable-Repair": "1" } : {}),
          },
          body: JSON.stringify({
            model: options.model,
            ...(maxOutputTokens ? { max_tokens: maxOutputTokens } : {}),
            ...(steady ? { temperature: 0 } : {}),
            messages: [
              { role: "system", content: system },
              { role: "user", content: user },
            ],
            response_format: {
              type: "json_schema",
              json_schema: { name: "answer", schema: answerSchema },
            },
          }),
        });
      const postAgain = (answerSchema: object) => {
        beforeRetry?.();
        return post(answerSchema);
      };
      let current = strict === false && fallbackSchema ? fallbackSchema : schema;
      let response = await post(current);
      if (response.status === 400 && steady && /temperature/.test(await response.clone().text())) {
        steady = false;
        response = await postAgain(current);
      }
      // A 400 for the strict schema: the server's JSON Schema support stops short of it. The
      // simpler schema is tried once, and kept for this server.
      if (response.status === 400 && fallbackSchema && current !== fallbackSchema) {
        strict = false;
        current = fallbackSchema;
        response = await postAgain(current);
      } else if (response.ok && strict === undefined) strict = true;
      // Hosted APIs limit requests per second: wait as long as they ask (or 1, 2, 4 s), then retry.
      for (let retry = 0; response.status === 429 && retry < 3; retry++) {
        const after = Number(response.headers.get("retry-after"));
        await new Promise((r) => setTimeout(r, after > 0 ? after * 1000 : 1000 * 2 ** retry));
        response = await postAgain(current);
      }
      if (response.status === 402) {
        // Free building paused (the hosted gateway, 402 so no client retries it): its own error,
        // by its type; any other 402 stays an ordinary one.
        const text = await response.text();
        const paused = pausedOf(text);
        if (paused) throw new PausedError(paused);
        throw new Error(`${options.name} answered 402: ${text}`);
      }
      if (!response.ok)
        throw new Error(`${options.name} answered ${response.status}: ${await response.text()}`);
      const body = (await response.json()) as {
        model?: string;
        choices?: { message?: { content?: string }; finish_reason?: string }[];
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const completion = {
        text: body.choices?.[0]?.message?.content ?? "",
        model: body.model ?? options.model,
        inputTokens: body.usage?.prompt_tokens ?? 0,
        outputTokens: body.usage?.completion_tokens ?? 0,
      };
      if (body.choices?.[0]?.finish_reason === "length") throw new CutOffAnswerError(completion);
      return completion;
    },
  };
}

/**
 * Which models may see the project: only local ones, local and EU-hosted ones (the default),
 * any, or the providers named in an allowlist.
 */
export type Policy = "local-only" | "eu-only" | "best-available" | { allow: string[] };

export function allowedBy(policy: Policy, provider: Provider): boolean {
  if (policy === "local-only") return provider.location === "local";
  if (policy === "eu-only") return provider.location !== "elsewhere";
  if (policy === "best-available") return true;
  return policy.allow.includes(provider.name);
}

/** The providers a policy allows, cheapest tier first: the order requests escalate in. */
export function route(providers: Provider[], policy: Policy): Provider[] {
  const order: Tier[] = ["local", "smithable", "frontier"];
  return providers
    .filter((p) => allowedBy(policy, p))
    .sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier));
}

export function parsePolicy(text: string | undefined): Policy {
  // Where models may run is a setting: nothing said means the best model configured, wherever
  // it runs; "eu-only" and "local-only" restrict it.
  if (!text) return "best-available";
  if (text === "local-only" || text === "eu-only" || text === "best-available") return text;
  if (text.startsWith("allow:"))
    return {
      allow: text
        .slice(6)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    };
  throw new Error(
    `Unknown AI policy "${text}". Use local-only, eu-only, best-available or allow:<provider>,…`,
  );
}

/** What one model call used, for the change trace. */
export interface Usage {
  /** Answered from a response cache: no tokens and no cost. */
  cached?: boolean;
  provider: string;
  model: string;
  tier: Tier;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  currency: Currency;
}

/**
 * Rounds in which a model mends its own answer from the checks' reasons before the next model
 * tries: four, since a round of Claude Haiku 5.5 costs a tenth of a cent.
 */
export const REPAIRS = 4;

/**
 * The largest prompt sent, in tokens, estimated at three characters each (JSON and YAML make
 * short tokens): Claude Haiku 5.5 charges five times as much for a prompt over 100k tokens, and
 * none of ours needs that many.
 */
export const MAX_PROMPT_TOKENS = 100_000;

/**
 * Asks a provider for a JSON answer and records what the call used. Throws when the model
 * is unreachable or its answer is not JSON.
 */
export async function completeJson(
  provider: Provider,
  request: CompletionRequest,
  usage: Usage[],
): Promise<unknown> {
  const size = Math.ceil(
    (request.system.length + request.user.length + JSON.stringify(request.schema).length) / 3,
  );
  if (size > MAX_PROMPT_TOKENS)
    throw new Error(
      `The request is too large for the model (about ${size} tokens; at most ${MAX_PROMPT_TOKENS}).`,
    );
  let completion: Completion;
  let cutOff: CutOffAnswerError | undefined;
  try {
    completion = await provider.complete(request);
  } catch (error) {
    if (error instanceof FailedAnswerError) {
      record(provider, error.completion, usage);
      throw error;
    }
    if (!(error instanceof CutOffAnswerError)) throw error;
    cutOff = error;
    completion = error.completion;
  }
  record(provider, completion, usage);
  if (cutOff) throw cutOff;
  try {
    return JSON.parse(completion.text);
  } catch (error) {
    throw new JsonAnswerError(
      error instanceof Error ? error.message : String(error),
      completion.text,
    );
  }
}

/** Records what one call used, answered or not. */
function record(provider: Provider, completion: Completion, usage: Usage[]): void {
  usage.push({
    provider: provider.name,
    model: completion.model,
    tier: provider.tier,
    inputTokens: completion.inputTokens,
    outputTokens: completion.outputTokens,
    // Prices are per million tokens in the provider's currency, unless it reports its own cost.
    cost:
      completion.cost?.amount ??
      (completion.inputTokens * provider.price.input +
        completion.outputTokens * provider.price.output) /
        1_000_000,
    currency: completion.cost?.currency ?? provider.currency ?? "EUR",
    ...(completion.cached ? { cached: true } : {}),
  });
}

/** A completed answer that was not JSON; a draft may repair punctuation or request it again. */
export class JsonAnswerError extends SyntaxError {
  constructor(
    message: string,
    readonly text: string,
  ) {
    super(message);
  }
}

/** Where a response cache keeps its answers: the host decides (a folder, for the CLI). */
export interface ResponseStore {
  get(key: string): Promise<string | undefined>;
  /** The request comes along so a recording can say what was asked (T784); a store may drop it. */
  set(key: string, value: string, request?: RecordedRequest): Promise<void>;
}

/** A request as a recording keeps it, with the provider and model it went to. */
export interface RecordedRequest extends Omit<CompletionRequest, "beforeRetry"> {
  provider: string;
  model: string | null;
}

/**
 * A provider that answers a request it has seen before from the store, by the hash of the
 * model, the system text, the user text and the schemas, and asks the model only otherwise. For
 * the benchmark and tests (requests go out at temperature 0); never on for people by default. A
 * cached answer costs nothing and counts no tokens.
 */
export function cached(provider: Provider, store: ResponseStore): Provider {
  return {
    ...provider,
    async complete(request) {
      const key = await sha256(
        JSON.stringify([
          provider.name,
          provider.model ?? null,
          request.system,
          request.user,
          request.schema,
          request.fallbackSchema ?? null,
          ...(request.maxOutputTokens === undefined ? [] : [request.maxOutputTokens]),
        ]),
      );
      const kept = await store.get(key);
      if (kept !== undefined) {
        const { text, model } = JSON.parse(kept) as Completion;
        return { text, model, inputTokens: 0, outputTokens: 0, cached: true };
      }
      const completion = await provider.complete(request);
      const { beforeRetry: _beforeRetry, ...recorded } = request;
      await store.set(key, JSON.stringify(completion), {
        provider: provider.name,
        model: provider.model ?? null,
        ...recorded,
      });
      return completion;
    },
  };
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
