// What a delete reads of the records around it (docs/design/delete-together.md): the trash's
// constants, what still uses a record, and the root a record went to the trash with.

import {
  type GroupEdge,
  looseReferrers,
  type ModelIR,
  type SpecIR,
  trashGroup,
} from "@smithable/core";
import {
  inert,
  modelNamed,
  names,
  type Texts,
  tableRef,
  templateText,
  titleField,
} from "../shared.js";

/** TRASH_DAYS and DAY, for a model with a trash: they read nothing of the model. */
export const TRASH_CONSTANTS = `/** How long a record stays in the trash, and the most a trash view shows. */
const TRASH_DAYS = 30;
const DAY = 24 * 60 * 60 * 1000;
`;

/** The roots whose group a model with a trash is in: a member comes back with its root, not alone. */
export function trashRoots(ir: SpecIR, model: ModelIR): ModelIR[] {
  if (!model.trash) return [];
  return ir.models.filter((r) => {
    const edges = trashGroup(ir, r.name);
    return (
      r.trash &&
      edges.some((e) => e.model === model.name) &&
      edges.every((e) => modelNamed(ir, e.model).trash)
    );
  });
}

/** What the facts of a refused or shared delete read of the model (docs/design/delete-together.md). */
export interface UsedByBlock {
  model: ModelIR;
  n: ReturnType<typeof names>;
  ir: SpecIR;
  group: GroupEdge[];
  members: ModelIR[];
  loose: ModelIR[];
  together: boolean;
  trashing: boolean;
  uiOf: (m: ModelIR) => string;
  anyOf: (conditions: string[]) => string;
}

/** usedBy: what points to a record, counted, for a delete to refuse or take along. */
export function usedByFunction(c: UsedByBlock): string {
  const { model, n, ir, group, members, loose, together, trashing, uiOf, anyOf } = c;
  const missing = () =>
    [...(trashing ? [] : [model]), ...members.filter((m) => !m.trash)].map(
      (m) => `${uiOf(m)}.label`,
    );
  // Only live records count: a condition to add for a model with a trash.
  const liveIn = (m: ModelIR) => (m.trash ? `, isNull(${tableRef(m)}.deletedAt)` : "");
  const labelled = (m: ModelIR) =>
    `model: ${JSON.stringify(m.name)}, label: ${uiOf(m)}.label, plural: ${uiOf(m)}.pluralLabel`;
  // How many live records of a member point to the root: directly, or through their parent
  // (one join); deeper members are only named.
  const countIn = (m: ModelIR) => {
    const te = tableRef(m);
    const depth = Math.min(...group.filter((e) => e.model === m.name).map((e) => e.depth));
    const direct = group.filter((e) => e.model === m.name && e.depth === depth);
    if (depth === 1)
      return `tx.select({ n: count() }).from(${te}).where(and(${anyOf(direct.map((e) => `eq(${te}.${e.via}Id, id)`))}${liveIn(m)})).get()?.n ?? 0`;
    if (depth > 2) return "null";
    const parent = modelNamed(ir, (direct[0] as (typeof group)[number]).from);
    const tp = tableRef(parent);
    const via = direct.filter((e) => e.from === parent.name);
    const up = group.filter((e) => e.model === parent.name && e.depth === 1);
    return `tx.select({ n: count() }).from(${te}).innerJoin(${tp}, ${anyOf(via.map((e) => `eq(${te}.${e.via}Id, ${tp}.id)`))}).where(and(${anyOf(up.map((e) => `eq(${tp}.${e.via}Id, id)`))}${liveIn(parent)}${liveIn(m)})).get()?.n ?? 0`;
  };
  return `
/**
 * What points to a ${inert(n.label.toLowerCase())} (docs/design/delete-together.md): the records that would go with it
 * to the trash, by model, and those that would show no ${inert(n.label.toLowerCase())}; nothing when nothing does.
 */
function usedBy(tx: Tx, id: number, title: string) {
  const pointing: { model: string; from: string; label: string; plural: string; depth: number; count: number | null }[] = [
${members
  .map((m) => {
    const first = group.find((e) => e.model === m.name) as (typeof group)[number];
    return `    { ${labelled(m)}, from: ${JSON.stringify(first.from)}, depth: ${first.depth}, count: ${countIn(m)} },`;
  })
  .join("\n")}
  ];
  // A deeper member is named when its parent has records ("and what belongs to them").
  const with_: typeof pointing = [];
  for (const e of pointing)
    if (e.count === null ? with_.some((p) => p.model === e.from) : e.count > 0) with_.push(e);
  if (!with_.length) return undefined;
  const loose = [${
    loose.length
      ? `
${loose
  .map((m) => {
    const te = tableRef(m);
    const vias = looseReferrers(ir, model.name).filter((r) => r.model === m.name);
    return `    { ${labelled(m)}, count: tx.select({ n: count() }).from(${te}).where(and(${anyOf(vias.map((r) => `eq(${te}.${r.via}Id, id)`))}${liveIn(m)})).get()?.n ?? 0 },`;
  })
  .join("\n")}
  ].filter((e) => e.count > 0)`
      : "] as { model: string; label: string; plural: string; count: number }[]"
  };
  return { id, title, ${labelled(model).replace(/, plural: .*$/, "")}, with: with_, loose, together: ${together}, missing: [${missing().join(", ")}] };
}
`;
}

/** What the counts of the references a delete empties read of the model (docs/design/delete-together.md). */
export interface ClearedBlock {
  ir: SpecIR;
  model: ModelIR;
  uiOf: (m: ModelIR) => string;
  anyOf: (conditions: string[]) => string;
}

/** Whether deleting the model's records empties a reference, and whether emptying its trash does. */
export function clearsOf(ir: SpecIR, model: ModelIR): { deleted: boolean; forGood: boolean } {
  const loose = (m: string) => looseReferrers(ir, m).length > 0;
  return {
    deleted: loose(model.name),
    forGood:
      Boolean(model.trash) && [model, ...trashedMembers(ir, model)].some((m) => loose(m.name)),
  };
}

/** The models whose records in the trash go for good with one of the model's. */
function trashedMembers(ir: SpecIR, model: ModelIR): ModelIR[] {
  return [...new Set(trashGroup(ir, model.name).map((e) => e.model))]
    .filter((m) => m !== model.name)
    .map((m) => modelNamed(ir, m))
    .filter((m) => m.trash);
}

/**
 * The records that point to `target`'s `ids` with a reference they can do without, counted by
 * kind; `goes` is the condition that leaves out those of a kind that go themselves.
 */
function clearedOf(
  c: ClearedBlock,
  target: ModelIR,
  ids: string,
  goes: (m: ModelIR) => string | undefined,
): string {
  const { ir, uiOf, anyOf } = c;
  const referrers = looseReferrers(ir, target.name);
  const kinds = [...new Set(referrers.map((r) => r.model))].map((m) => modelNamed(ir, m));
  const counts = kinds.map((m) => {
    const tm = tableRef(m);
    const points = anyOf(
      referrers.filter((r) => r.model === m.name).map((r) => `inArray(${tm}.${r.via}Id, ${ids})`),
    );
    const left = goes(m);
    return `        { model: ${JSON.stringify(m.name)}, label: ${uiOf(m)}.label, plural: ${uiOf(m)}.pluralLabel, count: db.select({ n: count() }).from(${tm}).where(${left ? `and(${points}, ${left})` : points}).get()?.n ?? 0 },`;
  });
  return `      { model: ${JSON.stringify(target.name)}, label: ${uiOf(target)}.label, loose: [
${counts.join("\n")}
      ] },`;
}

/**
 * What deleting the records `ids` empties. Into the trash, a reference from a record that is there
 * already shows nothing new; for good, it is emptied there too.
 */
export function clearedList(c: ClearedBlock): string {
  const { model } = c;
  return clearedOf(c, model, "ids", (m) => {
    const left = [
      ...(m === model ? [`notInArray(${tableRef(m)}.id, ids)`] : []),
      ...(model.trash && m.trash ? [`isNull(${tableRef(m)}.deletedAt)`] : []),
    ];
    return left.length ? left.join(", ") : undefined;
  });
}

/** What removing the records `ids` for good empties, with those in the trash that go along (`pointsAt`). */
export function clearedForGoodList(
  c: ClearedBlock & { pointsAt: (m: string, path: string[]) => string },
): string {
  const { ir, model, pointsAt } = c;
  const members = trashedMembers(ir, model);
  const going = (m: ModelIR) => {
    if (m === model) return "ids";
    const tm = tableRef(m);
    return `db.select({ id: ${tm}.id }).from(${tm}).where(and(isNotNull(${tm}.deletedAt), ${pointsAt(m.name, [m.name])}))`;
  };
  return [model, ...members]
    .filter((m) => looseReferrers(ir, m.name).length)
    .map((target) =>
      clearedOf(c, target, going(target), (m) =>
        m === model || members.includes(m)
          ? `notInArray(${tableRef(m)}.id, ${going(m)})`
          : undefined,
      ),
    )
    .join("\n");
}

/** What rootInTrash reads: the roots whose group the model is in (docs/design/delete-together.md). */
export interface RootsBlock {
  roots: ModelIR[];
  t: Texts;
}

/** The group stays together even where the viewer may see only the kind of record. */
export function rootTitle(root: ModelIR, t: Texts): string {
  const { data, label } = names(root, t);
  const title = titleField(root);
  const table = tableRef(root);
  const value = title === "id" ? `'#' || \${${table}.id}` : `\${${table}.${title}}`;
  return `sql<string>\`case when \${${data}.scoped(viewer) ?? sql\`1\`} then ${value} else \${${JSON.stringify(label)}} end\``;
}

/** rootInTrash: the record one went to the trash with, while it is still there. */
export function rootInTrashFunction(c: RootsBlock): string {
  const { roots, t } = c;
  return `
/** The record one went to the trash with, while it is still there: its label and title, by the mark ("Customer:12"). */
function rootInTrash(tag: string, viewer: Viewer | null = null): string | undefined {
  const [model, id] = tag.split(":");
  switch (model) {
${roots
  .map((r) => {
    const tr = tableRef(r);
    return `    case "${r.name}": {
      const root = db.select({ deletedAt: ${tr}.deletedAt, title: ${rootTitle(r, t)} }).from(${tr}).where(eq(${tr}.id, Number(id))).get();
      return root?.deletedAt ? \`${templateText(names(r, t).label)}:\${root.title ?? id}\` : undefined;
    }`;
  })
  .join("\n")}
    default:
      return undefined;
  }
}
`;
}
