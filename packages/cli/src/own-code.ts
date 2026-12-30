// The owner's own code in an app (already-tested.md §7): each file under src/custom/ with one
// kind, and Smithable's files changed by hand. Told from where a file is and what the files say,
// never from a name. No file's content is given, and nothing here speaks of testing.
import { join, posix } from "node:path";
import { CUSTOM_CODE, customTree, ownFiles } from "./custom-code.js";
import { appFiles, declaredPackages, editedByHand, lostRecord, readRecord } from "./generate.js";
import type { Io } from "./io.js";
import { readTreeOrNone } from "./secrets.js";
import { loadSpec } from "./validate.js";

export type OwnKind = "yours" | "starter" | "outside" | "edited" | "link";

export interface OwnCode {
  groups: {
    kind: OwnKind;
    title: string;
    note?: string;
    /** `with`: the file's tests and types of the same kind. */
    files: { path: string; with: string[] }[];
  }[];
  /** What could not be told, each in a sentence. With any, the list is not said to be empty. */
  unknown: string[];
  /** Said instead of the list, when all could be told and nothing is the owner's. */
  none?: string;
}

const KINDS: { kind: OwnKind; title: string; note?: string }[] = [
  { kind: "yours", title: "Written by you" },
  { kind: "starter", title: "As Smithable started it" },
  { kind: "outside", title: "Outside the approved surface, by your choice" },
  {
    kind: "edited",
    title: "Made by Smithable, changed by hand",
    note: "The next change to the app is refused until the edit is moved or given up.",
  },
  { kind: "link", title: "Links, which are not followed" },
];

const NONE = "Everything in this app is made by Smithable.";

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

function listReadable(dir: string): boolean {
  const text = readTreeOrNone(join(dir, CUSTOM_CODE));
  if (text === undefined) return true;
  try {
    JSON.parse(text.toString("utf8"));
    return true;
  } catch {
    return false;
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
  if (lostRecord(dir))
    unknown.push(
      ".smithable/files.json is missing or cannot be read, so which of Smithable's files were changed by hand cannot be told.",
    );
  if (!listReadable(dir))
    unknown.push(
      `${CUSTOM_CODE} cannot be read, so which files you chose to take outside the approved surface cannot be told.`,
    );

  const starters = new Map(
    (files ?? []).filter((f) => f.zone === "custom").map((f) => [f.path, f.content]),
  );
  const outside = new Set(ownFiles(dir));
  const kinds = new Map<string, OwnKind>();
  for (const { path, link } of customTree(dir)) {
    const start = starters.get(path);
    kinds.set(
      path,
      link
        ? "link"
        : outside.has(path)
          ? "outside"
          : start !== undefined && readTreeOrNone(join(dir, path))?.equals(Buffer.from(start))
            ? "starter"
            : "yours",
    );
  }
  const writing = new Map((files ?? []).map((f) => [f.path, f.content]));
  for (const path of editedByHand(dir, readRecord(dir).files, writing))
    kinds.set(posix.normalize(path), "edited");

  const all = new Set(kinds.keys());
  const under = new Map<string, string[]>();
  for (const path of [...all].sort()) {
    const owner = ownerOf(path, all);
    if (owner && kinds.get(owner) === kinds.get(path))
      under.set(owner, [...(under.get(owner) ?? []), path]);
  }
  const nested = new Set([...under.values()].flat());
  const groups = KINDS.flatMap((group) => {
    const paths = [...all].filter((p) => kinds.get(p) === group.kind && !nested.has(p)).sort();
    return paths.length
      ? [{ ...group, files: paths.map((path) => ({ path, with: under.get(path) ?? [] })) }]
      : [];
  });
  return { groups, unknown, ...(!groups.length && !unknown.length ? { none: NONE } : {}) };
}

/** The list as `smithable own --list` writes it. */
export function ownCodeText({ groups, unknown, none }: OwnCode): string {
  const parts = groups.map(
    ({ title, note, files }) =>
      `${title}:\n${files
        .flatMap(({ path, with: more }) => [`  ${path}\n`, ...more.map((p) => `    ${p}\n`)])
        .join("")}${note ? `${note}\n` : ""}`,
  );
  return [...parts, ...unknown.map((u) => `${u}\n`), ...(none ? [`${none}\n`] : [])].join("\n");
}
