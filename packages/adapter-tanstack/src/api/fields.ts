// A field in the API: which fields a program reads and writes, their values out and in, their
// OpenAPI schemas, and each model's conversions to and from the API.

import { type FieldIR, isUpload, type ModelIR, USER_MODEL } from "@smithable/core";
import { inert, literal, type names } from "../shared.js";

/**
 * The fields a program reads and writes as JSON: everything but pictures and documents (sent and
 * fetched at their own address, /api/v1/<models>/<id>/<field>) and the lists of related records,
 * which are reached from the other side (their own model's route).
 */
export const apiFields = (model: ModelIR) =>
  model.fields.filter((f) => !isUpload(f) && !(f.type.kind === "relation" && f.type.many));

/** Those a program may set: not what is worked out, nor what the app fills (`by: app`), as in a form. */
export const entered = (model: ModelIR) => apiFields(model).filter((f) => !f.formula && !f.byApp);

const kind = (f: FieldIR) => (f.type.kind === "scalar" ? f.type.name : f.type.kind);

/**
 * A value as the API gives it, from a record's (code on `row`). Given the app's time zone, a
 * date-time carries its offset there (isoIn from the kit's zoned.ts), so a reader sees the app's
 * own clock; without one, UTC.
 */
export function readCode(f: FieldIR, timeZone?: string): string {
  if (f.type.kind === "relation") return `row.${f.name}Id ?? null`;
  switch (kind(f)) {
    case "money":
      return `row.${f.name} == null ? null : (Number(row.${f.name}) / 100).toFixed(2)`;
    case "datetime":
      return momentCode(`row.${f.name}`, timeZone);
    default:
      return `row.${f.name} ?? null`;
  }
}

/** A moment's code as the API gives it: through momentOut when the app has a time zone. */
function momentCode(value: string, timeZone?: string): string {
  return timeZone
    ? `momentOut(${value})`
    : `${value} instanceof Date ? ${value}.toISOString() : (${value} ?? null)`;
}

/** A value as the data functions take it, from the API's (code on `v`), or a refusal. */
function writeCode(f: FieldIR): string {
  if (f.type.kind === "relation")
    return `values.${f.name}Id = v === null ? null : ${f.type.model === USER_MODEL ? "userId" : "whole"}(v, "${f.name}");`;
  switch (kind(f)) {
    case "money":
      return `values.${f.name} = v === null ? null : Math.round(amount(v, "${f.name}") * 100);`;
    case "datetime":
      return `values.${f.name} = v === null ? null : moment(v, "${f.name}");`;
    default:
      return `values.${f.name} = v;`;
  }
}

/** What a date-time is said to mean, given the app's time zone. */
export function momentWords(timeZone: string): string {
  return `In ${timeZone} when given without an offset, like 2026-10-04T09:30; given back with that zone's offset.`;
}

/** An OpenAPI schema for a field's value. */
export function fieldSchema(f: FieldIR, timeZone?: string): Record<string, unknown> {
  if (f.type.kind === "relation")
    return {
      type: f.type.model === USER_MODEL ? "string" : "integer",
      description: `The id of a ${f.type.model}`,
    };
  if (f.type.kind === "choice") return { type: "string", enum: f.type.values };
  switch (kind(f)) {
    case "int":
      return { type: "integer" };
    case "decimal":
      return { type: "number" };
    case "money":
      return { type: "string", description: "An amount as a decimal text, e.g. 12.50" };
    case "bool":
      return { type: "boolean" };
    case "date":
      return { type: "string", format: "date" };
    case "datetime":
      // A wall time without an offset is accepted, so not every value is RFC 3339's date-time.
      return timeZone
        ? { type: "string", description: momentWords(timeZone) }
        : { type: "string", format: "date-time" };
    case "email":
      return { type: "string", format: "email" };
    case "url":
      return { type: "string", format: "uri" };
    default:
      return { type: "string" };
  }
}

/**
 * Records as programs and assistants read them (the spec's field names, amounts as decimal texts,
 * times as ISO texts) and their values back, checked by each model's own schema: the
 * `<model>ToApi` and `<model>FromApi` functions, with only the helpers some field needs. The
 * caller imports BadInput.
 */
export function conversionsCode(
  models: { model: ModelIR; n: ReturnType<typeof names> }[],
  timeZone?: string,
): string {
  const uses = (k: string) => models.some(({ model }) => entered(model).some((f) => kind(f) === k));
  const zoned = timeZone
    ? [...(uses("datetime") ? ["instantOf"] : []), ...(models.length ? ["isoIn"] : [])]
    : [];
  const zone = JSON.stringify(timeZone);
  const byApp = (model: ModelIR) =>
    apiFields(model)
      .filter((f) => f.byApp)
      .map((f) => f.name);
  const filled = models.some(({ model }) => byApp(model).length);
  return `${zoned.length ? `import { ${zoned.join(", ")} } from "#/kit/zoned";\n` : ""}${models.map(({ n }) => `import { ${n.schema} } from "${n.module}.schema";`).join("\n")}

${
  timeZone && models.length
    ? `/** A stored moment as the API gives it: with ${timeZone}'s offset, and its milliseconds when it has any. */
export function momentOut(v: unknown): string | null {
  if (!(v instanceof Date)) return (v as string | null) ?? null;
  const text = isoIn(v, ${zone});
  const ms = v.getUTCMilliseconds();
  return ms ? \`\${text.slice(0, -6)}.\${String(ms).padStart(3, "0")}\${text.slice(-6)}\` : text;
}
`
    : ""
}${
  models.some(({ model }) =>
    entered(model).some((f) => f.type.kind === "relation" && f.type.model !== USER_MODEL),
  )
    ? `const whole = (v: unknown, field: string) => {
  if (Number.isInteger(v)) return v as number;
  throw new BadInput(\`"\${field}" must be a record's id, a whole number.\`);
};
`
    : ""
}${
  models.some(({ model }) =>
    entered(model).some((f) => f.type.kind === "relation" && f.type.model === USER_MODEL),
  )
    ? `const userId = (v: unknown, field: string) => {
  if (typeof v === "string" && v.length > 0) return v;
  throw new BadInput(\`"\${field}" must be a user's id, a nonempty text.\`);
};
`
    : ""
}${
  uses("money")
    ? `const amount = (v: unknown, field: string) => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v.trim()) : Number.NaN;
  if (Number.isFinite(n)) return n;
  throw new BadInput(\`"\${field}" must be an amount, like "12.50".\`);
};
`
    : ""
}${
  uses("datetime")
    ? `/**
 * An ISO date and time, on a day the calendar has (JavaScript would roll 30 February over); one
 * without an offset is a wall time ${timeZone ? "in the app's zone" : "in UTC"}, seconds kept.
 */
const moment = (v: unknown, field: string) => {
  const parts =
    typeof v === "string"
      ? /^(\\d{4}-\\d{2}-\\d{2})T(?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(Z|[+-]\\d{2}:\\d{2})?$/.exec(v)
      : null;
  const at = parts ? Date.parse(parts[2] ? parts[0] : \`\${parts[0]}Z\`) : Number.NaN;
  const day = parts ? Date.parse(\`\${parts[1]}T00:00:00Z\`) : Number.NaN;
  const d =
    !parts || !Number.isFinite(at) || !Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== parts[1]
      ? undefined
      : ${
        timeZone
          ? `parts[2]
        ? new Date(at)
        : new Date(instantOf(parts[0], ${zone}).getTime() + at - Date.parse(\`\${parts[0].slice(0, 16)}:00Z\`))`
          : "new Date(at)"
      };
  if (d && !Number.isNaN(d.getTime())) return d;
  throw new BadInput(\`"\${field}" must be a date and time, like ${timeZone ? `"2026-10-04T09:30" (in ${timeZone}) or ` : ""}"2026-10-04T09:30:00Z".\`);
};
`
    : ""
}
/**
 * The answer to a save: the record as reading it gives it; where the caller may not read it, its
 * id and the fields the caller gave, and nothing else of it.
 */
export function savedAnswer(toApi: (row: Record<string, any>) => Record<string, unknown>, read: object | null | undefined, saved: object, given: unknown): Record<string, unknown> {
  if (read) return toApi(read);
  const { id, ...rest } = toApi(saved);
  const names = given && typeof given === "object" ? Object.keys(given) : [];
  return { id, ...Object.fromEntries(Object.entries(rest).filter(([k]) => names.includes(k))) };
}

/** The body as an object of known fields, or a refusal naming the first unknown one${filled ? ", or one the app fills" : ""}. */
function fieldsOf(body: unknown, known: readonly string[]${filled ? ", byApp: readonly string[] = []" : ""}): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadInput("The body must be a JSON object.");${
    filled
      ? `
  const filled = Object.keys(body).find((k) => byApp.includes(k));
  if (filled) throw new BadInput(\`"\${filled}" is set by the app, so it cannot be given. Fields: \${known.join(", ")}.\`);`
      : ""
  }
  const unknown = Object.keys(body).find((k) => !known.includes(k));
  if (unknown) throw new BadInput(\`There is no field "\${unknown}" to set. Fields: \${known.join(", ")}.\`);
  return body as Record<string, unknown>;
}
${models
  .map(({ model, n }) => {
    const fields = apiFields(model);
    const writable = entered(model);
    const camelName = model.name[0]?.toLowerCase() + model.name.slice(1);
    return `
/** A ${inert(n.label.toLowerCase())} as the API gives it${fields.some((f) => f.formula) ? "; what is not worked out on the row is left out, never given as empty" : ""}. */
export function ${camelName}ToApi(row: Record<string, any>) {
  return {
    id: row.id as number,
${fields.map((f) => `    ${f.name}: ${f.formula ? `row.${f.name} === undefined ? undefined : ` : ""}${readCode(f, timeZone)},`).join("\n")}
${["createdAt", "updatedAt"]
  .map(
    (k) =>
      `    ${k}: ${timeZone ? momentCode(`row.${k}`, timeZone) : `row.${k} instanceof Date ? row.${k}.toISOString() : row.${k}`},`,
  )
  .join("\n")}
  };
}

/** A ${inert(n.label.toLowerCase())}'s values from a body: all of them, or a change to \`current\`. */
export function ${camelName}FromApi(body: unknown, current?: Record<string, unknown>) {
  const given = fieldsOf(body, ${literal(writable.map((f) => f.name))}${byApp(model).length ? `, ${literal(byApp(model))}` : ""});
  const values: Record<string, unknown> = { ...current };
  for (const [key, v] of Object.entries(given))
    switch (key) {
${writable.map((f) => `      case ${JSON.stringify(f.name)}:\n        ${writeCode(f)}\n        break;`).join("\n")}
    }
  // Checked whole, as a form is; a change then writes only what it changes, so a field another
  // change set meanwhile is not written back from the row read before it (T821 #6).
  const checked = ${n.schema}.parse(values) as Record<string, unknown>;
  if (!current) return checked;
  return Object.fromEntries(
    Object.entries(checked).filter(([k]) => !(k in current) || !Object.is(values[k], current[k])),
  );
}`;
  })
  .join("\n")}`;
}
