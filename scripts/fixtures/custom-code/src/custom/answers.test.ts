// The built app holds what its spec names and nothing else: it is built in a copy as it is and
// asked, a build with a route, or a server function, of its own stops and names it, and where the
// build is made to let them in, the running app does not answer at them.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";

const app = process.cwd();
const copy = mkdtempSync(join(tmpdir(), "answers-"));
const put = (path: string, text: string) => {
  mkdirSync(dirname(join(copy, path)), { recursive: true });
  writeFileSync(join(copy, path), text);
};
/** A command's run in the copy, with an empty database of its own. */
const run = (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, {
    cwd: copy,
    encoding: "utf8",
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATA_DIR: "data/answers",
      BETTER_AUTH_SECRET: "answers-test-only-0123456789abcdef",
      BETTER_AUTH_URL: "http://app.test",
    },
  });
  return { status, said: stdout + stderr };
};
const build = () => run("node_modules/vite/bin/vite.js", "build", "--logLevel", "error");

beforeAll(() => {
  cpSync(app, copy, {
    recursive: true,
    filter: (from) =>
      !/^\/(node_modules|data|dist|\.git|\.tanstack)(\/|$)/.test(from.slice(app.length)),
  });
  symlinkSync(join(app, "node_modules"), join(copy, "node_modules"));
});
afterAll(() => rmSync(copy, { recursive: true, force: true }));

/**
 * What the built app answers to each "METHOD /path": its status, where it sends the caller, "page"
 * for one it draws, "let in" when what the test added is in it, and "refused" when the app logged
 * that the call is not on its list.
 */
const ask = (...calls: string[]): Record<string, string> => {
  put(
    "ask.mjs",
    `import { writeFileSync } from "node:fs";
import app from "./dist/server/server.js";
const headers = { host: "app.test", "sec-fetch-site": "same-origin", "x-tsr-serverfn": "true", accept: "text/html,*/*" };
const answers = {};
let warned = [];
console.warn = (text) => { if (String(text).startsWith("Not on the list")) warned.push(text); };
for (const call of ${JSON.stringify(calls)}) {
  const [method, path] = call.split(" ");
  const answer = await app.fetch(new Request("http://app.test" + path, { method, headers, redirect: "manual" }));
  const text = method === "GET" && path === "/api/live" ? "" : await answer.text();
  const to = answer.headers.get("location");
  const refused = answer.status === 404 && warned.length;
  warned = [];
  answers[call] = [answer.status, refused && "refused", to, text.includes("<html") && "page", text.includes("let in") && "let in"].filter(Boolean).join(" ");
}
writeFileSync("answers.json", JSON.stringify(answers));
process.exit(0);
`,
  );
  const asked = run("ask.mjs");
  expect(asked.status, asked.said).toBe(0);
  return JSON.parse(readFileSync(join(copy, "answers.json"), "utf8"));
};

test("the app as its spec has it is built, and answers at what the spec names", () => {
  const made = build();
  expect(made.status, made.said).toBe(0);
  const answers = {
    // A page asks for sign-in, in each way its address is written; a call for its signature.
    "GET /orders": "307 /sign-in?redirect=%2Forders",
    "HEAD /orders": "307 /sign-in?redirect=%2Forders",
    "GET /orders/": "307 /orders",
    "GET /ORDERS": "307 /sign-in?redirect=%2FORDERS",
    "GET /%6Frders": "307 /sign-in?redirect=%2Forders",
    "GET /sv/orders": "307 /orders",
    "POST /incoming/orderReceived": "401",
    "GET /health": "200",
    "HEAD /health": "200",
    // What they are not listed with, and an address that is nothing.
    "POST /orders": "404 refused",
    "GET /incoming/orderReceived": "404 refused",
    "POST /health": "404 refused",
    "GET /nowhere": "404 page",
  };
  expect(ask(...Object.keys(answers))).toEqual(answers);
  // And nothing on the list is refused, whatever else it says to a call with nothing in it.
  const listed = JSON.parse(readFileSync(join(copy, "src/generated/app.answers.json"), "utf8"));
  const calls: string[] = listed.entries.flatMap((e: { path: string; methods: string[] }) =>
    e.methods.map((method) => `${method} ${e.path.replace(/\$\w*/g, "1")}`),
  );
  expect(calls.length).toBeGreaterThan(100);
  const said = ask(...new Set(calls));
  expect(Object.keys(said).filter((call) => said[call]?.startsWith("404 refused"))).toEqual([]);
}, 300_000);

test("the running app answers at nothing else, though the build let it in", () => {
  const config = readFileSync(join(copy, "vite.config.ts"), "utf8");
  put("vite.config.ts", config.replace(/^.*listedAnswers.*\n/gm, ""));
  put(
    "src/custom/added.ts",
    `import { createServerFn } from "@tanstack/react-start";
export const addedNow = createServerFn().handler(async () => "let in");
`,
  );
  put(
    "src/routes/added.ts",
    `import { createFileRoute } from "@tanstack/react-router";
const GET = () => new Response("let in");
export const Route = createFileRoute("/added")({ server: { handlers: { GET, POST: GET } } });
`,
  );
  put(
    "src/routes/added-between.ts",
    `import { createFileRoute } from "@tanstack/react-router";
import { createMiddleware } from "@tanstack/react-start";
const between = createMiddleware().server(() => new Response("let in") as never);
export const Route = createFileRoute("/added-between")({ server: { middleware: [between] } });
`,
  );
  put(
    "src/routes/added-page.tsx",
    `import { createFileRoute } from "@tanstack/react-router";
import { addedNow } from "#/custom/added";
export const Route = createFileRoute("/added-page")({
  component: () => <button type="button" onClick={() => addedNow()}>let in</button>,
});
`,
  );
  const made = build();
  for (const path of [
    "src/custom/added.ts",
    "src/routes/added.ts",
    "src/routes/added-between.ts",
    "src/routes/added-page.tsx",
  ])
    rmSync(join(copy, path));
  put("vite.config.ts", config);
  expect(made.status, made.said).toBe(0);
  const id = readdirSync(join(copy, "dist/server"), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".js"))
    .flatMap(
      (file) =>
        /"([\w-]{20,})"\s*:\s*\{[^}]*?addedNow_createServerFn_handler/.exec(
          readFileSync(join(copy, "dist/server", file), "utf8"),
        )?.[1] ?? [],
    )[0];
  expect(id).toBeDefined();
  const short = ["/added", "/ADDED", "/%61dded", "/added/", "/sv/added", "/added-between"];
  const answers = Object.fromEntries([
    ...short.flatMap((path) =>
      ["GET", "POST", "DELETE"].map((m) => [`${m} ${path}`, "404 refused"]),
    ),
    // As an address that is nothing: the app's own page says so, at the address's plain form.
    ...["/added-page", "/Added-Page", "/%61dded-page"].map((path) => [`GET ${path}`, "404 page"]),
    ...["/added-page/", "/sv/added-page"].map((path) => [`GET ${path}`, "307 /added-page"]),
    ...[`/_serverFn/${id}`, `/%5FserverFn/${id}`, `/_serverFn/${id}/more`].map((path) => [
      `GET ${path}`,
      "404 refused",
    ]),
  ]);
  expect(ask(...Object.keys(answers))).toEqual(answers);
}, 300_000);

test("a route of its own stops the build, by name and with what to do instead", () => {
  const page = "src/routes/added-page.tsx";
  put(
    page,
    `import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/added-page")({ component: () => <p>added</p> });
`,
  );
  const { status, said } = build();
  rmSync(join(copy, page));
  expect(status).not.toBe(0);
  expect(said).toContain("route /added-page");
  expect(said).toContain("custom: Name");
}, 300_000);

test("a server function in the project's own code stops the build where a page takes it in", () => {
  const hooks = "src/custom/added.ts";
  put(
    hooks,
    `import { createServerFn } from "@tanstack/react-start";
export const addedNow = createServerFn().handler(async () => "added");
`,
  );
  const route = join(copy, "src/routes/orders/index.tsx");
  const text = readFileSync(route, "utf8");
  writeFileSync(
    route,
    `import { addedNow } from "#/custom/added";\n${text}\nexport const used = () => addedNow();\n`,
  );
  const { status, said } = build();
  writeFileSync(route, text);
  expect(status).not.toBe(0);
  expect(said).toContain("src/custom/added.ts: addedNow");
}, 300_000);
