// The running app held to its list (templates/src/kit/listed.server.ts), as the development server
// has it, which reads the file, and as a build has it, with the list inside.
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const file = vi.hoisted(() => ({ text: "", at: 0 }));
vi.mock("node:fs", () => ({
  statSync: () => {
    if (!file.at) throw new Error("ENOENT");
    return { mtimeMs: file.at };
  },
  readFileSync: () => file.text,
}));

const ID = "a".repeat(64);
const entries = [
  { kind: "page", path: "/orders", methods: ["GET", "HEAD"], route: "/orders/" },
  { kind: "api", path: "/api/v1/orders", methods: ["GET"], route: "/api/v1/orders" },
  { kind: "api", path: "/api/v1/orders", methods: ["POST"], route: "/api/v1/orders" },
  {
    kind: "function",
    path: `/_serverFn/${ID}`,
    methods: ["GET"],
    file: "src/generated/order.ts",
    handler: "listOrders",
  },
];
const write = (text: string) => {
  file.text = text;
  file.at++;
};

const path: string = "../templates/src/kit/listed.server.ts";
const load = async () => {
  vi.resetModules();
  return (await import(path)) as {
    listedTree: (tree: unknown) => Route;
    refusedCall: (pathname: string) => Response | undefined;
  };
};

interface Route {
  options: {
    id?: string;
    component?: () => null;
    server?: { handlers?: Record<string, unknown>; middleware?: unknown[] };
  };
  children?: Route[];
}
const route = (id: string, more: Route["options"] = {}, children?: Route[]): Route => ({
  options: { id, ...more },
  ...(children ? { children } : {}),
});
const page = { component: () => null };
const answers = (...methods: string[]) => ({
  server: { handlers: Object.fromEntries(methods.map((m) => [m, () => new Response(m)])) },
});
const at = (tree: Route, id: string) => tree.children?.find((r) => r.options.id === id);
/** What a route answers, as the framework picks its handler: the method's, GET for HEAD, else ANY. */
const ask = async (found: Route | undefined, method: string) => {
  const handlers = found?.options.server?.handlers ?? {};
  const handler = (handlers[method] ??
    (method === "HEAD" ? handlers.GET : undefined) ??
    handlers.ANY) as ((ctx: object) => unknown) | undefined;
  const answer = await handler?.({
    request: new Request("http://app.test/", { method }),
    next: () => "the page",
  });
  return answer instanceof Response ? `${answer.status} ${await answer.text()}` : answer;
};

let warned: string[] = [];
beforeEach(() => {
  warned = [];
  vi.spyOn(console, "warn").mockImplementation((text) => void warned.push(String(text)));
  file.at = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test("a route answers its listed methods, a page is drawn, and the rest is a short 404", async () => {
  write(JSON.stringify({ entries }));
  const { listedTree } = await load();
  const tree = listedTree(
    route("__root__", {}, [
      route("/orders/", page),
      route("/api/v1/orders", answers("GET", "POST", "DELETE")),
      route("/added", answers("GET", "POST")),
      route("/added-page", page),
    ]),
  );
  for (const method of ["GET", "HEAD"])
    expect(await ask(at(tree, "/orders/"), method)).toBe("the page");
  expect(await ask(at(tree, "/orders/"), "POST")).toMatch(
    /^404 .*does not name POST at \/orders\//,
  );
  expect(await ask(at(tree, "/api/v1/orders"), "GET")).toBe("200 GET");
  expect(await ask(at(tree, "/api/v1/orders"), "HEAD")).toBe("200 GET");
  expect(await ask(at(tree, "/api/v1/orders"), "POST")).toBe("200 POST");
  // A handler the list does not have is taken off, though the file has it.
  expect(await ask(at(tree, "/api/v1/orders"), "DELETE")).toMatch(/^404 /);
  for (const id of ["/added", "/added-page"])
    for (const method of ["GET", "HEAD", "POST"])
      expect(await ask(at(tree, id), method)).toMatch(
        /^404 .*does not name the route \/added.*custom: Name/,
      );
  expect(warned).toContain("Not on the list of what the app answers: the route /added");
});

test("no route keeps middleware, which would answer before its handlers", async () => {
  write(JSON.stringify({ entries }));
  const { listedTree } = await load();
  const between = { server: { middleware: [() => new Response("between")], handlers: {} } };
  const tree = listedTree(
    route("__root__", between, [
      route("/orders/", { ...page, ...between }),
      route("/added", between),
    ]),
  );
  expect(tree.options.server).toBeUndefined();
  for (const id of ["/orders/", "/added"])
    expect(Object.keys(at(tree, id)?.options.server ?? {}), id).toEqual(["handlers"]);
});

test("a route under another is known by its whole name", async () => {
  write(JSON.stringify({ entries: [...entries, { ...entries[0], route: "/orders/$id" }] }));
  const { listedTree } = await load();
  const tree = listedTree(
    route("__root__", {}, [route("/orders/$id", page, [route("/extra", answers("GET"))])]),
  );
  const order = at(tree, "/orders/$id");
  expect(await ask(order, "GET")).toBe("the page");
  expect(await ask(order && at(order, "/extra"), "GET")).toContain("the route /orders/$id/extra");
});

test("the development server goes on with the last whole list while the next is written", async () => {
  const { listedTree, refusedCall } = await load();
  expect(refusedCall("/orders")?.status).toBe(503);
  write(JSON.stringify({ entries }));
  expect(refusedCall("/orders")).toBeUndefined();
  write('{ "entries": [ {"kind"');
  expect(refusedCall("/orders")).toBeUndefined();
  // The same tree, held to the new list once it is whole.
  const tree = route("__root__", {}, [route("/orders/", page), route("/notes/", page)]);
  expect(await ask(at(listedTree(tree), "/notes/"), "GET")).toMatch(/^404 /);
  write(JSON.stringify({ entries: [{ ...entries[0], route: "/notes/" }] }));
  expect(await ask(at(listedTree(tree), "/notes/"), "GET")).toBe("the page");
  expect(await ask(at(listedTree(tree), "/orders/"), "GET")).toMatch(/^404 /);
});

test("a server function answers when it is listed, by the name the development server gives it", async () => {
  write(JSON.stringify({ entries }));
  const { refusedCall } = await load();
  const call = (file: string, name: string) =>
    `/_serverFn/${Buffer.from(
      JSON.stringify({
        file: `/${file}?tss-serverfn-split`,
        export: `${name}_createServerFn_handler`,
      }),
    ).toString("base64url")}`;
  expect(refusedCall(call("src/generated/order.ts", "listOrders"))).toBeUndefined();
  const own = refusedCall(call("src/custom/parts/Added.tsx", "addedNow"));
  expect(own?.status).toBe(404);
  expect(await own?.text()).toContain("the server function src/custom/parts/Added.tsx#addedNow");
  for (const path of ["/_serverFn/", "/_serverFn/x", `/_serverFn/${"b".repeat(64)}/${ID}`])
    expect(refusedCall(path)?.status, path).toBe(404);
});

test("a build has the list inside: what is not on it is not found, and nothing more is said", async () => {
  vi.stubEnv("DEV", false);
  vi.doMock("#/generated/app.answers.json", () => ({ default: { entries } }));
  const { listedTree, refusedCall } = await load();
  expect(refusedCall(`/_serverFn/${ID}`)).toBeUndefined();
  expect(refusedCall(`/_serverFn/${ID}/more`)).toBeUndefined();
  const own = refusedCall(`/_serverFn/${"b".repeat(64)}`);
  expect([own?.status, await own?.text()]).toEqual([404, "Not found"]);
  const tree = listedTree(
    route("__root__", {}, [
      route("/orders/", page),
      route("/added-page", page),
      route("/added", answers("GET")),
    ]),
  );
  // An added page is left out, so that the app's own "not found" page shows.
  expect(tree.children?.map((r) => r.options.id)).toEqual(["/orders/", "/added"]);
  expect(await ask(at(tree, "/added"), "GET")).toBe("404 Not found");
});
