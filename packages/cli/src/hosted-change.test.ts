// One change's model calls under one id on the hosted service: opened by the first call only, waited
// for, refused in words, ended however the work ends, and nothing at all anywhere else.
import { openAICompatible, PausedError, type Provider } from "@smithable/ai";
import { afterEach, describe, expect, test, vi } from "vitest";
import { oneChange } from "./hosted-change.js";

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
  const sleep = vi.fn(async () => {});
  const complete = vi.fn(async () => ({ text: "{}", model: "m", inputTokens: 1, outputTokens: 1 }));
  const provider = { name: "smithable", tier: "smithable", location: "eu", complete };
  const one = oneChange("change", { env: given, request: request as typeof fetch, sleep });
  const [hosted] = one.providers([provider as unknown as Provider]) as [Provider];
  const urls = () => request.mock.calls.map(([url]) => String(url));
  return { one, hosted, provider, request, sleep, complete, urls };
};

afterEach(() => vi.unstubAllGlobals());

describe("one change on the hosted service", () => {
  test("is opened once by its first call, given to every call, and ended", async () => {
    const f = made([answer(200, { id: "abc" }), answer(200, {})]);
    expect(f.urls()).toEqual([]);
    await Promise.all([f.hosted.complete(asked), f.hosted.complete({ ...asked, repair: true })]);
    expect(f.complete.mock.calls).toEqual([
      [{ ...asked, change: "abc" }],
      [{ ...asked, repair: true, change: "abc" }],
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

  test.each([
    ["a service without changes", [answer(404, {})]],
    ["a service that fails", [answer(503, {})]],
    ["one that cannot be reached", []],
  ])("%s: the calls go as before", async (_what, answers) => {
    const f = made(answers);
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
    await provider.complete({ ...asked, change: "abc" });
    await provider.complete(asked);
    const sent = fetched.mock.calls.map(([, init]) => new Headers(init.headers));
    expect(sent.map((h) => h.get("x-smithable-change"))).toEqual(["abc", null]);
  });
});
