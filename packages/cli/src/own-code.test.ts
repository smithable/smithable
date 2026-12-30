import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { CUSTOM_CODE } from "./custom-code.js";
import { customize } from "./customize.js";
import { generate } from "./generate.js";
import { git } from "./git.js";
import { ownCode } from "./own-code.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Order: { fields: { number: string! } }
actions:
  plan: { custom: true, input: { order: Order! }, intent: Plan it. }
pages:
  orders: { crud: Order, actions: [plan] }
`;
const PLAN = "src/custom/actions/plan.ts";
const quiet = { out: () => {}, err: () => {} };

const put = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

async function app(): Promise<string> {
  const dir = tempDir("smithable-own-code-");
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  expect(await generate(dir, quiet, { tools: false, force: false })).toBe(0);
  git(dir, ["init", "-q"]);
  return dir;
}

/** Each file with its kind, those under another with theirs. */
const kinds = (dir: string) =>
  Object.fromEntries(
    ownCode(dir).groups.flatMap((g) =>
      g.files.flatMap((f) => [f.path, ...f.with].map((path) => [path, g.kind])),
    ),
  );

const NONE = "You have no code of your own in this app.";

test("an app with only what Smithable started has no file written by the owner", async () => {
  const dir = await app();
  expect(ownCode(dir).none).toBe(NONE);
  expect(kinds(dir)[PLAN]).toBe("starter");
  expect(Object.values(kinds(dir)).every((k) => k === "starter")).toBe(true);
  rmSync(join(dir, "src/custom"), { recursive: true });
  expect(ownCode(dir)).toEqual({
    groups: [],
    packages: [],
    unknown: [],
    none: NONE,
  });
});

test("one byte makes a started file the owner's, and its test stands under it", async () => {
  const dir = await app();
  appendFileSync(join(dir, PLAN), "\n");
  put(dir, "src/custom/actions/plan.test.ts", "// a test\n");
  put(dir, "src/custom/note.txt", "kept\n");
  const list = ownCode(dir);
  const yours = list.groups.find((g) => g.kind === "yours");
  expect(yours?.files).toContainEqual({ path: PLAN, with: ["src/custom/actions/plan.test.ts"] });
  expect(yours?.files).toContainEqual({ path: "src/custom/note.txt", with: [] });
  expect(list.none).toBeUndefined();
});

test("a test beside an untouched file is the owner's, on its own line", async () => {
  const dir = await app();
  put(dir, "src/custom/actions/plan.test.ts", "// a test\n");
  expect(kinds(dir)[PLAN]).toBe("starter");
  expect(kinds(dir)["src/custom/actions/plan.test.ts"]).toBe("yours");
});

test("outside the surface by choice, a file changed by hand, and links that lead round", async () => {
  const dir = await app();
  put(dir, "src/custom/merge.ts", 'import { db } from "#/db";\n\nexport const merge = () => db;\n');
  put(dir, CUSTOM_CODE, '{"version":2,"own":["src/custom/merge.ts"],"outside":{}}\n');
  appendFileSync(join(dir, "src/db/schema.ts"), "// by hand\n");
  symlinkSync(".", join(dir, "src/custom/loop"));
  symlinkSync("../../smithable.yml", join(dir, "src/custom/spec"));
  expect(kinds(dir)).toMatchObject({
    "src/custom/merge.ts": "outside",
    "src/db/schema.ts": "edited",
    "src/custom/loop": "link",
    "src/custom/spec": "link",
  });
});

test("src/custom itself as a link is named and not walked", async () => {
  const dir = await app();
  rmSync(join(dir, "src/custom"), { recursive: true });
  const outside = tempDir("smithable-own-outside-");
  put(outside, "secret.ts", "// not listed\n");
  symlinkSync(outside, join(dir, "src/custom"));
  expect(kinds(dir)).toEqual({ "src/custom": "link" });
});

test("what cannot be told is said, and the app is never said to be all Smithable's", async () => {
  const dir = await app();
  rmSync(join(dir, "src/custom"), { recursive: true });
  put(dir, ".smithable/files.json", "{");
  put(dir, CUSTOM_CODE, "{");
  const damaged = ownCode(dir);
  expect(damaged.unknown).toHaveLength(2);
  expect(damaged.none).toBeUndefined();
  writeFileSync(join(dir, "smithable.yml"), "app: [\n");
  expect(ownCode(dir).unknown).toHaveLength(4);
});

test("own --list writes the list and changes nothing", async () => {
  const dir = await app();
  appendFileSync(join(dir, PLAN), "\n");
  const io = captureIo();
  expect(await run(["own", "--list", "--dir", dir], io)).toBe(0);
  expect(io.stdout).toContain(`Your code, written by you or by Smith for you:\n  ${PLAN}\n`);
});

test("code added outside src/custom/ is listed, tracked or not, and not what Git ignores", async () => {
  const dir = await app();
  git(dir, ["init", "-q"]);
  put(dir, "src/lib/mine.ts", "export const mine = 1;\n");
  put(dir, "scripts/seed.mjs", "// seed\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "start"]);
  put(dir, "src/lib/later.ts", "export const later = 1;\n");
  put(dir, "dist/out.js", "// ignored\n");
  put(dir, "src/routeTree.gen.ts", "// the router's tool\n");
  put(dir, "public/photo.svg", "<svg/>\n");
  const list = ownCode(dir);
  expect(list.groups.find((g) => g.kind === "added")?.files.map((f) => f.path)).toEqual([
    "scripts/seed.mjs",
    "src/lib/later.ts",
    "src/lib/mine.ts",
  ]);
  expect(list.none).toBeUndefined();
});

test("without a Git history of its own only src/ is read, and that is said", async () => {
  const dir = await app();
  rmSync(join(dir, ".git"), { recursive: true });
  rmSync(join(dir, "src/custom"), { recursive: true });
  put(dir, "seed.mjs", "// at the root\n");
  const list = ownCode(dir);
  expect(list.unknown).toEqual([
    "This project has no Git history of its own, so only src/ was read.",
  ]);
  expect(list.none).toBeUndefined();
  put(dir, "src/lib/mine.ts", "export const mine = 1;\n");
  expect(kinds(dir)["src/lib/mine.ts"]).toBe("added");
  expect(kinds(dir)["seed.mjs"]).toBeUndefined();
});

test("an added package and plugin are named, and the app is not said to have none", async () => {
  const dir = await app();
  put(
    dir,
    "smithable.context.yml",
    'smithableContext: 0.1\npackages:\n  nanoid: "5.1.0"\nplugins: [news]\n',
  );
  put(
    dir,
    "smithable/plugins/news/plugin.mjs",
    'export default { key: "news", schema: { type: "string" } };\n',
  );
  const list = ownCode(dir);
  expect(list.packages).toEqual(["nanoid", "news"]);
  expect(list.groups.find((g) => g.kind === "added")?.files.map((f) => f.path)).toEqual([
    "smithable/plugins/news/plugin.mjs",
  ]);
  expect(list.none).toBeUndefined();
});

test("a page taken over is as Smithable started it until it is changed", async () => {
  const dir = await app();
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "start"]);
  const io = captureIo();
  expect(await customize(dir, io, "page:orders"), io.stderr).toBe(0);
  const page = "src/custom/pages/orders.tsx";
  expect(kinds(dir)[page]).toBe("starter");
  appendFileSync(join(dir, page), "\n");
  expect(kinds(dir)[page]).toBe("yours");
});

test("own --list in a folder with no project says so", async () => {
  const io = captureIo();
  expect(await run(["own", "--list", "--dir", tempDir("smithable-own-none-")], io)).not.toBe(0);
  expect(io.stdout).toBe("");
});

test("a linked src is named and nothing behind it is read", async () => {
  const dir = await app();
  appendFileSync(join(dir, "src/db/schema.ts"), "// by hand\n");
  const outside = join(tempDir("smithable-own-outside-"), "src");
  renameSync(join(dir, "src"), outside);
  symlinkSync(outside, join(dir, "src"));
  expect(kinds(dir)).toEqual({ src: "link" });
});

test("an ownership list that is JSON but no list is said to be unreadable", async () => {
  const dir = await app();
  for (const text of [
    "null",
    "[]",
    '{"own":"src/custom/merge.ts"}',
    '{"own":[null]}',
    '{"own":[""]}',
  ]) {
    put(dir, CUSTOM_CODE, text);
    expect(ownCode(dir).unknown, text).toHaveLength(1);
  }
});

test("a test of a test is listed on its own line", async () => {
  const dir = await app();
  put(dir, "src/custom/a.ts", "");
  put(dir, "src/custom/a.test.ts", "");
  put(dir, "src/custom/a.test.test.ts", "");
  expect(Object.keys(kinds(dir))).toContain("src/custom/a.test.test.ts");
});

test("what is no plain file in a recorded file's place is named and never read", async () => {
  const dir = await app();
  for (const [path, make] of [
    ["src/db/schema.ts", (p: string) => mkdirSync(p)],
    ["src/db/index.ts", (p: string) => execFileSync("mkfifo", [p])],
  ] as const) {
    rmSync(join(dir, path));
    make(join(dir, path));
  }
  rmSync(join(dir, "src/custom/hooks.ts"));
  execFileSync("mkfifo", [join(dir, "src/custom/hooks.ts")]);
  const listed = kinds(dir);
  expect(listed["src/db/schema.ts"]).toBe("edited");
  expect(listed["src/db/index.ts"]).toBe("edited");
  expect(listed["src/custom/hooks.ts"]).toBe("yours");
});

test("a directory or a file in another's place never fails the list", async () => {
  const dir = await app();
  for (const path of [CUSTOM_CODE, "smithable.context.yml", ".smithable/files.json"]) {
    rmSync(join(dir, path), { force: true });
    mkdirSync(join(dir, path));
  }
  rmSync(join(dir, "src/db"), { recursive: true });
  writeFileSync(join(dir, "src/db"), "");
  expect(ownCode(dir).none).toBeUndefined();
});
