import { BusyError, completeJson, DeclinedAnswerError, type Usage } from "@smithable/ai";
import { afterEach, expect, test, vi } from "vitest";
import { anthropic } from "./anthropic.js";
import { aiProviders } from "./ask.js";

afterEach(() => vi.unstubAllGlobals());

test("a request is a Messages call with the schema as structured output and the system text cached", async () => {
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] =
    [];
  vi.stubGlobal(
    "fetch",
    async (url: string, init: { headers: Record<string, string>; body: string }) => {
      sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(
        JSON.stringify({
          content: [{ type: "text", text: '{"kind":"answer","text":"Yes."}' }],
          stop_reason: "end_turn",
          usage: {
            input_tokens: 100,
            output_tokens: 20,
            cache_read_input_tokens: 1000,
            cache_creation_input_tokens: 0,
          },
        }),
        { status: 200 },
      );
    },
  );
  const provider = anthropic("claude-haiku-5-5", "test-key");
  const answer = await provider.complete({
    system: "You change a Smithable app.",
    user: "Who can delete orders?",
    schema: { type: "object" },
  } as never);
  expect(answer.text).toBe('{"kind":"answer","text":"Yes."}');
  expect(answer.inputTokens).toBe(1100);
  // 100 fresh at $0.10, 1,000 read at $0.01 and 20 out at $0.50, per million.
  expect(answer.cost?.amount).toBeCloseTo((100 * 0.1 + 1000 * 0.01 + 20 * 0.5) / 1e6, 12);
  const [call] = sent;
  expect(call?.headers["x-api-key"]).toBe("test-key");
  expect(call?.body.output_config).toEqual({
    format: { type: "json_schema", schema: { type: "object" } },
  });
  expect(call?.body.system).toEqual([
    { type: "text", text: "You change a Smithable app.", cache_control: { type: "ephemeral" } },
  ]);
  expect(call?.body.max_tokens).toBe(16000);
});

test("a draft can request a larger output allowance", async () => {
  let maxTokens: unknown;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    maxTokens = JSON.parse(String(init.body)).max_tokens;
    return Response.json({
      content: [{ type: "text", text: "{}" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  });
  await anthropic("claude-haiku-5-5", "test-key").complete({
    system: "Return JSON",
    user: "A draft",
    schema: {},
    maxOutputTokens: 32000,
  });
  expect(maxTokens).toBe(32000);
});

test("several models are tried cheapest first, each its own provider; without a key, none", () => {
  const env = {
    SMITHABLE_FRONTIER: "anthropic",
    SMITHABLE_FRONTIER_MODEL: "claude-haiku-5-5, claude-sonnet-5-5",
    ANTHROPIC_API_KEY: "k",
  };
  expect(aiProviders(env).map((p) => p.model)).toEqual(["claude-haiku-5-5", "claude-sonnet-5-5"]);
  expect(aiProviders({ ...env, ANTHROPIC_API_KEY: "" })).toEqual([]);
});

const request = { system: "", user: "", schema: {} };

test("a refusal is said as one, with what it used counted", async () => {
  const fetch = vi.fn(async () =>
    Response.json({
      stop_reason: "refusal",
      content: [{ type: "text", text: "Half an" }],
      usage: { input_tokens: 1000, output_tokens: 10 },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const usage: Usage[] = [];
  const call = completeJson(anthropic("claude-sonnet-5-5", "k"), request, usage);
  await expect(call).rejects.toBeInstanceOf(DeclinedAnswerError);
  await expect(call).rejects.toMatchObject({
    message: "The model declined the request.",
    completion: { text: "" },
  });
  expect(usage).toMatchObject([{ inputTokens: 1000, outputTokens: 10, currency: "USD" }]);
  // 1,000 in at $2 and 10 out at $10, per million.
  expect(usage[0]?.cost).toBeCloseTo((1000 * 2 + 10 * 10) / 1e6, 12);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each([429, 529])("a %i is tried again, each try counted, then said", async (status) => {
  vi.useFakeTimers();
  try {
    const busy = () => Response.json({ error: { message: "overloaded" } }, { status });
    const fetch = vi.fn(async () => busy());
    vi.stubGlobal("fetch", fetch);
    const beforeRetry = vi.fn();
    const failed = expect(
      anthropic("claude-sonnet-5-5", "k").complete({ ...request, beforeRetry }),
    ).rejects.toThrow(`Anthropic's API answered ${status}: overloaded`);
    await vi.advanceTimersByTimeAsync(7_000);
    await failed;
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(beforeRetry).toHaveBeenCalledTimes(3);

    fetch.mockImplementationOnce(async () => busy());
    fetch.mockImplementationOnce(async () =>
      Response.json({ content: [{ type: "text", text: "{}" }] }),
    );
    const call = anthropic("claude-sonnet-5-5", "k").complete(request);
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await call).text).toBe("{}");
  } finally {
    vi.useRealTimers();
  }
});

test("asked to wait longer than half a minute, it says until when at once", async () => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T10:00:00Z") });
  try {
    const fetch = vi.fn(
      async () => new Response("{}", { status: 429, headers: { "retry-after": "3600" } }),
    );
    vi.stubGlobal("fetch", fetch);
    const error = await anthropic("claude-sonnet-5-5", "k")
      .complete(request)
      .catch((e) => e);
    expect(error).toBeInstanceOf(BusyError);
    expect(error.message).toBe("Anthropic's API answered 429: busy until 2026-12-25 11:00 UTC.");
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

/** What fetch does when its signal stops it. */
const aborted = (init?: RequestInit) =>
  new Promise<never>((_, reject) =>
    init?.signal?.addEventListener("abort", () =>
      reject(new DOMException("aborted", "AbortError")),
    ),
  );

test.each([
  ["that never answers", (_url: string, init: RequestInit) => aborted(init)],
  [
    "that stops inside its answer",
    async (_url: string, init: RequestInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"content":['));
            aborted(init).catch((error) => controller.error(error));
          },
        }),
      ),
  ],
])("a server %s is stopped after three minutes", async (_, fetch) => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("fetch", fetch);
    const failed = expect(anthropic("claude-sonnet-5-5", "k").complete(request)).rejects.toThrow(
      "The frontier model (claude-sonnet-5-5) did not finish its answer within 3 minutes and was stopped.",
    );
    await vi.advanceTimersByTimeAsync(180_000);
    await failed;
  } finally {
    vi.useRealTimers();
  }
});

test("a second request without the schema is counted before it goes", async () => {
  const fetch = vi.fn(async () =>
    Response.json({ error: { message: "output_config: no such keyword" } }, { status: 400 }),
  );
  vi.stubGlobal("fetch", fetch);
  const spent = new Error("No model calls remaining.");
  const beforeRetry = () => {
    throw spent;
  };
  await expect(
    anthropic("claude-sonnet-5-5", "k").complete({ ...request, beforeRetry }),
  ).rejects.toBe(spent);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a fenced JSON answer is the JSON alone", async () => {
  const { unfenced } = await import("./anthropic.js");
  expect(unfenced('```json\n{"kind":"answer"}\n```')).toBe('{"kind":"answer"}');
  expect(unfenced('{"kind":"answer"}')).toBe('{"kind":"answer"}');
});

test.each(["max_tokens", "model_context_window_exceeded"])(
  "Anthropic reports %s as cut-off output with usage",
  async (stopReason) => {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          JSON.stringify({
            stop_reason: stopReason,
            content: [{ type: "text", text: "{}" }],
            usage: { input_tokens: 10, output_tokens: 16000 },
          }),
          { status: 200 },
        ),
    );
    await expect(
      anthropic("claude-haiku-5-5", "k").complete({ system: "", user: "", schema: {} } as never),
    ).rejects.toMatchObject({
      message: "The model's answer was cut off.",
      completion: { text: "{}", inputTokens: 10, outputTokens: 16000 },
    });
  },
);

test("closed shuts every object schema, and only schemas: a field named properties, an enum", async () => {
  const { closed } = await import("./anthropic.js");
  expect(
    closed({
      type: "object",
      properties: {
        properties: { type: "string" },
        kind: { enum: [{ properties: 1 }] },
        child: { type: "object", properties: { a: { type: "string" } } },
      },
    }),
  ).toEqual({
    type: "object",
    additionalProperties: false,
    properties: {
      properties: { type: "string" },
      kind: { enum: [{ properties: 1 }] },
      child: { type: "object", properties: { a: { type: "string" } }, additionalProperties: false },
    },
  });
});

test("closed leaves out the refused bounds the engine checks on each type, and keeps the rest (T1605)", async () => {
  const { closed } = await import("./anthropic.js");
  expect(
    closed({
      type: "object",
      minProperties: 1,
      properties: {
        list: {
          type: "array",
          minItems: 2,
          maxItems: 4,
          uniqueItems: true,
          items: { type: "string" },
        },
        one: { type: "array", minItems: 1, items: { type: "string", minLength: 1, maxLength: 9 } },
        count: { type: "integer", minimum: 0, maximum: 9 },
        share: { type: ["number", "null"], maximum: 1, exclusiveMinimum: 0 },
        type: { type: "object", maxProperties: 2, properties: { a: { type: "string" } } },
        word: { type: "string", minimum: 1, pattern: "^a" },
      },
    }),
  ).toEqual({
    type: "object",
    additionalProperties: false,
    properties: {
      list: { type: "array", items: { type: "string" } },
      one: { type: "array", minItems: 1, items: { type: "string", minLength: 1, maxLength: 9 } },
      count: { type: "integer" },
      // Checked nowhere, so kept: the API refuses it and the request goes again without it.
      share: { type: ["number", "null"], exclusiveMinimum: 0 },
      type: {
        type: "object",
        maxProperties: 2,
        properties: { a: { type: "string" } },
        additionalProperties: false,
      },
      word: { type: "string", minimum: 1, pattern: "^a" },
    },
  });
});

test("a schema with a map is not sent as structured output: one request, without it (T1597)", async () => {
  const sent: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    sent.push(body);
    if (body.output_config)
      return Response.json({ error: { message: "output_config: maps refused" } }, { status: 400 });
    return Response.json({
      content: [{ type: "text", text: "{}" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 1, output_tokens: 1 },
    });
  });
  const map = {
    type: "object",
    properties: { texts: { type: "object", additionalProperties: { type: "string" } } },
  };
  await anthropic("claude-haiku-5-5", "test-key").complete({ system: "s", user: "u", schema: map });
  expect(sent).toHaveLength(1);
  expect(sent[0]?.output_config).toBeUndefined();
});

test("takesSchema refuses maps, and only maps: a field named like a keyword, an enum value", async () => {
  const { takesSchema } = await import("./anthropic.js");
  expect(takesSchema({ type: "object", additionalProperties: true })).toBe(false);
  expect(takesSchema({ type: "object", patternProperties: { "^a": {} } })).toBe(false);
  expect(takesSchema({ anyOf: [{ type: "string" }, { additionalProperties: {} }] })).toBe(false);
  expect(takesSchema({ items: { type: "object", unevaluatedProperties: true } })).toBe(false);
  expect(takesSchema({ type: "string", "x-ui": { additionalProperties: true } })).toBe(true);
  expect(
    takesSchema({
      type: "object",
      additionalProperties: false,
      properties: {
        additionalProperties: { type: "string" },
        patternProperties: { type: "string" },
        kind: { enum: [{ additionalProperties: true }] },
        value: { default: { patternProperties: 1 } },
      },
      dependencies: { additionalProperties: ["id"] },
    }),
  ).toBe(true);
});

test("a 400 to a request without structured output is an error, not asked again (T1597)", async () => {
  let calls = 0;
  vi.stubGlobal("fetch", async () => {
    calls++;
    return Response.json({ error: { message: "additionalProperties: bad" } }, { status: 400 });
  });
  const map = { type: "object", additionalProperties: { type: "string" } };
  await expect(
    anthropic("claude-haiku-5-5", "test-key").complete({ system: "s", user: "u", schema: map }),
  ).rejects.toThrow("400");
  expect(calls).toBe(1);
});

test("a model whose price is not known has an unknown cost, not none", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      stop_reason: "end_turn",
      content: [{ type: "text", text: "{}" }],
      usage: { input_tokens: 1000, output_tokens: 10 },
    }),
  );
  const usage: Usage[] = [];
  await completeJson(anthropic("claude-unlisted", "k"), request, usage);
  expect(usage).toMatchObject([{ inputTokens: 1000, outputTokens: 10 }]);
  expect(usage[0]).not.toHaveProperty("cost");
});
