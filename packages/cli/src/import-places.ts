// Whether the records an import adds find their place: a capacity's (docs/design/booking.md §6) and a
// schedule's time (docs/design/appointments.md §4), counted with what the database has and with the
// file's own rows before them. The app's create checks both; an import writes past it.
import type { DatabaseSync } from "node:sqlite";
import {
  fieldColumn,
  recordTable,
  type StoredValue,
  storedValue,
} from "@smithable/adapter-tanstack";
import {
  type Condition,
  type FieldIR,
  humanize,
  type ImportRefusal,
  type ModelIR,
  type SpecIR,
} from "@smithable/core";

type Stored = Record<string, unknown>;

const fieldOf = (model: ModelIR, name: string) =>
  model.fields.find((f) => f.name === name) as FieldIR;
const targetOf = (ir: SpecIR, field: FieldIR) =>
  ir.models.find((m) => field.type.kind === "relation" && m.name === field.type.model) as ModelIR;

/** Whether a stored record fits a condition, as the app's own check reads it. */
const fits = (model: ModelIR, condition: Condition | undefined, row: Stored) =>
  Object.entries(condition ?? {}).every(([name, wanted]) => {
    const value = row[fieldColumn(fieldOf(model, name))];
    return typeof wanted === "boolean"
      ? Boolean(value) === wanted
      : [wanted].flat().includes(String(value ?? ""));
  });

/** The rows that find no place, by their line, and why; the first of two for one place goes in. */
export function placesRefused(
  db: DatabaseSync,
  ir: SpecIR,
  model: ModelIR,
  rows: Record<string, StoredValue>[],
): ImportRefusal[] {
  const { capacity, occupies } = model;
  if (!capacity && !occupies) return [];
  // Each row as its table keeps it, with the defaults of what the file leaves out.
  const added = rows.map((row) =>
    Object.fromEntries(
      model.fields.map((f) => [
        fieldColumn(f),
        storedValue(
          f,
          row[f.name] ?? (f.default as StoredValue | undefined) ?? null,
          ir.app.timezone,
        ),
      ]),
    ),
  );
  /** What the database holds for a referenced record, without what is in the trash. */
  const held = (column: string, id: unknown) =>
    db
      .prepare(
        `SELECT * FROM "${recordTable(model)}" WHERE "${column}" = ?${model.trash ? " AND deleted_at IS NULL" : ""}`,
      )
      .all(id as number) as Stored[];
  /** A field of a referenced record. */
  const read = (target: ModelIR, field: string, id: unknown) =>
    db
      .prepare(
        `SELECT "${fieldColumn(fieldOf(target, field))}" AS value FROM "${recordTable(target)}" WHERE id = ?`,
      )
      .get(id as number)?.value;
  const refusals: ImportRefusal[] = [];
  if (capacity) {
    const per = fieldOf(model, capacity.per);
    const column = fieldColumn(per);
    const target = targetOf(ir, per);
    const left = new Map<unknown, number>();
    added.forEach((row, i) => {
      const id = row[column];
      if (id == null || !fits(model, capacity.where, row)) return;
      if (!left.has(id)) {
        const max =
          typeof capacity.max === "number"
            ? capacity.max
            : Number(read(target, capacity.max.split(".")[1] as string, id) ?? 0);
        left.set(id, max - held(column, id).filter((r) => fits(model, capacity.where, r)).length);
      }
      const places = left.get(id) as number;
      if (places > 0) left.set(id, places - 1);
      else
        refusals.push({
          line: i + 2,
          column: humanize(per.name),
          message: `No places left in this ${humanize(per.name).toLowerCase()}.`,
        });
    });
  }
  if (occupies) {
    const resource = fieldOf(model, occupies.resource);
    const column = fieldColumn(resource);
    const starts = fieldColumn(fieldOf(model, occupies.starts));
    const [own = "", further] = occupies.duration.split(".");
    const length = fieldOf(model, own);
    const minutes = (row: Stored) => {
      const value = row[fieldColumn(length)];
      return Number((further ? read(targetOf(ir, length), further, value) : value) ?? 0);
    };
    const gap = (targetOf(ir, resource).schedule?.gap ?? 0) * 60_000;
    const span = (row: Stored) => {
      const from = Number(row[starts]);
      return { from, until: from + minutes(row) * 60_000 };
    };
    const taken = new Map<unknown, { from: number; until: number }[]>();
    added.forEach((row, i) => {
      const id = row[column];
      if (id == null || row[starts] == null || !fits(model, occupies.while, row)) return;
      const its = span(row);
      // What is over holds nobody's time: records of earlier years come in as they were.
      if (its.until <= Date.now()) return;
      if (!taken.has(id))
        taken.set(
          id,
          held(column, id)
            .filter((r) => r[starts] != null && fits(model, occupies.while, r))
            .map(span),
        );
      const spans = taken.get(id) as { from: number; until: number }[];
      if (spans.some((t) => its.from < t.until + gap && its.until + gap > t.from))
        refusals.push({
          line: i + 2,
          column: humanize(occupies.starts),
          message: `This time of the ${humanize(resource.name).toLowerCase()} is taken.`,
        });
      else spans.push(its);
    });
  }
  return refusals;
}
