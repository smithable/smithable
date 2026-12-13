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
        }),
        abort: async () => done("abort"),
        continue: async () => done("continue"),
        fulfill: async () => done("fulfill"),
        fetch: async () => ({
          status: () => (url.endsWith("/moved") ? 302 : 200),
          body: async () => Buffer.from("x"),
          dispose: async () => {},
        }),
      });
    });
  return { context, send, sockets };
}

test("the made app's page reaches its own server only, and no WebSocket", async () => {
  const { context, send, sockets } = fake();
  await guardOrigin(context, "http://localhost:5999");
  expect(sockets).toHaveLength(1);
  expect(await send("http://localhost:5999/assets/app.css")).toBe("fulfill");
  expect(await send("http://localhost:5999/moved")).toBe("abort");
  expect(await send("data:image/png;base64,AA==")).toBe("continue");
  expect(await send("http://localhost:6000/")).toBe("abort");
  expect(await send("https://cdn.example.test/font.woff2")).toBe("abort");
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
