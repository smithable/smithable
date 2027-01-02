// A workspace that waits with Studio running gets its app when someone claims it
// (docs/design/fast-start.md): the project's files are replaced by another app's, and only the
// preview starts again. Every app of a stack profile has the same packages, so what is installed
// stays. Studio allows it once, and only when it was started as replaceable.

import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type { Assumption, Paused, Usage } from "@smithable/ai";
import { asProject, stopIfAlone } from "./as-project.js";
import { BETA } from "./beta.js";
import { reopenDatabase } from "./database.js";
import { generate } from "./generate.js";
import type { GenerationBound } from "./generation-budget.js";
import { ensureRepository, gitUnusable } from "./git.js";
import type { Io } from "./io.js";
import { MAKING } from "./making-mark.js";
import { SPEC_FILES } from "./managed.js";
import type { ModelProgress } from "./model-progress.js";
import {
  administered,
  answeredWith,
  create,
  describedStarter,
  knownZone,
  named,
  withoutSampleDomains,
  withTimeZone,
} from "./new.js";
import { publicExports } from "./new-access.js";
import { keptDraftText, pausedText } from "./paused.js";
import { ProjectWrites } from "./project-writes.js";
import { ownFolder, projectUser, readTree, treeText } from "./secrets.js";
import { scratchPrefix } from "./stale-work.js";
import { removeTree, removeWhole, writeTreeFile } from "./tree-files.js";
import type { WebsiteGenerationInput, WebsiteGenerationOptions } from "./website-input.js";

export interface Replacement {
  /** A finished project on this machine's disk, as `smithable new` made it (no node_modules needed). */
  from?: string;
  /** Or a description: the app is made as `smithable new --describe` makes it. */
  describe?: string;
  website?: WebsiteGenerationOptions;
  instructions?: string;
  starter?: string;
  answers?: string;
  /** Who sends the forms the description names, as the questions step read it. */
  teamSendsForm?: boolean;
  /** The app's name as the person typed it, and their address as its administrator. */
  name?: string;
  admin?: string;
  /** The zone of the person who asked (their browser's): the app's, as with `new --timezone`. */
  timezone?: string;
  /** Drafting was cut off too often (T4956): the closest starter, with no model asked. */
  interrupted?: boolean;
}

const NO_HISTORY = "The new app is in place, but Git could not start its history.\n";

/** Studio's notice for a starter that came unchanged, with what visitors may save from it (T3559). */
export function starterNotice(dir: string, text: string): string {
  const read = (name: string) => {
    const path = join(dir, name);
    return existsSync(path) ? treeText(path) : undefined;
  };
  const files = Object.fromEntries(
    ["smithable.yml", "smithable.auth.yml", "smithable.content.yml"].map((f) => [f, read(f)]),
  );
  const said = publicExports(files)?.said;
  return `${text}${said ? ` ${said}` : ""}\n`;
}

/**
 * The spec files the person's name, address and zone are written into: all but the context file,
 * which none of them touches and which is left as it came, not written again.
 */
const NAMED_FILES = Object.values(SPEC_FILES).filter((f) => f !== SPEC_FILES.context);

/**
 * Where the making of an app is, for whoever watches it (docs/design/while-it-is-made.md):
 * the model is drafting it, it is being built from the draft (whose files are told then), it
 * is coming in under the preview.
 */
export type MakingStage = "drafting" | "building" | "arriving";
/** Before the making: the description is read by a model, or the person is asked. */
export type AskingStage = "reading" | "asking";
export type Progress = (
  stage: MakingStage,
  draft?: Record<string, string>,
  /** The draft's choices where the description left the shape open (smith-first.md §4). */
  assumptions?: Assumption[],
  /** The description could not be used: why, and which starter is made instead. */
  instead?: string,
) => void;

/**
 * Where a description's own making stopped, as one fixed line the hosted service can name: what
 * the engine printed before it can quote the description, so the service keeps only kinds (T1759).
 */
export function stoppedLine(stage: "starting" | "preparing" | "drafting" | "building"): string {
  return `The description's draft stopped while ${stage}.\n`;
}

/** What a build says when no model is set up, with the starter it came as (new.ts). */
const UNCHANGED = /No model is set up, so this is the ([a-z-]+) starter unchanged[^\n]*/;

/** The person's own words, kept beside the notice when a starter came instead of their app. */
export const DESCRIBED = join("data", ".smithable", "described.txt");

/**
 * Why a description's draft failed, in words for the person: only what is certain, read from the
 * fixed sentences of the policy, the allowance and the time limit, never from a guess.
 */
export function draftFailure(said: string): string {
  if (said.includes("No model is available")) return "no AI model is available";
  if (/allowance( \([^)\n]*\))? is used up|allowance cannot admit this call/i.test(said))
    return "the AI allowance is used up";
  if (/\) (sent nothing for|did not finish its answer within) \d/.test(said))
    return "the AI model did not answer in time";
  return "the AI model did not produce a working app from it";
}

/** What decides the install: the same in both means the packages installed here fit. */
function installed(dir: string): string {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const workspace = join(dir, "pnpm-workspace.yaml");
  return JSON.stringify([
    pkg.dependencies,
    pkg.devDependencies,
    pkg.packageManager,
    existsSync(workspace) ? readFileSync(workspace, "utf8") : "",
  ]);
}

/** Studio's own settings for the preview, which belong to the workspace, not to the app. */
const PREVIEW_CONFIG = join("data", ".smithable", "preview.vite.config.mjs");
/**
 * The hosted service's facts, which belong to the workspace too: the service writes them before the
 * app comes in, and Studio reads from them where to publish and that records stay test data (T5325).
 */
const HOST_FACTS = join(BETA);
const stays = (path: string) =>
  path === PREVIEW_CONFIG ||
  path === HOST_FACTS ||
  path === MAKING ||
  ["node_modules", ".git"].includes(path.split(sep)[0] ?? "");

/** Every file under `root`, as paths from it; what `stays` is left out. Refuses symlinks. */
function filesOf(root: string, under = ""): string[] {
  return readdirSync(join(root, under), { withFileTypes: true }).flatMap((entry) => {
    const path = join(under, entry.name);
    if (stays(path)) return [];
    if (entry.isSymbolicLink()) throw new Error(`Symlinks are not allowed: ${path}`);
    const resolved = resolve(root, path);
    // Explicitly verify we stay within the source directory even without symlinks
    if (!resolved.startsWith(`${resolve(root)}${sep}`))
      throw new Error(`Path escaped root: ${path}`);
    return entry.isDirectory() ? filesOf(root, path) : [path];
  });
}

/** The route tree the dev server's router reads: it names every route file, so it comes in last. */
const ROUTE_TREE = join("src", "routeTree.gen.ts");

/**
 * The order the new app's files come in: the route tree after every other file. The folder's
 * own order put it first (routeTree.gen.ts before routes/), and a page the preview rendered in
 * between failed on the tree's import of a route file that was not there yet ("Failed to
 * resolve import ./routes/items/index from src/routeTree.gen.ts", a hosted workspace claimed
 * with another app, 2026-10-23); rendered on the server, that page had no client to reload it.
 */
export function arrival(paths: Iterable<string>): string[] {
  const all = [...paths];
  return [...all.filter((p) => p !== ROUTE_TREE), ...all.filter((p) => p === ROUTE_TREE)];
}

/**
 * Makes `dir` hold the files `from` holds. What is gone goes first (a database's journal must
 * not meet another database), then each file that differs comes in whole, under a new name
 * that takes the old one's place: a process that has the old file open keeps reading the old
 * one, never half of the new.
 */
/** Writes `from` over `dir`: only what differs, each file by a rename over it; what `from` lacks goes. */
function syncHere(from: string, dir: string): string[] {
  const wanted = new Set(filesOf(from));
  const before = filesOf(dir);
  const changed: string[] = [];
  // The new app's files are written first and the old app's own files removed after: the
  // preview's dev server serves whichever route tree is on disk, and a page rendered while the
  // files move must find every module that tree names. With the removals first, the old tree
  // named a model's module that was already gone ("Failed to load url
  // /src/generated/item.ts", a replaceable Studio in main's check, 2026-10-11). Written first,
  // the old tree's modules stay until the new tree and its modules are there; and the new tree
  // comes after the files it names (arrival).
  for (const path of arrival(wanted)) {
    const source = readFileSync(join(from, path));
    const target = join(dir, path);
    if (existsSync(target) && statSync(target).isFile() && readFileSync(target).equals(source))
      continue;
    stopIfAlone(target);
    // A file of the old app where the new one has a folder: it is not wanted, so it goes now.
    for (let up = dirname(target); up.startsWith(dir) && up !== dir; up = dirname(up))
      if (existsSync(up) && statSync(up).isFile()) rmSync(up, { force: true });
    mkdirSync(dirname(target), { recursive: true });
    // A file is replaced by a rename over it, never removed first: the preview's dev server
    // keeps a list of the public files it serves, and an unlink followed by an add of the same
    // path can leave it dropped (the two events are handled out of order), so a picture the
    // replacement rewrote answered 404 until a restart (a demo's mark, 2026-10-11). A rename
    // over a file is one change to the watcher, and atomic. Only a folder in the way goes first.
    if (existsSync(target) && !statSync(target).isFile()) removeWhole(target);
    const incoming = `${target}.${randomUUID()}.incoming`;
    try {
      writeFileSync(incoming, source, { mode: statSync(join(from, path)).mode });
      stopIfAlone(target);
      renameSync(incoming, target);
    } finally {
      rmSync(incoming, { force: true });
    }
    changed.push(path);
  }
  for (const path of before) {
    if (wanted.has(path)) continue;
    const target = join(dir, path);
    stopIfAlone(target);
    // Still a file: one the writes turned into a folder is the new app's now.
    if (existsSync(target) && statSync(target).isFile()) rmSync(target, { force: true });
    changed.push(path);
  }
  // Folders that are left empty go too (a page's folder under src/routes would still be a route).
  const prune = (under: string): boolean => {
    const entries = readdirSync(join(dir, under), { withFileTypes: true });
    let empty = true;
    for (const entry of entries) {
      const path = join(under, entry.name);
      if (stays(path) || !entry.isDirectory() || !prune(path)) empty = false;
    }
    if (empty && under) {
      stopIfAlone(join(dir, under));
      removeWhole(join(dir, under));
    }
    return empty;
  };
  prune("");
  return changed.map((path) => path.split(sep).join("/"));
}

type Arrival = (paths: Set<string>) => Promise<number>;

/**
 * Replaces the project in `dir`. Returns 0 when the new app is in place; otherwise it says why
 * on `io.err`, and the project is as it was unless it says the starter was used instead.
 */
export async function replaceProject(
  dir: string,
  io: Io,
  to: Replacement,
  progress: Progress = () => {},
  control?: {
    stage?: (stage: "preparing" | "drafting" | "building") => void;
    assumptions?: (assumptions: Assumption[]) => void;
    usage?: (usage: Usage) => void;
    diagnostic?: (message: string) => void;
    maxCalls?: number;
    maxTokens?: number;
    onCall?: () => void;
    onBudget?: (bound: GenerationBound) => void;
    websiteInput?: WebsiteGenerationInput;
    websiteSummary?: (summary: {
      inputDigest?: string;
      assetManifestDigest?: string;
      images?: {
        id: string;
        role: string;
        subject: string[];
        basis: string;
        needsVisualCheck: boolean;
      }[];
    }) => void;
    arrive: (write: Arrival) => Promise<number>;
  },
  /** Where a local model's call is, while one runs; nothing once it ends. Never a stage (T2913). */
  watchModel?: (model?: ModelProgress) => void,
  /** The process is stopping: a draft that fails now was stopped, and nothing takes its place. */
  stopping?: () => boolean,
  /** A pause in Studio's questions step has already stopped model calls for this build. */
  pausedBeforeDraft?: Paused,
): Promise<number> {
  if (to.timezone && !knownZone(to.timezone)) {
    io.err(`Unknown time zone "${to.timezone}". Use a name like Europe/Mariehamn.\n`);
    return 2;
  }
  const arrive = (write: Arrival) => (control ? control.arrive(write) : write(new Set()));
  // Asked before a model is called or a file written: what arrives takes the old history away,
  // damaged or not. A generation job asks for itself.
  const unusable = control ? undefined : gitUnusable(dir);
  if (unusable) {
    io.err(unusable);
    return 1;
  }
  if (to.from) {
    const from = resolve(to.from);
    if (!existsSync(join(from, "smithable.yml")) || !existsSync(join(from, "package.json"))) {
      io.err(`${to.from} is not a finished Smithable project.\n`);
      return 1;
    }
    if (`${from}${sep}`.startsWith(`${resolve(dir)}${sep}`)) {
      io.err("The project that comes in cannot be inside the one it replaces.\n");
      return 1;
    }
    if (installed(from) !== installed(dir)) {
      io.err(
        "The app that comes in needs other packages than the ones installed here (another stack profile, or packages of its own), so it cannot take this project's place.\n",
      );
      return 1;
    }
    return await arrive(async (paths) => {
      progress("arriving");
      // Only what differs is written, and nothing that is the same is touched: the preview's dev
      // server keeps running and keeps what it has compiled of the files every app shares (the
      // kit), as after any change. Measured locally, the new app answers in 1 to 3 s this way,
      // against 3 to 4 s with the server started again; on a hosted workspace, where a start is
      // 15 s, the difference is the point (docs/design/fast-start.md).
      for (const path of sync(from, dir)) paths.add(path);
      if (!control) removeTree(join(dir, ".git"));
      // The person's name for the app and their own way in, as `smithable new` writes them; the
      // files that follow from the spec are generated again (no tool runs: the tables are the same).
      if (to.name?.trim() || to.admin?.trim() || to.timezone) {
        let files: Record<string, string> = Object.fromEntries(
          NAMED_FILES.filter((f) => existsSync(join(dir, f))).map((f) => [
            f,
            treeText(join(dir, f)),
          ]),
        );
        if (to.name?.trim()) files = named(files, to.name.trim());
        if (to.admin?.trim())
          files = withoutSampleDomains(administered(files, to.admin.trim()), io);
        if (to.timezone) files = withTimeZone(files, to.timezone);
        for (const [file, text] of Object.entries(files)) {
          writeTreeFile(join(dir, file), text);
          paths.add(file);
        }
        const writes = control ? new ProjectWrites(dir) : undefined;
        const code = await generate(dir, io, { tools: false, force: false, writes });
        if (code !== 0) return code;
        for (const path of writes?.changedPaths() ?? []) paths.add(path);
      }
      // A history of its own from here (the starter's was not the person's): a commit to publish.
      const lost = control ? undefined : ensureRepository(dir);
      if (lost) io.err(NO_HISTORY);
      reopenDatabase(dir);
      return 0;
    });
  }
  if (
    to.website &&
    (!control?.websiteInput || to.describe !== undefined || to.from !== undefined)
  ) {
    io.err("A website generation needs its validated input, without describe or from.\n");
    return 2;
  }
  if (!to.describe?.trim() && !control?.websiteInput) {
    io.err('Say what comes in: "from" (a finished project) or "describe".\n');
    return 2;
  }
  // From a description: made in a folder of Studio's own, on the packages that are installed in
  // the project (a link to them), then brought in like a finished one, under the running preview. So the
  // preview is not started again for it either, and a description the model could not make an
  // app from never leaves the project empty: the starter is made instead, and the reason said.
  const options = {
    name: to.name,
    admin: to.admin,
    timezone: to.timezone,
    yes: true,
    installed: true,
  };
  // Studio's own folder until sync, new each time, never beside the project: where the project
  // runs as its own user (the workspace) that user owns the project's parent and could make or
  // move a name there first. Its files are read as Studio's, not the project user's (T1614).
  let beside = "";
  let unmark = () => {};
  const fresh = () => {
    unmark();
    if (beside) rmSync(beside, { recursive: true, force: true });
    beside = mkdtempSync(join(tmpdir(), scratchPrefix("smithable-staged-")));
    unmark = ownFolder(beside);
    symlinkSync(join(resolve(dir), "node_modules"), join(beside, "node_modules"));
    // The project's lock is the project's file: read as one, never through a link it put there.
    const lock = readTree(join(dir, "pnpm-lock.yaml"));
    if (lock) writeFileSync(join(beside, "pnpm-lock.yaml"), lock);
  };
  let said = "";
  let stage: Parameters<typeof stoppedLine>[0] = "starting";
  // What the build said, for the line it gives when no model is set up (T778).
  let told = "";
  // Said on the building page as soon as it is known, before the starter is built (T4951).
  let toldInstead = false;
  const kept: Io = {
    out: (text) => {
      told += text;
      io.out(text);
      const starter = UNCHANGED.exec(told)?.[1];
      if (!starter || toldInstead || !to.describe) return;
      toldInstead = true;
      progress(
        "building",
        undefined,
        undefined,
        `Your description could not be used this time: no AI model is set up. The ${starter} starter is made instead.`,
      );
    },
    err: (text) => {
      said += text;
    },
  };
  try {
    fresh();
    progress("drafting");
    let paused = pausedBeforeDraft;
    /** The app came from a draft kept when the AI ran out while it was being corrected. */
    let uncorrected: Paused | undefined;
    if (pausedBeforeDraft) said = `${pausedText(pausedBeforeDraft, { firstBuild: true })}\n`;
    const drafted = () =>
      create(beside, kept, to.starter, {
        onModelProgress: watchModel,
        onPaused: (pause, draftKept) => {
          if (draftKept) uncorrected = pause;
          else paused = pause;
        },
        ...options,
        policyDir: dir,
        describe: to.describe,
        answers: to.answers,
        teamSendsForm: to.teamSendsForm,
        instructions: to.instructions,
        ...(control
          ? {
              unattended: true,
              websiteInput: control.websiteInput,
              interpretSiteImages: to.website?.interpretText === true,
              websiteOwnerDescription: to.website?.ownerDescription === true,
              onWebsite: control.websiteSummary,
              sampleData: false,
              pictureData: Boolean(control.websiteInput),
              maxCalls: control.maxCalls,
              maxTokens: control.maxTokens ?? 150_000,
              onCall: control.onCall,
              onBudget: control.onBudget,
              onStage: (now: "preparing" | "drafting" | "building") => {
                stage = now;
                control.stage?.(now);
              },
              onAssumptions: control.assumptions,
              onUsage: control.usage,
              onDiagnostic: control.diagnostic,
            }
          : {
              onStage: (now: "preparing" | "drafting" | "building") => {
                stage = now;
              },
            }),
        onDraft: (files, assumptions) => {
          if (!control) progress("building", files, assumptions);
        },
      });
    // A description always ends in an app: a throw is a failed draft too. A durable job is a
    // website's build, which never turns into a starter by itself (Johan, 2026-12-23).
    let made: number;
    try {
      made = to.interrupted || pausedBeforeDraft ? 1 : await drafted();
    } catch (error) {
      if (control) throw error;
      said += `${error instanceof Error ? error.message : String(error)}\n`;
      made = 1;
    }
    if (made !== 0 && (control || stopping?.())) {
      io.err(said);
      return made;
    }
    if (made === 0 && uncorrected) {
      mkdirSync(join(beside, "data", ".smithable"), { recursive: true });
      writeFileSync(
        join(beside, "data", ".smithable", "notice.txt"),
        `${keptDraftText(uncorrected)}\n`,
      );
    }
    if (made !== 0) {
      const stopped = stage;
      // The draft's own failure right before the line that says so, not before the starter's
      // build: the service reads only the lines just above it (T1759). Said also when the
      // starter fails or throws.
      // Whether the starter's last error output ended its line: the marker, on the same stream,
      // is a line of its own.
      let ended = true;
      const starterIo: Io = {
        out: io.out,
        err: (text) => {
          if (text) ended = text.endsWith("\n");
          io.err(text);
        },
      };
      const tell = () => {
        if (!ended) io.err("\n");
        if (said) io.err(said.endsWith("\n") ? said : `${said}\n`);
        io.err(stoppedLine(stopped));
      };
      const starter = to.starter ?? describedStarter(answeredWith(to.describe ?? "", to.answers));
      const why = paused
        ? paused.reason === "change"
          ? "it used as much AI as one change may"
          : "free building is paused"
        : to.interrupted
          ? "making the app was interrupted twice"
          : draftFailure(said);
      const explanation = paused
        ? pausedText(paused, { firstBuild: true })
        : `Your description could not be used this time: ${why}.`;
      const instead = `${explanation} The ${starter} starter is made instead.`;
      try {
        fresh();
        progress("building", undefined, undefined, instead);
        // The starter as it is, kept as private as the description asks (T778), never plain.
        made = await create(beside, starterIo, starter, {
          ...options,
          policyDir: dir,
          // What was closed to visitors is said here too, as with a draft (T4951).
          onDraft: (files, assumptions) => progress("building", files, assumptions),
          // What was answered keeps the starter as private as it would the draft (T4951).
          answers: to.answers,
          ...(to.describe
            ? {
                describe: to.describe,
                yes: true,
                starterOnly: why.replace(/^./, (c) => c.toUpperCase()),
              }
            : {}),
        });
      } finally {
        tell();
      }
      if (made !== 0) return made;
      if (!paused)
        io.err(`Could not make the app from the description (${why}); starting from ${starter}.\n`);
      mkdirSync(join(beside, "data", ".smithable"), { recursive: true });
      writeFileSync(
        join(beside, "data", ".smithable", "notice.txt"),
        starterNotice(
          beside,
          `${paused ? explanation : `The description could not be used this time: ${why}.`} This is the ${starter} starter; your words are in Smith's box, to send again or change.`,
        ),
      );
      if (to.describe) writeFileSync(join(beside, DESCRIBED), to.describe.trim());
    }
    // No model: the starter unchanged, said in Studio as its notice too (T778, Fable M647).
    const [unchanged] = UNCHANGED.exec(told) ?? [];
    if (made === 0 && unchanged) {
      mkdirSync(join(beside, "data", ".smithable"), { recursive: true });
      writeFileSync(
        join(beside, "data", ".smithable", "notice.txt"),
        starterNotice(
          beside,
          to.describe
            ? `${unchanged} Your words are in Smith's box, to send again or change.`
            : unchanged,
        ),
      );
      if (to.describe) writeFileSync(join(beside, DESCRIBED), to.describe.trim());
    }
    return await arrive(async (paths) => {
      progress("arriving");
      unmark();
      for (const path of sync(beside, dir)) paths.add(path);
      // A history of its own from here, as for a finished one above (T2466): without it a reload,
      // an undo or a publish of the new app is refused as having no history.
      // Not yet in a hosted workspace (a project user set): the release after #1658 saw a described
      // app's preview never answer there, cause not found (T2548); the old history still goes.
      if (!control) {
        removeTree(join(dir, ".git"));
        const lost = projectUser() ? undefined : ensureRepository(dir);
        if (lost) io.err(NO_HISTORY);
      }
      reopenDatabase(dir);
      return 0;
    });
  } finally {
    unmark();
    if (beside) rmSync(beside, { recursive: true, force: true });
  }
}

// Run as the project's user where one is configured (as-project.ts).
export const sync = asProject("sync", syncHere);
