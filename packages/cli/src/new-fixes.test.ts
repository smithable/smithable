// An update tells the owner which fixes it brings and what they do themselves, and one that lets
// visitors read more records waits for a yes, whichever way the app is brought up to date.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { affects, allFixes, type Fix, readFix } from "./fixes.js";
import { generate, hashFile, readRecord } from "./generate.js";
import { git } from "./git.js";
import { engineRecord, runtimeDrift } from "./maintenance.js";
import { fixesShown, newFixes } from "./new-fixes.js";
import { runOperation } from "./op.js";
import type { Outcome } from "./op-flags.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";
import { type AskFirst, upgrade } from "./upgrade.js";

const FIX = "conditions-empty-is-no";
const TITLE = "A yes/no field left empty counted as no in an app's buttons and forms";
const ACTION = "look through the records where that field is empty";
const UNSURE = "The app does not tell which fixes it had";
const spec = (hidden = "bool") => `smithable: 0.1
app: { name: Desk }
models:
  Ticket:
    fields: { subject: string!, hidden: ${hidden} }
pages:
  tickets: { crud: Ticket }
`;
const auth = (read: string) => `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
public: { read: [${read}] }
`;
const SHOWN = "Ticket: { where: { hidden: false } }";

afterEach(() => vi.unstubAllEnvs());

const text = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const put = (dir: string, path: string, data: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), data);
};
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const message = (dir: string, at = "HEAD") => git(dir, ["log", "-1", "--format=%B", at]).out;

/** An app of today but for its lock: from before it told anything of the engine (undefined), or with these fixes. */
async function app(fixes: string[] | undefined, read = "", model = spec()): Promise<string> {
  const root = tempDir("smithable-new-fixes-");
  const dir = join(root, "app");
  put(dir, "smithable.yml", model);
  put(dir, "smithable.auth.yml", auth(read));
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  const {
    fixes: _,
    kitRevision,
    generatorRevision,
    ...lock
  } = JSON.parse(text(dir, "smithable.lock"));
  const was = fixes ? { ...lock, kitRevision, generatorRevision, fixes } : lock;
  put(dir, "smithable.lock", JSON.stringify(was));
  const record = readRecord(dir);
  record.files["smithable.lock"] = hashFile(join(dir, "smithable.lock"));
  put(dir, ".smithable/files.json", JSON.stringify(record));
  put(dir, "node_modules/demo/index.js", "");
  put(root, "bin/pnpm", `#!${process.execPath}\n`);
  chmodSync(join(root, "bin/pnpm"), 0o755);
  vi.stubEnv("PATH", `${join(root, "bin")}${delimiter}${process.env.PATH}`);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  git(dir, ["add", "-A"]);
  expect(git(dir, ["commit", "-q", "-m", "An app"]).ok).toBe(true);
  return dir;
}
const allBut = (...ids: string[]) => engineRecord.fixes.filter((id) => !ids.includes(id));
const edit = (dir: string, io: ReturnType<typeof captureIo>, outcome: Outcome = {}) =>
  runOperation(dir, io, "setApp", { description: "Help" }, { yes: true, outcome });

test("an upgrade that lets visitors read more says so and waits for a yes, with nothing written", async () => {
  const dir = await app(undefined, SHOWN);
  const before = head(dir);
  const io = captureIo();
  expect(await upgrade(dir, io)).toBe(1);
  expect(io.stdout).toContain("With this update visitors may read more records than before.");
  expect(io.stdout).toContain(ACTION);
  expect(io.stdout).toContain("The app does not tell whether it has this already.");
  expect(io.stderr).toContain("--yes");
  expect([head(dir), git(dir, ["status", "--porcelain"]).out]).toEqual([before, ""]);

  const agreed = captureIo();
  expect(await upgrade(dir, agreed, { yes: true }), agreed.stderr).toBe(0);
  for (const said of [TITLE, ACTION, UNSURE]) expect(message(dir)).toContain(said);
  expect(agreed.stdout).toContain(ACTION);
  expect(message(dir)).toContain(`"opens":["${FIX}"]`);
  expect(JSON.parse(text(dir, "smithable.lock")).fixes).toEqual(engineRecord.fixes);

  // An app of today names none and asks nothing.
  const later = captureIo();
  expect(await upgrade(dir, later), later.stderr).toBe(0);
  expect(later.stdout).toContain("Already up to date");
  expect(later.stdout).not.toContain("Fixes in this update");
  // Undone, it is an app from before again.
  expect(await undoLatest(dir, later), later.stderr).toBe(0);
  expect(newFixes(dir).opens.map((fix) => fix.id)).toEqual([FIX]);
});

test("an edit of an app whose lock tells nothing of its engine stops there too", async () => {
  const dir = await app(undefined, SHOWN);
  expect(runtimeDrift(dir).differences).toContain("fixes");
  const before = head(dir);
  const io = captureIo();
  expect(await edit(dir, io)).not.toBe(0);
  expect(io.stderr).toContain(ACTION);
  expect([head(dir), git(dir, ["status", "--porcelain"]).out]).toEqual([before, ""]);
});

test("an edit does not bring such a fix along: it stops and names the upgrade", async () => {
  const dir = await app(allBut(FIX), SHOWN);
  expect(runtimeDrift(dir).differences).toEqual(["fixes"]);
  const before = head(dir);
  const io = captureIo();
  const outcome: Outcome = {};
  expect(await edit(dir, io, outcome)).not.toBe(0);
  expect(io.stderr).toContain(ACTION);
  expect(io.stderr).toContain('Run "smithable upgrade"');
  // This app does tell: it has it not.
  expect(io.stderr).not.toContain("does not tell");
  expect(outcome.updateNeeded).toBe(true);
  expect([head(dir), git(dir, ["status", "--porcelain"]).out]).toEqual([before, ""]);

  expect(await upgrade(dir, io, { yes: true }), io.stderr).toBe(0);
  const later = captureIo();
  expect(await edit(dir, later), later.stderr).toBe(0);
  expect(later.stdout).not.toContain("Fixes in this update");
});

test("an edit names the fixes that are new to the app, in the update's own commit", async () => {
  // Nobody reads more here: visitors read none of it.
  const dir = await app(allBut(FIX));
  const io = captureIo();
  expect(await edit(dir, io), io.stderr).toBe(0);
  const update = message(dir, "HEAD^");
  for (const said of [io.stdout, update]) {
    expect(said).toContain(`Fixes in this update:\n- ${TITLE}`);
    expect(said).toContain("For you to do:\n- If visitors may read");
    expect(said).not.toContain(UNSURE);
  }
  expect(update.match(/^- /gm)).toHaveLength(2);
  expect(message(dir)).not.toContain("Fixes in this update");
});

test("Studio is asked with what visitors may read, and its yes is to exactly that", async () => {
  const dir = await app(allBut(FIX), SHOWN);
  const before = head(dir);
  const offers: Parameters<AskFirst["offer"]>[] = [];
  const offer: AskFirst["offer"] = (...asked) => offers.push(asked);
  const io = captureIo();
  expect(await upgrade(dir, io, { cutOffApart: true }, { offer })).toBe(1);
  expect(offers).toHaveLength(1);
  const [digest, asks] = offers[0] ?? ["", {}];
  expect(asks.reading).toContain(ACTION);
  expect(asks.records).toBeUndefined();
  expect([head(dir), git(dir, ["status", "--porcelain"]).out]).toEqual([before, ""]);
  expect(await upgrade(dir, io, { cutOffApart: true }, { offer, agreed: "other" })).toBe(1);
  expect(await upgrade(dir, io, { cutOffApart: true }, { offer, agreed: digest }), io.stderr).toBe(
    0,
  );
  expect(offers).toHaveLength(2);
});

test("only a condition that an empty field newly fits lets visitors read more", async () => {
  const opens = async (read: string, model?: string) =>
    newFixes(await app(allBut(FIX), read, model)).opens.length;
  expect(await opens(SHOWN)).toBe(1);
  expect(await opens("Ticket")).toBe(0);
  expect(await opens("Ticket: { where: { hidden: true } }")).toBe(0);
  // One that is always filled in was never left out.
  expect(await opens(SHOWN, spec("bool!"))).toBe(0);
});

test("affected says yes before the update and already in after it", async () => {
  const dir = await app(allBut(FIX));
  const asked = async (...flags: string[]) => {
    const io = captureIo();
    expect(await run(["affected", FIX, ...flags, "--dir", dir], io), io.stderr).toBe(0);
    return io.stdout;
  };
  expect(await asked()).toMatch(/^yes: /);
  const io = captureIo();
  expect(await upgrade(dir, io), io.stderr).toBe(0);
  expect(await asked()).toBe("already in: The app was last generated with this fix.\n");
  // For a program that asks whether the app needs an update, that is a no.
  expect(JSON.parse(await asked("--json"))).toEqual({
    fix: FIX,
    answer: "no",
    alreadyIn: true,
    reason: "The app was last generated with this fix.",
  });
  // What the app has none of is still a plain no.
  const none = allFixes().find((fix) => affects(dir, fix).answer === "no") as Fix;
  const plain = captureIo();
  expect(await run(["affected", none.id, "--dir", dir], plain)).toBe(0);
  expect(plain.stdout).toMatch(/^no: /);
});

test("the most severe come first, and a long list is cut for the reader but not in the commit", () => {
  const fix = (id: string, severity: Fix["severity"]): Fix => ({
    id,
    title: `Title ${id}.`,
    severity,
    exposure: "none",
    introduced: "unknown",
    affects: { features: ["any"] },
    migration: "none",
  });
  const dir = tempDir("smithable-new-fixes-list-");
  put(dir, "smithable.yml", spec());
  put(dir, "smithable.auth.yml", auth(""));
  const many = Array.from({ length: 12 }, (_, i) => fix(`n${i}`, "fix"));
  const news = newFixes(dir, [...many, fix("first", "security")]);
  expect(news.fixes[0]?.id).toBe("first");
  expect(fixesShown(news).split("\n").slice(1, 2)).toEqual(["- Title first."]);
  expect(fixesShown(news)).toContain("- and 3 more");
});

test("a fix that opens reading says which records, by features this engine knows", () => {
  const base =
    "id: x\ntitle: T.\nseverity: fix\nexposure: none\nintroduced: unknown\naffects:\n  features: [any]\nmigration: none\n";
  expect(readFix("x.yml", `${base}opens: [read:empty-no]\n`)).toEqual({
    errors: ['x.yml: "opens" needs an "owner_action" that says which records'],
  });
  expect(readFix("x.yml", `${base}owner_action: Look.\nopens: [read:all]\n`)).toEqual({
    errors: ['x.yml: "opens" is a list of features, or left out when nobody reads more'],
  });
  expect(readFix("x.yml", `${base}owner_action: Look.\nopens: [read:empty-no]\n`)).toMatchObject({
    fix: { opens: ["read:empty-no"] },
  });
});
