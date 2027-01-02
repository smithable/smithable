import { afterEach, expect, test, vi } from "vitest";
import {
  BusyError,
  CutOffAnswerError,
  cached,
  completeJson,
  costOf,
  counted,
  DeclinedAnswerError,
  FailedAnswerError,
  forDraft,
  listPrice,
  ModelTimeoutError,
  openAICompatible,
  type Provider,
  type Usage,
} from "./provider.js";

test("an explicit output allowance is forwarded without imposing one on other requests", async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ model: "m", choices: [{ message: { content: "{}" } }], usage: {} });
  });
  const provider = openAICompatible({
    name: "test",
    baseUrl: "http://local.invalid",
    model: "m",
    tier: "local",
    location: "local",
  });
  await provider.complete({ system: "s", user: "u", schema: {} });
  await provider.complete({ system: "s", user: "u", schema: {}, maxOutputTokens: 32000 });
  expect(bodies[0]).not.toHaveProperty("max_tokens");
  expect(bodies[1]?.max_tokens).toBe(32000);
});

test("a compatible provider's length limit records usage even when the text parses", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      model: "m",
      choices: [{ message: { content: "{}" }, finish_reason: "length" }],
      usage: { prompt_tokens: 10, completion_tokens: 100 },
    }),
  );
  const provider = openAICompatible({
    name: "test",
    baseUrl: "http://local.invalid",
    model: "m",
    tier: "local",
    location: "local",
  });
  const usage: Usage[] = [];
  await expect(
    completeJson(provider, { system: "s", user: "u", schema: {} }, usage),
  ).rejects.toThrow(/cut off/);
  expect(usage).toHaveLength(1);
  expect(usage[0]).toMatchObject({ inputTokens: 10, outputTokens: 100 });
});

test("a synchronous provider cutoff records usage and rejects even parseable text", async () => {
  const error = new CutOffAnswerError({
    text: "{}",
    model: "custom-model",
    inputTokens: 15,
    outputTokens: 25,
    cost: { amount: 0.003, currency: "USD" },
  });
  const provider: Provider = {
    name: "custom",
    tier: "frontier",
    location: "elsewhere",
    price: { input: 1, output: 2 },
    complete() {
      throw error;
    },
  };
  const usage: Usage[] = [];
  await expect(completeJson(provider, { system: "s", user: "u", schema: {} }, usage)).rejects.toBe(
    error,
  );
  expect(usage).toEqual([
    {
      provider: "custom",
      tier: "frontier",
      model: "custom-model",
      inputTokens: 15,
      outputTokens: 25,
      cost: 0.003,
      currency: "USD",
    },
  ]);
});

test("a provider's ordinary error passes through as it is and records no usage", async () => {
  for (const fails of ["sync", "async"] as const) {
    const error = new Error("unreachable");
    const provider: Provider = {
      name: "custom",
      tier: "frontier",
      location: "elsewhere",
      price: { input: 1, output: 2 },
      complete() {
        if (fails === "sync") throw error;
        return Promise.reject(error);
      },
    };
    const usage: Usage[] = [];
    await expect(
      completeJson(provider, { system: "s", user: "u", schema: {} }, usage),
    ).rejects.toBe(error);
    expect(usage).toEqual([]);
  }
});

afterEach(() => vi.unstubAllGlobals());

test("a rate-limited request waits as long as the server asks, then goes through", async () => {
  const answers = [
    new Response("slow down", { status: 429, headers: { "retry-after": "0.01" } }),
    Response.json({
      model: "m",
      choices: [{ message: { content: '{"kind":"none"}' } }],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    }),
  ];
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => answers.shift() as Response);
  vi.stubGlobal("fetch", fetch);
  const provider = openAICompatible({
    name: "hosted",
    baseUrl: "https://example.eu/v1/",
    model: "m",
    apiKey: "key",
    tier: "smithable",
    location: "eu",
  });
  const completion = await provider.complete({ system: "s", user: "u", schema: {} });
  expect(completion).toEqual({
    text: '{"kind":"none"}',
    model: "m",
    inputTokens: 10,
    outputTokens: 2,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls[0]?.[0]).toBe("https://example.eu/v1/chat/completions");
});

test("a server that refuses the strict schema gets the simpler one, and keeps getting it", async () => {
  const bodies: string[] = [];
  const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = String(init?.body);
    bodies.push(body);
    if (body.includes('"anyOf"'))
      return new Response('{"error":"unsupported schema"}', { status: 400 });
    return Response.json({
      model: "m",
      choices: [{ message: { content: '{"kind":"none"}' } }],
      usage: {},
    });
  });
  vi.stubGlobal("fetch", fetch);
  const provider = openAICompatible({
    name: "hosted",
    baseUrl: "https://example.eu/v1",
    model: "m",
    tier: "smithable",
    location: "eu",
  });
  const strict = { anyOf: [{ type: "object" }] };
  const loose = { type: "object" };
  expect(
    (await provider.complete({ system: "s", user: "u", schema: strict, fallbackSchema: loose }))
      .text,
  ).toBe('{"kind":"none"}');
  expect(bodies).toHaveLength(2);
  await provider.complete({ system: "s", user: "u", schema: strict, fallbackSchema: loose });
  // The second call goes straight to the simpler schema.
  expect(bodies).toHaveLength(3);
  expect(bodies[2]).not.toContain('"anyOf"');
});

test("a known model without a price of its own costs its list price, in dollars", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      model: "mistral-medium-2604",
      choices: [{ message: { content: "{}" } }],
      usage: { prompt_tokens: 1_000_000, completion_tokens: 100_000 },
    }),
  );
  const mistral = openAICompatible({
    name: "smithable",
    baseUrl: "https://api.example/v1",
    model: "mistral-medium-latest",
    tier: "smithable",
    location: "eu",
  });
  const usage: Usage[] = [];
  await completeJson(mistral, { system: "s", user: "u", schema: {} }, usage);
  expect(usage[0]).toMatchObject({ cost: 1.5 + 0.75, currency: "USD" });
  expect(listPrice("a-model-nobody-knows")).toBeUndefined();
  expect(listPrice("claude-haiku-5-5")).toEqual({ input: 0.1, output: 0.5 });
});

test("a first draft goes to the drafting model, at its own price, and nothing else does (T7316)", async () => {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body)) as { model: string };
    asked.push(model);
    return Response.json({
      choices: [{ message: { content: "{}" } }],
      usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
    });
  });
  const options = {
    name: "smithable",
    baseUrl: "https://api.example/v1",
    model: "small",
    tier: "smithable",
    location: "eu",
    price: { input: 1, output: 1 },
  } as const;
  const kept = new Map<string, string>();
  const both = cached(
    openAICompatible({ ...options, drafting: { model: "large", price: { input: 3, output: 9 } } }),
    { get: async (key) => kept.get(key), set: async (key, value) => void kept.set(key, value) },
  );
  const usage: Usage[] = [];
  const request = { system: "s", user: "u", schema: {} };
  await completeJson(both, request, usage);
  // The same request: the small model's kept answer is not taken for the large one's.
  await completeJson(forDraft(both), request, usage);
  expect(asked).toEqual(["small", "large"]);
  expect(usage.map((u) => [u.model, u.cost])).toEqual([
    ["small", 1],
    ["large", 3],
  ]);
  expect(forDraft(both)).toMatchObject({ model: "large", location: "eu" });
  // A count kept inside the wrapper, as a build's limit does, uses the large model's price too.
  const costs: (number | undefined)[] = [];
  const counting = {
    ...openAICompatible({ ...options, drafting: { model: "large" } }),
  };
  await counted(counting, { ...request, draft: true }, (u) => costs.push(u.cost));
  // No price given for it: unknown, never the small model's.
  expect(costs).toEqual([undefined]);
  // None named: the provider as it is.
  const one = openAICompatible(options);
  expect(forDraft(one)).toBe(one);
});

test("a response cache answers a request it has seen, for nothing", async () => {
  let calls = 0;
  vi.stubGlobal("fetch", async () => {
    calls++;
    return Response.json({
      model: "m",
      choices: [{ message: { content: '{"n":1}' } }],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    });
  });
  const kept = new Map<string, string>();
  const store = {
    get: async (key: string) => kept.get(key),
    set: async (key: string, value: string) => void kept.set(key, value),
  };
  const provider = cached(
    openAICompatible({
      name: "x",
      baseUrl: "http://x/v1",
      model: "m",
      tier: "local",
      location: "local",
    }),
    store,
  );
  const usage: Usage[] = [];
  const ask = (user: string) => completeJson(provider, { system: "s", user, schema: {} }, usage);
  expect(await ask("one")).toEqual({ n: 1 });
  expect(await ask("one")).toEqual({ n: 1 });
  await ask("two");
  expect(calls).toBe(2);
  expect(usage.map((u) => [u.cached ?? false, u.inputTokens])).toEqual([
    [false, 10],
    [true, 0],
    [false, 10],
  ]);
});

test("a server that takes only its default temperature is asked again without one, and from then on", async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    bodies.push(body);
    if ("temperature" in body)
      return Response.json(
        {
          error: {
            message: "Unsupported value: 'temperature' does not support 0 with this model.",
          },
        },
        { status: 400 },
      );
    return Response.json({ model: "m", choices: [{ message: { content: "{}" } }], usage: {} });
  });
  const provider = openAICompatible({
    name: "x",
    baseUrl: "http://x/v1",
    model: "m",
    tier: "frontier",
    location: "elsewhere",
  });
  await completeJson(provider, { system: "s", user: "u", schema: {} }, []);
  await completeJson(provider, { system: "s", user: "v", schema: {} }, []);
  expect(bodies.map((b) => "temperature" in b)).toEqual([true, false, false]);
});

test("a prompt over 100k tokens is never sent: the model charges more above it", async () => {
  const complete = vi.fn();
  const provider = {
    name: "p",
    tier: "frontier",
    location: "eu",
    model: "m",
    price: { input: 0, output: 0 },
    complete,
  } as never;
  const usage: Usage[] = [];
  await expect(
    completeJson(provider, { system: "s", user: "x".repeat(300_001), schema: {} }, usage),
  ).rejects.toThrow(/too large/);
  expect(complete).not.toHaveBeenCalled();
  expect(usage).toEqual([]);
});

test("a repair, the second try after an answer that could not be applied, says so with a header", async () => {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({
      model: "m",
      choices: [{ message: { content: '{"kind":"none"}' } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const provider = openAICompatible({
    name: "hosted",
    baseUrl: "https://example.eu/v1",
    model: "m",
    apiKey: "key",
    tier: "smithable",
    location: "eu",
  });
  await provider.complete({ system: "s", user: "u", schema: {} });
  await provider.complete({ system: "s", user: "u again", schema: {}, repair: true });
  const headers = (i: number) =>
    (fetch.mock.calls[i]?.[1]?.headers ?? {}) as Record<string, string>;
  expect(headers(0)["X-Smithable-Repair"]).toBeUndefined();
  expect(headers(1)["X-Smithable-Repair"]).toBe("1");
});

test.each([
  ["temperature fallback", 400, "temperature is not supported"],
  ["schema fallback", 400, "schema is not supported"],
  ["rate-limit retry", 429, "slow down"],
])("a refused %s never dispatches a second request", async (_kind, status, message) => {
  const fetch = vi.fn(
    async () => new Response(message, { status, headers: { "retry-after": "0.001" } }),
  );
  vi.stubGlobal("fetch", fetch);
  const busy = new Error("No model calls remaining.");
  const beforeRetry = vi.fn(() => {
    throw busy;
  });
  const provider = openAICompatible({
    name: "fixture",
    baseUrl: "https://example.test/v1",
    model: "fixture",
    tier: "local",
    location: "local",
  });
  await expect(
    provider.complete({
      system: "s",
      user: "u",
      schema: { type: "object" },
      fallbackSchema: {},
      beforeRetry,
    }),
  ).rejects.toBe(busy);
  expect(beforeRetry).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
});

/** A server-sent events response, as Ollama streams a chat completion. */
const streamed = (chunks: object[]) =>
  new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });

test("a local model's answer is streamed, with progress, and read as one (T2453)", async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return streamed([
      { model: "qwen2.5:7b", choices: [{ delta: { content: '{"n":' } }] },
      { model: "qwen2.5:7b", choices: [{ delta: { content: "1}" }, finish_reason: "stop" }] },
      { model: "qwen2.5:7b", choices: [], usage: { prompt_tokens: 12, completion_tokens: 4 } },
    ]);
  });
  const progress: number[] = [];
  const answer = await openAICompatible({
    name: "local",
    baseUrl: "http://local.invalid/v1",
    model: "qwen2.5:7b",
    tier: "local",
    location: "local",
  }).complete({ system: "s", user: "u", schema: {}, onProgress: (n) => progress.push(n) });
  expect(bodies[0]).toMatchObject({ stream: true, stream_options: { include_usage: true } });
  expect(answer).toEqual({
    text: '{"n":1}',
    model: "qwen2.5:7b",
    inputTokens: 12,
    outputTokens: 4,
  });
  expect(progress).toEqual([5, 7]);
});

test("a hosted model is asked for its answer in one piece", async () => {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ model: "m", choices: [{ message: { content: "{}" } }], usage: {} });
  });
  await openAICompatible({
    name: "smithable",
    baseUrl: "https://example.eu/v1",
    model: "m",
    tier: "smithable",
    location: "eu",
  }).complete({ system: "s", user: "u", schema: {} });
  expect(bodies[0]).not.toHaveProperty("stream");
});

test("a streamed answer cut at the length limit is still a cut-off answer", async () => {
  vi.stubGlobal("fetch", async () =>
    streamed([{ choices: [{ delta: { content: "{" }, finish_reason: "length" }] }]),
  );
  await expect(
    openAICompatible({
      name: "local",
      baseUrl: "http://local.invalid/v1",
      model: "m",
      tier: "local",
      location: "local",
    }).complete({ system: "s", user: "u", schema: {} }),
  ).rejects.toBeInstanceOf(CutOffAnswerError);
});

test("a local model silent for five minutes is stopped with a timeout that says so (T2453)", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
    );
    const call = openAICompatible({
      name: "local",
      baseUrl: "http://local.invalid/v1",
      model: "qwen2.5:7b",
      tier: "local",
      location: "local",
    }).complete({ system: "s", user: "u", schema: {} });
    const failed = expect(call).rejects.toThrow(
      "The local model (qwen2.5:7b) sent nothing for 5 minutes and was stopped.",
    );
    await vi.advanceTimersByTimeAsync(300_000);
    await failed;
    await expect(call).rejects.toBeInstanceOf(ModelTimeoutError);
  } finally {
    vi.useRealTimers();
  }
});

test("Node's fetch giving up on a silent server is named a timeout, not 'fetch failed'", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("fetch failed", {
      cause: Object.assign(new Error("Headers Timeout Error"), { code: "UND_ERR_HEADERS_TIMEOUT" }),
    });
  });
  await expect(
    openAICompatible({
      name: "local",
      baseUrl: "http://local.invalid/v1",
      model: "qwen2.5:7b",
      tier: "local",
      location: "local",
    }).complete({ system: "s", user: "u", schema: {} }),
  ).rejects.toThrow("The local model (qwen2.5:7b) sent nothing for 5 minutes and was stopped.");
});

test("a hosted model past its three minutes is stopped with a timeout that says so", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal(
      "fetch",
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
    );
    const call = openAICompatible({
      name: "smithable",
      baseUrl: "https://example.eu/v1",
      model: "m",
      tier: "smithable",
      location: "eu",
    }).complete({ system: "s", user: "u", schema: {} });
    const failed = expect(call).rejects.toThrow(
      "The Smithable model (m) did not finish its answer within 3 minutes and was stopped.",
    );
    await vi.advanceTimersByTimeAsync(180_000);
    await failed;
  } finally {
    vi.useRealTimers();
  }
});

const localModel = () =>
  openAICompatible({
    name: "local",
    baseUrl: "http://local.invalid/v1",
    model: "m",
    tier: "local",
    location: "local",
  });

/** A stream of the given text pieces, left open after them unless `close`. */
const sse = (pieces: string[], close = true) =>
  new Response(
    new ReadableStream({
      start(controller) {
        for (const piece of pieces) controller.enqueue(new TextEncoder().encode(piece));
        if (close) controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );

test("a stream ends at [DONE], even when the server keeps it open", async () => {
  vi.stubGlobal("fetch", async () =>
    sse(
      [
        'data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ],
      false,
    ),
  );
  expect((await localModel().complete({ system: "s", user: "u", schema: {} })).text).toBe("{}");
});

test("an event's data may span lines, and pieces may split anywhere", async () => {
  vi.stubGlobal("fetch", async () =>
    sse([
      'data: {"choices":[{"delta":\r\ndata: {"content":"{\\"a\\"',
      ':1}"},"finish_reason":"stop"}]}\r\n\r\n',
    ]),
  );
  expect((await localModel().complete({ system: "s", user: "u", schema: {} })).text).toBe(
    '{"a":1}',
  );
});

test("an error event is an error, never a shorter answer", async () => {
  vi.stubGlobal("fetch", async () =>
    sse([
      'data: {"choices":[{"delta":{"content":"{\\"a\\""}}]}\n\n',
      'data: {"error":{"message":"model runner has unexpectedly stopped"}}\n\n',
    ]),
  );
  await expect(localModel().complete({ system: "s", user: "u", schema: {} })).rejects.toThrow(
    "local answered with an error: model runner has unexpectedly stopped",
  );
});

test("a stream that ends before its answer is finished is an error", async () => {
  vi.stubGlobal("fetch", async () => sse(['data: {"choices":[{"delta":{"content":"{"}}]}\n\n']));
  await expect(localModel().complete({ system: "s", user: "u", schema: {} })).rejects.toThrow(
    "local stopped sending before its answer was finished.",
  );
});

test("a local server that ignores stream answers in one body, heard as it comes", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              const body = JSON.stringify({ choices: [{ message: { content: "{}" } }] });
              // Bytes for six minutes, never five minutes apart: not silence.
              for (const piece of [body.slice(0, 10), body.slice(10, 20), body.slice(20)]) {
                controller.enqueue(new TextEncoder().encode(piece));
                await new Promise((r) => setTimeout(r, 180_000));
              }
              controller.close();
            },
          }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    const call = localModel().complete({ system: "s", user: "u", schema: {} });
    await vi.advanceTimersByTimeAsync(540_000);
    expect((await call).text).toBe("{}");
  } finally {
    vi.useRealTimers();
  }
});

test("an event named error is an error, even when [DONE] follows", async () => {
  vi.stubGlobal("fetch", async () =>
    sse([
      'data: {"choices":[{"delta":{"content":"{}"}}]}\n\n',
      'event: error\ndata: {"message":"failed"}\n\n',
      "data: [DONE]\n\n",
    ]),
  );
  await expect(localModel().complete({ system: "s", user: "u", schema: {} })).rejects.toThrow(
    'local answered with an error: {"message":"failed"}',
  );
});

test("a stream cut inside its last event, [DONE] unconfirmed, is unfinished", async () => {
  vi.stubGlobal("fetch", async () =>
    sse(['data: {"choices":[{"delta":{"content":"{"}}]}\n\n', "data: [DONE]"]),
  );
  await expect(localModel().complete({ system: "s", user: "u", schema: {} })).rejects.toThrow(
    "local stopped sending before its answer was finished.",
  );
});

test("a stream ending [DONE] with lone CRs is done, even when the server keeps it open", async () => {
  vi.stubGlobal("fetch", async () =>
    sse(
      [
        'data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\r\r',
        "data: [DONE]\r\r",
      ],
      false,
    ),
  );
  expect((await localModel().complete({ system: "s", user: "u", schema: {} })).text).toBe("{}");
});

test("lines may end in a lone CR, and a CRLF split between pieces is one line end", async () => {
  vi.stubGlobal("fetch", async () =>
    sse([
      'data: {"choices":[{"delta":\r',
      '\ndata: {"content":"{}"},"finish_reason":"stop"}]}\r\r',
      "data: [DONE]\r\r",
    ]),
  );
  expect((await localModel().complete({ system: "s", user: "u", schema: {} })).text).toBe("{}");
});

test("a CRLF split between pieces leaves a following blank line a blank line", async () => {
  vi.stubGlobal("fetch", async () =>
    sse(
      [
        'data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\r",
        "\n",
        "\n",
      ],
      false,
    ),
  );
  expect((await localModel().complete({ system: "s", user: "u", schema: {} })).text).toBe("{}");
});

test("an event the stream ends inside is unfinished, even after a finish reason", async () => {
  vi.stubGlobal("fetch", async () =>
    sse([
      'data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\n',
      "event: error\ndata: failed",
    ]),
  );
  await expect(localModel().complete({ system: "s", user: "u", schema: {} })).rejects.toThrow(
    "local stopped sending before its answer was finished.",
  );
});

test("silence counts from the headers: headers at four minutes, a first piece at six, is no timeout", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("fetch", async () => {
      await new Promise((r) => setTimeout(r, 240_000));
      return new Response(
        new ReadableStream({
          async start(controller) {
            await new Promise((r) => setTimeout(r, 120_000));
            controller.enqueue(
              new TextEncoder().encode(
                'data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
              ),
            );
            controller.close();
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    });
    const call = localModel().complete({ system: "s", user: "u", schema: {} });
    await vi.advanceTimersByTimeAsync(400_000);
    expect((await call).text).toBe("{}");
  } finally {
    vi.useRealTimers();
  }
});

test("a response given up for a retry is let go before the retry", async () => {
  const cancelled: string[] = [];
  const answers = [
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("slow down"));
        },
        cancel() {
          cancelled.push("429");
        },
      }),
      { status: 429, headers: { "retry-after": "0.001" } },
    ),
    new Response(
      'data: {"choices":[{"delta":{"content":"{}"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      { headers: { "content-type": "Text/Event-Stream; charset=utf-8" } },
    ),
  ];
  vi.stubGlobal("fetch", async () => answers.shift() as Response);
  expect((await localModel().complete({ system: "s", user: "u", schema: {} })).text).toBe("{}");
  expect(cancelled).toEqual(["429"]);
});

test("an empty piece between a CR and its LF keeps them one line end (T2921)", async () => {
  vi.stubGlobal("fetch", async () =>
    sse([
      'data: {"choices":[{"delta":\r',
      "",
      '\ndata: {"content":"{}"},"finish_reason":"stop"}]}\n\n',
      "data: [DONE]\n\n",
    ]),
  );
  expect((await localModel().complete({ system: "s", user: "u", schema: {} })).text).toBe("{}");
});

test("a 429 is let go before its backoff, not after it (T2921)", async () => {
  vi.useFakeTimers();
  try {
    const cancelled: number[] = [];
    const fetch = vi.fn(async () =>
      fetch.mock.calls.length === 1
        ? new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("slow down"));
              },
              cancel() {
                cancelled.push(Date.now());
              },
            }),
            { status: 429, headers: { "retry-after": "10" } },
          )
        : streamed([{ choices: [{ delta: { content: "{}" }, finish_reason: "stop" }] }]),
    );
    vi.stubGlobal("fetch", fetch);
    const started = Date.now();
    const call = localModel().complete({ system: "s", user: "u", schema: {} });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(cancelled).toEqual([started]);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await call).text).toBe("{}");
  } finally {
    vi.useRealTimers();
  }
});

test("a local server sending a long error is heard, and its error said (T2921)", async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response(
          new ReadableStream({
            async start(controller) {
              // Six minutes of an error body, never five minutes apart: not silence.
              for (const piece of ["model ", "runner ", "failed"]) {
                controller.enqueue(new TextEncoder().encode(piece));
                await new Promise((r) => setTimeout(r, 180_000));
              }
              controller.close();
            },
          }),
          { status: 500 },
        ),
    );
    const call = localModel().complete({ system: "s", user: "u", schema: {} });
    const failed = expect(call).rejects.toThrow("local answered 500: model runner failed");
    await vi.advanceTimersByTimeAsync(600_000);
    await failed;
  } finally {
    vi.useRealTimers();
  }
});

const hostedModel = () =>
  openAICompatible({
    name: "hosted",
    baseUrl: "https://example.eu/v1",
    model: "m",
    tier: "smithable",
    location: "eu",
    price: { input: 1, output: 1 },
  });

test.each([429, 529])(
  "a %i is tried again three times at most, each try counted",
  async (status) => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn(async () => new Response("overloaded", { status }));
      vi.stubGlobal("fetch", fetch);
      const beforeRetry = vi.fn();
      const call = hostedModel().complete({ system: "s", user: "u", schema: {}, beforeRetry });
      const failed = expect(call).rejects.toThrow(`hosted answered ${status}: overloaded`);
      await vi.advanceTimersByTimeAsync(6_999);
      expect(fetch).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1);
      await failed;
      expect(fetch).toHaveBeenCalledTimes(4);
      expect(beforeRetry).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  },
);

test("a server's own fault is not tried again here", async () => {
  const fetch = vi.fn(async () => new Response("broken", { status: 503 }));
  vi.stubGlobal("fetch", fetch);
  await expect(hostedModel().complete({ system: "s", user: "u", schema: {} })).rejects.toThrow(
    "hosted answered 503: broken",
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a wait of half a minute is waited for", async () => {
  vi.useFakeTimers();
  try {
    const answers = [
      new Response("busy", { status: 429, headers: { "retry-after": "30" } }),
      Response.json({ choices: [{ message: { content: "{}" } }] }),
    ];
    vi.stubGlobal("fetch", async () => answers.shift());
    const call = hostedModel().complete({ system: "s", user: "u", schema: {} });
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await call).text).toBe("{}");
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  ["seconds", "3600"],
  ["a date", "Fri, 25 Dec 2026 11:00:30 GMT"],
])("a longer wait, in %s, fails at once with the time it is busy until", async (_, retryAfter) => {
  vi.useFakeTimers({ now: Date.parse("2026-12-25T10:00:30Z") });
  try {
    const cancelled = vi.fn();
    const fetch = vi.fn(
      async () =>
        new Response(new ReadableStream({ cancel: cancelled }), {
          status: 429,
          headers: { "retry-after": retryAfter },
        }),
    );
    vi.stubGlobal("fetch", fetch);
    const beforeRetry = vi.fn();
    const error = await hostedModel()
      .complete({ system: "s", user: "u", schema: {}, beforeRetry })
      .catch((e) => e);
    expect(error).toBeInstanceOf(BusyError);
    expect(error.message).toBe("hosted answered 429: busy until 2026-12-25 11:01 UTC.");
    expect(error.until).toEqual(new Date("2026-12-25T11:00:30Z"));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(beforeRetry).not.toHaveBeenCalled();
    expect(cancelled).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

test.each([
  ["a content filter", { message: { content: "" }, finish_reason: "content_filter" }],
  ["a refusal", { message: { content: '{"a"' }, finish_reason: "refusal" }],
  ["a refusal's text", { message: { content: null, refusal: "No." }, finish_reason: "stop" }],
])("%s is said as a refusal, counted, and not asked again", async (_, choice) => {
  const fetch = vi.fn(async () =>
    Response.json({
      model: "m",
      choices: [choice],
      usage: { prompt_tokens: 10, completion_tokens: 2 },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  const usage: Usage[] = [];
  const call = completeJson(hostedModel(), { system: "s", user: "u", schema: {} }, usage);
  await expect(call).rejects.toBeInstanceOf(DeclinedAnswerError);
  await expect(call).rejects.toMatchObject({
    message: "The model declined the request.",
    completion: { text: "" },
  });
  expect(usage).toMatchObject([{ inputTokens: 10, outputTokens: 2, cost: 12 / 1e6 }]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a refusal in a stream is said as one", async () => {
  vi.stubGlobal("fetch", async () =>
    streamed([
      { choices: [{ delta: { refusal: "I can" } }] },
      { choices: [{ delta: { refusal: "not." }, finish_reason: "stop" }] },
    ]),
  );
  await expect(
    localModel().complete({ system: "s", user: "u", schema: {} }),
  ).rejects.toBeInstanceOf(DeclinedAnswerError);
});

const spent = { text: "{}", model: "m", inputTokens: 100, outputTokens: 20 };
test.each([
  ["an answer", undefined],
  ["a cut-off answer", new CutOffAnswerError(spent)],
  ["a failed run", new FailedAnswerError("It ended.", "error", spent)],
  ["a refusal", new DeclinedAnswerError(spent)],
])(
  "%s is counted, and without a known price its cost is unknown, not nothing",
  async (_, error) => {
    const ask = async (price?: Provider["price"]) => {
      const usage: Usage[] = [];
      const provider: Provider = {
        name: "custom",
        tier: "frontier",
        location: "elsewhere",
        ...(price ? { price } : {}),
        complete: async () => {
          if (error) throw error;
          return spent;
        },
      };
      const call = completeJson(provider, { system: "s", user: "u", schema: {} }, usage);
      if (error) await expect(call).rejects.toBe(error);
      else expect(await call).toEqual({});
      return usage;
    };
    const used = { provider: "custom", tier: "frontier", model: "m", currency: "EUR" };
    const priced = await ask({ input: 1, output: 5 });
    expect(priced).toEqual([{ ...used, inputTokens: 100, outputTokens: 20, cost: 0.0002 }]);
    const unknown = await ask();
    expect(unknown).toStrictEqual([{ ...used, inputTokens: 100, outputTokens: 20 }]);
    expect(costOf(priced)).toBe(0.0002);
    expect(costOf([...priced, ...unknown])).toBeUndefined();
  },
);

test("a hosted model without a known price has none; a local one and a kept answer cost nothing", async () => {
  const model = (tier: "local" | "smithable") =>
    openAICompatible({
      name: tier,
      baseUrl: "http://model",
      model: "some-model",
      tier,
      location: "local",
    });
  expect(model("smithable").price).toBeUndefined();
  expect(model("local").price).toEqual({ input: 0, output: 0 });
  const usage: Usage[] = [];
  const kept = cached(model("smithable"), {
    get: async () => JSON.stringify(spent),
    set: async () => {},
  });
  await completeJson(kept, { system: "s", user: "u", schema: {} }, usage);
  expect(usage).toMatchObject([{ cost: 0, cached: true }]);
});
