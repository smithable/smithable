// A pull request that changes a browser walk is merged only when that walk passed with the same file:
// on GitHub, or here (scripts/walk-merge.mjs, asked by merge-green). A walk that passes here calls
// walkRecord, a single run and the gate's alike, which notes each of its files by content (git's
// blob), under the clone's common git dir beside the gate's marks, so every worktree shares them.
// `node scripts/walk-record.mjs check <base> <head>` is for the push (.githooks/pre-push): it says
// which changed files no run has passed with yet, and the command for one on GitHub. It refuses
// nothing, since the walk runs there on the pushed branch (T4790).
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";

/**
 * Each walk by its entry, and what scripts/ci-one.sh runs it as on GitHub. Its files are the entry
 * and what it imports.
 */
export const WALKS = {
  "scripts/test-apps.mjs": "<an example that runs the changed step>",
  "scripts/test-studio.mjs": "studio:walk",
  "scripts/test-apps-parallel.mjs": "<an example that runs the changed step>",
  "scripts/test-studio-look.mjs": "studio:look",
};
/** What the walks stand on and holds no step: a change here asks for no run. */
const SUPPORT = [
  "dev-app",
  "fake-model",
  "lint-guard",
  "patience",
  "ports",
  "studio-test-processes",
  "walk-guard",
  "walk-record",
].map((name) => `scripts/${name}.mjs`);
export const WAY_OUT = "Walk-not-run";

/**
 * The names a module imports, by its code alone: an import in a comment, or written out in a text,
 * brings nothing in, and a run counted for it would not have run the file.
 */
export function importsOf(source) {
  const texts = [];
  let code = "";
  let i = 0;
  const skip = (pattern) => {
    pattern.lastIndex = i;
    const [found] = pattern.exec(source) ?? [source[i]];
    i += found.length;
    return found;
  };
  /** A text's place in the code: its number, so that nothing in it reads as code. */
  const put = (text) => {
    code += ` "${texts.push(text) - 1}" `;
  };
  /** Code up to the end, or to the brace that closes a template's `${`. */
  const read = (inTemplate) => {
    let depth = 0;
    while (i < source.length) {
      const c = source[i];
      if (source.startsWith("//", i)) skip(/[^\n]*/y);
      else if (source.startsWith("/*", i)) skip(/\/\*[\s\S]*?(?:\*\/|$)/y);
      else if (c === '"') put(skip(/"(?:\\[\s\S]|[^"\\\n])*"?/y).slice(1, -1));
      else if (c === "'") put(skip(/'(?:\\[\s\S]|[^'\\\n])*'?/y).slice(1, -1));
      else if (c === "`") template();
      // A slash where a value starts opens a pattern, which may hold quotes; elsewhere it divides.
      else if (
        c === "/" &&
        /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|do|else|void|delete|throw|new|yield|await))\s*$/.test(
          code.slice(-40),
        )
      )
        put(skip(/\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/y));
      else {
        if (c === "{") depth++;
        else if (c === "}" && inTemplate && depth-- === 0) return;
        code += c;
        i++;
      }
    }
  };
  const template = () => {
    i++;
    let text = "";
    let plain = true;
    while (i < source.length && source[i] !== "`") {
      if (source.startsWith("${", i)) {
        plain = false;
        i += 2;
        code += " ";
        read(true);
        i++;
      } else text += skip(/\\[\s\S]|[^\\]/y);
    }
    i++;
    put(plain ? text : "");
  };
  read(false);
  return [...code.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)"(\d+)"/g)].map(([, n]) => texts[n]);
}

/** A walk's files, from `read(path)`: the source, or undefined for a file that is not there. */
export function walkFiles(entry, read) {
  const files = new Set();
  const add = (path) => {
    if (files.has(path) || SUPPORT.includes(path)) return;
    const source = read(path);
    if (source === undefined) return;
    files.add(path);
    for (const name of importsOf(source))
      if (/^\.{1,2}\/.+\.mjs$/.test(name)) add(posix.join(posix.dirname(path), name));
  };
  add(entry);
  return [...files];
}

const git = (cwd, ...args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
const records = (cwd) =>
  join(git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir"), "verified", "walk");

/**
 * Call when a walk starts: it takes its files' contents as they are then. The function returned is
 * for a run that passed, with what it ran (the example apps' names). A note is by content, and says
 * which file of which walk had it: the same content at another path, or in a walk that did not run,
 * has not been tried.
 */
export function walkRecord(entry, repo = fileURLToPath(new URL("..", import.meta.url))) {
  let files = [];
  let blobs = [];
  let dir;
  try {
    files = walkFiles(entry, (path) =>
      existsSync(join(repo, path)) ? readFileSync(join(repo, path), "utf8") : undefined,
    );
    // Asked first: Git hashes a file outside a repository too, and the note would then fail.
    dir = records(repo);
    blobs = files.map((file) => git(repo, "hash-object", file));
  } catch {
    // Not a clone of Git: there is no push to guard.
  }
  return (ran) => {
    if (!blobs.length) return;
    mkdirSync(dir, { recursive: true });
    for (const [n, blob] of blobs.entries())
      appendFileSync(
        join(dir, blob),
        `${[ran, new Date().toISOString(), files[n], WALKS[entry] ?? entry].join("\t")}\n`,
      );
  };
}

/** A commit's files by path. */
function readerAt(commit, cwd) {
  // Only a file that is not in the commit is passed over; one that cannot be read throws. The whole
  // tree, also from a folder of the clone.
  const tree = git(cwd, "ls-tree", "-r", "-z", "--full-tree", "--name-only", commit);
  const there = new Set(tree.split("\0"));
  return (path) => (there.has(path) ? git(cwd, "show", `${commit}:${path}`) : undefined);
}

/** The walks each walk file is part of at a commit. */
export function walksAt(commit, cwd = process.cwd(), read = readerAt(commit, cwd)) {
  const walks = new Map();
  for (const [entry, walk] of Object.entries(WALKS))
    for (const file of walkFiles(entry, read))
      walks.set(file, [...new Set([...(walks.get(file) ?? []), walk])]);
  return walks;
}

const PAIRS = "scripts/feature-pairs.mjs";
const APPS = "scripts/test-apps.mjs";

/**
 * pairFlow's whole text: up to the first closing brace at a line's start where it compiles, since
 * a text inside it may have such a line too. Compiled only, never run. None when it is declared more
 * than once by the look of its lines: a copy in a comment must not be read for the real one.
 */
function pairFlowOf(source = "") {
  const declared = [...source.matchAll(/^async function pairFlow\(/gm)];
  if (declared.length !== 1) return;
  const from = declared[0].index;
  for (const brace of source.slice(from).matchAll(/^}/gm)) {
    const text = source.slice(from, from + brace.index + 1);
    try {
      new Script(text);
      return text;
    } catch {
      // Not its end yet.
    }
  }
}

/**
 * The pair apps a change of `file` must be run with (T6084): all of them, since they share the
 * fixture, the checks and pairFlow. Any other example says nothing of them. A list that cannot be
 * read whole, or a pair file that is gone, stays as a name no job has, so the merge refuses.
 */
function pairsNeeded(file, read, before) {
  if (file !== PAIRS && file !== APPS) return;
  const source = read(PAIRS);
  const unread = [`<a pair app, not read from ${PAIRS}>`];
  if (source === undefined) return before(PAIRS) === undefined ? undefined : unread;
  if (file === APPS) {
    const now = pairFlowOf(read(APPS));
    if (now !== undefined && now === pairFlowOf(before(APPS))) return;
  }
  // Once only, as for pairFlow: a copy in a comment is not the list.
  const once = source.match(/^export const variants\b/gm)?.length === 1;
  const list = once ? /^export const variants = \[([^\]]*)\];/m.exec(source)?.[1] : undefined;
  // A comment beside an entry goes before the list is split; a quoted text is kept as written.
  const names = (list ?? "")
    .replace(/("[^"]*")|\/\/.*|\/\*[\s\S]*?\*\//g, "$1")
    .split(",")
    .map((entry) => entry.trim());
  // Only the comma after the last name may leave an empty entry.
  if (!names.at(-1)) names.pop();
  if (!names.length || !names.every((name) => /^"[a-z0-9-]+"$/.test(name))) return unread;
  return names.map((name) => name.slice(1, -1));
}

/**
 * Each walk file the commits from `base` to `head` add or change, with what is known of its content:
 * the runs that passed with it here (`ran`, the last at `at`) and a commit's trailer that excuses it
 * (`reason`). `walks` are the walks it is part of, and `pairs` the pair apps it must also have run. It sees a walk's own files only: a change to the
 * product that breaks an unchanged step is CI's to find.
 */
export function checkWalks(base, head, cwd = process.cwd()) {
  // -z: a name with letters beyond ASCII comes as it is, not quoted.
  const names = [
    "diff",
    "--no-relative",
    "--name-only",
    "-z",
    "--no-renames",
    "--diff-filter=d",
    base,
    head,
  ];
  const changed = git(cwd, ...names)
    .split("\0")
    .filter(Boolean);
  const read = readerAt(head, cwd);
  const before = readerAt(base, cwd);
  const excused = git(
    cwd,
    "log",
    `--format=%H%x09%(trailers:key=${WAY_OUT},valueonly,separator=%x20)`,
    `${base}..${head}`,
  )
    .split("\n")
    .map((line) => line.split("\t"))
    .filter(([, reason]) => reason?.trim());
  const blobAt = (commit, path) => {
    try {
      return git(cwd, "rev-parse", `${commit}:${path}`);
    } catch {
      return undefined;
    }
  };
  // A file two walks share is satisfied by either.
  return [...walksAt(head, cwd, read)]
    .filter(([file]) => changed.includes(file))
    .map(([file, walks]) => {
      const blob = blobAt(head, file);
      const record = join(records(cwd), blob);
      // A note from before it named its file and walk cannot tell which it was, so it is none.
      const passes = existsSync(record)
        ? readFileSync(record, "utf8")
            .split("\n")
            .map((line) => line.split("\t"))
            .filter(([, , path, walk]) => path === file && walks.includes(walk))
        : [];
      const ran = [...new Set(passes.map(([name]) => name))].join(", ") || undefined;
      const at = ran && passes.at(-1)[1];
      const reason = excused.find(([c]) => blobAt(c, file) === blob)?.[1];
      return { file, blob, walks, ran, at, reason, pairs: pairsNeeded(file, read, before) };
    });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, base, head] = process.argv.slice(2);
  if (command !== "check" || !base || !head) {
    console.error("usage: node scripts/walk-record.mjs check <base> <head>");
    process.exit(2);
  }
  const found = checkWalks(base, head);
  for (const { file, ran, reason } of found) {
    if (ran) console.error(`pre-push: ${file}: this content passed a run (${ran}).`);
    else if (reason) console.error(`pre-push: ${file}: not run, ${WAY_OUT}: ${reason}`);
  }
  const missing = found.filter((f) => !f.ran && !f.reason);
  for (const { file } of missing)
    console.error(`pre-push: ${file} has changes no run has passed with yet; the merge needs one.`);
  for (const name of new Set(found.filter((f) => !f.reason).flatMap((f) => f.pairs ?? [])))
    console.error(
      `pre-push: the pair apps changed; the merge needs a run of ${name} on the head: scripts/ci-one.sh ${name} --ref <this branch>`,
    );
  for (const walk of new Set(missing.map((f) => f.walks[0])))
    console.error(`Once pushed: scripts/ci-one.sh "${walk}" --ref <this branch>`);
  if (missing.length)
    console.error(
      `The full-ci label's run counts too. If it cannot run, a commit trailer "${WAY_OUT}: <reason>" lets the merge through.`,
    );
}
