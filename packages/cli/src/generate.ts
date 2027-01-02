import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  type ColumnConversion,
  type ColumnFill,
  changeLines,
  convertColumns,
  copyKeptColumns,
  customPageSource,
  dropTakenColumn,
  dropTakenTablesSql,
  emptyTrashSql,
  fillColumns,
  generateApp,
  inTurn,
  RELEASE_AGE_EXCEPTIONS,
  RELEASE_EXCLUSIONS,
  RELEASE_POLICY,
  rebuiltFor,
  renameColumnSql,
  renameInSnapshot,
  renameModelInSnapshot,
  renameModelSql,
  STACK_PROFILE,
  trashKinds,
  wholeReferences,
} from "@smithable/adapter-tanstack";
import { type AuthIR, type SpecIR, YamlEditor } from "@smithable/core";
import { cardFiles, isOldAppCard } from "./card.js";
import { installing as installBecause } from "./change-timing.js";
import { linesLacking, ownFile } from "./copies.js";
import { CUSTOM_CODE, customCodeText, customKitImports, customOutside } from "./custom-code.js";
import { addedByHand, reopenDatabase } from "./database.js";
import { readGenerationLock, recordedStackPins, stackPinsNotice } from "./generation-lock.js";
import { handEdits, keepsPayments } from "./hand-edits.js";
import { type Agreed, RECORDS_CHANGED } from "./held-records.js";
import { exec, execQuiet, type Io, lap, note, tool } from "./io.js";
import { looseColumns } from "./loose-columns.js";
import { engineRecord, runtimeUpgradeInstruction } from "./maintenance.js";
import { otherData, startApp } from "./pending-first.js";
import { taggedContent } from "./picture-style.js";
import { contextFacts } from "./privacy-review.js";
import { projectCommand } from "./project-command.js";
import { stepsFor } from "./project-worker.js";
import type { ProjectWrites } from "./project-writes.js";
import { publishLosses } from "./publish-drops.js";
import { REPEATED_MIGRATIONS } from "./repeated-migrations.js";
import { readTreeText, treeText } from "./secrets.js";
import {
  keyOf,
  nothingSql,
  projectMigrations,
  sayTakenBack,
  tablesAt,
  takesBackLine,
} from "./taken-back.js";
import { valueSql } from "./tool-steps.js";
import {
  changeTree,
  copyCoderPackages,
  removeTree,
  type TreeChange,
  writeTreeFile,
} from "./tree-files.js";
import { loadSpec } from "./validate.js";
import { installing } from "./vite-cache.js";

const RECORD = ".smithable/files.json";
/** A line stands alone in these, so what one lacks can be said line by line. */
const IGNORE_FILES = new Set([".gitignore", ".dockerignore"]);
// These stubs import a per-concept generated contract. Incoming stubs use the
// app's database and shared kit; custom pages and sections use shared props.
const CONTRACT_STUB = /^src\/custom\/(actions|queries)\/[a-z][a-z0-9-]*\.ts$/;

interface FileRecord {
  /** Smithable-owned files and the hash of what Smithable last wrote. */
  files: Record<string, string>;
  /** Stubs actually created by the generator and their original content hashes. */
  contractStubs?: Record<string, string>;
  /** Customized pages: each copy's file and the hash of the page Smithable would write there now. */
  copies?: Record<string, string>;
}

export interface GenerateFlags {
  /** Files to include in a caller's scoped checkpoint. */
  writes?: ProjectWrites;
  /** Install dependencies and run the app's own generators (migrations, route tree). */
  tools: boolean;
  /** Overwrite hand-edited Smithable-owned files. */
  force: boolean;
  /** Hand-edited files that may be overwritten anyway, because their edit moved elsewhere. */
  overwrite?: string[];
  /** Hand-edited files left as they are, and still recorded as edited: their edit moves next. */
  keep?: string[];
  /** How to create the migration; operations know about renames and apply it right away. */
  migration?: MigrationPlan;
  /**
   * Asked once the versions are chosen (pnpm-lock.yaml) and before anything is downloaded: false
   * installs nothing. What is installed then is that lockfile, as it is.
   */
  mayInstall?: () => boolean;
  /** Move the app to this Smithable's stack profile (`smithable upgrade`, which checks it). */
  upgrade?: boolean;
  /** Statements for a migration of their own, before what the schema needs (carried-names.ts). */
  carried?: string[];
  /**
   * The packages are in place already and are not this project's to install: its node_modules
   * is a link to another project's with the same packages (an app made beside the one it will
   * replace, replace.ts).
   */
  installed?: boolean;
  /**
   * Run only the tools whose inputs changed (an operation): each one starts a process, which
   * costs 1 to 2 s in a sandboxed hosted workspace.
   */
  onlyChanged?: boolean;
}

/** The stack profile the project was last generated with, from smithable.lock. */
export function projectProfile(dir: string): string | undefined {
  const profile = readGenerationLock(dir)?.stackProfile;
  return typeof profile === "string" ? profile : undefined;
}

export interface MigrationPlan {
  /** Name for the migration file, e.g. add_field_phone_to_customer. */
  name: string;
  /** Stored fields to rename; `reference` for a reference column (customer_id). */
  renames: { model: string; from: string; to: string; reference: boolean }[];
  /** Models renamed: their tables are renamed, with the kit's tables beside them. */
  models?: { from: string; to: string }[];
  /** A choice field's values that go, and what the records holding them get ("" clears). */
  values?: { model: string; field: string; from: string; to: string }[];
  /** An undo's required columns, and what records without a value get (fillColumns). */
  fill?: ColumnFill[];
  /** The fields that change type, and what their values become (convert-fields.ts). */
  converts?: ColumnConversion[];
  /** The kinds of record after the change, for a trash that goes (trash-off.ts). */
  kinds?: Record<string, string[]>;
  /** An undo's: the migrations of the change it takes back (taken-back.ts). */
  takesBack?: string[];
  /** Apply the migration to the dev database now. */
  apply: boolean;
  /** Run a change and its undo as well, which are else not run: a trial on real records. */
  trial?: boolean;
  /** How many migrations the project had when what waited was run (pending-first.ts): no more come with this one. */
  before?: number;
  /** Existing migrations verified on both databases when an undo intentionally restores a snapshot. */
  replay?: { from: number; hashes: string[] };
  /** Set by the tools: the change's own migrations as they were written, after the `from` before them. */
  listed?: { from: number; hashes: string[] };
  /** Set by the tools: the migration was applied to the dev database, that failed, or `agreed` no longer held. */
  outcome?: "applied" | "failed" | "stale";
  /**
   * The records the yes was given for. The migration is then listed, compared with them and applied in
   * one step that neither the app's start nor a save can come between, or it is not made at all.
   */
  agreed?: Agreed;
  /**
   * Set by the tools when the refusal is that the applied list has its end twice
   * (repeated-migrations.ts): how many migrations the journal had before this change.
   */
  repeated?: number;
}

/** The files the generator writes for the app as it is now. */
export function appFiles(
  dir: string,
  loaded: Omit<ReturnType<typeof loadSpec>, "path" | "ir" | "auth"> & { ir: SpecIR; auth: AuthIR },
  packages: Record<string, string>,
) {
  const { ir, auth, content, ux, themes, drawings, plugins, samples, people } = loaded;
  const contextPath = join(dir, "smithable.context.yml");
  const contextText = existsSync(contextPath) ? treeText(contextPath) : undefined;
  return generateApp(ir, {
    ...engineRecord,
    // The same reading as the privacy page's review (privacy-review.ts), so they agree.
    ...contextFacts(contextText),
    ...(Object.keys(packages).length ? { packages } : {}),
    auth,
    ...(plugins?.length ? { plugins } : {}),
    customPages: customPages(dir),
    customKitModules: customKitImports(dir),
    ...(keepsPayments(dir) ? { keepsPayments: true } : {}),
    sectionLoads: loads(dir, "sections"),
    pageLoads: loads(dir, "pages"),
    cardFiles: cardFiles(dir, content ?? {}),
    ...(content ? { content: taggedContent(dir, content) } : {}),
    ...(ux ? { ux } : {}),
    ...(themes ? { themes } : {}),
    ...(drawings ? { drawings } : {}),
    ...(samples ? { samples } : {}),
    ...(people?.length ? { people } : {}),
  });
}

/**
 * Smithable's files that were edited by hand: not what the record says was written. One that is
 * already what would be written now loses nothing, nor the app card's exact old file.
 */
export function editedByHand(
  dir: string,
  recorded: Record<string, string>,
  writing: ReadonlyMap<string, string>,
): string[] {
  return Object.entries(recorded)
    .filter(([path, hash]) => existsSync(join(dir, path)) && hashFile(join(dir, path)) !== hash)
    .filter(([path]) => {
      const text = readFileSync(join(dir, path), "utf8");
      return text !== writing.get(path) && !isOldAppCard(path, text);
    })
    .map(([path]) => path);
}

/** `smithable generate [dir]`: writes the app for the spec in `dir`. */
export function generateProject(dir: string, io: Io, flags: GenerateFlags): Promise<number> {
  return projectCommand(dir, io, (root) => generateStandalone(root, io, flags));
}

/** A CLI writer without an authored operation must first take the explicit upgrade path. */
export function generateStandalone(dir: string, io: Io, flags: GenerateFlags): Promise<number> {
  const instruction = runtimeUpgradeInstruction(dir);
  const stops = instruction ?? otherData(dir);
  if (!stops) return generate(dir, io, flags);
  io.err(`${stops}\n`);
  return Promise.resolve(1);
}

/** Regenerates in an isolated tree or under the project's mutation lock. */
export async function generate(dir: string, io: Io, flags: GenerateFlags): Promise<number> {
  // A new stack profile changes libraries and the kit under custom code: only through
  // `smithable upgrade`, which checks the app and can be undone as one change.
  const lock = readGenerationLock(dir);
  const profile = lock?.stackProfile;
  const notice = stackPinsNotice(recordedStackPins(lock));
  if (notice) io.out(`${notice}\n`);
  if (typeof profile === "string" && profile && profile !== STACK_PROFILE.id && !flags.upgrade) {
    io.err(
      `This app uses stack profile ${profile}; this Smithable generates ${STACK_PROFILE.id}. Run "smithable upgrade" to move it: it checks the app and can be undone.\n`,
    );
    return 1;
  }
  const { ir, auth, content, ux, themes, drawings, plugins, samples, people } = loadSpec(dir, io);
  if (!ir || !auth) return 1;
  const packages = declaredPackages(dir);
  if (typeof packages === "string") {
    io.err(`${packages}\n`);
    return 1;
  }
  const files = appFiles(
    dir,
    { ir, auth, content, ux, themes, drawings, plugins, samples, people },
    packages,
  );
  // Without the record nobody can tell an edit from what Smithable wrote: nothing is written then.
  const lost = flags.force ? undefined : lostRecord(dir);
  if (lost) {
    io.err(lost);
    return 1;
  }
  const previous = readRecord(dir);

  // Never overwrite or delete a Smithable-owned file that was edited by hand. A file that is
  // already what is written now loses nothing, nor the app card's exact old file where a model
  // Card's now goes (T1236: both once wrote src/generated/card.ts, and the record could name
  // either). A record naming the old card over the model's file goes on with the next change
  // that leaves Card as it is; a change to Card waits for it, so no edit is lost unseen.
  const writing = new Map(files.map((f) => [f.path, f.content]));
  const edited = editedByHand(dir, previous.files, writing).filter(
    (path) => !flags.overwrite?.includes(path) && !flags.keep?.includes(path),
  );
  if (edited.length > 0 && !flags.force) {
    io.err(
      `These files are owned by Smithable but were edited by hand:\n${edited.map((p) => `  ${p}\n`).join("")}` +
        "Move the changes into smithable.yml or src/custom/. To give an edit up, run this in the app's folder, then run this again: the files are written anew, and Git's history keeps your edit.\n" +
        `  ${giveUp(edited)}\n` +
        edited
          .flatMap((path) => {
            // A page's list route: the edit can move into a custom page.
            const route = /^src\/routes(?:\/(.+))?\/index\.tsx$/.exec(path);
            const page = route && ir.pages.find((p) => p.route === `/${route[1] ?? ""}`);
            return page
              ? [`To keep the edit of ${path}: smithable customize page:${page.id}\n`]
              : [];
          })
          .join(""),
    );
    return 1;
  }

  // Nor a file of the project's own where Smithable now makes one of the same name: no record
  // says that Smithable wrote it. One that is already what is written now loses nothing.
  const own = files
    .filter(({ path, zone, content }) => {
      if (zone === "scaffold" || zone === "custom" || Object.hasOwn(previous.files, path))
        return false;
      if (flags.overwrite?.includes(path)) return false;
      const stat = statSync(join(dir, path), { throwIfNoEntry: false });
      return stat && !(stat.isFile() && readFileSync(join(dir, path), "utf8") === content);
    })
    .map((f) => f.path);
  if (own.length > 0 && !flags.force) {
    io.err(
      `These files are the project's own, and Smithable now makes files with the same names:\n${own.map((p) => `  ${p}\n`).join("")}` +
        "Nothing was written. Give yours another name (code of your own belongs in src/custom/), or run with --force to replace them.\n",
    );
    return 1;
  }

  // An operation applies its own migration, and has asked this of the spec before it.
  const byHand = flags.migration?.apply ? undefined : handEdits(dir, ir);
  if (byHand) {
    io.err(byHand);
    return 1;
  }

  const next: FileRecord = { files: {} };
  const contractStubs: Record<string, string> = {};
  const changes: TreeChange[] = [];
  let written = 0;
  const changed: string[] = [];
  // A path given twice is written and counted once, as its first entry.
  const seen = new Set<string>();
  for (const file of files) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    const path = join(dir, file.path);
    // Scaffold and custom files are created once and then belong to the project.
    if (file.zone === "scaffold" || file.zone === "custom") {
      if (file.zone === "custom" && CONTRACT_STUB.test(file.path)) {
        const original = previous.contractStubs?.[file.path];
        if (lstatSync(path, { throwIfNoEntry: false })) {
          if (original) contractStubs[file.path] = original;
          continue;
        }
        contractStubs[file.path] = hash(file.content);
        changes.push({ path, data: file.content, fresh: true });
      } else {
        // The project's own since it was made: an upgrade says what a new app's has that it lacks.
        if (flags.upgrade && IGNORE_FILES.has(file.path)) {
          const own = ownFile(path)?.text;
          const lacking = own === undefined ? [] : linesLacking(own, file.content);
          if (lacking.length)
            io.out(
              `${file.path} is yours and was not changed. A new app's also has: ${lacking.join(", ")}\n`,
            );
        }
        if (existsSync(path)) continue;
        changes.push({ path, data: file.content });
      }
      written++;
      changed.push(file.path);
      continue;
    }
    const recorded = flags.keep?.includes(file.path) ? previous.files[file.path] : undefined;
    next.files[file.path] = recorded ?? hash(file.content);
    if (recorded) continue;
    if (existsSync(path) && readFileSync(path, "utf8") === file.content) continue;
    changes.push({ path, data: file.content });
    written++;
    changed.push(file.path);
  }
  // Delete only what the generator no longer produces; scaffold files are never removed.
  const produced = new Set(files.map((f) => f.path));
  const removed = Object.keys(previous.files).filter((path) => !produced.has(path));
  const stubCandidates = new Set([
    ...Object.keys(previous.contractStubs ?? {}),
    ...removed.map((path) => path.replace(/^src\/generated\//, "src/custom/")),
    ...["actions", "queries"].flatMap((kind) => {
      const folder = `src/custom/${kind}`;
      const path = join(dir, folder);
      return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() &&
        realpathSync(path) === join(realpathSync(dir), folder)
        ? readdirSync(path).map((name) => `${folder}/${name}`)
        : [];
    }),
  ]);
  const removedStubs = new Map<string, string>();
  for (const path of stubCandidates) {
    if (!CONTRACT_STUB.test(path) || produced.has(path)) continue;
    const target = join(dir, path);
    const stat = lstatSync(target, { throwIfNoEntry: false });
    if (!stat) continue;
    const regular = stat.isFile() && realpathSync(target) === join(realpathSync(dir), path);
    const original = previous.contractStubs?.[path];
    const bytes = regular ? readFileSync(target) : undefined;
    if (original && bytes && hash(bytes) === original) {
      removedStubs.set(path, original);
      continue;
    }
    const contract = path.replace("src/custom/", "src/generated/");
    const module = contract.replace(/^src\//, "#/").slice(0, -3);
    const dangling = new RegExp(`\\bfrom\\s*["']${module}["']`);
    if (produced.has(contract) || (bytes && !dangling.test(bytes.toString("utf8")))) continue;
    if (!bytes && !original && !removed.includes(contract)) continue;
    io.err(
      `Kept ${path} because its original contents could not be verified and its generated type would be missing. Remove the file if it is unused, update its imports, or restore the custom declaration in smithable.yml.\n`,
    );
    return 1;
  }
  next.contractStubs = contractStubs;
  const customized = new Set(customPages(dir));
  next.copies = Object.fromEntries(
    ir.pages
      .filter(
        (p) =>
          customized.has(p.id) && (p.pattern.kind === "crud" || p.pattern.kind === "dashboard"),
      )
      .map((p) => [
        `src/custom/pages/${p.id}.tsx`,
        hash(
          customPageSource(ir, p.id, {
            smithableVersion: "",
            auth,
            ...(content ? { content } : {}),
            ...(ux ? { ux } : {}),
          }),
        ),
      ]),
  );
  for (const path of removed) changes.push({ path: join(dir, path), data: null });
  for (const [path, sha256] of removedStubs) {
    changes.push({ path: join(dir, path), data: null, removeIf: { root: dir, sha256 } });
  }
  changes.push({ path: join(dir, RECORD), data: serializeRecord(next) });
  // What the app's own code took from outside the approved surface before there was a check
  // (custom-code-surface.md §4): written down once, then only ever shorter.
  const customCode = customCodeText(dir, customOutside(dir, { ir, auth, content, ux }));
  if (!existsSync(join(dir, CUSTOM_CODE)) || treeText(join(dir, CUSTOM_CODE)) !== customCode)
    changes.push({ path: join(dir, CUSTOM_CODE), data: customCode });
  // One child for all of them where the project has its own user.
  if (flags.writes) flags.writes.change(changes);
  else changeTree(changes);
  if (applyOverrides(dir, flags.writes)) changed.push("pnpm-workspace.yaml");
  io.out(
    `Generated ${files.length} files (${written} changed, ${removed.length + removedStubs.size} removed).\n`,
  );

  if (!flags.tools) return 0;
  return runTools(
    dir,
    io,
    flags.migration,
    flags.onlyChanged ? [...changed, ...removed, ...removedStubs.keys()] : undefined,
    flags.installed,
    flags.writes,
    flags.mayInstall,
    flags.carried,
  );
}

/**
 * Keeps the stack profile's security overrides and the release-age policy in
 * pnpm-workspace.yaml. The file belongs to the project (pnpm edits it too): only these entries are
 * Smithable's, the rest is left alone.
 */
function applyOverrides(dir: string, writes?: ProjectWrites): boolean {
  const path = join(dir, "pnpm-workspace.yaml");
  if (!existsSync(path)) return false;
  const before = treeText(path);
  const text = reconcileWorkspace(before);
  if (text === before) return false;
  if (writes) writes.change([{ path, data: text }]);
  else writeTreeFile(path, text);
  return true;
}

/**
 * A pnpm-workspace.yaml with the stack profile's overrides and the release-age policy (T4044) in
 * place, whatever the file said before: the three policy settings are written as they are (an
 * app that says another value gets ours back), and the release-age exclusion lists exactly the
 * reviewed exceptions (RELEASE_AGE_EXCEPTIONS), in block form: any other entry (pnpm writes one in its
 * non-strict mode, or a hand) is removed, and with no exception the setting goes.
 */
export function reconcileWorkspace(text: string): string {
  const workspace = new YamlEditor(text);
  for (const [setting, value] of Object.entries(RELEASE_POLICY))
    if (workspace.get([setting]) !== value) workspace.put([setting], value);
  const exempt = RELEASE_AGE_EXCEPTIONS.map(({ name, version }) => `${name}@${version}`);
  for (const exclusion of RELEASE_EXCLUSIONS) {
    // Kept only when it already is the exact block: an inline list of the same pairs is rewritten.
    const block = `\n${exclusion}:\n${exempt.map((pair) => `  - ${pair}\n`).join("")}`;
    const listed = workspace.get([exclusion]);
    if (
      exempt.length &&
      JSON.stringify(listed) === JSON.stringify(exempt) &&
      `\n${workspace.text}`.includes(block)
    )
      continue;
    if (workspace.has([exclusion])) workspace.removeAndPrune([exclusion], 0);
    if (!exempt.length) continue;
    // Block form, as the scaffold has it: one "- name@version" line each.
    workspace.add([], exclusion, []);
    for (const pair of exempt) workspace.appendItem([exclusion], pair);
  }
  for (const retired of STACK_PROFILE.retiredOverrides)
    if (workspace.has(["overrides", retired])) workspace.removeAndPrune(["overrides", retired], 0);
  for (const [dependency, version] of Object.entries(STACK_PROFILE.overrides)) {
    if (workspace.has(["overrides", dependency])) {
      if (workspace.get(["overrides", dependency]) !== version)
        workspace.set(["overrides", dependency], version);
    } else if (workspace.has(["overrides"])) workspace.add(["overrides"], dependency, version);
    else workspace.add([], "overrides", { [dependency]: version });
  }
  return workspace.text;
}

/**
 * Why a change installs its packages, or undefined when it need not: the manifests it changed,
 * no node_modules, or (a run that does not say what it changed) every step runs.
 */
export function installReason(
  changed: string[] | undefined,
  hasNodeModules: boolean,
): string | undefined {
  if (!changed) return "the changed files are not known";
  const manifests = changed.filter((p) => p === "package.json" || p === "pnpm-workspace.yaml");
  if (manifests.length) return `${manifests.join(" and ")} changed`;
  if (!hasNodeModules) return "node_modules is missing";
  return undefined;
}

/**
 * Installs dependencies, then lets the app's own tools create migrations and the route tree.
 * Given the files a change wrote or removed, only the tools whose inputs changed run.
 */
export async function runTools(
  dir: string,
  io: Io,
  migration?: MigrationPlan,
  changed?: string[],
  installed = false,
  writes?: ProjectWrites,
  mayInstall?: () => boolean,
  carried?: string[],
): Promise<number> {
  const needs = (test: (path: string) => boolean) => !changed || changed.some(test);
  const reason = installed
    ? undefined
    : installReason(changed, existsSync(join(dir, "node_modules")));
  const install = reason !== undefined;
  const schema =
    needs((p) => p === "src/db/schema.ts") ||
    (migration?.renames.length ?? 0) > 0 ||
    (migration?.models?.length ?? 0) > 0 ||
    // A text and a date have the same column: only the values change.
    (migration?.converts?.length ?? 0) > 0;

  const run = (args: string[]) => {
    const [command, rest] =
      args[0] === "exec" ? tool(dir, args[1] as string, args.slice(2)) : ["pnpm", args];
    // drizzle-kit lists every table it read: said only if it fails.
    const code = (args[1] === "drizzle-kit" ? execQuiet : exec)(command, rest, dir);
    if (code !== 0) io.err(`\`pnpm ${args.join(" ")}\` failed.\n`);
    return code === 0;
  };
  // In this process, or in the project worker when this one holds a secret (T991).
  let known = 0;
  const steps = stepsFor(dir, {
    err: (text) => {
      if (migration && text.includes(`(${REPEATED_MIGRATIONS})`)) migration.repeated = known;
      if (migration && text.includes(`(${RECORDS_CHANGED})`)) {
        // The operation says it, in its own words.
        migration.outcome = "stale";
        return;
      }
      io.err(text);
    },
  });
  lap("generate");
  // Why, beside its time: a hosted change that installed for 24 s said only how long (T1703).
  if (reason !== undefined) {
    note(`install because ${reason}`);
    installBecause(reason);
  }
  // A failed install is timed too: the change that is put back says how long it tried.
  const finishInstall =
    install && writes
      ? // pnpm may edit the workspace file as well (applyOverrides).
        writes.watch(() => ["pnpm-lock.yaml", "pnpm-workspace.yaml"].map((f) => join(dir, f)))
      : undefined;
  let ok: boolean;
  try {
    if (!install) ok = true;
    else if (mayInstall)
      ok =
        run(["install", "--lockfile-only", "--silent"]) &&
        mayInstall() &&
        installing(dir, () => run(["install", "--frozen-lockfile", "--silent"]));
    else ok = installing(dir, () => run(["install", "--silent"]));
  } finally {
    finishInstall?.();
  }
  lap("install");
  if (!ok) return 1;
  // Before the migration, which may be applied as it is made. In this process well under 0.1 s.
  const finishRoutes = writes?.watch(() => [join(dir, "src/routeTree.gen.ts")]);
  try {
    if (!(await steps.routeTree()) && !run(["exec", "tsr", "generate"])) return 1;
  } finally {
    finishRoutes?.();
  }
  lap("route generator");
  if (schema) {
    const journal = join(dir, "drizzle", "meta", "_journal.json");
    const existing = writes ? new Set(migrationOutputs(dir, journal)) : undefined;
    const finish = writes?.watch(() => [
      journal,
      ...migrationOutputs(dir, journal).filter((path) => !existing?.has(path)),
    ]);
    try {
      try {
        known = journalEntries(journal).length;
      } catch (error) {
        io.err(
          `The migration journal cannot be read (${errorText(error)}); the change is stopped.\n`,
        );
        return 1;
      }
      if (migration?.before !== undefined && migration.before !== known) {
        io.err(
          "Migrations of somebody else came in while the change was being made. Nothing was applied; make the change again.\n",
        );
        return 1;
      }
      const { ir } = loadSpec(dir, { out: () => {}, err: () => {} });
      const kinds = ir ? trashKinds(ir) : {};
      if (migration) migration.kinds = kinds;
      const made = await steps.createMigration(migration);
      // drizzle-kit's command lists a migration in a process of its own: the app could apply it first.
      if (made !== true && migration?.agreed) return unapplied(migration, io);
      if (made === undefined) {
        const whole = stagedMigrations(dir, (stage) => {
          const out = ["--out", `${STAGE}/drizzle`, ...KIT];
          const kit = (args: string[]) => run(["exec", "drizzle-kit", "generate", ...out, ...args]);
          if (!migrate(stage, migration, kit, carried, kinds)) return false;
          // drizzle-kit stamps the clock, which may have been put back since the last migration.
          try {
            raiseJournalTimes(join(stage, "drizzle", "meta", "_journal.json"), known);
          } catch (error) {
            io.err(
              `The new migrations' times could not be set (${errorText(error)}); the change is stopped.\n`,
            );
            return false;
          }
          sayTakenBack(stage, known, migration?.takesBack);
          return true;
        });
        if (!whole) return 1;
      }
      if (migration) {
        const from = migration.replay?.from ?? known;
        const hashes = migrationHashes(dir);
        if (
          migration.replay &&
          hashes.slice(from, known).join() !== migration.replay.hashes.join()
        ) {
          io.err("The snapshot's migrations no longer match the project. Nothing was applied.\n");
          return 1;
        }
        migration.listed = { from, hashes: hashes.slice(from) };
      } else if (journalEntries(journal).length > known) {
        // A running dev server may have loaded the new code before the migration existed.
        // Generate by hand leaves it to the app to apply the migration on opening the database.
        reopenDatabase(dir);
      }
    } finally {
      finish?.();
    }
  }
  lap("drizzle-kit");
  if (schema && migration?.apply) {
    if (!(await applyPending(dir, io, steps, migration))) return unapplied(migration, io);
    migration.outcome = "applied";
    lap("migration");
  }
  return 0;
}

/** A migration that was not applied: said here, unless its records are others than the yes was for. */
function unapplied(migration: MigrationPlan, io: Io): 1 {
  migration.outcome ??= "failed";
  if (migration.agreed && migration.outcome === "failed")
    io.err("The records asked about could not be compared and changed in one step.\n");
  return 1;
}

/** Brings the dev database up to date with the project's migrations. */
export async function applyPending(
  dir: string,
  io: Io,
  steps = stepsFor(dir, io),
  migration?: MigrationPlan,
): Promise<boolean> {
  // Here, or (undefined) by the app's own database module, in a process of its own.
  const other = otherData(dir);
  if (other) {
    io.err(`${other}\n`);
    return false;
  }
  // What was added by hand (a trigger, a column) the change's own SQL knows nothing of and may
  // delete: then always the app's own, which looks. Else only what the change is about can go.
  let hand = addedByHand(dir);
  const applied = hand && !migration?.agreed ? undefined : await steps.applyMigrations(migration);
  // A dev server that met the migration first refused to start on it, and stays so until told.
  if (applied && existsSync(join(dir, "src", "db", "index.ts"))) reopenDatabase(dir);
  if (applied !== undefined) return applied;
  // The app's own module compares no records, and its word for a yes would not be the owner's.
  if (migration?.agreed) return false;
  // What was there before the change has run or was refused (pending-first.ts): this is the change's
  // own, which its owner agreed to.
  let ran = startApp(dir, undefined, migration?.listed);
  // Looked at again: it may have been added since. What comes after this changes the list, and is refused.
  if (typeof ran === "object") hand = addedByHand(dir);
  if (typeof ran === "object" && hand) {
    // As the start names them: a column whose values change with a ~ before it, and a mark after each.
    const own = new Set([
      ...publishLosses(dir, hand.applied).flatMap((d) =>
        d.some ? [] : [`${d.changes ? "~" : ""}${keyOf(d)}`],
      ),
      ...(hand.what === "a column" ? hand.made.flatMap((name) => [name, `~${name}`]) : []),
    ]);
    const names = (ran.word.split(":")[1] ?? "").split(",").map((name) => name.split("=")[0] ?? "");
    if (!names.every((name) => own.has(name))) {
      io.err(
        `In your development database this change also ${ran.says}. Something was added there by hand (${hand.what}) that the change knows nothing of. The change is stopped and nothing was changed there. Take that out of the database, or make it part of the app, and try again.\n`,
      );
      return false;
    }
  }
  if (typeof ran === "object") ran = startApp(dir, ran.word, migration?.listed);
  if (ran !== true) {
    io.err(
      `${typeof ran === "string" ? `${ran}\n` : ""}\`pnpm exec tsx src/db/index.ts\` failed.\n`,
    );
    return false;
  }
  // The app's own startup ran them in a process of its own: success only once a read-only
  // look says every journal entry is in the database; not known is not a success.
  if ((await steps.verifyMigrations()) === true) return true;
  io.err("Could not confirm that every migration was applied; the change is stopped.\n");
  return false;
}

/** The project's migrations by their content, as the migrator names them. */
export const migrationHashes = (dir: string) =>
  projectMigrations(dir).map(({ tag }) => hash(readFileSync(join(dir, "drizzle", `${tag}.sql`))));

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The journal's entries: none when there is no journal yet; an unreadable one throws. */
function journalEntries(journal: string): { when: number }[] {
  if (!existsSync(journal)) return [];
  return (JSON.parse(treeText(journal)) as { entries: { when: number }[] }).entries;
}

/** Entries from `known` on get a time later than the one before: only this operation's own. */
export function raiseJournalTimes(journal: string, known: number): void {
  // No journal and none before (known is 0): drizzle-kit wrote nothing to put in order. History
  // that is gone, or a journal that is unreadable, throws.
  if (!existsSync(journal) && known === 0) return;
  const parsed = JSON.parse(treeText(journal)) as { entries: { when: number }[] };
  // The history is never rewritten: fewer entries than before is a failure, not a fix to make.
  if (parsed.entries.length < known) throw new Error("the journal has fewer entries than before");
  let changed = false;
  for (let i = Math.max(known, 1); i < parsed.entries.length; i++) {
    const floor = (parsed.entries[i - 1]?.when ?? 0) + 1;
    const entry = parsed.entries[i];
    if (entry && entry.when < floor) {
      entry.when = floor;
      changed = true;
    }
  }
  if (changed) writeTreeFile(journal, JSON.stringify(parsed, null, 2));
}

function migrationOutputs(dir: string, journal: string): string[] {
  try {
    const entries = (JSON.parse(treeText(journal)) as { entries: { tag: string; idx: number }[] })
      .entries;
    return entries.flatMap(({ tag, idx }) =>
      /^\d+_[\w-]+$/.test(tag) && Number.isSafeInteger(idx) && idx >= 0
        ? [
            join(dir, "drizzle", `${tag}.sql`),
            join(dir, "drizzle", "meta", `${String(idx).padStart(4, "0")}_snapshot.json`),
          ]
        : [],
    );
  } catch {
    return [];
  }
}

/** Where drizzle-kit's command line writes, and what it is told of the app, as createMigration has it. */
const STAGE = "data/.smithable/migrating";
const KIT = ["--dialect", "sqlite", "--schema", "./src/db/schema.ts", "--casing", "snake_case"];

/**
 * Has migrations made in a copy of the project's own, and moves in what is new, the journal last.
 * drizzle-kit lists a migration before it is whole (a rename is written into an empty one), and the
 * app's server may start at any moment and apply what is listed (T5788). The journal is renamed into
 * place, never read half; where the move stops before that, what it brought goes again (T5796).
 */
function stagedMigrations(dir: string, make: (stage: string) => boolean): boolean {
  const [stage, own] = [join(dir, STAGE), join(dir, "drizzle")];
  const made = join(stage, "drizzle");
  removeTree(stage);
  try {
    if (existsSync(own)) copyCoderPackages(own, made);
    if (!make(stage)) return false;
    const files = existsSync(made)
      ? readdirSync(made, { recursive: true, encoding: "utf8" }).filter((f) =>
          /\.(sql|json)$/.test(f),
        )
      : [];
    const journal = join("meta", "_journal.json");
    const beside = join(own, `${journal}.new`);
    const changes = [...files.filter((f) => f !== journal), journal].flatMap((file) => {
      const [path, data] = [join(own, file), readTreeText(join(made, file))];
      if (data === undefined || data === readTreeText(path)) return [];
      return file === journal
        ? [
            { path: beside, data },
            { path, from: beside },
          ]
        : [{ path, data }];
    });
    const fresh = changes.map(({ path }) => path).filter((path) => !existsSync(path));
    try {
      changeTree(changes);
    } catch (error) {
      // Not when the journal is in place and lists them: the child that moved them can end badly after.
      if (readTreeText(join(own, journal)) !== readTreeText(join(made, journal)))
        changeTree([...fresh, beside].map((path) => ({ path, data: null })));
      throw error;
    }
    return true;
  } finally {
    removeTree(stage);
  }
}

/**
 * Creates the migration for a schema change: drizzle-kit, with renames as custom SQL, when
 * drizzle-kit's API does not load here (tool-steps' createMigration does it in this process).
 * What goes while something else comes (goneFirst) is left to drizzle-kit here, which asks
 * whether they are one renamed and so fails, closed, without a terminal.
 */
function migrate(
  dir: string,
  migration: MigrationPlan | undefined,
  /** drizzle-kit's `generate`, with these options. */
  kit: (args: string[]) => boolean,
  carried: string[] = [],
  kinds: Record<string, string[]> = {},
): boolean {
  if (carried.length) {
    if (!kit(["--custom", "--name", "carry_names"])) return false;
    writeTreeFile(
      join(dir, "drizzle", `${latestMigration(dir)}.sql`),
      carried.join("\n--> statement-breakpoint\n"),
    );
  }
  // A renamed model becomes a custom migration with RENAME TABLE (and its indexes under their
  // new names), the snapshot describing the renamed tables, so drizzle-kit never sees a dropped
  // table and a new one.
  for (const renamed of inTurn(migration?.models ?? [])) {
    if (!kit(["--custom", "--name", migration?.name ?? "rename"])) return false;
    const tag = latestMigration(dir);
    const snapshot = join(dir, "drizzle", "meta", `${tag.slice(0, 4)}_snapshot.json`);
    // A newer model on the name goes first (an older version applied).
    const taken = dropTakenTablesSql(treeText(snapshot), renamed.from, renamed.to);
    const before = taken?.snapshot ?? treeText(snapshot);
    writeTreeFile(
      join(dir, "drizzle", `${tag}.sql`),
      [...(taken?.sql ?? []), ...renameModelSql(before, renamed.from, renamed.to)].join(
        "--> statement-breakpoint\n",
      ),
    );
    writeTreeFile(snapshot, renameModelInSnapshot(before, renamed.from, renamed.to));
  }
  // A rename becomes a custom migration with RENAME COLUMN, so drizzle-kit never sees a
  // drop plus an add (which it would ask about) and the data is kept.
  for (const rename of inTurn(migration?.renames ?? [], (r) => r.model)) {
    if (!kit(["--custom", "--name", migration?.name ?? "rename"])) return false;
    const tag = latestMigration(dir);
    const snapshot = join(dir, "drizzle", "meta", `${tag.slice(0, 4)}_snapshot.json`);
    // A rename back onto a name a newer column has taken drops that column first.
    const taken = dropTakenColumn(treeText(snapshot), rename.model, rename.to, rename.reference);
    const before = taken?.snapshot ?? treeText(snapshot);
    writeTreeFile(
      join(dir, "drizzle", `${tag}.sql`),
      [
        ...(taken?.sql ?? []),
        ...renameColumnSql(before, rename.model, rename.from, rename.to, rename.reference),
      ].join("--> statement-breakpoint\n"),
    );
    writeTreeFile(
      snapshot,
      renameInSnapshot(before, rename.model, rename.from, rename.to, rename.reference),
    );
  }
  const name = migration ? ["--name", migration.name] : [];
  // The new migration, if any, with its references whole (wholeReferences) and a rebuilt table
  // copying only the columns it had (copyKeptColumns).
  const newest = () => {
    try {
      return latestMigration(dir);
    } catch {
      return undefined;
    }
  };
  const before = newest();
  // A unique field's values are converted in a rebuilt table: drizzle-kit reads the snapshot that
  // says so, which is then put back as it was.
  const last = before && join(dir, "drizzle", "meta", `${before.slice(0, 4)}_snapshot.json`);
  const was = last && existsSync(last) ? treeText(last) : undefined;
  if (last && was) writeTreeFile(last, rebuiltFor(was, migration?.converts));
  const ran = kit(name);
  if (last && was) writeTreeFile(last, was);
  if (!ran) return false;
  let tag = newest();
  // Values converted where no table is rebuilt (convertColumns).
  let own = convertColumns([], migration?.converts, migration?.fill);
  if (tag && tag !== before) {
    const file = join(dir, "drizzle", `${tag}.sql`);
    const now = JSON.parse(
      treeText(join(dir, "drizzle", "meta", `${tag.slice(0, 4)}_snapshot.json`)),
    ) as Parameters<typeof wholeReferences>[1];
    const sql = wholeReferences(treeText(file), now);
    const fills = [...(migration?.fill ?? [])];
    if (was && sql.includes("`__new_"))
      fills.push(...looseColumns(dir, journalTags(dir).slice(0, -1), was));
    const [text = "", ...rest] = convertColumns(
      [fillColumns(was ? copyKeptColumns(sql, was) : sql, fills)],
      migration?.converts,
      migration?.fill,
    );
    own = rest;
    // A trash that goes is emptied while its columns still say what is in it.
    const emptied = was ? emptyTrashSql(was, now, kinds) : [];
    writeTreeFile(file, [...emptied, text].join("--> statement-breakpoint\n"));
  }
  // Records holding a choice value that goes get the new one: in the new migration, or in one of
  // its own when the schema did not change (a choice is stored as text).
  const updates = [...own, ...valueSql(migration)];
  // An undo with nothing to write is written all the same (nothingSql).
  if (!updates.length && before && tag === before) {
    const place = journalTags(dir).length;
    const tables = tablesAt(dir, place - 1);
    if (tables && takesBackLine(dir, place, migration?.takesBack, tables))
      updates.push(...nothingSql(tables));
  }
  if (updates.length) {
    if (!tag || tag === before) {
      if (!kit(["--custom", ...name])) return false;
      tag = newest();
    }
    const file = join(dir, "drizzle", `${tag}.sql`);
    const sql = treeText(file);
    writeTreeFile(
      file,
      [sql.trim() ? sql.trimEnd() : "", ...updates]
        .filter(Boolean)
        .join("--> statement-breakpoint\n"),
    );
  }
  const changes = changeLines(migration?.converts, migration?.fill, migration?.values);
  if (changes && tag && tag !== before) {
    const file = join(dir, "drizzle", `${tag}.sql`);
    writeTreeFile(file, changes + treeText(file));
  }
  return true;
}

/**
 * The libraries smithable.context.yml adds for custom code ("packages: { chart.js: 4.4.1 }"),
 * or why they can't be used: the stack profile's own packages are Smithable's to keep in step.
 */
export function declaredPackages(dir: string): Record<string, string> | string {
  const path = join(dir, "smithable.context.yml");
  if (!existsSync(path)) return {};
  const packages = new YamlEditor(treeText(path)).get(["packages"]);
  if (packages === undefined) return {};
  if (typeof packages !== "object" || packages === null || Array.isArray(packages))
    return 'smithable.context.yml: "packages" must map package names to versions.';
  const managed = new Set([
    ...Object.keys(STACK_PROFILE.dependencies),
    ...Object.keys(STACK_PROFILE.devDependencies),
    ...Object.keys(STACK_PROFILE.fonts),
    ...Object.keys(STACK_PROFILE.markdown),
  ]);
  for (const name of Object.keys(packages))
    if (managed.has(name))
      return `smithable.context.yml: "${name}" is part of the stack profile; Smithable keeps its version.`;
  return Object.fromEntries(Object.entries(packages).map(([k, v]) => [k, String(v)]));
}

/** The tag of the newest migration, e.g. "0003_rename_notes". */
function latestMigration(dir: string): string {
  const last = journalTags(dir).at(-1);
  if (!last) throw new Error("No migrations found.");
  return last;
}

function journalTags(dir: string): string[] {
  const journal = JSON.parse(treeText(join(dir, "drizzle", "meta", "_journal.json"))) as {
    entries: { tag: string }[];
  };
  return journal.entries.map((e) => e.tag);
}

/**
 * Why the record of what Smithable wrote cannot be used in a project that must have one, or
 * undefined: it is there but cannot be read (Git's marks of a merge in it), or it is gone from a
 * project that was generated before, as its lock says, readable or not.
 */
export function lostRecord(dir: string): string | undefined {
  const there = existsSync(join(dir, RECORD));
  if (there ? savedRecord(dir) : !existsSync(join(dir, "smithable.lock"))) return undefined;
  return (
    `${RECORD} ${there ? "cannot be read" : "is missing"}: it says which files Smithable wrote, and without it your edits of them cannot be told from Smithable's own text. Nothing was written.\n` +
    `Get it back from Git (git checkout HEAD -- ${RECORD}), or run with --force to write every file of Smithable's anew.\n`
  );
}

export function readRecord(dir: string): FileRecord {
  return savedRecord(dir) ?? { files: {} };
}

/** The record as saved; undefined when there is none, or any part of it is not what one holds. */
function savedRecord(dir: string): FileRecord | undefined {
  try {
    const saved = JSON.parse(treeText(join(dir, RECORD)));
    const files = hashes(saved?.files);
    const contractStubs = saved?.contractStubs && hashes(saved.contractStubs);
    const copies = saved?.copies && hashes(saved.copies);
    if (!files || (saved.contractStubs !== undefined && !contractStubs)) return undefined;
    if (saved.copies !== undefined && !copies) return undefined;
    return { files, ...(contractStubs ? { contractStubs } : {}), ...(copies ? { copies } : {}) };
  } catch {
    return undefined;
  }
}

/**
 * Paths and their hashes: a list of { path, sha256 }; records written before 2026-09-28 map paths
 * to hashes. Undefined when an entry is neither.
 */
function hashes(saved: unknown): Record<string, string> | undefined {
  if (!saved || typeof saved !== "object") return undefined;
  const entries: unknown[][] = Array.isArray(saved)
    ? saved.map((f) => [f?.path, f?.sha256])
    : Object.entries(saved);
  const whole = entries.every(
    ([path, sha256]) =>
      typeof path === "string" &&
      path !== "" &&
      typeof sha256 === "string" &&
      /^[a-f0-9]{64}$/.test(sha256),
  );
  return whole ? Object.fromEntries(entries) : undefined;
}

/**
 * The record as { path, sha256 } entries: a path like "auth.ts" next to a long hash looks
 * like an API key to secret scanners, and a finding must be avoided, not suppressed.
 */
function serializeRecord(record: FileRecord): string {
  const entries = (map: Record<string, string> = {}) =>
    Object.entries(map).map(([path, sha256]) => ({ path, sha256 }));
  const contractStubs = entries(record.contractStubs);
  const copies = entries(record.copies);
  const saved = {
    files: entries(record.files),
    ...(contractStubs.length ? { contractStubs } : {}),
    ...(copies.length ? { copies } : {}),
  };
  return `${JSON.stringify(saved, null, 2)}\n`;
}

/** Files of another version, kept as Smithable wrote them there: the record says so, and they are no edits. */
export function keepRecorded(dir: string, files: Record<string, string>): void {
  const record = readRecord(dir);
  const data = serializeRecord({ ...record, files: { ...record.files, ...files } });
  changeTree([{ path: join(dir, RECORD), data }]);
}

export function hash(text: string | Buffer): string {
  return createHash("sha256").update(text).digest("hex");
}

export function hashFile(path: string): string {
  return hash(readFileSync(path, "utf8"));
}

/**
 * The commands that give up hand edits, committed or not: the edit is committed first, so Git keeps
 * it, then the files are removed. Only these paths go into the commits, whatever else is staged, and
 * each is taken as it is written ("[id].tsx" is one file).
 */
function giveUp(paths: string[]): string {
  const these = paths.map((p) => `':(literal)${p.replaceAll("'", "'\\''")}'`).join(" ");
  return `git add -- ${these} && (git diff --cached --quiet -- ${these} || git commit -qm "Keep hand edits" -- ${these}) && git rm -q -- ${these} && git commit -qm "Give up hand edits" -- ${these}`;
}

/** The names of the files in a folder of src/custom/ that end so, without the end. */
function customNames(dir: string, folder: string, end: string): string[] {
  const at = join(dir, "src", "custom", folder);
  if (!existsSync(at)) return [];
  return readdirSync(at)
    .filter((f) => f.endsWith(end))
    .map((f) => f.slice(0, -end.length))
    .sort();
}

/** Pages with their own component in src/custom/pages/<page>.tsx. */
export const customPages = (dir: string): string[] => customNames(dir, "pages", ".tsx");

/** Pages or sections of the project's own that load records: <Component>.load.server.ts beside them. */
const loads = (dir: string, folder: "pages" | "sections"): string[] =>
  customNames(dir, folder, ".load.server.ts");
