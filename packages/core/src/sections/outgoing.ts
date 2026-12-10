import { isScalar, isSeq } from "yaml";
import { listReaderProblem } from "../access.js";
import { type AuthIR, validateAuth } from "../auth.js";
import {
  conditionArgs,
  conditionText,
  followRenamed,
  lostValues,
  readCondition,
} from "../condition.js";
import {
  checkKeys,
  mapEntries,
  type ParseContext,
  readBoolean,
  readNameList,
  readNumber,
  readString,
} from "../context.js";
import type { YamlEditor, YamlValue } from "../edit.js";
import type {
  Channel,
  Condition,
  ModelIR,
  OutgoingIR,
  OutgoingListIR,
  SpecIR,
  StandardActionIR,
  TimerIR,
} from "../ir.js";
import { channelsOf, DUE_WITHIN } from "../ir.js";
import { capitalize, humanize, plural } from "../naming.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../operation.js";
import type { SpecSection } from "../section.js";
import "../sensitive.js";
import "../suggest.js";
import { FIELD_NAME_PATTERN, nameRule } from "./names.js";
import { clockText } from "./timers.js";

export { notSendable, workedOutFrom, workedOutRefused } from "./outgoing/body.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import { readBody, readFields } from "./outgoing/body.js";
import {
  DATE_PATH,
  EMPTY,
  emptyProblem,
  followList,
  type ListInput,
  listValue,
  notAListMail,
  readList,
  readListMail,
  readListRecipient,
  withinText,
} from "./outgoing/list.js";
import {
  CHANNELS,
  listMailOnly,
  missingRecipient,
  reachProblem,
  readRecipient,
  readTo,
  readToNode,
  recipientText,
  renameHint,
  toArg,
  toValue,
} from "./outgoing/recipients.js";
import { andList, capital } from "./outgoing/shared.js";
import { readCustom, readWhen } from "./outgoing/when.js";

/**
 * Outgoing: something happens to a record and the app tells someone (docs/design/integrations.md
 * §4). A mail, a browser push or a text to the record's owner, a role or an address on the record
 * (docs/design/notifications.md), or a signed call to a named target. The spec says when and
 * whom; the adapter writes the call in the change's transaction and sends it afterwards.
 */

const EVENT_WORDS = { created: "added", changed: "changed", deleted: "deleted" } as const;

/**
 * "When a booking is added and status is confirmed: mails its owner." The model's word comes from
 * `label` when the summary has the content file's labels.
 */
export function outgoingText(
  o: OutgoingIR,
  label?: (model: string) => string,
  timers: TimerIR[] = [],
): string {
  const to = toText(o, label);
  if ("custom" in o.when) return `When “${humanize(o.when.custom)}” runs: ${to}.`;
  const name = (label ?? ((m: string) => humanize(m).toLowerCase()))(o.when.model);
  if (o.list && "timer" in o.when) return listText(o, o.list, o.when.timer, name, timers);
  const changes = "event" in o.when && o.when.event === "changed" && o.where;
  const watched = o.fields?.length
    ? o.fields.map((f) => humanize(f).toLowerCase()).join(" or ")
    : undefined;
  const what = watched
    ? `When a ${name}'s ${watched} changes${o.where ? ` so that ${conditionText(o.where as Condition)}` : ""}`
    : changes
      ? `When a ${name} changes so that ${conditionText(o.where as Condition)}`
      : "event" in o.when
        ? `When a ${name} is ${EVENT_WORDS[o.when.event]}${o.where ? ` and ${conditionText(o.where)}` : ""}`
        : "timer" in o.when
          ? `When the timer “${humanize(o.when.timer)}” comes for a ${name}${o.where ? ` and ${conditionText(o.where)}` : ""}`
          : "payment" in o.when
            ? `When a ${name} is paid (“${humanize(o.when.payment)}”)${o.where ? ` and ${conditionText(o.where)}` : ""}`
            : `When “${humanize(o.when.action)}” runs on a ${name}${o.where ? ` and ${conditionText(o.where)}` : ""}`;
  return `${what}: ${to}${bodyText(o)}.`;
}

/**
 * "Every day at 06:30: the day's bookings (session, attendee, status) to the administrators by
 * mail; nothing to send is skipped."
 */
function listText(
  o: OutgoingIR,
  list: OutgoingListIR,
  timer: string,
  one: string,
  timers: TimerIR[],
): string {
  const schedule = timers.find((t) => t.name === timer)?.schedule;
  const clock =
    schedule && schedule.kind !== "record"
      ? capitalize(clockText(schedule))
      : `When the timer “${humanize(timer)}” comes`;
  const many = plural(one);
  const within = list.within ?? DUE_WITHIN;
  const what = list.query
    ? `the ${many} of “${humanize(list.query)}”`
    : !list.when
      ? `the newest ${many}`
      : within === "today"
        ? `the day's ${many}`
        : within === "tomorrow"
          ? `tomorrow's ${many}`
          : `the ${many} whose ${list.when.path.map((p) => humanize(p).toLowerCase()).join("'s ")} comes within ${withinText(within)}`;
  const only = list.where ? ` where ${conditionText(list.where)}` : "";
  const first = list.limit ? `, the first ${list.limit}` : "";
  const columns = list.columns.map((c) => humanize(c).toLowerCase()).join(", ");
  const role = o.recipient?.kind === "role" ? o.recipient.role : "";
  const to = role === "admin" ? "the administrators" : `every ${role}`;
  const empty =
    o.empty === "send" ? "with nothing to send, a mail says so" : "nothing to send is skipped";
  return `${clock}: ${what}${only}${first} (${columns}) to ${to} by mail; ${empty}.`;
}

/** What the mail or call carries beyond its text, in words: " with its number and date". */
function bodyText(o: OutgoingIR): string {
  const shown =
    o.show === "none"
      ? " with the text alone"
      : o.show?.length
        ? ` with its ${o.show.map((f) => humanize(f).toLowerCase()).join(", ")}`
        : "";
  return `${shown}${o.previous ? " and what the changed fields were" : ""}`;
}

const VERBS: Record<Channel, string> = { mail: "mails", push: "pushes to", sms: "texts" };

/**
 * Whom an entry tells and how, in words: "mails its owner", "mails and pushes to every staff",
 * "texts phone", "tells statusfeed".
 */
function toText(o: OutgoingIR, label?: (model: string) => string): string {
  const channels = channelsOf(o);
  if (!channels) return `tells ${humanize(o.to).toLowerCase()}`;
  const verb = andList(channels.map((c) => VERBS[c]));
  const r = o.recipient;
  return !r
    ? verb
    : r.kind === "owner"
      ? `${verb} its owner`
      : r.kind === "role"
        ? `${verb} every ${r.role}`
        : r.kind === "list"
          ? `${verb} every ${(label ?? ((m: string) => humanize(m).toLowerCase()))(r.model)}'s ${r.each.kind === "owner" ? "owner" : humanize(r.each.field).toLowerCase()}`
          : `${verb} ${r.path.map((p) => humanize(p).toLowerCase()).join("'s ")}`;
}

/** An operation's `--to` and `--recipient` in words: "mail and push staff", "tell kitchen". */
function howText(to: string, recipient: string | undefined): string {
  const t = readTo(toArg(to));
  return "channels" in t ? `${andList([...t.channels])} ${recipient ?? "someone"}` : `tell ${to}`;
}

const toArgSchema = {
  type: "string",
  description:
    '"mail" (the default), push or sms, or several separated by commas (mail,push); or the name of a target whose address is a setting.',
};
const recipientArgSchema = {
  type: "string",
  description:
    'For mail, push and sms: "owner", a role (admin), a field that refers to User (assignee), an email field of the record (email, for mail) or a phone field (phone, for sms), one reference away (customer.email), or a list field and then the owner or an address of each of its records (bookings.owner). For a list mail: a role that reads every record of the model.',
};

const named = refTo(
  { ref: "outgoing", label: "Which" },
  { description: "The name, e.g. bookingMade." },
);

const whenSchema = {
  type: "string",
  description:
    'What happens: "<Model> created", "<Model> changed" or "<Model> deleted", or the name of an action (a custom one too: after it returns), e.g. "Booking created" or "resolve".',
};
const whereSchema = {
  type: "object",
  propertyNames: { pattern: FIELD_NAME_PATTERN.source },
  additionalProperties: { type: ["string", "boolean", "array"], items: { type: "string" } },
  description:
    "Only for records with these values, e.g. { status: confirmed }; a change counts when the record comes to fit them.",
};

const fieldsSchema = {
  type: "array",
  items: { type: "string", pattern: FIELD_NAME_PATTERN.source },
  minItems: 1,
  description:
    'For "<Model> changed": only a change of one of these fields counts, e.g. [startsAt].',
};

const showSchema = {
  anyOf: [
    {
      type: "array",
      items: { type: "string", pattern: FIELD_NAME_PATTERN.source },
      minItems: 1,
    },
    { const: "none" },
  ],
  description:
    "The fields the mail lists under its text and a call's record carries, in this order, e.g. [number, wanted]; none for the text alone. Without it, the fields as the record page shows them.",
};
const showArgSchema = {
  type: "array",
  items: { type: "string" },
  minItems: 1,
  description: `${showSchema.description} "none" for the text alone.`,
};
const previousSchema = {
  type: "boolean",
  description:
    'For "<Model> changed": the mail and the call also say what the changed fields were before the change.',
};

/** The arguments a list mail's `list` takes, on addOutgoing and setOutgoingList. */
const LIST_ARGS = {
  list: refTo(
    { ref: "model", label: "Records" },
    {
      description:
        "A list mail (when names a clock timer): the model whose records the mail's table shows, e.g. Booking; or --query.",
    },
  ),
  query: {
    type: "string",
    description: "A list mail: a query whose records the table shows, instead of a model's.",
  },
  date: {
    type: "string",
    description:
      'A list mail: the date field that puts a record in the list, on the model (dueOn) or one reference away (session.startsAt); the list\'s "when".',
  },
  within: {
    type: "string",
    description:
      'A list mail, with --date: how far the list reaches from the timer\'s time: today, tomorrow, "7 days" or "2 weeks" (7 days unsaid).',
  },
  columns: {
    type: "array",
    items: { type: "string" },
    minItems: 1,
    description:
      "A list mail: the fields the mail's table shows, in this order, e.g. session,attendee,status; each one the record page could show.",
  },
  limit: {
    type: ["integer", "string"],
    description: "A list mail: at most this many records; none for no limit.",
  },
  empty: {
    type: "string",
    enum: [...EMPTY],
    description:
      "A list mail with nothing to show: skip (no mail; unsaid) or send (a mail that says so).",
  },
} as const;

type ListArgs = {
  list?: string;
  query?: string;
  where?: Record<string, string | boolean | string[]>;
  date?: string;
  within?: string;
  columns?: string[];
  limit?: number | string;
  empty?: string;
};

/** A list mail's `list` and `empty` from an operation's arguments, checked; or the reason. */
function listFromArgs(
  args: ListArgs,
  ir: Pick<SpecIR, "models" | "queries">,
  base?: OutgoingListIR,
): { list: OutgoingListIR; empty?: "send" } {
  const none = (v: string | undefined) => (v === "none" ? undefined : v);
  const input: ListInput = {
    // A model given replaces a query and the other way round (both given is said by readList);
    // a query list keeps only its query, since its model is the query's.
    model: args.list ?? (args.query !== undefined || base?.query ? undefined : base?.model),
    query: args.query ?? (args.list !== undefined ? undefined : base?.query),
    where:
      args.where !== undefined
        ? Object.keys(args.where).length
          ? conditionArgs(args.where)
          : undefined
        : base?.where,
    when: args.date !== undefined ? none(args.date) : base?.when?.path.join("."),
    within:
      args.within !== undefined
        ? none(args.within)
        : base?.within
          ? withinText(base.within)
          : undefined,
    limit:
      args.limit === undefined
        ? base?.limit
        : args.limit === "none"
          ? undefined
          : Number(args.limit),
    columns: args.columns ?? base?.columns,
  };
  if (args.columns?.length === 1 && args.columns[0] === "none")
    throw new OperationError(
      "A list mail's table has at least one column; --columns none is no table.",
    );
  if (args.empty !== undefined && !(EMPTY as readonly string[]).includes(args.empty))
    throw new OperationError(emptyProblem(args.empty));
  const read = readList(input, ir.models, ir.queries);
  if ("problem" in read)
    throw new OperationError(`${read.problem}${read.hint ? ` ${read.hint}` : ""}`);
  return { list: read.list, ...(args.empty === "send" ? { empty: "send" } : {}) };
}

/**
 * The recipient of a list mail must read every record of its model (reports.md §2.2): checked
 * against the auth file when the project has one, as the auth file's own check does.
 */
const authOf = (auth: YamlEditor | undefined) =>
  auth ? validateAuth({ path: "smithable.auth.yml", text: auth.text }).auth : undefined;

function checkListReader(auth: AuthIR | undefined, role: string, model: ModelIR): void {
  const problem = auth ? listReaderProblem(role, model, auth) : undefined;
  if (problem) throw new OperationError(`${capital(problem.message)} ${problem.hint}`);
}

const addOutgoing: Operation<
  {
    outgoing: string;
    when: string;
    fields?: string[];
    show?: string[];
    previous?: boolean;
    to?: string;
    recipient?: string;
  } & ListArgs
> = {
  name: "addOutgoing",
  summary:
    "Add a NEW outgoing entry: mail, push to or text (--to mail,push) the record's owner, a role or an address on the record when a record is added, changed or deleted, or an action runs (e.g. a confirmation when a booking is made); or call a target. On a clock timer (every day at 06:30), a list mail: a table of records (--list Booking --columns …) to a role that reads them all. To change an existing entry's channel or recipient, use setOutgoingTo instead.",
  sets: [
    "smithable.yml:outgoing.*",
    "smithable.yml:outgoing.*.when",
    "smithable.yml:outgoing.*.where",
    "smithable.yml:outgoing.*.fields",
    "smithable.yml:outgoing.*.show",
    "smithable.yml:outgoing.*.previous",
    "smithable.yml:outgoing.*.to",
    "smithable.yml:outgoing.*.recipient",
    "smithable.yml:outgoing.*.list",
    "smithable.yml:outgoing.*.list.model",
    "smithable.yml:outgoing.*.list.query",
    "smithable.yml:outgoing.*.list.where",
    "smithable.yml:outgoing.*.list.when",
    "smithable.yml:outgoing.*.list.within",
    "smithable.yml:outgoing.*.list.limit",
    "smithable.yml:outgoing.*.list.columns",
    "smithable.yml:outgoing.*.empty",
    "smithable.yml:outgoing.*.where.*",
    "smithable.yml:outgoing.*.where.*.*",
    "smithable.yml:outgoing.*.list.where.*",
    "smithable.yml:outgoing.*.list.where.*.*",
  ],
  schema: {
    type: "object",
    required: ["outgoing", "when"],
    additionalProperties: false,
    properties: {
      outgoing: { type: "string", minLength: 1, description: "camelCase name, e.g. bookingMade." },
      when: whenSchema,
      where: {
        ...whereSchema,
        description: `${whereSchema.description} For a list mail, the list's where.`,
      },
      fields: fieldsSchema,
      show: showArgSchema,
      previous: previousSchema,
      to: toArgSchema,
      recipient: recipientArgSchema,
      ...LIST_ARGS,
    },
  },
  positional: ["outgoing", "when"],
  describe: ({ outgoing, when, to = "mail", recipient, list, query }) =>
    `Add ${outgoing}: when ${when}, ${howText(to, recipient)}${list || query ? ` the ${list ?? query} list` : ""}`,
  destructive: () => false,
  apply(
    { spec, auth },
    { outgoing, when, where, fields, show, previous, to = "mail", recipient, ...listArgs },
    ir,
  ) {
    if (!FIELD_NAME_PATTERN.test(outgoing))
      throw new OperationError(nameRule("outgoing", outgoing));
    if (ir.outgoing.some((o) => o.name === outgoing))
      throw new OperationError(`"${outgoing}" exists already under outgoing.`);
    const read = readWhen(when, ir.models, ir.actions, ir.timers, ir.payments);
    if ("problem" in read)
      throw new OperationError(`${read.problem}${read.hint ? ` ${read.hint}` : ""}`);
    const t = readTo(toArg(to));
    if ("problem" in t) throw new OperationError(capital(t.problem));
    const value: Record<string, YamlValue> = { when };
    if ("clock" in read) {
      // A list mail: the timer has no records, so the entry carries the list instead.
      if (fields !== undefined || show !== undefined || previous !== undefined)
        throw new OperationError(
          `The timer "${read.clock}" is on a clock with no records, so "${outgoing}" is a list mail: "fields", "show" and "previous" say nothing for it.`,
        );
      if (!("channels" in t) || t.channels.join() !== "mail")
        throw new OperationError(`A list mail ${listMailOnly(t)}`);
      const { list, empty } = listFromArgs({ ...listArgs, where }, ir);
      const model = ir.models.find((m) => m.name === list.model) as ModelIR;
      if (!recipient)
        throw new OperationError(
          `A list mail needs a recipient: --recipient a role that reads every ${model.name} (admin).`,
        );
      const known = authOf(auth);
      const r = readListRecipient(
        recipient,
        model,
        known?.roles.map((x) => x.name),
      );
      if ("problem" in r) throw new OperationError(capital(r.problem));
      checkListReader(known, r.role, model);
      value.to = "mail";
      value.recipient = recipient;
      value.list = listValue(list);
      if (empty) value.empty = empty;
      if (spec.has(["outgoing"])) spec.add(["outgoing"], outgoing, value);
      else spec.add([], "outgoing", { [outgoing]: value });
      return [];
    }
    if (Object.values(listArgs).some((v) => v !== undefined))
      throw new OperationError(capital(notAListMail(when)));
    if ("custom" in read.when) {
      const r = readCustom(read.when.custom, {
        where,
        fields,
        show,
        previous,
        channels: "channels" in t,
        recipient,
      });
      if (r) throw new OperationError(r);
    }
    const model = ir.models.find(
      (m) => "model" in read.when && m.name === read.when.model,
    ) as ModelIR;
    if (fields && !("custom" in read.when)) {
      const f = readFields(fields, read.when, model);
      if ("problem" in f) throw new OperationError(f.problem);
    }
    const body =
      "custom" in read.when
        ? {}
        : readBody({ show, previous }, read.when, model, "channels" in t, ir.models);
    if ("problem" in body) throw new OperationError(body.problem);
    if ("channels" in t) {
      if (!recipient) throw new OperationError(missingRecipient(t.channels));
      if (!("custom" in read.when)) checkRecipient(recipient, t.channels, model, ir.models);
    } else if (recipient) throw new OperationError(TARGET_RECIPIENT);
    if (where && Object.keys(where).length) value.where = conditionArgs(where);
    if (fields?.length) value.fields = [...new Set(fields)];
    value.to = toValue(t);
    if (recipient) value.recipient = recipient;
    if (body.show !== undefined) value.show = body.show;
    if (body.previous) value.previous = true;
    if (spec.has(["outgoing"])) spec.add(["outgoing"], outgoing, value);
    else spec.add([], "outgoing", { [outgoing]: value });
    return [];
  },
};

const TARGET_RECIPIENT = `A target has its own address: "recipient" is for mail, push and sms.`;

/** An operation's recipient for the channels of an entry about a record of `model`, checked. */
function checkRecipient(
  recipient: string,
  channels: Channel[],
  model: ModelIR,
  models: ModelIR[],
): void {
  const r = readRecipient(recipient, model, models);
  if ("problem" in r) throw new OperationError(r.problem);
  const far = reachProblem(r.recipient, channels);
  if (far) throw new OperationError(capital(far));
}

const setOutgoingTo: Operation<{ outgoing: string; to: string; recipient?: string }> = {
  name: "setOutgoingTo",
  sets: ["smithable.yml:outgoing.*.to", "smithable.yml:outgoing.*.to.*"],
  summary:
    "Change an EXISTING outgoing entry's channels (mail, push, sms; several separated by commas) or a target, and with --recipient whom. Keep its name and trigger; to add a separate outgoing entry, use addOutgoing. A target has its own address, so a recipient goes with the change to one.",
  schema: {
    type: "object",
    required: ["outgoing", "to"],
    additionalProperties: false,
    properties: { outgoing: named, to: toArgSchema, recipient: recipientArgSchema },
  },
  positional: ["outgoing", "to"],
  describe: ({ outgoing, to, recipient }) =>
    `Let ${outgoing} ${howText(to, recipient).replace(/ someone$/, "")}`,
  destructive: () => false,
  apply({ spec }, { outgoing, to, recipient }, ir) {
    const o = ir.outgoing.find((x) => x.name === outgoing);
    if (!o) throw new OperationError(`There is nothing named "${outgoing}" under outgoing.`);
    const t = readTo(toArg(to));
    if ("problem" in t) throw new OperationError(capital(t.problem));
    if (o.list) {
      if ("channels" in t && t.channels.join() === "mail" && recipient === undefined) return [];
      throw new OperationError(
        `"${outgoing}" is a list mail, which goes by mail alone to its role; setOutgoingTo changes an entry about a record or an action.`,
      );
    }
    const at = ["outgoing", outgoing];
    const put = (key: string, v: YamlValue) => spec.put([...at, key], v);
    if ("target" in t) {
      if (recipient !== undefined) throw new OperationError(TARGET_RECIPIENT);
      put("to", t.target);
      if (spec.has([...at, "recipient"])) spec.remove([...at, "recipient"]);
      return [];
    }
    const whom = recipient ?? (o.recipient ? recipientText(o.recipient) : undefined);
    if (!whom) throw new OperationError(missingRecipient(t.channels, false));
    if ("custom" in o.when) {
      const problem = readCustom(o.when.custom, { channels: true, recipient: whom });
      if (problem) throw new OperationError(capital(problem));
    } else {
      const on = o.when.model;
      const model = ir.models.find((m) => m.name === on) as ModelIR;
      checkRecipient(whom, t.channels, model, ir.models);
    }
    put("to", toValue(t));
    if (recipient !== undefined) put("recipient", recipient);
    return [];
  },
};

const setOutgoingList: Operation<{ outgoing: string } & ListArgs> = {
  name: "setOutgoingList",
  summary:
    "Change what a list mail shows: its records (--list Model replaces a query, --query a model; a query list takes no where, date or within), their condition, the date and how far it reaches, the columns, how many, and whether a quiet day is mailed. A given key replaces the old; {} takes where away, none the date, within or limit.",
  sets: [
    "smithable.yml:outgoing.*.list",
    "smithable.yml:outgoing.*.list.model",
    "smithable.yml:outgoing.*.list.query",
    "smithable.yml:outgoing.*.list.where",
    "smithable.yml:outgoing.*.list.when",
    "smithable.yml:outgoing.*.list.within",
    "smithable.yml:outgoing.*.list.limit",
    "smithable.yml:outgoing.*.list.columns",
    "smithable.yml:outgoing.*.empty",
    "smithable.yml:outgoing.*.list.where.*",
    "smithable.yml:outgoing.*.list.where.*.*",
  ],
  schema: {
    type: "object",
    required: ["outgoing"],
    additionalProperties: false,
    properties: {
      outgoing: named,
      ...LIST_ARGS,
      where: { ...whereSchema, description: "The list's where; {} takes it away." },
    },
  },
  positional: ["outgoing"],
  describe: ({ outgoing }) => `Change the list ${outgoing} mails`,
  destructive: () => false,
  apply({ spec, auth }, { outgoing, ...args }, ir) {
    const o = ir.outgoing.find((x) => x.name === outgoing);
    if (!o) throw new OperationError(`There is nothing named "${outgoing}" under outgoing.`);
    if (!o.list || !("timer" in o.when))
      throw new OperationError(
        `"${outgoing}" tells about one record at a time; setOutgoingList is for a list mail on a clock timer.`,
      );
    if (!Object.values(args).some((v) => v !== undefined))
      throw new OperationError(
        "Say what to change: --list, --query, --where, --date, --within, --columns, --limit or --empty.",
      );
    const { list, empty } = listFromArgs(args, ir, o.list);
    const model = ir.models.find((m) => m.name === list.model) as ModelIR;
    if (o.recipient?.kind === "role" && list.model !== o.list.model)
      checkListReader(authOf(auth), o.recipient.role, model);
    const at = ["outgoing", outgoing];
    spec.set([...at, "list"], listValue(list));
    if (args.empty !== undefined) {
      spec.put([...at, "empty"], empty || undefined);
    }
    return [];
  },
};

const removeOutgoing: Operation<{ outgoing: string }> = {
  name: "removeOutgoing",
  sets: ["smithable.yml:outgoing.*"],
  summary: "Stop telling someone when something happens: remove an outgoing mail or call.",
  schema: {
    type: "object",
    required: ["outgoing"],
    additionalProperties: false,
    properties: { outgoing: named },
  },
  positional: ["outgoing"],
  describe: ({ outgoing }) => `Remove ${outgoing} from outgoing`,
  destructive: () => false,
  apply({ spec }, { outgoing }, ir) {
    if (!ir.outgoing.some((o) => o.name === outgoing))
      throw new OperationError(`There is nothing named "${outgoing}" under outgoing.`);
    const fires = ir.actions.find((a) => a.custom && a.triggers?.includes(outgoing));
    if (fires)
      throw new OperationError(
        `The action "${fires.name}" may fire ${outgoing} (its triggers); change the action first.`,
      );
    spec.removeAndPrune(["outgoing", outgoing], 0);
    return [];
  },
};

const setOutgoingBody: Operation<{
  outgoing: string;
  show?: string[];
  previous?: boolean;
  viewDays?: number;
}> = {
  name: "setOutgoingBody",
  summary:
    "Choose what an outgoing mail lists under its text and a call carries: the fields in order, none for the text alone, or default for the record page's fields; whether a change's mail or call says what the changed fields were; and how many days a mail's {view} link opens.",
  sets: [
    "smithable.yml:outgoing.*.show",
    "smithable.yml:outgoing.*.previous",
    "smithable.yml:outgoing.*.viewDays",
  ],
  schema: {
    type: "object",
    required: ["outgoing"],
    additionalProperties: false,
    properties: {
      outgoing: named,
      show: {
        ...showArgSchema,
        description: `${showArgSchema.description} "default" returns to the record page's fields.`,
      },
      previous: previousSchema,
      viewDays: {
        type: "integer",
        minimum: 0,
        maximum: 365,
        description:
          "How many days the {view} link to the sent copy opens, from 1 to 365; 0 returns to the 60 days unsaid.",
      },
    },
  },
  positional: ["outgoing"],
  describe: ({ outgoing, show, previous, viewDays }) =>
    `Set what ${outgoing} carries${show ? `: ${show.join(", ")}` : ""}${previous !== undefined ? `, previous ${previous ? "on" : "off"}` : ""}${viewDays !== undefined ? `, its view link ${viewDays || 60} days` : ""}`,
  destructive: () => false,
  apply({ spec }, { outgoing, show, previous, viewDays }, ir) {
    const o = ir.outgoing.find((x) => x.name === outgoing);
    if (!o) throw new OperationError(`There is nothing named "${outgoing}" under outgoing.`);
    if (show === undefined && previous === undefined && viewDays === undefined)
      throw new OperationError(
        "Say --show (fields in order, none, or default), --previous true|false or --view-days.",
      );
    if (viewDays !== undefined) {
      if (!Number.isInteger(viewDays) || viewDays < 0 || viewDays > 365)
        throw new OperationError(
          "--view-days is a whole number from 1 to 365, or 0 for the 60 days unsaid.",
        );
      spec.put(["outgoing", outgoing, "viewDays"], viewDays || undefined);
      if (show === undefined && previous === undefined) return [];
    }
    if ("custom" in o.when)
      throw new OperationError(
        `The custom action "${o.when.custom}" has no record, so "show" and "previous" say nothing for "${outgoing}".`,
      );
    const model = ir.models.find((m) => "model" in o.when && m.name === o.when.model) as ModelIR;
    const at = ["outgoing", outgoing];
    if (show !== undefined) {
      if (show.length === 1 && show[0] === "default") {
        if (spec.has([...at, "show"])) spec.remove([...at, "show"]);
      } else {
        const r = readBody({ show }, o.when, model, Boolean(channelsOf(o)), ir.models);
        if ("problem" in r) throw new OperationError(r.problem);
        spec.put([...at, "show"], r.show ?? "none");
      }
    }
    if (previous !== undefined) {
      if (!previous) {
        if (spec.has([...at, "previous"])) spec.remove([...at, "previous"]);
      } else {
        const r = readBody({ previous }, o.when, model);
        if ("problem" in r) throw new OperationError(r.problem);
        spec.put([...at, "previous"], true);
      }
    }
    return [];
  },
};

export const outgoingSection: SpecSection<"outgoing"> = {
  key: "outgoing",
  required: false,
  operations: [
    addOutgoing,
    removeOutgoing,
    setOutgoingBody,
    setOutgoingList,
    setOutgoingTo,
  ] as AnyOperation[],
  schema: {
    type: "object",
    description:
      "Who is told when something happens to a record: a mail, a browser push or a text to the owner, a role or an address on the record; or a signed call to a named target.",
    propertyNames: { pattern: FIELD_NAME_PATTERN.source },
    additionalProperties: {
      type: "object",
      required: ["when", "to"],
      additionalProperties: false,
      properties: {
        when: whenSchema,
        where: whereSchema,
        fields: fieldsSchema,
        show: showSchema,
        previous: previousSchema,
        viewDays: {
          type: "integer",
          minimum: 1,
          maximum: 365,
          description:
            "How many days the {view} link to the sent copy opens, counted from the send (1 to 365; 60 unsaid).",
        },
        to: {
          anyOf: [
            { type: "string", pattern: FIELD_NAME_PATTERN.source },
            { type: "array", items: { enum: [...CHANNELS] }, minItems: 1, uniqueItems: true },
          ],
          description:
            "A channel (mail, push or sms), a list of channels ([mail, push]) that each reach the recipient, or the name of a target whose address and secret are settings (alone; push and sms are not target names).",
        },
        recipient: {
          type: "string",
          pattern: "^[a-z][A-Za-z0-9]*(?:\\.[a-z][A-Za-z0-9]*)?$",
          description:
            "For mail, push and sms: owner, a role or a field that refers to User (every channel), an email field (mail) or a phone field (sms), one reference away (customer.email), or a list field and then the owner or an address of each of its records (bookings.owner). For a list mail, a role that reads every record of the model.",
        },
        list: {
          type: "object",
          required: ["columns"],
          additionalProperties: false,
          description:
            'When "when" names a clock timer (every or cron, no on): the records the mail shows as a table, with a dashboard list tile\'s keys, e.g. { model: Booking, when: session.startsAt, within: today, columns: [session, attendee, status] }.',
          properties: {
            model: { type: "string", description: "The model whose records the mail shows." },
            query: {
              type: "string",
              description: "A query whose records the mail shows, instead of a model's.",
            },
            where: whereSchema,
            when: {
              type: "string",
              pattern: DATE_PATH.source,
              description:
                "A stored date or date-time field of the model, or one reference away (session.startsAt): the records whose date falls within the span.",
            },
            within: {
              type: "string",
              pattern: "^(today|tomorrow|[1-9][0-9]* (day|days|week|weeks))$",
              description:
                'With "when": how far the list reaches from the timer\'s time, in the app\'s time zone: today (the day that starts when the timer fires), tomorrow, "7 days" or "2 weeks" (7 days unsaid).',
            },
            limit: { type: "integer", minimum: 1, description: "At most this many records." },
            columns: {
              type: "array",
              items: { type: "string", pattern: FIELD_NAME_PATTERN.source },
              minItems: 1,
              description:
                "The fields the mail's table shows, in this order; each one the record page could show (no files, nothing sensitive, no lists, no worked-out fields).",
            },
          },
        },
        empty: {
          enum: [...EMPTY],
          description:
            "A list mail with nothing to show: skip (no mail; unsaid) or send (a mail that says so).",
        },
      },
    },
  },
  parse(ctx, node, parsed) {
    const out: OutgoingIR[] = [];
    if (node === undefined) {
      idleClockTimers(ctx, parsed.timers ?? [], out);
      return out;
    }
    const models = parsed.models ?? [];
    const actions = parsed.actions ?? [];
    for (const { key, keyNode, value } of mapEntries(ctx, node, `"outgoing"`) ?? []) {
      if (!FIELD_NAME_PATTERN.test(key)) {
        ctx.error(keyNode, "invalid-name", nameRule("outgoing", key));
        continue;
      }
      const where = `outgoing "${key}"`;
      ctx.define("outgoing", key);
      const known = checkKeys(ctx, mapEntries(ctx, value, where) ?? [], where, {
        allowed: [
          "when",
          "where",
          "fields",
          "show",
          "previous",
          "to",
          "recipient",
          "list",
          "empty",
          "viewDays",
        ],
      });
      const byKey = new Map(known.map((e) => [e.key, e]));
      const whenEntry = byKey.get("when");
      if (!whenEntry) {
        ctx.error(keyNode, "missing-key", `${capital(where)} needs "when".`);
        continue;
      }
      const whenText = readString(ctx, whenEntry.value, `"when" of ${where}`);
      if (whenText === undefined) continue;
      const read = readWhen(whenText, models, actions, parsed.timers ?? [], parsed.payments ?? []);
      if ("problem" in read) {
        ctx.error(
          whenEntry.value,
          "invalid-outgoing",
          `${capital(where)}: ${read.problem}`,
          read.hint,
        );
        continue;
      }
      if ("clock" in read) {
        const entry = readListMail(
          ctx,
          key,
          keyNode,
          read.clock,
          byKey,
          models,
          parsed.queries ?? [],
        );
        if (entry) out.push(entry);
        continue;
      }
      for (const k of ["list", "empty"] as const) {
        const given = byKey.get(k);
        if (given)
          ctx.error(given.keyNode, "invalid-key", `${capital(where)}: ${notAListMail(whenText)}`);
      }
      if (byKey.has("list") || byKey.has("empty")) continue;
      const model = models.find(
        (m) => "model" in read.when && m.name === read.when.model,
      ) as ModelIR;
      // A model's event names the model in the text; a standard action names only the action.
      if ("event" in read.when) ctx.reference("model", read.when.model, whenEntry.value);
      const toEntry = byKey.get("to");
      if (!toEntry) {
        ctx.error(
          keyNode,
          "missing-key",
          `${capital(where)} needs "to": mail, push, sms, a list of them, or a target.`,
        );
        continue;
      }
      const t = readToNode(ctx, toEntry.value, where);
      if (!t) continue;
      if ("custom" in read.when) {
        const problem = readCustom(read.when.custom, {
          where: byKey.has("where") ? {} : undefined,
          fields: byKey.has("fields") ? [] : undefined,
          show: byKey.has("show") ? [] : undefined,
          previous: byKey.has("previous") ? true : undefined,
          channels: "channels" in t,
          recipient: byKey.has("recipient")
            ? readString(ctx, byKey.get("recipient")?.value, `"recipient" of ${where}`)
            : undefined,
        });
        if (problem) {
          ctx.error(whenEntry.value, "invalid-outgoing", `${capital(where)}: ${problem}`);
          continue;
        }
      }
      const entry: OutgoingIR =
        "channels" in t
          ? { name: key, when: read.when, to: t.channels[0] as Channel, channels: t.channels }
          : { name: key, when: read.when, to: t.target };
      const whereEntry = byKey.get("where");
      if (whereEntry) {
        const condition = readCondition(ctx, whereEntry.value, `"where" of ${where}`, model);
        if (condition && Object.keys(condition).length) entry.where = condition;
      }
      const fieldsEntry = byKey.get("fields");
      if (fieldsEntry) {
        const names = readNameList(ctx, fieldsEntry.value, `"fields" of ${where}`).map(
          (n) => n.name,
        );
        // Not a list: said once already.
        if (!isSeq(fieldsEntry.value)) continue;
        const f = readFields(names, read.when, model);
        if ("problem" in f) {
          ctx.error(fieldsEntry.value, "invalid-outgoing", `${capital(where)}: ${f.problem}`);
          continue;
        }
        entry.fields = f.fields;
      }
      const showEntry = byKey.get("show");
      if (showEntry) {
        let show: string[] | "none" | undefined;
        if (isScalar(showEntry.value)) {
          const text = readString(ctx, showEntry.value, `"show" of ${where}`);
          if (text === undefined) continue;
          if (text !== "none") {
            ctx.error(
              showEntry.value,
              "invalid-outgoing",
              `${capital(where)}: "show" lists the fields the mail or call carries, or is none; "${text}" is neither.`,
            );
            continue;
          }
          show = "none";
        } else {
          const names = readNameList(ctx, showEntry.value, `"show" of ${where}`).map((n) => n.name);
          if (!isSeq(showEntry.value)) continue;
          show = names;
        }
        const b = readBody({ show }, read.when, model, "channels" in t, models);
        if ("problem" in b) {
          ctx.error(showEntry.value, "invalid-outgoing", `${capital(where)}: ${b.problem}`);
          continue;
        }
        entry.show = b.show;
      }
      const previousEntry = byKey.get("previous");
      if (previousEntry) {
        const previous = readBoolean(ctx, previousEntry.value, `"previous" of ${where}`);
        if (previous === undefined) continue;
        const b = readBody({ previous }, read.when, model);
        if ("problem" in b) {
          ctx.error(previousEntry.value, "invalid-outgoing", `${capital(where)}: ${b.problem}`);
          continue;
        }
        if (b.previous) entry.previous = true;
      }
      const viewDaysEntry = byKey.get("viewDays");
      if (viewDaysEntry) {
        const days = readNumber(ctx, viewDaysEntry.value, `"viewDays" of ${where}`);
        if (days === undefined) continue;
        if (!Number.isInteger(days) || days < 1 || days > 365) {
          ctx.error(
            viewDaysEntry.value,
            "invalid-outgoing",
            `${capital(where)}: "viewDays" is how many days the {view} link opens, a whole number from 1 to 365.`,
          );
          continue;
        }
        entry.viewDays = days;
      }
      const recipientEntry = byKey.get("recipient");
      const recipientText = recipientEntry
        ? readString(ctx, recipientEntry.value, `"recipient" of ${where}`)
        : undefined;
      if ("channels" in t) {
        const alone =
          t.channels.length === 1 && t.channels[0] !== "mail" ? t.channels[0] : undefined;
        if (!recipientEntry && alone) {
          // A target of that name, from before push and sms were channels (notifications.md §9).
          ctx.error(
            toEntry.value,
            "reserved-name",
            `${capital(where)} goes by ${alone}, a built-in channel, so it needs "recipient": owner, a role or a field with an address.`,
            renameHint(alone),
          );
          continue;
        }
        if (!recipientEntry) {
          ctx.error(
            keyNode,
            "missing-key",
            `${capital(where)} ${t.channels.length === 1 ? "mails" : `goes by ${andList([...t.channels])}`}, so it needs "recipient": owner, a role, or a field with an address.`,
          );
          continue;
        }
        if (recipientText === undefined) continue;
        if ("custom" in read.when) {
          ctx.reference("role", recipientText, recipientEntry.value);
          entry.recipient = { kind: "role", role: recipientText };
          out.push(entry);
          continue;
        }
        const r = readRecipient(recipientText, model, models);
        const problem = "problem" in r ? r.problem : reachProblem(r.recipient, t.channels);
        if (problem || "problem" in r) {
          ctx.error(recipientEntry.value, "invalid-outgoing", `${capital(where)}: ${problem}`);
          continue;
        }
        if (r.role) ctx.reference("role", r.role, recipientEntry.value);
        entry.recipient = r.recipient;
      } else if (recipientEntry) {
        ctx.error(
          recipientEntry.keyNode,
          "invalid-outgoing",
          `${capital(where)} tells ${t.target}, which has its own address: "recipient" is for mail, push and sms.`,
        );
        continue;
      }
      out.push(entry);
    }
    idleClockTimers(ctx, parsed.timers ?? [], out);
    return out;
  },
  follow(spec, effect, ir) {
    for (const o of ir.outgoing) {
      const at = ["outgoing", o.name];
      const path = o.recipient?.kind === "field" ? o.recipient.path : [];
      const waits =
        "action" in o.when ? o.when.action : "custom" in o.when ? o.when.custom : undefined;
      if (effect.kind === "remove-action" && waits === effect.action)
        return {
          refusal: `"${o.name}" under outgoing waits for the action "${effect.action}"; remove it first.`,
        };
      // A custom action's entry names no field of a record.
      if ("custom" in o.when) continue;
      if (o.list) {
        const followed = followList(spec, effect, o, o.list, ir);
        if (followed) return followed;
        continue;
      }
      const on = o.when.model;
      const list = o.recipient?.kind === "list" ? o.recipient : undefined;
      if (effect.kind === "rename-field") {
        if (o.when.model === effect.model && o.where?.[effect.from] !== undefined)
          spec.renameKey([...at, "where", effect.from], effect.to);
        if (o.when.model === effect.model && o.fields?.includes(effect.from))
          spec.set(
            [...at, "fields"],
            o.fields.map((f) => (f === effect.from ? effect.to : f)),
          );
        if (o.when.model === effect.model && Array.isArray(o.show) && o.show.includes(effect.from))
          spec.set(
            [...at, "show"],
            o.show.map((f) => (f === effect.from ? effect.to : f)),
          );
        if (list && o.when.model === effect.model && list.list === effect.from)
          spec.set([...at, "recipient"], recipientText({ ...list, list: effect.to }));
        if (
          list &&
          list.model === effect.model &&
          list.each.kind === "field" &&
          list.each.field === effect.from
        )
          spec.set(
            [...at, "recipient"],
            recipientText({ ...list, each: { ...list.each, field: effect.to } }),
          );
        if (path[0] === effect.from && o.when.model === effect.model)
          spec.set([...at, "recipient"], [effect.to, ...path.slice(1)].join("."));
        if (path.length === 2 && path[1] === effect.from) {
          const ref = ir.models.find((m) => m.name === on)?.fields.find((f) => f.name === path[0]);
          if (ref?.type.kind === "relation" && ref.type.model === effect.model)
            spec.set([...at, "recipient"], [path[0], effect.to].join("."));
        }
      }
      if (effect.kind === "remove-field" || effect.kind === "change-field") {
        const uses = (model: string, field: string) =>
          `"${o.name}" under outgoing uses ${model}.${field}; change or remove it first.`;
        const wanted = o.when.model === effect.model ? o.where?.[effect.field] : undefined;
        if (wanted !== undefined) {
          if (effect.kind === "remove-field") return { refusal: uses(effect.model, effect.field) };
          const now = followRenamed(
            spec,
            [...at, "where", effect.field],
            wanted,
            effect.renamed ?? {},
          );
          if (lostValues(now, effect.choices).length)
            return {
              refusal: `"${o.name}" under outgoing wants a value ${effect.model}.${effect.field} no longer has; change or remove it first.`,
            };
        }
        if (o.when.model === effect.model && path[0] === effect.field)
          return { refusal: uses(effect.model, effect.field) };
        if (
          effect.kind === "remove-field" &&
          o.when.model === effect.model &&
          o.fields?.includes(effect.field)
        )
          return { refusal: uses(effect.model, effect.field) };
        if (
          effect.kind === "remove-field" &&
          o.when.model === effect.model &&
          Array.isArray(o.show) &&
          o.show.includes(effect.field)
        )
          return { refusal: uses(effect.model, effect.field) };
        if (list && o.when.model === effect.model && list.list === effect.field)
          return { refusal: uses(effect.model, effect.field) };
        if (
          list &&
          list.model === effect.model &&
          list.each.kind === "field" &&
          list.each.field === effect.field
        )
          return { refusal: uses(effect.model, effect.field) };
        if (path.length === 2 && path[1] === effect.field) {
          const ref = ir.models.find((m) => m.name === on)?.fields.find((f) => f.name === path[0]);
          if (ref?.type.kind === "relation" && ref.type.model === effect.model)
            return { refusal: uses(effect.model, effect.field) };
        }
      }
    }
    return undefined;
  },
};

/**
 * A clock timer with neither "on" nor "run" is for a list mail; one no entry names does nothing,
 * which is said (a mistyped "run" would otherwise go quiet).
 */
function idleClockTimers(ctx: ParseContext, timers: TimerIR[], out: OutgoingIR[]): void {
  for (const t of timers) {
    if (t.on || t.run || t.schedule.kind === "record") continue;
    if (out.some((o) => "timer" in o.when && o.when.timer === t.name)) continue;
    ctx.warning(
      ctx.at(`timer:${t.name}`),
      "timer-does-nothing",
      `Timer "${t.name}" does nothing: it is on a clock with no records, runs no action, and no outgoing entry names it.`,
      `Give it "run" (an action), "on" (records whose event it raises), or an outgoing entry with "list" that names it (a list mail).`,
    );
  }
}
