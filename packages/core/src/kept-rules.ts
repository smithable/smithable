/**
 * smithable.kept.yml (docs/design/keep-checking.md): the rules the owner asked to keep checked, each
 * with the moments they answered. What the owner expects, kept apart from the rule in smithable.yml
 * so that it does not follow it. One kind of rule now: until when a record's owner may cancel it.
 */
import { isSeq, LineCounter, type ParsedNode, parseDocument } from "yaml";
import { modelAccess } from "./access.js";
import type { AuthIR } from "./auth.js";
import { type At, checkKeys, mapEntries, ParseContext, readString } from "./context.js";
import type { Diagnostic } from "./diagnostics.js";
import type { YamlEditor } from "./edit.js";
import { textHash } from "./hash.js";
import type { SpecIR } from "./ir.js";
import { humanize } from "./naming.js";
import type { Effect } from "./operation.js";
import { FIELD_NAME_PATTERN } from "./sections/names.js";
import { article } from "./sections/timers.js";
import { rejectYamlFeatures } from "./spec.js";
import { rejectUnsafeText } from "./text-safety.js";

/** The file, in the project. */
export const KEPT_PATH = "smithable.kept.yml";
export const KEPT_EMPTY = "smithableKept: 0.1\n";

export const KEPT_ANSWERS = ["allowed", "refused"] as const;
export type KeptAnswer = (typeof KEPT_ANSWERS)[number];

export interface KeptExample {
  /** The moment, from the record's own date: "10 minutes before session.startsAt". */
  at: string;
  answer: KeptAnswer;
}

/** An example as the file and the operation write it: `{ at, then }`. */
export const writtenExample = ({ at, answer }: KeptExample) => ({
  at,
  // biome-ignore lint/suspicious/noThenProperty: the file's own word, a text and never called.
  then: answer as string,
});

export interface KeptRule {
  name: string;
  says: string;
  /** The rule in smithable.yml it is about: "Booking.capacity.cancelUntil". */
  about: string;
  /** The role of the person it is about. */
  as: string;
  examples: KeptExample[];
  /** The owner's yes: the fingerprint of the rule they confirmed, and the day (UTC). */
  confirmed?: { of: string; on: string };
}

/** What `about` may name in this version. */
export const KEPT_ABOUT = /^([A-Z][A-Za-z0-9]*)\.capacity\.cancelUntil$/;
export const keptModel = (about: string) => KEPT_ABOUT.exec(about)?.[1] ?? "";
export const FINGERPRINT = /^[0-9a-f]{16}$/;
export const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** One line, as a person says it. */
export const SAYS_MAX = 300;

/** A moment as numbers: minutes from the date field of the referenced record, before it negative. */
export interface KeptMoment {
  ref: string;
  field: string;
  minutes: number;
}

const MINUTES = { minute: 1, hour: 60, day: 1440 } as const;

/** Reads a moment: the spec's form for a deadline, and the same with "after". */
export function readMoment(text: string): KeptMoment | undefined {
  const m = /^(?:(\d+) (minute|hour|day)s? (before|after) )?([A-Za-z_]\w*)\.([A-Za-z_]\w*)$/.exec(
    text,
  );
  if (!m) return undefined;
  const minutes = m[1] ? Number(m[1]) * MINUTES[m[2] as keyof typeof MINUTES] : 0;
  if ((m[1] && minutes < 1) || !Number.isSafeInteger(minutes)) return undefined;
  return {
    ref: m[4] as string,
    field: m[5] as string,
    minutes: m[3] === "before" ? -minutes : minutes,
  };
}

const sameDate = (a: KeptMoment, b: KeptMoment) => a.ref === b.ref && a.field === b.field;
export const sameMoment = (a: KeptMoment, b: KeptMoment) =>
  sameDate(a, b) && a.minutes === b.minutes;

/** The largest unit that says it in a whole number: 1440 minutes are a day. */
function span(minutes: number): string {
  const [unit, size] = (["day", "hour", "minute"] as const)
    .map((u) => [u, MINUTES[u]] as const)
    .find(([, s]) => minutes % s === 0) as readonly [string, number];
  const n = minutes / size;
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

/** A moment as the file writes it. */
export function momentText({ ref, field, minutes }: KeptMoment): string {
  const date = `${ref}.${field}`;
  if (!minutes) return date;
  return `${span(Math.abs(minutes))} ${minutes < 0 ? "before" : "after"} ${date}`;
}

/** A moment for a person: "10 minutes before the session starts", "as the session starts". */
export function momentPhrase({ ref, field, minutes }: KeptMoment): string {
  const words = humanize(field).toLowerCase();
  const happens = words.replace(/ at$/, "");
  const date = `the ${humanize(ref).toLowerCase()} ${happens}`;
  if (!minutes) return `${happens === words ? "at" : "as"} ${date}`;
  return `${span(Math.abs(minutes))} ${minutes < 0 ? "before" : "after"} ${date}`;
}

/** The fingerprint of everything the owner says yes to: the words, the target, the role and every example in order. */
export const keptFingerprint = (rule: Omit<KeptRule, "name" | "confirmed">): string =>
  textHash(
    JSON.stringify([
      rule.says,
      rule.about,
      rule.as,
      rule.examples.map((example) => [example.at, example.answer]),
    ]),
  );

/** Whether the owner's yes is to the rule as it stands. */
export const isConfirmed = (rule: KeptRule): boolean =>
  rule.confirmed !== undefined && rule.confirmed.of === keptFingerprint(rule);

/** The app a kept rule is looked at in. `roles` or `auth` missing: not known, so nothing is said of roles. */
export interface KeptApp {
  ir: SpecIR;
  auth?: AuthIR | undefined;
  roles?: readonly string[] | undefined;
}

export type KeptNeed = { kind: "model" | "role" | "date"; name: string };

/** What a rule needs to be tried and the app no longer has. The rule itself (`cancelUntil`) is not among it. */
export function keptMissing(rule: KeptRule, app: KeptApp): KeptNeed[] {
  const out: KeptNeed[] = [];
  const roles = app.roles ?? app.auth?.roles.map((r) => r.name);
  if (roles && !roles.includes(rule.as)) out.push({ kind: "role", name: rule.as });
  const model = app.ir.models.find((m) => m.name === keptModel(rule.about));
  if (!model) return [...out, { kind: "model", name: keptModel(rule.about) }];
  const dates = new Set<string>();
  for (const { at } of rule.examples) {
    const moment = readMoment(at);
    if (!moment) continue;
    const type = model.fields.find((f) => f.name === moment.ref)?.type;
    const target =
      type?.kind === "relation" && !type.many
        ? app.ir.models.find((m) => m.name === type.model)
        : undefined;
    const date = target?.fields.find((f) => f.name === moment.field);
    if (date?.type.kind !== "scalar" || date.type.name !== "datetime" || date.formula)
      dates.add(`${moment.ref}.${moment.field}`);
  }
  return [...out, ...[...dates].map((name) => ({ kind: "date" as const, name }))];
}

const NEED_WORDS = { model: "kind of record", role: "role", date: "date" };
/** "The role member is gone." */
export const missingWords = (missing: KeptNeed[]): string =>
  missing.map(({ kind, name }) => `The ${NEED_WORDS[kind]} ${name} is gone.`).join(" ");

/**
 * The instant from which the spec refuses this person's cancel. None when the spec has no deadline,
 * and none for a role that deletes everyone's records, which the deadline does not hold.
 */
export function keptDeadline(rule: KeptRule, { ir, auth }: KeptApp): KeptMoment | undefined {
  const model = ir.models.find((m) => m.name === keptModel(rule.about));
  const until = model?.capacity?.cancelUntil;
  if (!model || !until) return undefined;
  if (auth && modelAccess(model, auth).delete.roles.includes(rule.as)) return undefined;
  const [ref = "", field = ""] = until.field.split(".");
  const { amount, unit } = until.before ?? { amount: 0, unit: "minutes" };
  // 0 - 0, never -0: a moment is compared and shown.
  return { ref, field, minutes: 0 - amount * MINUTES[unit.slice(0, -1) as keyof typeof MINUTES] };
}

export interface KeptForecast {
  missing: KeptNeed[];
  /** The examples the spec answers the other way, by their place in the rule. */
  conflicts: { index: number; example: KeptExample }[];
  /** The spec's deadline, when no example is at its own instant: what to ask the owner. */
  asks?: KeptMoment;
}

/**
 * What the spec alone says of a rule's examples (§6): made again from the files each time, never
 * stored. It can take a pass away and never gives one: that takes the run. An example counted from
 * another date than the deadline's cannot be told from the spec, so it is no conflict; the
 * deadline's own instant is then without an answer, and is asked for.
 */
export function forecastKept(rule: KeptRule, app: KeptApp): KeptForecast {
  const missing = keptMissing(rule, app);
  if (missing.length) return { missing, conflicts: [] };
  const deadline = keptDeadline(rule, app);
  const moments = rule.examples.map((example) => readMoment(example.at));
  const conflicts = rule.examples.flatMap((example, index) => {
    const moment = moments[index];
    if (!moment || (deadline && !sameDate(moment, deadline))) return [];
    // The deadline's own instant is closed (docs/design/booking.md §6).
    const now: KeptAnswer = !deadline || moment.minutes < deadline.minutes ? "allowed" : "refused";
    return now === example.answer ? [] : [{ index, example }];
  });
  const asked = deadline && moments.some((moment) => moment && sameMoment(moment, deadline));
  return { missing, conflicts, ...(deadline && !asked ? { asks: deadline } : {}) };
}

/** Why the owner cannot confirm the rule as it stands, or undefined when they can (§6). */
export function notConfirmable(rule: KeptRule, app: KeptApp): string | undefined {
  const missing = keptMissing(rule, app);
  if (missing.length) return missingWords(missing);
  const deadline = keptDeadline(rule, app);
  if (!deadline) return noDeadline(rule, app);
  const moments = rule.examples.map((e) => ({ moment: readMoment(e.at), answer: e.answer }));
  if (!moments.some(({ moment }) => moment && sameMoment(moment, deadline)))
    return `It has no answer for the deadline's own moment (${momentText(deadline)}).`;
  const before = moments.some(
    ({ moment, answer }) =>
      answer === "allowed" &&
      moment &&
      sameDate(moment, deadline) &&
      moment.minutes < deadline.minutes,
  );
  return before
    ? undefined
    : `It has no moment before the deadline (${momentText(deadline)}) at which cancelling is allowed.`;
}

/** Why there is no deadline to keep a rule about. */
export function noDeadline(rule: KeptRule, { ir }: KeptApp): string {
  const model = keptModel(rule.about);
  return ir.models.find((m) => m.name === model)?.capacity?.cancelUntil
    ? `The role ${rule.as} may delete every ${model} record at any time, so its deadline does not hold them.`
    : `${model} has no deadline for cancelling (cancelUntil under its capacity).`;
}

const RULE_KEYS = { allowed: ["says", "about", "as", "examples", "confirmed"] } as const;

/**
 * Reads smithable.kept.yml. What is written wrong is an error. What the app no longer has is a
 * warning, since a kept rule never stops a change: with the app given, each rule that cannot be
 * tried or is not confirmed as it stands says so.
 */
export function validateKept(
  file: { path: string; text: string },
  app?: KeptApp,
): { rules: KeptRule[]; diagnostics: Diagnostic[] } {
  const counter = new LineCounter();
  const doc = parseDocument(file.text, { lineCounter: counter, prettyErrors: false });
  const ctx = new ParseContext(file.path, counter);
  const rules: KeptRule[] = [];
  const done = () => ({ rules, diagnostics: ctx.diagnostics });
  for (const error of doc.errors)
    ctx.errorAtOffset(error.pos[0], "yaml-syntax", error.message.split("\n")[0] ?? "");
  if (doc.errors.length) return done();
  rejectYamlFeatures(ctx, doc);
  rejectUnsafeText(ctx, doc);
  if (ctx.diagnostics.length) return done();
  const root = mapEntries(ctx, doc.contents, KEPT_PATH);
  if (!root) return done();
  const top = checkKeys(ctx, root, KEPT_PATH, { allowed: ["smithableKept", "rules"] });
  const version = top.find((e) => e.key === "smithableKept");
  if (doc.get("smithableKept") !== 0.1)
    ctx.error(
      version?.value ?? doc.contents,
      "unsupported-version",
      `${KEPT_PATH} starts with "smithableKept: 0.1".`,
    );
  const listed = top.find((e) => e.key === "rules");
  for (const entry of listed ? (mapEntries(ctx, listed.value, '"rules"') ?? []) : []) {
    const rule = readRule(ctx, entry.key, entry.keyNode, entry.value);
    if (!rule) continue;
    rules.push(rule);
    if (app) review(ctx, rule, app, entry.keyNode);
  }
  return done();
}

function readRule(ctx: ParseContext, name: string, at: At, node: At): KeptRule | undefined {
  const where = `the kept rule "${name}"`;
  if (!FIELD_NAME_PATTERN.test(name)) {
    ctx.error(at, "invalid-name", `${where} needs a name like lateCancel: letters and digits.`);
    return undefined;
  }
  const entries = mapEntries(ctx, node, where);
  if (!entries) return undefined;
  const known = checkKeys(ctx, entries, where, RULE_KEYS);
  const find = (key: string) => known.find((e) => e.key === key);
  const text = (key: string) => {
    const entry = find(key);
    if (entry) return readString(ctx, entry.value, `"${key}" in ${where}`);
    ctx.error(at, "missing-key", `${where} needs "${key}".`);
    return undefined;
  };
  const says = text("says");
  if (says && says.length > SAYS_MAX)
    ctx.error(
      find("says")?.value,
      "invalid-value",
      `"says" in ${where} is one sentence, at most ${SAYS_MAX} characters.`,
    );
  const about = text("about");
  if (about && !KEPT_ABOUT.test(about))
    ctx.error(
      find("about")?.value,
      "invalid-value",
      `"about" in ${where} names a deadline for cancelling, like Booking.capacity.cancelUntil: no other rule can be kept yet.`,
    );
  const as = text("as");
  const examples = readExamples(ctx, find("examples")?.value, at, where);
  const given = find("confirmed");
  const confirmed = given ? readConfirmed(ctx, given.value, where) : undefined;
  if (!says || !about || !KEPT_ABOUT.test(about) || !as || !examples) return undefined;
  return { name, says, about, as, examples, ...(confirmed ? { confirmed } : {}) };
}

function readExamples(
  ctx: ParseContext,
  node: At,
  at: At,
  where: string,
): KeptExample[] | undefined {
  const list = isSeq(node) ? (node.items as ParsedNode[]) : [];
  if (!list.length) {
    ctx.error(
      node ?? at,
      "missing-key",
      `${where} needs "examples": a list of moments, each with its answer.`,
    );
    return undefined;
  }
  const examples: KeptExample[] = [];
  const seen: KeptMoment[] = [];
  let wrong = false;
  list.forEach((item, i) => {
    const what = `example ${i + 1} of ${where}`;
    const entries = mapEntries(ctx, item, what);
    const known = entries && checkKeys(ctx, entries, what, { allowed: ["at", "then"] });
    const value = (key: string) => {
      const entry = known?.find((e) => e.key === key);
      if (entry) return { text: readString(ctx, entry.value, `"${key}" in ${what}`), node: entry };
      if (known) ctx.error(item, "missing-key", `${what} needs "${key}".`);
      return undefined;
    };
    const when = value("at");
    const then = value("then");
    const moment = when?.text === undefined ? undefined : readMoment(when.text);
    if (when?.text !== undefined && !moment)
      ctx.error(
        when.node.value,
        "invalid-value",
        `"at" in ${what} is a date-time of the referenced record ("session.startsAt"), or minutes, hours or days before or after it ("10 minutes before session.startsAt").`,
      );
    const answer = KEPT_ANSWERS.find((a) => a === then?.text);
    if (then?.text !== undefined && !answer)
      ctx.error(then.node.value, "invalid-value", `"then" in ${what} is allowed or refused.`);
    if (moment && seen.some((other) => sameMoment(other, moment))) {
      ctx.error(when?.node.value, "duplicate-example", `${what} is at the same moment as another.`);
      wrong = true;
    }
    if (!when?.text || !moment || !answer) wrong = true;
    else {
      seen.push(moment);
      examples.push({ at: when.text, answer });
    }
  });
  return wrong ? undefined : examples;
}

function readConfirmed(ctx: ParseContext, node: At, where: string): KeptRule["confirmed"] {
  const what = `"confirmed" in ${where}`;
  const entries = mapEntries(ctx, node, what);
  if (!entries) return undefined;
  const known = checkKeys(ctx, entries, what, { allowed: ["of", "on"] });
  const value = (key: "of" | "on", pattern: RegExp) => {
    const entry = known.find((e) => e.key === key);
    const text = entry && readString(ctx, entry.value, `"${key}" of ${what}`);
    if (text !== undefined && pattern.test(text)) return text;
    if (!entry || text !== undefined)
      ctx.error(
        entry?.value ?? node,
        "invalid-value",
        `${what} is written by confirmRule: "of", the rule's fingerprint, and "on", the day.`,
      );
    return undefined;
  };
  const of = value("of", FINGERPRINT);
  const on = value("on", DAY);
  return of && on ? { of, on } : undefined;
}

/** What there is to say of a rule that is written right: it cannot be tried, or it waits for a yes. */
function review(ctx: ParseContext, rule: KeptRule, app: KeptApp, at: At): void {
  const missing = keptMissing(rule, app);
  if (missing.length) {
    ctx.warning(
      at,
      "kept-rule-stuck",
      `The kept rule "${rule.name}" can no longer be checked. ${missingWords(missing)}`,
      `Say what it is about now (smithable op keepRule), or stop keeping it: smithable op dropRule ${rule.name}.`,
    );
    return;
  }
  if (isConfirmed(rule)) return;
  ctx.warning(
    at,
    "kept-rule-unconfirmed",
    rule.confirmed
      ? `The kept rule "${rule.name}" was changed after it was confirmed on ${rule.confirmed.on}.`
      : `The kept rule "${rule.name}" is not confirmed.`,
    `Read it, then smithable op confirmRule ${rule.name} ${keptFingerprint(rule)} <today>.`,
  );
}

/** The rules a file holds; none when it is written wrong, which its own check says. */
const rulesOf = (text: string | undefined): KeptRule[] => {
  if (text === undefined) return [];
  const { rules, diagnostics } = validateKept({ path: KEPT_PATH, text });
  return diagnostics.some((d) => d.severity === "error") ? [] : rules;
};

/** Names as they are and as they become; undefined for one that goes, though another may take its name. */
export interface KeptNames {
  model(name: string): string | undefined;
  field(model: string, name: string): string | undefined;
}

/**
 * The rules with their models and fields under new names (§6), `ir` being the app under the old
 * ones. A confirmed rule stays confirmed: its fingerprint is made again, and only when it was right
 * before. One whose name goes to something else loses its yes.
 */
export function renameKept(editor: YamlEditor, names: KeptNames, ir: SpecIR): void {
  for (const rule of rulesOf(editor.text)) {
    const path = ["rules", rule.name];
    const from = keptModel(rule.about);
    const fields = ir.models.find((m) => m.name === from)?.fields ?? [];
    const model = names.model(from);
    const examples = rule.examples.map((example) => {
      const moment = readMoment(example.at) as KeptMoment;
      const type = fields.find((f) => f.name === moment.ref)?.type;
      const ref = names.field(from, moment.ref);
      const field =
        type?.kind === "relation" ? names.field(type.model, moment.field) : moment.field;
      if (ref === undefined || field === undefined) return undefined;
      // Only the date is written again: the span stays as the person wrote it.
      const span = example.at.slice(0, example.at.lastIndexOf(" ") + 1);
      return { ...example, at: `${span}${ref}.${field}` };
    });
    if (model === undefined || !examples.every((example) => example !== undefined)) {
      if (rule.confirmed) editor.remove([...path, "confirmed"]);
      continue;
    }
    const next = { ...rule, about: `${model}.capacity.cancelUntil`, examples };
    if (keptFingerprint(next) === keptFingerprint(rule)) continue;
    if (next.about !== rule.about) editor.set([...path, "about"], next.about);
    examples.forEach((example, i) => {
      if (example.at !== rule.examples[i]?.at)
        editor.setItem([...path, "examples"], i, writtenExample(example));
    });
    if (isConfirmed(rule)) editor.set([...path, "confirmed", "of"], keptFingerprint(next));
  }
}

/** A renamed model or field is followed. */
export function followKept(editor: YamlEditor, effect: Effect, ir: SpecIR): void {
  if (effect.kind === "rename-model")
    renameKept(
      editor,
      { model: (name) => (name === effect.from ? effect.to : name), field: (_, name) => name },
      ir,
    );
  else if (effect.kind === "rename-field")
    renameKept(
      editor,
      {
        model: (name) => name,
        field: (model, name) => (model === effect.model && name === effect.from ? effect.to : name),
      },
      ir,
    );
}

/**
 * A rule that lost something it needs loses its yes with it (§6), so a new role or field under the
 * old name does not bring the old answer back. Called after every operation; the notes say it.
 */
export function unconfirmStuck(editor: YamlEditor, app: KeptApp): string[] {
  return rulesOf(editor.text).flatMap((rule) => {
    const missing = rule.confirmed ? keptMissing(rule, app) : [];
    if (!missing.length) return [];
    editor.remove(["rules", rule.name, "confirmed"]);
    return [
      `the kept rule ${rule.name} can no longer be checked and must be confirmed again (${missing.map((m) => `${NEED_WORDS[m.kind]} ${m.name}`).join(", ")})`,
    ];
  });
}

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * What a change does to the rules the owner confirmed, said before Apply (§6): one that can no
 * longer be checked, an answer the spec would now give the other way, or a deadline moved to a
 * moment nobody was asked about. Only what the change brings, never what was so before it.
 */
export function keptConsequences(
  before: KeptApp & { text?: string | undefined },
  after: KeptApp & { text?: string | undefined },
  effects: readonly Effect[],
): { about: "kept"; says: string; undo: "full"; rule: string }[] {
  const now = new Map(rulesOf(after.text).map((rule) => [rule.name, rule]));
  return rulesOf(before.text).flatMap((was) => {
    const rule = now.get(was.name);
    if (!rule || !isConfirmed(was)) return [];
    const [old, next] = [forecastKept(was, before), forecastKept(rule, after)];
    const say = (says: string) => [
      { about: "kept" as const, says, undo: "full" as const, rule: rule.name },
    ];
    const asked = `You asked to keep: “${rule.says}”`;
    if (next.missing.length)
      return old.missing.length
        ? []
        : say(`${asked} This rule can no longer be checked. ${missingWords(next.missing)}`);
    // Taken away and made again within the change: nothing is missing, but the yes is gone.
    if (!rule.confirmed && keptFingerprint(rule) === keptFingerprint(was))
      return say(
        `${asked} Something this rule needs is taken away and made again, so it must be confirmed again.`,
      );
    const who = article(humanize(rule.as).toLowerCase());
    const fresh = next.conflicts.filter((c) => !old.conflicts.some((o) => o.index === c.index));
    if (fresh.length)
      return say(
        [
          asked,
          ...fresh.map(({ example }) => {
            const when = sentence(momentPhrase(readMoment(example.at) as KeptMoment));
            const [said, will] =
              example.answer === "allowed" ? ["may", "may not"] : ["may not", "may"];
            return `${when}: you said ${who} ${said} cancel. After this change they ${will}.`;
          }),
        ].join(" "),
      );
    if (!next.asks || next.conflicts.length) return [];
    // The same question as before the change, its date perhaps renamed, is not asked again.
    const renamed = effects.some((e) => e.kind === "rename-field");
    if (
      old.asks &&
      old.asks.minutes === next.asks.minutes &&
      (renamed || sameMoment(old.asks, next.asks))
    )
      return [];
    return say(
      `${asked} The deadline is now ${momentPhrase(next.asks)}. At that moment, may ${who} cancel?`,
    );
  });
}
