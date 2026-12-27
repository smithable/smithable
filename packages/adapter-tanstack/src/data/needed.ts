// The app's needed.server.ts: a record another one requires as it is now (`required: { status:
// sent }`) is not deleted from under it (docs/design/delete-together.md), nor one that a record in
// a closed list names (docs/design/closed-lines.md §4).

import {
  closedLists,
  type FieldIR,
  kebab,
  type ModelIR,
  type SpecIR,
  trashGroup,
} from "@smithable/core";
import { liveListWith, windowedLists } from "../data.js";
import { aggregatedLists, formulasModule, formulasName } from "../formulas.js";
import {
  HEADER,
  literal,
  modelNamed,
  names,
  references,
  SCHEMA_IMPORT,
  type Texts,
  tableRef,
  titleField,
} from "../shared.js";

/** The references to a model that a record requires while it fits a condition, or keeps while its list is closed. */
export function needsOf(
  ir: SpecIR,
  model: string,
): { model: ModelIR; field: FieldIR; closed?: true }[] {
  const lists = closedLists(ir);
  return ir.models.flatMap((m) =>
    references(m)
      .filter((f) => f.type.model === model)
      .flatMap((field) => [
        ...(field.requiredWhen ? [{ model: m, field }] : []),
        // The record that closes the list is kept by the list itself (keepWhole in closed.server.ts).
        ...(lists.some((c) => c.child === m && c.back !== field)
          ? [{ model: m, field, closed: true as const }]
          : []),
      ]),
  );
}

/** Of a model and what goes to the trash with it, what another record may require by a condition. */
export const neededWith = (ir: SpecIR, model: ModelIR): ModelIR[] =>
  [...new Set([model, ...trashGroup(ir, model.name).map((e) => modelNamed(ir, e.model))])].filter(
    (m) => needsOf(ir, m.name).length > 0,
  );

/** The models another record may require by a condition. */
export const neededModels = (ir: SpecIR) => ir.models.filter((m) => needsOf(ir, m.name).length > 0);

/** needed.server.ts, for an app where a record may require another by a condition. */
export function neededModule(ir: SpecIR, t: Texts): string {
  const needed = neededModels(ir);
  const needs = needed.flatMap((m) => needsOf(ir, m.name));
  const trashing = needed.some((m) => m.trash);
  const worked = new Set<ModelIR>();
  let restores = false;
  let windowed = false;
  const entry = (target: ModelIR, m: ModelIR, field: FieldIR, closed?: true) => {
    const n = names(m, t);
    const [table, to] = [tableRef(m), tableRef(target)];
    const key = `${field.name}Id`;
    const condition = field.requiredWhen ?? {};
    const computed = closed ? [] : m.fields.filter((f) => f.formula && f.name in condition);
    const lists = computed.length ? aggregatedLists(m) : [];
    if (computed.length) worked.add(m);
    if (lists.length && windowedLists(m, ir)) windowed = true;
    const inTrash = lists.filter((list) => {
      const f = m.fields.find((x) => x.name === list);
      return f?.type.kind === "relation" && modelNamed(ir, f.type.model).trash;
    });
    if (inTrash.length) restores = true;
    // Those in the trash are read too: which of them come back with the record is told after.
    const all = { ...ir, models: ir.models.map((x) => ({ ...x, trash: false })) };
    const withLists = lists.length
      ? `, with: { ${lists.map((list) => liveListWith(m, list, all)).join(", ")} }`
      : "";
    const row = computed.length
      ? `{ ...r, ${computed.map((f) => `${f.name}: ${formulasName(m)}.${f.name}(${inTrash.length ? "whole" : "r"})`).join(", ")} }`
      : "r";
    const fits = `fits(${literal(condition)}, ${row})`;
    const whole = `{ ...r, ${inTrash.map((list) => `${list}: withRecord(r.${list}, \`${m.name}:\${r.id}\`, ${m.trash ? "r.deletedWith" : "null"})`).join(", ")} }`;
    const title = titleField(target);
    return `  {
    model: ${JSON.stringify(target.name)},
    by: ${JSON.stringify(m.name)},
    pointing(tx, ids) {
      const titles = new Map(tx.select({ id: ${to}.id${title === "id" ? "" : `, title: ${to}.${title}`} }).from(${to}).where(inArray(${to}.id, ids)).all().map((r) => [r.id, ${title === "id" ? "`#${r.id}`" : "String(r.title ?? r.id)"}]));
      return tx.select({ record: ${table}.id, id: ${table}.${key} }).from(${table}).where(inArray(${table}.${key}, ids)).all()
        .map((r) => ({ record: r.record, id: r.id as number, title: titles.get(r.id as number) ?? "" }));
    },
${
  closed
    ? `    closed: true,
    requiring(tx, records, which) {
      const its = inClosedList(tx, ${JSON.stringify(m.name)}, records);
      return which === "emptied" ? tx.select({ id: ${table}.id }).from(${table}).where(and(inArray(${table}.id, its), isNull(${table}.${key}))).all().map((r) => r.id) : its;
    },
  },`
    : `    requiring: (tx, records, which) =>
      tx.query.${n.tableKey}
        .findMany({ where: (t, { and, inArray, isNull }) => and(inArray(t.id, records), which === "emptied" ? isNull(t.${key}) : ${m.trash ? `which === "live" ? isNull(t.deletedAt) : undefined` : "undefined"})${withLists} })
        .sync()
        .filter((r) => ${inTrash.length ? `{\n          const whole = ${whole};\n          return ${fits};\n        }` : fits})
        .map((r) => r.id),
  },`
}`;
  };
  const entries = needed.flatMap((target) =>
    needsOf(ir, target.name).map(({ model, field, closed }) => entry(target, model, field, closed)),
  );
  const kinds = [...new Set([...needed, ...needs.map((x) => x.model)])];
  const closed = needs.some((x) => x.closed);
  return `${HEADER}// What a record requires as it is now (docs/design/record-rules.md §3) is not deleted from under it
// (docs/design/delete-together.md): the delete is refused, with the facts.${closed ? "\n// Nor what a record in a closed list names (docs/design/closed-lines.md §4)." : ""}
import { ${closed ? "and, inArray, isNull" : "inArray"}, type SQLWrapper } from "drizzle-orm";
import type { db } from "#/db";
${SCHEMA_IMPORT}
import { Conflict } from "#/kit/access";
${needs.some((x) => !x.closed) ? 'import { fits } from "#/kit/model";\n' : ""}${windowed ? 'import { requestNow } from "#/kit/trace.server";\n' : ""}${trashing ? 'import { w } from "#/kit/words";\n' : ""}${closed ? 'import { inClosedList } from "./closed.server";\n' : ""}${kinds.map((m) => `import { ${names(m, t).ui} } from "./${kebab(m.name)}";`).join("\n")}
${[...worked].map((m) => `import { ${formulasName(m)} } from "${formulasModule(m)}";\n`).join("")}
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** Records, by their ids or as a query of them. */
type Ids = number[] | SQLWrapper;

/** Which records are asked: the live ones, those the reference is empty on now, or all; the last two in the trash too. */
type Which = "live" | "emptied" | "all";

/** A reference that a record requires while it fits a condition. */
interface Need {
  model: string;
  by: string;
  /** The records that point to these, whether they require it or not. */
  pointing(tx: Tx, ids: Ids): { record: number; id: number; title: string }[];
  /** Of these records, those that require it as they are now. */
  requiring(tx: Tx, records: number[], which: Which): number[];${closed ? "\n  /** Because it is in a closed list, where nothing goes along either. */\n  closed?: true;" : ""}
}

/** What pointed to records before they went. */
interface Pointed {
  need: Need;
  record: number;
  id: number;
  title: string;
}
${
  restores
    ? `
/** Of a record's list, what is there or comes back out of the trash with it. */
function withRecord<R extends { deletedAt: Date | null; deletedWith: string | null }>(list: R[], own: string, root: string | null): R[] {
  return list.filter((r) => !r.deletedAt || r.deletedWith === own || (root !== null && r.deletedWith === root));
}
`
    : ""
}
const NEEDS: Need[] = [
${entries.join("\n")}
];

/** Those of these whose record requires what it pointed to. */
function required(tx: Tx, pointed: Pointed[], which: Which): Pointed[] {
  return NEEDS.flatMap((need) => {
    const its = pointed.filter((x) => x.need === need);
    const requiring = new Set<number>();
    // In parts, within SQLite's limit on a statement's values.
    for (let i = 0; i < its.length; i += 1000)
      for (const id of need.requiring(tx, its.slice(i, i + 1000).map((x) => x.record), which)) requiring.add(id);
    return its.filter((x) => requiring.has(x.record));
  });
}

const uiOf = (model: string): { label: string; pluralLabel: string } | undefined =>
  ({ ${kinds.map((m) => `${m.name}: ${names(m, t).ui}`).join(", ")} })[model];

/** The records that require these, counted by kind. */
function byKind(its: Pointed[]) {
  return [...new Set(its.map((x) => x.need.by))].map((model) => ({
    model,
    label: uiOf(model)?.label ?? model,
    plural: uiOf(model)?.pluralLabel ?? model,
    count: new Set(its.filter((x) => x.need.by === model).map((x) => x.record)).size,
  }));
}

${
  trashing
    ? `/** A refusal for what is still required, with each such record ("Customer:12"), for a removal of several to leave them. */
export class StillNeeded extends Conflict {
  readonly #records: Set<string>;
  constructor(message: string, records: Set<string>) {
    super(message);
    this.#records = records;
  }
  get records(): Set<string> {
    return this.#records;
  }
}

`
    : ""
}/** Refuses with the facts when any of these records requires what it pointed to, naming the first of those. */
function refuse(tx: Tx, pointed: Pointed[], which: Which): void {
  const left = required(tx, pointed, which);
  const first = left[0];
  if (!first) return;
  const { need: { model }, id, title } = first;
  const by = byKind(left.filter((x) => x.need.model === model && x.id === id)).map((e) => ({ ...e, from: model, depth: 1 }));
  throw new ${trashing ? "StillNeeded" : "Conflict"}(\`in-use:\${JSON.stringify({ id, title, model, label: uiOf(model)?.label, with: by, loose: [], together: false, missing: [] })}\`${trashing ? `, new Set(left.map((x) => \`\${x.need.model}:\${x.id}\`))` : ""});
}

const pointing = (tx: Tx, model: string, ids: Ids, by?: string[]): Pointed[] =>
  NEEDS.filter((need) => need.model === model && (!by || ${closed ? "need.closed || " : ""}by.includes(need.by))).flatMap((need) =>
    need.pointing(tx, ids).map((r) => ({ need, ...r })),
  );

/** Refuses the move of these to the trash while a record that stays requires one of them; \`by\` looks at these kinds only. */
export function keepNeeded(tx: Tx, model: string, ids: Ids, by?: string[]): void {
  refuse(tx, pointing(tx, model, ids, by), "live");
}

/** Before records go for good: what points to them. keepFilled looks again once they are gone. */
export function whatNeeds(tx: Tx, going: [string, Ids][]): Pointed[] {
  return going.flatMap(([model, ids]) => pointing(tx, model, ids));
}

/** Refuses the removal when it emptied a reference that a record, as it is left, requires. */
export function keepFilled(tx: Tx, pointed: Pointed[]): void {
  refuse(tx, pointed, "emptied");
}
${
  trashing
    ? `
/** What requires records in the trash, those that are in the trash themselves too: they are not removed for good yet. */
export function whatHolds(tx: Tx, held: [string, Ids][]): Pointed[] {
  return required(tx, whatNeeds(tx, held), "all");
}

/** "2 invoices and 1 bill": the records that require these. */
export function holders(its: Pointed[]): string {
  return w.listed(byKind(its).map((e) => w.nOf(e.count, e.label, e.plural)));
}
`
    : ""
}`;
}
