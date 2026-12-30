// Studio's font route (the Look panel's font list): two file shapes of the fixed list's packages
// from the app's own node_modules, and nothing else.
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { forgetProjectUserForTests } from "./secrets.js";
import type { StudioContext } from "./studio-context.js";
import { studioRequestUrl } from "./studio-http.js";
import { lookRoutes } from "./studio-routes-look.js";
import { tempDir } from "./test-dir.js";

const inter = "@fontsource-variable/inter";
let dir: string;

beforeEach(() => {
  dir = tempDir("fonts-");
  const put = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  put(`store/index.css`, "@font-face {}");
  put(`store/files/inter-latin-wght-normal.woff2`, "woff2");
  put(`store/files/inter-latin-wght-normal.woff`, "woff");
  put(`store/package.json`, "{}");
  // Real files the name pattern alone refuses.
  put(`store/wght.css`, "no");
  put(`store/files/a%2fb.woff2`, "no");
  put(`store/files/%2e%2e%2findex.woff2`, "no");
  put("node_modules/unlisted/index.css", "no");
  put("secret.txt", "no");
  // As pnpm lays a package out: a link to its folder.
  mkdirSync(join(dir, "node_modules/@fontsource-variable"), { recursive: true });
  symlinkSync(join(dir, "store"), join(dir, "node_modules", inter), "junction");
});

/** What the route answers for a request target, read as the server reads it. */
async function get(target: string) {
  const answer = { status: 0, type: "", nosniff: "", body: "" };
  const json = (data: unknown, status = 200) => {
    Object.assign(answer, { status, body: JSON.stringify(data) });
    return true as const;
  };
  const url = studioRequestUrl(target, json) as URL;
  const res = {
    writeHead(status: number, headers: Record<string, string>) {
      answer.status = status;
      answer.type = headers["Content-Type"] ?? "";
      answer.nosniff = headers["X-Content-Type-Options"] ?? "";
    },
    end(bytes: Buffer) {
      answer.body = bytes.toString();
    },
  } as unknown as ServerResponse;
  const req = { method: "GET", headers: {} } as IncomingMessage;
  const answered = await lookRoutes({ dir } as StudioContext, {
    req,
    res,
    url,
    json,
    body: async () => ({}),
  });
  return answered ? answer : undefined;
}

test("a listed font's stylesheet and font file are served, not to be sniffed", async () => {
  expect(await get(`/api/fonts/${inter}/index.css`)).toEqual({
    status: 200,
    type: "text/css; charset=utf-8",
    nosniff: "nosniff",
    body: "@font-face {}",
  });
  expect(await get(`/api/fonts/${inter}/files/inter-latin-wght-normal.woff2`)).toEqual({
    status: 200,
    type: "font/woff2",
    nosniff: "nosniff",
    body: "woff2",
  });
});

test("an unknown package, a path with .. and any other file name are refused", async () => {
  for (const path of [
    "unlisted/index.css",
    `${inter}-tight/index.css`,
    `${inter}/package.json`,
    `${inter}/wght.css`,
    `${inter}/files/inter-latin-wght-normal.woff`,
    `${inter}/files/../index.css.map`,
    `${inter}/files/../../../../secret.txt`,
    `${inter}/files/%2e%2e/%2e%2e/%2e%2e/%2e%2e/secret.txt`,
    `${inter}/files/..%2f..%2f..%2f..%2fsecret.txt`,
    `${inter}/files/..%5c..%5cindex.woff2`,
    `${inter}/files/%2e%2e%2findex.woff2`,
    `${inter}/files/a%2fb.woff2`,
  ])
    expect((await get(`/api/fonts/${path}`))?.status ?? 404, path).toBe(404);
});

afterEach(() => {
  delete process.env.SMITHABLE_PROJECT_UID;
  delete process.env.SMITHABLE_PROJECT_GID;
  forgetProjectUserForTests();
});

test.runIf(process.platform === "linux")(
  "where a project user is set, a link planted as a font file shows nothing",
  async () => {
    process.env.SMITHABLE_PROJECT_UID = String(process.getuid?.());
    process.env.SMITHABLE_PROJECT_GID = String(process.getgid?.());
    forgetProjectUserForTests();
    symlinkSync(join(dir, "secret.txt"), join(dir, "store/files/planted.woff2"));
    expect((await get(`/api/fonts/${inter}/files/planted.woff2`))?.status).toBe(404);
    expect((await get(`/api/fonts/${inter}/index.css`))?.status).toBe(200);
  },
);
