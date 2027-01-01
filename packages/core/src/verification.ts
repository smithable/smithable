import { modelAccess, pageAccess } from "./access.js";
import { type OperationResult, type ProjectFiles, specBefore } from "./apply.js";
import { type AuthIR, validateAuth } from "./auth.js";
import { conditionText, wantedValues } from "./condition.js";
import { validateContent } from "./content.js";
import type { Condition, SpecIR } from "./ir.js";
import type { KeptResult } from "./kept-check.js";
import { keptConsequences, namesAfter } from "./kept-rules.js";
import { slotName } from "./media.js";
import type { Effect } from "./operation.js";
import { carriesChanged } from "./sections/outgoing.js";
import { visitorWarnings } from "./visitor-warnings.js";

/**
 * What a change will do and what was verified (docs/design/change-verified.md): one object, read
 * before Apply (every check not run) and after it (each check as it ran). Core fills what it
 * knows from the files; the host adds the counts, the checks it runs, the revision and the place.
 */
export type CheckState = "passed" | "failed" | "not-run" | "inconclusive" | "not-configured";
export type CheckId =
  | "spec"
  | "generate"
  | "migrate"
  | "data"
  | "surface"
  | "dependencies"
  | "typecheck"
  | "tests"
  | "kept"
  | "browser"
  | "outside";
export type CheckKind = "deterministic" | "unit" | "end-to-end";
export type Depth = "change" | "tests" | "browser";

export interface Check {
  id: CheckId;
  kind: CheckKind;
  state: CheckState;
  /** One plain sentence: "12 of 12 customers kept a phone". */
  says: string;
  /** Why it was not run, is inconclusive or failed: "blocked by typecheck". */
  reason?: string;
  /** When it ran (ISO time); a check that did not run has none. */
  at?: string;
  evidence?: {
    ran?: number;
    failed?: number;
    /** Failed test names with their project-relative files, without failure output. */
    failures?: string[];
    /** A committed change awaits its own tests in the background. */
    pendingSince?: number;
    /** This covers only the owner's tests, independently of the full change check. */
    ownOnly?: boolean;
    log?: string;
    /** `kept`: each rule with its own state (keep-checking.md §5). */
    rules?: KeptResult[];
  };
}

export interface Consequence {
  about: "records" | "access" | "custom-code" | "outside" | "media" | "kept";
  /** "4 of 31 orders lose their discount code". */
  says: string;
  undo: "full" | "data-snapshot" | "none";
  /** What it is about, for a reader that acts on it (sampleusers): a model, a field of it. */
  model?: string;
  field?: string;
  /** The kept rule it is about (docs/design/keep-checking.md §6). */
  rule?: string;
  /** It lets visitors read records they did not: the change asks before it is applied, like a loss. */
  asks?: true;
  /** A new field's default in the records there are: its text holds that value. */
  fills?: true;
}

export interface Changed {
  models: string[];
  /** "Model.field". */
  fields: string[];
  pages: string[];
  actions: string[];
}

export interface Verification {
  /** The checkpoint's commit; "" before the change and on a failure. */
  revision: string;
  /** The revision the change was made against (the host's). */
  base: string;
  environment: { where: "local" | "studio" | "hosted"; engine: string };
  depth: Depth;
  changed: Changed;
  consequences: Consequence[];
  checks: Check[];
}

/** The checks in their order, each with its kind (§3.1). */
export const CHECKS: readonly { id: CheckId; kind: CheckKind }[] = [
  { id: "spec", kind: "deterministic" },
  { id: "generate", kind: "deterministic" },
  { id: "migrate", kind: "deterministic" },
  { id: "data", kind: "deterministic" },
  // The app's own code on the approved surface (custom-code-surface.md §4).
  { id: "surface", kind: "deterministic" },
  { id: "dependencies", kind: "deterministic" },
  { id: "typecheck", kind: "deterministic" },
  { id: "tests", kind: "unit" },
  { id: "kept", kind: "unit" },
  { id: "browser", kind: "end-to-end" },
  { id: "outside", kind: "deterministic" },
];

/**
 * The checks a depth runs; each depth includes the one before (§3.3). `kept` is depth `change`'s and
 * the one filled in after the answer: it runs in the background once the change is committed.
 */
export const DEPTH_CHECKS: Record<Depth, readonly CheckId[]> = {
  change: ["spec", "generate", "migrate", "data", "kept", "outside"],
  tests: [
    "spec",
    "generate",
    "migrate",
    "data",
    "kept",
    "outside",
    "surface",
    "dependencies",
    "typecheck",
    "tests",
  ],
  browser: [
    "spec",
    "generate",
    "migrate",
    "data",
    "kept",
    "outside",
    "surface",
    "dependencies",
    "typecheck",
    "tests",
    "browser",
  ],
};

export const DEPTHS: readonly Depth[] = ["change", "tests", "browser"];

const DEEPER: Partial<Record<CheckId, Depth>> = {
  surface: "tests",
  dependencies: "tests",
  typecheck: "tests",
  tests: "tests",
  browser: "browser",
};

const beyond = (id: CheckId, depth: Depth) =>
  `Not part of depth ${depth}: run smithable verify --depth ${DEEPER[id]}.`;

/** A deeper depth for a result: the checks it adds are not run yet, until they run. */
export function deepen(v: Verification, depth: Depth): Verification {
  if (DEPTHS.indexOf(depth) <= DEPTHS.indexOf(v.depth)) return v;
  for (const c of v.checks)
    if (c.state === "not-run" && c.reason === beyond(c.id, v.depth))
      c.reason = DEPTH_CHECKS[depth].includes(c.id) ? "Not run yet." : beyond(c.id, depth);
  v.depth = depth;
  return v;
}

/** A verification where nothing has run: what every result starts as. */
export function unverified(
  base: string,
  environment: Verification["environment"],
  depth: Depth,
): Verification {
  return {
    revision: "",
    base,
    environment,
    depth,
    changed: { models: [], fields: [], pages: [], actions: [] },
    consequences: [],
    checks: CHECKS.map(({ id, kind }) => ({
      id,
      kind,
      state: "not-run",
      says: "Not run.",
      reason: DEPTH_CHECKS[depth].includes(id)
        ? "The change has not been applied."
        : beyond(id, depth),
    })),
  };
}

/**
 * Sets a check's state. A check that fails makes every later check not run, with it as the
 * reason (§2.2); `at` is the time it ran, and a check that did not run keeps none. The kept rules
 * stand apart: only a change that was not committed blocks them, and they block nothing. Nor does
 * `surface`: code that takes what it may not is still type-checked and tested.
 */
export function setCheck(
  v: Verification,
  id: CheckId,
  state: CheckState,
  says: string,
  more: { reason?: string; evidence?: Check["evidence"]; at?: string } = {},
): Verification {
  const index = v.checks.findIndex((c) => c.id === id);
  const old = v.checks[index] as Check;
  const ran = state === "passed" || state === "failed" || state === "inconclusive";
  v.checks[index] = {
    id,
    kind: old.kind,
    state,
    says,
    ...(more.reason ? { reason: more.reason } : {}),
    ...(ran ? { at: more.at ?? new Date().toISOString() } : {}),
    ...(more.evidence ? { evidence: more.evidence } : {}),
  };
  if (state === "failed" && id !== "kept" && id !== "surface")
    for (let i = index + 1; i < v.checks.length; i++) {
      const later = v.checks[i] as Check;
      if (later.id === "kept" && (AFTER_COMMIT.includes(id) || later.state === "not-configured"))
        continue;
      // What the change touches outside the app is read from the files before Apply: kept.
      if (later.id === "outside" && (later.state !== "not-run" || later.says !== "Not run."))
        continue;
      v.checks[i] = {
        id: later.id,
        kind: later.kind,
        state: "not-run",
        says: "Not run.",
        reason: `blocked by ${id}`,
      };
    }
  return v;
}

/** An app without a kept rule: the check has nothing to do, whatever becomes of the change. */
export const noKeptRule = (v: Verification): Verification =>
  setCheck(v, "kept", "not-configured", "The app has no rule you asked to keep checked.");

/** What runs on the committed change, and so does not keep the kept rules from being tried. */
const AFTER_COMMIT: readonly CheckId[] = ["dependencies", "typecheck", "tests"];

export function checkOf(v: Verification, id: CheckId): Check {
  return v.checks.find((c) => c.id === id) as Check;
}

/**
 * The tests check from a run (§2.2): passed only when some ran and none failed. No tests in the
 * app is not configured; tests, none naming what changed, inconclusive; none that ran, too.
 */
export function testsCheck(run: {
  /** Test files the app has at all. */
  available: number;
  /** Test files that name what changed (all of them when nothing names a change). */
  named: number;
  ran?: number;
  failed?: number;
  /** Test files that could not run at all (an import that fails, a broken setup). */
  broken?: number;
  log?: string;
}): Pick<Check, "state" | "says" | "reason" | "evidence"> {
  if (run.available === 0)
    return { state: "not-configured", says: "The app has no tests.", reason: "no tests" };
  if (run.named === 0)
    return {
      state: "inconclusive",
      says: `None of the app's ${run.available} test files names what changed.`,
      reason: "no test names the change",
    };
  const evidence = {
    ...(run.ran !== undefined ? { ran: run.ran } : {}),
    ...(run.failed !== undefined ? { failed: run.failed } : {}),
    ...(run.log ? { log: run.log } : {}),
  };
  const count = (n: number | undefined) => n !== undefined && Number.isInteger(n) && n >= 0;
  if (!count(run.ran) || !count(run.failed) || (run.broken !== undefined && !count(run.broken)))
    return {
      state: "inconclusive",
      says: "The test run gave no results.",
      reason: "no results",
      evidence,
    };
  if ((run.broken ?? 0) > 0)
    return {
      state: "failed",
      says: `${run.broken} test ${run.broken === 1 ? "file" : "files"} could not run.`,
      reason: "tests failed",
      evidence,
    };
  if ((run.failed ?? 0) > 0)
    return {
      state: "failed",
      says: `${run.failed} of ${run.ran} tests failed.`,
      reason: "tests failed",
      evidence,
    };
  if (run.ran === 0)
    return { state: "inconclusive", says: "No test ran.", reason: "no test ran", evidence };
  return { state: "passed", says: `${run.ran} of ${run.ran} tests passed.`, evidence };
}

/**
 * The result before Apply (§4): what the change touches and its consequences, every check not
 * run. A refused change has the spec check failed, its diagnostics on the result being the
 * authority. `custom` names the custom files that use a concept ("field:Customer.phone"), which
 * the host knows from its index.
 */
export function verificationBefore(
  files: ProjectFiles,
  result: OperationResult,
  context: {
    base: string;
    environment: Verification["environment"];
    depth: Depth;
    custom?: (concept: string) => string[];
  },
): Verification {
  const v = unverified(context.base, context.environment, context.depth);
  if (files.kept === undefined && !(result.ok && result.files.kept !== undefined)) noKeptRule(v);
  if (!result.ok)
    return setCheck(v, "spec", "failed", result.message, {
      reason: result.diagnostics.length
        ? `${result.diagnostics.length} ${result.diagnostics.length === 1 ? "problem" : "problems"} in the diagnostics`
        : "refused",
    });
  const before = specOf(files);
  const after = specOf(result.files);
  if (!before || !after) return v;
  v.changed = changedBy(before.ir, after.ir, result.effects);
  v.consequences = [
    ...newFor(before, after).map((says) => ({
      about: "access" as const,
      says,
      undo: "full" as const,
    })),
    ...recordConsequences(before.ir, after.ir, result.effects),
    ...accessConsequences(before, after),
    ...publicConsequences(before, after, result.effects),
    ...keptConsequences(
      { ...before, text: files.kept },
      { ...after, text: result.files.kept },
      namesAfter(result.effects),
    ),
    ...customConsequences(v.changed, result.effects, context.custom),
    ...outsideConsequences(before.ir, after.ir, result.effects, {
      before: mailTexts(files, before.ir),
      after: mailTexts(result.files, after.ir),
    }),
    // A stored file taken out of a place: shown before a proposal's Apply as the CLI's confirmation
    // names it (media-storage.md §2), since the person's Apply is that confirmation.
    ...(result.lostMedia ?? []).map((slot) => ({
      about: "media" as const,
      says: `${slotName(slot)} loses its stored file; the photo library keeps it.`,
      undo: "full" as const,
    })),
  ];
  const outside = v.consequences.filter((c) => c.about === "outside");
  if (outside.length)
    setCheck(v, "outside", "not-run", outside.map((c) => c.says).join(" "), {
      reason: "Smithable does not send mail or call other services to check them.",
    });
  else setCheck(v, "outside", "not-configured", "Nothing outside the app is touched.");
  return v;
}

/** The outgoing mails' subjects and texts, which pull fields in by their placeholders. */
const mailTexts = (files: ProjectFiles, ir: SpecIR) =>
  files.content === undefined
    ? undefined
    : validateContent({ path: "smithable.content.yml", text: files.content }, ir).content?.outgoing;

/** An app's files as read: its spec, its access and what the validator warns about visitors. */
interface Read {
  ir: SpecIR;
  auth?: AuthIR;
  visitors: string[];
}

function specOf(files: ProjectFiles): Read | undefined {
  const ir = specBefore(files, files.plugins ? { plugins: files.plugins } : {})?.ir;
  if (!ir) return undefined;
  if (files.auth === undefined) return { ir, visitors: [] };
  const { auth, diagnostics } = validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir);
  return auth
    ? { ir, auth, visitors: visitorWarnings(ir, auth, diagnostics).map((w) => w.says) }
    : { ir, visitors: [] };
}

const newFor = (before: Read, after: Read) =>
  after.visitors.filter((says) => !before.visitors.includes(says));

/** What the validator warns about visitors after a change and did not before it (T4654). */
export function newVisitorWarnings(before: ProjectFiles, after: ProjectFiles): string[] {
  const [was, is] = [specOf(before), specOf(after)];
  return was && is ? newFor(was, is) : [];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Names added, removed or different between two lists, renames followed. */
function differing<T>(
  before: T[],
  after: T[],
  name: (item: T) => string,
  renamed: Map<string, string> = new Map(),
): string[] {
  const out = new Set<string>();
  const byName = new Map<string, T>();
  for (const a of after) if (!byName.has(name(a))) byName.set(name(a), a);
  const kept = new Set<string>();
  for (const item of before) {
    const now = renamed.get(name(item)) ?? name(item);
    kept.add(now);
    const match = byName.get(now);
    if (!match) out.add(name(item));
    else if (now !== name(item) || !same({ ...item, name: now }, match)) out.add(now);
  }
  for (const item of after) if (!kept.has(name(item))) out.add(name(item));
  return [...out].sort();
}

/** What a change touches (§3): models, fields ("Model.field"), pages and actions. */
export function changedBy(before: SpecIR, after: SpecIR, effects: Effect[] = []): Changed {
  const models = new Map(
    effects.flatMap((e) => (e.kind === "rename-model" ? [[e.from, e.to] as const] : [])),
  );
  const pages = new Map(
    effects.flatMap((e) => (e.kind === "rename-page" ? [[e.from, e.to] as const] : [])),
  );
  const actions = new Map(
    effects.flatMap((e) => (e.kind === "rename-action" ? [[e.from, e.to] as const] : [])),
  );
  const fieldRenames = new Map(
    effects.flatMap((e) =>
      e.kind === "rename-field" ? [[`${e.model}.${e.from}`, `${e.model}.${e.to}`] as const] : [],
    ),
  );
  const fieldsOf = (ir: SpecIR, renamedModels: boolean) =>
    ir.models.flatMap((m) =>
      m.fields.map((f) => ({
        ...f,
        name: `${renamedModels ? (models.get(m.name) ?? m.name) : m.name}.${f.name}`,
      })),
    );
  return {
    models: differing(before.models, after.models, (m) => m.name, models),
    fields: differing(
      fieldsOf(before, true),
      fieldsOf(after, false),
      (f) => f.name,
      new Map(
        [...fieldRenames].map(([from, to]) => {
          const [model] = from.split(".") as [string];
          const now = models.get(model) ?? model;
          return [`${now}.${from.slice(model.length + 1)}`, `${now}.${to.slice(model.length + 1)}`];
        }),
      ),
    ),
    pages: differing(
      before.pages.map((p) => ({ ...p, name: p.id })),
      after.pages.map((p) => ({ ...p, name: p.id })),
      (p) => p.name,
      pages,
    ),
    actions: differing(before.actions, after.actions, (a) => a.name, actions),
  };
}

/** What happens to existing records, from the effects (§4); the host adds the counts. */
function recordConsequences(before: SpecIR, after: SpecIR, effects: Effect[]): Consequence[] {
  const out: Consequence[] = [];
  for (const e of effects) {
    if (e.kind === "rename-model")
      out.push({
        about: "records",
        says: `${e.from} is renamed ${e.to}; its records are kept.`,
        undo: "full",
        model: e.to,
      });
    else if (e.kind === "rename-field" && e.storage !== "none")
      out.push({
        about: "records",
        says: `${e.model}.${e.from} is renamed ${e.to}; its values are kept.`,
        undo: "full",
        model: e.model,
        field: e.to,
      });
    else if (e.kind === "remove-field" && e.storage !== "none")
      out.push({
        about: "records",
        says: `${e.model}.${e.field} is removed with its values.`,
        undo: "data-snapshot",
        model: e.model,
        field: e.field,
      });
    else if (e.kind === "change-field") {
      const moved = Object.entries(e.renamed ?? {});
      const [was, now] = [before, after].map(
        (ir) =>
          ir.models.find((m) => m.name === e.model)?.fields.find((f) => f.name === e.field)?.type,
      );
      // Its choices in another order, or with one more: every record keeps its value.
      const kept =
        was?.kind === "choice" &&
        now?.kind === "choice" &&
        was.values.every((value) => now.values.includes(value));
      out.push({
        about: "records",
        says: moved.length
          ? `${e.model}.${e.field}: ${moved.map(([from, to]) => (to ? `${from} becomes ${to}` : `${from} is emptied`)).join(", ")}.`
          : kept
            ? `${e.model}.${e.field} changes; every record keeps its value.`
            : `${e.model}.${e.field} changes; values that do not fit are cleared or replaced.`,
        undo: kept ? "full" : "data-snapshot",
        model: e.model,
        field: e.field,
      });
    } else if (e.kind === "import-records")
      out.push({
        about: "records",
        says: `Records are added to ${e.model}.`,
        undo: "data-snapshot",
        model: e.model,
      });
  }
  // A default filled into existing records: a new stored field with a default on a model that was there.
  for (const model of after.models) {
    const old = before.models.find((m) => m.name === model.name);
    if (!old) continue;
    for (const field of model.fields)
      if (
        field.default !== undefined &&
        !field.formula &&
        !old.fields.some((f) => f.name === field.name) &&
        !effects.some(
          (e) => e.kind === "rename-field" && e.model === model.name && e.to === field.name,
        )
      )
        out.push({
          about: "records",
          says: `Existing ${model.name} records get ${field.name} = ${JSON.stringify(field.default)}.`,
          undo: "full",
          model: model.name,
          field: field.name,
          fills: true,
        });
  }
  return out;
}

/** Who gains or loses what (§4), from the access rules before and after. */
function accessConsequences(
  before: { ir: SpecIR; auth?: AuthIR },
  after: { ir: SpecIR; auth?: AuthIR },
): Consequence[] {
  if (!before.auth || !after.auth) return [];
  const out: Consequence[] = [];
  const who = (roles: string[]) => roles.join(", ");
  const compare = (
    what: string,
    was: { public: boolean; roles: string[] } | undefined,
    now: { public: boolean; roles: string[] } | undefined,
    model?: string,
  ) => {
    if (!was || !now) return;
    const gained = now.roles.filter((r) => !was.roles.includes(r));
    const lost = was.roles.filter((r) => !now.roles.includes(r));
    const says = [
      now.public && !was.public ? `Visitors can now ${what}.` : "",
      was.public && !now.public ? `Visitors can no longer ${what}.` : "",
      gained.length ? `${who(gained)} can now ${what}.` : "",
      lost.length ? `${who(lost)} can no longer ${what}.` : "",
    ].filter(Boolean);
    for (const s of says)
      out.push({ about: "access", says: s, undo: "full", ...(model ? { model } : {}) });
  };
  for (const model of after.ir.models) {
    const old = before.ir.models.find((m) => m.name === model.name);
    if (!old) continue;
    const was = modelAccess(old, before.auth);
    const now = modelAccess(model, after.auth);
    for (const op of Object.keys(now) as (keyof typeof now)[])
      compare(`${op} ${model.name} records`, was[op], now[op], model.name);
  }
  for (const page of after.ir.pages) {
    const old = before.ir.pages.find((p) => p.id === page.id);
    if (old)
      compare(
        `open the ${page.id} page`,
        pageAccess(old, before.auth),
        pageAccess(page, after.auth),
      );
  }
  return out;
}

/** A condition in one form, however its values and fields are ordered. */
const conditionKey = (where: Condition) =>
  JSON.stringify(
    Object.entries(where)
      .map(([k, v]) => [k, typeof v === "boolean" ? v : [...wantedValues(v)].sort()] as const)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/**
 * Which records of a kind visitors read, where they read some before and after (§4): the condition
 * changed, or it is the same and records were given a value it fits. What opens records asks.
 */
function publicConsequences(
  before: { ir: SpecIR; auth?: AuthIR },
  after: { ir: SpecIR; auth?: AuthIR },
  effects: Effect[],
): Consequence[] {
  const { auth: old } = before;
  const { auth } = after;
  if (!old || !auth) return [];
  const names = namesAfter(effects);
  return before.ir.models.flatMap((m) => {
    const name = names.model(m.name);
    const model = after.ir.models.find((x) => x.name === name);
    const was = modelAccess(m, old).read;
    const now = model && modelAccess(model, auth).read;
    if (!was.public || !now?.public) return [];
    const line = (
      says: string,
      opens: boolean,
      undo: Consequence["undo"] = "full",
    ): Consequence => ({
      about: "access",
      says,
      undo,
      model: name,
      ...(opens ? { asks: true } : {}),
    });
    if (!was.where)
      return now.where
        ? [
            line(
              `Visitors can now read ${name} records only where ${conditionText(now.where)}, no longer every one.`,
              false,
            ),
          ]
        : [];
    if (!now.where)
      return [
        line(
          `Visitors can now read every ${name} record, not only where ${conditionText(was.where)}.`,
          true,
        ),
      ];
    const { where, given } = followedPublic(m.name, was.where, effects);
    return [
      ...(conditionKey(was.where) === conditionKey(now.where)
        ? []
        : [
            line(
              `Visitors now read ${name} records where ${conditionText(now.where)}, no longer where ${conditionText(was.where)}.`,
              !within(now.where, where),
            ),
          ]),
      // Given another value, the records get their own back from the database's copy.
      ...Object.entries(given).map(([field, values]) =>
        line(
          `Visitors can now read the ${name} records whose ${field} was ${values.join(" or ")}.`,
          true,
          "data-snapshot",
        ),
      ),
    ];
  });
}

/** What a change opens to visitors within a kind of record they already read, in words: it asks. */
export const opensRecords = (
  before: { ir: SpecIR; auth?: AuthIR },
  after: { ir: SpecIR; auth?: AuthIR },
  effects: Effect[],
): string[] => publicConsequences(before, after, effects).flatMap((c) => (c.asks ? [c.says] : []));

/** Whether every record that fits `now` fitted `was` too: it asks as much of each field, or more. */
const within = (now: Condition, was: Condition) =>
  Object.entries(was).every(([field, wanted]) => {
    const asked = now[field];
    if (typeof wanted === "boolean" || typeof asked === "boolean") return asked === wanted;
    const values = wantedValues(asked);
    return values.length > 0 && values.every((v) => wantedValues(wanted).includes(v));
  });

/**
 * The public condition `where` in the names and values the records have after a change, and by
 * field the values whose records the change gives a value it names.
 */
function followedPublic(
  model: string,
  where: Condition,
  effects: Effect[],
): { where: Condition; given: Record<string, string[]> } {
  const followed: Condition = {};
  const out: Record<string, string[]> = {};
  for (const [key, wanted] of Object.entries(where)) {
    let [on, field, values] = [model, key, wantedValues(wanted)];
    const given: string[] = [];
    for (const e of effects) {
      if (e.kind === "rename-model" && e.from === on) on = e.to;
      else if (e.kind === "rename-field" && e.model === on && e.from === field) field = e.to;
      else if (e.kind === "change-field" && e.model === on && e.field === field && e.renamed) {
        const { renamed } = e;
        const next = values.map((v) => renamed[v] || v);
        given.push(
          ...Object.keys(renamed).filter(
            (v) => !values.includes(v) && next.includes(renamed[v] as string),
          ),
        );
        values = next;
      }
    }
    followed[field] = typeof wanted === "boolean" ? wanted : values;
    if (given.length) out[field] = given;
  }
  return { where: followed, given: out };
}

/** The custom files that use what changes (§4), named by the host's index. */
function customConsequences(
  changed: Changed,
  effects: Effect[],
  custom: ((concept: string) => string[]) | undefined,
): Consequence[] {
  if (!custom) return [];
  // Looked up by the names before the change: custom code still uses the old ones.
  const old = (kind: "model" | "page" | "action", name: string) =>
    effects.find((e) => e.kind === `rename-${kind}` && "to" in e && e.to === name) as
      | { from: string }
      | undefined;
  const fieldOld = (name: string) => {
    const [model, field] = name.split(".") as [string, string];
    const e = effects.find(
      (x) => x.kind === "rename-field" && x.model === model && x.to === field,
    ) as { from: string } | undefined;
    return `${old("model", model)?.from ?? model}.${e?.from ?? field}`;
  };
  const concepts = [
    ...changed.models.map((m) => `model:${old("model", m)?.from ?? m}`),
    ...changed.fields.map((f) => `field:${fieldOld(f)}`),
    ...changed.pages.map((p) => `page:${old("page", p)?.from ?? p}`),
    ...changed.actions.map((a) => `action:${old("action", a)?.from ?? a}`),
  ];
  // What goes or moves with its action is not left to update.
  const taken = new Set(effects.flatMap((e) => ("code" in e ? (e.code ?? []) : [])));
  const files = [...new Set(concepts.flatMap(custom))].filter((f) => !taken.has(f)).sort();
  return files.map((file) => ({
    about: "custom-code" as const,
    says: `${file} uses what changes and may need updating.`,
    undo: "full" as const,
  }));
}

/**
 * Mail, calls and timers that change, and what a mail or a call carries when the change is to the
 * record's fields alone (§4): undo cannot take back what already went out.
 */
function outsideConsequences(
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
  texts: Parameters<typeof carriesChanged>[3],
): Consequence[] {
  const lists = [
    ["Outgoing", before.outgoing, after.outgoing],
    ["Incoming", before.incoming, after.incoming],
    ["Timer", before.timers, after.timers],
  ] as const;
  const touched = lists.flatMap(([label, was, now]) =>
    differing<{ name: string }>([...was], [...now], (x) => x.name).map((name) => ({
      about: "outside" as const,
      says: `${label} ${name} changes what the app sends, answers or runs on a clock.`,
      undo: "none" as const,
    })),
  );
  const carried = carriesChanged(before, after, effects, texts).map((c) => ({
    about: "outside" as const,
    undo: "none" as const,
    ...c,
  }));
  return [...touched, ...carried];
}
