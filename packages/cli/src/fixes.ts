// Fixes that reach built apps (smithable-cloud docs/design/fixes-reach-apps.md §3, A 237): the
// fix files (fixes/<id>.yml in the engine's repository, embedded in fixes.gen.ts), and whether
// one affects a project, read from its spec files and package.json alone: never its records,
// logs or custom code. `smithable affected <id> --json` and `smithable fixes --json`.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { siteFrameMeetsGuest } from "@smithable/adapter-tanstack";
import { type AuthIR, closedLists, SCALAR_TYPES, type SpecIR, YamlEditor } from "@smithable/core";
import { FIXES } from "./fixes.gen.js";
import { recordedFixes } from "./generation-lock.js";
import type { Io } from "./io.js";
import { statements } from "./publish-drops.js";
import { loadSpec } from "./validate.js";

export const SEVERITIES = ["urgent", "security", "fix"] as const;
export const MIGRATIONS = ["none", "additive", "destructive"] as const;

export interface Fix {
  id: string;
  /** One plain sentence. */
  title: string;
  severity: (typeof SEVERITIES)[number];
  /** What could have happened, in the notice's words, or "none". */
  exposure: string;
  /**
   * What the app's owner must do themselves, in one plain sentence (rotate a key, tell their
   * visitors); none when the rebuild is all (fixes-reach-apps.md §4: mailed with the impact).
   */
  ownerAction?: string;
  /**
   * The features (as in `affects`, any one) of an app whose visitors may read more records with the
   * fix than without it: such an app gets it only after a yes. `ownerAction` says which records.
   */
  opens?: string[];
  /** The engine commit that brought the bug, or "unknown". */
  introduced: string;
  /** Any one holding makes an app affected (OR). */
  affects: { kit?: string[]; features?: string[]; stack?: string[] };
  migration: (typeof MIGRATIONS)[number];
}

const KEYS = [
  "id",
  "title",
  "severity",
  "exposure",
  "owner_action",
  "opens",
  "introduced",
  "affects",
  "migration",
];

/** A fix file read and checked: the fix, or what is wrong with it. */
export function readFix(name: string, text: string): { fix: Fix } | { errors: string[] } {
  const errors: string[] = [];
  let raw: Record<string, unknown>;
  try {
    raw = (new YamlEditor(text).get([]) ?? {}) as Record<string, unknown>;
  } catch (error) {
    return { errors: [`${name}: not YAML (${(error as Error).message.split("\n")[0]})`] };
  }
  const text_ = (key: string) => (typeof raw[key] === "string" ? (raw[key] as string).trim() : "");
  for (const key of Object.keys(raw))
    if (!KEYS.includes(key)) errors.push(`${name}: unknown key "${key}"`);
  for (const key of ["id", "title", "exposure", "introduced"])
    if (!text_(key)) errors.push(`${name}: "${key}" is missing`);
  if (text_("id") && `${text_("id")}.yml` !== name)
    errors.push(`${name}: its id is "${text_("id")}"; the file must be fixes/${text_("id")}.yml`);
  if (text_("id") && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text_("id")))
    errors.push(`${name}: an id is lowercase words joined by hyphens`);
  if (!SEVERITIES.includes(raw.severity as Fix["severity"]))
    errors.push(`${name}: "severity" is ${SEVERITIES.join(", ")}`);
  if (!MIGRATIONS.includes(raw.migration as Fix["migration"]))
    errors.push(`${name}: "migration" is ${MIGRATIONS.join(", ")}`);
  if ("owner_action" in raw && (typeof raw.owner_action !== "string" || !text_("owner_action")))
    errors.push(`${name}: "owner_action" is one plain sentence, or left out when there is none`);
  if (text_("owner_action").includes("\n"))
    errors.push(`${name}: "owner_action" is one sentence on one line`);
  const opens = raw.opens as string[] | undefined;
  if (opens !== undefined) {
    if (!Array.isArray(opens) || !opens.length || opens.some((f) => !knownFeature(f)))
      errors.push(`${name}: "opens" is a list of features, or left out when nobody reads more`);
    if (!text_("owner_action"))
      errors.push(`${name}: "opens" needs an "owner_action" that says which records`);
  }
  if (text_("introduced") && !/^(?:unknown|[0-9a-f]{7,40})$/.test(text_("introduced")))
    errors.push(`${name}: "introduced" is an engine commit or "unknown"`);
  const affects = (raw.affects ?? {}) as Record<string, unknown>;
  const lists: Fix["affects"] = {};
  for (const [key, value] of Object.entries(affects)) {
    if (!["kit", "features", "stack"].includes(key)) {
      errors.push(`${name}: affects has kit, features and stack, not "${key}"`);
      continue;
    }
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v)) {
      errors.push(`${name}: affects.${key} is a list of texts`);
      continue;
    }
    lists[key as keyof Fix["affects"]] = value as string[];
  }
  for (const path of lists.kit ?? [])
    if (!/^src\/kit\/[\w./-]+$/.test(path) || path.includes(".."))
      errors.push(`${name}: a kit path is the app's, like src/kit/Upload.tsx: "${path}"`);
  for (const feature of lists.features ?? [])
    if (!knownFeature(feature)) errors.push(`${name}: unknown feature "${feature}"`);
  if (!Object.values(lists).some((l) => l && l.length > 0))
    errors.push(`${name}: affects names no kit file, feature or package`);
  if (errors.length) return { errors };
  return {
    fix: {
      id: text_("id"),
      title: text_("title"),
      severity: raw.severity as Fix["severity"],
      exposure: text_("exposure"),
      ...(text_("owner_action") ? { ownerAction: text_("owner_action") } : {}),
      ...(opens ? { opens } : {}),
      introduced: text_("introduced"),
      affects: lists,
      migration: raw.migration as Fix["migration"],
    },
  };
}

const knownFeature = (feature: string) => {
  if (["any", "action:touches", "list:locked", "frame:site", "read:empty-no"].includes(feature))
    return true;
  const m = /^(page|field|auth|section|theme):([\w-]+)$/.exec(feature);
  if (!m) return false;
  return m[1] !== "field" || [...SCALAR_TYPES, "choice", "reference", "list"].includes(m[2] ?? "");
};

/** Every fix file embedded in this engine, read; a broken one throws (the build checks them). */
export function allFixes(): Fix[] {
  return Object.entries(FIXES)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, text]) => {
      const read = readFix(name, text);
      if ("errors" in read) throw new Error(read.errors.join("\n"));
      return read.fix;
    });
}

export type Answer = { answer: "yes" | "no" | "unknown"; reason: string };

/** The project's spec files, read at the first question and kept for the others. */
export function specOnce(dir: string): () => ReturnType<typeof loadSpec> {
  let spec: ReturnType<typeof loadSpec> | undefined;
  return () => (spec ??= loadSpec(dir, { out: () => {}, err: () => {} }));
}

/** Whether visitors may read more of the app's records with the fix than without it. */
export const opensReading = (fix: Fix, spec: ReturnType<typeof loadSpec>): boolean =>
  fix.opens?.some((feature) => holds(feature, spec)) === true;

/** The models visitors read only where a yes/no field that may be empty is no. */
const readWhereNo = (ir: SpecIR, auth: AuthIR): string[] =>
  Object.entries(auth.public.readWhere).flatMap(([name, where]) => {
    const fields = ir.models.find((m) => m.name === name)?.fields;
    return Object.entries(where).some(
      ([key, wanted]) => wanted === false && !fields?.find((f) => f.name === key)?.required,
    )
      ? [name]
      : [];
  });

/** The models of which visitors may read more records with the fix, where it can tell. */
export const opensModels = (fix: Fix, { ir, auth }: ReturnType<typeof loadSpec>): string[] =>
  fix.opens?.includes("read:empty-no") && ir && auth ? readWhereNo(ir, auth) : [];

/** Whether a fix affects the project in `dir`, from its spec files and package.json alone. */
export function affects(dir: string, fix: Fix, read = specOnce(dir)): Answer {
  const { kit = [], features = [], stack = [] } = fix.affects;
  const kitFile = kit.find((path) => existsSync(join(dir, path)));
  if (kitFile) return { answer: "yes", reason: `The app has ${kitFile}.` };
  // What could not be read leaves "unknown" only when nothing else says yes.
  let unread: string | undefined;
  if (features.length) {
    const spec = read();
    if (!spec.ir || !spec.auth || (!spec.ux && features.some((f) => /^(theme|frame):/.test(f))))
      unread = "The app's spec files could not be read.";
    else {
      const holding = features.find((f) => holds(f, spec));
      if (holding) return { answer: "yes", reason: `The app has ${FEATURE_WORDS(holding)}.` };
    }
  }
  if (stack.length) {
    let pkg:
      | {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
          packageManager?: string;
        }
      | undefined;
    try {
      pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    } catch {
      unread ??= "The app's package.json could not be read.";
    }
    const found = stack.find(
      (p) =>
        pkg?.dependencies?.[p] ??
        pkg?.devDependencies?.[p] ??
        pkg?.packageManager?.startsWith(`${p}@`),
    );
    if (found) return { answer: "yes", reason: `The app uses ${found}.` };
  }
  if (unread) return { answer: "unknown", reason: unread };
  return {
    answer: "no",
    reason: `The app has none of what the fix is about (${[...kit, ...features, ...stack].join(", ")}).`,
  };
}

const FEATURE_WORDS = (feature: string) => {
  const [kind, value] = feature.split(":");
  return kind === "any"
    ? "what every app has"
    : kind === "page"
      ? `a ${value} page`
      : kind === "field"
        ? `a ${value} field`
        : kind === "auth"
          ? value === "none"
            ? "no sign-in"
            : `sign-in with ${value}`
          : kind === "section"
            ? `the ${value} section`
            : kind === "action"
              ? "a custom action with touches"
              : kind === "list"
                ? "a list that is locked by a condition"
                : kind === "read"
                  ? "records visitors read only where a yes/no field that may be empty is no"
                  : kind === "frame"
                    ? "sign-in, a page in the site's frame and a workspace page a guest may open"
                    : `the ${value} theme`;
};

/**
 * Whether the app has a feature a fix names, each a predicate on the spec files (§3): any,
 * page:<kind>, field:<type> (a scalar, choice, reference or list), auth:<provider> or auth:none,
 * section:<name> (non-empty), action:touches (a custom action whose contract names what it
 * touches), list:locked (a list with a condition in `locked`), frame:site (sign-in, a page the ux
 * file gives `frame: site`, and a workspace page a guest may open: the generator's own test),
 * read:empty-no (visitors read a model only where a yes/no field that may be empty is no),
 * theme:<preset> (the app's theme, or a page's own; a page theme that names no preset keeps the
 * app's). One that needs two things together is written here as
 * one predicate, so a fix never needs AND.
 */
function holds(feature: string, spec: ReturnType<typeof loadSpec>): boolean {
  const { ir, auth, ux } = spec;
  if (!ir || !auth) return false;
  if (feature === "any") return true;
  const [kind, value = ""] = feature.split(":");
  if (kind === "page") return ir.pages.some((p) => p.pattern.kind === value);
  if (kind === "field")
    return ir.models.some((m) =>
      m.fields.some((f) =>
        f.type.kind === "scalar"
          ? f.type.name === value
          : f.type.kind === "choice"
            ? value === "choice"
            : f.type.kind === "relation" && value === (f.type.many ? "list" : "reference"),
      ),
    );
  if (kind === "auth")
    return auth.signIn === "none"
      ? value === "none"
      : auth.signIn.providers.some((p) => p === value);
  if (kind === "section") {
    const sections: Record<string, unknown[]> = {
      incoming: ir.incoming,
      outgoing: ir.outgoing,
      timers: ir.timers,
      queries: ir.queries,
      actions: ir.actions,
    };
    const list = sections[value];
    if (list) return list.length > 0;
    const plugin = ir.extensions?.[value];
    return Array.isArray(plugin)
      ? plugin.length > 0
      : plugin !== null && typeof plugin === "object"
        ? Object.keys(plugin).length > 0
        : plugin !== undefined;
  }
  if (kind === "list") return closedLists(ir).length > 0;
  if (kind === "read") return readWhereNo(ir, auth).length > 0;
  if (kind === "frame") return ux !== undefined && siteFrameMeetsGuest(ir, ux, auth);
  if (kind === "action") return ir.actions.some((a) => a.custom && a.touches);
  if (kind === "theme")
    return (
      ux !== undefined &&
      [ux, ...Object.values(ux.pages)].some((look) => look.theme?.preset === value)
    );
  return false;
}

/**
 * `smithable affected <id> [--json]`: yes, no, unknown or already in, with a one-line reason. In
 * JSON the last is a "no" with `alreadyIn`, for those who ask whether the app needs an update.
 */
export function affectedCommand(
  dir: string,
  io: Io,
  id: string | undefined,
  json: boolean,
): number {
  const fix = id ? allFixes().find((f) => f.id === id) : undefined;
  if (!fix) {
    io.err(
      id
        ? `No fix "${id}" in this engine: smithable fixes lists them.\n`
        : "Name a fix: smithable affected <id>.\n",
    );
    return 2;
  }
  const result = affects(dir, fix);
  const alreadyIn = result.answer !== "no" && recordedFixes(dir)?.has(fix.id) === true;
  const reason = alreadyIn ? "The app was last generated with this fix." : result.reason;
  io.out(
    json
      ? `${JSON.stringify({ fix: fix.id, answer: alreadyIn ? "no" : result.answer, ...(alreadyIn ? { alreadyIn } : {}), reason })}\n`
      : `${alreadyIn ? "already in" : result.answer}: ${reason}\n`,
  );
  return 0;
}

/** `smithable fixes [--json]`: the fix files this engine carries (fixes.json in the image). */
export function fixesCommand(io: Io, json: boolean): number {
  const fixes = allFixes();
  if (json) io.out(`${JSON.stringify({ fixes }, null, 2)}\n`);
  else for (const f of fixes) io.out(`${f.id} (${f.severity}): ${f.title}\n`);
  return 0;
}

// A column as the migrator writes one: a plain type and a plain value, or empty. Nothing is worked
// out when a record is written, and it is not named as SQLite names a row's own number, or true or
// false, which what is there may read. Read from the text itself: only there is a quoted "default", part of a type, told from the word.
const COLUMN =
  /^ALTER TABLE (?:`[^`]+`|\w+) ADD (?:COLUMN )?(?!`?(?:rowid|_rowid_|oid|true|false)\b)(?:`[^`]+`|(?!COLUMN\b)\w+) (?:text|integer|real|numeric|blob)(?:\(\d+\))?(?: DEFAULT (?:'(?:[^']|'')*'|-?\d+(?:\.\d+)?|true|false)(?: NOT NULL)?)?;?$/i;
// An index as the migrator writes one: of columns by their quoted names, of all records or of those
// where one is empty or is not.
const INDEX =
  /^CREATE INDEX `[^`]+` ON `[^`]+` \(`[^`]+`(?:,`[^`]+`)*\)(?: WHERE (?:"[^"]+"\."[^"]+"|`[^`]+`\.`[^`]+`) is (?:not )?null)?;?$/i;
// A table as the migrator writes one, with columns of its own: whole texts and quoted names, and
// between them no second statement, no comment and no parameter, which SQLite reads its own way.
const TABLE =
  /^CREATE TABLE (?:IF NOT EXISTS )?`[^`]+` \((?:'[^']*'|"[^"]*"|`[^`]*`|(?!--|\/\*)[^'"`;$@#:?[\]])*\);?$/i;

/**
 * What a database change does to the build before it (§5, the `additive` check): `none`; or
 * `additive` when every statement only adds (a table, a plain index, a column that may be
 * empty or has a default), so the previous build still runs on the migrated schema; otherwise
 * `destructive`, which is never applied automatically. Anything not known to be safe counts as
 * destructive (a unique index, a table rebuilt, a column dropped or renamed).
 */
export function migrationKind(sql: string[], carried: string[] = []): Fix["migration"] {
  // Split as the migrator splits it, and each piece read as SQLite does: quotes, comments and all.
  const split = (text: string) => text.split("--> statement-breakpoint");
  const pieces = sql.flatMap(split).filter((piece) => statements(piece).length > 0);
  if (pieces.length === 0) return "none";
  // Rows given the names the build before already looks them up by: it runs on them as well.
  const names = new Set(carried.flatMap(split).flatMap(statements));
  // Each piece by its own text: two that differ only in their quotes are not the same statement.
  const adds = (piece: string) =>
    COLUMN.test(piece.trim()) ||
    INDEX.test(piece.trim()) ||
    TABLE.test(piece.trim()) ||
    statements(piece).every((s) => names.has(s));
  return pieces.every(adds) ? "additive" : "destructive";
}

/** A schema as drizzle-kit keeps it after each migration (drizzle/meta/NNNN_snapshot.json). */
export interface SchemaSnapshot {
  tables: Record<
    string,
    {
      name: string;
      columns: Record<string, { name: string; type: string; notNull?: boolean; default?: unknown }>;
      indexes?: Record<string, { name: string; columns: string[]; isUnique?: boolean }>;
      foreignKeys?: Record<string, { name: string; columnsFrom: string[]; tableTo: string }>;
    }
  >;
}

/**
 * What a destructive migration loses or may refuse, one plain line each (fixes-reach-apps §5
 * "Data"): the tables and columns that go, a column whose type changes, a column that becomes
 * required, a new rule (unique, a reference) old records may break. Words only, never a value.
 * None (undefined) when the comparison finds nothing to say, so the service keeps the update
 * held rather than read it as losing nothing; with more than 40 lines it holds it too.
 */
export function migrationConsequences(
  before: SchemaSnapshot,
  after: SchemaSnapshot,
): { about: "records"; says: string }[] | undefined {
  const lines: string[] = [];
  const then = new Map(Object.values(before.tables).map((t) => [t.name, t]));
  const now = new Map(Object.values(after.tables).map((t) => [t.name, t]));
  for (const table of then.values())
    if (!now.has(table.name))
      lines.push(`The table ${table.name} is removed, with all its records.`);
  for (const later of now.values()) {
    const table = then.get(later.name);
    if (!table) continue;
    for (const column of Object.values(table.columns)) {
      const next = later.columns[column.name];
      if (!next) {
        lines.push(`The column ${column.name} of ${table.name} is removed, with its values.`);
        continue;
      }
      if (next.type !== column.type)
        lines.push(
          `The column ${column.name} of ${table.name} changes from ${column.type} to ${next.type}: values that do not convert are lost.`,
        );
      if (next.notNull && !column.notNull)
        lines.push(
          `The column ${column.name} of ${table.name} becomes required: records without a value stop the update.`,
        );
    }
    for (const next of Object.values(later.columns))
      if (!table.columns[next.name] && next.notNull && next.default === undefined)
        lines.push(
          `A required column ${next.name} is added to ${table.name} with no value to give its records: they stop the update.`,
        );
    const uniques = (t: typeof table) =>
      new Set(
        Object.values(t.indexes ?? {})
          .filter((i) => i.isUnique)
          .map((i) => i.columns.join(", ")),
      );
    const was = uniques(table);
    for (const columns of uniques(later))
      if (!was.has(columns))
        lines.push(
          `${table.name}'s ${columns} must now be unique: records that share a value stop the update.`,
        );
    const refs = (t: typeof table) =>
      new Set(
        Object.values(t.foreignKeys ?? {}).map((f) => `${f.columnsFrom.join(", ")} → ${f.tableTo}`),
      );
    const had = refs(table);
    for (const ref of refs(later))
      if (!had.has(ref))
        lines.push(
          `${table.name}'s ${ref.replace(" → ", " now refers to ")}: records that refer to nothing there stop the update.`,
        );
  }
  if (!lines.length) return undefined;
  return lines.map((says) => ({ about: "records" as const, says: says.slice(0, 500) }));
}
