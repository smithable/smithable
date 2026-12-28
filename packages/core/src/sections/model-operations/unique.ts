// setUnique (../model-operations.ts): two or more fields of a model unique together, among one
// owner's records or in the whole app.

import type { YamlValue } from "../../edit.js";
import { isUpload } from "../../ir.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { called, noField, noSuch } from "../../plain.js";

/**
 * Fields unique together (docs/design/uniqueness.md): no two records of the model hold the same
 * values in all of them, among one owner's records or in the whole app. One rule per set of fields;
 * naming the same set again changes where, --remove takes it away.
 */
export const setUnique: Operation<{
  model: string;
  fields: string[];
  scope?: "owner" | "app";
  remove?: boolean;
}> = {
  name: "setUnique",
  sets: [
    "smithable.yml:models.*.unique",
    "smithable.yml:models.*.unique.*",
    "smithable.yml:models.*.unique.*.*",
    "smithable.yml:models.*.unique.*.fields",
    "smithable.yml:models.*.unique.*.fields.*",
    "smithable.yml:models.*.unique.*.scope",
  ],
  summary:
    "Make two or more fields of a model unique together: no two records hold the same values in all of them, among one owner's records (owner), in the whole app (app), or as the access says; --remove takes the rule away. One field alone is unique through setFieldRules.",
  schema: {
    type: "object",
    required: ["model", "fields"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      fields: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        description: "Two or more of the model's stored fields.",
      },
      scope: {
        enum: ["owner", "app"],
        description:
          "owner: among one owner's records; app: in the whole app. Left out: as the access says, like a field's unique: true.",
      },
      remove: { type: "boolean", description: "true removes the rule for these fields." },
    },
  },
  positional: ["model", "fields"],
  describe: ({ model, fields, scope, remove }) =>
    remove
      ? `Let ${model} records share the same ${fields.join(" and ")}`
      : `No two ${model} records with the same ${fields.join(" and ")}${scope === "owner" ? " for one owner" : scope === "app" ? " in the whole app" : ""}`,
  destructive: () => false,
  apply({ spec }, { model, fields, scope, remove }, ir) {
    const found = ir.models.find((m) => m.name === model);
    if (!found) throw noSuch("model", model, ir);
    const names = [...new Set(fields)];
    if (names.length < 2) throw new OperationError("Name two or more different fields.");
    for (const name of names) {
      const f = found.fields.find((x) => x.name === name);
      if (!f) throw noField(model, name, ir);
      if (remove) continue;
      if (f.formula || isUpload(f) || (f.type.kind === "relation" && f.type.many))
        throw new OperationError(
          `${model}.${name} cannot be part of the rule: a computed field, a picture, a file or a list of records is not stored as one value.`,
        );
      if (f.unique)
        throw new OperationError(
          `${model}.${name} is unique by itself already; remove that first.`,
        );
    }
    const same = (a: string[]) => a.length === names.length && a.every((n) => names.includes(n));
    const path = ["models", model, "unique"];
    const current = spec.has(path) ? spec.get(path) : [];
    const entries: { fields: string[]; scope?: string }[] = (
      Array.isArray(current) ? current : []
    ).map((e) =>
      Array.isArray(e) ? { fields: e.map(String) } : (e as { fields: string[]; scope?: string }),
    );
    const at = entries.findIndex((e) => same(e.fields));
    if (remove) {
      if (at < 0)
        throw new OperationError(`${model} has no such rule for ${names.join(" and ")}.`, {
          plain: `${called(model)} has no rule that ${names.map(called).join(" and ")} are unique together. It may have been removed already.`,
        });
      entries.splice(at, 1);
    } else if (at < 0) entries.push({ fields: names, scope });
    else entries[at] = { fields: names, scope };
    const value = entries.map((e) => (e.scope ? { fields: e.fields, scope: e.scope } : e.fields));
    if (value.length === 0) spec.remove(path);
    else spec.put(path, value as YamlValue);
    return [];
  },
};
