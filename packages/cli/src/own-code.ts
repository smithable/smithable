// The owner's own code in an app: each file under src/custom/ with one
// kind, the files of code added elsewhere, Smithable's files changed by hand and the packages
// added. Told from where a file is, what the generator makes and what the files say, never from a
// list of names. No file's content is given, and nothing here speaks of testing.
import { lstatSync, type Stats } from "node:fs";
import { join, posix } from "node:path";
import { CUSTOM_CODE, customTree, linkIn, ownFiles } from "./custom-code.js";
import {
  appFiles,
  declaredPackages,
  editedByHand,
  hashFile,
  lostRecord,
  readRecord,
} from "./generate.js";
import { git, ownRepository, ROUTE_TREE } from "./git.js";
import type { Io } from "./io.js";
import { declaredPlugins } from "./plugins.js";
import { readTreeOrNone } from "./secrets.js";
import { isCode } from "./surface-check.js";
import { loadSpec } from "./validate.js";

export type OwnKind = "yours" | "starter" | "added" | "outside" | "edited" | "link";

export interface OwnCode {
  groups: {
    kind: OwnKind;
    title: string;
    note?: string;
    /** `with`: the file's tests and types of the same kind. */
    files: { path: string; with: string[] }[];
  }[];
  /** The names of the packages and plugins the owner added. */
  packages: string[];
  /** What could not be told, each in a sentence. With any, the list is not said to be empty. */
  unknown: string[];
  /** Said when all could be told and nothing is the owner's but files left as they were started. */
  none?: string;
}

const KINDS: { kind: OwnKind; title: string; note?: string }[] = [
  { kind: "yours", title: "Your code, written by you or by Smith for you" },
  { kind: "starter", title: "As Smithable started it" },
  { kind: "added", title: "Added by you, outside src/custom/" },
  { kind: "outside", title: "Outside the approved surface, by your choice" },
  {
    kind: "edited",
    title: "Made by Smithable, changed by hand",
    note: "The next change to the app is refused until the edit is moved or given up.",
  },
  { kind: "link", title: "Links, which are not followed" },
];

const NONE = "You have no code of your own in this app.";

const quiet: Io = { out: () => {}, err: () => {} };

/** What the generator writes now; undefined when the app's files do not say. */
function written(dir: string): ReturnType<typeof appFiles> | undefined {
  try {
    const loaded = loadSpec(dir, quiet);
    const packages = declaredPackages(dir);
    const { ir, auth } = loaded;
    if (!ir || !auth || typeof packages === "string") return undefined;
    return appFiles(dir, { ...loaded, ir, auth }, packages);
  } catch {
    return undefined;
  }
}

/** What is at a path, a link not followed; nothing when there is nothing, or a file above it. */
function at(path: string): Stats | undefined {
  try {
    return lstatSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
}

/** Only a plain file is ever read: a directory fails the read, and a pipe never ends it. */
const isFile = (path: string): boolean => at(path)?.isFile() === true;

function listReadable(dir: string): boolean {
  const path = join(dir, CUSTOM_CODE);
  if (!at(path)) return true;
  const text = isFile(path) ? readTreeOrNone(path) : undefined;
  if (text === undefined) return false;
  try {
    const list = JSON.parse(text.toString("utf8"));
    if (typeof list !== "object" || list === null || Array.isArray(list)) return false;
    const { own = [] } = list;
    return Array.isArray(own) && own.every((file) => typeof file === "string" && file !== "");
  } catch {
    return false;
  }
}

/**
 * The project's files outside src/custom/: what Git tracks, or would as it is not ignored, and
 * without a repository what is under src/. Undefined when Git cannot say.
 */
function elsewhere(dir: string): string[] | undefined {
  if (!ownRepository(dir)) return customTree(dir, "src").map((f) => f.path);
  const listed = git(dir, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  return listed.ok ? listed.out.split("\0").filter(Boolean) : undefined;
}

/**
 * The files of code and links outside src/custom/ that the generator does not make, into `kinds`.
 * `made` is its whole set, once-only files too; the router's tool writes one more.
 */
function addAdded(
  dir: string,
  made: ReadonlySet<string>,
  kinds: Map<string, OwnKind>,
  unknown: string[],
): void {
  if (!ownRepository(dir))
    unknown.push("This project has no Git history of its own, so only src/ was read.");
  const paths = elsewhere(dir);
  if (!paths) {
    unknown.push(
      "Git cannot list the project's files, so code outside src/custom/ cannot be told.",
    );
    return;
  }
  for (const listed of paths) {
    // What lies behind a link is not read: the link is what is named.
    const path = linkIn(dir, listed) ?? listed;
    if (path === "src/custom" || path.startsWith("src/custom/")) continue;
    if (made.has(path) || path === ROUTE_TREE) continue;
    const stat = lstatSync(join(dir, path), { throwIfNoEntry: false });
    if (!stat) continue;
    if (stat.isSymbolicLink()) {
      if (isCode(path) || path.startsWith("src/")) kinds.set(path, "link");
    } else if (stat.isDirectory())
      unknown.push(`${path} is a repository of its own and was not read.`);
    else if (isCode(path)) kinds.set(path, "added");
  }
}

/** The names of the packages and plugins the context file adds; undefined when it cannot say. */
function addedPackages(dir: string): string[] | undefined {
  try {
    const packages = declaredPackages(dir);
    if (typeof packages === "string") return undefined;
    return [...new Set([...Object.keys(packages), ...declaredPlugins(dir)])].sort();
  } catch {
    return undefined;
  }
}

/** The file a test or a file of types belongs to, when it is one and that file is there. */
function ownerOf(path: string, all: ReadonlySet<string>): string | undefined {
  const base = /^(.*?)(?:\.(?:test|spec)\.[cm]?[jt]sx?|\.d\.[cm]?ts)$/.exec(path)?.[1];
  if (base === undefined) return undefined;
  return ["ts", "tsx", "js", "jsx"].map((e) => `${base}.${e}`).find((p) => all.has(p));
}

export function ownCode(dir: string): OwnCode {
  const files = written(dir);
  const unknown: string[] = [];
  if (!files)
    unknown.push(
      "The app's description has a mistake, so a file as Smithable started it cannot be told from one you wrote.",
    );
  const lost = Boolean(lostRecord(dir));
  if (lost)
    unknown.push(
      ".smithable/files.json is missing or cannot be read, so which of Smithable's files were changed by hand cannot be told.",
    );
  const readable = listReadable(dir);
  if (!readable)
    unknown.push(
      `${CUSTOM_CODE} cannot be read, so which files you chose to take outside the approved surface cannot be told.`,
    );

  const starters = new Map(
    (files ?? []).filter((f) => f.zone === "custom").map((f) => [f.path, f.content]),
  );
  const outside = new Set(readable ? ownFiles(dir) : []);
  // A page taken over is not in the generator's files: the record holds what it would be now.
  const { files: record, copies = {} } = readRecord(dir);
  const kinds = new Map<string, OwnKind>();
  for (const { path, link } of customTree(dir)) {
    const start = starters.get(path);
    kinds.set(
      path,
      link
        ? "link"
        : outside.has(path)
          ? "outside"
          : isFile(join(dir, path)) &&
              ((start !== undefined &&
                readTreeOrNone(join(dir, path))?.equals(Buffer.from(start))) ||
                (Object.hasOwn(copies, path) && copies[path] === hashFile(join(dir, path))))
            ? "starter"
            : "yours",
    );
  }
  // Without both nobody can tell the generator's files from added ones.
  if (files || !lost)
    addAdded(
      dir,
      new Set([...(files ?? []).map((f) => f.path), ...Object.keys(record)]),
      kinds,
      unknown,
    );
  else unknown.push("Which code outside src/custom/ is yours cannot be told.");
  const packages = addedPackages(dir);
  if (!packages) unknown.push("The packages you added cannot be read from smithable.context.yml.");
  const writing = new Map((files ?? []).map((f) => [f.path, f.content]));
  const unlinked: Record<string, string> = {};
  for (const [path, hash] of Object.entries(record)) {
    const link = linkIn(dir, path);
    const there = at(join(dir, path));
    if (link) kinds.set(link, "link");
    // What is no plain file was put in the file's place by hand: named, never read.
    else if (there && !there.isFile()) kinds.set(posix.normalize(path), "edited");
    else if (there) unlinked[path] = hash;
  }
  for (const path of editedByHand(dir, unlinked, writing))
    kinds.set(posix.normalize(path), "edited");

  const all = new Set(kinds.keys());
  const under = new Map<string, string[]>();
  for (const path of [...all].sort()) {
    const owner = ownerOf(path, all);
    // One level only: a test of a test stands alone, or it would be shown nowhere.
    if (owner && !ownerOf(owner, all) && kinds.get(owner) === kinds.get(path))
      under.set(owner, [...(under.get(owner) ?? []), path]);
  }
  const nested = new Set([...under.values()].flat());
  const groups = KINDS.flatMap((group) => {
    const paths = [...all].filter((p) => kinds.get(p) === group.kind && !nested.has(p)).sort();
    return paths.length
      ? [{ ...group, files: paths.map((path) => ({ path, with: under.get(path) ?? [] })) }]
      : [];
  });
  const nothing = !unknown.length && !packages?.length && groups.every((g) => g.kind === "starter");
  return { groups, packages: packages ?? [], unknown, ...(nothing ? { none: NONE } : {}) };
}

/** The list as `smithable own --list` writes it. */
export function ownCodeText({ groups, packages, unknown, none }: OwnCode): string {
  const parts = groups.map(
    ({ title, note, files }) =>
      `${title}:\n${files
        .flatMap(({ path, with: more }) => [`  ${path}\n`, ...more.map((p) => `    ${p}\n`)])
        .join("")}${note ? `${note}\n` : ""}`,
  );
  if (packages.length) parts.push(`Packages you added: ${packages.join(", ")}\n`);
  return [...parts, ...unknown.map((u) => `${u}\n`), ...(none ? [`${none}\n`] : [])].join("\n");
}
