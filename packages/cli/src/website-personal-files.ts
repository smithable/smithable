// A website's personal text replaced in the generated files.

import { YamlEditor } from "@smithable/core";
import {
  replaceSitePersonalText,
  type SitePersonalMap,
  sitePersonalReplacer,
} from "./site-personal.js";
import { isHeldService } from "./site-personal-held.js";
import { mayHoldPerson, namesService } from "./site-personal-service.js";
import { type Declared, declare, fieldAt, ofType, ofValue } from "./website-answer.js";
import type { WebsiteContext } from "./website-context.js";
import { writeWebsiteValues } from "./website-copy.js";
import { type LibraryProof, libraryProof, saysLibraryWords } from "./website-library.js";

export const inertSampleContactText = (text: string) =>
  text
    .replace(
      /(?<![\p{L}\p{N}_])(?:mailto|tel|sms|geo)(?::|&#0*58;|&#x0*3a;|%3a)[^\s<>"'\])}]+/giu,
      "#",
    )
    .replace(
      /(?<![\p{L}\p{N}_])https?:\/\/(?:[^/\s<>"']*\.)?(?:maps\.google\.[^/\s<>"']+|google\.[^/\s<>"']+\/maps|maps\.apple\.com|openstreetmap\.org|waze\.com|bing\.com\/maps)(?:[/?#][^\s<>"'\])}]*)?/giu,
      "#",
    );

export const fileMatchContext = (file: string): "text" | "code" =>
  /\.(?:md|html|txt|csv)$/i.test(file) ? "text" : "code";
const visibleKeys = new Set([
  "description",
  "label",
  "title",
  "help",
  "placeholder",
  "empty",
  "intent",
  "text",
  "rule",
  "body",
  "subject",
  "default",
  "options",
]);

/**
 * The lists that hold the spec's own names (pages, models, fields, roles) or a choice's values, by
 * where they stand: code, as a single name elsewhere in the structure is (T3660). Any other list is
 * text (a rule's sentences, an address).
 */
export const REFERENCE_LISTS: Record<string, RegExp> = {
  "smithable.yml": new RegExp(
    [
      String.raw`^(?:navigation|siteNavigation)\.`,
      String.raw`^models\.[^.]+\.(?:unique|review|namedBy)\.`,
      String.raw`^actions\.[^.]+\.(?:with|triggers|touches)\.`,
      String.raw`^payments\.[^.]+\.refund\.by\.`,
      String.raw`^outgoing\.[^.]+\.(?:fields|show|to|list)\.`,
      String.raw`^pages\.[^.]+\.(?:actions|search|filters|sortable|data|review|document|order\.ask|onboarding\.steps)\.`,
      String.raw`^pages\.[^.]+\.(?:landing|sections)\.[^.]+\.(?:filters|shortcuts)\.`,
    ].join("|"),
  ),
  "smithable.auth.yml":
    /^(?:roles\.[^.]+\.(?:pages|read|create|write|delete|actions|review)|public\.(?:pages|read|create)|api\.(?:models|except|actions)|assistant\.for|signIn\.providers)\./,
  "smithable.ux.yml":
    /^pages\.[^.]+\.(?:table\.(?:columns|totals|phone\.fields)|filters\.shown|record\.(?:detail|summary\.(?:status|amount|dates))|form\.(?:fieldOrder|sections\.#\.fields)|calendar\.filters|sections\.[^.]+\.(?:facts|line))\./,
};

/** A field's shorthand in smithable.yml: its type is code, words after "=" are text (T3660). */
const SHORTHAND =
  /^(?:models\.[^.]+\.fields|actions\.[^.]+\.(?:input|output)|pages\..+\.calculator)\.[^.]+(?:\.type)?$/;
/** Values where the engine works out a formula: text, unless one or a choice of the field's. */
const SET_VALUES =
  /^(?:actions\.[^.]+\.(?:set|add|copy)|incoming\.[^.]+\.(?:set|reply\.(?:set|then))|payments\.[^.]+\.paid\.set)\./;
/** Other values a person may read in smithable.yml: text, unless the field's own choices hold it. */
const SPEC_VALUES =
  /^(?:pages\.[^.]+\.defaultFilter|.+\.(?:where|when|while|required|locked|examples))\.|\.(?:ours|cancelTo|id)$/;

function replaceYamlComments(source: string, map: SitePersonalMap): string {
  let output = source;
  for (const { start, end } of new YamlEditor(source).commentRanges().reverse())
    output =
      output.slice(0, start) +
      replaceSitePersonalText(output.slice(start, end), map, {
        context: "text",
        serviceWords: true,
      }) +
      output.slice(end);
  return output;
}

/** replaceSitePersonalText for many texts against one map, its patterns built once per context
 * (built for each text, they made checking a generated app take seconds). */
export function personalReplacer(map: SitePersonalMap) {
  const built = new Map<string, ReturnType<typeof sitePersonalReplacer>>();
  return (
    value: string,
    context: "text" | "name" | "key" | "code",
    spare?: (start: number, end: number) => boolean,
  ) => {
    let replace = built.get(context);
    if (!replace) {
      // A draft's "lessons" is the service, also where a label's word is held (T3678). What goes to
      // a model is replaced elsewhere, without this.
      replace = sitePersonalReplacer(map, { context, serviceWords: true });
      built.set(context, replace);
    }
    return replace(value, spare);
  };
}

/** The type a field's shorthand or long form starts with: "LessonType! unique" is LessonType. */
const typeOf = (field: unknown) =>
  /^\s*([A-Za-z]\w*)/.exec(
    String((typeof field === "object" && field ? (field as { type?: unknown }).type : field) ?? ""),
  )?.[1] ?? "";

/**
 * Whether a sample file's value names a service's record, or refers to one, as the spec says it
 * (T3757): the model's own name is a service's, and no field of it may hold a person or a way to
 * reach one. Without the spec, or in any doubt, no.
 */
function serviceRecords(spec: string | undefined) {
  const models = (spec === undefined ? undefined : new YamlEditor(spec).get(["models"])) as
    | Record<string, { fields?: Record<string, unknown> } | null>
    | undefined;
  const fieldsOf = (model: string) =>
    models && Object.hasOwn(models, model) ? models[model]?.fields : undefined;
  const service = (model: string) => {
    const fields = fieldsOf(model);
    return (
      fields !== undefined &&
      namesService(model) &&
      !mayHoldPerson(Object.keys(fields)) &&
      !Object.values(fields).some((field) => /^(?:User|email|phone)$/.test(typeOf(field)))
    );
  };
  return (file: string, path: (string | number)[]) => {
    const model = /^samples\/(\w+)\.(?:ya?ml|json)$/.exec(file)?.[1];
    const [row, field] = path;
    if (!model || path.length !== 2 || typeof row !== "number" || typeof field !== "string")
      return false;
    return service(
      field === "name" || field === "title" ? model : typeOf(fieldsOf(model)?.[field]),
    );
  };
}

/**
 * The samples with each kept service's name as a neutral one, the same in every place that says
 * it, so the compiled files show which of their words came from there and from nowhere else.
 */
export function withoutHeldServices<T>(
  samples: Record<string, T[]>,
  spec: string | undefined,
  map: SitePersonalMap,
  neutralName: string,
): Record<string, T[]> {
  const ofService = serviceRecords(spec);
  const names = new Map<string, string>();
  const neutral = (value: string) => {
    if (!names.has(value)) names.set(value, `${neutralName}${names.size}`);
    return names.get(value) as string;
  };
  return Object.fromEntries(
    Object.entries(samples).map(([model, rows]) => [
      model,
      rows.map((row, at) =>
        row && typeof row === "object"
          ? (Object.fromEntries(
              Object.entries(row).map(([field, value]) => [
                field,
                typeof value === "string" &&
                ofService(`samples/${model}.yml`, [at, field]) &&
                isHeldService(value, map)
                  ? neutral(value)
                  : value,
              ]),
            ) as T)
          : row,
      ),
    ]),
  );
}

function adminsOf(source: string | undefined): string[] | undefined {
  if (source === undefined) return undefined;
  const list = new YamlEditor(source).get(["admins"]);
  return Array.isArray(list) ? list.map(String) : [];
}

/** Local-only known-set pass; only the typed specification name may retain business identity. */
export function replaceWebsitePersonalFiles(
  files: Record<string, string>,
  context: WebsiteContext,
  library: LibraryProof | undefined = libraryProof(context),
  /** The app's spec, when `files` holds another file alone. */
  spec: string | undefined = files["smithable.yml"],
): Record<string, string> {
  if (context.contentMode === "full")
    return {
      ...files,
      "smithable.website.json": `${JSON.stringify({ version: 1, contentMode: "full", personal: context.personal, sampleFields: [] }, null, 2)}\n`,
    };
  const appName = context.authoritativeName ?? context.businessName;
  const replacePersonal = personalReplacer(context.personalMap);
  const output: Record<string, string> = {};
  const previous = files["smithable.website.json"]
    ? (JSON.parse(files["smithable.website.json"]) as {
        sampleFields?: { file: string; path: (string | number)[] }[];
      })
    : {};
  if (!previous || typeof previous !== "object" || Array.isArray(previous))
    throw new Error("The website sample metadata is invalid.");
  const sampleFields: { file: string; path: (string | number)[] }[] = [];
  const ofService = serviceRecords(spec);
  const admins = adminsOf(files["smithable.auth.yml"]);
  if (previous.sampleFields !== undefined) {
    if (!Array.isArray(previous.sampleFields) || previous.sampleFields.length > 1000)
      throw new Error("The website sample metadata is invalid.");
    for (const field of previous.sampleFields) {
      if (
        !field ||
        typeof field.file !== "string" ||
        field.file.length > 500 ||
        !Array.isArray(field.path) ||
        field.path.length > 40 ||
        field.path.some(
          (part) =>
            typeof part !== "string" &&
            !(typeof part === "number" && Number.isSafeInteger(part) && part >= 0),
        )
      )
        throw new Error("The website sample metadata is invalid.");
      // No sample: the administrator's own entry, or one that is no longer there.
      if (
        field.file === "smithable.auth.yml" &&
        field.path[0] === "admins" &&
        context.authoritativeAdmin &&
        admins &&
        [undefined, context.authoritativeAdmin].includes(
          admins[Number(field.path[1])]?.toLowerCase(),
        )
      )
        continue;
      sampleFields.push({
        file: replacePersonal(field.file, "key"),
        path: field.path.map((part) =>
          typeof part === "string" ? replacePersonal(part, "key") : part,
        ),
      });
    }
  }
  for (const [file, source] of Object.entries(files)) {
    if (file === "smithable.assets.json" || file === "smithable.website.json") {
      output[file] = source;
      continue;
    }
    let text: string;
    if (
      ["smithable.yml", "smithable.auth.yml", "smithable.ux.yml"].includes(file) ||
      /^smithable\.content(?:\.[a-zA-Z0-9-]+)?\.ya?ml$/.test(file) ||
      /^samples\/.*\.(?:ya?ml|json)$/.test(file)
    ) {
      const declared: Declared = new Map();
      const edits: { path: (string | number)[]; value: string }[] = [];
      const renames: { path: (string | number)[]; key: string }[] = [];
      // A link the scrub left as "#…" is refused by the content: the item keeps its text
      // and loses the link (T2629).
      const unlinked: (string | number)[][] = [];
      const clean = (value: unknown, path: (string | number)[] = []): unknown => {
        if (typeof value === "string" || typeof value === "number") {
          const original = String(value);
          if (
            file === "smithable.yml" &&
            path.length === 2 &&
            path[0] === "app" &&
            path[1] === "name" &&
            value === appName
          )
            return value;
          if (
            file === "smithable.auth.yml" &&
            path.length === 2 &&
            path[0] === "admins" &&
            typeof path[1] === "number" &&
            context.authoritativeAdmin &&
            original.toLowerCase() === context.authoritativeAdmin
          )
            return value;
          if (
            typeof value === "string" &&
            ofService(file, path) &&
            isHeldService(value, context.personalMap)
          )
            return value;
          const place = path.map((part) => (typeof part === "number" ? "#" : part)).join(".");
          const referenceArray =
            typeof path.at(-1) === "number" && (REFERENCE_LISTS[file]?.test(place) ?? false);
          const spec =
            file !== "smithable.yml"
              ? undefined
              : SHORTHAND.test(place)
                ? ofType(original, declared)
                : SET_VALUES.test(place) || SPEC_VALUES.test(place)
                  ? ofValue(original, fieldAt(path), declared, SET_VALUES.test(place))
                  : undefined;
          const human =
            !referenceArray &&
            (file.startsWith("smithable.content") ||
              file.startsWith("samples/") ||
              visibleKeys.has(String(path.at(-1))) ||
              path.some((part) => part === "default" || part === "options") ||
              typeof path.at(-1) === "number" ||
              (path.length === 2 && path[0] === "app" && path[1] === "name"));
          const templated =
            file.startsWith("smithable.content") &&
            path[0] === "outgoing" &&
            ["subject", "text"].includes(String(path.at(-1)));
          const scrubbed = templated
            ? original
                .split(/(\{[^{}]+\})/g)
                .map((part, index) => replacePersonal(part, index % 2 ? "code" : "text"))
                .join("")
            : replacePersonal(
                original,
                /^(?:firstName|lastName|givenName|familyName|fullName)$/i.test(String(path.at(-1)))
                  ? "name"
                  : (spec ?? (human ? "text" : "code")),
              );
          const replaced = inertSampleContactText(scrubbed);
          const containsSample = context.personalMap.entries.some((entry) =>
            original
              .normalize("NFKC")
              .toLocaleLowerCase()
              .includes(entry.replacement.normalize("NFKC").toLocaleLowerCase()),
          );
          if (replaced !== original && path.at(-1) === "link" && replaced.trim().startsWith("#"))
            unlinked.push(path);
          else if (replaced !== original) edits.push({ path, value: replaced });
          if (replaced !== original || containsSample) {
            const field = {
              file,
              path: path.map((part) =>
                typeof part === "string" ? replacePersonal(part, "key") : part,
              ),
            };
            if (
              !sampleFields.some((existing) => JSON.stringify(existing) === JSON.stringify(field))
            ) {
              if (sampleFields.length >= 1000)
                throw new Error("Too many website sample fields to record.");
              sampleFields.push(field);
            }
          }
          return replaced === original ? value : replaced;
        }
        if (Array.isArray(value)) return value.map((child, i) => clean(child, [...path, i]));
        if (!value || typeof value !== "object") return value;
        const result: Record<string, unknown> = Object.create(null);
        const libraryWords =
          file === "smithable.content.yml" && saysLibraryWords(library, path, value);
        for (const [key, child] of Object.entries(value)) {
          const target = replacePersonal(key, "key");
          if (
            ["__proto__", "prototype", "constructor"].includes(target) ||
            Object.hasOwn(result, target)
          )
            throw new Error("The sanitized website has conflicting content keys.");
          if (target !== key) renames.push({ path: [...path, key], key: target });
          const before = unlinked.length;
          result[target] = libraryWords && key === "alt" ? child : clean(child, [...path, key]);
          if (unlinked.length > before && key === "link") delete result[target];
        }
        return result;
      };
      try {
        const parsed = file.endsWith(".json") ? JSON.parse(source) : new YamlEditor(source).get([]);
        if (file === "smithable.yml") declare(parsed, declared);
        const cleaned = clean(parsed);
        if (file.endsWith(".json"))
          text =
            edits.length || renames.length || unlinked.length
              ? `${JSON.stringify(cleaned, null, 2)}${source.endsWith("\n") ? "\n" : ""}`
              : source;
        else {
          const editor = new YamlEditor(writeWebsiteValues(source, edits));
          for (const path of unlinked) editor.remove(path.map(String));
          for (const rename of renames.sort((a, b) => b.path.length - a.path.length))
            editor.renameKey(rename.path.map(String), JSON.stringify(rename.key));
          text = replaceYamlComments(editor.text, context.personalMap);
        }
      } catch {
        throw new Error("Generated website content could not be checked.");
      }
    } else text = replacePersonal(source, fileMatchContext(file));
    output[file] = text;
  }
  if (sampleFields.length || Object.values(context.personal.counts).some((count) => count > 0))
    output["smithable.website.json"] =
      `${JSON.stringify({ version: 1, contentMode: "sample", personal: context.personal, sampleFields: Array.from(new Map(sampleFields.map((field) => [JSON.stringify(field), field])).values()) }, null, 2)}\n`;
  return output;
}
