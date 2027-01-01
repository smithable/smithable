// One change's model calls under one id on the hosted service: opened by the first call only, waited
// for, refused in words, ended however the work ends, and nothing at all anywhere else.
import { openAICompatible, PausedError, type Provider } from "@smithable/ai";
import { afterEach, describe, expect, test, vi } from "vitest";
import { answered, oneChange } from "./hosted-change.js";

const env = {
  SMITHABLE_HOSTED_LEVEL: "normal",
  SMITHABLE_MODEL_URL: "http://gateway.test/v1",
  SMITHABLE_MODEL_KEY: "key",
};
const asked = { system: "s", user: "u", schema: {} };
const answer = (status: number, body: object, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });

const made = (answers: Response[], given: NodeJS.ProcessEnv = env) => {
  const request = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => {
    const next = answers.shift();
    if (!next) throw new Error("unreachable");
    return next;
  });
  let time = 0;
  const sleep = vi.fn(async (ms: number) => {
    time += ms;
  });
  const gone = new AbortController();
  const complete = vi.fn(async () => ({ text: "{}", model: "m", inputTokens: 1, outputTokens: 1 }));
  const provider = { name: "smithable", tier: "smithable", location: "eu", complete };
  const one = oneChange("change", {
    env: given,
    request: request as typeof fetch,
    sleep,
    now: () => time,
    gone: gone.signal,
  });
  const [hosted] = one.providers([provider as unknown as Provider]) as [Provider];
  const urls = () => request.mock.calls.map(([url]) => String(url));
  const late = (ms: number) => {
    time += ms;
  };
  return { one, hosted, gone, late, provider, request, sleep, complete, urls };
};

afterEach(() => vi.unstubAllGlobals());

describe("one change on the hosted service", () => {
  test("is opened once by its first call, given to every call, and ended", async () => {
    const f = made([answer(200, { id: "abc" }), answer(200, {})]);
    expect(f.urls()).toEqual([]);
    await Promise.all([f.hosted.complete(asked), f.hosted.complete({ ...asked, repair: true })]);
    expect(f.complete.mock.calls).toEqual([
      [{ ...asked, change: "abc", attempt: 1 }],
      [{ ...asked, repair: true, change: "abc", attempt: 2 }],
    ]);
    await f.one.end();
    expect(f.urls()).toEqual([
      "http://gateway.test/v1/changes",
      "http://gateway.test/v1/changes/abc/end",
    ]);
    expect(f.request.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ kind: "change" }),
      headers: { authorization: "Bearer key" },
    });
  });

  test("a repair names only the rejected call, even when its answer is checked last", async () => {
    const f = made([answer(200, { id: "abc" }), answer(200, {})]);
    const [first] = await Promise.all([f.hosted.complete(asked), f.hosted.complete(asked)]);
    first.unusable?.();
    first.unusable?.();
    await answered(f.one, Promise.resolve("refusal with a reason"), Boolean);
    expect(f.request.mock.calls.at(-1)?.[1]?.body).toBe(
      JSON.stringify({ outcome: "given", unusable: [1] }),
    );
    expect(f.one.refunded).toBe(false);
  });

  test("failure is reported even on a throw, and a lost end is retried identically", async () => {
    const f = made([answer(200, { id: "abc" }), answer(503, {}), answer(200, { fault: true })]);
    f.complete.mockRejectedValueOnce(new Error("provider failed"));
    await expect(answered(f.one, f.hosted.complete(asked), Boolean)).rejects.toThrow(
      "provider failed",
    );
    expect(f.request.mock.calls.slice(1).map(([, init]) => init?.body)).toEqual(
      Array(2).fill(JSON.stringify({ outcome: "failed", unusable: [1] })),
    );
    expect(f.one.refunded).toBe(true);
  });

  test("losing the page counts as cancelled unless the change itself failed", async () => {
    for (const usable of [true, false]) {
      const f = made([answer(200, { id: "abc" }), answer(200, { fault: "yes" })]);
      await f.hosted.complete(asked);
      f.gone.abort();
      await answered(f.one, Promise.resolve(usable), Boolean);
      expect(f.request.mock.calls.at(-1)?.[1]?.body).toBe(
        JSON.stringify({ outcome: usable ? "cancelled" : "failed" }),
      );
      expect(f.one.refunded).toBe(false);
    }
  });

  test("asks nothing when no model was needed", async () => {
    const f = made([]);
    await f.one.end();
    expect(f.urls()).toEqual([]);
  });

  test("waits for the account's other change, and gives up after ten minutes", async () => {
    const busy = () =>
      answer(409, { error: { type: "waiting", message: "wait" } }, { "retry-after": "2" });
    const f = made([busy(), busy(), answer(200, { id: "abc" })]);
    await f.hosted.complete(asked);
    expect(f.sleep.mock.calls).toEqual([[2000], [2000]]);
    const long = made(Array.from({ length: 400 }, busy));
    await expect(long.hosted.complete(asked)).rejects.toThrow(/Another change of yours/);
    expect(long.sleep).toHaveBeenCalledTimes(300);
    expect(long.complete).not.toHaveBeenCalled();
  });

  test("a page closed while its change waits starts nothing", async () => {
    const f = made([answer(409, {}), answer(200, { id: "abc" })]);
    f.sleep.mockImplementationOnce(async () => f.gone.abort());
    await expect(f.hosted.complete(asked)).rejects.toThrow(/closed/);
    expect(f.urls()).toHaveLength(1);
    expect(f.complete).not.toHaveBeenCalled();
  });

  test("a page closed while the change is being opened starts nothing, and the change is ended", async () => {
    const f = made([]);
    f.request.mockImplementationOnce(async () => {
      f.gone.abort();
      return answer(200, { id: "abc" });
    });
    await expect(f.hosted.complete(asked)).rejects.toThrow(/closed/);
    expect(f.complete).not.toHaveBeenCalled();
    await f.one.end();
    expect(f.urls().at(-1)).toBe("http://gateway.test/v1/changes/abc/end");
    // One under way is not cut.
    const under = made([answer(200, { id: "abc" })]);
    await under.hosted.complete(asked);
    under.gone.abort();
    await under.hosted.complete(asked);
    expect(under.complete).toHaveBeenCalledTimes(2);
  });

  test("a pause that ends after the ten minutes does not ask again", async () => {
    const f = made([answer(409, {}), answer(200, { id: "abc" })]);
    f.sleep.mockImplementationOnce(async () => f.late(11 * 60_000));
    await expect(f.hosted.complete(asked)).rejects.toThrow(/Another change of yours/);
    expect(f.urls()).toHaveLength(1);
  });

  test("a service that fails is asked three times, and then no model is asked", async () => {
    const f = made([answer(503, {}), answer(200, {}), answer(402, { error: { type: "limit" } })]);
    await expect(f.hosted.complete(asked)).rejects.toThrow(/did not answer/);
    expect(f.urls()).toHaveLength(3);
    // Not reached once: the second try opens it.
    const again = made([answer(503, {}), answer(200, { id: "abc" })]);
    await again.hosted.complete(asked);
    expect(again.complete.mock.calls).toEqual([[{ ...asked, change: "abc", attempt: 1 }]]);
    const none = made([]);
    await expect(none.hosted.complete(asked)).rejects.toThrow(/did not answer/);
    expect(none.complete).not.toHaveBeenCalled();
  });

  test("a refusal is every call's answer, with the two amounts, and no model is asked", async () => {
    const paused = { reason: "day", until: "2027-01-02T00:00:00.000Z", expected: 0.04, left: 0.01 };
    const f = made([answer(402, { error: { type: "paused", ...paused } })]);
    for (let i = 0; i < 2; i++) {
      const error = await f.hosted.complete(asked).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(PausedError);
      expect((error as PausedError).paused).toEqual(paused);
    }
    await f.one.end();
    expect(f.urls()).toHaveLength(1);
    expect(f.complete).not.toHaveBeenCalled();
  });

  test("a service or an account without changes: the calls go as before", async () => {
    const f = made([answer(404, {})]);
    await f.hosted.complete(asked);
    expect(f.complete.mock.calls).toEqual([[asked]]);
    await f.one.end();
    expect(f.urls()).toHaveLength(1);
  });

  test("outside the hosted service, and for another provider, nothing is wrapped", () => {
    const { SMITHABLE_HOSTED_LEVEL: _, ...local } = env;
    const f = made([], local);
    expect(f.hosted).toBe(f.provider);
    const own = { ...f.provider, name: "anthropic" } as unknown as Provider;
    expect(oneChange("change", { env }).providers([own])[0]).toBe(own);
  });

  test("the id goes with the call as a header, and only then", async () => {
    const fetched = vi.fn(async (_url: string, _init: RequestInit) =>
      answer(200, { choices: [{ message: { content: "{}" } }] }),
    );
    vi.stubGlobal("fetch", fetched);
    const provider = openAICompatible({
      name: "smithable",
      baseUrl: "http://gateway.test/v1",
      model: "m",
      tier: "smithable",
      location: "eu",
    });
    await provider.complete({ ...asked, change: "abc", attempt: 1 });
    await provider.complete({ ...asked, attempt: 2 });
    const sent = fetched.mock.calls.map(([, init]) => new Headers(init.headers));
    expect(sent.map((h) => h.get("x-smithable-attempt"))).toEqual(["1", null]);
    expect(sent.map((h) => h.get("x-smithable-change"))).toEqual(["abc", null]);
  });
});
