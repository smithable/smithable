// A standard action's condition, and the values it asks for: their keys and their choices.

import { type FieldIR, type SpecIR, type StandardActionIR, USER_MODEL } from "@smithable/core";
import { wantedCode } from "../data/helpers.js";
import { dataKey, modelNamed, names, type Texts } from "../shared.js";

/** The stored keys an action's condition reads (a reference by its key, assigneeId). */
export function whenKeys(action: StandardActionIR, ir: SpecIR): string[] {
  const model = modelNamed(ir, action.on);
  return Object.keys(action.when ?? {}).map((field) => {
    const f = model.fields.find((x) => x.name === field);
    return f ? dataKey(f) : field;
  });
}

/** Whether the condition names the person signed in (ME() or not ME()), so fits needs the viewer. */
export const whenNamesViewer = (action: StandardActionIR): boolean =>
  Object.values(action.when ?? {}).some((w) => w === "ME()" || w === "not ME()");

/** Whether a standard action's condition fits a record, as code on the stored row and the viewer. */
export function fitsCode(action: StandardActionIR, ir: SpecIR): string {
  const model = modelNamed(ir, action.on);
  const tests = Object.entries(action.when ?? {}).map(([field, wanted]) => {
    const f = model.fields.find((x) => x.name === field);
    if (f?.type.kind === "relation") {
      // A reference: empty, set, the viewer's own, or anyone's but the viewer's (also empty). An
      // API key is a role and no person (kit/access's personOf): the action's own rule refuses it
      // (`person`), so neither is ever asked for one.
      const key = dataKey(f);
      if (wanted === "none") return `row.${key} == null`;
      if (wanted === "any") return `row.${key} != null`;
      if (wanted === "ME()") return `viewer != null && row.${key} === viewer.id`;
      return `(viewer == null || row.${key} !== viewer.id)`;
    }
    return Array.isArray(wanted)
      ? `${JSON.stringify(wanted)}.includes(String(row.${field}${wanted.includes("") ? ' ?? ""' : ""}))`
      : wantedCode(`row.${field}`, wanted);
  });
  return tests.length ? tests.join(" && ") : "true";
}

/** Whether running it makes a record: a copy, or what it adds. Sent twice, it would make two. */
export const makesRecords = (action: StandardActionIR): boolean =>
  Boolean(action.copy || action.add?.length);

/**
 * A standard action (docs/design/actions.md): it loads the record through the model's data
 * functions (so access and the public condition apply), checks its condition, works out the new
 * values on the record as it was and saves them with the same update the edit form uses.
 */
/** The values a standard action asks for: the record's own, then each added record's (`Model.field`). */
export function askedFields(
  action: StandardActionIR,
): { model: string; field: string; key: string }[] {
  return [
    ...[...action.set, ...(action.copy ?? [])]
      .filter((v) => "asked" in v)
      .map((v) => ({ model: action.on, field: v.field, key: v.field })),
    // What the change makes required (record-rules.md §3), asked as the action's own fields are.
    ...(action.asksRequired ?? []).map((field) => ({ model: action.on, field, key: field })),
    ...(action.add ?? []).flatMap((a) =>
      a.values
        .filter((v) => "asked" in v)
        .map((v) => ({ model: a.model, field: v.field, key: `${a.model}.${v.field}` })),
    ),
  ];
}

/** Whether a timer runs the action, which then has nobody to ask: it is given null for the asked values. */
export const timed = (action: StandardActionIR, ir: SpecIR) =>
  ir.timers.some((timer) => timer.run === action.name);

/** Whether a timer that runs the action also tells of it: its mail is queued in the action's own transaction. */
export const tellsAfter = (action: StandardActionIR, ir: SpecIR) =>
  ir.timers.some(
    (timer) =>
      timer.run === action.name &&
      ir.outgoing.some((o) => "timer" in o.when && o.when.timer === timer.name),
  );

/**
 * The asked values under the keys their forms and schemas use: a reference's is its stored key
 * (assigneeId), a plain field's its name; an added record's keeps its model in front.
 */
export function askedKeys(action: StandardActionIR, ir: SpecIR) {
  return askedFields(action).map((x) => {
    const field = modelNamed(ir, x.model).fields.find((f) => f.name === x.field) as FieldIR;
    const stored = dataKey(field);
    return {
      ...x,
      field: stored,
      key: x.key === x.field ? stored : `${x.model}.${stored}`,
      fieldSpec: field,
    };
  });
}

/**
 * The choices for the references an action asks for (a record's combobox, the people chooser),
 * loaded when its dialog opens: imports and the entries, or none when it asks for no reference.
 */
export function askOptions(action: StandardActionIR, ir: SpecIR, t: Texts) {
  const imports = new Map<string, string>();
  const entries = askedKeys(action, ir).flatMap((x) => {
    const field = x.fieldSpec;
    if (field.type.kind !== "relation") return [];
    if (field.type.model === USER_MODEL) {
      // The people only for who may change everyone's records of the field's model (T3261), whose
      // record it is among them: its form's own list.
      const asked = modelNamed(ir, x.model);
      const own = names(asked, t);
      const options = field.name === asked.ownedBy ? own.ownerOptions : own.userOptions;
      imports.set(options, own.module);
      return [`${JSON.stringify(x.key)}: await ${options}()`];
    }
    const target = names(modelNamed(ir, field.type.model), t);
    imports.set(target.options, target.module);
    return [`${JSON.stringify(x.key)}: await ${target.options}()`];
  });
  return entries.length ? { imports, entries } : undefined;
}
