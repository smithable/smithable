// One person's time in the generated app (docs/design/appointments.md §4): the parts of a model
// that `occupies` a scheduled model's time, for its data module (the check in the write's
// transaction, the free times) and its client module (the picker's server function).
import {
  type ActionIR,
  type AuthIR,
  type Condition,
  camel,
  type DeadlineIR,
  type FieldIR,
  kebab,
  type ModelIR,
  type OccupiesIR,
  type SpecIR,
} from "@smithable/core";
import { hasSignIn } from "./auth.js";
import { fits } from "./data/helpers.js";
import { dataKey, HEADER, inert, literal, modelNamed, tableRef } from "./shared.js";

/** What an occupying model's modules need, all read from the spec once. */
export interface Occupying {
  occupies: OccupiesIR;
  /** The scheduled model and the reference to it. */
  resource: ModelIR;
  resourceKey: string;
  startsKey: string;
  /** The record's own key that gives its length: the minutes, or the reference whose field does. */
  lengthKey: string;
  /** The record the length is read from, when it is one reference away ("service.minutes"). */
  lengthTarget?: { model: ModelIR; minutesKey: string };
  /** The minutes a new record gets, when the app fills them in: its form has no length to read. */
  fixedLength?: number;
  /** How the length is read in a transaction from a record `r` (a number or null). */
  lengthOf: (r: string) => string;
}

export function occupying(model: ModelIR, ir: SpecIR): Occupying | undefined {
  const occupies = model.occupies;
  if (!occupies) return undefined;
  const field = (name: string) => model.fields.find((f) => f.name === name) as FieldIR;
  const ref = field(occupies.resource);
  const resource = modelNamed(ir, ref.type.kind === "relation" ? ref.type.model : "");
  const [first = "", second] = occupies.duration.split(".");
  const own = field(first);
  const lengthKey = dataKey(own);
  let lengthOf = (r: string) => `(${r}.${lengthKey} ?? null)`;
  let lengthTarget: Occupying["lengthTarget"];
  if (second !== undefined && own.type.kind === "relation") {
    const target = modelNamed(ir, own.type.model);
    const table = tableRef(target);
    const minutesKey = dataKey(target.fields.find((f) => f.name === second) as FieldIR);
    lengthTarget = { model: target, minutesKey };
    lengthOf = (r: string) =>
      `(${r}.${lengthKey} == null ? null : (tx.select({ n: ${table}.${minutesKey} }).from(${table}).where(eq(${table}.id, ${r}.${lengthKey} as number)).get()?.n ?? null))`;
  }
  return {
    occupies,
    resource,
    resourceKey: dataKey(ref),
    startsKey: dataKey(field(occupies.starts)),
    lengthKey,
    lengthTarget,
    ...(second === undefined && own.byApp && typeof own.default === "number"
      ? { fixedLength: own.default }
      : {}),
    lengthOf,
  };
}

/**
 * What a model whose records are time away (a schedule's `away`) blocks: the models booked in that
 * time, and its own keys for whose it is, its start and its end. Undefined for any other model.
 */
export function timeAway(model: ModelIR, ir: SpecIR) {
  const scheduled = ir.models.find((m) => m.schedule?.away?.model === model.name);
  const away = scheduled?.schedule?.away;
  if (!away) return undefined;
  const field = (name: string) => model.fields.find((f) => f.name === name) as FieldIR;
  return {
    resource: dataKey(field(away.resource)),
    from: field(away.from),
    until: field(away.until),
    booked: ir.models.filter((m) => occupying(m, ir)?.resource === scheduled),
  };
}

/** The drizzle functions the data module's parts use. */
/** gt only reads the days off (`away`); without them it would be imported unused (T2727). */
export const occupiesDrizzle = (away: boolean) => [
  "and",
  "asc",
  "eq",
  ...(away ? ["gt"] : []),
  "gte",
  "inArray",
  "lt",
  "ne",
];

/** The data module's imports for the parts, and for its fields' default times (`moments`). */
export const occupiesImports = (moments: boolean) =>
  `import { app } from "./app";
import { addDays, around, fits as fitsTime, freeTimes, type Schedule, type Taken } from "#/kit/slots";
import { ${moments ? "instantOf, " : ""}wallTime } from "#/kit/zoned";
`;

/** Whether a record `row` holds its time, as code: each field of `while` with one of its values. */
const holdsCode = (o: Occupying) =>
  Object.entries(o.occupies.while ?? {}).map(([k, v]) =>
    typeof v === "boolean"
      ? `Boolean(row.${k}) === ${v}`
      : `${JSON.stringify([v].flat())}.includes(String(row.${k}))`,
  );

/** Module-level helpers in the data module: the schedule, what holds time, what is taken. */
export function occupiesHelpers(
  model: ModelIR,
  ir: SpecIR,
  o: Occupying,
  /** Whether a record of it can come back or be moved with another one (comesBack). */
  back: boolean,
  access: string,
): string {
  const table = tableRef(model);
  const schedule = o.resource.schedule;
  if (!schedule) return "";
  const holds = holdsCode(o);
  const holdsSql = Object.entries(o.occupies.while ?? {}).map((entry) => fits(table, entry, model));
  const target = o.lengthTarget && tableRef(o.lengthTarget.model);
  const booked = target
    ? `tx.select({ starts: ${table}.${o.startsKey}, minutes: ${target}.${o.lengthTarget?.minutesKey} }).from(${table}).innerJoin(${target}, eq(${target}.id, ${table}.${o.lengthKey}))`
    : `tx.select({ starts: ${table}.${o.startsKey}, minutes: ${table}.${o.lengthKey} }).from(${table})`;
  const away = schedule.away;
  const awayModel = away && modelNamed(ir, away.model);
  const key = (m: ModelIR, name: string) =>
    dataKey(m.fields.find((f) => f.name === name) as FieldIR);
  const awayRows =
    away && awayModel
      ? `
  const away = tx.select({ from: ${tableRef(awayModel)}.${key(awayModel, away.from)}, until: ${tableRef(awayModel)}.${key(awayModel, away.until)} }).from(${tableRef(awayModel)}).where(and(eq(${tableRef(awayModel)}.${key(awayModel, away.resource)}, ${o.resourceKey}), lt(${tableRef(awayModel)}.${key(awayModel, away.from)}, until), gt(${tableRef(awayModel)}.${key(awayModel, away.until)}, from)${awayModel.trash ? `, isNull(${tableRef(awayModel)}.deletedAt)` : ""})).all();`
      : "";
  return `
/** The time a ${o.occupies.resource} is booked by (the spec's models.${o.resource.name}.schedule). */
const SCHEDULE: Schedule = ${literal({ hours: schedule.hours, breaks: schedule.breaks, gap: schedule.gap })};

${back ? '/** The same with no closed hours: only what others hold is in the way. */\nconst ANY_TIME: Schedule = { hours: Object.fromEntries(["sun", "mon", "tue", "wed", "thu", "fri", "sat"].map((d) => [d, [[0, 2880]]])), breaks: [], gap: SCHEDULE.gap };\n\n' : ""}/** Whether a record takes its ${o.occupies.resource}'s time${o.occupies.while ? " (while it fits occupies.while)" : ""}. */
const holdsTime = (${holds.length ? "row" : "_row"}: Record<string, unknown>) => ${holds.length ? holds.join(" && ") : "true"};

/** What is taken of a ${o.occupies.resource}'s time between two instants: the records that hold it${away ? ", and time away" : ""}. */
function takenOf(tx: Tx | typeof db, ${o.resourceKey}: number, from: Date, until: Date, except?: number): Taken[] {
  const booked = ${booked}.where(and(eq(${table}.${o.resourceKey}, ${o.resourceKey}), gte(${table}.${o.startsKey}, from), lt(${table}.${o.startsKey}, until)${holdsSql.map((c) => `, ${c}`).join("")}${model.trash ? `, isNull(${table}.deletedAt)` : ""}, except === undefined ? undefined : ne(${table}.id, except))).all();${awayRows}
  return [
    ...booked.map((b) => ({ from: b.starts.getTime(), until: b.starts.getTime() + (b.minutes ?? 0) * 60_000 })),${away ? "\n    ...away.map((a) => ({ from: a.from.getTime(), until: a.until.getTime(), away: true }))," : ""}
  ];
}

/**
 * Refuses a record that would take time its ${o.occupies.resource} does not have: outside the hours, in a
 * break${away ? " or time away" : ""}, or over another booking with the gap after it. The refusal names the
 * next free times that day (docs/design/appointments.md §4).${back ? " One that `was` booked and comes back or is\n * moved with another record keeps its time although the hours are others now, or when it is over." : ""}
 */
function checkTime(tx: Tx, row: Record<string, unknown>, except?: number${back ? ", was = false" : ""}) {
  const resource = row.${o.resourceKey} as number | null | undefined;
  const starts = row.${o.startsKey} == null ? undefined : new Date(row.${o.startsKey} as Date | string | number);
  const minutes = ${o.lengthOf("row")} as number | null;
  if (resource == null || !starts || minutes == null || !holdsTime(row)) return;
${back ? "  if (was && starts.getTime() + minutes * 60_000 <= now().getTime()) return;\n" : ""}  const [from, until] = around(wallTime(starts, app.timeZone).slice(0, 10), app.timeZone);
  const taken = takenOf(tx, resource, from, until, except);
  if (fitsTime(${back ? "was ? ANY_TIME : " : ""}SCHEDULE, starts, minutes, taken, app.timeZone)) return;
  const next = freeTimes(SCHEDULE, wallTime(starts, app.timeZone).slice(0, 10), minutes, taken, app.timeZone).slice(0, 3);
  throw new Conflict(\`not-free:\${next.map((t) => t.toISOString()).join(",")}\`);
}

/** Refuses a start that has passed, but to who may change everyone's: they may note one afterwards. */
function checkPast(viewer: Viewer | null, row: Record<string, unknown>) {
  if (row.${o.startsKey} == null || !holdsTime(row) || allows(${access}.write, viewer)) return;
  if (new Date(row.${o.startsKey} as Date | string | number).getTime() < now().getTime()) throw new Conflict("time-passed");
}
`;
}

/**
 * The references that say where a record of the model takes its place or its time: its capacity's
 * and its schedule's. Empty for a model that takes neither.
 */
export function placeKeys(model: ModelIR, ir: SpecIR): string[] {
  const occ = occupying(model, ir);
  return [
    ...(model.capacity ? [`${model.capacity.per}Id`] : []),
    ...(occ ? [occ.resourceKey] : []),
  ];
}

/** The keys whose change moves a record's time: its resource, start, length and `while` fields. */
export function movingKeys(o: Occupying): string[] {
  return [o.resourceKey, o.startsKey, o.lengthKey, ...Object.keys(o.occupies.while ?? {})];
}

/** The data module's member that answers the picker: a day's free times. */
export function freeTimesMember(
  o: Occupying,
  n: { table: string; data: string },
  resourceData: string,
  lengthData?: string,
): string {
  const table = tableRef(o.resource);
  const target = o.lengthTarget && tableRef(o.lengthTarget.model);
  // The length is the minutes given, or those of the record given (a service), if the viewer may read
  // it. One the app fills in is the booking's own, when one is changed.
  const minutes =
    target && lengthData
      ? `${lengthData}.canRead(viewer, input.length) ? (db.select({ n: ${target}.${o.lengthTarget?.minutesKey} }).from(${target}).where(eq(${target}.id, input.length)).get()?.n ?? null) : null`
      : o.fixedLength === undefined
        ? "input.length"
        : `(own === undefined ? undefined : db.select({ n: ${n.table}.${o.lengthKey} }).from(${n.table}).where(eq(${n.table}.id, own)).get()?.n) ?? input.length`;
  return `  /**
   * A day's free times for the picker: of one ${o.occupies.resource}, or of every one the viewer may read, the
   * first free one in their order taking each time. With \`first\`, the first day from \`date\` that
   * has any, within 60 days. The booking being changed (\`record\`) is not in its own way, for a
   * viewer who may read it: nobody learns another's hour by its number.
   */
  freeTimes(viewer: Viewer | null, input: { resource?: number | null; length: number; date: string; first?: boolean; record?: number }): { date: string; times: { at: string; resource: number }[] } {
    const own = input.record !== undefined && ${n.data}.canRead(viewer, input.record) ? input.record : undefined;
    const minutes = ${minutes};
    const resources =
      input.resource == null
        ? db.select({ id: ${table}.id }).from(${table}).where(${resourceData}.readable(viewer)).orderBy(asc(${table}.id)).all().map((r) => r.id)
        : ${resourceData}.canRead(viewer, input.resource) ? [input.resource] : [];
    for (let day = 0; minutes && day < (input.first ? 60 : 1); day++) {
      const date = addDays(input.date, day);
      const [from, until] = around(date, app.timeZone);
      const free = new Map<number, number>();
      for (const resource of resources)
        for (const at of freeTimes(SCHEDULE, date, minutes, takenOf(db, resource, from, until, own), app.timeZone))
          if (!free.has(at.getTime())) free.set(at.getTime(), resource);
      if (free.size || !input.first)
        return { date, times: [...free].sort((a, b) => a[0] - b[0]).map(([at, resource]) => ({ at: new Date(at).toISOString(), resource })) };
    }
    return { date: input.date, times: [] };
  },
${
  o.resource.schedule?.away
    ? `
  /** How many bookings of a ${o.occupies.resource} lie in a time away, for its form to say before it is saved: none of one the viewer may not read. */
  bookedUnder(viewer: Viewer | null, resource: number, from: Date, until: Date): number {
    if (!${resourceData}.canRead(viewer, resource)) return 0;
    // A booking lasts a day at most, so one from the day before may still reach into it.
    return takenOf(db, resource, new Date(from.getTime() - 86_400_000), until).filter((t) => !t.away && t.until > from.getTime()).length;
  },
`
    : ""
}
`;
}

/** The data module's member a merge's preview asks: how many of the records it moves find their time taken. */
export const overlappingMember = (o: Occupying, table: string, trash: boolean): string => `
  /** How many of these find their time taken once a merge makes these ${o.occupies.resource} records one: those checkPlace refuses. */
  overlapping(resources: number[], ids: number[], tx: Tx | typeof db = db): number {
    return ids.filter((id) => {
      const row = tx.select().from(${table}).where(eq(${table}.id, id)).get();
      if (!row${trash ? " || row.deletedAt" : ""} || !holdsTime(row)) return false;
      const starts = row.${o.startsKey};
      const minutes = ${o.lengthOf("row")} as number | null;
      if (!starts || minutes == null || starts.getTime() + minutes * 60_000 <= now().getTime()) return false;
      const [from, until] = around(wallTime(starts, app.timeZone).slice(0, 10), app.timeZone);
      return !fitsTime(ANY_TIME, starts, minutes, resources.flatMap((r) => takenOf(tx, r, from, until, id)), app.timeZone);
    }).length;
  },
`;

/** "12h" in minutes (validated by core), or 0 without a window. */
const windowMinutes = (text?: string) =>
  text ? Number(text.slice(0, -1)) * ({ m: 1, h: 60, d: 1440 }[text.slice(-1)] ?? 0) : 0;

/**
 * What a model whose `closesChanges` is on asks before its owner moves or releases the time
 * (appointments.md §10), or undefined: the names of its module's functions, and the fields.
 */
export function closing(model: ModelIR, ir: SpecIR, auth: AuthIR | undefined) {
  const o = model.occupies?.closesChanges && auth && hasSignIn(auth) && occupying(model, ir);
  if (!o) return undefined;
  const own = camel(model.name);
  const closed = `${own}Closed`;
  const granted = `${own}Granted`;
  return {
    o,
    closed,
    granted,
    module: `#/generated/${kebab(model.name)}.closes`,
    /** How long before the start it closes, in minutes. */
    minutes: windowMinutes(o.occupies.cancelUntil),
    /** The record's own keys the answer is read from. */
    keys: [...new Set([o.startsKey, ...Object.keys(o.occupies.while ?? {})])],
    /** Whether the viewer is stopped, as code: the rule is theirs as the owner only, and it is late. */
    stops: (rule: string, row: string) => `(!${granted}(${rule}, viewer) && ${closed}(${row}))`,
  };
}
export type Closing = NonNullable<ReturnType<typeof closing>>;

/** A model's capacity when its `closesChanges` is on (booking.md §7): its owner keeps a counted place from `cancelUntil` on. */
export function keepsPlace(model: ModelIR, auth: AuthIR | undefined) {
  const { capacity } = model;
  return capacity?.closesChanges && auth && hasSignIn(auth) ? capacity : undefined;
}

/** How long before its date-time a capacity's deadline is, in milliseconds. */
export const deadlineMs = ({ before }: DeadlineIR): number =>
  before ? before.amount * { minutes: 60_000, hours: 3_600_000, days: 86_400_000 }[before.unit] : 0;

/** As code: whether a rule lets the viewer act on anyone's record, not only as its owner. */
export const byRole = (rule: string): string =>
  `(!!viewer && (!!viewer.system || ${rule}.roles.includes(viewer.role)))`;

/** Whether a model's checkUpdate asks if the change was granted, not only the owner's own. */
export const asksGrant = (model: ModelIR, ir: SpecIR, auth: AuthIR | undefined): boolean =>
  Boolean(closing(model, ir, auth) || keepsPlace(model, auth));

/** `src/generated/<model>.closes.ts`: when a record's time is closed to its owner, for server and pages. */
export function closesModule(model: ModelIR, c: Closing): string {
  const { o } = c;
  const holds = holdsCode(o);
  return `${HEADER}// From ${o.occupies.cancelUntil} before its start, a record that holds its ${o.occupies.resource}'s time is closed to its
// owner (the spec's models.${model.name}.occupies.closesChanges): not moved, released or deleted.
// Roles with a grant of their own go on. The server asks this in each write's transaction; pages
// read the same answer.
import type { Rule } from "#/kit/access";
import { now } from "#/kit/now";

/** Whether a rule lets the viewer act on anyone's record, not only as its owner. */
export function ${c.granted}(rule: Rule, viewer: { role: string; system?: boolean } | null): boolean {
  return viewer !== null && (Boolean(viewer.system) || rule.roles.includes(viewer.role));
}

/** Whether the time a record holds is closed to its owner now, by its stored start. */
export function ${c.closed}(row: { ${c.keys.map((k) => `${k}?: unknown`).join("; ")} }): boolean {
  if (row.${o.startsKey} == null${holds.length ? ` || !(${holds.join(" && ")})` : ""}) return false;
  return now().getTime() >= new Date(row.${o.startsKey} as Date).getTime() - ${c.minutes} * 60_000;
}
`;
}

/** In checkUpdate: the owner's change that moves or releases a closed record's time is refused. */
export const closedChange = (
  c: Closing,
): string => `    // Closed to its owner (appointments.md §10): the time it holds stays as it is; the rest may change.
    if (!granted && ${c.closed}(before)) {
      const after: Record<string, unknown> = { ...before, ...Object.fromEntries(Object.entries(updated).filter(([, v]) => v !== undefined)) };
      const held = (r: Record<string, unknown>) => [
        r.${c.o.resourceKey},
        // To the minute, as the form writes it back.
        r.${c.o.startsKey} == null ? null : Math.floor(new Date(r.${c.o.startsKey} as Date).getTime() / 60_000),
        ${c.o.lengthOf("r")},
      ];
      if (!holdsTime(after) || JSON.stringify(held(after)) !== JSON.stringify(held(before))) throw new Conflict("change-closed");
    }
`;

/** Whether an action sets one of the fields, or a condition's field to anything outside it. */
function setsOutside(action: ActionIR, fields: (string | undefined)[], held?: Condition): boolean {
  if (action.custom) return false;
  return (action.set ?? []).some((v) => {
    const wanted = held?.[v.field];
    if (wanted === undefined) return fields.includes(v.field);
    return !("value" in v) || ![wanted].flat().some((w) => w === v.value);
  });
}

/** Whether an action may move or release the time: it sets the resource, start or length, or takes a `while` field out of it. */
export function actionCloses(action: ActionIR, model: ModelIR): boolean {
  const o = model.occupies;
  return Boolean(
    o && setsOutside(action, [o.resource, o.starts, o.duration.split(".")[0]], o.while),
  );
}

/** Whether an action may give up a counted place: it sets the reference, or takes a `where` field out of the count. */
export function actionGivesUp(action: ActionIR, model: ModelIR): boolean {
  const c = model.capacity;
  return Boolean(c && setsOutside(action, [c.per], c.where));
}

/**
 * The data module's members for the owner's Cancel (appointments.md §4): whether the viewer may
 * cancel a record now, and the cancel itself, which sets the `while` field to the value outside it.
 */
export function cancelMembers(
  o: Occupying,
  model: ModelIR,
  n: { table: string; data: string; values: string; label: string },
  /** Whose `row` is, as a user id (ownerOf): for an address, the viewer when it is theirs. */
  owner: string,
  closes?: Closing,
): string {
  const cancel = o.occupies.cancel;
  if (!cancel) return "";
  const label = inert(n.label.toLowerCase());
  return `  /** Whether the viewer may cancel this ${label} themselves now: their own, holding time, ${o.occupies.cancelUntil ? `more than ${o.occupies.cancelUntil} before its start` : "before its start"}. */
  cancelState(viewer: Viewer | null, id: number): { can: boolean; late: boolean } | null {
    if (!viewer) return null;
    const row = db.select().from(${n.table}).where(and(eq(${n.table}.id, id), ${n.data}.readable(viewer))).get();
    if (!row || ${owner} !== viewer.id || !holdsTime(row)) return null;
    ${
      closes
        ? `const late = ${closes.closed}(row);
    return { can: !late, late };`
        : `const closes = row.${o.startsKey}.getTime() - ${windowMinutes(o.occupies.cancelUntil)} * 60_000;
    return { can: Date.now() < closes, late: Date.now() >= closes };`
    }
  },

  /** Cancels the viewer's own ${label} while they may: ${model.name}.${cancel.field} becomes ${cancel.to}. */
  async cancelOwn(viewer: Viewer | null, id: number) {
    ${
      closes
        ? `const state = ${n.data}.cancelState(viewer, id);
    if (state?.late) throw new Conflict("change-closed");
    if (!state?.can) throw new AccessDenied(viewer !== null);`
        : `if (!${n.data}.cancelState(viewer, id)?.can) throw new AccessDenied(viewer !== null);`
    }
    return ${n.data}.update(viewer, id, { ${cancel.field}: ${JSON.stringify(cancel.to)} }, "cancelled");
  },

`;
}

/** A booking length the generated tests use: it fits any span of half an hour. */
export const TEST_MINUTES = 30;

/**
 * A wall time in the week of Monday 12 January 2099 that a booking of TEST_MINUTES fits, the first
 * in the schedule's hours outside its breaks: the generated tests book it. Far ahead, since a time
 * that has passed is refused, closes to its owner, and is not asked for when it comes back.
 * `later` gives the same time a week on, for a second booking of the same record's time.
 */
export function testStart(model: ModelIR, ir: SpecIR, later = false): string | undefined {
  const o = occupying(model, ir);
  const schedule = o?.resource.schedule;
  if (!schedule) return undefined;
  const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
  for (const [i, day] of days.entries())
    for (const [opens, closes] of schedule.hours[day] ?? [])
      for (let m = opens; m + TEST_MINUTES <= closes; m += 15)
        if (!schedule.breaks.some(([a, b]) => m < b && m + TEST_MINUTES > a))
          return `2099-01-${String((later ? 19 : 12) + i).padStart(2, "0")}T${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  return undefined;
}

/** Whether a field is the length some model's bookings take: its tests give it TEST_MINUTES. */
export function isTestLength(field: FieldIR, model: ModelIR, ir: SpecIR): boolean {
  return ir.models.some((m) => {
    const o = occupying(m, ir);
    if (!o) return false;
    if (o.lengthTarget)
      return o.lengthTarget.model === model && o.lengthTarget.minutesKey === dataKey(field);
    return m === model && o.lengthKey === dataKey(field);
  });
}
