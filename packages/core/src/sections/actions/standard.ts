// A standard action (../actions.ts): it sets, adds or copies records, with no code.

import { isScalar, type ParsedNode } from "yaml";
import { readCondition } from "../../condition.js";
import {
  type Entry,
  mapEntries,
  type ParseContext,
  readNameList,
  readString,
} from "../../context.js";
import {
  type ActionAddIR,
  type ActionValueIR,
  type Condition,
  type FieldIR,
  type ModelIR,
  type SemanticText,
  type StandardActionIR,
  USER_MODEL,
  uploadKind,
} from "../../ir.js";
import { article, capitalize } from "../../naming.js";
import { missingIn } from "../../plain.js";
import { didYouMean } from "../../suggest.js";
import { readSetValue } from "../field-type.js";

/** Fields an action cannot set: computed, references, lists, pictures. */
function unsettable(field: FieldIR): string | undefined {
  if (field.formula) return "it is computed";
  if (field.type.kind === "relation") return "it is a reference";
  const kind = uploadKind(field);
  return kind && `it is a ${kind}`;
}

export function readStandardAction(
  ctx: ParseContext,
  where: string,
  keyNode: ParsedNode,
  byKey: Map<string, Entry>,
  models: ModelIR[],
  common: Pick<StandardActionIR, "name" | keyof SemanticText>,
): StandardActionIR | undefined {
  for (const key of ["input", "output"]) {
    const entry = byKey.get(key);
    if (entry)
      ctx.error(
        entry.keyNode,
        "invalid-action",
        `${capitalize(where)} sets fields of a record, so it has no "${key}"; a custom action (custom: true) takes input and output.`,
      );
  }
  const on = byKey.get("on");
  const set = byKey.get("set");
  const addEntry = byKey.get("add");
  const copyEntry = byKey.get("copy");
  const withEntry = byKey.get("with");
  if (!on || (!set && !addEntry && !copyEntry)) {
    ctx.error(
      (on ?? set ?? addEntry ?? copyEntry)?.keyNode ?? keyNode,
      "missing-key",
      `${capitalize(where)} needs "on" (the model whose record it changes) and "set" (the new values), "add" (a related record to create), both, or "copy" (a new record from this one).`,
    );
    return undefined;
  }
  // It changes this record or makes a new one, never both.
  if (copyEntry && (set || addEntry)) {
    ctx.error(
      copyEntry.keyNode,
      "invalid-action",
      `${capitalize(where)} makes a copy ("copy") or changes the record ("set", "add"), not both.`,
    );
    return undefined;
  }
  if (withEntry && !copyEntry) {
    ctx.error(
      withEntry.keyNode,
      "invalid-action",
      `"with" of ${where} names lists a copy takes along; it needs "copy".`,
    );
    return undefined;
  }
  const modelName = readString(ctx, on.value, `"on" of ${where}`);
  if (modelName === undefined) return undefined;
  const model = models.find((m) => m.name === modelName);
  if (model) ctx.reference("model", modelName, on.value);
  if (!model) {
    ctx.error(
      on.value,
      "unknown-model",
      `"on" of ${where}: there is no model named "${modelName}".`,
      didYouMean(
        modelName,
        models.map((m) => m.name),
      ),
    );
    return undefined;
  }
  const whenEntry = byKey.get("when");
  const when = whenEntry
    ? readCondition(ctx, whenEntry.value, `"when" of ${where}`, model, true, true)
    : undefined;
  let failed = false;
  const read = (entry: Entry, target: ModelIR, what: string, skip?: string) => {
    const before = ctx.diagnostics.filter((d) => d.severity === "error").length;
    const values = readValues(ctx, entry, target, model, models, what, skip);
    if (ctx.diagnostics.filter((d) => d.severity === "error").length > before) failed = true;
    return values;
  };
  const values = set ? read(set, model, `"set" of ${where}`) : [];
  if (set && !values.length && !failed)
    ctx.error(
      set.value,
      "invalid-set",
      `"set" of ${where} needs at least one field and its new value.`,
    );
  const add: ActionAddIR[] = [];
  for (const { key, keyNode: at, value } of addEntry
    ? (mapEntries(ctx, addEntry.value, `"add" of ${where}`) ?? [])
    : []) {
    const target = models.find((m) => m.name === key);
    if (target) ctx.reference("model", key, at);
    if (!target) {
      ctx.error(
        at,
        "unknown-model",
        `"add" of ${where}: there is no model named "${key}".`,
        didYouMean(
          key,
          models.map((m) => m.name),
        ),
      );
      failed = true;
      continue;
    }
    // The new record hangs off the record the action runs on, through its one reference to it.
    const back = target.fields.filter(
      (f) => f.type.kind === "relation" && !f.type.many && f.type.model === model.name,
    );
    if (back.length !== 1) {
      ctx.error(
        at,
        "invalid-add",
        `"add" of ${where}: ${key} must refer to ${model.name} exactly once to be added to it (it does ${back.length === 0 ? "not" : `${back.length} times`}).`,
      );
      failed = true;
      continue;
    }
    const reference = back[0]?.name as string;
    const what = `${key} in "add" of ${where}`;
    const added = read({ key, keyNode: at, value } as Entry, target, what, reference);
    const given = new Set(added.map((v) => v.field));
    // The app fills a User or an address owner left out (the viewer's own, or the record's the
    // action adds beside: support-portal-path.md §2), as a form's create does.
    const missing = target.fields.filter(
      (f) =>
        f.required &&
        f.name !== reference &&
        !(f.name === target.ownedBy && target.ownerKind !== "through") &&
        !f.formula &&
        !f.sequence &&
        f.default === undefined &&
        !f.defaultFormula &&
        !(f.type.kind === "relation" && f.type.many) &&
        !given.has(f.name),
    );
    // A reference cannot be set or asked: a model that needs another one is out of reach for now.
    const otherReference = missing.find((f) => f.type.kind === "relation");
    if (otherReference) {
      ctx.error(
        at,
        "invalid-add",
        `"add" of ${where}: ${key} also needs ${otherReference.name}, another required reference, which an action cannot fill yet; a model with another required reference cannot be added by an action.`,
      );
      failed = true;
      continue;
    }
    if (missing.length) {
      ctx.error(
        at,
        "invalid-add",
        `Adding ${article(key)} needs a value for ${missing.map((f) => f.name).join(", ")}, or ask for ${missing.length > 1 ? "them" : "it"} (a key with no value).`,
      );
      failed = true;
      continue;
    }
    add.push({ model: key, reference, values: added });
  }
  const copy = copyEntry
    ? readCopy(ctx, where, copyEntry, model, (v) => read(v, model, `"copy" of ${where}`))
    : undefined;
  const lists = withEntry && copy ? readWith(ctx, where, withEntry, model, models) : undefined;
  if (copyEntry && (!copy || (withEntry && !lists))) failed = true;
  if (failed) return undefined;
  // Only when every value is one the condition already requires does the action change nothing.
  if (!copy && !add.length && values.every((v) => "value" in v && when?.[v.field] === v.value))
    ctx.warning(
      set?.value ?? keyNode,
      "action-changes-nothing",
      `${capitalize(where)} runs only on records that already have the values it sets: it leaves the record as it was.`,
    );
  const rules = byKey.get("rules");
  if (rules)
    ctx.warning(
      rules.keyNode,
      "rules-not-enforced",
      `The rules of ${where} are documentation only: a standard action does what "set" and "add" say.`,
    );
  const asks = copy ? [] : requiredBy(model, when, values);
  return {
    ...common,
    custom: false,
    input: [],
    on: model.name,
    ...(when ? { when } : {}),
    set: values,
    ...(asks.length ? { asksRequired: asks } : {}),
    ...(add.length ? { add } : {}),
    ...(copy ? { copy } : {}),
    ...(lists?.length ? { with: lists } : {}),
  };
}

/**
 * The fields an action's change makes required (record-rules.md §3): a field required while the
 * record fits a condition that the record surely fits after the change (each value the action
 * sets, or its `when` allows only, is one the condition wants). Its dialog asks for them, with the
 * record's value filled in; one the action sets itself is not asked.
 */
function requiredBy(
  model: ModelIR,
  when: Condition | undefined,
  values: ActionValueIR[],
): string[] {
  const set = new Map(values.map((v) => [v.field, v]));
  const wantedBy = (wanted: Condition[string], value: unknown) =>
    typeof wanted === "boolean"
      ? value === wanted
      : (Array.isArray(wanted) ? wanted : [wanted]).includes(String(value));
  return model.fields
    .filter((f) => f.requiredWhen && !set.has(f.name))
    .filter((f) =>
      Object.entries(f.requiredWhen as Condition).every(([key, wanted]) => {
        const given = set.get(key);
        if (given && "value" in given) return wantedBy(wanted, given.value);
        const allowed = when?.[key];
        if (allowed === undefined || given) return false;
        return typeof allowed === "boolean"
          ? wantedBy(wanted, allowed)
          : (Array.isArray(allowed) ? allowed : [allowed]).every((v) => wantedBy(wanted, v));
      }),
    )
    .map((f) => f.name);
}

/**
 * Why a record of `model` cannot be copied by an action, if it cannot: a required uploaded file
 * (a copy starts without: notCopied), or a required unique field the copy does not give a new
 * value. `values` are the copy's own; a list's records (none) get nothing asked.
 */
function copyGap(model: ModelIR, values: ActionValueIR[] | undefined): string | undefined {
  for (const f of model.fields) {
    // A number counting up is the copy's own already.
    if (!f.required || f.formula || f.sequence) continue;
    const kind = uploadKind(f);
    if (kind)
      return `${model.name}.${f.name} is a required ${kind}, which a copy starts without: ${model.name} cannot be copied by an action yet.`;
    const given = values?.find((v) => v.field === f.name);
    if (f.unique && !(given && ("formula" in given || "asked" in given)))
      return values
        ? `A copy needs its own ${f.name} (it is unique): give it in copy as a formula, or ask for it.`
        : `${model.name}.${f.name} is unique and required, and nothing can be asked for a list's records: ${model.name} cannot come along in a copy.`;
  }
  return undefined;
}

function readCopy(
  ctx: ParseContext,
  where: string,
  entry: Entry,
  model: ModelIR,
  read: (entry: Entry) => ActionValueIR[],
): ActionValueIR[] | undefined {
  // "copy: {}" (or nothing) copies as is.
  const empty = entry.value === null || (isScalar(entry.value) && entry.value.value === null);
  const values = empty ? [] : read(entry);
  const gap = copyGap(model, values);
  if (!gap) return values;
  ctx.error(entry.keyNode, "invalid-copy", `"copy" of ${where}: ${gap}`);
  return undefined;
}

function readWith(
  ctx: ParseContext,
  where: string,
  entry: Entry,
  model: ModelIR,
  models: ModelIR[],
): string[] | undefined {
  const names: string[] = [];
  let ok = true;
  for (const { name, at } of readNameList(ctx, entry.value, `"with" of ${where}`)) {
    const field = model.fields.find((f) => f.name === name);
    if (!field || field.type.kind !== "relation" || !field.type.many) {
      ctx.error(
        at,
        "invalid-copy",
        `"with" of ${where}: ${model.name} has no list named "${name}".`,
        ...missingIn(
          model.name,
          "list",
          name,
          model.fields.filter((f) => f.type.kind === "relation" && f.type.many).map((f) => f.name),
        ),
      );
      ok = false;
      continue;
    }
    const listed = models.find((m) => m.name === (field.type as { model: string }).model);
    const gap = listed && copyGap(listed, undefined);
    if (gap) {
      ctx.error(at, "invalid-copy", `"with" of ${where}: ${gap}`);
      ok = false;
      continue;
    }
    names.push(name);
  }
  return ok ? names : undefined;
}

/**
 * The values of `set`, or of one record in `add`: a literal the field accepts, a formula worked
 * out on the record the action runs on (as a default is), or nothing, to ask the person for it.
 */
export function readValues(
  ctx: ParseContext,
  entry: Entry,
  target: ModelIR,
  record: ModelIR,
  models: ModelIR[],
  what: string,
  reference?: string,
): ActionValueIR[] {
  const values: ActionValueIR[] = [];
  for (const { key, keyNode: at, value } of mapEntries(ctx, entry.value, what) ?? []) {
    const field = target.fields.find((f) => f.name === key);
    if (!field) {
      ctx.error(
        at,
        "unknown-field",
        `${what}: ${target.name} has no field named "${key}".`,
        ...missingIn(
          target.name,
          "field",
          key,
          target.fields.filter((f) => !unsettable(f)).map((f) => f.name),
        ),
      );
      continue;
    }
    if (key === reference) {
      ctx.error(
        at,
        "invalid-add",
        `${what}: ${key} is filled with the record the action runs on; leave it out.`,
      );
      continue;
    }
    const raw = isScalar(value) ? value.value : value === null ? null : undefined;
    // ME(): the person who pressed the button, the one reference an action sets (§10).
    if (typeof raw === "string" && raw.replace(/\s/g, "") === "ME()") {
      if (field.type.kind === "relation" && field.type.model === USER_MODEL && !field.type.many)
        values.push({ field: key, me: true });
      else ctx.error(value, "invalid-set", `${what}: ME() is a person: ${key} must refer to User.`);
      continue;
    }
    // A reference with no value is asked for, with the form's own control for it (a record's
    // combobox, the people chooser): the dialog needs nothing new (record-rules.md §4). A
    // literal reference stays refused: a record's id in a spec means nothing.
    if (
      (raw === null || raw === "") &&
      field.type.kind === "relation" &&
      !field.type.many &&
      !field.formula
    ) {
      values.push({ field: key, asked: true });
      continue;
    }
    const why =
      field.sequence && (raw === null || raw === "") ? "the app counts it up" : unsettable(field);
    if (why) {
      ctx.error(at, "invalid-set", `${what}: ${target.name}.${key} cannot be set, ${why}.`);
      continue;
    }
    // No value: the person is asked for it when they press the button.
    if (raw === null || raw === "") {
      values.push({ field: key, asked: true });
      continue;
    }
    if (typeof raw !== "string" && typeof raw !== "number" && typeof raw !== "boolean") {
      ctx.error(
        value,
        "invalid-set",
        `${what}: ${key} must be a single value, a formula or nothing (asked for).`,
      );
      continue;
    }
    const set = readSetValue(ctx, value, what, field, raw, record, models);
    if (set && field.sequence)
      ctx.warning(
        at,
        "sequence-assignment",
        `${what}: the app counts up ${target.name}.${key} and ignores this value. Leave the field out of the action.`,
      );
    if (set) values.push(set);
  }
  return values;
}
