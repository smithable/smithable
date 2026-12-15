// The kit's outgoing call (adapter-tanstack/templates/src/kit/call.server.ts): connected only to an address the
// guard checked. Here 127.0.0.1 stands for a public address and 127.0.0.2 for a private one, each
// with a receiver, so the test needs no network.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";

// As the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/call.server.ts";
const kit = (await import(path)) as {
  guardedLookup(refused: (ip: string) => boolean, resolve: unknown): unknown;
  post(
    url: string,
    headers: Record<string, string>,
    body: string,
    lookup?: unknown,
    send?: unknown,
  ): Promise<number>;
  proxied(target: URL, env: Record<string, string | undefined>): boolean;
  proxyRefusal(error: unknown): number | undefined;
};

const reached: string[] = [];
const servers: Server[] = [];
let port = 0;
beforeAll(async () => {
  for (const host of ["127.0.0.1", "127.0.0.2"]) {
    const server = createServer((request, answer) => {
      reached.push(`${host} ${request.headers.host}`);
      answer.end();
    });
    await new Promise<void>((done) => server.listen(port, host, done));
    port = (server.address() as AddressInfo).port;
    servers.push(server);
  }
});
afterAll(() => {
  for (const server of servers) server.close();
});

const isPrivate = (ip: string) => ip === "127.0.0.2" || ip === "::1";
/** A name whose answers change between lookups: the first, then the next, and so on. */
function changing(...answers: { address: string; family: number }[][]) {
  let n = 0;
  const resolve = (_name: string, _options: unknown, callback: (e: null, a: unknown) => void) =>
    callback(null, answers[Math.min(n++, answers.length - 1)]);
  return { resolve, lookups: () => n };
}

test("the address checked is the one connected to: a name that answers public, then private, reaches the public one", async () => {
  reached.length = 0;
  const name = changing(
    [{ address: "127.0.0.1", family: 4 }],
    [{ address: "127.0.0.2", family: 4 }],
  );
  const lookup = kit.guardedLookup(isPrivate, name.resolve);
  expect(await kit.post(`http://hook.example:${port}/in`, {}, "{}", lookup)).toBe(200);
  expect(name.lookups()).toBe(1);
  expect(reached).toEqual([`127.0.0.1 hook.example:${port}`]);
  // A retry looks the name up again, and is checked again.
  await expect(kit.post(`http://hook.example:${port}/in`, {}, "{}", lookup)).rejects.toThrow(
    /private or local/,
  );
  expect(reached).toHaveLength(1);
});

test("a name with any private address among its answers is refused, IPv6 too, and nothing is reached", async () => {
  reached.length = 0;
  const both = changing([
    { address: "127.0.0.1", family: 4 },
    { address: "127.0.0.2", family: 4 },
  ]);
  await expect(
    kit.post(
      `http://hook.example:${port}/in`,
      {},
      "{}",
      kit.guardedLookup(isPrivate, both.resolve),
    ),
  ).rejects.toThrow(/127\.0\.0\.2/);
  const six = changing([{ address: "::1", family: 6 }]);
  await expect(
    kit.post(`http://hook.example:${port}/in`, {}, "{}", kit.guardedLookup(isPrivate, six.resolve)),
  ).rejects.toThrow(/::1/);
  expect(reached).toEqual([]);
});

test("behind an egress proxy the call goes through it (fetch), never a socket of the kit's own; NO_PROXY is kept", async () => {
  reached.length = 0;
  const env = {
    HTTPS_PROXY: "http://app:secret@172.30.0.2:3128",
    HTTP_PROXY: "http://app:secret@172.30.0.2:3128",
    NO_PROXY: "localhost,127.0.0.1,.internal.example",
  };
  expect(kit.proxied(new URL("https://hooks.example.com/in"), env)).toBe(true);
  expect(kit.proxied(new URL("http://localhost:3000/in"), env)).toBe(false);
  expect(kit.proxied(new URL("https://api.internal.example/in"), env)).toBe(false);
  expect(kit.proxied(new URL("https://hooks.example.com/in"), {})).toBe(false);
  const sent: { url: string; init: RequestInit }[] = [];
  const fakeFetch = async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return new Response(null, { status: 202 });
  };
  const before = { ...process.env };
  Object.assign(process.env, env);
  try {
    // The app may resolve no outside name at all: a lookup that always fails changes nothing.
    const failing = (_n: string, _o: unknown, callback: (e: Error, a: unknown[]) => void) =>
      callback(new Error("no DNS in here"), []);
    const lookup = kit.guardedLookup(isPrivate, failing);
    expect(
      await kit.post(`http://hook.example:${port}/in`, { "X-Event": "e" }, "{}", lookup, fakeFetch),
    ).toBe(202);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.init).toMatchObject({ method: "POST", redirect: "manual", body: "{}" });
    expect(reached).toEqual([]);
    // A forwarded http:// call (Node 26): the proxy's refusal is told from the target's own 403 by
    // Proxy-Status, and over https, where the header can only be the target's, it is the answer.
    const answers = (status: number, headers: Record<string, string>) => async () =>
      new Response(null, { status, headers });
    const marked = { "Proxy-Status": "smithable; error=http_request_denied" };
    const call = (url: string, status: number, headers: Record<string, string>) =>
      kit.post(url, {}, "{}", lookup, answers(status, headers));
    for (const status of [403, 429]) {
      const refused = await call("http://hook.example/in", status, marked).catch((e) => e);
      expect(kit.proxyRefusal(refused)).toBe(status);
      expect(await call("http://hook.example/in", status, {})).toBe(status);
      expect(await call("https://hook.example/in", status, marked)).toBe(status);
    }
  } finally {
    process.env = before;
  }
});

test("the egress proxy's refusal is read from the error fetch throws", () => {
  // As Node's fetch throws it when the proxy will not open the tunnel.
  const thrown = (code: number) =>
    Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("Request was cancelled."), {
        cause: new Error(`Proxy response (${code}) !== 200 when HTTP Tunneling`),
      }),
    });
  expect(kit.proxyRefusal(thrown(403))).toBe(403);
  expect(kit.proxyRefusal(thrown(429))).toBe(429);
  // A forwarded http:// call with an old credential, as Node 26's fetch throws it.
  const old = new Error("Proxy Authentication Required (407)");
  expect(kit.proxyRefusal(new TypeError("fetch failed", { cause: old }))).toBe(407);
  expect(kit.proxyRefusal(new Error("connect ECONNREFUSED"))).toBeUndefined();
  expect(kit.proxyRefusal(undefined)).toBeUndefined();
});
