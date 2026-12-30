// An update tells the owner which fixes it brings and what they do themselves, and one that lets
// visitors read more records waits for a yes, whichever way the app is brought up to date.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { BETA } from "./beta.js";
import { run } from "./cli.js";
import { affects, allFixes, type Fix, readFix } from "./fixes.js";
import { generate, hashFile, readRecord } from "./generate.js";
import { git } from "./git.js";
import { engineRecord, runtimeDrift } from "./maintenance.js";
import { fixesShown, newFixes } from "./new-fixes.js";
import { runOperation } from "./op.js";
import type { Outcome } from "./op-flags.js";
import { recordDeployment, releaseReview } from "./release-review.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { updateRoute } from "./studio-routes-update.js";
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
  expect(io.stdout).toContain(
    "With this update visitors may read more records than before (Ticket).",
  );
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

/** "Update the app" of a Studio on the hosted service. */
async function pressed(dir: string, confirmationDigest?: string) {
  let answer: Record<string, unknown> = {};
  const restored = vi.fn(async () => {});
  await updateRoute(
    {
      dir,
      installed: () => "",
      restored,
      capture: async (work: (io: object) => Promise<number>) => {
        const io = captureIo();
        const code = await work(io);
        return { ok: code === 0, output: io.stdout + io.stderr };
      },
    } as unknown as StudioContext,
    {
      req: { method: "POST" },
      url: new URL("http://studio/api/update"),
      json: (value: Record<string, unknown>) => {
        answer = value;
        return true;
      },
      body: async () => ({ confirmationDigest }),
    } as unknown as Exchange,
  );
  return { answer, restored };
}
const standing = (dir: string) => [head(dir), git(dir, ["status", "--porcelain"]).out];

test("on the hosted service an edit asks what visitors may read, and Studio's yes brings the update", async () => {
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  const dir = await app(allBut(FIX), SHOWN);
  const before = standing(dir);
  const io = captureIo();
  const outcome: Outcome = {};
  expect(await edit(dir, io, outcome)).toBe(1);
  expect(outcome.updateNeeded).toBeUndefined();
  // A question, not a failure to report.
  expect(outcome.failed).toBeUndefined();
  const { digest, question } = outcome.updateAsks ?? { digest: "", question: "" };
  expect(question).toContain("visitors may read more records than before (Ticket)");
  expect(question).toContain(ACTION);
  expect(question).toContain("A published app changes only when you publish it again.");
  expect(`${io.stdout}${io.stderr}`).not.toContain("smithable upgrade");

  // Without the yes, or with another, it is asked, and nothing is written.
  for (const other of [undefined, "other"]) {
    const { answer, restored } = await pressed(dir, other);
    expect(answer).toMatchObject({ ok: false, confirmation: { digest, impact: question } });
    expect(answer.failed).toBeUndefined();
    expect(restored).not.toHaveBeenCalled();
  }
  expect(standing(dir)).toEqual(before);

  const { answer, restored } = await pressed(dir, digest);
  expect(answer).toMatchObject({ ok: true, runtime: { commit: head(dir) } });
  expect(restored).toHaveBeenCalledOnce();
  expect(git(dir, ["rev-parse", "HEAD^"]).out).toBe(before[0]);
  expect(message(dir)).toContain(TITLE);
  expect(message(dir)).toContain("Smithable-Runtime: ");
  const later: Outcome = {};
  expect(await edit(dir, io, later), io.stderr).toBe(0);
  expect(later.runtime).toBeUndefined();
});

test("a yes from before another change is asked again", async () => {
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  const dir = await app(allBut(FIX), SHOWN);
  const outcome: Outcome = {};
  await edit(dir, captureIo(), outcome);
  put(dir, "smithable.yml", spec().replace("name: Desk", "name: Help desk"));
  git(dir, ["commit", "-qam", "Another change"]);
  const before = standing(dir);
  const { answer } = await pressed(dir, outcome.updateAsks?.digest);
  expect(answer).toMatchObject({
    ok: false,
    confirmation: { impact: outcome.updateAsks?.question },
  });
  expect((answer.confirmation as { digest: string }).digest).not.toBe(outcome.updateAsks?.digest);
  expect(standing(dir)).toEqual(before);
});

test("an app that its yes would not help is asked nothing on the hosted service", async () => {
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  // Its database changes with the update too.
  const dir = await app(allBut(FIX), SHOWN);
  put(
    dir,
    "src/db/schema.ts",
    `${text(dir, "src/db/schema.ts")}// as an earlier engine wrote it\n`,
  );
  const record = readRecord(dir);
  record.files["src/db/schema.ts"] = hashFile(join(dir, "src/db/schema.ts"));
  put(dir, ".smithable/files.json", JSON.stringify(record));
  git(dir, ["commit", "-qam", "An older app"]);
  // Its own code no longer passes the checks.
  const own = await app(allBut(FIX), SHOWN);
  put(
    dirname(own),
    "bin/pnpm",
    `#!${process.execPath}\nif (process.argv.includes("typecheck")) process.exit(1);\n`,
  );
  for (const [at, needed] of [
    [own, undefined],
    [dir, true],
  ] as const) {
    if (at === dir) put(dirname(own), "bin/pnpm", `#!${process.execPath}\n`);
    const before = standing(at);
    const outcome: Outcome = {};
    expect(await edit(at, captureIo(), outcome)).not.toBe(0);
    expect([outcome.updateAsks, outcome.updateNeeded]).toEqual([undefined, needed]);
    const { answer } = await pressed(at);
    expect(answer).toMatchObject({ ok: false, failed: true });
    expect(answer.confirmation).toBeUndefined();
    expect(standing(at)).toEqual(before);
  }
});

/** The app as an update leaves it: its lock lists every fix. */
const updated = (dir: string) => {
  const lock = JSON.parse(text(dir, "smithable.lock"));
  put(dir, "smithable.lock", JSON.stringify({ ...lock, fixes: allFixes().map((fix) => fix.id) }));
  git(dir, ["commit", "-qam", "Updated"]);
};
const UNTOLD = "The published app does not tell whether it has this already.";

test("the release review tells whoever publishes that visitors will read more, the rules unchanged", async () => {
  const dir = await app(allBut(FIX), SHOWN);
  expect(releaseReview(dir).opens).toBeUndefined();
  recordDeployment(dir);
  expect(releaseReview(dir).opens).toBeUndefined();
  updated(dir);
  const review = releaseReview(dir);
  expect(review.opens).toContain(
    "visitors may read more records than in the published app (Ticket)",
  );
  expect(review.opens).toContain(ACTION);
  expect(review.opens).not.toContain(UNTOLD);
  expect(review.accessUnchanged).toBe(true);
  // Published with it: said no more.
  recordDeployment(dir);
  expect(releaseReview(dir).opens).toBeUndefined();

  // Published from before the lock listed the fixes: it may be so.
  const older = await app(undefined, SHOWN);
  recordDeployment(older);
  updated(older);
  expect(releaseReview(older).opens).toContain(UNTOLD);

  // No rule that the fix reads in another way.
  const none = await app(allBut(FIX), "Ticket");
  recordDeployment(none);
  updated(none);
  expect(releaseReview(none).opens).toBeUndefined();
});

test("a hosted app's review goes by the version the service says is live, whatever is under review", async () => {
  const dir = await app(allBut(FIX), SHOWN);
  const before = head(dir);
  updated(dir);
  const opens = (release: object) => {
    put(
      dir,
      BETA,
      JSON.stringify({
        release: {
          url: "https://smithable.test/projects/p1/release",
          reviewed: null,
          staging: "locked",
          production: "locked",
          ...release,
        },
      }),
    );
    return releaseReview(dir, { hosted: true }).opens;
  };
  expect(opens({ live: before })).toContain("(Ticket)");
  expect(opens({ live: before, reviewed: head(dir), staging: "todo" })).toContain("(Ticket)");
  expect(opens({ live: head(dir) })).toBeUndefined();
  // Never published: nobody reads anything yet.
  expect(opens({})).toBeUndefined();
  // A service that does not say which is live says it of the reviewed version.
  expect(opens({ reviewed: before, staging: "confirmed", production: "live" })).toContain(
    "(Ticket)",
  );
  // A version that is not in the project's history tells nothing.
  expect(opens({ live: "0".repeat(40) })).toContain(UNTOLD);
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
