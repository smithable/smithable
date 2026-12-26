// What the built app answers at, beside what its spec names (T5871): recorded here as it is today,
// one line for each kind, so that a change to it is seen. The app is built in a copy, with a page,
// a route and a function of its own added, and asked as the server asks it.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  globSync,
  mkdirSync,
  mkdtempSync,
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
const run = (...args: string[]) =>
  execFileSync(process.execPath, args, {
    cwd: copy,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      NODE_ENV: "production",
      DATA_DIR: "data/answers",
      BETTER_AUTH_SECRET: "answers-test-only-0123456789abcdef",
      BETTER_AUTH_URL: "http://app.test",
    },
  });

type Answer = { status: number; text: string };
let answers: Record<string, Answer> = {};
let built: string[] = [];

beforeAll(() => {
  cpSync(app, copy, {
    recursive: true,
    filter: (from) =>
      !/^\/(node_modules|data|dist|\.git|\.tanstack)(\/|$)/.test(from.slice(app.length)),
  });
  symlinkSync(join(app, "node_modules"), join(copy, "node_modules"));
  const component = (
    name: string,
    mark: string,
  ) => `import { createServerFn } from "@tanstack/react-start";
export const ${name}Of = createServerFn().handler(async () => ({ mark: "${mark}" }));
export function ${name}() {
  return <button type="button" onClick={() => ${name}Of()}>{"${name}"}</button>;
}
`;
  put("src/custom/sections/Used.tsx", component("Used", "function used"));
  // In no page: the build has no reason to take it in.
  put("src/custom/sections/Unused.tsx", component("Unused", "function unused"));
  put(
    "src/routes/added.ts",
    `import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/added")({
  server: { handlers: { GET: () => new Response("added GET"), POST: () => new Response("added POST") } },
});
`,
  );
  put(
    "src/routes/added-page.tsx",
    `import { createFileRoute } from "@tanstack/react-router";
import { Used } from "#/custom/sections/Used";
export const Route = createFileRoute("/added-page")({ component: () => <Used /> });
`,
  );
  run("node_modules/vite/bin/vite.js", "build", "--logLevel", "error");
  const server = readFileSync(join(copy, "dist/server/server.js"), "utf8");
  const address = (name: string) =>
    new RegExp(`"([0-9a-f]{64})"[^}]*\\b${name}Of`).exec(server)?.[1];
  const used = address("Used");
  const ask = {
    "named page": ["GET", "/orders"],
    "named call": ["POST", "/incoming/orderReceived"],
    "added route, GET": ["GET", "/added"],
    "added route, POST": ["POST", "/added"],
    "added page": ["GET", "/added-page"],
    function: ["GET", `/_serverFn/${used}`],
    nothing: ["GET", "/nowhere"],
  };
  put("ask.json", JSON.stringify(ask));
  put(
    "ask.mjs",
    `import { readFileSync, writeFileSync } from "node:fs";
import app from "./dist/server/server.js";
const headers = { host: "app.test", "sec-fetch-site": "same-origin", "x-tsr-serverfn": "true" };
const answers = {};
for (const [name, [method, path]] of Object.entries(JSON.parse(readFileSync("ask.json", "utf8")))) {
  const answer = await app.fetch(new Request("http://app.test" + path, { method, headers, redirect: "manual" }));
  answers[name] = { status: answer.status, text: await answer.text() };
}
writeFileSync("answers.json", JSON.stringify(answers));
process.exit(0);
`,
  );
  run("ask.mjs");
  answers = JSON.parse(readFileSync(join(copy, "answers.json"), "utf8"));
  built = globSync("dist/**/*.js", { cwd: copy }).map((f) => readFileSync(join(copy, f), "utf8"));
}, 180_000);
afterAll(() => rmSync(copy, { recursive: true, force: true }));

test("what the built app answers at, beside what its spec names (T5871)", () => {
  expect(
    Object.fromEntries(Object.entries(answers).map(([name, { status }]) => [name, status])),
  ).toEqual({
    // Named by the spec: a page asks for sign-in, a call for its signature.
    "named page": 307,
    "named call": 401,
    // Added in the code: served as the framework serves it.
    "added route, GET": 200,
    "added route, POST": 200,
    "added page": 200,
    function: 200,
    nothing: 404,
  });
  expect(answers["added route, GET"]?.text).toBe("added GET");
  expect(answers["added route, POST"]?.text).toBe("added POST");
  expect(answers.function?.text).toContain("function used");
  // A function that no page uses is not in the build, so it has no address.
  expect(built.some((text) => text.includes("function used"))).toBe(true);
  expect(built.some((text) => text.includes("function unused"))).toBe(false);
});
