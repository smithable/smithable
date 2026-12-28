import type { Step } from "./draft-operations.js";

/**
 * Slips models make in the field shorthand, mended without a model: "unique!" for "! unique",
 * "required" for "!", a choice default written with "=" (the first value is the default),
 * prefixes like "choices:", other libraries' type names, "file[]" or "picture[]" for the
 * list types files and pictures, and a choice written as its label ("Garden", "needs repair") for
 * its value (garden, needsRepair; T2499: the commonest refusal that cost a draft a second call).
 */
export function repairFieldShorthand(text: string): string {
  let t = text.trim().replace(/^(?:choices?|enum|options?|type)\s*:\s*/i, "");
  t = t
    .replace(/\b(boolean)\b/g, "bool")
    .replace(/\b(integer)\b/g, "int")
    .replace(/\b(number|float|double)\b/g, "decimal");
  t = t
    .replace(/\b(timestamp|date-time|dateTime)\b/g, "datetime")
    .replace(/\b(str|varchar)\b/g, "string")
    .replace(/\blongtext\b/g, "text")
    .replace(/\b(picture|file)\s*\[\]/g, "$1s");
  // Other names for the stored kinds, when the whole type is one (a choice may hold the word).
  if (!t.includes("|"))
    t = t
      .replace(/^(?:image|photo)\b/, "picture")
      .replace(/^(?:attachment|document)\b/, "file")
      .replace(/^(?:images|photos)\b/, "pictures")
      .replace(/^(?:attachments|documents)\b/, "files");
  t = t
    .replace(/\s+required\b/g, "!")
    .replace(/\s*unique!/g, "! unique")
    .replace(/!\s*!/g, "!");
  if (t.includes("|")) {
    const m = /^(.*?)\s*=\s*["']?([A-Za-z0-9](?:[A-Za-z0-9 _-]*[A-Za-z0-9])?)["']?\s*$/.exec(t);
    const chosen = m?.[2] && choiceValue(m[2]);
    let values = (m?.[1] ?? t)
      .replace(/!|\bunique\b|["']/g, "")
      .split("|")
      .map((v) => choiceValue(v.trim()))
      .filter(Boolean);
    if (chosen && values.includes(chosen)) values = [chosen, ...values.filter((v) => v !== chosen)];
    t = values.join(" | ");
  }
  return t.replace(/\s+/g, " ").trim();
}

/** A choice's value from its label: plain words of letters and digits camelCased, others kept. */
const choiceValue = (label: string): string =>
  /^[a-z][a-zA-Z0-9]*$/.test(label) || !/^[A-Za-z][A-Za-z0-9]*(?:[ _-]+[A-Za-z0-9]+)*$/.test(label)
    ? label
    : label
        .split(/[ _-]+/)
        .map((word, i) =>
          i === 0
            ? word.toLowerCase()
            : word[0]?.toUpperCase() +
              (word === word.toUpperCase() ? word.slice(1).toLowerCase() : word.slice(1)),
        )
        .join("");

/** The step with its field shorthand mended, or undefined when nothing changed. */
/**
 * A value worked out from the model's other fields, written as a default ("money = quantity *
 * unitPrice"): the long form of a computed field. A default that names none of them (TODAY())
 * stays a default.
 */
export function computedField(
  text: string,
  others: string[],
): { type: string; formula: string } | undefined {
  const m = /^([^=]+?)\s*=\s*(.+)$/.exec(text.trim());
  if (!m?.[1] || !m[2] || m[1].includes("|")) return undefined;
  const formula = m[2].trim();
  if (!others.some((name) => new RegExp(`\\b${name}\\b`).test(formula))) return undefined;
  // A computed field is never entered: not required, not unique.
  const type = m[1].replace(/!|\bunique\b/g, "").trim();
  return /^\w+$/.test(type) ? { type, formula } : undefined;
}

/** A field's text whichever way it is written, to look for the names it uses. */
export const fieldText = (value: unknown) =>
  typeof value === "object" && value
    ? `${(value as { type: string }).type} = ${(value as { formula: string }).formula}`
    : String(value);

/** An addModel field added on its own: shorthand as the type, a computed field with its formula. */
export const fieldStep = (model: unknown, field: string, value: unknown): Step => ({
  op: "addField",
  args:
    typeof value === "object" && value
      ? { model, field, ...(value as { type: string; formula?: string }) }
      : { model, field, type: value },
});

/**
 * A field in the long form (a formula, bounds): its type mended as the shorthand is, and a
 * default written in the type ("int! = 3") moved to its own key when the form is the bounded one.
 */
export function repairLongField(value: Record<string, unknown>): Record<string, unknown> {
  if (typeof value.type !== "string") return value;
  const type = repairFieldShorthand(value.type);
  const m = /^(.*?)\s*=\s*(.+)$/.exec(type);
  // Only the bounded long form, or one with rules (by, locked, required), has a "default" key;
  // elsewhere "= x" is a default or a formula the shorthand's own checks sort out.
  const bounded =
    value.min !== undefined ||
    value.max !== undefined ||
    value.by !== undefined ||
    value.locked !== undefined ||
    value.required !== undefined;
  if (!m?.[1] || !m[2] || !bounded || "formula" in value || value.default !== undefined)
    return type === value.type ? value : { ...value, type };
  const raw = m[2].trim();
  const n = Number(raw);
  return { ...value, type: m[1].trim(), default: raw !== "" && !Number.isNaN(n) ? n : raw };
}

const AUTOMATIC_FIELDS = ["id", "owner", "createdAt", "updatedAt"];

export function repaired(step: Step): Step | undefined {
  if (step.op === "addModel" && step.args.fields && typeof step.args.fields === "object") {
    // Every model already has these: declaring them is a slip, left out. An owner that refers
    // to another model (a car's owner, a customer) is meant differently: its refusal goes back.
    const declared = step.args.fields as Record<string, unknown>;
    const given = Object.fromEntries(
      Object.entries(declared).flatMap(([k, v]): [string, unknown][] => {
        if (!AUTOMATIC_FIELDS.includes(k)) return [[k, v]];
        // An owner that refers to another model (a car's owner, a customer) is that model's
        // reference by its name: "owner" is the user who created the record.
        const other = k === "owner" && /^([A-Z]\w*)!?$/.exec(String(v).trim())?.[1];
        if (!other || other === "User") return [];
        const name = other[0]?.toLowerCase() + other.slice(1);
        return [[name in declared ? `owner${other}` : name, v]];
      }),
    );
    const fields = Object.fromEntries(
      Object.entries(given).map(([k, v]) => {
        if (typeof v !== "string")
          return [
            k,
            v && typeof v === "object" ? repairLongField(v as Record<string, unknown>) : v,
          ];
        const text = repairFieldShorthand(v);
        return [
          k,
          computedField(
            text,
            Object.keys(given).filter((n) => n !== k),
          ) ?? text,
        ];
      }),
    );
    return JSON.stringify(fields) === JSON.stringify(step.args.fields)
      ? undefined
      : { ...step, args: { ...step.args, fields } };
  }
  if (step.op === "addField" && typeof step.args.type === "string") {
    const args = repairLongField(step.args);
    return JSON.stringify(args) === JSON.stringify(step.args) ? undefined : { ...step, args };
  }
  // A link to a part of a page ("#services") has no address of its own in an app: the content
  // refuses it, so it is left out and the rest of the step kept (T2498).
  const args = withoutFragmentLinks(step.args) as Step["args"];
  return JSON.stringify(args) === JSON.stringify(step.args) ? undefined : { ...step, args };
}

/** The value with every "link" that only names a part of a page ("#…") left out. */
export function withoutFragmentLinks(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutFragmentLinks);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([k, v]): [string, unknown][] =>
      k === "link" && typeof v === "string" && v.trim().startsWith("#")
        ? []
        : [[k, withoutFragmentLinks(v)]],
    ),
  );
}
