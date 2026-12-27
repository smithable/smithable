// The app's closed.server.ts: a list closed by its record (`lines: { type: "InvoiceLine[]",
// locked: { status: sent } }`), asked wherever a record of the list is written (docs/design/closed-lines.md).

import {
  type ClosedList,
  closedLists,
  humanize,
  kebab,
  type ModelIR,
  type SpecIR,
} from "@smithable/core";
import { liveListWith, windowedLists } from "../data.js";
import { aggregatedLists, formulasModule, formulasName } from "../formulas.js";
import { dataKey, HEADER, literal, names, SCHEMA_IMPORT, type Texts, tableRef } from "../shared.js";

/** The lists of other records that close this model's records. */
export const closedBy = (ir: SpecIR, model: ModelIR): ClosedList[] =>
  closedLists(ir).filter((c) => c.child.name === model.name);

/** The lists of a model's own that its record closes. */
export const closingLists = (ir: SpecIR, model: ModelIR): ClosedList[] =>
  closedLists(ir).filter((c) => c.parent.name === model.name);

/** Whether deleting a record of the model asks closed.server.ts: it is in such a list, or has one. */
export const closesOnDelete = (ir: SpecIR, model: ModelIR): boolean =>
  closedLists(ir).some((c) => c.child.name === model.name || c.parent.name === model.name);

/**
 * What a call of checkCreate adds where the spec itself puts the record in the list (an action's
 * `add`, a copy's lines, an order's): the reference that is free of its record's lock.
 */
export function opening(ir: SpecIR, model: ModelIR, key: string, orderLine: boolean): string {
  if (!closedBy(ir, model).length) return "";
  return `${orderLine ? ", undefined" : ""}${model.heldByPayment ? ", undefined" : ""}, [${JSON.stringify(key)}]`;
}

/** closed.server.ts, for an app with a list that its record closes. */
export function closedModule(ir: SpecIR, t: Texts): string {
  const closed = closedLists(ir);
  const worked = new Set<ModelIR>();
  let windowed = false;
  const entries = closed.map(({ parent, list, child, back, when }) => {
    const [np, tc] = [names(parent, t), tableRef(child)];
    const key = dataKey(back);
    // A condition naming a computed field reads the record as its page has it.
    const computed = parent.fields.filter((f) => f.formula && f.name in when);
    const lists = computed.length ? aggregatedLists(parent) : [];
    if (computed.length) worked.add(parent);
    if (lists.length && windowedLists(parent, ir)) windowed = true;
    const withLists = lists.length
      ? `, with: { ${lists.map((l) => liveListWith(parent, l, ir)).join(", ")} }`
      : "";
    const row = computed.length
      ? `{ ...r, ${computed.map((f) => `${f.name}: ${formulasName(parent)}.${f.name}(r)`).join(", ")} }`
      : "r";
    return `  {
    parent: ${JSON.stringify(parent.name)},
    child: ${JSON.stringify(child.name)},
    list: ${JSON.stringify(list.name)},
    key: ${JSON.stringify(key)},
    said: () => w.listClosed(${JSON.stringify(t.field(parent, list).label ?? humanize(list.name))}, ${np.ui}.label),
    why: () => why(${np.ui}, ${literal(when)}),
    reads: (viewer, id) => ${np.data}.canRead(viewer, id),
    closed: (tx, ids) =>
      tx.query.${np.tableKey}.findMany({ where: (t, { inArray }) => inArray(t.id, ids)${withLists} }).sync()
        .filter((r) => fits(${literal(when)}, ${row}))
        .map((r) => r.id),
    rows: (tx, ids) => tx.select().from(${tc}).where(inArray(${tc}.id, ids)).all(),
    holding: (tx, ids) =>
      tx.select({ id: ${tc}.${key} }).from(${tc}).where(${child.trash ? `and(inArray(${tc}.${key}, ids), isNull(${tc}.deletedAt))` : `inArray(${tc}.${key}, ids)`}).all().map((r) => r.id as number),
  },`;
  });
  const parents = [...new Set(closed.map((c) => c.parent))];
  const orm = closed.some((c) => c.child.trash) ? "and, inArray, isNull" : "inArray";
  return `${HEADER}// A list that its record closes (docs/design/closed-lines.md): while the record is so, nothing is
// added to the list, changed, moved or deleted, by anyone. Asked in the change's own transaction.
import { ${orm} } from "drizzle-orm";
import { db } from "#/db";
${SCHEMA_IMPORT}
import { Conflict, type Viewer } from "#/kit/access";
import { formatValue } from "#/kit/format";
import { type Condition, fits, type ModelUi } from "#/kit/model";
import { BadInput } from "#/kit/refusal";
${windowed ? 'import { requestNow } from "#/kit/trace.server";\n' : ""}import { w } from "#/kit/words";
import { app } from "./app";
${parents.map((m) => `import { ${names(m, t).ui} } from "./${kebab(m.name)}";\nimport { ${names(m, t).data} } from "./${kebab(m.name)}.server";`).join("\n")}
${[...worked].map((m) => `import { ${formulasName(m)} } from "${formulasModule(m)}";\n`).join("")}
/** The database or a transaction in it. */
type Tx = Pick<typeof db, "select" | "query">;
type Row = Record<string, unknown>;

/** One such list: the record that closes it, and the reference its own records have to that one. */
interface Closing {
  parent: string;
  child: string;
  list: string;
  key: string;
  /** The refusal, which says nothing else of the record. */
  said(): string;
  /** What a page says where the list would have its button. */
  why(): string;
  /** Whether the viewer may read this record that closes the list, and so what closes it. */
  reads(viewer: Viewer | null, id: number): boolean;
  /** Which of these records are closed now. */
  closed(tx: Tx, ids: number[]): number[];
  /** The list's records by their ids. */
  rows(tx: Tx, ids: number[]): Row[];
  /** Which of these records have any in the list, by id (more than once when they have more). */
  holding(tx: Tx, ids: number[]): number[];
}

/** A condition as a page says it: "Closed while Status is Sent or Paid." */
function why(ui: ModelUi, when: Condition): string {
  return w.closedWhile(
    Object.entries(when).map(([name, wanted]) => {
      const field = ui.fields.find((f) => f.name === name);
      return w.fieldIs(
        field?.label ?? name,
        w.orList([wanted].flat().map((value) => (field ? formatValue(field, value, app) : String(value)))),
      );
    }),
  );
}

const CLOSINGS: Closing[] = [
${entries.join("\n")}
];

/** A read of many ids in parts, within SQLite's limit on a statement's values. */
function inParts<T>(ids: number[], read: (part: number[]) => T[]): T[] {
  const all = [...new Set(ids)];
  return Array.from({ length: Math.ceil(all.length / 1000) }, (_, i) => read(all.slice(i * 1000, (i + 1) * 1000))).flat();
}

/** The first list of a closed record that one of these rows is in, or would be; \`freed\` are references the spec itself fills. */
function closedList(tx: Tx, model: string, rows: Row[], freed: readonly string[] = []): Closing | undefined {
  return CLOSINGS.find((c) => {
    if (c.child !== model || freed.includes(c.key)) return false;
    const ids = rows.map((row) => row[c.key]).filter((id): id is number => typeof id === "number");
    return inParts(ids, (part) => c.closed(tx, part)).length > 0;
  });
}

const rowsOf = (tx: Tx, model: string, ids: number[]): Row[] => {
  const its = CLOSINGS.find((c) => c.child === model);
  return its ? inParts(ids, (part) => its.rows(tx, part)) : [];
};

/** Refuses a new record in a closed list. */
export function keepOpen(tx: Tx, model: string, row: object, freed?: readonly string[]): void {
  const closed = closedList(tx, model, [row as Row], freed);
  if (closed) throw new BadInput(closed.said());
}

/** Refuses a change to a record in a closed list, or one that moves it into one; what an action itself sets is \`freed\`. */
export function keepUnchanged(tx: Tx, model: string, before: object, given: object, freed: readonly string[]): void {
  const was = before as Row;
  const changed = Object.entries(given).filter(
    ([key, value]) => value !== undefined && !freed.includes(key) && JSON.stringify(value ?? null) !== JSON.stringify(was[key] ?? null),
  );
  if (!changed.length) return;
  const closed = closedList(tx, model, [was, { ...was, ...Object.fromEntries(changed) }]);
  if (closed) throw new BadInput(closed.said());
}

/** Refuses to take records of a closed list away, or back out of the trash into it. */
export function keepListed(tx: Tx, model: string, ids: number[]): void {
  const closed = closedList(tx, model, rowsOf(tx, model, ids));
  if (closed) throw new BadInput(closed.said());
}

/** The closed list that keeps one of these records from being deleted: one it is in, or its own with records in it, whoever may read those. */
function keeping(tx: Tx, model: string, ids: number[]): Closing | undefined {
  return (
    closedList(tx, model, rowsOf(tx, model, ids)) ??
    CLOSINGS.find((c) => c.parent === model && inParts(inParts(ids, (part) => c.holding(tx, part)), (part) => c.closed(tx, part)).length > 0)
  );
}

/** Refuses the records' delete, or their way to the trash, while they are in a closed list or have one with records in it. */
export function keepWhole(tx: Tx, model: string, ids: number[]): void {
  const closed = keeping(tx, model, ids);
  if (closed) throw new BadInput(closed.said());
}

/** Whether keepWhole would refuse this record's delete now, for its page to offer none; it says no more than that. */
export const staysWhole = (model: string, id: number): boolean => keeping(db, model, [id]) !== undefined;

/** Refuses a merge, a split or their undo that takes a record out of a closed list, puts one into it, or changes one there. */
export function keepMoves(
  tx: Tx,
  plan: { moved?: { model: string; key: string; id: number }[]; changed?: { model: string; id: number }[] },
  to: number,
): void {
  for (const model of new Set(CLOSINGS.map((c) => c.child))) {
    const moved = (plan.moved ?? []).filter((m) => m.model === model);
    const rows = rowsOf(tx, model, [...moved, ...(plan.changed ?? []).filter((c) => c.model === model)].map((m) => m.id));
    const after = moved.map((m) => ({ [m.key]: to }));
    const closed = closedList(tx, model, [...rows, ...after]);
    if (closed) throw new Conflict(closed.said());
  }
}

/** A record's lists that are closed now, each by its name with what its page says instead of offering a change. */
export function listsClosed(model: string, id: number): Record<string, string | undefined> {
  return Object.fromEntries(
    CLOSINGS.filter((c) => c.parent === model && c.closed(db, [id]).length > 0).map((c) => [c.list, c.why()]),
  );
}

/**
 * Which of these records are in a list that is closed now, whichever record closes it, each by its id
 * with what a page says instead of offering a change: while what it is closed, to who may read the
 * record that closes it; to anyone else no more than the refusal says.
 */
export function closedRows(viewer: Viewer | null, model: string, ids: number[]): Record<number, string> {
  const rows = rowsOf(db, model, ids);
  const said: Record<number, string> = {};
  for (const c of CLOSINGS.filter((c) => c.child === model)) {
    const parents = rows.map((row) => row[c.key]).filter((id): id is number => typeof id === "number");
    const closed = new Map(inParts(parents, (part) => c.closed(db, part)).map((id) => [id, c.reads(viewer, id) ? c.why() : c.said()]));
    for (const row of rows) {
      const why = closed.get(row[c.key] as number);
      if (why) said[row.id as number] ??= why;
    }
  }
  return said;
}

/** closedRows, for the one record whose own page it is: it can only be read. */
export const closedIn = (viewer: Viewer | null, model: string, id: number): string | undefined => closedRows(viewer, model, [id])[id];

/** A model's own choices for the reference of a list it closes ("InvoiceLine.invoiceId"), without the records that are closed now. */
export function openOnly<T extends { value: number }>(model: string, list: string, choices: T[]): T[] {
  const its = CLOSINGS.filter((c) => c.parent === model && \`\${c.child}.\${c.key}\` === list);
  const shut = new Set(its.flatMap((c) => inParts(choices.map((o) => o.value), (part) => c.closed(db, part))));
  return choices.filter((o) => !shut.has(o.value));
}

/** Of these records, those that are in a closed list now: what they name is not deleted from under them (needed.server.ts). */
export function inClosedList(tx: Tx, model: string, ids: number[]): number[] {
  const rows = rowsOf(tx, model, ids).filter((row) => !row.deletedAt);
  return CLOSINGS.filter((c) => c.child === model).flatMap((c) => {
    const closed = new Set(inParts(rows.map((row) => row[c.key]).filter((id): id is number => typeof id === "number"), (part) => c.closed(tx, part)));
    return rows.filter((row) => closed.has(row[c.key] as number)).map((row) => row.id as number);
  });
}
`;
}
