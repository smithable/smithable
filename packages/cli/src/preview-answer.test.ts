import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, vi } from "vitest";
import { ASKING, ASKING_PAGE, rawErrorsAsPage } from "./preview-answer.js";
import type { Middleware } from "./preview-guard.js";

const RAW = '{"status":500,"statusText":"","unhandled":true,"message":"HTTPError"}';
const PAGE = { "sec-fetch-dest": "iframe" };

/** What a browser gets for an app's answer, written as the app's server writes it. */
async function answered(
  app: {
    status: number;
    type: string;
    body: string;
    streamed?: boolean;
    coded?: string;
    cut?: number;
  },
  headers: Record<string, string>,
  method = "GET",
) {
  const server = createServer((req, res) => {
    res.setHeader("x-set-before", "kept");
    if (app.coded) res.setHeader("content-encoding", app.coded);
    rawErrorsAsPage(req, res as unknown as Parameters<Middleware>[1], () => {
      const length = String(Buffer.byteLength(app.body));
      res.writeHead(app.status, "", ["content-type", app.type, "content-length", length]);
      if (!app.streamed) return res.end(app.body);
      // Each part waits until the one before it is taken, as a stream's writer does.
      const at = app.cut ?? app.body.length;
      res.write(app.body.slice(0, at), () => res.write(app.body.slice(at), () => res.end()));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  const got = await fetch(`http://127.0.0.1:${port}/auth`, { method, headers });
  const body = await got.text();
  await new Promise((r) => server.close(r));
  return {
    status: got.status,
    type: got.headers.get("content-type"),
    kept: got.headers.get("x-set-before"),
    body,
  };
}

test.each([false, true])(
  "a page asked for never shows the server's raw error (T7326), streamed %s",
  async (streamed) => {
    const raw = { status: 500, type: "application/json; charset=utf-8", body: RAW, streamed };
    const page = {
      status: 500,
      type: "text/html; charset=utf-8",
      kept: "kept",
      body: ASKING_PAGE,
    };
    expect(await answered(raw, PAGE)).toEqual(page);
    expect(await answered(raw, { accept: "text/html,*/*" })).toEqual(page);
    // A coding set before belongs to the body that is gone.
    expect(await answered({ ...raw, coded: "gzip" }, PAGE)).toEqual(page);
  },
);

test("what a page fetches, and the app's own answers, pass as they came", async () => {
  const raw = { status: 500, type: "application/json", body: RAW };
  expect((await answered(raw, { "sec-fetch-dest": "empty", accept: "text/html" })).body).toBe(RAW);
  expect((await answered(raw, PAGE, "POST")).body).toBe(RAW);
  for (const streamed of [false, true])
    for (const own of [
      { status: 500, type: "application/json", body: '{"error":"the app’s own"}', streamed },
      { status: 500, type: "application/json", body: '{"error":{"unhandled":true}}', streamed },
      { status: 500, type: "application/json", body: "", streamed },
      { status: 500, type: "text/html", body: "<p>the app's error page</p>", streamed },
      { status: 200, type: "application/json", body: RAW, streamed },
      // The server writes its error in one piece; one in two is not waited for, and passes whole.
      { status: 500, type: "application/json", body: RAW, streamed: true, cut: 9 },
    ])
      expect(await answered(own, PAGE)).toMatchObject({
        status: own.status,
        type: own.type,
        body: own.body,
      });
});

/** The page's own script with a clock run by hand; `answers` are the statuses it meets in turn, 0 for none ever. */
async function asks(answers: number[], browser = 200, stores = true) {
  vi.useFakeTimers();
  try {
    const words = { textContent: "" };
    const button = { hidden: true, onclick: () => {} };
    // The browser's own load of the page: the app, or this page again, a moment later.
    const reload = vi.fn(() => {
      if (browser >= 500) setTimeout(open, 100);
    });
    const kept = new Map<string, string>();
    const sessionStorage = {
      getItem: (key: string) => {
        if (!stores) throw new Error("refused");
        return kept.get(key) ?? null;
      },
      setItem: (key: string, value: unknown) => kept.set(key, String(value)),
      removeItem: (key: string) => kept.delete(key),
    };
    const ask = vi.fn(async () => {
      const status = answers.length > 1 ? answers.shift() : answers[0];
      return status ? { status } : new Promise(() => {});
    });
    const script = ASKING_PAGE.split("<script>")[1]?.split("</script>")[0] ?? "";
    const open = () => {
      button.hidden = true;
      new Function("document", "location", "fetch", "sessionStorage", script)(
        { querySelector: (what: string) => (what === "p" ? words : button) },
        { href: "http://localhost/auth", pathname: "/auth", reload },
        ask,
        sessionStorage,
      );
    };
    open();
    await vi.advanceTimersByTimeAsync(ASKING.for * 3);
    return {
      asked: ask.mock.calls.length,
      loaded: reload.mock.calls.length,
      words,
      button,
      reload,
    };
  } finally {
    vi.useRealTimers();
  }
}

test("the page loads the app once it answers, and after a few seconds says so, with a button", async () => {
  expect(await asks([500, 500, 200])).toMatchObject({
    asked: 3,
    loaded: 1,
    button: { hidden: true },
  });
  const gone = await asks([500]);
  expect(gone).toMatchObject({ loaded: 0, button: { hidden: false } });
  expect(gone.asked).toBeLessThanOrEqual(ASKING.for / ASKING.every + 1);
  expect(gone.words.textContent).toMatch(/could not show this page/);
  gone.button.onclick();
  expect(gone.reload).toHaveBeenCalledOnce();
  // A request that is never answered does not keep the button away.
  expect(await asks([0])).toMatchObject({ asked: 1, loaded: 0, button: { hidden: false } });
});

test("an app that answers the page and never the browser is not loaded again for ever", async () => {
  const looping = await asks([200], 500);
  expect(looping.button.hidden).toBe(false);
  expect(looping.loaded).toBeGreaterThan(1);
  expect(looping.loaded).toBeLessThanOrEqual(ASKING.for / ASKING.every);
  // Where nothing can be kept, the person loads it.
  expect(await asks([200], 500, false)).toMatchObject({ loaded: 0, button: { hidden: false } });
});
