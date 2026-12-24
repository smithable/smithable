// A split (../actions.ts): one record becomes two.
import { type Entry, type ParseContext, readNameList, readString } from "../../context.js";
import {
  type FieldIR,
  isSound,
  type ModelIR,
  type SemanticText,
  type StandardActionIR,
  storesFiles,
  storesPictures,
} from "../../ir.js";
import { capitalize } from "../../naming.js";
import { didYouMean } from "../../suggest.js";

/**
 * A split (docs/design/intents.md §4): `split: <Model>` with `move`, the list whose picked records
 * go to the new record, and `copy`, the stored fields the new record takes from the old; without
 * `copy` it takes every stored field but the unique, the sequences, the app's, the pictures, the
 * documents and the lists. The new record is made as any record is, so a required field it would
 * not get refuses the split.
 */
export function readSplitAction(
  ctx: ParseContext,
  where: string,
  byKey: Map<string, Entry>,
  models: ModelIR[],
  common: Pick<StandardActionIR, "name" | keyof SemanticText>,
): StandardActionIR | undefined {
  const entry = byKey.get("split") as Entry;
  const name = readString(ctx, entry.value, `"split" of ${where}`);
  if (name === undefined) return undefined;
  if (name === "User") {
    ctx.error(entry.value, "invalid-action", "Users cannot be split: they are who signs in.");
    return undefined;
  }
  const model = models.find((m) => m.name === name);
  if (!model) {
    ctx.error(
      entry.value,
      "unknown-model",
      `There is no model named "${name}".`,
      didYouMean(
        name,
        models.map((m) => m.name),
      ),
    );
    return undefined;
  }
  ctx.reference("model", name, entry.value);
  const isList = (f: FieldIR) => f.type.kind === "relation" && f.type.many;
  const moveEntry = byKey.get("move");
  if (!moveEntry) {
    ctx.error(
      entry.keyNode,
      "missing-key",
      `${capitalize(where)} needs "move": the list of ${name} whose picked records go to the new record.`,
    );
    return undefined;
  }
  const move = readString(ctx, moveEntry.value, `"move" of ${where}`);
  if (move === undefined) return undefined;
  if (!model.fields.some((f) => f.name === move && isList(f))) {
    ctx.error(
      moveEntry.value,
      "invalid-action",
      `"move" of ${where}: ${name} has no list named "${move}".`,
      didYouMean(
        move,
        model.fields.filter(isList).map((f) => f.name),
      ),
    );
    return undefined;
  }
  // Why a field is not copied: it is no stored value of its own, or the new record gets its own.
  const uncopiable = (f: FieldIR) =>
    f.formula
      ? "it is computed"
      : isList(f)
        ? "it is a list"
        : f.unique
          ? "it is unique, so the new record gets its own"
          : f.sequence || f.byApp
            ? "the app gives it"
            : storesPictures(f)
              ? "it is a picture"
              : storesFiles(f)
                ? `it is a ${isSound(f) ? "sound" : "document"}`
                : undefined;
  const copyEntry = byKey.get("copy");
  const copy: string[] = [];
  if (!copyEntry) copy.push(...model.fields.filter((f) => !uncopiable(f)).map((f) => f.name));
  else {
    let ok = true;
    for (const { name: key, at } of readNameList(ctx, copyEntry.value, `"copy" of ${where}`)) {
      const field = model.fields.find((f) => f.name === key);
      const why = field ? uncopiable(field) : undefined;
      if (!field) {
        ctx.error(
          at,
          "unknown-field",
          `"copy" of ${where}: ${name} has no field named "${key}".`,
          didYouMean(
            key,
            model.fields.filter((f) => !uncopiable(f)).map((f) => f.name),
          ),
        );
        ok = false;
      } else if (why) {
        ctx.error(at, "invalid-action", `"copy" of ${where}: ${key} is not copied, ${why}.`);
        ok = false;
      } else if (copy.includes(key)) {
        ctx.error(at, "invalid-action", `"copy" of ${where} names ${key} twice.`);
        ok = false;
      } else copy.push(key);
    }
    if (!ok) return undefined;
  }
  // Fields unique together, all copied, would make the new record a repeat of the old.
  const together = (model.unique ?? []).find((u) => u.fields.every((f) => copy.includes(f)));
  if (together) {
    ctx.error(
      (copyEntry ?? entry).value,
      "invalid-action",
      `${capitalize(where)}: ${together.fields.join(" and ")} are unique together, and the new ${name} would take them all; leave one out of "copy".`,
    );
    return undefined;
  }
  const missing = model.fields.find(
    (f) =>
      f.required &&
      !f.formula &&
      !f.sequence &&
      !f.byApp &&
      f.default === undefined &&
      !f.defaultFormula &&
      !f.defaultMe &&
      !isList(f) &&
      !copy.includes(f.name),
  );
  if (missing) {
    const why = uncopiable(missing);
    ctx.error(
      (copyEntry ?? entry).value,
      "invalid-action",
      why
        ? `${capitalize(where)}: a new ${name} needs ${missing.name}, and ${why}, so the split cannot give it.`
        : `${capitalize(where)}: a new ${name} needs ${missing.name}, which the split does not give it; name it in "copy".`,
    );
    return undefined;
  }
  return {
    ...common,
    custom: false,
    input: [],
    on: name,
    set: [],
    split: { move, copy },
  };
}
