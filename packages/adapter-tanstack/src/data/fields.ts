// A field's description for the pages, and its checks: what a form and the server accept.

import {
  FILES_MAX,
  type FieldIR,
  humanize,
  kebab,
  type ModelIR,
  type NumberFormat,
  PHONE,
  PICTURES_MAX,
  type SpecIR,
  textLimits,
  USER_MODEL,
  type UxIR,
} from "@smithable/core";
import { momentCode, momentText, readsMoment } from "../moments.js";
import { occupying } from "../occupies.js";
import { code, dataKey, literal, shownTitleKey, type Texts } from "../shared.js";
import { timesName } from "./server-names.js";

/** A field written as Markdown. */
export const isMarkdown = (f: FieldIR) => f.type.kind === "scalar" && f.type.name === "markdown";

/** A default time as its form reads it, a text: the app works out a wall time, any other stays. */
function momentValue(value: string, timeZone?: string) {
  const at = momentCode(value, timeZone);
  return readsMoment(at) ? code(`${at}.toISOString()`) : momentText(value, timeZone);
}

export function fieldUi(model: ModelIR, field: FieldIR, t: Texts, ir: SpecIR, ux: UxIR) {
  const tones = ux.tones[`${model.name}.${field.name}`] ?? {};
  const isUser = field.type.kind === "relation" && field.type.model === USER_MODEL;
  const kind = isUser ? "user" : field.type.kind === "scalar" ? field.type.name : field.type.kind;
  const own = t.field(model, field);
  const numberFormat: NumberFormat | undefined = field.numberFormat;
  return {
    name: dataKey(field),
    label: own.label ?? humanize(field.name),
    // A sound is a file to lists, forms and CSV alike; its own input and player come below.
    kind: kind === "sound" ? "file" : kind,
    required: field.required,
    ...(field.formula ? { computed: true } : {}),
    // Its rules on the record (record-rules.md §1–3); a condition names choice and yes/no fields,
    // whose keys in a row are their names.
    ...(field.byApp ? { byApp: true } : {}),
    ...(field.locked ? { locked: field.locked } : {}),
    ...(field.requiredWhen ? { requiredWhen: field.requiredWhen } : {}),
    ...(own.help ? { help: own.help } : {}),
    ...(field.type.kind === "choice"
      ? {
          choices: field.type.values.map((value) => ({
            value,
            label: own.values?.[value] ?? humanize(value),
            ...(tones[value] && tones[value] !== "neutral" ? { tone: tones[value] } : {}),
          })),
        }
      : {}),
    ...(field.type.kind === "relation"
      ? { relation: { key: field.name, titleField: shownTitleKey(ir, field.type.model) } }
      : {}),
    ...(field.default !== undefined
      ? {
          default:
            kind === "money"
              ? Math.round(Number(field.default) * 100)
              : kind === "datetime"
                ? momentValue(String(field.default), ir.app.timezone)
                : field.default,
        }
      : {}),
    ...(field.min !== undefined && kind !== "string" && kind !== "text" ? { min: field.min } : {}),
    ...(field.max !== undefined && kind !== "string" && kind !== "text" ? { max: field.max } : {}),
    ...(numberFormat !== undefined ? { numberFormat } : {}),
    ...(kind === "markdown" ? { input: code("MarkdownEditor"), view: code("MarkdownText") } : {}),
    // The start of a record that takes someone's time is chosen among their free times.
    ...(model.occupies?.starts === field.name
      ? {
          input: code(
            `bindSlots(${timesName(model)}, ${literal({ resource: occupying(model, ir)?.resourceKey, length: occupying(model, ir)?.lengthKey, minutes: occupying(model, ir)?.fixedLength })})`,
          ),
        }
      : {}),
    ...(kind === "picture"
      ? {
          input: code(
            `bindPicture(${JSON.stringify(kebab(model.name))}, ${JSON.stringify(field.name)})`,
          ),
        }
      : {}),
    ...(kind === "pictures"
      ? {
          input: code(
            `bindPictures(${JSON.stringify(kebab(model.name))}, ${JSON.stringify(field.name)}, ${field.max ?? PICTURES_MAX})`,
          ),
        }
      : {}),
    ...(kind === "file"
      ? {
          input: code(
            `bindFile(${JSON.stringify(kebab(model.name))}, ${JSON.stringify(field.name)})`,
          ),
        }
      : {}),
    ...(kind === "sound"
      ? {
          input: code(
            `bindSound(${JSON.stringify(kebab(model.name))}, ${JSON.stringify(field.name)})`,
          ),
          stored: code("Sound"),
        }
      : {}),
    ...(kind === "files"
      ? {
          input: code(
            `bindFiles(${JSON.stringify(kebab(model.name))}, ${JSON.stringify(field.name)}, ${FILES_MAX})`,
          ),
        }
      : {}),
  };
}

/** A text's length rules: required (not only spaces), `min` and `max` characters. */
export function textBounds(field: FieldIR, visitors = false): string {
  const { min, max } = textLimits(field, visitors);
  return `${field.required ? ".trim()" : ""}${min > 0 ? `.min(${min}, ${min === 1 ? "w.required" : `w.atLeastCharacters(${min})`})` : ""}.max(${max}, w.atMostCharacters(${max}))`;
}

/**
 * Zod refinements that go beyond the column types: formats, required text, bounds. A picture or
 * document has a stored file's name (as src/kit/uploads.ts writes them), never a path that leads
 * elsewhere. Its folder is the model's name when it was sent, which a renamed model's records keep;
 * whose file it is, the upload's receipt says (checkFiles).
 */
export function refinement(field: FieldIR, visitors = false): string | undefined {
  const optional = field.required ? "" : ".nullish()";
  const stored = (ext: string) => `z.string().regex(/^[a-z0-9-]+\\/[a-f0-9]{24}\\.${ext}$/)`;
  if (field.type.kind !== "scalar") return undefined;
  // Money is stored in hundredths. Ask for the words only when validation fails:
  // the same schema serves requests in different languages.
  const money = field.type.name === "money";
  const bound = (which: "min" | "max") => {
    const value = field[which];
    if (value === undefined) return "";
    if (!money) return `.${which}(${value})`;
    const cents = value * 100;
    const word = which === "min" ? "atLeastMoney" : "atMostMoney";
    return `.${which}(${cents}, { error: () => w.${word}(moneyText(${cents}, app.currency)) })`;
  };
  switch (field.type.name) {
    case "email":
      return `z.email(w.enterValidEmail)${optional}`;
    case "url":
      // A web address only: never javascript:, data: or a scheme of an app (T819).
      return `z.url({ protocol: /^https?$/, error: w.enterValidUrl })${optional}`;
    case "phone":
      return `(s) => s.regex(/${PHONE.source}/, w.enterValidPhone)`;
    case "date":
      return `(s) => s.regex(/^\\d{4}-\\d{2}-\\d{2}$/, w.enterValidDate)`;
    case "string":
    case "text":
    case "markdown":
      return `(s) => s${textBounds(field, visitors)}`;
    case "int":
    case "decimal":
    case "money": {
      const bounds = bound("min") + bound("max");
      return bounds ? `(s) => s${bounds}` : undefined;
    }
    case "picture":
      // What src/kit/uploads.ts returned, plus the description a person wrote.
      return `z.object({ file: ${stored("webp")}, alt: z.string().trim().max(200), width: z.int().positive(), height: z.int().positive(), generated: z.literal(true).optional(), kind: z.enum(["ai-realistic", "ai-drawn", "photograph"]).optional(), smaller: z.array(z.object({ file: ${stored("webp")}, width: z.union([z.literal(480), z.literal(960)]), height: z.int().positive() })).max(2).optional(), receipt: z.string().max(64).optional() })${optional}`;
    case "pictures":
      // Several of them, at most the field's maximum.
      return `z.array(z.object({ file: ${stored("webp")}, alt: z.string().trim().max(200), width: z.int().positive(), height: z.int().positive(), generated: z.literal(true).optional(), kind: z.enum(["ai-realistic", "ai-drawn", "photograph"]).optional(), smaller: z.array(z.object({ file: ${stored("webp")}, width: z.union([z.literal(480), z.literal(960)]), height: z.int().positive() })).max(2).optional(), receipt: z.string().max(64).optional() })).max(${field.max ?? PICTURES_MAX})${optional}`;
    case "file":
    case "sound":
      // What src/kit/uploads.ts returned for a document or a sound. Its type is shown, never served:
      // the file is sent with the type of its extension (fileHeaders). `generated` is what a person
      // said of a sound; a field that was one and is a file now keeps it when its record is saved.
      return `z.object({ file: ${stored("[a-z0-9]{2,4}")}, name: z.string().max(200), type: z.string().max(100), size: z.int().nonnegative(), generated: z.literal(true).optional(), receipt: z.string().max(64).optional() })${optional}`;
    case "files":
      return `z.array(z.object({ file: ${stored("[a-z0-9]{2,4}")}, name: z.string().max(200), type: z.string().max(100), size: z.int().nonnegative(), receipt: z.string().max(64).optional() })).max(${FILES_MAX})${optional}`;
    default:
      return undefined;
  }
}
