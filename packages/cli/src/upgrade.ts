import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { STACK_PROFILE } from "@smithable/adapter-tanstack";
import { closedLists, conditionText, migrateSpec, type SpecIR } from "@smithable/core";
import { askReading, goBackFirst, stillAsked } from "./ask.js";
import { LEFT_NAMES, leftBehind, namesRecord } from "./carried-names.js";
import { copiesBehind } from "./copies.js";
import { databasePath, reopenDatabase } from "./database.js";
import { migrationConsequences, migrationKind, type SchemaSnapshot } from "./fixes.js";
import { generate, hash, projectProfile, readRecord } from "./generate.js";
import { changeRefusal, historyReady, ROUTE_TREE } from "./git.js";
import { hostedLevel } from "./hosted-level.js";
import { exec, type Io } from "./io.js";
import { endKept, KEPT_BRANCH, keepUpgrade, mendedCode, onKept } from "./kept-upgrade.js";
import { fixesSaid, fixesShown, type NewFixes, newFixes, opensSaid } from "./new-fixes.js";
import { ruleChanges, rulesSaid, ruleTexts, writeRules } from "./older-rules.js";
import type { GoBack } from "./op-flags.js";
import { pendingStops } from "./pending-first.js";
import { projectCommand } from "./project-command.js";
import { type ProjectWrites, withProjectWrites } from "./project-writes.js";
import { childOptions } from "./secrets.js";
import {
  applyToRecords,
  beginRecords,
  endRecords,
  lossDigest,
  runOnRecords,
  tryOnCopy,
  type UpgradeRecords,
} from "./upgrade-records.js";
import { loadSpec } from "./validate.js";
import { VERSION } from "./version.js";
import { installing, PACKAGE_INPUTS } from "./vite-cache.js";

/**
 * For a host whose person cannot start the app with a yes (Studio): the update is kept only with
 * its database change on the records. One that deletes or changes some, or lets visitors read more,
 * is offered first, with nothing kept, and made when it comes back with the digest of exactly that.
 */
export interface AskFirst {
  agreed?: string;
  offer: (digest: string, asks: { records?: string; reading?: string }) => void;
  /** An update that was not kept had put other packages in place: a running app has to start again. */
  onPackages?: () => void;
}

/**
 * `smithable upgrade [dir]` (ARCHITECTURE §14): moves the app to this Smithable's spec version
 * and stack profile through the normal change pipeline. It is kept only when the type check
 * and the tests pass; a contract that no longer fits the app's own code is reported, with
 * the places it breaks, and never fixed silently.
 */
export async function upgrade(
  dir: string,
  io: Io,
  goBack?: GoBack,
  askFirst?: AskFirst,
): Promise<number> {
  const back = await goBackFirst(dir, io, goBack);
  if (back !== true) return back;
  const asked = askFirst ? "" : await askReading(dir, io, goBack?.yes === true);
  if (typeof asked === "number") return asked;
  return projectCommand(dir, io, (root) => upgradeLocked(root, io, asked, askFirst));
}

async function upgradeLocked(
  dir: string,
  io: Io,
  asked: string,
  askFirst?: AskFirst,
): Promise<number> {
  if (!historyReady(dir, io)) return 1;
  const refused = changeRefusal(dir, "so the upgrade can be undone on its own");
  if (refused) {
    io.err(refused);
    return 1;
  }
  if (onKept(dir)) {
    io.err(
      `This is the kept upgrade (${KEPT_BRANCH}): mend src/custom/ here until pnpm typecheck and pnpm test pass, and commit. Then run smithable upgrade in the project itself. Nothing was changed.\n`,
    );
    return 1;
  }
  const news = newFixes(dir);
  if (!askFirst && !stillAsked(news, asked, io)) return 1;
  // What the database has yet to run goes first, as before any change made there.
  const stops = askFirst && pendingStops(dir);
  if (stops) {
    io.err(`${stops}\n`);
    return 1;
  }
  const records = beginRecords(dir);
  if (askFirst && !records.snapshot && existsSync(databasePath(dir))) {
    io.err(
      "A copy of your records could not be made first, so the update was not started. Nothing was changed. Try again.\n",
    );
    return 1;
  }
  let writes: ProjectWrites | undefined;
  const code = await withProjectWrites(dir, io, (own) => {
    writes = own;
    return upgradeFiles(dir, io, own, records, news, askFirst);
  });
  // The files went back; what they had installed goes back too, for the app that runs meanwhile
  // and the next start. The service's rebuild throws its folder away.
  if (
    code !== 0 &&
    (askFirst || !hostedLevel()) &&
    writes?.changedPaths().some((p) => PACKAGE_INPUTS.includes(p))
  ) {
    const args = ["install", "--frozen-lockfile", "--prefer-offline", "--silent"];
    if (existsSync(join(dir, "node_modules")) && installing(dir, () => exec("pnpm", args, dir)))
      io.err("The app's own packages could not be put back: run pnpm install.\n");
    askFirst?.onPackages?.();
  }
  // A running app that met the migration refused to start on it, and stays so until told.
  if (askFirst && code !== 0 && existsSync(join(dir, "src/db/index.ts"))) reopenDatabase(dir);
  endRecords(dir, io, records, { kept: code === 0, undone: writes?.undone === true });
  return code;
}

async function upgradeFiles(
  dir: string,
  io: Io,
  writes: ProjectWrites,
  records: UpgradeRecords,
  news: NewFixes,
  askFirst?: AskFirst,
): Promise<number> {
  const from = projectProfile(dir) ?? "unknown";
  // The person's own code as they mended it on the branch of an upgrade that failed before.
  const mended = mendedCode(dir);
  if (typeof mended === "string") {
    io.err(mended);
    return 1;
  }
  if (mended?.changes.length) writes.change(mended.changes);
  const specPath = join(dir, "smithable.yml");
  let migrated: ReturnType<typeof migrateSpec>;
  try {
    migrated = migrateSpec(readFileSync(specPath, "utf8"));
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
  if (migrated.applied.length) writes.change([{ path: specPath, data: migrated.text }]);
  // What the app has from a rule, said outright (docs/design/inference.md, uniqueness.md, actions.md):
  // a later change of roles never moves an index, and an app from before the rules of titles and
  // grants changed keeps the ones it had.
  const loaded = loadSpec(dir, io);
  if (loaded.ir) for (const line of newlyClosed(dir, loaded.ir)) io.out(`${line}\n`);
  const texts = ruleTexts(dir);
  const rules = writeRules(dir, texts, loaded);
  const ruled = ruleChanges(dir, texts, rules);
  if (ruled.length) writes.change(ruled);
  // The migrations the upgrade writes, for what they do to the build before it (fixes.ts).
  const drizzle = join(dir, "drizzle");
  const sqlFiles = () =>
    existsSync(drizzle) ? readdirSync(drizzle).filter((f) => f.endsWith(".sql")) : [];
  const before = new Set(sqlFiles());
  // What renames made before they carried the kit's rows left under the old names.
  const {
    sql: carried,
    names,
    unsure,
  } = loaded.ir ? leftBehind(dir, loaded.ir) : { sql: [], names: [], unsure: [] };
  if (unsure.length) io.err(`Renamed earlier: ${unsure.join(", ")}. ${LEFT_NAMES}\n`);
  const record = readRecord(dir);
  if (
    (await generate(dir, io, { tools: true, force: false, upgrade: true, writes, carried })) !== 0
  ) {
    io.err("Regenerating the upgraded app failed.\n");
    return 1;
  }
  // As the generator wrote them, before the app's own tests run.
  const { files: ours } = readRecord(dir);
  const written = sqlFiles()
    .filter((f) => !before.has(f))
    .map((f) => readFileSync(join(drizzle, f), "utf8"));
  for (const [what, args] of [
    ["type check", ["typecheck"]],
    ["tests", ["test"]],
  ] as const) {
    const run = spawnSync("pnpm", [...args], {
      ...childOptions(),
      cwd: dir,
      encoding: "utf8",
      maxBuffer: 1 << 26,
    });
    if (run.status !== 0) {
      const output = `${run.stdout}${run.stderr}`;
      const custom = customLines(output);
      const kept = custom.length && !hostedLevel() ? keepUpgrade(dir, writes) : undefined;
      io.err(
        `The ${what} fails after upgrading from ${from} to ${STACK_PROFILE.id}, so the upgrade could not be kept.\n` +
          (custom.length
            ? `The code in src/custom/ no longer fits what Smithable generates:\n${custom.map((l) => `  ${l.trim()}\n`).join("")}${kept ?? `Update that code for ${STACK_PROFILE.id}, commit it, and run smithable upgrade again.\n`}`
            : `${output.trim().split("\n").slice(-20).join("\n")}\n`),
      );
      return 1;
    }
  }
  if (!writes.changed) {
    io.out(`Already up to date (stack profile ${STACK_PROFILE.id}).\n`);
    return 0;
  }
  const migration = migrationKind(written, carried);
  const tried = migration === "none" ? { ran: false } : tryOnCopy(dir, io, records, ours, written);
  if (!tried) return 1;
  // What a destructive one loses, from drizzle-kit's snapshots before and after it (A 246).
  const consequences = migration === "destructive" ? schemaLosses(drizzle, before) : undefined;
  const behind = copiesBehind(dir, record, readRecord(dir))
    .map((line) => `${line}\n`)
    .join("");
  const own = mended?.names.length
    ? `Your mended code came along from ${KEPT_BRANCH}: ${mended.names.join(", ")}.\n`
    : "";
  const said = `${rulesSaid(rules)}${behind}${own}`;
  // Rows it changes, such as those that go by an earlier name, are more than an addition here.
  const adds = migrationKind(written) === "additive" ? written : undefined;
  let ranHere = false;
  const onRecords = askFirst && records.snapshot && migration !== "none";
  if (onRecords && !tried.ran) {
    io.err(
      "The update's database change could not be tried on a copy of your records, since the app's start was edited (src/db/index.ts or a file it uses). Nothing was changed. \"smithable upgrade\" in a terminal makes it without the trial.\n",
    );
    return 1;
  }
  // One question for all of it: what goes from the records, and what visitors may read from now on.
  const loss = tried.asks;
  const reading = opensSaid(news);
  const digest = [loss ? lossDigest(loss, written) : "", reading ? hash(reading) : ""]
    .filter(Boolean)
    .join("-");
  if (askFirst && digest && digest !== askFirst.agreed) {
    askFirst.offer(digest, {
      ...(loss ? { records: loss.says } : {}),
      ...(reading ? { reading } : {}),
    });
    io.err(
      `${loss ? `The update ${loss.says}. ` : ""}${reading ? `${reading} ` : ""}Nothing has changed yet.\n`,
    );
    return 1;
  }
  if (onRecords) {
    if (tried.asks || !adds) {
      const refused = runOnRecords(dir, records, tried.asks, written);
      if (refused) {
        io.err(`The update was not made. ${refused}\n`);
        return 1;
      }
      ranHere = true;
    }
  }
  records.named = migration !== "none";
  // The route tree as it is now: a preview that runs may have written it first, as in any change.
  const commit = writes.commit(
    `smithable: Upgrade to stack profile ${STACK_PROFILE.id}\n\n${said ? `${said}\n` : ""}${news.fixes.length ? `${fixesSaid(news)}\n` : ""}Smithable-Upgrade: ${JSON.stringify({ from, to: STACK_PROFILE.id, smithable: VERSION, spec: migrated.applied, titles: rules.titles, cards: rules.cards, unique: rules.scopes, grants: rules.grants, migration, ...namesRecord({ names, unsure }), ...(consequences ? { consequences } : {}), ...(news.opens.length ? { opens: news.opens.map((fix) => fix.id) } : {}) })}\n${migration !== "none" && records.snapshot ? `Smithable-Snapshot: ${records.id}\n` : ""}`,
    [ROUTE_TREE],
  );
  if (!commit.ok) {
    io.err(`Could not checkpoint the upgrade: ${commit.out}\n`);
    return 1;
  }
  const database =
    migration === "none"
      ? ""
      : ranHere
        ? "It ran on a copy of your records first, and your development database has it now.\n"
        : await applyToRecords(dir, io, records, adds, tried);
  io.out(
    `Upgraded from stack profile ${from} to ${STACK_PROFILE.id}; the type check and tests pass. Undo with: smithable undo\n${said}${
      names.length
        ? `Renamed earlier: ${names.join(", ")}. What the app keeps beside those records came along.\n`
        : ""
    }${
      migration === "none"
        ? ""
        : migration === "additive"
          ? "The database change only adds: the build before this one still runs on it.\n"
          : "The database change is not only additive: the build before this one may not run on it.\n"
    }${database}${endKept(dir, mended)}${fixesShown(news)}`,
  );
  return 0;
}

/** The app's own code is where a changed contract breaks: its lines of a check's output. */
export const customLines = (output: string): string[] =>
  output.split("\n").filter((l) => l.includes("src/custom/"));

/**
 * The lists this upgrade starts to close: `locked` on a list was valid and did nothing before
 * (docs/design/closed-lines.md §7), so its people have not met the rule. Nothing once the app has it.
 */
export function newlyClosed(dir: string, ir: SpecIR): string[] {
  if (existsSync(join(dir, "src/generated/closed.server.ts"))) return [];
  return closedLists(ir).map(
    ({ parent, list, child, when }) =>
      `New from this upgrade: while ${conditionText(when)}, the ${list.name} of ${parent.name} are closed (locked in smithable.yml). No ${child.name} is added to them, changed, moved or deleted then, by anyone. Tell those who do so today to open the ${parent.name} again first, or take the condition off the list.`,
  );
}

/**
 * The losses of the migrations the upgrade added: drizzle-kit's snapshot from before them against
 * the newest; none to say (undefined) when either is missing, so the service keeps it held.
 */
function schemaLosses(drizzle: string, before: Set<string>) {
  const meta = join(drizzle, "meta");
  if (!existsSync(meta)) return undefined;
  const snapshots = readdirSync(meta)
    .filter((f) => /^\d{4}_snapshot\.json$/.test(f))
    .sort();
  const kept = [...before].map((f) => f.slice(0, 4)).sort();
  const last = kept.at(-1);
  const old = last && snapshots.find((f) => f.startsWith(last));
  const newest = snapshots.at(-1);
  if (!old || !newest || old === newest) return undefined;
  const read = (f: string) => JSON.parse(readFileSync(join(meta, f), "utf8")) as SchemaSnapshot;
  // A snapshot that cannot be read: nothing to say, so the service keeps the update held.
  try {
    return migrationConsequences(read(old), read(newest));
  } catch {
    return undefined;
  }
}
