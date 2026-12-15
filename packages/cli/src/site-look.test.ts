import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { expect, test, vi } from "vitest";
import { guardOrigin, guardVisitor, type LookContext, type LookRoute } from "./site-look.js";

/** Every address the guarded fetch was asked for; the fetch is the real one but for `canned`. */
const asked: string[] = [];
const canned = new Map<
  string,
  { status: number; location?: string; body?: string; css?: boolean }
>();
vi.mock("./from-page.js", async (original) => {
  const real = await original<typeof import("./from-page.js")>();
  const get: typeof real.get = (url, ...rest) => {
    asked.push(url.href);
    const answer = canned.get(url.href);
    if (answer) {
      const headers = {
        ...(answer.location ? { location: answer.location } : {}),
        ...(answer.css ? { "content-type": "text/css" } : {}),
      };
      const stream = Object.assign(Readable.from([Buffer.from(answer.body ?? "")]), { headers });
      const response = {
        status: answer.status,
        ok: answer.status < 300,
        headers: { get: (name: string) => (headers as Record<string, string>)[name] ?? null },
        stream: stream as unknown as IncomingMessage,
      };
      return Promise.resolve({ response, url });
    }
    return real.get(url, ...rest);
  };
  return { ...real, get };
});

/** A context whose route handler is kept, and a route that records what it was answered with. */
function fake() {
  let handler: ((route: LookRoute) => void) | undefined;
  const sockets: RegExp[] = [];
  const context = {
    async route(_url: string, h: (route: LookRoute) => void) {
      handler = h;
    },
    async routeWebSocket(url: RegExp) {
      sockets.push(url);
    },
    async newPage() {
      throw new Error("not used");
    },
  } as unknown as LookContext;
  const send = (url: string, method = "GET", navigation = false) =>
    new Promise<string>((done) => {
      handler?.({
        request: () => ({
          url: () => url,
          method: () => method,
          isNavigationRequest: () => navigation,
          allHeaders: async (): Promise<Record<string, string>> =>
            url.endsWith("/echo") ? { cookie: "a=1; b=2" } : {},
          postDataBuffer: () => null,
        }),
        abort: async () => done("abort"),
        continue: async () => done("continue"),
        fulfill: async (response) =>
          done(
            url.endsWith("/font.woff2")
              ? `origins ${response.headers["access-control-allow-origin"]}`
              : url.endsWith("/moved.css")
                ? response.body.toString()
                : response.headers["set-cookie"]
                  ? `fulfill ${response.status} ${response.headers["set-cookie"]}`
                  : url.endsWith("/echo")
                    ? `fulfill ${response.status} ${response.body.toString()}`
                    : `fulfill ${response.status} ${response.body.length}`,
          ),
      });
    });
  return { context, send, sockets };
}

test("the made app's page reaches its own server only: no redirect, nothing over the cap, no WebSocket", async () => {
  const server = createServer((request, response) => {
    if (request.url === "/cookies") {
      response.setHeader("set-cookie", ["a=1; Path=/", "b=2; Path=/"]);
      response.end("ok");
    } else if (request.url === "/echo") {
      response.end(request.headers.cookie ?? "");
    } else if (request.url === "/moved") {
      response.writeHead(302, { location: "https://elsewhere.example.test/" });
      response.end();
    } else if (request.url === "/big") {
      response.writeHead(200);
      const chunk = Buffer.alloc(1024 * 1024);
      for (let i = 0; i < 9; i++) response.write(chunk);
      response.end();
    } else {
      response.writeHead(200, { "content-type": "text/css" });
      response.end("body{}");
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const { context, send, sockets } = fake();
    await guardOrigin(context, origin);
    expect(sockets).toHaveLength(1);
    expect(await send(`${origin}/assets/app.css`)).toBe("fulfill 200 6");
    expect(await send(`${origin}/moved`)).toBe("abort");
    // Both cookies reach the browser, and the browser's cookies reach the app.
    expect(await send(`${origin}/cookies`)).toBe("fulfill 200 a=1; Path=/\nb=2; Path=/");
    expect(await send(`${origin}/echo`)).toBe("fulfill 200 a=1; b=2");
    expect(await send(`${origin}/big`)).toBe("abort");
    expect(await send("data:image/png;base64,AA==")).toBe("continue");
    expect(await send("http://127.0.0.1:1/")).toBe("abort");
    expect(await send("https://cdn.example.test/font.woff2")).toBe("abort");
  } finally {
    server.close();
  }
});

test("a site's page: only GET, never another scheme, never a private or local address", async () => {
  const { context, send, sockets } = fake();
  await guardVisitor(context, "https://site.example.test/");
  expect(sockets).toHaveLength(1);
  expect(await send("data:image/png;base64,AA==")).toBe("continue");
  expect(await send("https://site.example.test/form", "POST")).toBe("abort");
  expect(await send("file:///etc/hostname")).toBe("abort");
  expect(await send("http://127.0.0.1/admin")).toBe("abort");
  expect(await send("http://[::1]/")).toBe("abort");
  expect(await send("http://192.168.1.1/")).toBe("abort");
});

test("a page that moves itself to another site is stopped before anything is asked of it", async () => {
  const { context, send } = fake();
  await guardVisitor(context, "http://127.0.0.1/");
  asked.length = 0;
  expect(await send("https://elsewhere.example.test/", "GET", true)).toBe("abort");
  expect(asked).toEqual([]);
  // Its own site's pages go on to the guarded fetch (which refuses this private address).
  expect(await send("http://127.0.0.1/next", "GET", true)).toBe("abort");
  expect(asked.length).toBeGreaterThan(0);
});

test("without a way to close WebSockets nothing is read", async () => {
  const { context } = fake();
  const old = { ...context, routeWebSocket: undefined } as LookContext;
  await expect(guardVisitor(old, "https://site.example.test/")).rejects.toThrow(/Playwright 1.48/);
  await expect(guardOrigin(old, "http://localhost:5999")).rejects.toThrow(/Playwright 1.48/);
});

test("an error page is not measured", async () => {
  const { readPageLook } = await import("./site-look.js");
  const page = {
    emulateMedia: async () => {},
    goto: async () => ({ status: () => 404 }),
    waitForLoadState: async () => {},
    evaluate: async () => ({}),
    url: () => "https://site.example.test/gone",
    close: async () => {},
  };
  await expect(
    readPageLook(page, "https://site.example.test/gone", { type: false }),
  ).rejects.toThrow("the page answered 404");
});

test("a page whose script never yields is given up, and one that left its site is not measured", async () => {
  const { readPageLook } = await import("./site-look.js");
  const page = {
    emulateMedia: async () => {},
    goto: async () => ({ status: () => 200 }),
    waitForLoadState: async () => {},
    evaluate: (): Promise<unknown> => new Promise(() => {}),
    url: () => "https://site.example.test/",
    close: async () => {},
  };
  const read = (p: typeof page) =>
    readPageLook(p, "https://site.example.test/services?id=1", { type: true, limit: 50 });
  await expect(read(page)).rejects.toThrow("the page took too long");
  for (const url of [
    "https://elsewhere.example.test/services?id=1",
    "chrome-error://chromewebdata/",
    "https://site.example.test/login",
    "https://site.example.test/services?id=2",
    "https://site.example.test/services?id=2&id=1",
    "https://site.example.test/services",
  ])
    await expect(read({ ...page, evaluate: async () => ({}), url: () => url })).rejects.toThrow(
      "the page moved to another address",
    );
  // A fragment or a closing slash does not make it another page.
  const url = () => "https://site.example.test/services/?id=1#top";
  const look = await read({ ...page, evaluate: async () => ({ background: "#ffffff" }), url });
  expect(look.light.background).toBe("#ffffff");
});

test("a dark mode that keeps the page's background is read, and the same colours are none", async () => {
  const { readPageLook, DARK_CLASS } = await import("./site-look.js");
  const read = (bySystem: string, byClass: string) => {
    let scheme = "light";
    let switched = false;
    return readPageLook(
      {
        emulateMedia: async (o) => {
          scheme = (o as { colorScheme: string }).colorScheme;
        },
        goto: async () => ({ status: () => 200 }),
        waitForLoadState: async () => {},
        evaluate: async (script) => {
          if (script === DARK_CLASS) switched = true;
          const foreground = switched ? byClass : scheme === "dark" ? bySystem : "#111111";
          return { background: "#ffffff", foreground, radius: scheme === "dark" ? 4 : 8 };
        },
        url: () => "https://site.example.test/",
        close: async () => {},
      },
      "https://site.example.test/",
      { type: false },
    );
  };
  expect((await read("#222222", "#222222")).dark?.foreground).toBe("#222222");
  expect((await read("#222222", "#111111")).dark?.foreground).toBe("#222222");
  expect((await read("#111111", "#333333")).dark?.foreground).toBe("#333333");
  expect((await read("#111111", "#111111")).dark).toBeUndefined();
});

test("a page whose redirect leads to another page of the site is left out with its reason", async () => {
  const { readLooks } = await import("./site-look.js");
  const { context } = fake();
  const { looks, failed } = await readLooks(
    { newContext: async () => context, close: async () => {} },
    "https://site.example.test/",
    [{ path: "/services", address: "/services" }],
    true,
    async () => new URL("https://site.example.test/login"),
  );
  expect(looks).toEqual([]);
  expect(failed).toEqual([{ path: "/services", reason: "a redirect to another page" }]);
});

test("a file's redirect is followed hop by hop, guarded and as robots.txt allows; a page's is not", async () => {
  const site = "https://site.example.test";
  const cdn = "https://cdn.example.test";
  const robots = { status: 200, body: "User-agent: *\nDisallow: /private" };
  for (const [url, answer] of Object.entries({
    [`${site}/robots.txt`]: robots,
    [`${cdn}/robots.txt`]: robots,
    [`${site}/style.css`]: { status: 302, location: "/assets/style.v2.css" },
    [`${site}/assets/style.v2.css`]: { status: 301, location: `${cdn}/s.css` },
    [`${cdn}/s.css`]: { status: 200, body: "body{}" },
    [`${site}/hidden.css`]: { status: 302, location: `${cdn}/private/s.css` },
    [`${cdn}/private/s.css`]: { status: 200, body: "body{}" },
    [`${site}/local.css`]: { status: 302, location: "http://127.0.0.1/s.css" },
    [`${site}/file.css`]: { status: 302, location: "file:///etc/hostname" },
    [`${site}/moved.css`]: { status: 302, location: "/assets/v2/style.css" },
    [`${site}/assets/v2/style.css`]: { status: 200, body: '@import "layout.css";', css: true },
    [`${site}/plain.css`]: { status: 302, location: "/assets/v2/plain.css" },
    [`${site}/assets/v2/plain.css`]: {
      status: 200,
      body: '@import "https://cdn.example.test/a.css";',
      css: true,
    },
    [`${cdn}/font.woff2`]: { status: 200, body: "font" },
    [`${site}/loop.css`]: { status: 302, location: "/loop.css" },
  }))
    canned.set(url, answer);
  try {
    const { context, send } = fake();
    await guardVisitor(context, `${site}/`);
    expect(await send(`${site}/style.css`)).toBe("fulfill 200 6");
    expect(await send(`${site}/style.css`, "GET", true)).toBe("abort");
    // A stylesheet moved to another folder keeps it: what it imports by a relative name is found.
    expect(await send(`${site}/moved.css`)).toBe(`@import url("${site}/assets/v2/style.css");`);
    expect(await send(`${site}/assets/v2/style.css`)).toBe("fulfill 200 21");
    // One with nothing relative to find is passed on byte for byte (an integrity attribute holds).
    expect(await send(`${site}/plain.css`)).toBe("fulfill 200 41");
    // A host that answers by origin sends no permission to a fetch without one.
    expect(await send(`${cdn}/font.woff2`)).toBe("origins *");
    for (const refused of ["hidden", "local", "file", "loop"])
      expect(await send(`${site}/${refused}.css`), refused).toBe("abort");
    expect(asked).not.toContain(`${cdn}/private/s.css`);
  } finally {
    canned.clear();
  }
});

test("a role's size is the most used one, whatever leadings and weights it comes in", async () => {
  const { TYPE_SAMPLE } = await import("./site-look.js");
  type Text = {
    style: { fontSize: string; lineHeight: string; fontWeight: string };
    getBoundingClientRect(): { width: number; height: number };
    closest(): null;
    textContent: string;
    querySelectorAll(): Text[];
    parentElement?: { closest(): Text };
  };
  const text = (size: number, weight: number, length: number, inside: Text[] = []): Text => ({
    querySelectorAll: () => inside,
    style: { fontSize: `${size}px`, lineHeight: "24px", fontWeight: String(weight) },
    getBoundingClientRect: () => ({ width: 1, height: 1 }),
    closest: () => null,
    textContent: "x".repeat(length),
  });
  const elements = [text(16, 400, 40), text(16, 600, 41), text(18, 400, 50)];
  const sample = (found: Text[]) =>
    new Function("document", "getComputedStyle", `return ${TYPE_SAMPLE}`)(
      { querySelectorAll: (selector: string) => (selector.startsWith("p,") ? found : []) },
      (element: Text) => element.style,
    );
  // A paragraph in a list item: its text is the paragraph's, not the item's too.
  const paragraph = text(20, 400, 100);
  const item = text(16, 400, 100, [paragraph]);
  item.textContent = `\n      ${item.textContent}\n    `;
  paragraph.parentElement = { closest: () => item };
  expect(sample([item, paragraph]).body).toMatchObject({ size: 20, sizes: [20] });
  expect(sample(elements)).toEqual({
    body: { size: 16, leading: 1.5, weight: 600, sizes: [16, 18] },
  });
});
