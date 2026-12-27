// What an update says of a copy of one's own, and of the ignore lines a new app has (T5552).
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { copiesBehind } from "./copies.js";
import { customize } from "./customize.js";
import { generate, hashFile, readRecord } from "./generate.js";
import { git } from "./git.js";
import { updateFirst } from "./runtime-preflight.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { upgrade } from "./upgrade.js";

const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields: { name: string! }
pages:
  customers: { crud: Customer }
`;
const PAGE = "src/custom/pages/customers.tsx";
const KIT = "src/kit/ModelTable.tsx";
const KIT_COPY = "src/custom/components/ModelTable.tsx";
const PAGE_SAID = `${PAGE} is your own copy of a page`;
const KIT_SAID = `${KIT} changed in this update. Your ${KIT_COPY} was not changed`;

afterEach(() => vi.unstubAllEnvs());

const text = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const put = (dir: string, path: string, data: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), data);
};
const save = (dir: string) => {
  git(dir, ["add", "-A"]);
  expect(git(dir, ["commit", "-q", "-m", "saved"]).ok).toBe(true);
};

/** An app with its list page made its own, and a kit file copied. Its pnpm does nothing. */
async function app(): Promise<string> {
  const root = tempDir("smithable-copies-");
  const dir = join(root, "app");
  put(dir, "smithable.yml", SPEC);
  put(dir, "smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  put(dir, "node_modules/demo/index.js", "");
  put(root, "bin/pnpm", `#!${process.execPath}\n`);
  chmodSync(join(root, "bin/pnpm"), 0o755);
  vi.stubEnv("PATH", `${join(root, "bin")}${delimiter}${process.env.PATH}`);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  save(dir);
  expect(await customize(dir, io, "page:customers"), io.stderr).toBe(0);
  put(dir, KIT_COPY, `// Mine.\n${text(dir, KIT)}`);
  save(dir);
  return dir;
}

/** As an earlier engine left it: its page and kit file were other than today's. */
function older(dir: string) {
  put(dir, KIT, `// As it was.\n${text(dir, KIT)}`);
  const lock = JSON.parse(text(dir, "smithable.lock"));
  put(dir, "smithable.lock", JSON.stringify({ ...lock, generatorRevision: "earlier" }));
  const record = readRecord(dir);
  for (const path of [KIT, "smithable.lock"]) record.files[path] = hashFile(join(dir, path));
  if (record.copies) record.copies[PAGE] = "0".repeat(64);
  put(dir, PAGE, `// Mine.\n${text(dir, PAGE)}`);
  put(dir, ".smithable/files.json", JSON.stringify(record));
  save(dir);
}

test.each([
  ["an upgrade", upgrade],
  [
    "the silent update",
    async (dir: string, io: ReturnType<typeof captureIo>) => ((await updateFirst(dir, io)) ? 0 : 1),
  ],
])("%s says once which copies it did not reach", async (_name, update) => {
  const dir = await app();
  older(dir);
  const own = text(dir, PAGE);
  const io = captureIo();
  expect(await update(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain(PAGE_SAID);
  expect(io.stdout).toContain(KIT_SAID);
  expect(text(dir, PAGE)).toBe(own);
  expect(git(dir, ["log", "-1", "--format=%B"]).out).toContain(PAGE_SAID);
  const again = captureIo();
  expect(await update(dir, again), again.stderr).toBe(0);
  expect(again.stdout).not.toMatch(/copy of a page|compare the two/);
});

test("a change of the spec since the page was copied is not reported as the update's", async () => {
  const dir = await app();
  put(
    dir,
    "smithable.yml",
    `${SPEC.replace("name: string!", "name: string!, status: open | closed").replace(
      "{ crud: Customer }",
      "{ crud: Customer, actions: [close] }",
    )}actions:
  close: { on: Customer, set: { status: closed } }
`,
  );
  const io = captureIo();
  const before = readRecord(dir).copies?.[PAGE];
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  expect(readRecord(dir).copies?.[PAGE]).not.toBe(before);
  save(dir);
  const later = captureIo();
  expect(await upgrade(dir, later), later.stderr).toBe(0);
  expect(later.stdout).not.toMatch(/copy of a page|compare the two/);
});

test("an upgrade names the ignore lines a new app has and this one lacks, and writes none", async () => {
  const dir = await app();
  const whole = text(dir, ".dockerignore");
  const complete = captureIo();
  expect(await upgrade(dir, complete), complete.stderr).toBe(0);
  expect(complete.stdout).not.toContain("is yours and was not changed");
  const old = whole.replace(/^android\n/m, "");
  expect(old).not.toBe(whole);
  put(dir, ".dockerignore", old);
  save(dir);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain(
    ".dockerignore is yours and was not changed. A new app's also has: android\n",
  );
  expect(text(dir, ".dockerignore")).toBe(old);
});

test("a copy that already is what is written now is not spoken of; a removed original is", () => {
  const dir = tempDir("smithable-copies-said-");
  const sha = (text: string) => createHash("sha256").update(text).digest("hex");
  put(dir, KIT_COPY, "new");
  put(dir, PAGE, "new");
  const before = { files: { [KIT]: sha("old") }, copies: { [PAGE]: sha("old") } };
  const after = { files: { [KIT]: sha("new") }, copies: { [PAGE]: sha("new") } };
  expect(copiesBehind(dir, before, after)).toEqual([]);
  expect(copiesBehind(dir, before, { files: {} })).toEqual([
    expect.stringContaining(`${PAGE} is your own copy of a page that Smithable no longer writes`),
    expect.stringContaining(`${KIT} is no longer written`),
  ]);
});

test("what is no file at a copy's path is no copy, and stops nothing", () => {
  const dir = tempDir("smithable-copies-odd-");
  mkdirSync(join(dir, KIT_COPY), { recursive: true });
  expect(copiesBehind(dir, { files: { [KIT]: "old" } }, { files: { [KIT]: "new" } })).toEqual([]);
});

test("a page copied before this was noted is named once", async () => {
  const dir = await app();
  older(dir);
  const record = readRecord(dir);
  delete record.copies;
  put(dir, ".smithable/files.json", JSON.stringify(record));
  put(dir, PAGE, `// Mine.\n${text(dir, PAGE)}`);
  save(dir);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("from before Smithable noted");
  const again = captureIo();
  expect(await upgrade(dir, again), again.stderr).toBe(0);
  expect(again.stdout).not.toContain("from before Smithable noted");
});
