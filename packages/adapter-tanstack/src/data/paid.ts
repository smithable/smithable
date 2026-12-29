// The app's paid.guard.server.ts: who may change what a record was paid for, once it is paid
// (docs/design/payments.md §4.8). Asked wherever a record, or a list its amount adds up, is written.

import { type AuthIR, type FieldIR, type ModelIR, modelAccess, type SpecIR } from "@smithable/core";
import { liveListWith, windowedLists } from "../data.js";
import {
  fieldsRead,
  formulasModule,
  hasFormulas,
  listedModel,
  listsRead,
  listTree,
  withFormulasName,
} from "../formulas.js";
import {
  dataKey,
  HEADER,
  literal,
  modelNamed,
  SCHEMA_IMPORT,
  tableNames,
  tableRef,
} from "../shared.js";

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

/** The stored fields that say what a record costs, for its page to show unchanged once it is paid. */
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
  const worked = kinds.filter((m) => hasFormulas(m));
  let windowed = false;
  const rows = kinds.map((m) => {
    const tree = listTree(m, ir);
    if (windowedLists(m, ir, tree)) windowed = true;
    const lists = Object.entries(tree).map(([list, under]) => liveListWith(m, list, ir, under));
    return `  ${m.name}: {
    rows: (tx, ids) => tx.query.${tableNames(m).table}.findMany({ where: inArray(${tableRef(m)}.id, ids)${lists.length ? `, with: { ${lists.join(", ")} }` : ""} }).sync(),
    worked: (row) => ${worked.includes(m) ? `${withFormulasName(m)}(row)` : "row"},
${
  m.trash
    ? `    along: (tx, tag) => tx.select({ id: ${tableRef(m)}.id }).from(${tableRef(m)}).where(eq(${tableRef(m)}.deletedWith, tag)).all().map((r) => r.id),\n`
    : ""
}
  },`;
  });
  return `${HEADER}// Once a record is paid, only a role that changes everyone's, or the app itself, changes its amount
// or deletes it (docs/design/payments.md §4.8). Asked in the change's own transaction.
import { and, ${kinds.some((m) => m.trash) ? "eq, " : ""}inArray } from "drizzle-orm";
import { db } from "#/db";
${SCHEMA_IMPORT}
import type { Viewer } from "#/kit/access";
import { BadInput } from "#/kit/refusal";
${windowed ? 'import { requestNow } from "#/kit/trace.server";\n' : ""}import { w } from "#/kit/words";
${worked.map((m) => `import { ${withFormulasName(m)} } from "${formulasModule(m)}";\n`).join("")}
/** The database or a transaction in it. */
type Tx = Pick<typeof db, "select" | "query">;
type Row = Record<string, unknown>;

/** The models that are paid for: their payments entries, the amounts asked, and the roles that change everyone's. */
const PAID: Record<string, { entries: string[]; amounts: string[]; roles: readonly string[] }> = {
${paid
  .map(
    (m) =>
      `  ${m.name}: { entries: ${literal(ir.payments.filter((p) => p.on === m.name).map((p) => p.name))}, amounts: ${literal(amountsOf(ir, m).map(dataKey))}, roles: ${literal(modelAccess(m, auth).write.roles)} },`,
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

const KINDS: Record<string, { rows(tx: Tx, ids: number[]): Row[]; worked(row: Row): Row; along?(tx: Tx, tag: string): number[] }> = {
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

/** Whether one of these records is paid; one whose money is on its way back still is, one paid back in full is not. */
function anyPaid(tx: Tx, model: string, ids: number[]): boolean {
  const entries = PAID[model]?.entries ?? [];
  return inParts(ids, (part) =>
    tx.select({ id: schema.payments.id }).from(schema.payments)
      .where(and(inArray(schema.payments.entry, entries), inArray(schema.payments.record, part), inArray(schema.payments.status, ["paid", "refunding"])))
      .limit(1).all(),
  ).length > 0;
}

/** The lists that records of a model are in. */
const listsOf = (model: string): Counted[] => COUNTED.filter((c) => c.child === model);

/** Whether a list counts this row: one in the trash only in the list of a record that went there with it, since they come back as they were. */
function counts(tx: Tx, c: Counted, row: Row): boolean {
  const [tag, parent] = [row.deletedWith, row[c.key]];
  if (!row.deletedAt) return true;
  return !!tag && typeof parent === "number" && (tag === \`\${c.parent}:\${parent}\` || rowsOf(tx, c.parent, [parent]).some((r) => r.deletedWith === tag));
}

/** Whether these rows are, or would be, in one of these lists of a paid record; one in the trash too, which comes back as it was paid. */
function inPaid(tx: Tx, viewer: Viewer | null, rows: Row[], lists: Counted[]): boolean {
  return lists.some((c) => {
    const ids = rows.map((row) => row[c.key]).filter((id): id is number => typeof id === "number");
    if (!ids.length) return false;
    const up = c.up === undefined ? undefined : COUNTED[c.up];
    return up ? inPaid(tx, viewer, rowsOf(tx, c.parent, ids).filter((row) => counts(tx, up, row)), [up]) : held(viewer, c.parent) && anyPaid(tx, c.parent, ids);
  });
}

const differ = (a: unknown, b: unknown) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);

/** Refuses a new record in a list that a paid record's amount adds up. */
export function keepPaidNew(tx: Tx, viewer: Viewer | null, model: string, row: object): void {
  if (inPaid(tx, viewer, [row as Row], listsOf(model))) throw new BadInput(w.paidKept);
}

/** Refuses a change of a paid record's amount: its own, what it is worked out from, or in a list it adds up. */
export function keepPaidAmount(tx: Tx, viewer: Viewer | null, model: string, id: number, given: object): void {
  const [row] = rowsOf(tx, model, [id]);
  const kind = KINDS[model];
  if (!row || !kind) return;
  const next = { ...row, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) };
  const [was, now] = [kind.worked(row), kind.worked(next)];
  if (held(viewer, model) && PAID[model]?.amounts.some((key) => differ(was[key], now[key])) && anyPaid(tx, model, [id])) throw new BadInput(w.paidKept);
  // The lists it stays in only when what is read of it changes; those it leaves or comes into, always.
  for (const c of listsOf(model))
    if ((differ(was[c.key], now[c.key]) || c.fields.some((key) => differ(was[key], now[key]))) && inPaid(tx, viewer, [was, now], [c]))
      throw new BadInput(w.paidKept);
}

/** Refuses to take away a paid record, or one in a list that a paid record's amount adds up. */
export function keepPaid(tx: Tx, viewer: Viewer | null, model: string, ids: number[]): void {
  if (held(viewer, model) && anyPaid(tx, model, ids)) throw new BadInput(w.paidKept);
  const rows = listsOf(model).length ? rowsOf(tx, model, ids) : [];
  for (const c of listsOf(model)) if (inPaid(tx, viewer, rows.filter((row) => counts(tx, c, row)), [c])) throw new BadInput(w.paidKept);
}

/** Refuses to put records back into a list that a paid record's amount adds up; a paid one itself may come back. */
export function keepPaidBack(tx: Tx, viewer: Viewer | null, model: string, ids: number[]): void {
  if (inPaid(tx, viewer, rowsOf(tx, model, ids), listsOf(model))) throw new BadInput(w.paidKept);
}

/**
 * The same for what comes back with a record, asked before any of it does: a list whose own record
 * comes back too is as it was, and a record that comes back into another's is refused.
 */
export function keepPaidGroup(tx: Tx, viewer: Viewer | null, model: string, id: number): void {
  const tag = \`\${model}:\${id}\`;
  const along = Object.fromEntries(Object.entries(KINDS).map(([kind, k]) => [kind, new Set(k.along?.(tx, tag))]));
  for (const c of COUNTED) {
    const rows = rowsOf(tx, c.child, [...(along[c.child] ?? [])]).filter((row) => {
      const parent = row[c.key] as number;
      return !(c.parent === model && parent === id) && !along[c.parent]?.has(parent);
    });
    if (inPaid(tx, viewer, rows, [c])) throw new BadInput(w.paidKept);
  }
}

/** Refuses a merge, a split or their undo that takes a paid record away, or changes which records its amount adds up. */
export function keepPaidMoves(
  tx: Tx,
  viewer: Viewer | null,
  plan: { gone?: { model: string; id: number }[]; back?: { model: string; id: number }[]; moved?: { model: string; key: string; id: number; to?: number }[] },
): void {
  for (const { model, id } of plan.gone ?? []) keepPaid(tx, viewer, model, [id]);
  for (const { model, id } of plan.back ?? []) keepPaidBack(tx, viewer, model, [id]);
  for (const { model, key, id, to } of plan.moved ?? [])
    if (inPaid(tx, viewer, [...rowsOf(tx, model, [id]), { [key]: to }], listsOf(model).filter((c) => c.key === key)))
      throw new BadInput(w.paidKept);
}

/** Whether the viewer may not change this record's amount or delete it, for its page to offer neither. */
export const paidAndKept = (viewer: Viewer | null, model: string, id: number): boolean => held(viewer, model) && anyPaid(db, model, [id]);
`;
}
