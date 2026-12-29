// The app's paid.guard.server.ts: who may change what a record was paid for, once it is paid
// (docs/design/payments.md §4.8). Asked wherever a record, or a list its amount adds up, is written.

import {
  type AuthIR,
  camel,
  type FieldIR,
  kebab,
  type ModelIR,
  modelAccess,
  type SpecIR,
} from "@smithable/core";
import { hasSignIn } from "../auth.js";
import { fieldsRead, listedModel, listsRead } from "../formulas.js";
import { addressOwned, ownerKey } from "../owners.js";
import { dataKey, HEADER, literal, SCHEMA_IMPORT, tableRef } from "../shared.js";

/** A list that a paid record's amount adds up: the reference its records have, and what is read of them. */
interface Counted {
  parent: ModelIR;
  child: ModelIR;
  back: FieldIR;
  /** The list its parent is counted in; none where the parent is itself what is paid for. */
  up?: Counted;
  fields: Set<string>;
}

const amountsOf = (ir: SpecIR, model: ModelIR): FieldIR[] =>
  model.fields.filter((f) => ir.payments.some((p) => p.on === model.name && p.amount === f.name));

/** The lists the amounts of the app's payments add up, through one another too (an order's lines, their extras). */
function countedLists(ir: SpecIR): Counted[] {
  const found: Counted[] = [];
  const walk = (parent: ModelIR, fields: FieldIR[], up?: Counted) => {
    for (const { list, field } of listsRead(parent, fields)) {
      const child = listedModel(parent, list, ir);
      const back = child?.fields.find(
        (f) => f.type.kind === "relation" && !f.type.many && f.type.model === parent.name,
      );
      if (!child || !back) continue;
      let counted = found.find((c) => c.parent === parent && c.child === child && c.up === up);
      if (!counted) {
        // Its show window tells whether it is in the list at all.
        counted = {
          parent,
          child,
          back,
          ...(up ? { up } : {}),
          fields: new Set(child.window ? ["windowFrom", "windowUntil"] : []),
        };
        found.push(counted);
      }
      const read = child.fields.filter((f) => f.name === field);
      for (const name of fieldsRead(child, read)) {
        const f = child.fields.find((x) => x.name === name);
        if (f && !f.formula && !(f.type.kind === "relation" && f.type.many))
          counted.fields.add(dataKey(f));
      }
      walk(child, read, counted);
    }
  };
  for (const model of ir.models) walk(model, amountsOf(ir, model));
  return found;
}

/** The stored fields that say what a record costs: they stay as they were once it is paid. */
export const costFields = (ir: SpecIR, model: ModelIR): string[] => {
  const read = fieldsRead(model, amountsOf(ir, model));
  return model.fields
    .filter((f) => read.has(f.name) && !f.formula && !(f.type.kind === "relation" && f.type.many))
    .map(dataKey);
};

/** What a model's writes ask paid.guard.server.ts: it is paid for itself, or is in a list such a record's amount adds up. */
export function paidFor(ir: SpecIR, model: ModelIR): { self: boolean; listed: boolean } {
  return {
    self: amountsOf(ir, model).length > 0,
    listed: countedLists(ir).some((c) => c.child === model),
  };
}

/** paid.guard.server.ts, for an app that takes payments. */
export function paidModule(ir: SpecIR, auth: AuthIR): string {
  const counted = countedLists(ir);
  const paid = ir.models.filter((m) => amountsOf(ir, m).length);
  const kinds = [...new Set([...paid, ...counted.flatMap((c) => [c.parent, c.child])])];
  const signedIn = hasSignIn(auth);
  // The lists' own records that can go to the trash with another, and so come back with it.
  const together = kinds.filter((m) => m.trash && counted.some((c) => c.child === m));
  const rows = kinds.map((m) => {
    const table = tableRef(m);
    const owner = !signedIn
      ? ""
      : addressOwned(m)
        ? `, addressOwner(row.${ownerKey(m)} as string | null, viewer)`
        : `, row.${ownerKey(m)} as string | null`;
    return `  ${m.name}: {
    rows: (tx, ids) => tx.select().from(${table}).where(inArray(${table}.id, ids)).all(),
${
  m.trash
    ? `    along: (tx, tag) => tx.select({ id: ${table}.id }).from(${table}).where(eq(${table}.deletedWith, tag)).all().map((r) => r.id),\n`
    : ""
}${
  together.includes(m)
    ? `    may: (viewer${signedIn ? ", row" : ""}) => allows(${camel(m.name)}Access.delete, viewer${owner}),\n`
    : ""
}  },`;
  });
  return `${HEADER}// Once a record is paid, only a role that changes everyone's, or the app itself, changes its amount
// or deletes it (docs/design/payments.md §4.8). Asked in the change's own transaction.
import { and, ${kinds.some((m) => m.trash) ? "eq, " : ""}inArray } from "drizzle-orm";
import { db } from "#/db";
${SCHEMA_IMPORT}
import { AccessDenied${together.some((m) => signedIn && addressOwned(m)) ? ", addressOwner" : ""}${together.length ? ", allows" : ""}, type Viewer } from "#/kit/access";
import { BadInput } from "#/kit/refusal";
import { w } from "#/kit/words";
${kinds
  .filter((m) => paid.includes(m) || together.includes(m))
  .map(
    (m) =>
      `import { ${[...(together.includes(m) ? [`${camel(m.name)}Access`] : []), ...(paid.includes(m) ? [`${camel(m.name)}Data`] : [])].join(", ")} } from "./${kebab(m.name)}.server";\n`,
  )
  .join("")}
/** The database or a transaction in it. */
type Tx = Pick<typeof db, "select">;
type Row = Record<string, unknown>;

/**
 * The models that are paid for: their payments entries, the fields the amounts are worked out from,
 * the roles that change everyone's, and which of the records the viewer may read, those in the trash too.
 */
const PAID: Record<string, { entries: string[]; fields: string[]; roles: readonly string[]; seen(tx: Tx, viewer: Viewer | null, ids: number[]): unknown[] }> = {
${paid
  .map(
    (m) =>
      `  ${m.name}: { entries: ${literal(ir.payments.filter((p) => p.on === m.name).map((p) => p.name))}, fields: ${literal(costFields(ir, m))}, roles: ${literal(modelAccess(m, auth).write.roles)}, seen: (tx, viewer, ids) => tx.select({ id: ${tableRef(m)}.id }).from(${tableRef(m)}).where(and(inArray(${tableRef(m)}.id, ids), ${camel(m.name)}Data.${m.trash ? "scoped" : "readable"}(viewer))).all() },`,
  )
  .join("\n")}
};

interface Counted {
  child: string;
  key: string;
  parent: string;
  fields: string[];
  /** Where in COUNTED its parent is added up; none where the parent is itself what is paid for. */
  up?: number;
}

/** The lists such an amount adds up: the reference to the record, and what is read of each. */
const COUNTED: Counted[] = [${counted
    .map(
      (c) =>
        `  { child: ${JSON.stringify(c.child.name)}, key: ${JSON.stringify(dataKey(c.back))}, parent: ${JSON.stringify(c.parent.name)}, fields: ${literal([...c.fields])}${c.up ? `, up: ${counted.indexOf(c.up)}` : ""} },`,
    )
    .map((line) => `\n${line}`)
    .join("")}${counted.length ? "\n" : ""}];

const KINDS: Record<string, { rows(tx: Tx, ids: number[]): Row[]; along?(tx: Tx, tag: string): number[]; may?(viewer: Viewer | null, row: Row): boolean }> = {
${rows.join("\n")}
};

/** A read of many ids in parts, within SQLite's limit on a statement's values. */
function inParts<T>(ids: number[], read: (part: number[]) => T[]): T[] {
  const all = [...new Set(ids)];
  return Array.from({ length: Math.ceil(all.length / 1000) }, (_, i) => read(all.slice(i * 1000, (i + 1) * 1000))).flat();
}

const rowsOf = (tx: Tx, model: string, ids: number[]): Row[] => inParts(ids, (part) => KINDS[model]?.rows(tx, part) ?? []);

/** Whether the viewer is held to what was paid for the model's records. */
const held = (viewer: Viewer | null, model: string): boolean =>
  !!PAID[model] && !(viewer && (viewer.system || PAID[model].roles.includes(viewer.role)));

/** Which of these records are paid; one whose money is on its way back still is, one paid back in full is not. */
function paidOf(tx: Tx, model: string, ids: number[]): number[] {
  const entries = PAID[model]?.entries ?? [];
  const rows = inParts(ids, (part) =>
    tx.select({ id: schema.payments.record }).from(schema.payments)
      .where(and(inArray(schema.payments.entry, entries), inArray(schema.payments.record, part), inArray(schema.payments.status, ["paid", "refunding"])))
      .all(),
  );
  return [...new Set(rows.map((r) => r.id))];
}

/** The lists that records of a model are in. */
const listsOf = (model: string): Counted[] => COUNTED.filter((c) => c.child === model);

/** Whether a list counts this row: one in the trash only in the list of a record that went there with it, since they come back as they were. */
function counts(tx: Tx, c: Counted, row: Row): boolean {
  const [tag, parent] = [row.deletedWith, row[c.key]];
  if (!row.deletedAt) return true;
  return !!tag && typeof parent === "number" && (tag === \`\${c.parent}:\${parent}\` || rowsOf(tx, c.parent, [parent]).some((r) => r.deletedWith === tag));
}

/** A record that may be paid for, which the viewer is held to. */
export interface PaidFor {
  model: string;
  id: number;
  /** Asked for by a record that is not the viewer's to delete: refused when they may not read this one, paid or not. */
  theirs?: boolean;
}

/** These records themselves, where they are paid for. */
const themselves = (viewer: Viewer | null, model: string, ids: number[]): PaidFor[] => (held(viewer, model) ? ids.map((id) => ({ model, id })) : []);

/** The records whose lists these rows are, or would be, in; one in the trash too, which comes back as it was paid. */
function rootsOf(tx: Tx, viewer: Viewer | null, rows: Row[], lists: Counted[]): PaidFor[] {
  return lists.flatMap((c) => {
    const ids = rows.map((row) => row[c.key]).filter((id): id is number => typeof id === "number");
    const up = c.up === undefined ? undefined : COUNTED[c.up];
    return up && ids.length ? rootsOf(tx, viewer, rowsOf(tx, c.parent, ids).filter((row) => counts(tx, up, row)), [up]) : themselves(viewer, c.parent, ids);
  });
}

/**
 * Refuses the change when one of these is paid. All that a change touches is asked about at once: it
 * is told of a payment only by a record the viewer may read, whatever else is in it, and a paid one
 * they may not read is refused as anything they may not change. For another person's record in the
 * list of one they may not read, that is the answer whether it is paid or not, which they could not
 * find out in another way.
 */
export function keepAsked(tx: Tx, viewer: Viewer | null, roots: PaidFor[]): void {
  let hidden = false;
  for (const model of new Set(roots.map((r) => r.model))) {
    const paid = paidOf(tx, model, roots.filter((r) => r.model === model).map((r) => r.id));
    if (inParts(paid, (part) => PAID[model]?.seen(tx, viewer, part) ?? []).length) throw new BadInput(w.paidKept);
    const theirs = [...new Set(roots.filter((r) => r.model === model && r.theirs).map((r) => r.id))];
    hidden ||= paid.length > 0 || inParts(theirs, (part) => PAID[model]?.seen(tx, viewer, part) ?? []).length < theirs.length;
  }
  if (hidden) throw new AccessDenied(viewer !== null);
}

const differ = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);

/** Refuses a new record in a list that a paid record's amount adds up. */
export function keepPaidNew(tx: Tx, viewer: Viewer | null, model: string, row: object): void {
  keepAsked(tx, viewer, rootsOf(tx, viewer, [row as Row], listsOf(model)));
}

/** What a change of a record's amount changes: its own, what it is worked out from, or in a list it adds up. */
export function paidAmount(tx: Tx, viewer: Viewer | null, model: string, id: number, given: object): PaidFor[] {
  const [was] = rowsOf(tx, model, [id]);
  if (!was) return [];
  const now: Row = { ...was, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) };
  const changed = (keys: string[] = []) => keys.some((key) => differ(was[key], now[key]));
  // The lists it stays in only when what is read of it changes; those it leaves or comes into, always.
  const lists = listsOf(model).filter((c) => changed([c.key, ...c.fields]));
  return [...(changed(PAID[model]?.fields) ? themselves(viewer, model, [id]) : []), ...rootsOf(tx, viewer, [was, now], lists)];
}

/** Refuses such a change of a paid record's. */
export function keepPaidAmount(tx: Tx, viewer: Viewer | null, model: string, id: number, given: object): void {
  keepAsked(tx, viewer, paidAmount(tx, viewer, model, id, given));
}

/** What taking these records away takes from. */
function losing(tx: Tx, viewer: Viewer | null, model: string, ids: number[]): PaidFor[] {
  const lists = listsOf(model);
  const rows = lists.length ? rowsOf(tx, model, ids) : [];
  return [...themselves(viewer, model, ids), ...lists.flatMap((c) => rootsOf(tx, viewer, rows.filter((row) => counts(tx, c, row)), [c]))];
}

/** Refuses to take away a paid record, or one in a list that a paid record's amount adds up. */
export function keepPaid(tx: Tx, viewer: Viewer | null, model: string, ids: number[]): void {
  keepAsked(tx, viewer, losing(tx, viewer, model, ids));
}

/** A record that comes back from the trash, and what comes back along with it, by model. */
export interface Back {
  model: string;
  id: number;
  along?: Record<string, Set<number>>;
}

/** What these records bring back, read before they do: after that nothing tells what went with them. */
export function comesBack(tx: Tx, model: string, ids: number[]): Back[] {
  return ids.map((id) => ({ model, id, along: Object.fromEntries(Object.entries(KINDS).map(([kind, k]) => [kind, new Set(k.along?.(tx, \`\${model}:\${id}\`))])) }));
}

/**
 * The lists that records have come back into, asked once all of them have and each is where it
 * stays: the undo of a merge moves some. A list whose own record came back along is as it was; a
 * paid one itself may come back.
 */
export function paidBack(tx: Tx, viewer: Viewer | null, all: Back[]): PaidFor[] {
  return all.flatMap(({ model, id, along = {} }) => [
    ...rootsOf(tx, viewer, rowsOf(tx, model, [id]), listsOf(model)),
    ...COUNTED.flatMap((c) => {
      const rows = rowsOf(tx, c.child, [...(along[c.child] ?? [])]).filter((row) => {
        const parent = row[c.key] as number;
        return !(c.parent === model && parent === id) && !along[c.parent]?.has(parent);
      });
      const its = (row: Row) => KINDS[c.child]?.may?.(viewer, row) ?? true;
      return [
        ...rootsOf(tx, viewer, rows.filter(its), [c]),
        ...rootsOf(tx, viewer, rows.filter((row) => !its(row)), [c]).map((root) => ({ ...root, theirs: true })),
      ];
    }),
  ]);
}

interface Moves {
  gone?: PaidFor[];
  back?: PaidFor[];
  moved?: { model: string; key: string; id: number; to?: number }[];
}

/** What a merge or its undo takes away, or takes from or puts into a list; one in the trash may count in one of the two, or in neither. */
export function paidMoves(tx: Tx, viewer: Viewer | null, plan: Moves): PaidFor[] {
  return [
    ...(plan.gone ?? []).flatMap(({ model, id }) => losing(tx, viewer, model, [id])),
    ...(plan.back ?? []).flatMap(({ model, id }) => rootsOf(tx, viewer, rowsOf(tx, model, [id]), listsOf(model))),
    ...(plan.moved ?? []).flatMap(({ model, key, id, to }) =>
      listsOf(model)
        .filter((c) => c.key === key)
        .flatMap((c) => rootsOf(tx, viewer, rowsOf(tx, model, [id]).flatMap((row) => [row, { ...row, [key]: to }]).filter((row) => counts(tx, c, row)), [c])),
    ),
  ];
}

/** Refuses a merge that takes a paid record away, or changes which records its amount adds up. */
export function keepPaidMoves(tx: Tx, viewer: Viewer | null, plan: Moves): void {
  keepAsked(tx, viewer, paidMoves(tx, viewer, plan));
}

/** Whether the viewer may not change this record's amount or delete it, for its page to offer neither. */
export const paidAndKept = (viewer: Viewer | null, model: string, id: number): boolean => held(viewer, model) && paidOf(db, model, [id]).length > 0;
`;
}
