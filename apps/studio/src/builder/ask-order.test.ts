import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, LOST } from "../api";
import { isUnanswered, plainAskFailure } from "../refusal";
import { askInOrder, clearsAskDraft, receiveAsk } from "./ask-order";
import type { DocsIndex } from "./docs-search";

const index: DocsIndex = {
  pages: [["self-host.html", "Self-hosting"]],
  parts: [
    [0, "Backups", "backups", "Back the database up to an S3 bucket every night."],
    [0, "Customers", "customers", "Who can delete customers is said in the access rules."],
  ],
};

/** What was asked of Studio's server, in order; the rules settle only what is in `ruled`. */
let sent: { path: string; body: Record<string, unknown> }[];
let phrases: object | Promise<object>;
const ruled = "Who can delete customers?";

test("model failures and transport failures leave the submitted or newly typed draft alone", async () => {
  const provider = await receiveAsk(async () => ({
    kind: "failed" as const,
    message: 'local answered 503: {"error":"Unavailable"}',
    id: "proposal",
    usage: "",
  }));
  const thrown = await Promise.all(
    ["Failed to fetch", "Request timed out", "The response could not be read"].map((error) =>
      receiveAsk(() => Promise.reject(new Error(error))),
    ),
  );
  for (const result of [provider, ...thrown]) {
    expect(result.kind).toBe("failed");
    expect(clearsAskDraft(result.kind, 1, 1, true)).toBe(false);
    expect(clearsAskDraft(result.kind, 1, 2, true)).toBe(false);
  }
  for (const result of thrown) expect(result).toHaveProperty("message", "");
});

test("a real reply clears the sent draft and leaves words typed while it was pending", () => {
  for (const kind of ["answer", "question", "none"] as const) {
    expect(clearsAskDraft(kind, 1, 1, true)).toBe(true);
    expect(clearsAskDraft(kind, 1, 2, true)).toBe(false);
  }
  expect(clearsAskDraft("change", 1, 1, true)).toBe(false);
  expect(clearsAskDraft("plan", 1, 1, true)).toBe(false);
  expect(clearsAskDraft("paused", 1, 1, true)).toBe(true);
  expect(clearsAskDraft("paused", 1, 1, false)).toBe(false);
});

test.each([
  {
    send: () => Promise.reject(new TypeError("Raw socket error")),
    message: LOST,
  },
  {
    send: () =>
      Promise.resolve(
        new Response("This request is too large.", {
          status: 413,
          headers: { "content-type": "text/plain" },
        }),
      ),
    message: "This request is too large.",
  },
  {
    send: () => Promise.resolve(Response.json({ output: "Studio is busy." }, { status: 409 })),
    message: "Studio is busy.",
  },
])("the request keeps the API client's readable refusal: $message", async ({ send, message }) => {
  vi.stubGlobal("fetch", send);
  const result = await receiveAsk(() => api.ask("Add opening hours"));
  expect(result).toMatchObject({ kind: "failed", reason: "not-sent", message });
  if (result.kind !== "failed") throw new Error("Expected Studio to refuse the request");
  const reply = plainAskFailure(result, true);
  expect(reply).toBe(`${message} Nothing changed. Your words are still in the box.`);
  expect(isUnanswered(reply)).toBe(true);
});

beforeEach(() => {
  sent = [];
  phrases = { phrases: ["database bucket"] };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/search.json")) return Response.json(index);
    const body = JSON.parse(String(init?.body));
    sent.push({ path: url, body });
    if (url === "/api/docs-phrases") return Response.json(await phrases);
    if (body.rulesOnly && body.request !== ruled) return Response.json({ kind: "unsettled" });
    return Response.json({ kind: "answer", text: "So.", concepts: [], usage: "", id: "1" });
  });
});
afterEach(() => vi.unstubAllGlobals());

test("a question a rule answers asks for no search phrases, and the docs still show beside it", async () => {
  const onDocs = vi.fn();
  expect(await askInOrder(ruled, { turn: "t" }, onDocs)).toMatchObject({ kind: "answer" });
  expect(sent).toEqual([
    { path: "/api/ask", body: { request: ruled, turn: "t", rulesOnly: true } },
  ]);
  await vi.waitFor(() =>
    expect(onDocs).toHaveBeenCalledWith([
      expect.objectContaining({ title: "Self-hosting › Customers" }),
    ]),
  );
});

test("a question for a model goes with the docs' parts its search phrases found", async () => {
  const onDocs = vi.fn();
  // Its own words match nothing in the docs: only the phrases find the part.
  await askInOrder("Hur sparar jag en kopia?", {}, onDocs);
  expect(sent.map(({ path, body }) => [path, body.rulesOnly])).toEqual([
    ["/api/ask", true],
    ["/api/docs-phrases", undefined],
    ["/api/ask", undefined],
  ]);
  expect(sent[2]?.body.docs).toEqual([
    expect.objectContaining({ title: "Self-hosting › Backups", text: index.parts[0]?.[3] }),
  ]);
  expect(onDocs).toHaveBeenCalledOnce();
});

test("a change is asked once, with the docs' parts and no search phrases", async () => {
  const onDocs = vi.fn();
  await askInOrder("Add a database field", {}, onDocs);
  expect(sent.map(({ path }) => path)).toEqual(["/api/ask"]);
  expect(sent[0]?.body.docs).toHaveLength(1);
  expect(onDocs).not.toHaveBeenCalled();
});

test("a building pause from the phrase model within the deadline ends the request", async () => {
  vi.useFakeTimers();
  try {
    let resolvePhrases: (value: object) => void = () => {};
    phrases = new Promise((resolve) => {
      resolvePhrases = resolve;
    });
    const onDocs = vi.fn();
    const result = askInOrder("How do I make backups?", {}, onDocs);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent.map(({ path }) => path)).toEqual(["/api/ask", "/api/docs-phrases"]);
    const refusal = {
      kind: "paused",
      id: "paused",
      usage: "",
      paused: { reason: "shared", until: "2027-01-01T00:00:00Z" },
    };
    resolvePhrases(refusal);
    expect(await result).toEqual(refusal);
    expect(sent).toHaveLength(2);
    expect(onDocs).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("a slow phrase model does not hold the answer past the docs deadline", async () => {
  vi.useFakeTimers();
  try {
    phrases = new Promise(() => {});
    const result = askInOrder("How do I make backups?", {}, vi.fn());
    await vi.advanceTimersByTimeAsync(2499);
    expect(sent.map(({ path }) => path)).toEqual(["/api/ask", "/api/docs-phrases"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ kind: "answer" });
    expect(sent.map(({ path }) => path)).toEqual(["/api/ask", "/api/docs-phrases", "/api/ask"]);
    expect(sent[2]?.body.docs).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});
