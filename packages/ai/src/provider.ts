// Model providers and the AI policy (ARCHITECTURE §9.5). Every tier speaks the same operation
// schemas, so swapping the model behind a tier never changes the product.

/** Tier 1 runs on the user's machine, tier 2 is the Smithable model, tier 3 a frontier model. */
export type Tier = "local" | "smithable" | "frontier";

/** Where a model runs: what the AI policy decides on; "unknown" when nothing says. */
export type Location = "local" | "eu" | "elsewhere" | "unknown";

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
   * A second try after an answer that could not be applied, or a model that gave up: sent with
   * `X-Smithable-Repair: 1`, so a gateway that cascades to a stronger model knows without reading
   * the prompt. `route` takes it off where the policy does not allow that model.
   */
  repair?: boolean;
  /** Part of an app's first draft, which the drafting model answers where one is named (`forDraft`). */
  draft?: boolean;
  /** The hosted service's id of the change this call is part of: sent as `X-Smithable-Change`. */
  change?: string;
  /** Output allowance for a first draft, which can contain many operations. */
  maxOutputTokens?: number;
  /** Reserve another attempt before a provider resends an HTTP request. */
  beforeRetry?: () => void;
  /**
   * Told as a streamed answer grows (a local model's, T2453), with the characters so far, so a
   * caller can show that a slow model is still at work.
   */
  onProgress?: (characters: number) => void;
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

/**
 * The model declined the request, whichever way its service says so: no fault of the answer's form,
 * so the same model is not asked again. What it used is recorded; what it wrote before is not kept.
 */
export class DeclinedAnswerError extends FailedAnswerError {
  constructor(completion: Completion) {
    super("The model declined the request.", "refusal", { ...completion, text: "" });
  }
}

/** A service that asks for a longer wait than a call may take: until when, instead of waiting. */
export class BusyError extends Error {
  constructor(
    readonly provider: string,
    readonly status: number,
    readonly until: Date,
  ) {
    // Up to the next whole minute, so nobody comes back too early.
    const minute = new Date(Math.ceil(until.getTime() / 60_000) * 60_000).toISOString();
    super(
      `${provider} answered ${status}: busy until ${minute.slice(0, 16).replace("T", " ")} UTC.`,
    );
  }
}

const TIER_LABELS: Record<Tier, string> = {
  local: "The local model",
  smithable: "The Smithable model",
  frontier: "The frontier model",
};

/**
 * A model call stopped because the model took too long (T2453): said as such, with the model and
 * the time, never as a bare "fetch failed". `silent` marks a model that sent nothing for that
 * long; otherwise it was still answering when the call's whole allowance ran out.
 */
export class ModelTimeoutError extends Error {
  constructor(
    readonly tier: Tier,
    readonly model: string,
    readonly seconds: number,
    readonly silent: boolean,
  ) {
    const time = seconds % 60 === 0 ? `${seconds / 60} minutes` : `${seconds} seconds`;
    super(
      silent
        ? `${TIER_LABELS[tier]} (${model}) sent nothing for ${time} and was stopped.`
        : `${TIER_LABELS[tier]} (${model}) did not finish its answer within ${time} and was stopped.`,
    );
  }
}

interface Limits {
  total: number;
  silence?: number;
}

/**
 * How long one attempt may take. A local model's answer is streamed: it may take long while
 * it keeps sending, and is stopped after five minutes of silence (as long as Node's fetch waits
 * for a server's first byte) or half an hour in all. A hosted model answers within three minutes.
 */
const LIMITS: Record<"local" | "hosted", Limits> = {
  local: { total: 1_800_000, silence: 300_000 },
  hosted: { total: 180_000 },
};

/** One attempt's clock: aborts on its limits and remembers which one it was. */
function attemptClock(limits: Limits) {
  const controller = new AbortController();
  let stopped: "silence" | "total" | undefined;
  const stop = (why: "silence" | "total") => {
    stopped ??= why;
    controller.abort();
  };
  const total = setTimeout(() => stop("total"), limits.total);
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    if (limits.silence === undefined) return;
    clearTimeout(quiet);
    quiet = setTimeout(() => stop("silence"), limits.silence);
  };
  heard();
  return {
    signal: controller.signal,
    heard,
    get stopped() {
      return stopped;
    },
    done() {
      clearTimeout(total);
      clearTimeout(quiet);
    },
  };
}

/** Node's fetch giving up on a server that sends nothing (undici's headers or body timeout). */
function fetchTimedOut(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown } } | undefined)?.cause?.code;
  return code === "UND_ERR_HEADERS_TIMEOUT" || code === "UND_ERR_BODY_TIMEOUT";
}

/** How often a busy service is asked again within one call, and the longest wait it may ask for. */
const RETRIES = 3;
const LONGEST_WAIT = 30_000;

/** How a service said that it is busy: its status, and its `retry-after` when it gave one. */
export interface Busy {
  status: number;
  retryAfter?: string | null;
}

/** The milliseconds a `retry-after` asks for, in seconds or as a date; undefined when it asks for none. */
function waitOf(retryAfter: string | null | undefined): number | undefined {
  if (!retryAfter) return undefined;
  const seconds = Number(retryAfter);
  const wait = Number.isNaN(seconds) ? Date.parse(retryAfter) - Date.now() : seconds * 1000;
  return wait > 0 ? wait : undefined;
}

/** What a provider sends its requests with, during one `modelCall`. */
export interface ModelCall {
  /**
   * Sends one request, on a clock of its own whose signal must stop it. While `busyOf` finds the
   * answer to say that the service is busy, it is sent again: three times at most, after the wait
   * the service asks for, or 1, 2 and 4 seconds. A wait of more than half a minute is a `BusyError`.
   * Every request of a call after its first is told to `beforeRetry` before it goes.
   */
  send<T>(
    request: (signal: AbortSignal) => Promise<T>,
    busyOf: (answer: T) => Busy | undefined,
    letGo?: (answer: T) => Promise<unknown> | undefined,
  ): Promise<T>;
  /** `send` for an HTTP request, where 429 and 529 (overloaded) say that the service is busy. */
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** Something of the answer came: a limit on silence starts over. */
  heard(): void;
}

/**
 * One call of a model, with the time limits, second tries and timeouts that every provider shares:
 * an attempt stopped on its clock is a `ModelTimeoutError`, with the model and how long it was given.
 */
export async function modelCall<T>(
  {
    name,
    tier,
    model,
    beforeRetry,
    limits = LIMITS[tier === "local" ? "local" : "hosted"],
  }: {
    name: string;
    tier: Tier;
    model: string;
    beforeRetry?: (() => void) | undefined;
    limits?: Limits;
  },
  work: (call: ModelCall) => Promise<T>,
): Promise<T> {
  let clock: ReturnType<typeof attemptClock> | undefined;
  const send: ModelCall["send"] = async (request, busyOf, letGo) => {
    for (let retry = 0; ; retry++) {
      if (clock) {
        clock.done();
        beforeRetry?.();
      }
      clock = attemptClock(limits);
      const answer = await request(clock.signal);
      // Silence counts from the headers on, once they come.
      clock.heard();
      const busy = busyOf(answer);
      if (!busy) return answer;
      const wait = waitOf(busy.retryAfter) ?? 1000 * 2 ** retry;
      const tooLong = wait > LONGEST_WAIT;
      if (retry === RETRIES && !tooLong) return answer;
      clock.done();
      // Let the refusal go before the wait, not after it (T2921).
      await letGo?.(answer);
      if (tooLong) throw new BusyError(name, busy.status, new Date(Date.now() + wait));
      await new Promise((r) => setTimeout(r, wait));
    }
  };
  try {
    return await work({
      send,
      fetch: (url, init) =>
        send(
          (signal) => fetch(url, { ...init, signal }),
          ({ status, headers }) =>
            status === 429 || status === 529
              ? { status, retryAfter: headers.get("retry-after") }
              : undefined,
          (response) => response.body?.cancel().catch(() => {}),
        ),
      heard: () => clock?.heard(),
    });
  } catch (error) {
    // Stopped on its own clock, or by Node's fetch giving up on a silent server first.
    const why = clock?.stopped;
    if (why === "silence" || fetchTimedOut(error))
      throw new ModelTimeoutError(tier, model, (limits.silence ?? 300_000) / 1000, true);
    if (why === "total") throw new ModelTimeoutError(tier, model, limits.total / 1000, false);
    throw error;
  } finally {
    clock?.done();
  }
}

interface ChatAnswer {
  model?: string;
  choices?: {
    message?: { content?: string | null; refusal?: string | null };
    finish_reason?: string;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * The answer from a response: read as server-sent events when the server streamed it, telling
 * `heard` and `onProgress` at each piece; as one JSON body when it did not (telling `heard` as
 * its bytes come in too). A stream is done at `[DONE]`; an error (an `error` field, or an event named
 * `error`), or a stream that ends with neither `[DONE]` nor a finish reason, is an error, never a
 * shorter answer. An event the stream ends inside, with no blank line after it, is dropped, as
 * server-sent events define it.
 */
/** A response's whole body as text, telling `heard` as its bytes come in (T2921). */
async function readText(response: Response, heard: () => void): Promise<string> {
  if (!response.body) return response.text();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let whole = "";
  for (let piece = await reader.read(); !piece.done; piece = await reader.read()) {
    heard();
    whole += decoder.decode(piece.value, { stream: true });
  }
  return whole + decoder.decode();
}

async function readAnswer(
  name: string,
  response: Response,
  heard: () => void,
  onProgress?: (characters: number) => void,
): Promise<ChatAnswer> {
  if (!response.body) return (await response.json()) as ChatAnswer;
  if (!response.headers.get("content-type")?.toLowerCase().includes("text/event-stream"))
    return JSON.parse(await readText(response, heard)) as ChatAnswer;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let data: string[] = [];
  let kind = "";
  let content = "";
  let refusal = "";
  let model: string | undefined;
  let finish: string | undefined;
  let usage: ChatAnswer["usage"];
  let ended = false;
  // One event: its data lines joined, as server-sent events define it.
  const event = () => {
    const payload = data.join("\n").trim();
    const named = kind;
    data = [];
    kind = "";
    if (named === "error")
      throw new Error(`${name} answered with an error: ${payload || "(no message)"}`);
    if (!payload) return;
    if (payload === "[DONE]") {
      ended = true;
      return;
    }
    const chunk = JSON.parse(payload) as {
      model?: string;
      choices?: {
        delta?: { content?: string | null; refusal?: string | null };
        finish_reason?: string | null;
      }[];
      usage?: ChatAnswer["usage"] | null;
      error?: { message?: string } | string;
    };
    if (chunk.error)
      throw new Error(
        `${name} answered with an error: ${typeof chunk.error === "string" ? chunk.error : (chunk.error.message ?? JSON.stringify(chunk.error))}`,
      );
    model ??= chunk.model;
    if (chunk.usage) usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    refusal += choice?.delta?.refusal ?? "";
    if (choice?.delta?.content) {
      content += choice.delta.content;
      onProgress?.(content.length);
    }
  };
  const feed = (lines: string[]) => {
    for (const line of lines) {
      if (ended) return;
      if (line === "") event();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      else if (line.startsWith("event:")) kind = line.slice(6).trim();
    }
  };
  // Lines end at CR, LF or CRLF. A CR ends its line at once; an LF that opens the next piece
  // after it is the rest of that CRLF.
  let afterCr = false;
  const take = () => {
    // An empty piece changes nothing, not even whether the last one ended in a CR (T2921).
    if (pending === "") return;
    if (afterCr && pending.startsWith("\n")) pending = pending.slice(1);
    afterCr = pending.endsWith("\r");
    if (pending === "") return;
    const lines = pending.split(/\r\n|\r|\n/);
    pending = lines.pop() ?? "";
    feed(lines);
  };
  try {
    while (!ended) {
      const { done, value } = await reader.read();
      if (done) {
        // Lines the stream ended on still count; an event without its blank line does not.
        pending += decoder.decode();
        take();
        break;
      }
      heard();
      pending += decoder.decode(value, { stream: true });
      take();
    }
  } finally {
    // A server that keeps the stream open after [DONE], or one left on an error: let it go.
    await reader.cancel().catch(() => {});
  }
  // An event the stream ended inside is unfinished, even after a finish reason; a bare [DONE]
  // without its blank line is only the end marker.
  const partial = [...data, pending].join("\n").trim();
  if (
    !ended &&
    (!finish ||
      kind !== "" ||
      (partial !== "" && partial !== "data: [DONE]" && partial !== "[DONE]"))
  )
    throw new Error(`${name} stopped sending before its answer was finished.`);
  return {
    ...(model ? { model } : {}),
    choices: [{ message: { content, refusal }, ...(finish ? { finish_reason: finish } : {}) }],
    ...(usage ? { usage } : {}),
  };
}

export type Currency = "EUR" | "USD";

export interface Provider {
  name: string;
  tier: Tier;
  location: Location;
  /** Per million input and output tokens, in `currency`; 0 for a local model, left out when unknown. */
  price?: { input: number; output: number };
  /** The currency of `price`: euros unless said. */
  currency?: Currency;
  /** The model asked, when the provider names one: a response cache keys on it. */
  model?: string;
  /**
   * The stronger model behind the same address, which a call marked `repair` goes to, and where it
   * runs, as the host says (docs/design/honest-plan.md §2). Not named: the address is not asked
   * again when its model gives up, since the same one would answer.
   */
  stronger?: { model: string; location?: Location };
  /**
   * The model behind the same address that makes an app's first draft, where the host names one: a
   * call marked `draft` goes to it. It runs where the address does, so the same policy holds.
   */
  drafting?: { model: string; price?: Provider["price"]; currency?: Currency };
  complete(request: CompletionRequest): Promise<Completion>;
}

/** The provider as an app's first draft asks it: by its drafting model and that model's price. */
export function forDraft(provider: Provider): Provider {
  const { drafting, price: _price, currency: _currency, ...rest } = provider;
  return drafting
    ? {
        ...rest,
        ...drafting,
        complete: (request) => provider.complete({ ...request, draft: true }),
      }
    : provider;
}

/** The provider as this request asks it: a wrapper inside `forDraft` still has both models. */
export function askedAs(provider: Provider, request: CompletionRequest): Provider {
  return request.draft ? forDraft(provider) : provider;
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

/** A drafting model with the price given, else its list price, else none: never the other model's. */
function priced({ model, price }: NonNullable<OpenAICompatibleOptions["drafting"]>) {
  const listed = price ? undefined : listPrice(model);
  const known = price ?? listed;
  const currency: Currency = listed ? "USD" : "EUR";
  return { model, ...(known ? { price: known } : {}), currency };
}

export interface OpenAICompatibleOptions {
  name: string;
  /** E.g. http://localhost:11434/v1 for Ollama, https://api.eu.mistral.ai/v1 for Mistral. */
  baseUrl: string;
  model: string;
  apiKey?: string;
  tier: Tier;
  location: Location;
  price?: { input: number; output: number };
  stronger?: Provider["stronger"];
  /** The model first drafts are made with, and its price: without one, its list price. */
  drafting?: { model: string; price?: Provider["price"] };
}

/**
 * A provider for any OpenAI-compatible chat completions API: Ollama, llama.cpp, vLLM, Mistral
 * and most EU hosts. The answer is constrained to the JSON schema where the server supports it.
 */
/** Why free building is paused, and until when (the hosted gateway's refusal, B's T745). */
export interface Paused {
  /**
   * The account's own day or month, the ceiling over every free account, or the most one change may
   * use: that one stopped in the middle, and the next may start at once.
   */
  reason: "day" | "month" | "shared" | "change";
  /** When it lifts, as an exact UTC time. */
  until: string;
  /** Said before a change that was not started: what it is expected to use and what is left, in euros. */
  expected?: number;
  left?: number;
  /** The service's page for inviting someone: an absolute address, shown as a link. */
  invite?: string;
}

/** A model call refused because free building is paused: not an error of the model's. */
export class PausedError extends Error {
  constructor(readonly paused: Paused) {
    super(
      paused.reason === "change"
        ? "The change used as much AI as one change may, so it was stopped."
        : `Free building is paused (${paused.reason}) until ${paused.until}.`,
    );
  }
}

/** The gateway's paused refusal from a 402's body, or nothing when it is another 402. */
export function pausedOf(text: string): Paused | undefined {
  try {
    const error = (JSON.parse(text) as { error?: Record<string, unknown> }).error;
    if (error?.type === "change-stopped")
      return { reason: "change", until: new Date().toISOString() };
    if (error?.type !== "paused") return undefined;
    const reason = error.reason;
    if (reason !== "day" && reason !== "month" && reason !== "shared") return undefined;
    if (typeof error.until !== "string" || Number.isNaN(Date.parse(error.until))) return undefined;
    // Only a well-formed https address is shown as the invite link.
    const invite =
      typeof error.invite === "string" && URL.parse(error.invite)?.protocol === "https:"
        ? error.invite
        : undefined;
    const euros = (value: unknown) =>
      typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
    const [expected, left] = [euros(error.expected), euros(error.left)];
    return {
      reason,
      until: error.until,
      ...(invite ? { invite } : {}),
      ...(expected !== undefined && left !== undefined ? { expected, left } : {}),
    };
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
  const modelFor = (request: CompletionRequest) =>
    (request.draft && options.drafting?.model) || options.model;
  // A model that never answers must not hang a change or a first build for good; a local model
  // on a slow machine is streamed, so it may take long while it keeps answering (T2453).
  const local = options.tier === "local";
  const ask = async (request: CompletionRequest, call: ModelCall): Promise<Completion> => {
    const { system, user, schema, fallbackSchema, repair, change, maxOutputTokens, onProgress } =
      request;
    const asked = modelFor(request);
    const post = (answerSchema: object) =>
      call.fetch(`${options.baseUrl.replace(/\/$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
          ...(repair ? { "X-Smithable-Repair": "1" } : {}),
          ...(change ? { "X-Smithable-Change": change } : {}),
        },
        body: JSON.stringify({
          model: asked,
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
          // A local model's answer comes in pieces as it is written: progress can be shown,
          // and a slow model is not cut off while it still answers.
          ...(local ? { stream: true, stream_options: { include_usage: true } } : {}),
        }),
      });
    // A response given up for a retry is let go first, so its connection does not stay open.
    const postAgain = async (answerSchema: object, given: Response) => {
      await given.body?.cancel().catch(() => {});
      return post(answerSchema);
    };
    // An error's body is heard as it comes too: a server still sending one is not silent (T2921).
    const errorText = (given: Response) => readText(given, call.heard);
    let current = strict === false && fallbackSchema ? fallbackSchema : schema;
    let response = await post(current);
    if (
      response.status === 400 &&
      steady &&
      /temperature/.test(await errorText(response.clone()))
    ) {
      steady = false;
      response = await postAgain(current, response);
    }
    // A 400 for the strict schema: the server's JSON Schema support stops short of it. The
    // simpler schema is tried once, and kept for this server.
    if (response.status === 400 && fallbackSchema && current !== fallbackSchema) {
      strict = false;
      current = fallbackSchema;
      response = await postAgain(current, response);
    } else if (response.ok && strict === undefined) strict = true;
    if (response.status === 402) {
      // Free building paused (the hosted gateway, 402 so no client retries it): its own error,
      // by its type; any other 402 stays an ordinary one.
      const text = await errorText(response);
      const paused = pausedOf(text);
      if (paused) throw new PausedError(paused);
      throw new Error(`${options.name} answered 402: ${text}`);
    }
    if (!response.ok)
      throw new Error(`${options.name} answered ${response.status}: ${await errorText(response)}`);
    const body = await readAnswer(options.name, response, call.heard, onProgress);
    const { message, finish_reason: finish } = body.choices?.[0] ?? {};
    const completion = {
      text: message?.content ?? "",
      model: body.model ?? asked,
      inputTokens: body.usage?.prompt_tokens ?? 0,
      outputTokens: body.usage?.completion_tokens ?? 0,
    };
    if (message?.refusal || finish === "refusal" || finish === "content_filter")
      throw new DeclinedAnswerError(completion);
    if (finish === "length") throw new CutOffAnswerError(completion);
    return completion;
  };
  return {
    name: options.name,
    tier: options.tier,
    location: options.location,
    model: options.model,
    // What nobody said is unknown, never nothing; a model on the user's machine costs nothing.
    price: options.price ?? listed ?? (local ? { input: 0, output: 0 } : undefined),
    currency: listed ? "USD" : "EUR",
    ...(options.stronger ? { stronger: options.stronger } : {}),
    ...(options.drafting ? { drafting: priced(options.drafting) } : {}),
    complete: (request) =>
      modelCall(
        { ...options, model: modelFor(request), beforeRetry: request.beforeRetry },
        (call) => ask(request, call),
      ),
  };
}

/**
 * Which models may see the project: only local ones, local and EU-hosted ones,
 * any (the default), or named providers within an optional location limit.
 */
export type Policy =
  | "local-only"
  | "eu-only"
  | "best-available"
  | { allow: string[]; limit?: "local-only" | "eu-only" };

/** A model whose location is unknown is allowed only where any model is. */
export function allowedBy(policy: Policy, provider: Provider): boolean {
  if (policy === "best-available") return true;
  if (provider.location === "unknown") return false;
  if (policy === "local-only") return provider.location === "local";
  if (policy === "eu-only") return provider.location !== "elsewhere";
  return (
    policy.allow.includes(provider.name) && (!policy.limit || allowedBy(policy.limit, provider))
  );
}

/**
 * Whether the policy allows the stronger model behind a provider's address. One whose location is
 * not said, or that is not named at all, is allowed only where any model is; an allowlist must name
 * the model itself, beside the provider.
 */
function strongerAllowed(policy: Policy, provider: Provider): boolean {
  if (policy === "best-available") return true;
  const { model, location } = provider.stronger ?? {};
  if (!model?.trim() || location === undefined) return false;
  // A model named as its provider is cannot be told from it in the list, so it is not named there.
  if (typeof policy !== "string" && (model === provider.name || !policy.allow.includes(model)))
    return false;
  return allowedBy(policy, { ...provider, location });
}

const cheapestFirst = (providers: Provider[]) => {
  const order: Tier[] = ["local", "smithable", "frontier"];
  return [...providers].sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier));
};

/**
 * The providers a policy allows, cheapest tier first: the order requests escalate in. Where the
 * stronger model behind an address is not allowed, the address no longer names it and no call to
 * it carries the mark that asks for it, whoever makes the call.
 */
export function route(providers: Provider[], policy: Policy): Provider[] {
  return cheapestFirst(providers.filter((p) => allowedBy(policy, p))).map((provider) => {
    if (strongerAllowed(policy, provider)) return provider;
    const { stronger: _, ...rest } = provider;
    return {
      ...rest,
      complete: ({ repair: _mark, ...request }) => provider.complete(request),
    };
  });
}

/**
 * What the policy kept from a request that no model managed, as a fact to add to the answer:
 * nothing when every stronger model set up was allowed.
 */
export function heldBack(providers: Provider[], policy: Policy): string | undefined {
  const all = cheapestFirst(providers);
  const last = all.findLastIndex((p) => allowedBy(policy, p));
  const strongest = all[last];
  if (!strongest) return undefined;
  // Within a tier the order says nothing of strength, so only a higher one counts as kept back.
  const higher = all.slice(last + 1).some((p) => p.tier !== strongest.tier);
  if (!higher && (!strongest.stronger || strongerAllowed(policy, strongest))) return undefined;
  const setting =
    policy === "eu-only"
      ? "keeps this app's AI in the EU"
      : policy === "local-only"
        ? "keeps this app's AI on this machine"
        : "names the AI this app may use";
  return `Your setting ${setting}; I used the strongest model it allows.`;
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
    `Unknown AI policy in SMITHABLE_AI_POLICY. Use local-only, eu-only, best-available or allow:<provider>,…`,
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
  /** Left out when unknown: no price is known for the model and it reported no cost. */
  cost?: number;
  currency: Currency;
}

/** What calls cost together, or nothing when any of them is unknown: a sum would say too little. */
export function costOf(usage: Usage[]): number | undefined {
  return usage.reduce<number | undefined>(
    (sum, { cost }) => (sum === undefined || cost === undefined ? undefined : sum + cost),
    0,
  );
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

/** How large a prompt is in that count, its answer's schema included. */
export const promptTokens = ({
  system,
  user,
  schema,
}: Pick<CompletionRequest, "system" | "user" | "schema">) =>
  Math.ceil((system.length + user.length + JSON.stringify(schema).length) / 3);

/**
 * Asks a provider for a JSON answer and records what the call used. Throws when the model
 * is unreachable or its answer is not JSON.
 */
export async function completeJson(
  provider: Provider,
  request: CompletionRequest,
  usage: Usage[],
): Promise<unknown> {
  const size = promptTokens(request);
  if (size > MAX_PROMPT_TOKENS)
    throw new Error(
      `The request is too large for the model (about ${size} tokens; at most ${MAX_PROMPT_TOKENS}).`,
    );
  const completion = await counted(provider, request, (used) => usage.push(used));
  try {
    return JSON.parse(completion.text);
  } catch (error) {
    throw new JsonAnswerError(
      error instanceof Error ? error.message : String(error),
      completion.text,
    );
  }
}

/**
 * Asks a provider and tells `record` what the call used, whatever came of it: an answer, one cut
 * off, a failed run or a refusal. The one place where a call is counted.
 */
export async function counted(
  provider: Provider,
  request: CompletionRequest,
  record: (usage: Usage) => void,
): Promise<Completion> {
  try {
    const completion = await provider.complete(request);
    record(usageOf(askedAs(provider, request), completion));
    return completion;
  } catch (error) {
    if (error instanceof CutOffAnswerError || error instanceof FailedAnswerError)
      record(usageOf(askedAs(provider, request), error.completion));
    throw error;
  }
}

function usageOf(provider: Provider, completion: Completion): Usage {
  const { model, inputTokens, outputTokens, cached } = completion;
  const { price } = provider;
  // Prices are per million tokens in the provider's currency, unless it reports its own cost.
  const cost =
    completion.cost?.amount ??
    (cached ? 0 : price && (inputTokens * price.input + outputTokens * price.output) / 1_000_000);
  return {
    provider: provider.name,
    model,
    tier: provider.tier,
    inputTokens,
    outputTokens,
    ...(cost === undefined ? {} : { cost }),
    currency: completion.cost?.currency ?? provider.currency ?? "EUR",
    ...(cached ? { cached: true } : {}),
  };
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
      const { model: asked = null } = askedAs(provider, request);
      const key = await sha256(
        JSON.stringify([
          provider.name,
          asked,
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
      const { beforeRetry: _beforeRetry, onProgress: _onProgress, ...recorded } = request;
      await store.set(key, JSON.stringify(completion), {
        provider: provider.name,
        model: asked,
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
