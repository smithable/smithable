import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "vitest";
import { guardOrigin, guardVisitor, type LookContext, type LookRoute } from "./site-look.js";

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
            response.headers["set-cookie"]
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
  await guardVisitor(context);
  expect(sockets).toHaveLength(1);
  expect(await send("data:image/png;base64,AA==")).toBe("continue");
  expect(await send("https://site.example.test/form", "POST")).toBe("abort");
  expect(await send("file:///etc/hostname")).toBe("abort");
  expect(await send("http://127.0.0.1/admin")).toBe("abort");
  expect(await send("http://[::1]/")).toBe("abort");
  expect(await send("http://192.168.1.1/")).toBe("abort");
});

test("without a way to close WebSockets nothing is read", async () => {
  const { context } = fake();
  const old = { ...context, routeWebSocket: undefined } as LookContext;
  await expect(guardVisitor(old)).rejects.toThrow(/Playwright 1.48/);
  await expect(guardOrigin(old, "http://localhost:5999")).rejects.toThrow(/Playwright 1.48/);
});

test("an error page is not measured", async () => {
  const { readPageLook } = await import("./site-look.js");
  const page = {
    emulateMedia: async () => {},
    goto: async () => ({ status: () => 404 }),
    waitForLoadState: async () => {},
    evaluate: async () => ({}),
  };
  await expect(
    readPageLook(page, "https://site.example.test/gone", { type: false }),
  ).rejects.toThrow("the page answered 404");
});
