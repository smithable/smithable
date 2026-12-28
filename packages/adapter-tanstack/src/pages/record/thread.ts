import { type ModelIR, threadBindings } from "@smithable/core";
import { dataKey } from "../../shared.js";

/**
 * What a thread reads from the related model, by rule (conversation.md §2): the first long text
 * is the message, the first person (else email) the writer, the first two-valued choice the side
 * (its first value ours), files and pictures the attachments, other choices badges. `replies`:
 * whether the reply box can fill every required field (defaults, the app, the reference back).
 */
export function threadOf(target: ModelIR, owner: ModelIR) {
  // What the model's `thread` says, the rest by rule (core's threadBindings).
  const { body: text, author: writer, side, files, badges } = threadBindings(target);
  if (!text) return undefined;
  const replies = target.fields.every(
    (f) =>
      f === text ||
      !f.required ||
      f.formula ||
      f.default !== undefined ||
      f.defaultMe ||
      f.defaultFormula ||
      (f.type.kind === "relation" && f.type.model === owner.name && !f.type.many) ||
      files.includes(f),
  );
  return {
    text: dataKey(text),
    ...(writer ? { writer: dataKey(writer) } : {}),
    ...(side
      ? {
          side: {
            field: side.field.name,
            ours: side.ours,
            theirs:
              side.field.type.kind === "choice"
                ? side.field.type.values.find((v) => v !== side.ours)
                : undefined,
          },
        }
      : {}),
    files: files.map(dataKey),
    badges: badges.map(dataKey),
    replies,
  };
}
