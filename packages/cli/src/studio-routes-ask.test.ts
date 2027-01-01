import { EventEmitter } from "node:events";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { Exchange, StudioContext } from "./studio-context.js";
import { askRoutes } from "./studio-routes-ask.js";
import { tempDir } from "./test-dir.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** The CRM with a stand-in model that keeps what it is asked, and a way to call a route. */
function studio(answers: object[], paused?: { reason: "shared"; until: string }) {
  const dir = tempDir("smithable-ask-routes-");
  for (const name of ["smithable.yml", "smithable.auth.yml", "smithable.ux.yml"])
    cpSync(new URL(`../../../examples/crm/${name}`, import.meta.url), join(dir, name));
  vi.stubEnv("SMITHABLE_AI_POLICY", "best-available");
  for (const name of ["LOCAL_MODEL", "FRONTIER", "MODEL_STRONGER", "LLM_CACHE"])
    vi.stubEnv(`SMITHABLE_${name}`, "");
  vi.stubEnv("SMITHABLE_MODEL", "stand-in");
  vi.stubEnv("SMITHABLE_MODEL_URL", "http://model.invalid/v1");
  vi.stubEnv("SMITHABLE_MODEL_KEY", "none");
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    asked.push(String(init.body));
    if (paused) return Response.json({ error: { type: "paused", ...paused } }, { status: 402 });
    return Response.json({
      choices: [{ message: { content: JSON.stringify(answers.shift()) } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    });
  });
  const ctx = { dir, log: () => {}, pending: {} } as unknown as StudioContext;
  const post = async (path: string, data: object, res = new EventEmitter()) => {
    let answer: unknown;
    const x = {
      req: { method: "POST" },
      res,
      url: new URL(`http://studio${path}`),
      json: (value: unknown) => {
        answer = value;
        return true;
      },
      body: async () => data,
    } as unknown as Exchange;
    expect(await askRoutes(ctx, x)).toBe(true);
    return answer as Record<string, unknown>;
  };
  return { ctx, post, asked };
}

test.each(["Who can delete customers?", "What is a customer?", "Is the customers page public?"])(
  "the rules alone answer %s, and no model is asked",
  async (request) => {
    const { post, asked } = studio([]);
    expect(await post("/api/ask", { request, rulesOnly: true })).toMatchObject({ kind: "answer" });
    expect(asked).toEqual([]);
  },
);

test("a question the rules leave asks no model until it is asked again, with the docs' parts", async () => {
  const { ctx, post, asked } = studio([
    { phrases: ["back up the database"] },
    { kind: "answer", text: "Every night, to a bucket." },
  ]);
  const waiting = { id: "waiting", request: "Before", proposal: { kind: "none", reason: "" } };
  ctx.pending.standard = waiting as unknown as NonNullable<typeof ctx.pending.standard>;
  const request = "How do I make backups?";
  expect(await post("/api/ask", { request, rulesOnly: true })).toEqual({ kind: "unsettled" });
  expect(asked).toEqual([]);
  // What waited is as it was: the request is not taken yet.
  expect(ctx.pending.standard).toBe(waiting);

  expect(await post("/api/docs-phrases", { text: request })).toEqual({
    phrases: ["back up the database"],
  });
  const docs = [{ title: "Backups", url: "https://docs.test/b", text: "To a bucket.", score: 20 }];
  expect(await post("/api/ask", { request, docs })).toMatchObject({
    kind: "answer",
    text: "Every night, to a bucket.",
  });
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain("To a bucket.");
});

test("the search phrase model can report a building pause in one call", async () => {
  const paused = { reason: "shared", until: "2027-01-01T00:00:00Z" } as const;
  const { post, asked } = studio([], paused);
  const request = "How do I make backups?";
  expect(await post("/api/ask", { request, rulesOnly: true })).toEqual({ kind: "unsettled" });
  expect(await post("/api/docs-phrases", { text: request })).toMatchObject({
    kind: "paused",
    paused,
  });
  expect(asked).toHaveLength(1);
});

test("taking a stale plan's part returns a plain explanation without asking the model", async () => {
  const { post, asked } = studio([]);
  expect(await post("/api/ask/part", { id: "stale" })).toMatchObject({
    kind: "failed",
    reason: "not-applied",
    plain: "That plan is no longer the latest one. Ask again for the change.",
  });
  expect(asked).toEqual([]);
});

test.each(["standard", "referenceHelp"] as const)(
  "a failed ask keeps the diagnostic on the server for %s",
  async (slot) => {
    const { ctx, post } = studio([]);
    vi.stubEnv("XDG_CONFIG_HOME", ctx.dir);
    vi.stubEnv("SMITHABLE_REPORT_URL", "http://reports.invalid");
    vi.stubGlobal("fetch", async () =>
      Response.json({ error: { message: "Synthetic provider diagnostic" } }, { status: 503 }),
    );
    const response = await post("/api/ask", {
      request: "Make the customers page friendlier somehow",
      ...(slot === "referenceHelp" ? { scope: "reference-help" } : {}),
    });
    expect(response).toMatchObject({
      kind: "failed",
      reason: "no-answer",
      message: "",
      report: "offer",
    });
    expect(JSON.stringify(response)).not.toContain("Synthetic provider diagnostic");
    expect(ctx.pending[slot]?.proposal).toMatchObject({
      kind: "failed",
      message: expect.stringContaining("Synthetic provider diagnostic"),
    });
  },
);

test("a page closed while its change waits for another's turn asks no model (hosted service)", async () => {
  const { post } = studio([]);
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  const page = new EventEmitter();
  const urls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    urls.push(String(url));
    // The page goes while the service says that another change is under way.
    page.emit("close");
    return Response.json(
      { error: { type: "waiting" } },
      { status: 409, headers: { "retry-after": "1" } },
    );
  });
  const request = "Make the customers page friendlier somehow";
  expect(await post("/api/ask", { request }, page)).toMatchObject({ kind: "failed" });
  expect(urls).toEqual(["http://model.invalid/v1/changes"]);
});
