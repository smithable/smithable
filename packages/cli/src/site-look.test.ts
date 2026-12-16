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
      response.writeHead(200, { "content-type": "image/jpeg" });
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
    const pictures: number[] = [];
    await guardOrigin(context, origin, () => (bytes) => pictures.push(bytes));
    expect(sockets).toHaveLength(1);
    expect(await send(`${origin}/assets/app.css`)).toBe("fulfill 200 6");
    expect(await send(`${origin}/moved`)).toBe("abort");
    // Both cookies reach the browser, and the browser's cookies reach the app.
    expect(await send(`${origin}/cookies`)).toBe("fulfill 200 a=1; Path=/\nb=2; Path=/");
    expect(await send(`${origin}/echo`)).toBe("fulfill 200 a=1; b=2");
    expect(await send(`${origin}/big`)).toBe("abort");
    // Not shown, and its weight told all the same.
    expect(pictures).toEqual([expect.any(Number)]);
    expect(pictures[0]).toBeGreaterThan(8 * 1024 * 1024);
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

test("a phone that cannot be opened leaves the page's own look, with the reason beside it", async () => {
  const { readLooks } = await import("./site-look.js");
  const page = {
    emulateMedia: async () => {},
    goto: async () => ({ status: () => 200 }),
    waitForLoadState: async () => {},
    evaluate: async () => ({ background: "#ffffff" }),
    url: () => "https://site.example.test/",
    close: async () => {},
  };
  const context = { ...fake().context, newPage: async () => page };
  const { looks, failed } = await readLooks(
    {
      newContext: async (options) => {
        if ((options as { isMobile?: boolean }).isMobile) throw new Error("no phone");
        return context;
      },
      close: async () => {},
    },
    "https://site.example.test/",
    [{ path: "/", address: "/" }],
    true,
    async (url) => url,
  );
  expect(looks.map((look) => [look.light.background, look.phone])).toEqual([
    ["#ffffff", undefined],
  ]);
  expect(failed).toEqual([{ path: "/", reason: "no phone" }]);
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

test("a role's type is the most used one, each text counted once, by what holds it", async () => {
  const { TYPE_SAMPLE } = await import("./site-look.js");
  type Fake = { tag: string; size: number; weight: number; parent?: Fake };
  const make = (tag: string, size: number, weight = 400, parent?: Fake) => {
    const el = {
      tag,
      size,
      weight,
      ...(parent ? { parent } : {}),
      matches: (selector: string) => selector.split(", ").includes(tag),
      closest: (selector: string): unknown =>
        selector.split(", ").includes(tag)
          ? el
          : ((parent as unknown as { closest(s: string): unknown } | undefined)?.closest(
              selector,
            ) ?? null),
      getBoundingClientRect: () => ({ width: 1, height: 1 }),
    };
    return el;
  };
  const sample = (texts: [Fake, string][]) => {
    const nodes = texts.map(([parentElement, data]) => ({ data, parentElement }));
    let at = 0;
    return new Function("document", "getComputedStyle", `return ${TYPE_SAMPLE}`)(
      { body: {}, createTreeWalker: () => ({ nextNode: () => nodes[at++] ?? null }) },
      (el: Fake) => ({
        fontSize: `${el.size}px`,
        lineHeight: "24px",
        fontWeight: String(el.weight),
        visibility: "visible",
      }),
    );
  };
  const x = (count: number) => "x".repeat(count);
  // One size in two weights wins over a rarer size.
  expect(
    sample([
      [make("p", 16), x(40)],
      [make("p", 16, 600), x(41)],
      [make("p", 18), x(50)],
    ]),
  ).toEqual({ body: { size: 16, middle: 16, leading: 1.5, weight: 600, sizes: [16, 18] } });
  // A paragraph partly in bold is still all of its size.
  const mixed = make("p", 16);
  expect(
    sample([
      [mixed, x(40)],
      [make("strong", 16, 700, mixed), x(35)],
      [make("p", 18), x(50)],
    ]).body,
  ).toEqual({ size: 16, middle: 16, leading: 1.5, weight: 400, sizes: [16, 18] });
  // The role's size is its text's, whichever element it stands in.
  const split = make("p", 16);
  expect(
    sample([
      [split, x(51)],
      [make("span", 18, 400, split), x(49)],
      [make("p", 18), x(20)],
    ]).body,
  ).toMatchObject({ size: 18, sizes: [16, 18] });
  // A block of small print may be the most used size; the middle one says more of the whole.
  expect(
    sample([
      [make("p", 13), x(43)],
      [make("li", 15), x(40)],
      [make("p", 17), x(30)],
    ]).body,
  ).toMatchObject({ size: 13, middle: 15 });
  // A list item around a paragraph has no text of its own; the spaces between are none.
  const item = make("li", 16);
  expect(
    sample([
      [item, "\n     "],
      [make("p", 20, 400, item), x(100)],
    ]).body,
  ).toMatchObject({
    size: 20,
    sizes: [20],
  });
  // A paragraph of only a small note is no body text, and a span gives a heading its size.
  const heading = make("h1", 16);
  const read = sample([
    [make("small", 12, 400, make("p", 20)), x(30)],
    [make("span", 48, 400, heading), x(20)],
    [heading, x(2)],
  ]);
  expect(read.body).toBeUndefined();
  expect(read.small.size).toBe(12);
  expect(read.h1).toMatchObject({ size: 48, sizes: [48] });
});

test("a contrast just under what a text needs is not rounded up to it", async () => {
  const { COLOR_SAMPLE, CONTRAST } = await import("./site-look.js");
  expect(COLOR_SAMPLE).toContain(CONTRAST);
  const { ratio, needs } = new Function(`${CONTRAST}return { ratio, needs };`)();
  const white = [255, 255, 255];
  const under = ratio([110, 121, 120], white);
  expect(under).toBeCloseTo(4.4976, 4);
  expect(under < needs(16, 400)).toBe(true);
  expect(ratio([0, 0, 0], white)).toBeCloseTo(21, 10);
  // Large text needs less: 24 pixels, or 18.66 and bold.
  expect([needs(24, 400), needs(18.66, 700), needs(18.66, 400), needs(23.9, 400)]).toEqual([
    3, 3, 4.5, 4.5,
  ]);
});
