// The built app holds what its spec names and nothing else: it is built in a copy as it is and
// asked, and a build with a route, or a server function, of its own stops and names it.
import { spawnSync } from "node:child_process";
import {
  cpSync,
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

test("the app as its spec has it is built, and answers at what the spec names", () => {
  const made = build();
  expect(made.status, made.said).toBe(0);
  put(
    "ask.mjs",
    `import { writeFileSync } from "node:fs";
import app from "./dist/server/server.js";
const headers = { host: "app.test", "sec-fetch-site": "same-origin" };
const answers = {};
for (const [method, path] of [["GET", "/orders"], ["POST", "/incoming/orderReceived"], ["GET", "/nowhere"]])
  answers[path] = (await app.fetch(new Request("http://app.test" + path, { method, headers, redirect: "manual" }))).status;
writeFileSync("answers.json", JSON.stringify(answers));
process.exit(0);
`,
  );
  const asked = run("ask.mjs");
  expect(asked.status, asked.said).toBe(0);
  // A page asks for sign-in, a call for its signature.
  expect(JSON.parse(readFileSync(join(copy, "answers.json"), "utf8"))).toEqual({
    "/orders": 307,
    "/incoming/orderReceived": 401,
    "/nowhere": 404,
  });
}, 180_000);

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
}, 180_000);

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
}, 180_000);
