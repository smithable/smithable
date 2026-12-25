import {
  EDITABLE_FILES,
  editAsOperations,
  findOperation,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { describeChange } from "@smithable/index";
import { git, ownRepository, trailer } from "./git.js";
import { milestones } from "./milestones.js";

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
          /** Left out when unknown. */
          cost?: number;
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
