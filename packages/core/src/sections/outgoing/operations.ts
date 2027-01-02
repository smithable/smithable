// The outgoing section's operations (../outgoing.ts): add, change and remove an entry.

import { listReaderProblem } from "../../access.js";
import { type AuthIR, validateAuth } from "../../auth.js";
import { conditionArgs } from "../../condition.js";
import type { YamlEditor, YamlValue } from "../../edit.js";
import type { Channel, ModelIR, OutgoingListIR, SpecIR } from "../../ir.js";
import { channelsOf } from "../../ir.js";
import { type Operation, OperationError } from "../../operation.js";
import { orderOf } from "../../order-lines.js";
import { noSuch, taken } from "../../plain.js";
import { FIELD_NAME_PATTERN, nameRule } from "../names.js";
import { readBody, readFields } from "./body.js";
import {
  EMPTY,
  emptyProblem,
  type ListInput,
  listValue,
  notAListMail,
  readList,
  readListRecipient,
  withinText,
} from "./list.js";
import {
  listMailOnly,
  missingRecipient,
  reachProblem,
  readRecipient,
  readTo,
  recipientText,
  replyToProblem,
  toArg,
  toValue,
} from "./recipients.js";
import {
  fieldsSchema,
  LIST_ARGS,
  type ListArgs,
  named,
  previousSchema,
  recipientArgSchema,
  showArgSchema,
  toArgSchema,
  whenSchema,
  whereSchema,
} from "./schemas.js";
import { capital } from "./shared.js";
import { howText } from "./text.js";
import { readCustom, readWhen } from "./when.js";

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
    throw new OperationError(`${read.problem}${read.hint ? ` ${read.hint}` : ""}`, {
      plain: read.plain,
    });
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

export const addOutgoing: Operation<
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
      throw taken("outgoing", outgoing, `"${outgoing}" exists already under outgoing.`);
    const read = readWhen(when, ir.models, ir.actions, ir.timers, ir.payments);
    if ("problem" in read)
      throw new OperationError(`${read.problem}${read.hint ? ` ${read.hint}` : ""}`, {
        plain: read.plain,
      });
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
      if ("problem" in f) throw new OperationError(f.problem, f);
    }
    const body =
      "custom" in read.when
        ? {}
        : readBody(
            { show, previous },
            read.when,
            model,
            "channels" in t,
            ir.models,
            orderLines(ir, model, "channels" in t ? t.channels : undefined),
          );
    if ("problem" in body) throw new OperationError(body.problem, body);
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

/** Whether a list of the model is an order's lines, which its mail may show in short. */
const orderLines = (ir: SpecIR, model: ModelIR, channels: readonly Channel[] | undefined) =>
  channels?.includes("mail")
    ? (name: string) => orderOf(ir, model.name)?.lines === name
    : undefined;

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

export const setOutgoingTo: Operation<{ outgoing: string; to: string; recipient?: string }> = {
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
    if (!o)
      throw noSuch(
        "outgoing",
        outgoing,
        ir,
        `There is nothing named "${outgoing}" under outgoing.`,
      );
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
      for (const key of ["recipient", "replyTo"])
        if (spec.has([...at, key])) spec.remove([...at, key]);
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
    if (o.replyTo && !t.channels.includes("mail")) spec.remove([...at, "replyTo"]);
    if (recipient !== undefined) put("recipient", recipient);
    return [];
  },
};

export const setOutgoingList: Operation<{ outgoing: string } & ListArgs> = {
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
    if (!o)
      throw noSuch(
        "outgoing",
        outgoing,
        ir,
        `There is nothing named "${outgoing}" under outgoing.`,
      );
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

export const removeOutgoing: Operation<{ outgoing: string }> = {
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
      throw noSuch(
        "outgoing",
        outgoing,
        ir,
        `There is nothing named "${outgoing}" under outgoing.`,
      );
    const fires = ir.actions.find((a) => a.custom && a.triggers?.includes(outgoing));
    if (fires)
      throw new OperationError(
        `The action "${fires.name}" may fire ${outgoing} (its triggers); change the action first.`,
      );
    spec.removeAndPrune(["outgoing", outgoing], 0);
    return [{ kind: "remove-outgoing", outgoing }];
  },
};

export const setOutgoingBody: Operation<{
  outgoing: string;
  show?: string[];
  previous?: boolean;
  viewDays?: number;
  replyTo?: string;
}> = {
  name: "setOutgoingBody",
  summary:
    "Choose what an outgoing mail lists under its text and a call carries: the fields in order, none for the text alone, or default for the record page's fields; whether a change's mail or call says what the changed fields were; how many days a mail's {view} link opens; and the record's email field a reply goes to.",
  sets: [
    "smithable.yml:outgoing.*.show",
    "smithable.yml:outgoing.*.previous",
    "smithable.yml:outgoing.*.viewDays",
    "smithable.yml:outgoing.*.replyTo",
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
      replyTo: {
        type: "string",
        description:
          "The record's email field a reply to the mail goes to; none for the app's own address.",
      },
    },
  },
  positional: ["outgoing"],
  describe: ({ outgoing, show, previous, viewDays, replyTo }) =>
    `Set what ${outgoing} carries${show ? `: ${show.join(", ")}` : ""}${previous !== undefined ? `, previous ${previous ? "on" : "off"}` : ""}${viewDays !== undefined ? `, its view link ${viewDays || 60} days` : ""}${replyTo !== undefined ? `, replies to ${replyTo === "none" ? "the app's own address" : replyTo}` : ""}`,
  destructive: () => false,
  apply({ spec }, { outgoing, show, previous, viewDays, replyTo }, ir) {
    const o = ir.outgoing.find((x) => x.name === outgoing);
    if (!o)
      throw noSuch(
        "outgoing",
        outgoing,
        ir,
        `There is nothing named "${outgoing}" under outgoing.`,
      );
    if ([show, previous, viewDays, replyTo].every((v) => v === undefined))
      throw new OperationError(
        "Say --show (fields in order, none, or default), --previous true|false, --view-days or --reply-to.",
      );
    if (replyTo !== undefined) {
      const on = "model" in o.when ? o.when.model : undefined;
      const problem =
        replyTo !== "none" &&
        (o.list
          ? `"replyTo" is for a mail about one record; "${outgoing}" lists many.`
          : replyToProblem(replyTo, {
              model: ir.models.find((m) => m.name === on),
              channels: channelsOf(o),
            }));
      if (problem) throw new OperationError(problem);
      spec.put(["outgoing", outgoing, "replyTo"], replyTo === "none" ? undefined : replyTo);
      if (show === undefined && previous === undefined && viewDays === undefined) return [];
    }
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
        const r = readBody(
          { show },
          o.when,
          model,
          Boolean(channelsOf(o)),
          ir.models,
          orderLines(ir, model, channelsOf(o)),
        );
        if ("problem" in r) throw new OperationError(r.problem, r);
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
