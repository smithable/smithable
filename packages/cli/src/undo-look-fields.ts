import { isDeepStrictEqual } from "node:util";
import { EditError, YamlEditor, type YamlValue } from "@smithable/core";

type Value = YamlValue | undefined;

const mapping = (value: Value): value is Record<string, YamlValue> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const field = (value: Value, key: string): Value =>
  mapping(value) && Object.hasOwn(value, key) ? value[key] : undefined;

/** Undo only the changed UX fields. Adjacent fields and YAML formatting remain as they are now. */
export function undoLookFields(current: string, after: string, before: string): string | undefined {
  const edit = new YamlEditor(current);
  const reverse = (now: Value, written: Value, previous: Value, path: string[]): boolean => {
    if (isDeepStrictEqual(written, previous) || isDeepStrictEqual(now, previous)) return true;
    if (
      [now, written, previous].every((value) => value === undefined || mapping(value)) &&
      (mapping(written) || mapping(previous))
    ) {
      const keys = new Set([
        ...Object.keys(mapping(written) ? written : {}),
        ...Object.keys(mapping(previous) ? previous : {}),
      ]);
      return [...keys].every((key) =>
        reverse(field(now, key), field(written, key), field(previous, key), [...path, key]),
      );
    }
    if (!isDeepStrictEqual(now, written) || path.length === 0) return false;
    edit.put(path, previous, { prune: 0 });
    return true;
  };

  try {
    const written = new YamlEditor(after).get([]) as Value;
    const previous = new YamlEditor(before).get([]) as Value;
    return reverse(edit.get([]) as Value, written, previous, []) ? edit.text : undefined;
  } catch (error) {
    if (error instanceof EditError) return undefined;
    throw error;
  }
}
