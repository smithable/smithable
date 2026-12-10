import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { type Assumption, describedWith, type Proposal, searchPhrases } from "@smithable/ai";
import {
  applyOperations,
  BUILT_IN_THEMES,
  type Diagnostic,
  EDITABLE_FILES,
  editAsOperations,
  findOperation,
  type OperationArgs,
  sameContent,
  themeThumbnail,
  type Verification,
  validateContent,
  validateSpec,
  verificationBefore,
} from "@smithable/core";
import { describeChange } from "@smithable/index";
import {
  aiDestinations,
  aiInEu,
  applyProposal,
  proposalOutcome,
  proposeFor,
  providersFor,
  speechProviders,
  usageLine,
} from "./ask.js";
import { betaObserver, readBeta } from "./beta.js";
import { cardTexts } from "./card.js";
import {
  type ChangeTiming,
  changeLine,
  changeTiming,
  during,
  type Followed,
  lapped,
} from "./change-timing.js";
import { logTokens } from "./context.js";
import { customize } from "./customize.js";
import { devServerEnv } from "./dev.js";
import { readFilm, sizeProblems } from "./film-check.js";
import { backFromFix, rememberBeforeFix } from "./fix-open.js";
import {
  generationId,
  generationReceipt,
  generationRunning,
  hasGenerationReceipt,
  startGeneration,
} from "./generation-job.js";
import { asMade, git, ownRepository, trailer, uncommittedRefusal } from "./git.js";
import { hostedLevel } from "./hosted-level.js";
import { type Io, lapFrom, tool } from "./io.js";
import { lookContext } from "./look-context.js";
import { mintLookTicket } from "./look-ticket.js";
import { mcpServer } from "./mcp.js";
import { hostedMediaSource, hostRecord, mediaSyncer } from "./media-cache.js";
import { milestones, nameMilestone } from "./milestones.js";
import { modelUsage } from "./model-usage.js";
import { openQuestions } from "./new.js";
import {
  closeOldVersion,
  OLD_HOST,
  oldVersionsOffered,
  openOldVersion,
  openVersion,
  SUPERSEDED,
} from "./old-version.js";
import { BATCH_STEPS, type Outcome, projectFiles, runOperation } from "./op.js";
import { readOutbox } from "./outbox.js";
import {
  type LibraryVersion,
  librarySlots,
  libraryVersion,
  linkedRecordPath,
  placedRealistic,
} from "./picture-style.js";
import { declaredPlugins, loadPlugins, pluginPath } from "./plugins.js";
import {
  PREVIEW_TOKEN_DIGEST,
  PREVIEW_TOKEN_HEADER,
  previewConfig,
  previewTokenOf,
  tokenDigest,
  writePreviewConfig as writeConfig,
} from "./preview-editor.js";
import { previewProcess } from "./preview-process.js";
import { ProjectBusyError, withProjectMutationSync } from "./project-mutation.js";
import { projectRevision } from "./project-revision.js";
import { warmTools } from "./project-worker.js";
import { labOf, proposalOf, reloadPicture, reloadSamples, reloadTexts } from "./proposal.js";
import { redo, redoTarget } from "./redo.js";
import { releaseReview } from "./release-review.js";
import {
  type AskingStage,
  type MakingStage,
  type Replacement,
  reopenDatabase,
  replaceProject,
} from "./replace.js";
import {
  buildFeedback,
  buildReport,
  feedbackFailure,
  recordFailure,
  reportChoice,
  reportText,
  sendFeedback,
  sendReport,
  setReportChoice,
  specFilesOf,
  traceIdOf,
} from "./report.js";
import { restore } from "./restore.js";
import { projectIndex } from "./rules.js";
import { doorAt, projectPeople } from "./sample-people.js";
import { sampleRunner } from "./sample-run.js";
import {
  childOptions,
  loadsNoProjectCode,
  readOwn,
  readTreeOrNone,
  readTreeText,
  studioToken,
} from "./secrets.js";
import { catalogPictureUrl, publicCatalog } from "./studio-image-catalog.js";
import { StudioInkWash } from "./studio-ink-wash.js";
import {
  pictureHashes,
  pictureStyleCards,
  pinnedPictureVersion,
  stylePreview,
  verifiedLibraryPreview,
} from "./studio-picture-styles.js";
import { translate } from "./translate.js";
import { changeTree } from "./tree-files.js";
import { type UndoPreview, undo, undoChange, undoLatest } from "./undo.js";
import { loadSpec, projectTranslations } from "./validate.js";
import { countConsequences, customUsers, environment, readKept, verify } from "./verify.js";
import { warmPreview } from "./warm.js";

/** The changes a Look panel or a section form tries on, which Cancel undoes by their id. */
const TRY_ONS = [
  "setTheme",
  "resetThemeOverride",
  "setPictureStyle",
  "setAiBadge",
  "setSectionLook",
  "setSectionPicture",
  "setSectionFilm",
];

/** The built Studio app (apps/studio), next to the CLI in the repository. */
/** A message shown once when Studio next opens, e.g. why a description could not be used. */
export const NOTICE = "data/.smithable/notice.txt";
/** Why this app is the starter and not the one described, kept while the app is (T1577). */
export const FALLBACK = "data/.smithable/fallback.txt";
// Installed from npm, the Studio app travels in the package (studio/, scripts/prepack.mjs); in the
// repository it is apps/studio's own build.
const PACKAGED = new URL("../studio/", import.meta.url).pathname;
const STUDIO = existsSync(join(PACKAGED, "index.html"))
  ? PACKAGED
  : new URL("../../../apps/studio/dist/", import.meta.url).pathname;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
};

/** One entry of the change trace (ARCHITECTURE §9.7), from the project's Git history. */
export interface TraceEntry {
  /** The change's commit. */
  id: string;
  description: string;
  at: string;
  /** The generator (no model), or the tier of the model that proposed the change. */
  engine: "generator" | "local model" | "Smithable model" | "frontier model";
  model?: string;
  tokens: number;
  cost?: number;
  currency?: "EUR" | "USD";
  ms?: number;
  undone: boolean;
  isUndo: boolean;
  /** The operation, for the Builder to word it like its summary; an undo has the undone one. */
  operation?: { op: string; args: Record<string, unknown> };
  /** The files it changed that a person edits: the spec files and src/custom/** (Code mode). */
  files: string[];
  /** The generated files under src/ it rewrote: Studio reloads the preview for none of them when all are words modules. */
  rewritten: string[];
  /** What the person asked a model, for a change it made (several changes may share one). */
  request?: string;
  /**
   * Its undo, while it is the newest change, puts the dev database back as it was before it (a
   * snapshot was kept); otherwise undo puts back the files and the records stay (A 232).
   */
  snapshot: boolean;
  /** The name a person gave this point, to find it again (milestones.ts). */
  milestone?: string;
  /** Its number, #12, in the order made (ask-flows.md §8); none for a change made before them. */
  number?: number;
  /** The number of the undo that took it back, or for an undo the number of what it undid. */
  undoneBy?: number;
  undoes?: number;
}

/** A file a person edits, as opposed to the generated ones (docs/design/studio-changes.md §3). */
export const ownFile = (path: string) => path in EDITABLE_FILES || path.startsWith("src/custom/");

/**
 * An editSpec of a whole file whose text says the same as the file (formatting, whitespace or
 * comments apart): formatting is never a change (docs/design/studio-v3.md §7), so the daemon
 * answers as if done and writes nothing; the formatted text reaches the file with the next edit.
 */
/**
 * Whether the bytes begin as a file of the extension's kind does (webp, avif, jpeg, png): its
 * header, not its name. An AVIF may name itself mif1 first and avif among its other brands.
 */
export function pictureBytes(bytes: Uint8Array, ext: string): boolean {
  if (bytes.byteLength < 16) return false;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (ext === "webp") return ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP";
  if (ext === "png") return ascii(0, 8) === "\x89PNG\r\n\x1a\n";
  if (ext === "jpg" || ext === "jpeg")
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (ext !== "avif" || ascii(4, 8) !== "ftyp") return false;
  // The ftyp box: its length, the major brand at 8, the minor version at 12, other brands from 16.
  const box = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
  if (box < 16 || box > bytes.byteLength || box % 4) return false;
  const brands = [8, ...Array.from({ length: (box - 16) / 4 }, (_, k) => 16 + 4 * k)];
  return brands.some((at) => /^avi[fs]$/.test(ascii(at, at + 4)));
}

/**
 * Why a picture a change brings is refused, or undefined. The Look tab's logo brings one, and a
 * section's picture (setSectionPicture): under public/images/, at most 2 MB. The logo has no
 * smaller copies, so a file written over one with the same name never leaves another picture's
 * widths pointing at the old picture. A section's picture is a new file, named as its src, never
 * one that is there (a library picture with its record, or another section's), and a picture file
 * by its bytes, not only by its name. A hero's film (setSectionFilm) is a new MP4 named as its
 * src, read against section-film.md §2 as `smithable validate` reads it, each broken rule named.
 */
export function pictureRefusal(
  operation: string,
  path: unknown,
  bytes: Uint8Array | undefined,
  args: Record<string, unknown> = {},
  there: (path: string) => boolean = () => false,
): string | undefined {
  if (operation === "setSectionPicture") {
    if (
      typeof path !== "string" ||
      !/^public\/images\/[\w-][\w.-]*\.(webp|avif|jpe?g|png)$/.test(path) ||
      path !== `public/${String(args.src)}` ||
      !bytes ||
      bytes.byteLength > 2 * 1024 * 1024 ||
      !pictureBytes(bytes, path.slice(path.lastIndexOf(".") + 1))
    )
      return "A picture must be a webp, avif, jpg or png file of at most 2 MB.";
    if (there(path)) return `${path} is already there: a new picture gets a name of its own.`;
    return undefined;
  }
  if (operation === "setSectionFilm") {
    if (
      typeof path !== "string" ||
      !/^public\/images\/[\w-][\w.-]*\.mp4$/.test(path) ||
      path !== `public/${String(args.src)}` ||
      !bytes
    )
      return "A film must be an MP4 file.";
    if (bytes.byteLength > 50_000_000) return sizeProblems(bytes.byteLength).join(" ");
    const { problems } = readFilm(bytes);
    if (problems.length) return problems.join(" ");
    if (there(path)) return `${path} is already there: a new film gets a name of its own.`;
    return undefined;
  }
  if (operation !== "setLogo")
    return "Only the logo, a section's picture and a hero's film are uploaded with a change.";
  if (
    typeof path !== "string" ||
    !/^public\/images\/[\w-][\w.-]*\.(webp|avif|jpe?g|png|svg)$/.test(path) ||
    !bytes ||
    bytes.byteLength === 0 ||
    bytes.byteLength > 2 * 1024 * 1024
  )
    return "A picture must be a webp, avif, jpg, png or svg file of at most 2 MB.";
  return undefined;
}

export function unchangedEdit(dir: string, name: string, args: Record<string, unknown>): boolean {
  if (name !== "editSpec" || typeof args.text !== "string" || args.path) return false;
  const file = typeof args.file === "string" ? args.file : "smithable.yml";
  if (!(file in EDITABLE_FILES)) return false;
  const path = join(dir, file);
  return existsSync(path) && sameContent(readFileSync(path, "utf8"), args.text);
}

const ENGINES = {
  generator: "generator",
  local: "local model",
  smithable: "Smithable model",
  frontier: "frontier model",
} as const;

/** The trace as last read, by the head it was read at: Studio asks for it on every poll. */
let traced: { dir: string; head: string; entries: TraceEntry[] } | undefined;

export function trace(dir: string): TraceEntry[] {
  // Only the app's own history: a repository around it is someone else's.
  if (!ownRepository(dir)) return [];
  const named = milestones(dir);
  // A milestone named or taken away moves no head: the names are part of what was read.
  const head = git(dir, ["rev-parse", "HEAD"]);
  const at = head.ok ? `${head.out} ${JSON.stringify([...named])}` : undefined;
  if (at && traced?.dir === dir && traced.head === at) return traced.entries;
  const entries = readTrace(dir, named);
  traced = at ? { dir, head: at, entries } : undefined;
  return entries;
}

/**
 * An edit of a file's whole text (Code mode), in the words of a change made in No code (studio-v3.md
 * §3): the file before and after the commit read as operations (core's editAsOperations), each
 * worded like the Changes window words it, the parts it cannot read named; undefined when the
 * edit reads as nothing, or the operation is another.
 */
export function editWords(
  dir: string,
  sha: string,
  operation: TraceEntry["operation"] | undefined,
): string | undefined {
  if (
    operation?.op !== "editSpec" ||
    operation.args.path ||
    typeof operation.args.text !== "string"
  )
    return undefined;
  const file = typeof operation.args.file === "string" ? operation.args.file : "smithable.yml";
  const before = git(dir, ["show", `${sha}^:${file}`]);
  const after = git(dir, ["show", `${sha}:${file}`]);
  if (!before.ok || !after.ok) return undefined;
  const read = editAsOperations(before.out, after.out, file);
  if (!read) return undefined;
  const spec = file === "smithable.yml" ? after : git(dir, ["show", `${sha}:smithable.yml`]);
  const ir = spec.ok ? validateSpec({ path: "smithable.yml", text: spec.out }).ir : undefined;
  const content =
    ir && file === "smithable.content.yml"
      ? validateContent({ path: file, text: after.out }, ir).content
      : undefined;
  const words = read.operations.map(
    (o) =>
      (ir && describeChange(o.op, o.args, ir, content)) ??
      findOperation(o.op)?.describe(o.args as never, ir as never) ??
      o.op,
  );
  const list = (items: string[]) =>
    items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  const parts = [...words, ...(read.other.length ? [`edited ${list(read.other)}`] : [])];
  if (parts.length === 0) return undefined;
  const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
  return parts.length <= 3
    ? parts.map(sentence).join("; ")
    : `${parts.length} changes in ${file}: ${parts.slice(0, 2).map(sentence).join("; ")}; and ${parts.length - 2} more`;
}

function readTrace(dir: string, named: Map<string, string>): TraceEntry[] {
  // Each commit's fields, then (after \x1d) the files it changed, one a line.
  const log = git(dir, ["log", "--name-only", "--format=%x1e%H%x1f%s%x1f%aI%x1f%b%x1d"]);
  if (!log.ok) return [];
  const records = log.out.split("\x1e").filter((e) => e.trim());
  const entries = records.map((r) => r.split("\x1d")[0] ?? "");
  const files = new Map(
    records.map((r) => {
      const [head = "", names = ""] = r.split("\x1d");
      return [head.trim().split("\x1f")[0] ?? "", names.split("\n").filter(Boolean)];
    }),
  );
  const changed = (sha: string) => (files.get(sha) ?? []).filter(ownFile);
  const rewritten = (sha: string) =>
    (files.get(sha) ?? []).filter((n) => n.startsWith("src/") && !ownFile(n));
  const reverted = new Set(
    entries.flatMap((e) => [...e.matchAll(/This reverts commit ([0-9a-f]{40})/g)].map((m) => m[1])),
  );
  // Each change's number, and which change's undo took it back.
  const numbers = new Map<string, number>();
  const revertedBy = new Map<string, string>();
  for (const e of entries) {
    const [sha = "", , , body = ""] = e.trim().split("\x1f");
    const n = Number(trailer(body, "Smithable-Change"));
    if (n) numbers.set(sha, n);
    const of = /This reverts commit ([0-9a-f]{40})/.exec(body)?.[1];
    if (of) revertedBy.set(of, sha);
  }
  const operations = new Map(
    entries.flatMap((e) => {
      const [sha = "", , , body = ""] = e.trim().split("\x1f");
      const op = trailer(body, "Smithable-Op");
      return op ? [[sha, JSON.parse(op) as TraceEntry["operation"]]] : [];
    }),
  );
  return entries.flatMap((entry) => {
    const [sha = "", subject = "", at = "", body = ""] = entry.trim().split("\x1f");
    const isUndo = subject.startsWith('Revert "smithable: ');
    if (!(subject.startsWith("smithable: ") || isUndo) || subject === "smithable: start of history")
      return [];
    // A change that set the project up for its owner (op --setup) is not one of the owner's.
    if (trailer(body, "Smithable-Setup")) return [];
    const ms = /^(\d+) ms$/.exec(trailer(body, "Smithable-Duration") ?? "")?.[1];
    const undone = isUndo ? (/This reverts commit ([0-9a-f]{40})/.exec(body)?.[1] ?? "") : sha;
    const operation = operations.get(undone);
    // An edit made in Code, in the words of what it did.
    const edited = editWords(dir, undone, operation);
    const ai = trailer(body, "Smithable-AI");
    const model = ai
      ? (JSON.parse(ai) as {
          request?: string;
          tier: keyof typeof ENGINES;
          model: string;
          tokens: number;
          cost: number;
          currency?: "EUR" | "USD";
        })
      : undefined;
    return [
      {
        id: sha,
        description: isUndo
          ? `Undid: ${edited ?? subject.slice(19, -1)}`
          : (edited ?? subject.slice(11)),
        // In UTC like every other time Studio keeps: the thread orders its lines by this text.
        at: new Date(at).toISOString(),
        // A change a wording rule read, or none a model made: the generator's (tier 0).
        engine: model?.tier ? ENGINES[model.tier] : ("generator" as const),
        tokens: model?.tokens ?? 0,
        ...(model
          ? { model: model.model, cost: model.cost, currency: model.currency ?? "EUR" }
          : {}),
        ...(ms ? { ms: Number(ms) } : {}),
        undone: reverted.has(sha),
        isUndo,
        ...(operation ? { operation } : {}),
        files: changed(sha),
        rewritten: rewritten(sha),
        ...(model?.request ? { request: model.request } : {}),
        snapshot: !isUndo && (trailer(body, "Smithable-Snapshot") ?? "none") !== "none",
        ...(named.has(sha) ? { milestone: named.get(sha) } : {}),
        ...(numbers.has(sha) ? { number: numbers.get(sha) } : {}),
        ...(numbers.has(revertedBy.get(sha) ?? "")
          ? { undoneBy: numbers.get(revertedBy.get(sha) ?? "") }
          : {}),
        ...(isUndo && numbers.has(undone) ? { undoes: numbers.get(undone) } : {}),
      },
    ];
  });
}

/**
 * One change opened (GET /api/change/<id>): the patch of the person's files (all of it with
 * `all`), the number of other files it changed, and the editable files before and after it.
 */
export function changeDetail(dir: string, id: string, all = false) {
  if (!/^[0-9a-f]{40}$/.test(id) || !git(dir, ["cat-file", "-e", `${id}^{commit}`]).ok)
    return undefined;
  const names = git(dir, ["show", "--format=", "--name-only", id]).out.split("\n").filter(Boolean);
  const own = names.filter(ownFile);
  const parent = git(dir, ["rev-parse", "--verify", "--quiet", `${id}^`]);
  // (git() trims its output, so a file comes back without its final newline.)
  const at = (rev: string) =>
    Object.fromEntries(
      Object.entries(EDITABLE_FILES).flatMap(([path, key]) => {
        const shown = git(dir, ["show", `${rev}:${path}`]);
        return shown.ok ? [[key, shown.out]] : [];
      }),
    );
  return {
    patch:
      all || own.length
        ? git(dir, ["show", "--format=", id, ...(all ? [] : ["--", ...own])]).out
        : "",
    generated: names.length - own.length,
    before: parent.ok ? at(parent.out.trim()) : {},
    after: at(id),
  };
}

/**
 * Why a request may not reach Studio, if it may not. On this machine only this machine's own
 * addresses count, so a web page cannot reach the API through DNS rebinding. Behind a proxy
 * (--host) with a token (SMITHABLE_STUDIO_TOKEN), only requests carrying it: the proxy adds it,
 * so nothing else on the network can use Studio.
 */
export function refusal(
  headers: IncomingMessage["headers"],
  host: string | undefined,
  token: string | undefined,
  method = "GET",
  path = "/",
): { status: number; message: string } | undefined {
  // A change comes from Studio's own page: JSON with Studio's header (which a form or a simple
  // request from another site cannot send), and no other site's origin. MCP clients are not
  // pages and send no origin: one that names another site is a page there (MCP's own advice).
  const sameSite = !headers.origin || URL.parse(headers.origin)?.host === headers.host;
  if (path === "/mcp" && !sameSite)
    return { status: 403, message: "Only Studio's own page or an MCP client may use /mcp." };
  if (!["GET", "HEAD"].includes(method) && path !== "/mcp") {
    if (
      headers["x-smithable"] !== "1" ||
      !String(headers["content-type"] ?? "").startsWith("application/json") ||
      !sameSite
    )
      return { status: 403, message: "Only Studio's own page can make changes." };
  }
  if (!host) {
    const name = (headers.host ?? "").replace(/:\d+$/, "");
    return ["localhost", "127.0.0.1", "[::1]"].includes(name)
      ? undefined
      : { status: 403, message: "Unknown host." };
  }
  if (!token) return undefined;
  const given = headers["x-smithable-studio-token"];
  // Both hashed first, so the compare takes the same time whatever the length given: a length
  // check before it would say how long the token is (a second reviewer, 2026-10-17).
  const digest = (text: string) => createHash("sha256").update(text).digest();
  const ok = typeof given === "string" && timingSafeEqual(digest(given), digest(token));
  return ok ? undefined : { status: 401, message: "Studio needs its token." };
}

/**
 * Whether the person is an administrator, for the content lab (T2471). On a person's own machine
 * Studio has one person and no sign-in: whoever runs it. Behind the service, only when the
 * service says so with its own header, which it sets for an administrator and strips from what
 * the browser sends; Studio trusts it only with its token set, so nobody reaching Studio
 * directly can claim it (with --insecure, nobody is an administrator).
 */
export const labAdmin = (
  headers: IncomingMessage["headers"],
  host: string | undefined,
  token: string | undefined,
): boolean => !host || (Boolean(token) && headers["x-smithable-service-admin"] === "1");

/**
 * `smithable studio [dir]`: the local daemon (ARCHITECTURE §11). It runs the app's dev
 * server as the preview (the Local runtime) and serves the Studio app with a small API:
 * the project, operations, undo, the last change's diff, and events.
 */
/** The most a request to Studio may carry: a change with a picture it brings (base64) fits. */
export const BODY_MAX = 20_000_000;

export class TooLarge extends Error {
  constructor() {
    super(`The request is larger than ${BODY_MAX / 1_000_000} MB.`);
  }
}

/** A request's JSON body, refused past `max` bytes: by its stated length before anything is read, and while it is read. */
/** A picture of the project's as Studio serves it: the project's own file, or none. */
export const projectImage = (dir: string, path: string): Buffer | undefined =>
  readTreeOrNone(join(dir, "public", "images", path), 32 << 20);

/**
 * A stored file's copy as Studio serves it (media-storage.md): `<id>/w<width>.webp` under
 * public/media/, where the workspace fetched it; none before the fetch.
 */
export const projectMedia = (dir: string, path: string): Buffer | undefined =>
  /^m_[0-9a-hjkmnp-tv-z]{26}\/w[1-9]\d{1,3}\.webp$/.test(path)
    ? readTreeOrNone(join(dir, "public", "media", path), 32 << 20)
    : undefined;

/**
 * The project's own pictures for the Photos panel (media-storage.md §6): plain files of a picture
 * type under public/images/, in up to two folders below it too (a starter's gallery, T1818),
 * through no link; sorted.
 */
export function projectPhotos(dir: string): string[] {
  const images = join(dir, "public", "images");
  // A folder or file removed while it is read is left out, never a failed list.
  const is = (path: string, kind: "isFile" | "isDirectory") => {
    try {
      return lstatSync(path)[kind]();
    } catch {
      return false;
    }
  };
  if (!is(join(dir, "public"), "isDirectory") || !is(images, "isDirectory")) return [];
  const found: string[] = [];
  const visit = (folder: string, at: string, depth: number) => {
    let names: string[];
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names) {
      if (!/^[\w-][\w.-]*$/.test(name)) continue;
      const path = join(folder, name);
      if (/\.(webp|avif|jpe?g|png)$/i.test(name) && is(path, "isFile")) found.push(`${at}${name}`);
      else if (depth < 3 && is(path, "isDirectory")) visit(path, `${at}${name}/`, depth + 1);
    }
  };
  visit(images, "images/", 1);
  return found.sort();
}

/**
 * An SVG without obvious scripts, objects, handlers or script links. Each pass may bring a new one
 * together from the pieces around what it took out, so it runs until nothing changes; one still
 * changing after ten passes is refused (undefined). Full defence is the sandbox every server sends
 * with a picture.
 */
export function cleanSvg(text: string): string | undefined {
  let rounds = 0;
  let before: string;
  do {
    if (++rounds > 10) return undefined;
    before = text;
    let previous: string;
    let passes = 0;
    do {
      if (++passes > 10) return undefined;
      previous = text;
      text = text.replace(
        /<(script|foreignObject|iframe|object|embed|animate|set|handler)[\s\S]*?(<\/\1>|\/>|>)/gi,
        "",
      );
    } while (text !== previous);
    passes = 0;
    do {
      if (++passes > 10) return undefined;
      previous = text;
      text = text.replace(/\bon[a-z]+\s*=\s*(?:'[^']*'|"[^"]*"|[^\s>]+)/gi, "");
    } while (text !== previous);
    passes = 0;
    do {
      if (++passes > 10) return undefined;
      previous = text;
      text = text.replace(
        /(?:href|xlink:href)\s*=\s*['"]?(?:&#[xX]?[0-9a-fA-F]+;|javascript:|data:text\/html)[^'">\s]*/gi,
        "",
      );
    } while (text !== previous);
  } while (text !== before);
  return text;
}

/**
 * A declared plugin's code as Studio serves it to the tab: the project's own file, or none, and
 * none where Studio loads no project code (hosted, beside a secret): the tab is Studio's origin.
 */
export const projectPlugin = (dir: string, name: string): Buffer | undefined =>
  !loadsNoProjectCode() && declaredPlugins(dir).includes(name)
    ? readTreeOrNone(pluginPath(dir, name))
    : undefined;

/** The plugins the tab imports, with a version for its module cache; none where projectPlugin serves none. */
export const tabPlugins = (dir: string): { name: string; version: number }[] =>
  loadsNoProjectCode()
    ? []
    : declaredPlugins(dir)
        .filter((name) => existsSync(pluginPath(dir, name)))
        .map((name) => ({ name, version: statSync(pluginPath(dir, name)).mtimeMs }));

export async function readJson(
  chunks: AsyncIterable<Buffer | string>,
  length: string | undefined,
  max = BODY_MAX,
): Promise<Record<string, unknown>> {
  if (Number(length ?? 0) > max) throw new TooLarge();
  const parts: Buffer[] = [];
  let size = 0;
  for await (const chunk of chunks) {
    const part = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    size += part.length;
    if (size > max) throw new TooLarge();
    parts.push(part);
  }
  return JSON.parse(Buffer.concat(parts).toString("utf8") || "{}") as Record<string, unknown>;
}

/**
 * A dev server line about a module the project no longer has, within ten seconds of the app being
 * replaced: the old app's route tree asked for it while the files were exchanged ("Failed to load
 * url /src/generated/item.ts"), so it is about the app that was there, not this one.
 */
export function oldAppEcho(
  line: string,
  dir: string,
  replacedAt: number,
  now = Date.now(),
): boolean {
  if (!replacedAt || now - replacedAt > 10_000) return false;
  const path = /Failed to load url (\/src\/[^\s?]+)/.exec(line)?.[1];
  return path !== undefined && !existsSync(join(dir, path));
}

export function studioRequestUrl(
  target: string | undefined,
  json: (body: { ok: false; output: string }, status: number) => void,
): URL | null {
  const url = URL.parse(target ?? "/", "http://localhost");
  if (!url) json({ ok: false, output: "Invalid request target." }, 400);
  return url;
}

export async function studio(
  dir: string,
  io: Io,
  port: number,
  options: {
    host?: string;
    previewUrl?: string;
    home?: string;
    insecure?: boolean;
    /**
     * The project may be replaced by another app, once (a hosted workspace that waits for
     * whoever claims it; docs/design/fast-start.md). Never for a person's own project.
     */
    replaceable?: boolean;
  } = {},
): Promise<number> {
  // On the network, Studio without a token would let anyone who reaches it change the project:
  // a workspace image started without one refuses to run rather than run open.
  if (options.host && !studioToken() && !options.insecure) {
    io.err(
      `Studio would listen on ${options.host} without a token. Set SMITHABLE_STUDIO_TOKEN (the proxy sends it as X-Smithable-Studio-Token), or pass --insecure to allow anyone who can reach it to change the project.\n`,
    );
    return 1;
  }
  const { ir, path } = loadSpec(dir, io);
  if (!ir) {
    if (!existsSync(path))
      io.err(
        "To create a project, run `smithable new my-app`, then run `smithable studio` inside `my-app`.\n",
      );
    return 1;
  }
  if (!existsSync(join(STUDIO, "index.html"))) {
    io.err("The Studio app is not built: run `pnpm build` in the Smithable repository.\n");
    return 1;
  }
  const previewPort = port + 1;
  // The local Vite listener may resolve localhost to either loopback family.
  const localPreview = `http://localhost:${previewPort}`;
  const preview = options.previewUrl ?? localPreview;
  // Two identities for the look editor. The preview's, `previewId`, is fixed for this Studio run:
  // it goes in the preview's config and in its tickets, and the frame answers to it. The project's,
  // `lookProject`, is new every time the app is replaced by another (Smith's new draft): an Apply
  // or a Save asked for the old one is refused (/api/op's check). Only the first is written to the
  // preview's config, so a change never touches that file: a running dev server restarts when it
  // changes.
  const previewId = randomUUID();
  let lookProject = randomUUID();
  const inkWash = new StudioInkWash();
  let catalogPreviews = new Set<string>();
  const pictureOffers = new Map<
    string,
    { project: string; version: LibraryVersion; hashes: string; expires: number }
  >();
  const configuredParent = process.env.STUDIO_ORIGIN;
  const parentUrl = configuredParent ? URL.parse(configuredParent) : undefined;
  const lookOrigins = options.host
    ? parentUrl &&
      parentUrl.origin === configuredParent &&
      ["https:", "http:"].includes(parentUrl.protocol)
      ? [parentUrl.origin]
      : []
    : [`http://localhost:${port}`, `http://127.0.0.1:${port}`];
  // The key that signs the look editor's preview tickets (look-ticket.ts): a secret of its own,
  // new each start and never the Studio bearer, since the preview's process holds it in full
  // (SMITHABLE_LOOK_KEY) to verify tickets. Of the Studio bearer the preview gets the digest only.
  const lookKey = randomBytes(32).toString("hex");
  // Behind a proxy the preview takes a credential of its own on every request (the editor plugin's
  // guard), derived from Studio's token and refused by Studio; the daemon's own requests to it carry
  // it too. The preview's process gets the credential's digest only, and Studio's token never.
  const hostToken = options.host ? studioToken() : undefined;
  const previewToken = hostToken ? previewTokenOf(hostToken) : undefined;
  const previewHeaders: Record<string, string> = previewToken
    ? { [PREVIEW_TOKEN_HEADER]: previewToken }
    : {};
  // Neither Studio's token nor the model key: the app's code runs in this process (secrets.ts).
  const previewEnv = childOptions().env;
  if (previewToken) previewEnv[PREVIEW_TOKEN_DIGEST] = tokenDigest(previewToken);
  previewEnv.SMITHABLE_LOOK_KEY = lookKey;
  // The development door's secret (sample-users.md §4), new each start: the sample users act
  // through it, and nobody without it can, a hosted preview's visitors included.
  const doorSecret = randomBytes(24).toString("hex");
  previewEnv.DEV_DOOR_SECRET = doorSecret;
  const logs: string[] = [];
  const clients = new Set<ServerResponse>();
  const send = (event: string, data: unknown) => {
    for (const client of clients)
      client.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  // The beta file written by the hosted service at a sandbox's hand-over (smith-first.md §8): its
  // facts sent to the page when it changes, without reloading anything.
  // Sampled against the state the page was last given, by an event or a project read (T2655).
  const beta = betaObserver(
    () => readBeta(dir),
    (value) => send("beta", value),
  );
  setInterval(beta.sample, 2000).unref();
  // When the app was last replaced: the dev server's last word about the old app's modules comes
  // just after, and is not about the app that is here now.
  let replacedAt = 0;
  const log = (text: string) => {
    for (const line of text.split("\n").filter((l) => l.trim())) {
      if (oldAppEcho(line, dir, replacedAt)) continue;
      logs.push(line);
      if (logs.length > 500) logs.shift();
      send("log", line);
    }
  };

  /** The preview's failure to answer, recorded once until it answers (and its report sent once). */
  let stuck: { report?: "sent" | "offer" } | undefined;
  const previewAnswers = () =>
    fetch(`${localPreview}/health`, {
      headers: previewHeaders,
      signal: AbortSignal.timeout(2000),
    }).then(
      (answer) => answer.ok,
      () => false,
    );
  /**
   * Tells Studio to reload the preview once the dev server has taken in a change: a moment
   * first (TanStack Start is still rebuilding after its watcher goes quiet), then the editor
   * plugin's /__smithable/settled. Reloading earlier can leave the preview's request hanging;
   * an operation that finished quickly made that likely. The operation's own answer does not
   * wait for this.
   */
  const settled = () =>
    new Promise((r) => setTimeout(r, 800))
      .then(() =>
        fetch(`${localPreview}/__smithable/settled`, {
          headers: previewHeaders,
          signal: AbortSignal.timeout(5000),
        }),
      )
      .catch(() => undefined);
  const settledAndRenders = () => settled().then(renders);
  /**
   * The watcher being quiet is not the server being whole: under load, TanStack Start writes
   * the route tree and rebuilds its modules for seconds after, and a page loaded then met a
   * loader or a server function mid-rebuild (the sign-in page without its data, crashed).
   * So the preview reloads only once the server renders a page cleanly: the app's front
   * page (which sends a visitor to the sign-in page where there is one), asked for until it
   * answers without a server error and without the error page's mark (a not-found page is a
   * clean answer), up to twenty seconds. The first answer also warms the server's modules.
   */
  const renders = async () => {
    const until = Date.now() + 20000;
    while (Date.now() < until) {
      const clean = await fetch(`${localPreview}/`, {
        headers: previewHeaders,
        signal: AbortSignal.timeout(5000),
      }).then(
        async (answer) =>
          answer.status < 500 && !(await answer.text()).includes('data-kit="error"'),
        () => false,
      );
      if (clean) return true;
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  };
  // The project's stored pictures, fetched in a hosted workspace (media-storage.md §4): each one
  // cached is asked for again at start, and what a change puts in use is in place before the
  // preview reloads. Locally there is no source.
  const mediaSource = hostedMediaSource();
  const media = mediaSource ? mediaSyncer(dir, mediaSource, (line) => io.err(line)) : undefined;
  void media?.sync(true);
  // One line per change with SMITHABLE_TIMINGS (change-timing.ts), once the preview answers again.
  const head = () => git(dir, ["rev-parse", "--short", "HEAD"]).out.trim() || undefined;
  // The plain clock of the step lines starts here too: an undo has no start among its laps.
  const timeChange = (operation: string) => {
    lapFrom();
    return changeTiming(operation);
  };
  // An undo has no laps of its own: what its run leaves over is its lap.
  const undoing = <T>(timing: ChangeTiming, run: () => Promise<T>) =>
    during(timing, async () => {
      const result = await run();
      lapped("undo");
      return result;
    });
  const report = (timing: ChangeTiming, after: Followed) => {
    if (process.env.SMITHABLE_TIMINGS) process.stderr.write(`${changeLine(timing, after)}\n`);
  };
  // Resolves once the preview has answered again and Studio was told.
  const changed = (data: unknown, timing = changeTiming("other")): Promise<void> => {
    // Read now: a later change may have moved on by the time the preview answers.
    const after: Followed = { change: head() };
    let step = Date.now();
    const lap = () => {
      const ms = Date.now() - step;
      step = Date.now();
      return ms;
    };
    return settled()
      .then(() => {
        after.devServer = lap();
        return renders();
      })
      .then(async (clean) => {
        after.previewReady = lap();
        if (!clean) after.previewTimedOut = true;
        const files = await media?.sync();
        if (files !== undefined) Object.assign(after, { mediaSync: lap(), mediaFiles: files });
        // The commit it reached, so a client can wait for its own change, not count events.
        send("changed", { ...(data as object), change: after.change });
        report(timing, after);
      });
  };
  // The sample users (sample-users.md §4–§6), acting in the preview through its door.
  const people = sampleRunner({
    door: doorAt(localPreview, doorSecret, previewHeaders),
    load: projectPeople(dir),
    providers: () => providersFor(),
    changed: (state) => send("people", state),
  });
  // The preview runs with the editor (select, drag columns) through a wrapper config in data/,
  // which Git ignores: the app's own config and builds stay as they are.
  const config = join("data", ".smithable", "preview.vite.config.mjs");
  // Packages in a pnpm virtual store outside the project (hosted workspaces with a prepared
  // dependency set) may be served too.
  const store = process.env.pnpm_config_virtual_store_dir;
  // Its text is the same for the whole run (previewId, never the rotating lookProject), so a
  // change leaves the file alone (writePreviewConfig writes only a text that is not there).
  const writePreviewConfig = () =>
    writeConfig(
      join(dir, config),
      previewConfig(
        options.previewUrl,
        store ? [resolve(dir), resolve(store)] : undefined,
        // Studio reloads the preview itself after a change (one reload, when the daemon says so);
        // on a host, the preview takes Studio's token on every request.
        {
          holdUpdates: true,
          token: Boolean(previewToken),
          ...(lookOrigins.length
            ? {
                look: {
                  project: previewId,
                  parentOrigins: lookOrigins,
                  previewOrigin: new URL(preview).origin,
                },
              }
            : {}),
        },
      ),
    );
  writePreviewConfig();
  const previewServer = previewProcess(() => {
    const child = spawn(
      ...tool(dir, "vite", [
        "dev",
        "--config",
        config,
        "--port",
        String(previewPort),
        "--strictPort",
        ...(options.host ? ["--host", options.host] : []),
      ]),
      {
        cwd: dir,
        ...childOptions({ ...devServerEnv(previewEnv), BETTER_AUTH_URL: preview, NO_COLOR: "1" }),
        detached: true,
      },
    );
    child.stdout?.on("data", (d) => log(String(d)));
    child.stderr?.on("data", (d) => log(String(d)));
    // Once it answers, a preview that is stuck again later is a new failure to report.
    const { closed } = previewServer;
    void warmPreview(localPreview, log, undefined, previewHeaders, closed).then(async () => {
      if (!closed.aborted && (await previewAnswers())) stuck = undefined;
    });
    return child;
  }, log);
  const { start: startApp, stop: stopApp } = previewServer;
  /** What decides the install, to tell whether a change put other packages in place. */
  const installed = () => {
    const path = join(dir, "package.json");
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  /**
   * After the database was put back (an undo, a redo, a change that was rolled back): the
   * preview opens it again, without being started again. Its dev server takes in the files that
   * went back as it takes in any change, and a start costs 15 s in a hosted workspace. Only
   * when the packages changed with it (an owner's own package came or went) is it started
   * again, since what it had loaded may be gone.
   */
  const restored = (packagesBefore: string, timing?: ChangeTiming): Promise<void> => {
    if (installed() !== packagesBefore) {
      stopApp();
      startApp();
      const after: Followed = { change: head(), previewRestarted: true };
      const since = Date.now();
      return Promise.resolve(media?.sync()).then(async (files) => {
        const synced = Date.now();
        if (files !== undefined)
          Object.assign(after, { mediaSync: synced - since, mediaFiles: files });
        send("changed", {});
        if (!timing || !process.env.SMITHABLE_TIMINGS) return;
        if (!(await renders())) after.previewTimedOut = true;
        after.previewReady = Date.now() - synced;
        report(timing, after);
      });
    }
    reopenDatabase(dir);
    return changed({}, timing);
  };
  startApp();
  // An old version a crash left open is removed before anything else (old-version-preview.md §3.6);
  // a server of it that cannot be told for its own (no /proc) is named below, once notice is there.
  const leftover = closeOldVersion(dir).unstopped;
  process.once("exit", () => closeOldVersion(dir));
  // Old versions run beside the preview on this machine's ports, which a hosted workspace has not
  // got (a visitor's own localhost) and whose memory it has not got either: there, until the
  // service passes a second port (old-version-preview.md §6), none is offered or opened.
  const oldVersions = oldVersionsOffered(options.host);
  // The first operation then finds its tools loaded.
  void warmTools(dir);

  // Each surface holds one pending proposal. Asking for help must leave the wizard's proposal usable.
  const pending: Partial<
    Record<
      "standard" | "referenceHelp",
      { id: string; request: string; proposal: Proposal; base?: string }
    >
  > = {};
  // An undo of the newest change (a revert and the snapshot put back) runs none of a change's
  // checks: its revision gets a result that says so, the spec checked (change-verified.md §7).
  // Written after the undo has answered and the preview has its database back: run inside the
  // request, it held Studio up while the preview's connection pointed at the replaced file, and
  // the preview could stay on a refusal (A 237's gates, 2026-11-08). It waits for the preview
  // to answer again: the check runs synchronously, and started on a timer it held up the
  // preview's own readiness poll, so an undo waited ~9 s where a change waits under one (T1830).
  // The undo's revision is read now: a change made while the preview settles has checks of its
  // own, and verify() checks what is on disk, so a moved HEAD leaves the undo's check out. A
  // preview that never settled still gets the check.
  const undoResult = (ready: Promise<void>) => {
    const undone = git(dir, ["rev-parse", "HEAD"]).out.trim();
    const check = () =>
      setTimeout(() => {
        try {
          const head = git(dir, ["rev-parse", "HEAD"]).out.trim();
          if (head !== undone) return;
          if (!readKept(dir, head, "studio") && !readKept(dir, head, "local"))
            verify(dir, { out: () => {}, err: () => {} }, { depth: "change", where: "studio" });
        } catch (error) {
          log(`Could not keep the undo's result: ${(error as Error).message}\n`);
        }
      }, 0);
    ready.then(check, (error) => {
      log(`The preview did not answer after the undo: ${(error as Error).message}\n`);
      check();
    });
  };
  // What a proposal will do before Apply (change-verified.md §4, §5.2): its consequences on
  // the project as it is now, every check not run, and the revision it was made against.
  const proposalVerification = (
    steps: { op: string; args: OperationArgs }[],
  ): { base: string; verification?: Verification } => {
    // What it will do is worked out beside the proposal: a failure here never loses the proposal.
    try {
      return consequencesOf(steps);
    } catch (error) {
      log(`Could not work out what the proposal will do: ${(error as Error).message}\n`);
      return { base: projectRevision(dir) };
    }
  };
  const consequencesOf = (steps: { op: string; args: OperationArgs }[]) => {
    const plugins = loadPlugins(dir);
    const files = projectFiles(dir, plugins);
    const result = applyOperations(files, steps);
    const base = projectRevision(dir);
    const custom = result.ok ? customUsers(dir) : undefined;
    const v = verificationBefore(files, result, {
      base,
      environment: environment("studio"),
      depth: "change",
      ...(custom ? { custom } : {}),
    });
    if (result.ok) {
      const ir = (text: string) =>
        validateSpec({ path: "smithable.yml", text }, { plugins: files.plugins }).ir;
      const before = ir(files.spec);
      if (before && ir(result.files.spec))
        countConsequences(dir, before, result.effects, v.consequences);
    }
    return { base, verification: v };
  };
  /**
   * Smith's thread lines that left no change (answers, questions, discarded proposals; A 152):
   * the same in every tab and after a reload, while Studio runs. Kept in memory only, never in
   * the project, so nothing of a conversation is committed.
   */
  let said: { at: string; request: string; reply: string }[] = [];
  /** Whether the project may still be replaced by another app (once; see the option). */
  let replaceable = options.replaceable === true;
  /**
   * A described app that is being made for this workspace while its person already looks at
   * Studio (docs/design/while-it-is-made.md): what they asked for, where the making is, when it
   * began and how long it usually takes, and the draft's files once the model has answered
   * (the page makes "What it does" from them). Until it is in place the project on disk is
   * still the one that waited here, which is nobody's app.
   */
  let making:
    | {
        description: string;
        stage: AskingStage | MakingStage | "failed";
        /** What the description leaves open, while the person is asked (stage "asking"). */
        questions?: { about?: string; question: string; options: string[] }[];
        /** The choices the draft made where the description left the shape open (smith-first.md §4). */
        assumptions?: Assumption[];
        since: string;
        usual?: number;
        files?: { spec?: string; auth?: string; content?: string; ux?: string; context?: string };
        error?: string;
      }
    | undefined;

  /** Studio offers the last failure's report, recorded `since` then, unless told never to. */
  const offerReport = (since = ""): "offer" | undefined => {
    const built = buildReport(dir, logs);
    return !built || built.at < since || reportChoice() === "never" ? undefined : "offer";
  };

  /** Runs a command with its output captured for the response. */
  const capture = async (fn: (io: Io) => number | Promise<number>) => {
    let output = "";
    const code = await fn({ out: (t) => (output += t), err: (t) => (output += t) });
    log(output);
    return { ok: code === 0, output: output.trim() };
  };

  // A message for the first to open Studio, left by whoever made the project (a hosted
  // workspace says why a description could not be used), shown once.
  const noticeFile = join(dir, NOTICE);
  let notice = readTreeOrNone(noticeFile, 64 * 1024)
    ?.toString("utf8")
    .trim();
  // Each notice has an id of its own, so a late acknowledgement of one never takes another in the
  // same words (T1602); and whether it is the maker's file, which goes once it is seen. The id is
  // this run's and a number that only grows ("<run>.<n>"), so the page can tell a late read's older
  // notice from a newer one and leave the newer on the page (T1604).
  const noticeRun = randomUUID();
  let noticeCount = 0;
  const nextNoticeId = () => `${noticeRun}.${++noticeCount}`;
  let noticeId = nextNoticeId();
  let noticeInFile = Boolean(notice);
  /** An app is coming in: the notice file may be the old app's or the new one's. */
  let replacing = false;
  const tell = (text: string) => {
    notice = text;
    noticeId = nextNoticeId();
    noticeInFile = false;
  };
  // The maker's message is also why this app is not the one described (a description that fell
  // back to the starter, T1577), and that holds for as long as the app does: kept for every read of
  // /api/project, not only the first, so whoever looks after the page's first read still sees it.
  // In a file of its own, so a Studio started again on the same app (a workspace woken) has it too.
  const fallbackFile = join(dir, FALLBACK);
  const keepFallback = (reason: string | undefined) =>
    changeTree([{ path: fallbackFile, data: reason ? `${reason}\n` : null }]);
  let fallback = notice;
  if (fallback) keepFallback(fallback);
  else
    fallback =
      readTreeOrNone(fallbackFile, 64 * 1024)
        ?.toString("utf8")
        .trim() || undefined;
  // A leftover server Studio could not stop: if its port still answers, the person is told.
  if (leftover)
    void fetch(`http://${OLD_HOST}:${leftover.port}/`, { signal: AbortSignal.timeout(3000) }).then(
      () => {
        tell(
          `An old version's server from before may still be running (process ${leftover.pid}, port ${leftover.port}). Studio cannot tell it is its own on this system, so it left it; stop it if it is.`,
        );
      },
      () => {},
    );
  // The maker's file stays until Builder says it showed the notice (/api/notice/seen), so a Studio
  // started again before that still has it (T1599).

  const state = () => {
    const quiet = { out: () => {}, err: () => {} };
    const { ir, auth, themes } = loadSpec(dir, quiet);
    const read = (f: string) => readTreeText(join(dir, f));
    return {
      name: ir?.app.name ?? "",
      // The themes the ux file may name, each with its picture, for the Look tab's cards.
      themes: [...BUILT_IN_THEMES, ...(themes ?? [])].map((t) => ({
        name: t.name,
        source: t.source,
        font: t.font,
        thumbnail: themeThumbnail(t),
      })),
      // The project's own themes as parsed, for the engine in the tab to validate the ux file.
      ownThemes: themes ?? [],
      files: {
        spec: read("smithable.yml"),
        auth: read("smithable.auth.yml"),
        content: read("smithable.content.yml"),
        ux: read("smithable.ux.yml"),
        context: read("smithable.context.yml"),
        translations: projectTranslations(dir),
      },
      // Each model's sample records as written, for an outgoing mail's preview in Content.
      samples: Object.fromEntries(
        (ir?.models ?? []).flatMap((m) => {
          const text = read(`samples/${m.name}.yml`);
          return text === undefined ? [] : [[m.name, text]];
        }),
      ),
      // For the engine in the tab, which imports them from /api/plugins/; the version is for
      // its module cache.
      plugins: tabPlugins(dir),
      concepts: ir && auth ? projectIndex(dir, ir, auth).concepts : [],
      trace: trace(dir),
      // A new app opens with the look picker; one changed since it was made does not (T1163).
      ...(asMade(dir) ? { asMade: true as const } : {}),
      revision: projectRevision(dir),
      // Whether Redo has a change it would make again.
      canRedo: Boolean(redoTarget(dir)),
      // The Look entry shows only where its tickets can be minted: on a host, that needs a valid
      // STUDIO_ORIGIN for the parent origin.
      ...(lookOrigins.length ? { lookProject } : {}),
      preview,
      ...(options.home ? { home: options.home } : {}),
      // On the person's own machine, where their editor can open the project's files.
      ...(options.host ? {} : { localDir: resolve(dir) }),
      // Whether Changes offers "See this version" (old-version-preview.md): not when hosted.
      ...(oldVersions ? { oldVersions: true as const } : {}),
      ...((found) => (found ? { beta: found } : {}))(beta.read()),
      // Where Smith's requests may go, for his AI notice (legal-1.0 U6).
      ai: aiDestinations(),
      ...(aiInEu() ? { aiEu: true as const } : {}),
      // Smithable's privacy page speaks for the hosted service's model only; a self-hosted Studio
      // sends to its own provider, so it links none.
      ...(hostedLevel() ? { aiPrivacy: "https://smithable.ai/legal/privacy" } : {}),
      // The hosted service's workspaces (it sets the level) run on its model, which it pays for:
      // Studio's change lines then show no amounts (T750, Johan 2026-11-13).
      ...(hostedLevel() ? { servicePays: true as const } : {}),
      // Where Smith may hear and speak, from the same policy (smith-speech.md §3).
      speech: speechProviders(),
      ...(notice ? { notice, noticeId } : {}),
      ...(fallback ? { fallback } : {}),
      ...(making ? { making } : {}),
      ...(waiting.length ? { waiting } : {}),
    };
  };

  /** What a replacement was asked with; a making that fails is tried again with it. */
  type Asked = Replacement & {
    wait?: boolean;
    usual?: number;
    /** Studio reads the description and asks what it leaves open, before the draft. */
    ask?: boolean;
  };
  /** Takes the person's answers to the questions that are being asked. */
  let answer: ((answers: string[]) => void) | undefined;
  /** What the person typed while their app was being made, to be made once it is in place. */
  let waiting: string[] = [];
  let asked: Asked | undefined;
  const replaceWith = async (to: Asked) => {
    // The notice file comes and goes with the app's other files (replace.ts writes the new app's
    // tree whole): an app that came in brings its own or none, and a replace refused or failed
    // before it leaves the old app's notice and its reason as they were, for a Studio started again
    // too (T1602). Meanwhile an acknowledgement is answered "say it again" and touches nothing: by
    // then the file may be the new app's.
    replacing = true;
    const result = await capture((io) =>
      replaceProject(dir, io, to, (stage, draft, assumptions) => {
        if (!making) return;
        making = {
          ...making,
          stage,
          ...(assumptions?.length ? { assumptions } : {}),
          ...(draft
            ? {
                files: {
                  spec: draft["smithable.yml"],
                  auth: draft["smithable.auth.yml"],
                  content: draft["smithable.content.yml"],
                  ux: draft["smithable.ux.yml"],
                  context: draft["smithable.context.yml"],
                },
              }
            : {}),
        };
        send("making", making);
      }),
    ).finally(() => {
      replacing = false;
    });
    if (result.ok) lookProject = randomUUID();
    // Refused (nothing was touched) or failed: it can be asked again.
    if (!result.ok) replaceable = true;
    writePreviewConfig();
    delete pending.standard;
    delete pending.referenceHelp;
    if (result.ok) {
      try {
        notice = readOwn(noticeFile)?.trim();
      } catch {
        notice = undefined;
      }
      noticeId = nextNoticeId();
      noticeInFile = Boolean(notice);
      // The app that came in replaces the old one's reason with its own, or with none.
      fallback = notice;
      keepFallback(fallback);
    }
    await settledAndRenders();
    // The log starts with the person's app: nothing of the app that was here, and nothing
    // of what the dev server said while the files under it were being exchanged.
    logs.length = 0;
    if (result.ok) replacedAt = Date.now();
    if (making)
      making = result.ok
        ? undefined
        : { ...making, stage: "failed", error: result.output.trim().split("\n").at(-1) };
    send("making", making ?? null);
    send("changed", {});
    return result;
  };
  /**
   * Reads the description before the draft, when asked to: the starter that is its example,
   * and the person's answers to what it leaves open, folded into it as the draft takes them.
   * Asking waits for the person as long as they take; nothing is drafted meanwhile.
   */
  const settle = async (to: Asked): Promise<Asked> => {
    const description = (to.describe ?? "").trim();
    if (!to.ask || to.answers?.trim()) return to;
    const open = await openQuestions(description);
    const starter = to.starter ?? open.starter;
    if (open.questions.length === 0) return { ...to, ...(starter ? { starter } : {}) };
    if (making) making = { ...making, stage: "asking", questions: open.questions };
    send("making", making ?? null);
    const answers = await new Promise<string[]>((resolve) => {
      answer = resolve;
    });
    answer = undefined;
    return {
      ...to,
      ...(starter ? { starter } : {}),
      describe: describedWith(
        description,
        open.questions.map((q, i) => ({ question: q.question, answer: answers[i] ?? "" })),
      ),
    };
  };
  /** Takes a described app on and answers for it later, through `making`. */
  const startMaking = (to: Asked) => {
    asked = to;
    replaceable = false;
    making = {
      description: (to.describe ?? "").trim(),
      stage: to.ask && !to.answers?.trim() ? "reading" : "drafting",
      since: new Date().toISOString(),
      ...(typeof to.usual === "number" && to.usual > 0 ? { usual: to.usual } : {}),
    };
    send("making", making);
    const make = async () => {
      const settled = await settle(to);
      // Tried again, it is not asked again; and the bar runs from where the draft begins.
      asked = { ...settled, ask: false };
      if (making) {
        const { questions: _, ...rest } = making;
        making = { ...rest, stage: "drafting", since: new Date().toISOString() };
        send("making", making);
      }
      return replaceWith(settled);
    };
    void make().catch((error) => {
      replaceable = true;
      if (making) making = { ...making, stage: "failed", error: String(error) };
      send("making", making ?? null);
    });
  };

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    // Studio is never shown inside another site's page (clickjacking its buttons).
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const json = (data: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    const picturePreview = (preview: Awaited<ReturnType<typeof verifiedLibraryPreview>>) => {
      if ("error" in preview) return json({ error: preview.error }, preview.status);
      res.writeHead(200, {
        "Content-Type": "image/webp",
        "Content-Length": preview.bytes.length,
        // The address names the picture's hash, so it never changes under it.
        "Cache-Control": "private, max-age=31536000, immutable",
        ETag: `"${preview.sha256}"`,
        "X-Content-Type-Options": "nosniff",
      });
      res.end(preview.bytes);
    };
    const body = () => readJson(req, req.headers["content-length"]);
    try {
      const url = studioRequestUrl(req.url, json);
      if (!url) return;
      const refused = refusal(req.headers, options.host, studioToken(), req.method, url.pathname);
      if (refused) return json({ ok: false, output: refused.message }, refused.status);
      // Someone is using Studio: running sample users keep going.
      if (req.method === "POST") people.touch();
      // MCP over HTTP: an agent's changes show up in Studio right away.
      if (url.pathname === "/mcp") {
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        const mcp = mcpServer(dir, () => send("changed", {}));
        res.on("close", () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        return await transport.handleRequest(req, res);
      }
      if (url.pathname === "/api/look-generation" && req.method === "GET") {
        try {
          const response = await fetch(`${localPreview}/__smithable/look/generation`, {
            headers: previewHeaders,
            signal: AbortSignal.timeout(5000),
          });
          if (!response.ok) return json({ error: "Preview generation unavailable." }, 409);
          return json(await response.json());
        } catch {
          return json({ error: "Preview generation unavailable." }, 409);
        }
      }
      if (url.pathname === "/api/look-ticket" && req.method === "POST") {
        const value = await body();
        const parentOrigin = req.headers.origin;
        if (
          typeof parentOrigin !== "string" ||
          !lookOrigins.includes(parentOrigin) ||
          value.project !== previewId ||
          // The dialog's project too: one left open from a replaced project mints no ticket.
          value.lookProject !== lookProject ||
          typeof value.document !== "string" ||
          !/^[\w-]{8,100}$/.test(value.document) ||
          typeof value.generation !== "string" ||
          !/^[\w-]{8,100}:[a-f0-9]{64}$/.test(value.generation)
        )
          return json({ error: "Preview binding refused." }, 403);
        return json(
          mintLookTicket(lookKey, {
            project: previewId,
            document: value.document,
            generation: value.generation,
            parentOrigin,
          }),
        );
      }
      if (url.pathname === "/api/look" && req.method === "GET") {
        try {
          // projectId is the preview's identity (the frames answer to it); lookProject the
          // project's, which the dialog compares with the one it opened.
          return json({
            ...lookContext(dir, preview, previewId, url.searchParams.get("path") ?? "/"),
            lookProject,
          });
        } catch (error) {
          return json({ error: error instanceof Error ? error.message : String(error) }, 409);
        }
      }
      if (url.pathname === "/api/model-usage" && req.method === "GET") {
        res.setHeader("Cache-Control", "no-store");
        return json((await modelUsage()) ?? {});
      }
      if (url.pathname === "/api/project") {
        // Back from a held fix's branch: the dev data as it was before it (fix-open.ts), said.
        if (backFromFix(dir)) {
          reopenDatabase(dir);
          tell(
            "The dev data is back as it was before the fix was opened: what changed in it while the fix was open is gone.",
          );
        }
        // The one-time notice stays until Builder says it showed it (/api/notice/seen), so a read
        // that is not the page's (the release smoke's probe) does not take it (T1599).
        return json({ ...state(), admin: labAdmin(req.headers, options.host, studioToken()) });
      }
      // The app card, written from the spec files as `smithable card` writes it (A 233).
      if (url.pathname === "/api/card" && req.method === "GET") return json(cardTexts(dir));
      // An old version, as a copy (old-version-preview.md): open one, close it, or say which is.
      // Its writing methods pass refusal() above like every other route: Studio's header, JSON,
      // its own origin, and the token behind a proxy.
      if (url.pathname === "/api/old-version") {
        if (req.method === "DELETE") {
          closeOldVersion(dir);
          return json({ ok: true });
        }
        if (req.method === "GET") {
          const open = openVersion(dir);
          return json(open ? { ...open, url: `http://${OLD_HOST}:${open.port}` } : {});
        }
        if (req.method === "POST") {
          if (!oldVersions)
            return json(
              {
                ok: false,
                message: "An old version cannot be opened in a hosted workspace yet.",
              },
              409,
            );
          const { commit } = await body();
          if (typeof commit !== "string" || !/^[0-9a-f]{7,40}$/.test(commit))
            return json({ ok: false, message: "There is no such change." }, 400);
          let open: Awaited<ReturnType<typeof openOldVersion>>;
          try {
            // A newer request, or closing, stops this one's commands and removes its folders.
            open = await openOldVersion(dir, commit, {
              lookKey,
              log,
              studioOrigin: new URL(req.headers.origin ?? `http://${req.headers.host}`).origin,
            });
          } catch (error) {
            const message = (error as Error).message;
            return json({ ok: false, message }, message === SUPERSEDED ? 409 : 500);
          }
          try {
            const address = open.url;
            await warmPreview(address, log, undefined, undefined, previewServer.closed);
            // Another was asked for, or it was closed, while it started: not what is waited for.
            const gone = open.child.exitCode !== null || open.child.signalCode !== null;
            if (openVersion(dir)?.commit !== open.commit || gone)
              return json({ ok: false, message: SUPERSEDED }, 409);
            return json({
              ok: true,
              commit: open.commit,
              url: address,
              data: open.data,
              pictures: open.pictures,
              closeKey: open.closeKey,
            });
          } catch (error) {
            return json({ ok: false, message: (error as Error).message }, 500);
          }
        }
      }
      if (req.method === "POST" && url.pathname === "/api/apply-version") {
        if (!oldVersions)
          return json({ ok: false, output: "Studio cannot apply an old version here." }, 409);
        const { commit, revision, confirm, plan } = await body();
        if (
          typeof commit !== "string" ||
          !/^[0-9a-f]{40}$/.test(commit) ||
          typeof revision !== "string" ||
          !/^[0-9a-f]{64}$/.test(revision) ||
          typeof confirm !== "boolean" ||
          (confirm && (typeof plan !== "string" || !/^[0-9a-f]{12}$/.test(plan)))
        )
          return json({ ok: false, output: "Review the version's plan before applying it." }, 400);
        let review: { output: string; plan?: string } | undefined;
        const packages = installed();
        const result = await capture((io) =>
          restore(dir, io, commit, {
            check: !confirm,
            yes: confirm,
            expectedRevision: revision,
            ...(confirm && typeof plan === "string" ? { plan } : {}),
            studio: (value) => {
              review = value;
            },
          }),
        );
        if (review) return json({ ok: false, ...review, changed: confirm });
        if (result.ok && confirm) restored(packages);
        return json(result);
      }
      if (url.pathname === "/api/release-review" && req.method === "GET")
        return json(releaseReview(dir, { hosted: Boolean(options.home || hostedLevel()) }));
      if (url.pathname === "/api/logs") return json(logs);
      // What the preview kept instead of sending: invitations, sign-in codes, notifications.
      if (url.pathname === "/api/outbox") return json(readOutbox(dir));
      // The sample users, what they did and whether they run (Studio's People panel).
      if (url.pathname === "/api/people" && req.method === "GET") {
        // Watching them is using Studio: an open panel keeps them going.
        people.touch();
        return json(people.state());
      }
      if (req.method === "GET" && url.pathname === "/api/ink-wash") {
        const revision = projectRevision(dir);
        if (
          url.searchParams.get("project") !== lookProject ||
          url.searchParams.get("revision") !== revision
        )
          return json({}, 409);
        return json(inkWash.get(dir, lookProject, revision));
      }
      if (req.method === "GET" && url.pathname === "/api/ink-wash/preview") {
        const held = inkWash.read(dir, lookProject, url.searchParams.get("id") ?? "");
        const index = url.searchParams.get("index");
        const file =
          index && /^(0|[1-9]\d*)$/.test(index) ? held?.placement.files[Number(index)] : undefined;
        if (!file) return json({}, 404);
        res.writeHead(200, {
          "Content-Type": "image/webp",
          "Content-Length": file.bytes.length,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        });
        return res.end(file.bytes);
      }
      if (req.method === "GET" && url.pathname === "/api/image-catalog") {
        const version = await libraryVersion(fetch);
        if (typeof version === "string")
          return json({ error: "The image catalog is unavailable." }, 502);
        const catalog = publicCatalog(version);
        catalogPreviews = new Set(catalog.images.map((image) => image.thumbnail));
        return json(catalog);
      }
      const catalogHash = /^\/api\/image-catalog\/preview\/([a-f0-9]{64})\.webp$/.exec(
        url.pathname,
      )?.[1];
      if (req.method === "GET" && catalogHash) {
        if (!catalogPreviews.has(url.pathname))
          return json({ error: "No such catalog image." }, 404);
        const preview = await verifiedLibraryPreview(catalogPictureUrl(catalogHash), catalogHash);
        return picturePreview(preview);
      }
      if (req.method === "GET" && url.pathname === "/api/picture-styles") {
        const project = lookProject;
        if (url.searchParams.get("project") !== project)
          return json({ styles: [], error: "The app changed. Reopen Look." }, 409);
        const version = await libraryVersion(fetch);
        if (project !== lookProject)
          return json({ styles: [], error: "The app changed. Reopen Look." }, 409);
        if (typeof version === "string")
          return json({
            styles: [],
            error: "Picture styles could not be reached. You can still choose a theme.",
            realistic: placedRealistic(dir),
          });
        const hashes = pictureHashes(dir);
        const offer = randomUUID();
        const language = url.searchParams.get("language") ?? "en";
        const cards = pictureStyleCards(dir, version, language, offer);
        if (hashes !== pictureHashes(dir))
          return json({ styles: [], error: "The app's pictures changed. Reopen Look." }, 409);
        for (const [key, value] of pictureOffers)
          if (value.expires < Date.now()) pictureOffers.delete(key);
        while (pictureOffers.size >= 20)
          pictureOffers.delete(pictureOffers.keys().next().value as string);
        pictureOffers.set(offer, { project, version, hashes, expires: Date.now() + 10 * 60_000 });
        // The section pictures a licensed style would replace, each with its subject (T1877).
        const content = readTreeText(join(dir, "smithable.content.yml"));
        const slots = content ? librarySlots(dir, version, content) : [];
        // Whether switching the AI badge off asks first (picture-kinds.md §3).
        return json({ ...cards, offer, project, slots, realistic: placedRealistic(dir) });
      }
      // A style card's preview, served by Studio from its offer's pinned version (T951).
      if (req.method === "GET" && url.pathname === "/api/picture-styles/preview") {
        const held = pictureOffers.get(url.searchParams.get("offer") ?? "");
        if (!held || held.expires < Date.now() || held.project !== lookProject)
          return json({ error: "This offer has ended. Reopen Look." }, 404);
        const preview = await stylePreview(held.version, url.searchParams.get("entry") ?? "");
        return picturePreview(preview);
      }
      // A picture of the project's (the Look tab shows its logo); an SVG may not run anything.
      const image =
        /^\/api\/images\/((?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(webp|avif|jpe?g|png|svg))$/.exec(
          url.pathname,
        );
      if (image) {
        const bytes = projectImage(dir, image[1] as string);
        if (!bytes) return json({ ok: false }, 404);
        res.writeHead(200, {
          "Content-Type":
            image[2] === "svg"
              ? "image/svg+xml"
              : `image/${image[2] === "jpg" ? "jpeg" : image[2]}`,
          "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
          "Cache-Control": "no-cache",
        });
        return res.end(bytes);
      }
      if (url.pathname === "/api/photos" && req.method === "GET")
        return json({ photos: projectPhotos(dir) });
      if (url.pathname.startsWith("/api/media/")) {
        const bytes = projectMedia(dir, url.pathname.slice("/api/media/".length));
        if (!bytes) return json({ ok: false }, 404);
        res.writeHead(200, {
          "Content-Type": "image/webp",
          "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
          "Cache-Control": "public, max-age=31536000, immutable",
        });
        return res.end(bytes);
      }
      const plugin = /^\/api\/plugins\/([\w-]+)\.mjs$/.exec(url.pathname)?.[1];
      const code = plugin && projectPlugin(dir, plugin);
      if (code) {
        res.writeHead(200, { "Content-Type": "text/javascript", "Cache-Control": "no-cache" });
        return res.end(code);
      }
      const change = /^\/api\/change\/([0-9a-f]{40})$/.exec(url.pathname)?.[1];
      if (change && ownRepository(dir)) {
        const detail = changeDetail(dir, change, url.searchParams.has("all"));
        if (!detail) return json({ error: "There is no such change." }, 404);
        return json(detail);
      }
      if (url.pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(": connected\n\n");
        clients.add(res);
        res.once("close", () => clients.delete(res));
        return;
      }
      // The sample users act in the preview, not on the spec: they may be paused at any time.
      if (req.method === "POST" && url.pathname === "/api/people") {
        const { do: what, mode } = await body();
        if (what === "run") people.start();
        else if (what === "fast") people.start(true);
        // Trying everything (sample-users.md §3a): the coverage walk, in the preview only.
        else if (what === "everything") people.start(true, "everything");
        else if (what === "pause") people.pause();
        else if (what === "step")
          await people.step(mode === "everything" ? "everything" : "sensible");
        else if (what === "clear") people.clear();
        else
          return json({ ok: false, output: "Run, fast, everything, pause, step or clear." }, 400);
        return json(people.state());
      }
      // While a described app is being made, the project here is not the person's yet:
      // nothing else changes it (what they type waits on the page until it is in place).
      if (
        ((making && making.stage !== "failed") || generationRunning(dir)) &&
        !["GET", "HEAD"].includes(req.method ?? "GET") &&
        ![
          "/api/project/replace",
          "/api/making/retry",
          "/api/making/answer",
          "/api/waiting",
          "/api/feedback",
          "/mcp",
        ].includes(url.pathname) &&
        !url.pathname.startsWith("/api/preview/")
      )
        return json(
          { ok: false, output: "Your app is being made. This can be done once it is in place." },
          409,
        );
      if (req.method === "POST" && url.pathname === "/api/op") {
        // The look editor's Apply brings its envelope beside the arguments: the project it opened,
        // the source revision its draft was opened on and its request id (OpFlags).
        const {
          name,
          args,
          confirm,
          confirmationDigest,
          file,
          lookProject: expectedLookProject,
          expectedRevision,
          requestId,
          pictureOffer,
          inkWashOffer,
        } = await body();
        const openedProject = lookProject;
        const timing = timeChange(String(name));
        if (expectedLookProject !== undefined && expectedLookProject !== lookProject)
          return json(
            {
              ok: false,
              output:
                "The project changed. Keep this draft or reopen the current project before Apply.",
            },
            409,
          );
        // A stored file's sizes or film record are the service's, never the caller's
        // (media-storage.md §2, §7): read here, and given as the host's.
        let filled = false;
        // A batch's steps each, so a list that places stored files gets their records too.
        const listed = args as { operations?: { op?: unknown; args?: unknown }[] } | undefined;
        const steps =
          name === "batch" && Array.isArray(listed?.operations)
            ? listed.operations
            : [{ op: name, args }];
        // Over the cap, refused below before any step is looked up.
        try {
          if (steps.length <= BATCH_STEPS)
            for (const step of steps)
              if (await hostRecord(String(step?.op), step?.args, mediaSource)) filled = true;
        } catch {
          return json(
            { ok: false, output: "The photo library could not be reached. Try again in a moment." },
            503,
          );
        }
        const offeredPictures =
          typeof pictureOffer === "string" ? pictureOffers.get(pictureOffer) : undefined;
        const preparedInkWash =
          typeof inkWashOffer === "string"
            ? inkWash.read(dir, lookProject, inkWashOffer)
            : undefined;
        if (inkWashOffer !== undefined) {
          const choice = (args ?? {}) as Record<string, unknown>;
          if (
            name !== "setPictureStyle" ||
            choice.style !== "ink-wash" ||
            choice.recolour !== true ||
            pictureOffer !== undefined
          )
            return json({ ok: false, output: "This request cannot apply an Ink wash offer." }, 400);
          if (
            !preparedInkWash ||
            expectedLookProject !== lookProject ||
            expectedRevision !== preparedInkWash.revision
          ) {
            return json(
              { ok: false, output: "These pictures are no longer ready. Reopen the offer." },
              409,
            );
          }
          const version = await libraryVersion(fetch);
          if (typeof version === "string")
            return json(
              { ok: false, output: "The picture library could not be checked. Try again." },
              503,
            );
          if (
            expectedLookProject !== lookProject ||
            version.version !== preparedInkWash.version.version
          ) {
            if (typeof inkWashOffer === "string") inkWash.clear(inkWashOffer);
            return json(
              { ok: false, output: "These pictures are no longer ready. Reopen the offer." },
              409,
            );
          }
        }
        if (
          pictureOffer !== undefined &&
          (name !== "setPictureStyle" ||
            !offeredPictures ||
            offeredPictures.expires < Date.now() ||
            offeredPictures.project !== lookProject ||
            expectedLookProject !== lookProject ||
            typeof expectedRevision !== "string")
        )
          return json(
            { ok: false, output: "These picture choices expired or the app changed. Reopen Look." },
            409,
          );
        // A theme Apply from a host carries the revision its draft was opened on, always: without
        // it, the check against the current source could not be made.
        if (name === "applyTheme" && typeof expectedRevision !== "string")
          return json(
            { ok: false, output: "Apply needs the source revision its draft was opened on." },
            400,
          );
        const given = file as { path?: unknown; data?: unknown } | undefined;
        let bytes = typeof given?.data === "string" ? Buffer.from(given.data, "base64") : undefined;
        const refused =
          given &&
          pictureRefusal(
            String(name),
            given.path,
            bytes,
            (args ?? {}) as Record<string, unknown>,
            // A link for public/ or images/ would lead the write out of the project: refused as there.
            (path) =>
              linkedRecordPath(dir) !== undefined ||
              lstatSync(join(dir, path), { throwIfNoEntry: false }) !== undefined,
          );
        if (refused) return json({ ok: false, output: refused }, 400);

        if (given?.path && typeof given.path === "string" && given.path.endsWith(".svg") && bytes) {
          const text = cleanSvg(bytes.toString("utf8"));
          if (text === undefined)
            return json(
              {
                ok: false,
                output: "This SVG could not be cleaned of scripts and links: save it without them.",
              },
              400,
            );
          bytes = Buffer.from(text, "utf8");
        }

        const asked = new Date().toISOString();
        const packages = installed();
        let diagnostics: Diagnostic[] | undefined;
        let themeChange: { change: string; revision: string } | undefined;
        let confirmation: { digest: string; impact: string } | undefined;
        let unchanged = false;
        const outcome: Outcome = {};
        const result = await during(timing, () =>
          capture((io) =>
            runOperation(dir, io, String(name), (args ?? {}) as OperationArgs, {
              yes: confirm === true,
              confirmation: {
                project: openedProject,
                digest: typeof confirmationDigest === "string" ? confirmationDigest : undefined,
                mediaChoice:
                  expectedLookProject === openedProject && typeof expectedRevision === "string",
                offer: (digest, impact) => {
                  confirmation = { digest, impact };
                },
              },
              skipUnchanged: (root) => {
                unchanged = unchangedEdit(root, String(name), (args ?? {}) as OperationArgs);
                return unchanged;
              },
              ...(filled ? { from: "host" as const } : {}),
              onResult: (result) => {
                if (!result.ok && result.diagnostics.length) diagnostics = result.diagnostics;
                if (
                  // Look's and a section form's try-on (T1196): the change, so Cancel can undo it;
                  // a batch of try-ons too, as the one change it is (T1818).
                  steps.length > 0 &&
                  steps.every((step) => TRY_ONS.includes(String(step?.op))) &&
                  result.ok &&
                  result.verification?.revision
                )
                  themeChange = {
                    change: result.verification.revision,
                    revision: projectRevision(dir),
                  };
              },
              projectCheck: () =>
                openedProject === lookProject &&
                (!offeredPictures || offeredPictures.hashes === pictureHashes(dir)),
              ...(offeredPictures ? { fetch: pinnedPictureVersion(offeredPictures.version) } : {}),
              ...(preparedInkWash ? { preparedPictures: preparedInkWash.placement } : {}),
              ...(typeof expectedRevision === "string" ? { expectedRevision } : {}),
              ...(typeof requestId === "string" ? { requestId } : {}),
              reportLater: true,
              outcome,
              where: "studio",
              trace: traceIdOf(req.headers.traceparent),
              ...(given && bytes
                ? {
                    files: [
                      {
                        path: given.path as string,
                        bytes,
                        fresh: ["setSectionPicture", "setSectionFilm"].includes(String(name)),
                      },
                    ],
                  }
                : {}),
            }),
          ),
        );
        if (unchanged) return json({ ...result, unchanged: true });
        // The change the edit made, for the Changes window to open at.
        const change =
          result.ok && name === "editSpec" ? git(dir, ["rev-parse", "HEAD"]).out : undefined;
        if (result.ok) {
          inkWash.clear();
          changed({ description: result.output }, timing);
        }
        // A change that failed halfway was rolled back, its database included: the preview
        // reopens it, as after an undo.
        else if (outcome.rolledBack) restored(packages, { ...timing, rolledBack: true });
        // A failure of this change (not a refusal, and not an earlier failure).
        const report = result.ok ? undefined : offerReport(asked);
        return json({
          ...result,
          ...outcome,
          needsConfirm: confirmation !== undefined,
          ...(confirmation ? { confirmation } : {}),
          report,
          ...(change ? { change } : {}),
          ...themeChange,
          ...(diagnostics ? { diagnostics } : {}),
        });
      }
      // Builder showed the one-time notice: it is not given again. Only that one, by its id, so a
      // newer notice that came meanwhile stays to be shown, even in the same words (T1599, T1602).
      if (req.method === "POST" && url.pathname === "/api/notice/seen") {
        const { id } = await body();
        if (notice && typeof id === "string" && id === noticeId) {
          // Builder says it again (the next read still has this notice): while an app comes in,
          // or when the file cannot be read.
          const again = { message: "Not yet: say it again once the app is in." };
          if (replacing) return json(again, 409);
          let file: string | undefined;
          try {
            file = readOwn(noticeFile)?.trim() || undefined;
          } catch {
            return json(again, 503);
          }
          // The maker's file goes with its notice, only while it still says it, and first, so a
          // failure leaves the notice to be said seen again.
          if (noticeInFile && file === notice) {
            changeTree([{ path: noticeFile, data: null }]);
            file = undefined;
          }
          // What the file still says is shown next: the maker's unseen notice that one told over
          // it (an old server, the dev data back) hid, or a newer one the maker wrote.
          notice = file;
          noticeId = nextNoticeId();
          noticeInFile = Boolean(file);
        }
        return json({ ok: true });
      }
      // The preview has not answered within Studio's wait: its last log lines, and the failure
      // kept for a report (seen on the hosted beta: a preview that never started).
      if (req.method === "POST" && url.pathname === "/api/preview/stuck") {
        const tail = logs.slice(-40);
        // Each Retry asks again: recorded once while it stays stuck.
        if (!stuck) {
          recordFailure(
            dir,
            "preview",
            { url: preview },
            tail.join("\n") || "No log lines.",
            traceIdOf(req.headers.traceparent),
          );
          stuck = { report: offerReport() };
        }
        return json({ log: tail.slice(-12), report: stuck.report });
      }
      // Whether the preview's own server answers, asked from here (inside a hosted workspace too):
      // the browser cannot read a status across origins, and a hosted service's "Starting…"
      // page (503) would pass for the app.
      if (url.pathname === "/api/preview/answers") return json({ ok: await previewAnswers() });
      // Retry: the preview's server starts again, rather than being asked once more.
      if (req.method === "POST" && url.pathname === "/api/preview/restart") {
        const { why } = await body();
        if (why === "unstyled")
          log("The preview's page came without its stylesheet; starting the preview again.\n");
        stopApp();
        startApp();
        return json({ ok: true });
      }
      // The report of the last failure, exactly as it would be sent, and the person's choice.
      if (req.method === "GET" && url.pathname === "/api/report") {
        const built = buildReport(dir, logs);
        return json({
          text: built ? reportText(built) : undefined,
          choice: reportChoice() ?? "ask",
        });
      }
      if (req.method === "POST" && url.pathname === "/api/report") {
        const { send: sending, choice } = await body();
        if (choice === "never" || choice === "ask") setReportChoice(choice);
        const built = buildReport(dir, logs);
        if (!sending || !built) return json({ ok: true });
        try {
          return json({ ok: true, ...(await sendReport(built)) });
        } catch (error) {
          return json({ ok: false, message: (error as Error).message });
        }
      }
      // Feedback (A 242): what each thing the person may add would send, in full, and sending it.
      if (req.method === "GET" && url.pathname === "/api/feedback") {
        const failure = feedbackFailure(dir, logs);
        return json({
          hosted: Boolean(process.env.SMITHABLE_REPORT_URL),
          specFiles: specFilesOf(dir),
          ...(failure ? { failure: reportText(failure) } : {}),
        });
      }
      if (req.method === "POST" && url.pathname === "/api/feedback") {
        const { comment, changes, specFiles, failure, via, shown } = (await body()) as {
          comment?: unknown;
          changes?: unknown;
          specFiles?: unknown;
          failure?: unknown;
          via?: unknown;
          shown?: { specFiles?: unknown; failure?: unknown };
        };
        if (typeof comment !== "string" || !comment.trim())
          return json({ ok: false, message: "Say what you think first." }, 400);
        // What leaves is what the panel showed: a file or failure that changed since is not sent.
        const now = feedbackFailure(dir, logs);
        if (
          (specFiles === true &&
            JSON.stringify(specFilesOf(dir)) !== JSON.stringify(shown?.specFiles)) ||
          (failure === true && (now ? reportText(now) : undefined) !== shown?.failure)
        )
          return json(
            {
              ok: false,
              message: "Something changed while this was open: close it and look again.",
            },
            409,
          );
        const lines = Array.isArray(changes)
          ? changes.filter((c): c is string => typeof c === "string")
          : [];
        const feedback = buildFeedback(
          dir,
          comment.trim(),
          { changes: lines, specFiles: specFiles === true, failure: failure === true },
          logs,
        );
        try {
          return json({
            ok: true,
            ...(await sendFeedback(feedback, via === "mail" ? "mail" : "issue")),
          });
        } catch (error) {
          return json({ ok: false, message: (error as Error).message });
        }
      }
      if (url.pathname === "/api/said") {
        if (req.method === "POST") {
          const { request, reply } = await body();
          if (typeof request === "string" && typeof reply === "string")
            said = [
              ...said,
              {
                at: new Date().toISOString(),
                request: request.slice(0, 2000),
                reply: reply.slice(0, 4000),
              },
            ].slice(-40);
        }
        return json({ said });
      }
      // Search phrases for a question (T755): the page searches the docs with them beside the
      // question. The cheapest model the AI policy allows; with none, the question alone.
      if (req.method === "POST" && url.pathname === "/api/docs-phrases") {
        const { text } = await body();
        const cheapest = providersFor()[0];
        if (!cheapest || typeof text !== "string" || !text.trim()) return json({ phrases: [] });
        const usage: Parameters<typeof searchPhrases>[2] = [];
        const phrases = await searchPhrases(cheapest, text, usage);
        if (usage.length)
          logTokens(dir, { source: "docs-phrases", request: text.slice(0, 200), usage });
        return json({ phrases });
      }
      if (req.method === "POST" && url.pathname === "/api/ask") {
        // A model proposes; nothing changes until the proposal is applied. The conversation so
        // far and the docs' parts the page found go with the request (A 152), each cut short.
        const { request, conversation, docs, scope } = await body();
        const slot = scope === "reference-help" ? "referenceHelp" : "standard";
        const text = (value: unknown, max: number) =>
          typeof value === "string" ? value.slice(0, max) : undefined;
        const turns = (Array.isArray(conversation) ? conversation.slice(-6) : []).flatMap(
          (turn: { request?: unknown; reply?: unknown } | null) => {
            const [asked, reply] = [text(turn?.request, 500), text(turn?.reply, 500)];
            return asked !== undefined && reply !== undefined ? [{ request: asked, reply }] : [];
          },
        );
        // At most five (a question's, T844 D), each with its search score when it is a number.
        const parts = (Array.isArray(docs) ? docs.slice(0, 5) : []).flatMap(
          (part: { title?: unknown; url?: unknown; text?: unknown; score?: unknown } | null) => {
            const [title, at, words] = [
              text(part?.title, 200),
              text(part?.url, 300),
              text(part?.text, 3000),
            ];
            const score =
              typeof part?.score === "number" && Number.isFinite(part.score)
                ? part.score
                : undefined;
            return title && at && words
              ? [{ title, url: at, text: words, ...(score === undefined ? {} : { score }) }]
              : [];
          },
        );
        const quiet = { out: () => {}, err: (t: string) => log(t) };
        // A proposal shown and never applied was declined.
        const previous = pending[slot];
        if (previous) proposalOutcome(dir, previous.id, "declined");
        const id = randomUUID();
        const proposal = await proposeFor(dir, quiet, String(request ?? ""), id, {
          conversation: turns,
          docs: parts,
        });
        const before =
          proposal?.kind === "change" ? proposalVerification(proposal.operations) : undefined;
        pending[slot] = proposal
          ? { id, request: String(request), proposal, ...(before ? { base: before.base } : {}) }
          : undefined;
        if (!proposal)
          return json({ kind: "failed", message: "The spec has errors.", usage: "", id });
        const { usage, ...rest } = proposal;
        return json({
          ...rest,
          id,
          ...(before?.verification ? { verification: before.verification } : {}),
          ...(rest.kind === "change" ? { files: undefined } : {}),
          usage: usageLine(usage, rest.kind === "change" ? rest.generator : undefined),
        });
      }
      if (req.method === "POST" && url.pathname === "/api/ask/apply") {
        // The id must still be the latest proposal for the requesting surface.
        const { id, scope } = await body();
        const slot = scope === "reference-help" ? "referenceHelp" : "standard";
        const current = pending[slot];
        const confirmed = current?.id === id ? current : undefined;
        if (confirmed) delete pending[slot];
        if (confirmed?.proposal.kind !== "change")
          return json({
            ok: false,
            output: "That proposal is no longer the latest one; describe the change again.",
          });
        const proposal = confirmed.proposal;
        // A plan whose base moved is not applied as it was shown (change-verified.md §4.1):
        // its consequences are worked out again on the app as it is now, and asked again.
        if (confirmed.base && confirmed.base !== projectRevision(dir)) {
          const now = proposalVerification(proposal.operations);
          pending[slot] = { ...confirmed, base: now.base };
          return json({
            ok: false,
            stale: true,
            output:
              "The app changed since this was proposed. Here is what it does now; apply again if you still want it.",
            ...(now.verification ? { verification: now.verification } : {}),
          });
        }
        const result = await capture((io) =>
          applyProposal(dir, io, confirmed.request, proposal, confirmed.base),
        );
        proposalOutcome(dir, confirmed.id, result.ok ? "applied" : "failed");
        if (result.ok) changed({ description: result.output });
        return json(result);
      }
      if (req.method === "POST" && url.pathname === "/api/customize") {
        const { page } = await body();
        const result = await capture((io) => customize(dir, io, `page:${String(page)}`));
        if (result.ok) changed({});
        return json(result);
      }
      // A language's empty texts drafted by the configured model, as one change.
      if (req.method === "POST" && url.pathname === "/api/translate") {
        const { language } = await body();
        const result = await capture((io) => translate(dir, io, String(language)));
        if (result.ok) changed({});
        return json(result);
      }
      // The content view (T2344): what the proposal placed, and a slot's next picture.
      if (req.method === "GET" && url.pathname === "/api/proposal") return json(proposalOf(dir));
      if (req.method === "POST" && url.pathname === "/api/proposal/picture") {
        const { file } = await body();
        const result = await capture((io) => reloadPicture(dir, io, String(file)));
        if (result.ok) changed({});
        return json(result);
      }
      if (req.method === "POST" && url.pathname === "/api/proposal/samples") {
        const { model } = await body();
        const result = await capture((io) => reloadSamples(dir, io, String(model)));
        if (result.ok) changed({});
        return json(result);
      }
      // The content lab (T2471): administrators only, its endpoints refuse anyone else.
      if (url.pathname.startsWith("/api/lab")) {
        if (!labAdmin(req.headers, options.host, studioToken()))
          return json({ ok: false, output: "The content lab is for administrators." }, 403);
        if (req.method === "GET" && url.pathname === "/api/lab") return json(labOf(dir));
        if (req.method === "POST" && url.pathname === "/api/lab/texts") {
          const { page, section } = await body();
          const result = await capture((io) =>
            reloadTexts(dir, io, String(page), section === undefined ? undefined : String(section)),
          );
          if (result.ok) changed({});
          return json(result);
        }
      }
      if (req.method === "POST" && url.pathname === "/api/redo") {
        // As an operation: the app regenerates and the preview follows.
        const packages = installed();
        const timing = timeChange("redo");
        const outcome: Outcome = {};
        const result = await during(timing, () => capture((io) => redo(dir, io, { outcome })));
        if (result.ok) restored(packages, timing);
        return json({ ...result, ...outcome });
      }
      // A workspace that waited for whoever claims it gets their app: once, and only when
      // Studio was started for that. The app comes in under the running preview, which takes
      // it in as it takes in any change (only what differs is written): a finished project
      // as it is, an app from a description once it has been made beside the project. What
      // Studio remembered of the old app (its log, a proposal, a notice) goes with it.
      if (req.method === "GET" && url.pathname === "/api/making/job") {
        const id = url.searchParams.get("id");
        if (!generationId(id)) return json({ error: "The generation id is invalid." }, 400);
        const receipt = generationReceipt(dir, id);
        return json(receipt ?? { error: "No generation with that id." }, receipt ? 200 : 404);
      }
      if (req.method === "POST" && url.pathname === "/api/project/replace") {
        const request = await body();
        if (request.generation !== undefined) {
          const generation = request.generation as { id?: unknown; retry?: unknown };
          if (!generation || !generationId(generation.id))
            return json({ error: "The generation id is invalid." }, 400);
          if (
            request.website !== undefined &&
            (request.describe !== undefined || request.from !== undefined)
          )
            return json({ error: "Website input cannot be combined with describe or from." }, 400);
          const to: Replacement = {
            describe: typeof request.describe === "string" ? request.describe : undefined,
            ...(request.website === undefined
              ? {}
              : { website: request.website as Replacement["website"] }),
            instructions:
              typeof request.instructions === "string" ? request.instructions : undefined,
            starter: typeof request.starter === "string" ? request.starter : undefined,
            name: typeof request.name === "string" ? request.name.slice(0, 200) : undefined,
            admin: typeof request.admin === "string" ? request.admin.slice(0, 320) : undefined,
            timezone:
              typeof request.timezone === "string" ? request.timezone.slice(0, 100) : undefined,
          };
          try {
            const receipt = startGeneration(
              dir,
              generation.id,
              to,
              replaceable,
              { out: log, err: log },
              generation.retry === true,
              () => {
                replacedAt = Date.now();
                writePreviewConfig();
                send("changed", {});
              },
            );
            replaceable = false;
            return json(receipt, receipt.status === "running" ? 202 : 200);
          } catch (error) {
            return json({ error: error instanceof Error ? error.message : String(error) }, 409);
          }
        }
        if (hasGenerationReceipt(dir) || !replaceable)
          return json({ ok: false, output: "This project is not one that can be replaced." }, 403);
        replaceable = false;
        const to = request as Asked;
        // A described app whose person is let in at once: the answer says only that it was
        // taken on; where it is, and that it is in place or failed, Studio's pages are told.
        if (to.wait === false && typeof to.describe === "string" && to.describe.trim()) {
          startMaking(to);
          return json({ ok: true, accepted: true }, 202);
        }
        const result = await replaceWith(to);
        return json(result, result.ok ? 200 : 422);
      }
      // The person's answers to what is being asked, in the questions' order ("" skips one).
      if (req.method === "POST" && url.pathname === "/api/making/answer") {
        if (making?.stage !== "asking" || !answer)
          return json({ ok: false, output: "Nothing is being asked." }, 409);
        const given = (await body()).answers;
        answer(Array.isArray(given) ? given.map((a) => String(a ?? "")) : []);
        return json({ ok: true });
      }
      // What the person types while their app is being made waits here (so another tab or a
      // reload shows the same), and is theirs to take back; the page makes it afterwards.
      if (req.method === "POST" && url.pathname === "/api/waiting") {
        const { add, remove } = await body();
        if (typeof add === "string" && add.trim()) waiting = [...waiting, add.trim()].slice(-20);
        if (typeof remove === "number") waiting = waiting.filter((_, i) => i !== remove);
        send("waiting", waiting);
        return json({ ok: true, waiting });
      }
      // A making that failed is tried again as it was asked.
      if (req.method === "POST" && url.pathname === "/api/making/retry") {
        if (making?.stage !== "failed" || !asked)
          return json({ ok: false, output: "Nothing is waiting to be tried again." }, 409);
        startMaking(asked);
        return json({ ok: true, accepted: true }, 202);
      }
      // A change named as a milestone, renamed, or (an empty name) unnamed (A 232).
      if (req.method === "POST" && url.pathname === "/api/milestone") {
        const { change, name } = await body();
        if (typeof change !== "string" || typeof name !== "string")
          return json({ ok: false, output: "A milestone needs a change and a name." }, 400);
        return json(nameMilestone(dir, change, name));
      }
      // Each change's verification as kept for its revision (change-verified.md §5.2): Studio's
      // own, else the command line's; a revision with none is left out.
      if (req.method === "POST" && url.pathname === "/api/verified") {
        const { ids } = await body();
        const found: Record<string, Verification> = {};
        for (const id of Array.isArray(ids) ? ids.slice(0, 60) : []) {
          if (typeof id !== "string" || !/^[0-9a-f]{40}$/.test(id)) continue;
          const v = readKept(dir, id, "studio") ?? readKept(dir, id, "local");
          if (v) found[id] = v;
        }
        return json(found);
      }
      // "Test it": the next depth on the newest revision, kept beside its result.
      if (req.method === "POST" && url.pathname === "/api/verify") {
        const { depth } = await body();
        if (depth !== "tests" && depth !== "browser")
          return json({ ok: false, output: "Test it runs depth tests or browser." }, 400);
        // The result on stdout alone, its words for a refusal on stderr.
        const out: string[] = [];
        const err: string[] = [];
        const code = verify(
          dir,
          { out: (t) => out.push(t), err: (t) => err.push(t) },
          { depth, json: true, where: "studio" },
        );
        let verification: Verification | undefined;
        try {
          verification = JSON.parse(out.join(""));
        } catch {}
        return json({
          ok: code === 0,
          ...(verification ? { verification } : { output: err.join("").trim() }),
        });
      }
      // A held fix (fixes-reach-apps §5, A 245): the upgraded version the service kept as
      // refs/smithable/fix/<id> when the app's own code no longer fit it, opened on a branch of its
      // own (made once, kept after) to repair src/custom/ and publish as any change.
      if (req.method === "POST" && url.pathname === "/api/fix/open") {
        const { id } = await body();
        if (typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
          return json({ ok: false, message: "There is no such fix." }, 400);
        return withProjectMutationSync(dir, (dir) => {
          const ref = `refs/smithable/fix/${id}`;
          const branch = `fix/${id}`;
          const held = git(dir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).ok;
          const there = git(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).ok;
          // The service removes a held version's ref once a newer rebuild replaces it (A 247); the
          // owner's branch stays, and opens as they left it, saying so.
          if (!held && !there)
            return json(
              { ok: false, message: `This project has no held version for the fix ${id}.` },
              404,
            );
          if (git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]).out.trim() === branch)
            return json({ ok: true, branch, ...(held ? {} : { replaced: true }) });
          const dirty = uncommittedRefusal(dir, "before the fix is opened");
          if (dirty) return json({ ok: false, message: dirty }, 409);
          const packages = installed();
          // Today's dev data kept, so the held version's migrations go when the owner leaves.
          rememberBeforeFix(dir, branch);
          // The branch as the owner left it when it is there already; else made at the held version.
          const done = git(dir, there ? ["checkout", branch] : ["checkout", "-b", branch, ref]);
          if (!done.ok) return json({ ok: false, message: done.out.trim() }, 500);
          restored(packages);
          // The owner's branch from an earlier held version, when the service has held a newer one.
          const newer = there && held && !git(dir, ["merge-base", "--is-ancestor", ref, branch]).ok;
          return json({
            ok: true,
            branch,
            ...(newer ? { newer: true } : {}),
            ...(held ? {} : { replaced: true }),
          });
        });
      }
      if (req.method === "POST" && url.pathname === "/api/undo") {
        const {
          change,
          check,
          confirm,
          undoConfirmation,
          expectedChange,
          expectedRevision,
          lookProject: expectedProject,
        } = await body();
        if (expectedChange !== undefined || expectedRevision !== undefined) {
          if (
            typeof expectedChange !== "string" ||
            !/^[a-f0-9]{40}$/.test(expectedChange) ||
            typeof expectedRevision !== "string" ||
            !/^[a-f0-9]{64}$/.test(expectedRevision) ||
            expectedProject !== lookProject
          )
            return json(
              { ok: false, output: "The look picker no longer matches this app. Reopen Look." },
              409,
            );
          const packages = installed();
          let revision: string | undefined;
          let lost: UndoPreview | undefined;
          const timing = timeChange("undo");
          const result = await undoing(timing, () =>
            capture((io) =>
              undo(
                dir,
                io,
                {
                  change: expectedChange,
                  revision: expectedRevision,
                  onResult: (value) => {
                    revision = value;
                  },
                },
                // Records added or edited since would be lost: Look does not drop them unasked,
                // it says so and leaves the choice to Changes, where it can be confirmed (T2846).
                {
                  requirePreview: true,
                  onPreview: (value: UndoPreview) => {
                    lost = value;
                  },
                },
              ),
            ),
          );
          if (result.ok) undoResult(restored(packages, timing));
          if (!result.ok && lost)
            return json({
              ok: false,
              output: `${lost.warning} Look left its changes in place: undo them from Changes to confirm.`,
            });
          return json({ ...result, revision });
        }
        const packages = installed();
        let undoPreview: UndoPreview | undefined;
        let restoredSnapshot = false;
        const outcome: Outcome = {};
        const flags = {
          check: check === true,
          outcome,
          requirePreview: true,
          ...(typeof undoConfirmation === "string" ? { confirmation: undoConfirmation } : {}),
          onPreview: (value: UndoPreview) => {
            undoPreview = value;
          },
          onRestored: () => {
            restoredSnapshot = true;
          },
        };
        // One change by id can also be undone forward, with the ordinary change confirmation.
        const timing = timeChange("undo");
        const result = await undoing(timing, () =>
          capture((io) =>
            typeof change === "string"
              ? undoChange(dir, io, change, {
                  ...flags,
                  yes: confirm === true && !undoConfirmation,
                })
              : undoLatest(dir, io, flags),
          ),
        );
        if (result.ok && !check)
          undoResult(
            restoredSnapshot || typeof change !== "string"
              ? restored(packages, timing)
              : changed({ description: result.output }, timing),
          );
        return json({
          ...result,
          ...outcome,
          needsConfirm: outcome.needsConfirm === true,
          undoPreview,
        });
      }
      // The Studio app itself; unknown paths get index.html (a single-page app).
      const path = normalize(url.pathname).replace(/^(\.\.[/\\])+/, "");
      let file = join(STUDIO, path);
      // The voice detector's files are not here (a local Studio fetches them from the docs site,
      // smith-speech.md §4.2): a plain 404 sends the page on to the next place at once.
      if (url.pathname.startsWith("/vad/") && !existsSync(file)) {
        res.writeHead(404, { "Content-Type": "text/plain" });
        return res.end("Not here.");
      }
      if (!existsSync(file) || !statSync(file).isFile()) file = join(STUDIO, "index.html");
      res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" });
      res.end(readFileSync(file));
    } catch (error) {
      // A body too large was not read to its end: the connection closes, so no unread bytes meet the next request.
      if (error instanceof TooLarge) res.setHeader("Connection", "close");
      if (res.headersSent) res.end();
      else
        json(
          { ok: false, output: error instanceof Error ? error.message : String(error) },
          error instanceof TooLarge ? 413 : error instanceof ProjectBusyError ? 409 : 500,
        );
    }
  });
  server.listen(port, options.host ?? "127.0.0.1");
  if (options.host && !studioToken())
    io.err(`Studio listens on ${options.host} without a token (--insecure).\n`);
  io.out(`Smithable Studio: http://localhost:${port} (the app's preview runs on ${preview})\n`);
  await new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => resolve());
  });
  previewServer.close();
  inkWash.clear();
  await closeStudioServer(server, clients);
  return 0;
}

export async function closeStudioServer(
  server: Server,
  clients: Set<{ end(): unknown }>,
): Promise<void> {
  for (const client of clients) client.end();
  clients.clear();
  await new Promise<void>((resolve) => {
    const deadline = setTimeout(() => {
      server.closeAllConnections();
      resolve();
    }, 5000);
    server.close(() => {
      clearTimeout(deadline);
      resolve();
    });
  });
}
