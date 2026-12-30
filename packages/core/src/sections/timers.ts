import type { ParsedNode } from "yaml";
import { runnerIn } from "../access.js";
import {
  belonging,
  conditionArgs,
  followRenamed,
  isNone,
  lostValues,
  PLAIN_SAID,
  readCondition,
  type Said,
} from "../condition.js";
import { checkKeys, type Entry, mapEntries, type ParseContext, readString } from "../context.js";
import type { YamlValue } from "../edit.js";
import {
  type ActionIR,
  type Condition,
  type ModelIR,
  TIMER_EVERY,
  type TimerEvery,
  type TimerIR,
  type TimerScheduleIR,
} from "../ir.js";
import { article, capitalize, humanize, listed, several } from "../naming.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../operation.js";
import { called, missingName, noSuch, taken } from "../plain.js";
import type { SpecSection } from "../section.js";
import { didYouMean } from "../suggest.js";
import { FIELD_NAME_PATTERN, nameRule } from "./names.js";

/**
 * Timers (docs/design/timed-actions.md): an event the app raises itself at a time, on a clock or
 * relative to a date-time of a record, running an action over the records the time has come for.
 * Delivery is `outgoing`'s, whose `when` names a timer as it names an action.
 */

/** `1 day before session.startsAt`, `publishAt`: an offset and a field path. */
const RECORD_AT =
  /^(?:(\d+)\s+(minute|minutes|hour|hours|day|days)\s+(before|after)\s+)?([a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)?)$/;
const CLOCK_AT = /^([01]\d|2[0-3]):([0-5]\d)$/;
/** One cron field: *, a number, a range, any of those with /step, and lists of them. */
const CRON_FIELD = /^(\*|\d+(?:-\d+)?)(?:\/\d+)?(?:,(\*|\d+(?:-\d+)?)(?:\/\d+)?)*$/;
const CRON_RANGES: [string, number, number][] = [
  ["minute", 0, 59],
  ["hour", 0, 23],
  ["day of the month", 1, 31],
  ["month", 1, 12],
  ["weekday", 0, 7],
];

const isDate = (f: ModelIR["fields"][number]) =>
  f.type.kind === "scalar" && (f.type.name === "date" || f.type.name === "datetime");

/**
 * The field a date path names, or why it cannot: a stored date or date-time of `model`, or one
 * reference away (`session.startsAt`). For a record timer's `at` and a list mail's `when`;
 * `what` names the asker in the message ("a timer").
 */
export function resolveDatePath(
  path: string[],
  model: ModelIR,
  models: ModelIR[],
  what = "a timer",
): { ok: true } | { ok: false; problem: string; hint?: string } {
  const [first = "", second] = path;
  const field = model.fields.find((f) => f.name === first);
  if (!field)
    return {
      ok: false,
      problem: `${model.name} has no field named "${first}".`,
      hint: didYouMean(
        first,
        model.fields.filter((f) => isDate(f) || f.type.kind === "relation").map((f) => f.name),
      ),
    };
  if (second === undefined) {
    if (!isDate(field))
      return { ok: false, problem: `${model.name}.${first} is not a date or a date-time.` };
    if (field.formula)
      return {
        ok: false,
        problem: `${model.name}.${first} is computed; ${what} needs a stored date.`,
      };
    return { ok: true };
  }
  if (field.type.kind !== "relation" || field.type.many)
    return {
      ok: false,
      problem: `${model.name}.${first} does not refer to one record, so "${first}.${second}" names nothing.`,
    };
  const other = models.find((m) => m.name === (field.type as { model: string }).model);
  const target = other?.fields.find((f) => f.name === second);
  if (!other || !target)
    return {
      ok: false,
      problem: `${other?.name ?? first} has no field named "${second}".`,
      hint: other
        ? didYouMean(
            second,
            other.fields.filter(isDate).map((f) => f.name),
          )
        : undefined,
    };
  if (!isDate(target) || target.formula)
    return {
      ok: false,
      problem: `${other.name}.${second} is not a stored date or date-time.`,
    };
  return { ok: true };
}

/** Checks a cron expression field by field; a problem in words, or nothing. */
export function cronProblem(cron: string): string | undefined {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5)
    return `a cron expression has five fields (minute, hour, day of the month, month, weekday); "${cron}" has ${fields.length}.`;
  for (const [i, text] of fields.entries()) {
    const [name = "", min = 0, max = 0] = CRON_RANGES[i] ?? [];
    if (/[A-Za-z]/.test(text))
      return `the ${name} field "${text}" names a day or a month; cron takes numbers, and "every" takes the words.`;
    if (!CRON_FIELD.test(text))
      return `the ${name} field "${text}" is not *, a number, a range (1-5), a step (*/15) or a list of them.`;
    for (const n of text.match(/\d+/g) ?? []) {
      const value = Number(n);
      if (text.includes(`/${n}`) && text.indexOf(`/${n}`) >= 0 && !text.includes(`${n}-`)) {
        // A step: at least 1.
        if (value < 1) return `the ${name} field "${text}" steps by 0.`;
        continue;
      }
      if (value < min || value > max)
        return `the ${name} field "${text}" is outside ${min}–${max}.`;
    }
  }
  return undefined;
}

function readTimer(
  ctx: ParseContext,
  name: string,
  keyNode: ParsedNode,
  node: ParsedNode | null,
  models: ModelIR[],
  actions: ActionIR[],
): TimerIR | undefined {
  const where = `timer "${name}"`;
  const plain = (message: string) => ({
    message: `The timer ${called(name)} ${message}`,
    path: ["timers", name],
  });
  const known = checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, {
    allowed: ["on", "at", "every", "cron", "where", "run"],
  });
  const byKey = new Map<string, Entry>(known.map((e) => [e.key, e]));
  const text = (key: string) => {
    const entry = byKey.get(key);
    return entry ? readString(ctx, entry.value, `"${key}" of ${where}`) : undefined;
  };
  const at = (key: string) => byKey.get(key)?.value ?? keyNode;
  const on = text("on");
  const model = on === undefined ? undefined : models.find((m) => m.name === on);
  if (on !== undefined && !model) {
    ctx.error(
      at("on"),
      "unknown-model",
      `There is no model named "${on}".`,
      ...missingName(
        "model",
        on,
        models.map((m) => m.name),
      ),
    );
    return undefined;
  }
  if (model) ctx.reference("model", model.name, at("on"));
  // Exactly one form: every with a clock time, cron, or at with a date of the record.
  const forms = ["every", "cron"].filter((k) => byKey.has(k));
  if (!byKey.has("every") && byKey.has("at")) forms.push("at");
  if (forms.length !== 1) {
    ctx.error(
      keyNode,
      "invalid-timer",
      `${capitalize(where)} is on a clock ("every: day" with "at: 08:00", or "cron"), or at a date of its records ("on: Booking" with "at: 1 day before session.startsAt"): one of the three${forms.length ? `, not ${forms.join(" and ")}` : ""}.`,
      undefined,
      plain(
        "needs one way to choose when it runs: a time of day, a schedule, or a date from its records.",
      ),
    );
    return undefined;
  }
  let schedule: TimerScheduleIR | undefined;
  if (forms[0] === "cron") {
    const cron = text("cron");
    if (cron === undefined) return undefined;
    const problem = cronProblem(cron);
    if (problem) {
      ctx.error(
        at("cron"),
        "invalid-timer",
        `${capitalize(where)}: ${problem}`,
        undefined,
        plain("has an invalid schedule; choose when it should run using valid days and times."),
      );
      return undefined;
    }
    if (byKey.has("at"))
      ctx.error(
        at("at"),
        "invalid-key",
        `${capitalize(where)} has "cron", which says the time; "at" goes with "every".`,
      );
    schedule = { kind: "cron", cron: cron.trim().split(/\s+/).join(" ") };
  } else if (forms[0] === "every") {
    const every = text("every");
    const clock = text("at");
    if (every === undefined) return undefined;
    if (!(TIMER_EVERY as readonly string[]).includes(every)) {
      ctx.error(
        at("every"),
        "invalid-timer",
        `${capitalize(where)}: "every" is ${listed(TIMER_EVERY, "or")}; "${every}" is none of them.`,
        didYouMean(every, [...TIMER_EVERY]),
        plain("has an unsupported repeat interval; choose how often it should run."),
      );
      return undefined;
    }
    if (clock === undefined) {
      if (!byKey.has("at"))
        ctx.error(
          keyNode,
          "missing-key",
          `${capitalize(where)} runs every ${every}, so it needs "at": a clock time like "08:00".`,
          undefined,
          plain(
            "needs a time of day for its repeating schedule; choose a time in the app's time zone.",
          ),
        );
      return undefined;
    }
    if (!CLOCK_AT.test(clock)) {
      ctx.error(
        at("at"),
        "invalid-timer",
        `${capitalize(where)}: "at" with "every" is a clock time like "08:00" (the app's time zone); "${clock}" is not.`,
        undefined,
        plain("has an invalid time of day; choose a valid hour and minute in the app's time zone."),
      );
      return undefined;
    }
    schedule = { kind: "every", every: every as TimerEvery, at: clock };
  } else {
    const spec = text("at");
    if (spec === undefined) return undefined;
    if (!model) {
      ctx.error(
        keyNode,
        "missing-key",
        `${capitalize(where)} is at a date of a record, so it needs "on": the model whose records it runs for.`,
        undefined,
        plain(
          "needs a kind of record to get its date from; choose which records it should run for.",
        ),
      );
      return undefined;
    }
    const m = RECORD_AT.exec(spec.trim());
    if (!m) {
      ctx.error(
        at("at"),
        "invalid-timer",
        `${capitalize(where)}: "at" is a date field of ${model.name} (or one reference away, like session.startsAt), alone or after an offset: "<number> minutes|hours|days before|after <field>"; "${spec}" is neither.`,
        undefined,
        plain(
          "needs a stored date from its records; choose a date, optionally with an amount of time before or after it.",
        ),
      );
      return undefined;
    }
    const [, amount, unit, direction, pathText = ""] = m;
    const path = pathText.split(".");
    const resolved = resolveDatePath(path, model, models);
    if (!resolved.ok) {
      ctx.error(
        at("at"),
        "invalid-timer",
        `${capitalize(where)}: ${resolved.problem}`,
        resolved.hint,
        plain(
          "cannot use the selected value as its date; choose a stored date or date and time from its records or one related record.",
        ),
      );
      return undefined;
    }
    if (amount !== undefined && Number(amount) < 1) {
      ctx.error(
        at("at"),
        "invalid-timer",
        `${capitalize(where)}: the offset is a whole number above 0.`,
        undefined,
        plain(
          "needs a positive amount of time before or after its date; choose at least one minute, hour, or day.",
        ),
      );
      return undefined;
    }
    schedule = {
      kind: "record",
      path,
      ...(amount !== undefined && unit && direction
        ? {
            offset: {
              amount: Number(amount),
              unit: unit.replace(/s$/, "") as "minute" | "hour" | "day",
              direction: direction as "before" | "after",
            },
          }
        : {}),
    };
  }
  const timer: TimerIR = { name, schedule, ...(model ? { on: model.name } : {}) };
  const whereEntry = byKey.get("where");
  if (whereEntry) {
    if (!model)
      ctx.error(
        whereEntry.keyNode,
        "invalid-key",
        `${capitalize(where)} has no "on", so there are no records for "where" to choose among.`,
      );
    else {
      const condition = readCondition(ctx, whereEntry.value, `"where" of ${where}`, model);
      if (condition && Object.keys(condition).length) timer.where = condition;
    }
  }
  const run = text("run");
  if (run !== undefined) {
    const action = actions.find((a) => a.name === run);
    if (!action) {
      ctx.error(
        at("run"),
        "unknown-action",
        `There is no action named "${run}".`,
        ...missingName(
          "action",
          run,
          actions.map((a) => a.name),
        ),
      );
      return undefined;
    }
    ctx.reference("action", action.name, at("run"));
    if (!action.custom && (action.merge || action.split)) {
      ctx.error(
        at("run"),
        "invalid-timer",
        action.merge
          ? `${capitalize(where)} runs "${run}", a merge: a person picks the two records and which stays, so no timer runs it.`
          : `${capitalize(where)} runs "${run}", a split: a person picks the records that go to the new one, so no timer runs it.`,
        undefined,
        plain(
          `cannot run ${called(run)}, because ${action.merge ? "combining" : "dividing"} records needs a person to choose them; choose an action that can run on its own.`,
        ),
      );
      return undefined;
    }
    // A timer runs as the app, for nobody in particular: a condition on the person signed in
    // (ME(), not ME()) would hold for everyone or no one.
    if (
      !action.custom &&
      Object.values(action.when ?? {}).some((w) => w === "ME()" || w === "not ME()")
    ) {
      ctx.error(
        at("run"),
        "invalid-timer",
        `${capitalize(where)} runs "${run}", whose condition names the person signed in (ME()); a timer runs as the app, for nobody in particular. Run an action whose condition names no person.`,
        undefined,
        plain(
          `cannot run ${called(run)}, because it depends on who is signed in; choose an action that does not need a signed-in person.`,
        ),
      );
      return undefined;
    }
    // What it sets to ME() is nobody then: said, since the rest of the action still holds. Whose
    // record it is after takes a person, and without one the run is refused.
    const nobody = runnerIn(action)?.sets ?? [];
    const owner = model?.ownedBy;
    const refused = !action.custom && action.set.some((v) => "me" in v && v.field === owner);
    if (nobody.length)
      ctx.warning(
        at("run"),
        "timer-no-person",
        `${capitalize(where)} runs "${run}", which puts ME() in ${nobody.join(" and ")}; a timer runs as the app, for nobody in particular, so ${refused ? `the run is refused: ${owner} says whose record it is` : `${nobody.length === 1 ? "it is" : "they are"} left empty`}.`,
        "Run an action of its own, which names no person.",
      );
    if (action.custom) {
      if (model) {
        ctx.error(
          at("run"),
          "invalid-timer",
          `${capitalize(where)} runs the custom action "${run}", which runs once with no record, so it takes no "on"; a standard action of ${model.name} runs for each record.`,
          undefined,
          plain(
            `runs ${called(run)} once without a record; remove the selected kind of record or choose an action for those records.`,
          ),
        );
        return undefined;
      }
      const needs = action.input.filter((f) => f.required).map((f) => f.name);
      if (needs.length) {
        ctx.error(
          at("run"),
          "invalid-timer",
          `${capitalize(where)} runs "${run}", which cannot run without its ${needs.map((n) => `"${n}"`).join(" and ")}; a timer has nobody to ask. Let it run a custom action that requires no input.`,
          undefined,
          plain(
            `cannot run ${called(run)}, because it asks for something first and a timer has nobody to ask; choose an action that needs no input.`,
          ),
        );
        return undefined;
      }
    } else if (!model) {
      ctx.error(
        at("run"),
        "invalid-timer",
        `${capitalize(where)} runs "${run}", a standard action of ${action.on}: give it "on: ${action.on}".`,
        undefined,
        plain(
          `runs ${called(run)} for ${called(action.on)} records; choose that kind of record for the timer.`,
        ),
      );
      return undefined;
    } else if (action.on !== model.name) {
      ctx.error(
        at("run"),
        "invalid-timer",
        `${capitalize(where)} runs "${run}", which is an action of ${action.on}, not of ${model.name}.`,
        undefined,
        plain(
          `runs ${called(run)} for ${called(action.on)} records; choose that kind of record or an action for the selected records.`,
        ),
      );
      return undefined;
    }
    timer.run = run;
  }
  // With neither "on" nor "run", the timer only raises its event: on a clock, for a list mail
  // (docs/design/reports.md §2.2); at a record's date, for an outgoing entry.
  return timer;
}

const ORDINALS = ["", "1st", "2nd", "3rd"];
const ordinal = (n: number) =>
  ORDINALS[n] ??
  (n % 10 === 1 && n !== 11
    ? `${n}st`
    : n % 10 === 2 && n !== 12
      ? `${n}nd`
      : n % 10 === 3 && n !== 13
        ? `${n}rd`
        : `${n}th`);
const MONTHS = [
  "",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

/** A cron expression in words where it is plain; the expression itself otherwise. */
export function cronText(cron: string): string {
  const [minute = "", hour = "", dom = "", month = "", dow = ""] = cron.split(" ");
  const plain = /^\d+$/;
  if (
    plain.test(minute) &&
    /^\d+(,\d+)*$/.test(hour) &&
    (plain.test(dom) || dom === "*") &&
    (plain.test(month) || month === "*") &&
    (plain.test(dow) || dow === "*")
  ) {
    const time = listed(
      hour.split(",").map((h) => `${h.padStart(2, "0")}:${minute.padStart(2, "0")}`),
    );
    const day = plain.test(dom) ? ` on the ${ordinal(Number(dom))}` : "";
    const when = plain.test(month)
      ? ` of ${MONTHS[Number(month)]}`
      : plain.test(dom)
        ? " of every month"
        : "";
    const weekday = plain.test(dow) ? ` on ${WEEKDAYS[Number(dow)]}s` : "";
    return `at ${time}${day}${when}${weekday}${!day && !weekday ? " every day" : ""}`;
  }
  return `on the schedule "${cron}"`;
}

const EVERY_WORDS: Record<TimerEvery, string> = {
  day: "every day",
  weekday: "every weekday",
  week: "every week, on its first day",
  month: "every month, on its first day",
  monday: "every Monday",
  tuesday: "every Tuesday",
  wednesday: "every Wednesday",
  thursday: "every Thursday",
  friday: "every Friday",
  saturday: "every Saturday",
  sunday: "every Sunday",
};

/**
 * A timer in one sentence: "A day before a booking's session's starts at, where status is
 * confirmed: runs “Remind”." The model's word comes from `label` when the summary has the
 * content file's labels.
 */
/** A clock schedule in words, lowercase: "every day at 06:30", "at 06:00 on the 25th of every month". */
export function clockText(s: Exclude<TimerScheduleIR, { kind: "record" }>): string {
  return s.kind === "every" ? `${EVERY_WORDS[s.every]} at ${s.at}` : cronText(s.cron);
}

export function timerText(
  t: TimerIR,
  label?: (model: string) => string,
  said: Said = PLAIN_SAID,
): string {
  const one = (label ?? ((m: string) => humanize(m).toLowerCase()))(t.on ?? "");
  const many = t.on ? several(one) : "";
  const s = t.schedule;
  let when: string;
  if (s.kind === "record") when = recordTime(t, label, said);
  else when = `${capitalize(clockText(s))}${t.on ? `, for every ${one}` : ""}`;
  const only = t.where ? `, where ${said.condition(t.on ?? "", t.where)}` : "";
  const does = t.run
    ? `runs “${humanize(t.run)}”${t.on && s.kind !== "record" ? ` on each of the ${many}` : ""}`
    : "a moment that messages or custom code can act on";
  return `${when}${only}: ${does}.`;
}

/** "A day before a booking's session starts": when a timer on a record's date comes. */
export function recordTime(
  t: TimerIR,
  label?: (model: string) => string,
  said: Said = PLAIN_SAID,
): string {
  const s = t.schedule;
  if (s.kind !== "record") return "";
  const one = (label ?? ((m: string) => humanize(m).toLowerCase()))(t.on ?? "");
  const field = said.field(t.on ?? "", s.path);
  // A field named by what happens then: "a session starts", not "a session's starts at".
  const happens = /^(.*)'s (starts|ends|begins|opens|closes)( at| on)?$/.exec(field);
  const own = /^(starts|ends|begins|opens|closes)( at| on)?$/.exec(field);
  // A quoted label takes no "'s", so it is said as what belongs to what.
  const quoted = `${one}${field}`.includes("“");
  const time =
    happens && !quoted
      ? `${article(one)}'s ${happens[1]} ${happens[2]}`
      : own
        ? `${article(one)} ${own[1]}`
        : belonging(one, said.thing?.(t.on ?? "", s.path) ?? field);
  if (!s.offset) return (happens && !quoted) || own ? `When ${time}` : `When ${time} comes`;
  const { amount, unit, direction } = s.offset;
  const n = amount === 1 ? (unit === "hour" ? "An" : "A") : String(amount);
  return `${n} ${unit}${amount === 1 ? "" : "s"} ${direction} ${time}`;
}

/** The YAML a timer's arguments write. */
function timerValue(args: {
  on?: string;
  at?: string;
  every?: string;
  cron?: string;
  where?: Record<string, string | boolean | string[]>;
  run?: string;
}): Record<string, YamlValue> {
  const condition =
    args.where && Object.keys(args.where).length ? conditionArgs(args.where) : undefined;
  return {
    ...(args.on ? { on: args.on } : {}),
    ...(args.every ? { every: args.every } : {}),
    ...(args.at ? { at: args.at } : {}),
    ...(args.cron ? { cron: args.cron } : {}),
    ...(condition ? { where: condition } : {}),
    ...(args.run ? { run: args.run } : {}),
  };
}

const TIMER_ARGS = {
  on: refTo(
    { ref: "model", label: "Records" },
    {
      description:
        "The model whose records it runs for; a clock timer running a custom action has none.",
    },
  ),
  at: {
    type: "string",
    description:
      'With "on": a date field of the records, alone or after an offset ("1 day before session.startsAt"); with "every": a clock time ("08:00").',
  },
  every: {
    type: "string",
    enum: [...TIMER_EVERY],
    description: "A clock timer: day, weekday, week, month or a weekday's name, with at.",
  },
  cron: {
    type: "string",
    description: 'A five-field cron expression ("0 6 25 * *"), for what every cannot say.',
  },
  where: {
    type: "object",
    description: 'Only records with these values, e.g. { "status": "confirmed" }.',
  },
  run: {
    type: "string",
    description:
      "The action it runs: a standard action of the records' model, or a custom one (once).",
  },
} as const;

type TimerArgs = {
  name: string;
  on?: string;
  at?: string;
  every?: string;
  cron?: string;
  where?: Record<string, string | boolean | string[]>;
  run?: string;
};

const addTimer: Operation<TimerArgs> = {
  name: "addTimer",
  summary:
    "Add a timer: an event the app raises at a time, on a clock (every day at 08:00, or cron) or relative to a date of a record (1 day before session.startsAt), running an action over the records it is due for; outgoing may listen to it.",
  sets: [
    "smithable.yml:timers.*",
    "smithable.yml:timers.*.on",
    "smithable.yml:timers.*.at",
    "smithable.yml:timers.*.every",
    "smithable.yml:timers.*.cron",
    "smithable.yml:timers.*.where",
    "smithable.yml:timers.*.run",
  ],
  schema: {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: {
      name: { type: "string", description: "The timer's name, e.g. remind." },
      ...TIMER_ARGS,
    },
  },
  positional: ["name"],
  describe: ({ name }) => `Add the timer ${name}`,
  destructive: () => false,
  apply({ spec }, { name, ...args }, ir) {
    if (!FIELD_NAME_PATTERN.test(name)) throw new OperationError(nameRule("timer", name));
    if (ir.timers.some((t) => t.name === name))
      throw taken("timer", name, `There is already a timer named "${name}".`);
    const value = timerValue(args);
    if (!("every" in value) && !("cron" in value) && !("at" in value))
      throw new OperationError(
        'Say when: "every" with "at", "cron", or "at" a date of the records ("on").',
      );
    if (spec.has(["timers"])) spec.add(["timers"], name, value);
    else spec.add([], "timers", { [name]: value });
    return [];
  },
};

const setTimer: Operation<TimerArgs> = {
  name: "setTimer",
  sets: [
    "smithable.yml:timers.*.on",
    "smithable.yml:timers.*.at",
    "smithable.yml:timers.*.every",
    "smithable.yml:timers.*.cron",
    "smithable.yml:timers.*.run",
    "smithable.yml:timers.*.where",
  ],
  summary:
    'Change a timer: its records, time, condition or action. "none" takes a key away (where, run, on); a new time form replaces the old.',
  schema: {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: {
      name: refTo({ ref: "timer", label: "Timer" }),
      ...TIMER_ARGS,
    },
  },
  positional: ["name"],
  describe: ({ name }) => `Change the timer ${name}`,
  destructive: () => false,
  apply({ spec }, { name, ...args }, ir) {
    const timer = ir.timers.find((t) => t.name === name);
    if (!timer) throw noSuch("timer", name, ir);
    // Changing a clock's frequency keeps its time; a different mode has no clock time to keep.
    if (args.every && args.every !== "none" && args.at === undefined) {
      if (timer.schedule.kind !== "every")
        throw new OperationError('Say "at" with "every" when changing to a time of day.');
      args.at = timer.schedule.at;
    }
    const path = ["timers", name];
    const given = Object.entries(args).filter(([, v]) => v !== undefined);
    if (!given.length)
      throw new OperationError("Say what to change: on, at, every, cron, where or run.");
    // Keep the timer's mapping alive while changing its form. Removing its last key first
    // would leave no mapping in block style to write the new values into.
    let removeKeys: string[] = [];
    if ((args.cron && args.cron !== "none") || (args.every && args.every !== "none")) {
      removeKeys = ["at", "every", "cron"].filter(
        (key) => args[key as keyof typeof args] === undefined,
      );
    } else if (args.at && args.at !== "none") {
      if (timer.schedule.kind === "cron") removeKeys = ["cron"];
      else if (timer.schedule.kind === "every" && !CLOCK_AT.test(args.at)) removeKeys = ["every"];
    }
    for (const [key, raw] of given) {
      const value = key === "where" ? (raw as TimerArgs["where"]) : (raw as string);
      if (isNone(value)) {
        removeKeys.push(key);
        continue;
      }
      const written =
        key === "where"
          ? conditionArgs(value as Record<string, string | boolean | string[]>)
          : value;
      spec.put([...path, key], written as YamlValue);
    }
    for (const key of removeKeys) if (spec.has([...path, key])) spec.remove([...path, key]);
    return [];
  },
};

const removeTimer: Operation<{ name: string }> = {
  name: "removeTimer",
  sets: ["smithable.yml:timers.*"],
  summary: "Remove a timer. An outgoing entry that listens to it is removed first.",
  schema: {
    type: "object",
    required: ["name"],
    additionalProperties: false,
    properties: { name: refTo({ ref: "timer", label: "Timer" }) },
  },
  positional: ["name"],
  describe: ({ name }) => `Remove the timer ${name}`,
  destructive: () => true,
  apply({ spec }, { name }, ir) {
    if (!ir.timers.some((t) => t.name === name)) throw noSuch("timer", name, ir);
    const listening = ir.outgoing.filter((o) => "timer" in o.when && o.when.timer === name);
    if (listening.length)
      throw new OperationError(
        `${listening.map((o) => `"${o.name}"`).join(" and ")} under outgoing ${listening.length > 1 ? "listen" : "listens"} to the timer "${name}"; remove ${listening.length > 1 ? "them" : "it"} first.`,
      );
    spec.removeAndPrune(["timers", name], 0);
    return [];
  },
};

export const timerOperations: AnyOperation[] = [addTimer, setTimer, removeTimer];

/** A record timer's `at`, written back after a field's rename. */
function atText(s: Extract<TimerScheduleIR, { kind: "record" }>): string {
  const field = s.path.join(".");
  if (!s.offset) return field;
  const { amount, unit, direction } = s.offset;
  return `${amount} ${unit}${amount === 1 ? "" : "s"} ${direction} ${field}`;
}

export const timersSection: SpecSection<"timers"> = {
  key: "timers",
  required: false,
  operations: timerOperations,
  schema: {
    type: "object",
    description:
      "What the app does on a clock: an event raised at a time, on a schedule or relative to a date of a record, running an action over the records it is due for; outgoing may listen to it.",
    propertyNames: { pattern: FIELD_NAME_PATTERN.source },
    additionalProperties: {
      type: "object",
      additionalProperties: false,
      properties: {
        on: { type: "string", description: "The model whose records the timer runs for." },
        at: {
          type: "string",
          description:
            'With "on": a date field of the records, alone or after an offset ("1 day before session.startsAt", "7 days after dueOn"); with "every": a clock time ("08:00") in the app\'s time zone.',
        },
        every: {
          enum: [...TIMER_EVERY],
          description:
            "A clock timer: day, weekday, week, month (the first day of theirs) or a weekday's name; with at.",
        },
        cron: {
          type: "string",
          description:
            "A five-field cron expression (minute, hour, day of the month, month, weekday), for what every cannot say; the app's time zone.",
        },
        where: {
          type: "object",
          description: "Only records with these values, e.g. { status: confirmed }.",
        },
        run: {
          type: "string",
          description:
            "The action it runs: a standard action of the records' model (for each record), or a custom action (once).",
        },
      },
    },
  },
  parse(ctx, node, parsed) {
    if (node === undefined) return [];
    const models = parsed.models ?? [];
    const actions = parsed.actions ?? [];
    const timers: TimerIR[] = [];
    for (const { key, keyNode, value } of mapEntries(ctx, node, `"timers"`) ?? []) {
      if (!FIELD_NAME_PATTERN.test(key)) {
        ctx.error(keyNode, "invalid-name", nameRule("timer", key));
        continue;
      }
      const timer = readTimer(ctx, key, keyNode, value, models, actions);
      if (timer) {
        timers.push(timer);
        ctx.mark(`timer:${key}`, keyNode);
      }
    }
    return timers;
  },
  follow(spec, effect, ir) {
    for (const t of ir.timers) {
      const at = ["timers", t.name];
      if (effect.kind === "remove-action" && t.run === effect.action)
        return {
          refusal: `The timer "${t.name}" runs the action "${effect.action}"; remove or change the timer first.`,
        };
      if (
        effect.kind === "change-field" &&
        t.on === effect.model &&
        t.where?.[effect.field] !== undefined
      ) {
        const now = followRenamed(
          spec,
          [...at, "where", effect.field],
          t.where[effect.field] as Condition[string],
          effect.renamed ?? {},
        );
        if (lostValues(now, effect.choices).length)
          return {
            refusal: `The timer "${t.name}" runs only where ${effect.field} has a value it no longer has; change its "where" first.`,
          };
      }
      if (effect.kind !== "rename-field" && effect.kind !== "remove-field") continue;
      const from = effect.kind === "rename-field" ? effect.from : effect.field;
      // The date the timer is at: the record's own field, or the referenced record's.
      const s = t.schedule;
      let names = false;
      if (s.kind === "record" && t.on) {
        const ref = ir.models
          .find((m) => m.name === t.on)
          ?.fields.find((f) => f.name === s.path[0]);
        const refModel = ref?.type.kind === "relation" ? ref.type.model : undefined;
        const own = t.on === effect.model && s.path[0] === from;
        const far = s.path.length === 2 && refModel === effect.model && s.path[1] === from;
        names = own || far;
        if (names && effect.kind === "rename-field") {
          const path = own ? [effect.to, ...s.path.slice(1)] : [s.path[0] as string, effect.to];
          spec.set([...at, "at"], atText({ ...s, path }));
        }
      }
      const inWhere = t.on === effect.model && t.where?.[from] !== undefined;
      if (effect.kind === "remove-field" && (names || inWhere))
        return {
          refusal: `The timer "${t.name}" uses ${effect.model}.${from}; change or remove the timer first.`,
        };
      if (effect.kind === "rename-field" && inWhere)
        spec.renameKey([...at, "where", from], effect.to);
    }
    return undefined;
  },
};
