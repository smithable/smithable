// What an app made by an earlier Smithable is told, and that it can be followed (T5549).
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { prepareDevApp } from "./dev.js";
import { generate, hashFile, readRecord } from "./generate.js";
import { git } from "./git.js";
import { updateFirst } from "./runtime-preflight.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";
import { upgrade } from "./upgrade.js";
import { START } from "./upgrade-records.js";

const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields: { name: string!, phone: string }
pages:
  customers: { crud: Customer }
`;
const KIT = "src/kit/ModelTable.tsx";
const BROUGHT_BACK = "The next change brings the update back.";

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

/** An app an earlier engine made. Its pnpm prints `said` and fails at the step `failing`. */
async function oldApp({ failing = "none", said = "" } = {}): Promise<string> {
  const root = tempDir("smithable-old-texts-");
  const dir = join(root, "app");
  put(dir, "smithable.yml", SPEC);
  put(dir, "smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  put(dir, KIT, `// As it was.\n${text(dir, KIT)}`);
  const lock = JSON.parse(text(dir, "smithable.lock"));
  put(dir, "smithable.lock", JSON.stringify({ ...lock, kitRevision: "earlier" }));
  const record = readRecord(dir);
  for (const path of [KIT, "smithable.lock"]) record.files[path] = hashFile(join(dir, path));
  put(dir, ".smithable/files.json", JSON.stringify(record));
  put(dir, "node_modules/demo/index.js", "");
  put(
    root,
    "bin/pnpm",
    `#!${process.execPath}\nif (process.argv[2] === ${JSON.stringify(failing)}) { process.stdout.write(${JSON.stringify(said)}); process.exit(1); }\n`,
  );
  chmodSync(join(root, "bin/pnpm"), 0o755);
  vi.stubEnv("PATH", `${join(root, "bin")}${delimiter}${process.env.PATH}`);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  save(dir);
  return dir;
}

test.each([
  ["committed", true],
  ["not yet committed", false],
])(
  "the printed way past a hand edit of a kit file works when it is %s",
  async (_name, committed) => {
    const dir = await oldApp();
    put(dir, KIT, `// Mine.\n${text(dir, KIT)}`);
    if (committed) save(dir);
    // Something else on its way, which the advice must leave alone.
    put(dir, "notes.txt", "staged by the person\n");
    git(dir, ["add", "notes.txt"]);
    const io = captureIo();
    expect(await generate(dir, io, { tools: false, force: false, upgrade: true })).toBe(1);
    const command = io.stderr.split("\n").find((line) => line.startsWith("  git add "));
    expect(command, io.stderr).toContain(`':(literal)${KIT}'`);
    execFileSync("sh", ["-c", command as string], { cwd: dir, stdio: "pipe" });
    expect(git(dir, ["status", "--porcelain"]).out).toBe("A  notes.txt");
    expect(git(dir, ["log", "-p", "--", KIT]).out).toContain("+// Mine.");
    git(dir, ["commit", "-q", "-m", "notes"]);
    const again = captureIo();
    expect(await upgrade(dir, again), again.stderr).toBe(0);
    expect(text(dir, KIT)).not.toContain("// Mine.");
  },
);

test("an edited start is written anew before the upgrade runs it, also when the record says it is Smithable's", async () => {
  const dir = await oldApp();
  const before = START.map((path) => text(dir, path));
  const record = readRecord(dir);
  for (const path of START) {
    put(dir, path, `// Mine.\n${text(dir, path)}`);
    record.files[path] = hashFile(join(dir, path));
  }
  put(dir, ".smithable/files.json", JSON.stringify(record));
  save(dir);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(START.map((path) => text(dir, path))).toEqual(before);
  const { files } = readRecord(dir);
  for (const path of START) expect(files[path], path).toBe(hashFile(join(dir, path)));
});

test("an undone update says it comes back, and another undo does not", async () => {
  const dir = await oldApp();
  expect(await upgrade(dir, captureIo())).toBe(0);
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain(BROUGHT_BACK);
  expect(await upgrade(dir, captureIo())).toBe(0);
  put(dir, "notes.txt", "a change of another kind\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: A note"]);
  const other = captureIo();
  expect(await undoLatest(dir, other), other.stderr).toBe(0);
  expect(other.stdout).not.toContain("brings the update back");
});

test("an app with an update waiting is started as it is, and told", async () => {
  const dir = await oldApp();
  const before = text(dir, KIT);
  const io = captureIo();
  expect(await prepareDevApp(dir, io, { asItIs: true }), io.stderr).toBe(0);
  expect(io.stdout).toContain("the app starts as it was last generated");
  expect(text(dir, KIT)).toBe(before);
});

test("a renamed field in the file is named to an upgrade, with the way", async () => {
  const dir = await oldApp();
  // Its newest migration, as an app that has run has one.
  const columns = Object.fromEntries(
    ["id", "name", "phone", "created_at", "updated_at"].map((name) => [
      name,
      { name, type: "text", autoincrement: name === "id" },
    ]),
  );
  put(dir, "drizzle/0000_start.sql", "");
  put(
    dir,
    "drizzle/meta/_journal.json",
    JSON.stringify({ entries: [{ idx: 0, tag: "0000_start" }] }),
  );
  put(
    dir,
    "drizzle/meta/0000_snapshot.json",
    JSON.stringify({ tables: { customers: { name: "customers", columns } } }),
  );
  put(dir, "smithable.yml", SPEC.replace("phone: string", "telephone: string"));
  save(dir);
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stderr).toContain("phone");
  expect(io.stderr).toContain("telephone");
  expect(io.stderr).toContain("renameField");
});

test("the silent update names the changed file, and the app's own lines of a failed check", async () => {
  const dir = await oldApp();
  put(dir, "notes.txt", "not committed\n");
  const dirty = captureIo();
  expect(await updateFirst(dir, dirty)).toBe(false);
  expect(dirty.stderr).toContain("notes.txt");
  const line = "src/custom/pages/home.tsx(3,1): error TS2304: Cannot find name 'gone'.";
  const broken = await oldApp({ failing: "typecheck", said: `${line}\n${"noise\n".repeat(3000)}` });
  const io = captureIo();
  expect(await updateFirst(broken, io)).toBe(false);
  expect(io.stderr).toContain("Your code in src/custom/");
  expect(io.stderr).toContain(line);
  expect(io.stderr).not.toContain("noise");
});
