// Whether a pull request may take CI's fast lane (T4627, docs/ci.md): a small, reversible change of
// presentation, navigation, filtering or in-memory behaviour in Studio, or of a page of the site. Anything
// else, and anything in doubt, runs the ordinary checks: this file only ever says "fast" when every rule holds.
// ci.yml's scope job runs main's own copy of it (and of the sensitive list), never the pull request's.
//   node fast-scope.mjs <base> <head> <the pull request's head>   (env PR_BODY, FAST_LANE)
// Prints "true" or "false" on stdout and the reason on stderr; exits 0 unless it cannot answer.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { globToRegExp } from "./sensitive-read.mjs";

/** The lane ends then whatever else is said; the repository variable FAST_LANE holds when it was switched on. */
export const LANE_END = Date.parse("2026-12-29T08:19:10Z");
export const MAX_FILES = 12;
export const MAX_LINES = 400;

/** When the lane was switched on, or NaN when it is off: the variable is that instant in UTC, nothing else. */
export function activeSince(variable, now = Date.now()) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(variable ?? "")) return Number.NaN;
  const since = Date.parse(variable);
  return since <= now && now < LANE_END ? since : Number.NaN;
}

/** The kind of change the pull request's text claims, on a line of its own: "Fast lane: navigation". */
export const claimed = (body) =>
  /^Fast lane: (presentation|navigation|filtering|in-memory)[ \t]*\r?$/m.exec(body ?? "")?.[1];

const PAGE = /^docs\/site\/[\w./-]+\.md$/;
// Nothing reads it: a pull request of it alone starts no run (ci.yml's plain documents).
const NOTES = "CHANGELOG.md";
const STUDIO = /^apps\/studio\/src\/[\w./-]+\.(ts|tsx|css)$/;
const TEST = /\.test\.tsx?$/;
// Studio's own folders and files that are never only presentation, whatever the change.
const NEVER =
  /^apps\/studio\/src\/(speech\/|(api|engine|main)\.tsx?$)|\.gen\.|__snapshots__|(^|\/)(legal|privacy|terms|security)[^/]*$/i;
// A file that itself holds state beyond the page, or talks to anything, is out as a whole.
const STATEFUL =
  /\b(fetch|localStorage|sessionStorage|indexedDB|XMLHttpRequest|WebSocket|EventSource|sendBeacon|serviceWorker|BroadcastChannel)\b|document\.cookie/;
// A changed line that calls the service, runs text as code or markup, or reaches another origin or package.
const REACHES =
  /\bapi\b|\beval\b|\bnew Function\b|dangerouslySetInnerHTML|innerHTML|postMessage|window\.open|\bimport\(|https?:\/\/|@import|\burl\(|(?:from|import)\s+["'][^."']|gitleaks:allow/;

/**
 * @param {{ files: { path: string, oldMode: string, mode: string, before: string, after: string, lines: string[] }[],
 *   sensitive: string[], body?: string }} change every changed path as it was and is (a rename is two), with its changed lines
 * @returns {{ fast: boolean, why: string }}
 */
export function classify({ files, sensitive, body }) {
  const no = (why) => ({ fast: false, why });
  const kind = claimed(body);
  if (!kind) return no("its text has no line saying which kind of fast-lane change it is");
  if (!files.length) return no("it changes no file");
  if (files.length > MAX_FILES) return no(`it changes more than ${MAX_FILES} files`);
  if (files.reduce((n, f) => n + f.lines.length, 0) > MAX_LINES)
    return no(`it changes more than ${MAX_LINES} lines`);
  const globs = sensitive.map(globToRegExp);
  for (const { path, oldMode, mode, before, after, lines } of files) {
    // 000000: the file is new, or gone. A link, a submodule or an executable is no page or component.
    if (![oldMode, mode].every((m) => m === "100644" || m === "000000"))
      return no(`${path} is not a plain file`);
    if (globs.some((g) => g.test(path))) return no(`${path} is on the sensitive list`);
    if (NEVER.test(path)) return no(`${path} is never only presentation`);
    if (PAGE.test(path) || path === NOTES) continue;
    if (!STUDIO.test(path)) return no(`${path} is outside Studio's source and the site's pages`);
    // A test may fake the service; it ships to nobody.
    if (TEST.test(path)) continue;
    if (STATEFUL.test(before) || STATEFUL.test(after))
      return no(`${path} keeps state or talks to a service`);
    const line = lines.find((l) => REACHES.test(l));
    if (line)
      return no(`${path} changes a line that reaches beyond the page: ${line.trim().slice(0, 80)}`);
  }
  if (files.every((f) => f.path === NOTES)) return no("it changes nothing the lane checks");
  const studio = files.filter((f) => STUDIO.test(f.path));
  // The focused run is of the tests that import what changed: a change that brings none has nothing to run.
  if (studio.length && !studio.some((f) => TEST.test(f.path) && f.mode !== "000000"))
    return no("it changes Studio without changing or adding a test");
  return { fast: true, why: `${kind}, ${files.length} file(s)` };
}

/** Reads the change between two commits; every path as it was and is, so a rename out of or into a place shows. */
export function readChange(base, head, cwd = process.cwd()) {
  const git = (...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const raw = git("diff", "--raw", "-z", "--no-renames", "--no-abbrev", base, head).split("\0");
  const files = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, mode, , , status] = raw[i].slice(1).split(" ");
    const path = raw[i + 1];
    const show = (at) => git("cat-file", "blob", `${at}:${path}`);
    const before = status === "A" || oldMode === "160000" ? "" : show(base);
    const after = status === "D" || mode === "160000" ? "" : show(head);
    const lines = git(
      "diff",
      "--no-renames",
      "--no-ext-diff",
      "--no-textconv",
      "-U0",
      base,
      head,
      "--",
      `:(literal)${path}`,
    )
      .split("\n")
      .filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l))
      .map((l) => l.slice(1));
    files.push({ path, oldMode, mode, before, after, lines });
  }
  return files;
}

if (
  process.argv[1] &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
) {
  const [base, head, prHead] = process.argv.slice(2);
  const parent = execFileSync("git", ["rev-parse", `${head}^2`], { encoding: "utf8" }).trim();
  const sensitive = readFileSync(new URL("sensitive-paths.txt", import.meta.url), "utf8")
    .split("\n")
    .map((l) => l.replace(/#.*/, "").trim())
    .filter(Boolean);
  const { fast, why } = Number.isNaN(activeSince(process.env.FAST_LANE))
    ? { fast: false, why: "the lane is off" }
    : !prHead || parent !== prHead
      ? { fast: false, why: `the checkout is not ${prHead} merged into main` }
      : classify({ files: readChange(base, head), sensitive, body: process.env.PR_BODY });
  console.error(`Fast lane: ${fast} (${why})`);
  console.log(fast);
}
