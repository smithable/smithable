// An app made before the rules of titles and grants changed keeps both, whichever way it is brought
// up to date, and is told; any other app's own files stay as they are.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { generate, hashFile, readRecord } from "./generate.js";
import { git } from "./git.js";
import { runtimeDrift } from "./maintenance.js";
import { runOperation } from "./op.js";
import { projectRevision } from "./project-revision.js";
import { runtimeContinues, updateFirst } from "./runtime-preflight.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange, undoLatest } from "./undo.js";
import { upgrade } from "./upgrade.js";

const SPEC = `smithable: 0.1
app: { name: Desk }
models:
  Customer:
    fields: { company: string!, contactName: string }
  Ticket:
    fields: { subject: string!, status: open | closed }
actions:
  close: { on: Ticket, set: { status: closed } }
pages:
  customers: { crud: Customer }
  tickets: { crud: Ticket, actions: [close] }
`;
const AUTH = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
roles:
  admin: all
  helper: { pages: all, actions: all }
defaultRole: helper
`;
const BEFORE = "2026-10-02T12:00:00+03:00";
const AFTER = "2026-11-02T12:00:00+02:00";

type Captured = ReturnType<typeof captureIo>;

afterEach(() => vi.unstubAllEnvs());

const text = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const put = (dir: string, path: string, data: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), data);
};
const authored = (dir: string) => [text(dir, "smithable.yml"), text(dir, "smithable.auth.yml")];

/** An app saved on a day, its lock without what later engines write in it unless `today`. */
async function app(day: string, today = false, spec = SPEC): Promise<string> {
  const root = tempDir("smithable-older-rules-");
  const dir = join(root, "app");
  put(dir, "smithable.yml", spec);
  put(dir, "smithable.auth.yml", AUTH);
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  if (!today) {
    const { smithable, spec, adapter, stackProfile } = JSON.parse(text(dir, "smithable.lock"));
    put(dir, "smithable.lock", JSON.stringify({ smithable, spec, adapter, stackProfile }));
    const record = readRecord(dir);
    record.files["smithable.lock"] = hashFile(join(dir, "smithable.lock"));
    put(dir, ".smithable/files.json", JSON.stringify(record));
  }
  put(dir, "node_modules/demo/index.js", "");
  put(root, "bin/pnpm", `#!${process.execPath}\n`);
  chmodSync(join(root, "bin/pnpm"), 0o755);
  vi.stubEnv("PATH", `${join(root, "bin")}${delimiter}${process.env.PATH}`);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["add", "-A"]);
  expect(git(dir, ["commit", "-q", "-m", "An app", "--date", day]).ok).toBe(true);
  return dir;
}

const KEPT = [
  SPEC.replace("contactName: string }\n", "contactName: string }\n    namedBy: contactName\n"),
  AUTH.replace("{ pages: all, actions: all }", "{ pages: all }"),
];
const SAID =
  "Written out as the app had it from a rule: smithable.yml: Customer: namedBy contactName. smithable.auth.yml: helper: actions none.";

test("an upgrade writes out the title and the grants of an app from before, once, and says so", async () => {
  const dir = await app(BEFORE);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain(SAID);
  expect(authored(dir)).toEqual(KEPT);
  // Undone and done again: the app is as old as it was.
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(authored(dir)).toEqual([SPEC, AUTH]);
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(authored(dir)).toEqual(KEPT);
  // From here the app is made by today's rules: what is said after them is meant.
  put(dir, "smithable.yml", SPEC);
  put(dir, "smithable.auth.yml", AUTH);
  git(dir, ["commit", "-qam", "By today's rules"]);
  const later = captureIo();
  expect(await upgrade(dir, later), later.stderr).toBe(0);
  expect(authored(dir)).toEqual([SPEC, AUTH]);
  expect(later.stdout).not.toContain("Written out");
});

test("an upgrade leaves the files of an app made by today's rules as they are, byte for byte", async () => {
  const dir = await app(BEFORE, true);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("Already up to date");
  expect(authored(dir)).toEqual([SPEC, AUTH]);
});

/** An app whose cards had a text by its name, which today's rule leaves out: it may be empty. */
const CARDS = SPEC.replace("company: string!,", "company: string!, summary: text,");
const CARDS_SAID = "smithable.ux.yml: customers: text summary.";

/** The app with a lock from after the titles' rule and before the cards'. */
async function beforeCards(): Promise<string> {
  const dir = await app(AFTER, true, CARDS);
  const { rules, ...lock } = JSON.parse(text(dir, "smithable.lock"));
  expect(rules).toBeTypeOf("number");
  put(dir, "smithable.lock", `${JSON.stringify(lock, null, 2)}\n`);
  const record = readRecord(dir);
  record.files["smithable.lock"] = hashFile(join(dir, "smithable.lock"));
  put(dir, ".smithable/files.json", JSON.stringify(record));
  git(dir, ["add", "-A"]);
  expect(git(dir, ["commit", "-q", "-m", "By an engine from before"]).ok).toBe(true);
  return dir;
}

test.each([
  ["an upgrade", (dir: string, io: Captured) => upgrade(dir, io), "HEAD"],
  [
    "an edit",
    (dir: string, io: Captured) =>
      runOperation(dir, io, "setApp", { description: "Help" }, { yes: true }),
    "HEAD^",
  ],
])("%s writes out the text its cards had by a field's name, once (T5736)", async (_, bring, at) => {
  const dir = await beforeCards();
  const base = projectRevision(dir);
  expect(runtimeDrift(dir).differences).toEqual(["rules version"]);
  const io = captureIo();
  expect(await bring(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain(CARDS_SAID);
  expect(git(dir, ["log", "-1", "--format=%B", at]).out).toContain(CARDS_SAID);
  expect(git(dir, ["show", `${at}:smithable.ux.yml`]).out).toBe(
    "smithableUx: 0.1\npages:\n  customers:\n    table:\n      text: summary",
  );
  expect(runtimeDrift(dir).differences).toEqual([]);
  expect(projectRevision(dir)).not.toBe(base);
  // Taken out by the owner, it stays out.
  put(dir, "smithable.ux.yml", "smithableUx: 0.1\n");
  git(dir, ["commit", "-qam", "No text on the cards"]);
  const later = captureIo();
  expect(await upgrade(dir, later), later.stderr).toBe(0);
  expect(later.stdout).not.toContain("Written out");
  expect(text(dir, "smithable.ux.yml")).toBe("smithableUx: 0.1\n");
});

test("a request made before an update that made the ux file goes on after it (T5736)", async () => {
  const dir = await beforeCards();
  const base = projectRevision(dir);
  const io = captureIo();
  expect(await updateFirst(dir, io), io.stderr).toBe(true);
  expect(text(dir, "smithable.ux.yml")).toContain("text: summary");
  expect(runtimeContinues(dir, base)).toBe(true);
});

test("an app made by today's rules is given no text it never showed (T5736)", async () => {
  const dir = await app(AFTER, true, CARDS);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(io.stdout).toContain("Already up to date");
  expect(git(dir, ["ls-files", "smithable.ux.yml"]).out).toBe("");
});

const UNTOLD = [
  "Written out as the app had it from a rule: smithable.auth.yml: helper: actions none.",
  "This is said once.",
  "If helper may run every action, write actions: all there again in smithable.auth.yml: it stays from now on.",
  "Not changed: Customer: namedBy contactName.",
];

test.each([
  ["an upgrade", (dir: string, io: Captured) => upgrade(dir, io), "HEAD"],
  [
    "an edit",
    (dir: string, io: Captured) =>
      runOperation(dir, io, "setApp", { description: "Help" }, { yes: true }),
    "HEAD^",
  ],
])(
  "%s of an app that does not tell its age keeps the narrower rights, names the titles and says both once",
  async (_, bring, at) => {
    const dir = await app(AFTER);
    const io = captureIo();
    expect(await bring(dir, io), io.stderr).toBe(0);
    const history = git(dir, ["log", "-1", "--format=%B", at]).out;
    for (const line of UNTOLD) {
      expect(io.stdout).toContain(line);
      expect(history).toContain(line);
    }
    expect(text(dir, "smithable.yml")).not.toContain("namedBy");
    expect(text(dir, "smithable.auth.yml")).toBe(KEPT[1]);
    // The owner's own word after it stands, whichever way the app is brought on.
    put(dir, "smithable.auth.yml", AUTH);
    git(dir, ["commit", "-qam", "The helper may run every action"]);
    for (const next of [
      (later: Captured) => upgrade(dir, later),
      (later: Captured) =>
        runOperation(dir, later, "setApp", { description: "Help and more" }, { yes: true }),
    ]) {
      const later = captureIo();
      expect(await next(later), later.stderr).toBe(0);
      expect(later.stdout).not.toContain("said once");
      expect(text(dir, "smithable.auth.yml")).toBe(AUTH);
    }
  },
);

test("an edit of an app from before writes the same first, in the update's own commit", async () => {
  const dir = await app(BEFORE);
  expect(runtimeDrift(dir).differences).toEqual(["fixes", "rules version"]);
  const io = captureIo();
  expect(
    await runOperation(dir, io, "setApp", { name: "Help desk" }, { yes: true }),
    io.stderr,
  ).toBe(0);
  expect(io.stdout).toContain(SAID);
  const update = git(dir, ["show", "HEAD^:smithable.yml"]).out;
  expect([`${update}\n`, text(dir, "smithable.auth.yml")]).toEqual(KEPT);
  expect(text(dir, "smithable.yml")).toBe(KEPT[0]?.replace("name: Desk", "name: Help desk"));
  expect(git(dir, ["log", "-1", "--format=%B", "HEAD^"]).out).toContain(SAID);
  expect(runtimeDrift(dir).differences).toEqual([]);
});

test("a whole file written before the update does not take out what the update wrote", async () => {
  const dir = await app(BEFORE);
  const io = captureIo();
  const edited = { text: SPEC.replace("name: Desk", "name: Help desk") };
  expect(await runOperation(dir, io, "editSpec", edited, { yes: true })).toBe(1);
  expect(io.stderr).toContain("reload, then make it again");
  expect(authored(dir)).toEqual(KEPT);
});

test("a request made before the update goes on after it, and not when a file was changed since", async () => {
  const dir = await app(BEFORE);
  const base = projectRevision(dir);
  const io = captureIo();
  expect(await updateFirst(dir, io), io.stderr).toBe(true);
  expect(authored(dir)).toEqual(KEPT);
  expect(runtimeContinues(dir, base)).toBe(true);
  // A whole file from before is refused again when the same request is sent once more.
  const whole = { yes: true, expectedRevision: base };
  expect(await runOperation(dir, io, "editSpec", { text: SPEC }, whole)).toBe(1);
  expect(authored(dir)).toEqual(KEPT);
  put(dir, "smithable.auth.yml", AUTH);
  expect(runtimeContinues(dir, base)).toBe(false);
});

test("an earlier change taken back does not take out what the update wrote, and goes through when asked again", async () => {
  const dir = await app(BEFORE);
  const save = (subject: string) => {
    git(dir, ["add", "-A"]);
    const said = `smithable: ${subject}\n\nSmithable-Snapshot: none`;
    expect(git(dir, ["commit", "-q", "-m", said, "--date", BEFORE]).ok).toBe(true);
    return git(dir, ["rev-parse", "HEAD"]).out;
  };
  const described = (spec = SPEC) => spec.replace("name: Desk", "name: Desk, description: Help");
  put(dir, "smithable.yml", described());
  const change = save("Describe the app");
  put(dir, "smithable.content.yml", "smithableContent: 0.1\n");
  save("Texts");
  const io = captureIo();
  expect(await undoChange(dir, io, change, { yes: true })).toBe(1);
  expect(io.stderr).toContain("reload, then make it again");
  expect(text(dir, "smithable.yml")).toBe(described(KEPT[0]));
  const again = captureIo();
  expect(await undoChange(dir, again, change, { yes: true }), again.stderr).toBe(0);
  expect(authored(dir)).toEqual(KEPT);
});
