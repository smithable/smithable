// What the plugins store, before an operation and after it (docs/design/plugin-version-and-follow.md
// §3, point 5). A plugin that names a model or a field after something in its section's value gives
// it a new name when that value follows a rename: the migration would then drop the old table or
// column and make an empty one, in an operation that says it loses nothing.
import { type FieldIR, type SpecIR, storageOf } from "./ir.js";
import { type KeptNames, namesAfter } from "./kept-rules.js";
import type { Effect } from "./operation.js";

/** A spec as read with its plugins. */
export interface PluggedSpec {
  ir: Pick<SpecIR, "models">;
  /**
   * What the plugins added, by place: a model ("models.Point") or a field on a model of
   * smithable.yml ("models.Customer.points"). Places in other sections store nothing.
   */
  added: ReadonlySet<string>;
}

/**
 * A model a plugin adds, or with `field` one stored field, that is not the same after the
 * operation. One that is gone or changed has its name from before, a new one its name after.
 */
export interface StoredChange {
  change: "gone" | "changed" | "new";
  model: string;
  field?: string;
}

interface Stored {
  model: string;
  field?: string;
  /** The key of the plugin's model a field is in; none for a field on a model of smithable.yml. */
  table?: string;
  /** What the column holds; empty for a model. */
  holds: string;
}

/**
 * Where what the plugins store differs between the two, the operation's own renames counted:
 * nothing when a rename only moved it along. A model that is gone or new is said once, without
 * its fields. A field differs when its type, its choices, the model it refers to, `required` or
 * `unique` does; the order of fields and of choices is no difference, nor is a computed field.
 */
export function pluginStorageChanges(
  before: PluggedSpec,
  after: PluggedSpec,
  effects: readonly Effect[],
): StoredChange[] {
  const was = storedByPlugins(before, namesAfter(effects));
  const now = storedByPlugins(after, namesAfter([]));
  const missing = (from: Map<string, Stored>, to: Map<string, Stored>, change: "gone" | "new") =>
    [...from]
      .filter(([key, { table }]) => !to.has(key) && (table === undefined || to.has(table)))
      .map(([, stored]) => said(change, stored));
  const changed = [...was]
    .filter(([key, { holds }]) => (now.get(key)?.holds ?? holds) !== holds)
    .map(([, stored]) => said("changed", stored));
  return [...missing(was, now, "gone"), ...changed, ...missing(now, was, "new")];
}

const said = (change: StoredChange["change"], { model, field }: Stored): StoredChange => ({
  change,
  model,
  ...(field === undefined ? {} : { field }),
});

/** The models and stored fields the plugins added, by the names `names` gives them. */
function storedByPlugins({ ir, added }: PluggedSpec, names: KeptNames): Map<string, Stored> {
  const stored = new Map<string, Stored>();
  for (const { name: model, fields } of ir.models) {
    const table = names.model(model) ?? model;
    const own = added.has(`models.${model}`);
    if (own) stored.set(table, { model, holds: "" });
    for (const f of fields) {
      if (storageOf(f) === "none" || !(own || added.has(`models.${model}.${f.name}`))) continue;
      stored.set(`${table}.${names.field(model, f.name) ?? f.name}`, {
        model,
        field: f.name,
        ...(own ? { table } : {}),
        holds: holds(f, names),
      });
    }
  }
  return stored;
}

function holds({ type, required, unique }: FieldIR, names: KeptNames): string {
  const kept =
    type.kind === "relation"
      ? (names.model(type.model) ?? type.model)
      : type.kind === "choice"
        ? [...type.values].sort()
        : type.name;
  return JSON.stringify([type.kind, kept, required, unique]);
}
