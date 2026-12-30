// The list mail (../outgoing.ts, reports.md §2.2): an entry on a clock timer that mails a role a
// table of records. Its list as the spec or an operation gives it, and how it follows a change.

import { isSeq, type ParsedNode } from "yaml";
import { followRenamed, lostValues, readCondition } from "../../condition.js";
import {
  checkKeys,
  type Entry,
  mapEntries,
  type ParseContext,
  readNameList,
  readNumber,
  readString,
} from "../../context.js";
import type { YamlEditor, YamlValue } from "../../edit.js";
import type { Condition, ModelIR, OutgoingIR, OutgoingListIR, QueryIR, SpecIR } from "../../ir.js";
import type { Effect, Refusal } from "../../operation.js";
import { plainMissing } from "../../plain.js";
import { didYouMean } from "../../suggest.js";
import { resolveDatePath } from "../timers.js";
import { readShow } from "./body.js";
import { listMailOnly, readToNode } from "./recipients.js";
import { capital } from "./shared.js";

/** A list mail's `list` as the spec or an operation gives it, before it is checked. */
export interface ListInput {
  model?: string;
  query?: string;
  where?: Condition;
  when?: string;
  within?: string;
  limit?: number;
  columns?: string[];
}

const WITHIN = /^(\d+) (day|days|week|weeks)$/;
export const DATE_PATH = /^[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)?$/;

/**
 * `list` of a list mail (reports.md §2.2): the dashboard list tile's keys (`model` or `query`,
 * `where`, `when` with `within`, `limit`) and `columns`; or what is wrong, and under which key.
 */
export function readList(
  input: ListInput,
  models: ModelIR[],
  queries: QueryIR[],
): { list: OutgoingListIR } | { problem: string; key: string; hint?: string; plain?: string } {
  const { model: modelName, query: queryName } = input;
  if (modelName !== undefined && queryName !== undefined)
    return { key: "query", problem: `"list" takes "model" or "query", not both.` };
  if (modelName === undefined && queryName === undefined)
    return {
      key: "list",
      problem: `"list" needs "model" (the records the mail shows) or "query" (a query's records).`,
    };
  if (queryName !== undefined && input.when !== undefined)
    return {
      key: "when",
      problem: `"when" goes with "model": a query chooses its own records, its days too.`,
    };
  const query = queryName === undefined ? undefined : queries.find((q) => q.name === queryName);
  if (queryName !== undefined && !query)
    return {
      key: "query",
      problem: `There is no query named "${queryName}".`,
      hint: didYouMean(
        queryName,
        queries.map((q) => q.name),
      ),
      plain: plainMissing(
        "query",
        queryName,
        queries.map((q) => q.name),
      ),
    };
  const wanted = query ? query.returns : (modelName as string);
  const model = models.find((m) => m.name === wanted);
  if (!model)
    return {
      key: query ? "query" : "model",
      problem: `There is no model named "${wanted}".`,
      hint: didYouMean(
        wanted,
        models.map((m) => m.name),
      ),
      plain: plainMissing(
        "model",
        wanted,
        models.map((m) => m.name),
      ),
    };
  const list: OutgoingListIR = { model: model.name, columns: [] };
  if (query) {
    list.query = query.name;
    for (const key of ["where", "when", "within"] as const)
      if (input[key] !== undefined)
        return {
          key,
          problem: `"${key}" does not apply to a query: its code chooses the records.`,
        };
  }
  if (input.where && Object.keys(input.where).length) list.where = input.where;
  if (input.when !== undefined) {
    if (!DATE_PATH.test(input.when))
      return {
        key: "when",
        problem: `"when" is a date field of ${model.name}, or one reference away like session.startsAt; "${input.when}" is neither.`,
      };
    const path = input.when.split(".");
    const resolved = resolveDatePath(path, model, models, "a list mail");
    if (!resolved.ok) return { key: "when", problem: resolved.problem, hint: resolved.hint };
    list.when = { path };
  }
  if (input.within !== undefined) {
    if (list.when === undefined)
      return {
        key: "within",
        problem: `"within" goes with "when": how far the list reaches from the timer's time.`,
      };
    const said = WITHIN.exec(input.within);
    if (input.within === "today" || input.within === "tomorrow") list.within = input.within;
    else if (!said || Number(said[1]) < 1)
      return {
        key: "within",
        problem: `"within" is today, tomorrow, or a number of days or weeks, as in 7 days or 2 weeks.`,
      };
    else
      list.within = {
        amount: Number(said[1]),
        unit: said[2]?.startsWith("week") ? "week" : "day",
      };
  }
  if (input.limit !== undefined) {
    if (!Number.isInteger(input.limit) || input.limit < 1)
      return { key: "limit", problem: `"limit" must be a whole number above 0.` };
    list.limit = input.limit;
  }
  if (!input.columns)
    return {
      key: "list",
      problem: `"list" needs "columns": the fields the mail's table shows, in order, like [session, attendee].`,
    };
  const columns = readShow(
    input.columns,
    model,
    "columns",
    "is worked out when the record is read, which a list mail does not do",
    [model],
  );
  if ("problem" in columns) return { key: "columns", ...columns };
  list.columns = columns.show;
  return { list };
}

/** A list mail's `list`, as the spec writes it. */
export function listValue(list: OutgoingListIR): Record<string, YamlValue> {
  return {
    ...(list.query ? { query: list.query } : { model: list.model }),
    ...(list.where ? { where: list.where } : {}),
    ...(list.when ? { when: list.when.path.join(".") } : {}),
    ...(list.within ? { within: withinText(list.within) } : {}),
    ...(list.limit ? { limit: list.limit } : {}),
    columns: list.columns,
  };
}

export const withinText = (w: NonNullable<OutgoingListIR["within"]>) =>
  typeof w === "string" ? w : `${w.amount} ${w.unit}${w.amount === 1 ? "" : "s"}`;

/**
 * A list mail's recipient: a role (admin), since there is no record whose owner or address could
 * be meant. `roles` are the auth file's when known: a role named like a field is still a role.
 * Whether the role reads every record is the auth file's check (listReaderProblem).
 */
export function readListRecipient(
  text: string,
  model: ModelIR,
  roles?: ReadonlySet<string> | string[],
): { role: string } | { problem: string } {
  const known = roles ? [...roles].includes(text) : undefined;
  const shaped = /^[a-z][A-Za-z0-9]*$/.test(text) && text !== "owner";
  if (known || (known === undefined && shaped && !model.fields.some((f) => f.name === text)))
    return { role: text };
  const what =
    text === "owner"
      ? "owner"
      : shaped && model.fields.some((f) => f.name === text)
        ? `"${text}", a field of ${model.name}`
        : `"${text}"`;
  return {
    problem: `a list mail has no record: name a role that reads every ${model.name}; ${what} is not a role.`,
  };
}

export const EMPTY = ["skip", "send"] as const;
export const emptyProblem = (text: string) =>
  `"empty" is skip (nothing to show, no mail) or send (a mail that says so); "${text}" is neither.`;

/** Why `list` and `empty` are refused on an entry whose when is not a clock timer. */
export const notAListMail = (when: string) =>
  `"list" and "empty" are for a mail on a clock timer (one with "every" or "cron" and no "on"); "${when}" tells about one record at a time.`;

/**
 * An entry on a clock timer: a list mail (reports.md §2.2). It carries `list` and may carry
 * `empty`; the record's keys say nothing; it goes by mail to a role.
 */
export function readListMail(
  ctx: ParseContext,
  name: string,
  keyNode: ParsedNode,
  timer: string,
  byKey: Map<string, Entry>,
  models: ModelIR[],
  queries: QueryIR[],
): OutgoingIR | undefined {
  const where = `outgoing "${name}"`;
  const listEntry = byKey.get("list");
  if (!listEntry) {
    ctx.error(
      keyNode,
      "missing-key",
      `${capital(where)} listens to the timer "${timer}", which is on a clock with no records, so it needs "list": the records the mail shows, as { model: Booking, columns: [session, attendee] }.`,
    );
    return undefined;
  }
  const recordKeys = ["where", "fields", "show", "previous", "replyTo"].filter((k) => byKey.has(k));
  if (recordKeys.length) {
    ctx.error(
      byKey.get(recordKeys[0] ?? "")?.keyNode ?? keyNode,
      "invalid-key",
      `${capital(where)} is a list mail (its timer "${timer}" is on a clock with no records), so ${recordKeys.map((k) => `"${k}"`).join(" and ")} ${recordKeys.length > 1 ? "say" : "says"} nothing; the list's own "where" goes under "list".`,
    );
    return undefined;
  }
  const listWhere = `"list" of ${where}`;
  const known = checkKeys(ctx, mapEntries(ctx, listEntry.value, listWhere) ?? [], listWhere, {
    allowed: ["model", "query", "where", "when", "within", "limit", "columns"],
  });
  const listKeys = new Map(known.map((e) => [e.key, e]));
  const text = (key: string) => {
    const e = listKeys.get(key);
    return e ? readString(ctx, e.value, `"${key}" of ${listWhere}`) : undefined;
  };
  const input: ListInput = { model: text("model"), query: text("query") };
  const modelName =
    input.query !== undefined ? queries.find((q) => q.name === input.query)?.returns : input.model;
  const model = models.find((m) => m.name === modelName);
  const whereEntry = listKeys.get("where");
  if (whereEntry && model)
    input.where = readCondition(ctx, whereEntry.value, `"where" of ${listWhere}`, model);
  input.when = text("when");
  input.within = text("within");
  const limitEntry = listKeys.get("limit");
  if (limitEntry) input.limit = readNumber(ctx, limitEntry.value, `"limit" of ${listWhere}`);
  const columnsEntry = listKeys.get("columns");
  if (columnsEntry) {
    const names = readNameList(ctx, columnsEntry.value, `"columns" of ${listWhere}`);
    if (!isSeq(columnsEntry.value)) return undefined;
    input.columns = names.map((n) => n.name);
  }
  const read = readList(input, models, queries);
  if ("problem" in read) {
    const at = listKeys.get(read.key)?.value ?? listEntry.value;
    ctx.error(at, "invalid-outgoing", `${capital(where)}: ${read.problem}`, read.hint);
    return undefined;
  }
  const list = read.list;
  const modelEntry = listKeys.get("model");
  if (modelEntry) ctx.reference("model", list.model, modelEntry.value);
  const queryEntry = listKeys.get("query");
  if (queryEntry && list.query) ctx.reference("query", list.query, queryEntry.value);
  const toEntry = byKey.get("to");
  if (!toEntry) {
    ctx.error(keyNode, "missing-key", `${capital(where)} needs "to": mail.`);
    return undefined;
  }
  const t = readToNode(ctx, toEntry.value, where);
  if (!t) return undefined;
  if (!("channels" in t) || t.channels.join() !== "mail") {
    ctx.error(
      toEntry.value,
      "invalid-outgoing",
      `${capital(where)} is a list mail, which ${listMailOnly(t)}`,
    );
    return undefined;
  }
  const recipientEntry = byKey.get("recipient");
  if (!recipientEntry) {
    ctx.error(
      keyNode,
      "missing-key",
      `${capital(where)} mails a list, so it needs "recipient": a role that reads every ${list.model}.`,
    );
    return undefined;
  }
  const recipientText = readString(ctx, recipientEntry.value, `"recipient" of ${where}`);
  if (recipientText === undefined) return undefined;
  const r = readListRecipient(recipientText, model as ModelIR, ctx.defined("role"));
  if ("problem" in r) {
    ctx.error(recipientEntry.value, "invalid-outgoing", `${capital(where)}: ${r.problem}`);
    return undefined;
  }
  ctx.reference("role", r.role, recipientEntry.value);
  const entry: OutgoingIR = {
    name,
    when: { model: list.model, timer, clock: true },
    to: "mail",
    channels: ["mail"],
    recipient: { kind: "role", role: r.role },
    list,
    empty: "skip",
  };
  const emptyEntry = byKey.get("empty");
  if (emptyEntry) {
    const empty = readString(ctx, emptyEntry.value, `"empty" of ${where}`);
    if (empty === undefined) return undefined;
    if (!(EMPTY as readonly string[]).includes(empty)) {
      ctx.error(emptyEntry.value, "invalid-outgoing", `${capital(where)}: ${emptyProblem(empty)}`);
      return undefined;
    }
    entry.empty = empty as "skip" | "send";
  }
  return entry;
}

/**
 * A list mail follows a renamed field in its columns, condition and date, and refuses the
 * removal of one it uses (or of a choice value its condition wants).
 */
export function followList(
  spec: YamlEditor,
  effect: Effect,
  o: OutgoingIR,
  list: OutgoingListIR,
  ir: SpecIR,
): Refusal | undefined {
  const at = ["outgoing", o.name, "list"];
  const uses = (field: string) =>
    `"${o.name}" under outgoing shows ${list.model}.${field} in its list; change or remove it first.`;
  // The date may be one reference away: the first name is this model's field, the second the
  // referenced model's.
  const [first, second] = list.when?.path ?? [];
  const ref = ir.models.find((m) => m.name === list.model)?.fields.find((f) => f.name === first);
  const refModel = ref?.type.kind === "relation" ? ref.type.model : undefined;
  if (effect.kind === "rename-field") {
    const own = list.model === effect.model;
    if (own && list.columns.includes(effect.from))
      spec.set(
        [...at, "columns"],
        list.columns.map((c) => (c === effect.from ? effect.to : c)),
      );
    if (own && list.where?.[effect.from] !== undefined)
      spec.renameKey([...at, "where", effect.from], effect.to);
    // Both names may be the renamed field (a reference to the model itself, parent.parent).
    const newFirst = own && first === effect.from ? effect.to : first;
    const newSecond =
      second !== undefined && refModel === effect.model && second === effect.from
        ? effect.to
        : second;
    if (first !== undefined && (newFirst !== first || newSecond !== second))
      spec.set([...at, "when"], [newFirst, ...(newSecond ? [newSecond] : [])].join("."));
  }
  // The date's type changed, or the reference it goes through: the list's "when" may no longer
  // hold, so it is changed first.
  if (
    effect.kind === "change-field" &&
    first !== undefined &&
    ((list.model === effect.model && first === effect.field) ||
      (second !== undefined && refModel === effect.model && second === effect.field))
  )
    return {
      refusal: `"${o.name}" under outgoing lists ${list.model} records by ${list.when?.path.join(".")}, whose type is changing; change or remove it first.`,
    };
  if (effect.kind === "remove-field") {
    if (list.model === effect.model) {
      if (list.columns.includes(effect.field) || list.where?.[effect.field] !== undefined)
        return { refusal: uses(effect.field) };
      if (first === effect.field)
        return {
          refusal: `"${o.name}" under outgoing lists ${list.model} records by ${list.model}.${effect.field}; change or remove it first.`,
        };
    }
    if (second !== undefined && refModel === effect.model && second === effect.field)
      return {
        refusal: `"${o.name}" under outgoing lists ${list.model} records by ${effect.model}.${effect.field}; change or remove it first.`,
      };
  }
  if (effect.kind === "change-field" && list.model === effect.model) {
    const wanted = list.where?.[effect.field];
    if (wanted !== undefined) {
      const now = followRenamed(spec, [...at, "where", effect.field], wanted, effect.renamed ?? {});
      if (lostValues(now, effect.choices).length)
        return {
          refusal: `"${o.name}" under outgoing wants a value ${effect.model}.${effect.field} no longer has in its list; change or remove it first.`,
        };
    }
  }
  return undefined;
}
