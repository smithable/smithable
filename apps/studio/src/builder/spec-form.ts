// "What it does" from the spec's schema (docs/design/what-it-does.md §2): each key's control by
// the shape of its schema, and the walk that finds a key without one.
import { humanize, type JsonSchema } from "@smithable/core";

/**
 * The controls a key can have: a fixed set of values, yes or no, a number, a text, one value
 * the key always has, a list, a group of named keys, a named map of entries (the models, the
 * fields of a model, the pages), or alternatives (a field's short or long form).
 */
export type Control =
  | { kind: "choice"; values: string[] }
  | { kind: "check" }
  | { kind: "number"; min?: number; max?: number }
  | { kind: "text"; pattern?: string }
  | { kind: "fixed"; value: unknown }
  | { kind: "list"; items: JsonSchema }
  | { kind: "nothing" }
  | { kind: "group"; keys: [string, JsonSchema][]; kinds?: string[]; entry?: JsonSchema }
  | { kind: "entries"; entry: JsonSchema }
  | { kind: "alternatives"; options: JsonSchema[] };

const types = (schema: JsonSchema): string[] =>
  Array.isArray(schema.type)
    ? (schema.type as string[])
    : typeof schema.type === "string"
      ? [schema.type]
      : [];

/** A key's control, by its schema's shape; undefined for a shape the form has no control for. */
export function controlOf(schema: JsonSchema): Control | undefined {
  const alternatives = (schema.oneOf ?? schema.anyOf) as JsonSchema[] | undefined;
  // Options that only say which key must be there are kinds of one group (a page is a list, a
  // landing page, a dashboard…): the kind is chosen first, then the group's keys.
  const kinds = alternatives?.every((o) =>
    Object.keys(o).every((k) => k === "required" || k === "not"),
  )
    ? alternatives.flatMap((o) => (o.required as string[] | undefined) ?? [])
    : undefined;
  if (alternatives?.length && !kinds) return { kind: "alternatives", options: alternatives };
  if (kinds && schema.properties)
    return {
      kind: "group",
      keys: Object.entries(schema.properties as Record<string, JsonSchema>),
      kinds,
    };
  if ("const" in schema) return { kind: "fixed", value: schema.const };
  if (Array.isArray(schema.enum)) return { kind: "choice", values: schema.enum.map(String) };
  const t = types(schema);
  // Written with nothing after it (a role with no settings of its own).
  if (t.length === 1 && t[0] === "null") return { kind: "nothing" };
  // Any value (a formula example's result): written as it would be in the file.
  if (!t.length && !schema.properties) return { kind: "text" };
  if (t.includes("object")) {
    const keys = Object.entries((schema.properties ?? {}) as Record<string, JsonSchema>);
    const entry = schema.additionalProperties;
    if (!keys.length && entry && typeof entry === "object")
      return { kind: "entries", entry: entry as JsonSchema };
    // A group may also take entries of its own beside its named keys: a content page's sections
    // beside its title and description (T2472).
    return entry && typeof entry === "object"
      ? { kind: "group", keys, entry: entry as JsonSchema }
      : { kind: "group", keys };
  }
  if (t.includes("array"))
    return { kind: "list", items: (schema.items ?? { type: "string" }) as JsonSchema };
  if (t.includes("boolean") && t.length === 1) return { kind: "check" };
  if (t.includes("integer") || t.includes("number")) {
    if (t.includes("string")) return { kind: "text" };
    return {
      kind: "number",
      ...(typeof schema.minimum === "number" ? { min: schema.minimum } : {}),
      ...(typeof schema.maximum === "number" ? { max: schema.maximum } : {}),
    };
  }
  if (t.includes("string") || t.includes("boolean"))
    return {
      kind: "text",
      ...(typeof schema.pattern === "string" ? { pattern: schema.pattern } : {}),
    };
  return undefined;
}

/**
 * Every key of a schema whose shape has no control, by its path ("models.*.fields.*"), walking
 * groups, entries, lists and alternatives. The design's test: none may be left.
 */
export function uncovered(schema: JsonSchema, path = ""): string[] {
  const control = controlOf(schema);
  if (!control) return [path || "(the file)"];
  const at = (key: string) => (path ? `${path}.${key}` : key);
  switch (control.kind) {
    case "group":
      return [
        ...control.keys.flatMap(([key, s]) => uncovered(s, at(key))),
        ...(control.entry ? uncovered(control.entry, at("*")) : []),
      ];
    case "entries":
      return uncovered(control.entry, at("*"));
    case "list":
      return uncovered(control.items, at("[]"));
    case "alternatives":
      return control.options.flatMap((s, i) => uncovered(s, `${path}|${i}`));
    default:
      return [];
  }
}

/** Words for keys whose description reads as a sentence, not a label (Fable, A 117 step 2). */
const LABELS: Record<string, string> = {
  description: "Description",
  type: "Type",
  trash: "Trash can",
  min: "Smallest allowed",
  max: "Largest allowed",
  default: "Default",
  required: "Required",
  unique: "Unique",
  label: "Label",
  title: "Title",
  subtitle: "Subtitle",
  name: "Name",
  intent: "What it is for",
  route: "Address",
  locked: "Locked",
  capacity: "Capacity",
  schedule: "Schedule",
  occupies: "Takes the time of",
  formula: "Formula",
  // The content file's, whose descriptions are sentences for the tooltip (A 168).
  subject: "Subject",
  text: "Text",
  thanks: "After sending",
  address: "Address",
  phone: "Phone",
  email: "Email",
  src: "Picture file",
  generated: "Made by an AI",
  fields: "Fields",
  results: "Results heading",
  sections: "Section headings",
  reserve: "Reservation block",
  hosting: "Where it is hosted",
  about: "What it is for",
};

/** A page's kind, as the add form names it. */
export const PAGE_KINDS: Record<string, string> = {
  crud: "A list of records",
  landing: "A landing page for visitors",
  custom: "A page of your own, in code",
  dashboard: "A dashboard",
  settings: "Settings of",
  onboarding: "An onboarding for",
  users: "Who has access",
  data: "All the records, for administrators",
  review: "Files waiting for review",
  calendar: "A calendar of",
  articles: "Articles from",
  calculator: "A calculator",
  legal: "The privacy page",
};

/** What a reference creates, in Studio's words (the spec says model). */
export const CREATE_WORDS = { model: "kind of record", page: "page", action: "action" } as const;

/**
 * A page's kind key in Studio's words (the add form's), not the spec's (crud, "A model to …"):
 * a page's own key names its kind; any other key keeps its label. The privacy page's own text in
 * the content file has a kind's key but is no kind, so it has words of its own.
 */
export function kindLabel(path: readonly (string | number)[], file?: string): string | undefined {
  if (file === "smithable.content.yml" && path.join(".") === "pages.privacy.custom")
    return "Your own text";
  return path[0] === "pages" && path.length === 3 ? PAGE_KINDS[String(path[2])] : undefined;
}

/** Names in words, for a list a person picks from; one whose words another has too stays as it is. */
export function distinctWords(names: string[]): string[] {
  const words = names.map(humanize);
  return names.map((n, i) =>
    words[i] && words.indexOf(words[i]) === words.lastIndexOf(words[i]) ? (words[i] as string) : n,
  );
}

/** A label on a button or a group: the key in words where its label is a whole sentence. */
export const shortLabel = (label: string, path: readonly (string | number)[]): string =>
  label.length <= 30 ? label : pathLabel(path);

/** A key's label: its word in LABELS, the first sentence of its description, or its name made readable. */
export function labelOf(key: string, schema: JsonSchema): string {
  // The schema's own title where it gives one (core, Fable 46 (c)): "Currency", "Time zone".
  if (typeof schema.title === "string" && schema.title) return schema.title;
  const known = LABELS[key];
  if (known) return known;
  // Without an example in the file's own syntax ("{ admin: { label: … } }"), which is for the
  // tooltip, never a heading (A 168).
  const description = (typeof schema.description === "string" ? schema.description : "").replace(
    /[\s:,]*\{.*$/s,
    "",
  );
  // The first sentence: up to a stop before a capital, so "e.g." and "i.e." stay inside it.
  const first = description
    .split(/(?<!\be\.g\.|\bi\.e\.)(?<=[.:;])\s+(?=[A-Z"])/)[0]
    ?.replace(/[.:;]$/, "")
    // An example cut off with its braces leaves no "e.g" behind.
    .replace(/[,\s]*\b(e\.g|i\.e)$/, "");
  if (first && first.length <= 80) return first;
  return humanize(key);
}

/**
 * The alternative a value is written in (a field's "string!" or its long form): the first whose
 * shape fits the value, else the long form (an object) for a value not given yet.
 */
export function alternativeFor(options: JsonSchema[], value: unknown): JsonSchema | undefined {
  const fits = (s: JsonSchema) => {
    const t = types(s);
    if ("const" in s) return s.const === value;
    if (Array.isArray(s.enum)) return s.enum.includes(value);
    if (value === undefined) return t.includes("object");
    if (Array.isArray(value)) return t.includes("array");
    if (value !== null && typeof value === "object") return t.includes("object");
    return t.includes(typeof value) || (typeof value === "number" && t.includes("integer"));
  };
  return options.find(fits);
}

/** A finite union keeps its actual value types, including booleans when it was not set. */
export function finiteAlternatives(options: JsonSchema[]): unknown[] | undefined {
  const result: unknown[] = [];
  for (const option of options) {
    const values =
      "const" in option
        ? [option.const]
        : Array.isArray(option.enum)
          ? option.enum
          : types(option).length === 1 && types(option)[0] === "boolean"
            ? [false, true]
            : undefined;
    if (
      !values ||
      values.some(
        (value) => value === null || !["string", "number", "boolean"].includes(typeof value),
      )
    )
      return undefined;
    for (const value of values)
      if (!result.some((before) => JSON.stringify(before) === JSON.stringify(value)))
        result.push(value);
  }
  return result.length ? result : undefined;
}

export function numberLimits(schema: JsonSchema, path: (string | number)[], document: unknown) {
  let min = typeof schema.minimum === "number" ? schema.minimum : undefined;
  let max = typeof schema.maximum === "number" ? schema.maximum : undefined;
  if (path.length === 5 && path[0] === "models" && path[2] === "fields") {
    const key = path[4];
    const other = at(document, [...path.slice(0, -1), key === "min" ? "max" : "min"]);
    if (typeof other === "number" && Number.isFinite(other)) {
      if (key === "min") max = max === undefined ? other : Math.min(max, other);
      if (key === "max") min = min === undefined ? other : Math.max(min, other);
    }
  }
  return {
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
    integer: types(schema).includes("integer"),
  };
}

/** Domain prose lists, as declared by the semantic-text schema; access rules are different. */
export function isRuleList(schema: JsonSchema): boolean {
  const item = schema.items as JsonSchema | undefined;
  return (
    schema["x-semantic"] === true &&
    types(schema).includes("array") &&
    Boolean(
      (item?.oneOf as JsonSchema[] | undefined)?.some(
        (option) => (option.properties as Record<string, JsonSchema> | undefined)?.rule,
      ),
    )
  );
}

/** A new blank sentence is a draft. Existing saved values are kept until explicitly edited. */
export function semanticDraftReady(schema: JsonSchema, value: unknown, original: unknown): boolean {
  if (isRuleList(schema)) {
    if (value === undefined) return true;
    if (!Array.isArray(value)) return false;
    const unchanged = Array.isArray(original) ? original.map((item) => JSON.stringify(item)) : [];
    return value.every((item) => {
      const text =
        typeof item === "string"
          ? item
          : item && typeof item === "object"
            ? (item as Record<string, unknown>).rule
            : undefined;
      if (typeof text !== "string") return false;
      if (text.trim()) return true;
      const index = unchanged.indexOf(JSON.stringify(item));
      if (index < 0) return false;
      unchanged.splice(index, 1);
      return true;
    });
  }

  const alternatives = (schema.oneOf ?? schema.anyOf) as JsonSchema[] | undefined;
  if (alternatives) {
    const chosen = alternativeFor(alternatives, value);
    return !chosen || semanticDraftReady(chosen, value, original);
  }
  if (!value || typeof value !== "object") return true;
  if (Array.isArray(value))
    return value.every((item, index) =>
      semanticDraftReady(
        (schema.items ?? {}) as JsonSchema,
        item,
        Array.isArray(original) ? original[index] : undefined,
      ),
    );
  return Object.entries(value).every(([key, child]) =>
    semanticDraftReady(
      ((schema.properties as Record<string, JsonSchema> | undefined)?.[key] ??
        (typeof schema.additionalProperties === "object"
          ? schema.additionalProperties
          : {})) as JsonSchema,
      child,
      original && typeof original === "object"
        ? (original as Record<string, unknown>)[key]
        : undefined,
    ),
  );
}

/**
 * Alternatives that are a word or a list (a grant: all, or the names; a role's actions: none
 * too): the words, each with what it says, and the list's schema, so the form shows a check for
 * each word and the list's chips otherwise.
 */
export function wordOrList(
  options: JsonSchema[],
): { words: { word: string; says?: string }[]; list: JsonSchema } | undefined {
  const rest = options.filter((o) => !(types(o).length === 1 && types(o)[0] === "null"));
  const list = rest.find((o) => types(o).includes("array"));
  const words = rest.flatMap((o) => {
    const word: unknown = Array.isArray(o.enum) && o.enum.length === 1 ? o.enum[0] : undefined;
    if (typeof word !== "string") return [];
    return [{ word, ...(typeof o.description === "string" ? { says: o.description } : {}) }];
  });
  return list && words.length && rest.length === words.length + 1 ? { words, list } : undefined;
}

/** A new entry of a named map, as the form's Add writes it: an empty map. */
/**
 * A page's look keys (smithable.ux.yml) and the operation that sets each: its name, its argument,
 * the value that takes the key away (none: the argument left out), and whether it is a list.
 */
const UX_PAGE_KEYS: Record<string, [string, string, unknown, boolean?]> = {
  "table.columns": ["setColumns", "columns", undefined, true],
  "table.totals": ["setTotals", "totals", undefined, true],
  "table.view": ["setView", "view", "table"],
  "table.sort": ["setSort", "field", "none"],
  "table.text": ["setCardText", "field", undefined],
  "table.actions": ["setRowActions", "actions", "inherit"],
  "filters.shown": ["setFiltersShown", "fields", [], true],
  "filters.look": ["setFiltersLook", "look", "inherit"],
  "calendar.colorBy": ["setCalendarColor", "field", "none"],
  "calendar.view": ["setCalendarView", "view", "inherit"],
  "calendar.filters": ["setCalendarFilters", "filters", undefined, true],
  frame: ["setFrame", "frame", "default"],
  width: ["setLandingWidth", "width", "inherit"],
  "record.pictures": ["setRecordPictures", "look", "inherit"],
  "record.first": ["setRecordFirst", "first", "inherit"],
  "form.fieldOrder": ["setFieldOrder", "fields", undefined, true],
  "form.columns": ["setFormColumns", "columns", 1],
};

/** The value at a path of a parsed file. */
const at = (whole: unknown, path: (string | number)[]): unknown =>
  path.reduce<unknown>((v, k) => (v as Record<string | number, unknown> | undefined)?.[k], whole);

/** A copy of a group or list with the value at a path inside it set (or taken away). */
function setIn(
  current: unknown,
  path: (string | number)[],
  value: unknown,
): Record<string, unknown> | undefined {
  const [step, ...rest] = path;
  if (step === undefined)
    return value === undefined ? undefined : (value as Record<string, unknown>);
  const copy: Record<string | number, unknown> = Array.isArray(current)
    ? ([...current] as unknown as Record<number, unknown>)
    : { ...((current ?? {}) as Record<string, unknown>) };
  const inner = rest.length ? setIn(copy[step], rest, value) : value;
  if (inner === undefined) {
    if (Array.isArray(copy)) (copy as unknown[]).splice(Number(step), 1);
    else delete copy[step];
  } else copy[step] = inner;
  return copy as Record<string, unknown>;
}

/** A condition on a record's values ({ status: closed }). */
const isCondition = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const isNew = (value: unknown) =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  !Object.keys(value).length;

/**
 * The specific operation that sets a key, when there is one (what-it-does.md §2): a text of the
 * content file through setText (empty restores the default), the app's name, description,
 * currency, time zone and formats through setApp; the Data keys each through the operation that
 * sets them (a key of a group written whole, from `whole`, the file as it is). Undefined leaves it
 * to editSpec with the key's path.
 */
export function operationFor(
  file: string,
  path: (string | number)[],
  value: unknown,
  whole?: unknown,
): [string, Record<string, unknown>] | undefined {
  if (
    file === "smithable.content.yml" &&
    path.length >= 2 &&
    path.every((p) => typeof p === "string") &&
    (typeof value === "string" || value === undefined)
  )
    return ["setText", { path, text: value ?? "" }];
  const [first, key] = path;
  if (
    file === "smithable.yml" &&
    path.length === 2 &&
    first === "app" &&
    typeof key === "string" &&
    ["name", "description", "currency", "timezone", "clock", "date", "week", "numbers"].includes(
      key,
    ) &&
    typeof value === "string"
  )
    return ["setApp", { [key]: value }];
  const [, name, third, field] = path;
  // A field written in the short form: its type and modifiers through changeField, which keeps
  // the data it can; taken away through removeField (a migration's, confirmed first).
  const added = isNew(value);
  // A new kind of record: added with a required name, its fields then added and changed.
  if (
    file === "smithable.yml" &&
    path.length === 2 &&
    first === "models" &&
    typeof key === "string" &&
    added
  )
    return ["addModel", { model: key, fields: { name: "string!" } }];
  if (
    file === "smithable.yml" &&
    path.length === 4 &&
    first === "models" &&
    third === "fields" &&
    typeof name === "string" &&
    typeof field === "string"
  ) {
    // A new field starts as a text; its type is changed after, through changeField.
    if (added) return ["addField", { model: name, field, type: "string" }];
    if (typeof value === "string") return ["changeField", { model: name, field, type: value }];
    if (value === undefined) return ["removeField", { model: name, field }];
  }
  // A page, an action or a query taken away through its own operation, which follows its references.
  if (
    file === "smithable.yml" &&
    path.length === 2 &&
    typeof key === "string" &&
    value === undefined
  ) {
    if (first === "pages") return ["removePage", { page: key }];
    if (first === "actions") return ["removeAction", { action: key }];
    if (first === "queries") return ["removeQuery", { query: key }];
  }
  // A page's address: what links to it in the texts follows.
  if (
    file === "smithable.yml" &&
    path.length === 3 &&
    first === "pages" &&
    third === "route" &&
    (typeof value === "string" || value === undefined)
  )
    return ["setRoute", { page: name, ...(value ? { route: value } : {}) }];
  // A chart's choices, as the command line's setChart makes them (T2910): a dashboard tile that
  // is a chart (it has by), or a chart section's chart. Unsaid is the default: none takes a
  // period or a series away, bar is the view unsaid; a by taken away is left to the file's edit.
  if (file === "smithable.yml" && first === "pages" && typeof key === "string") {
    const tile = path.length === 5 && path[2] === "dashboard";
    const section =
      path.length === 6 && (path[2] === "sections" || path[2] === "landing") && path[4] === "chart";
    const leaf = path.at(-1);
    const chart = path[3];
    const away: Record<string, string> = { period: "none", view: "bar", series: "none" };
    const own = at(whole, path.slice(0, -1)) as Record<string, unknown> | undefined;
    if (
      (section || (tile && own?.by !== undefined)) &&
      typeof chart === "string" &&
      typeof leaf === "string" &&
      ["by", "period", "view", "series"].includes(leaf) &&
      (typeof value === "string" || (value === undefined && away[leaf]))
    ) {
      const set = value ?? away[leaf];
      // A series goes with a split view, and a split view with a series: entering or leaving one
      // changes both in one edit, as one key at a time would be refused (T2910).
      const split = (view: unknown) => view === "groupedBar" || view === "stackedBar";
      const paired =
        leaf === "series" && set !== "none" && !split(own?.view)
          ? { view: "groupedBar" }
          : leaf === "series" && set === "none" && split(own?.view)
            ? { view: "bar" }
            : leaf === "view" && !split(set) && own?.series !== undefined
              ? { series: "none" }
              : {};
      return ["setChart", { page: key, chart, [leaf]: set, ...paired }];
    }
  }
  // A page's look, one key to one operation: [operation, its argument, what takes the key away
  // (undefined: the argument left out)].
  if (file === "smithable.ux.yml" && first === "pages" && typeof key === "string") {
    const look = UX_PAGE_KEYS[path.slice(2).join(".")];
    // A card without a text is said by its own argument, never by a word a field may be called.
    if (look?.[0] === "setCardText" && value === false)
      return ["setCardText", { page: key, noText: true }];
    if (look) {
      const [name, arg, away, list] = look;
      const fits =
        value === undefined ||
        (list ? Array.isArray(value) : !Array.isArray(value) && typeof value !== "object");
      if (fits)
        return [
          name,
          {
            page: key,
            ...(value !== undefined ? { [arg]: value } : away !== undefined ? { [arg]: away } : {}),
          },
        ];
    }
  }
  // The whole app's look: the AI badge, the menu, the chrome, the assistant's voice and the theme.
  if (
    file === "smithable.ux.yml" &&
    (typeof value === "string" || value === undefined || typeof value === "boolean")
  ) {
    const where = path.join(".");
    const text = typeof value === "string" ? value : undefined;
    if (where === "aiBadge" && typeof value !== "string")
      return ["setAiBadge", { value: value === undefined ? "default" : value ? "on" : "off" }];
    if (where === "builtWith" && typeof value !== "string")
      return ["setBuiltWith", { value: value ? "on" : "off" }];
    if (where === "menuActive" && value !== true && value !== false)
      return ["setMenuActive", { active: text ?? "inherit" }];
    if (where === "chrome" && value !== true && value !== false)
      return ["setChrome", { chrome: text ?? "inherit" }];
    if (where === "navigation" && value !== true && value !== false)
      return ["setMenuLayout", { navigation: text ?? "inherit" }];
    if (where === "assistant.voice" && text) return ["setAssistantVoice", { voice: text }];
    if (where === "assistant.dictation" && typeof value === "boolean")
      return ["setAssistantDictation", { value: value ? "on" : "off" }];
    // A theme key taken away is "none" where setTheme has it (motion's "none" is no motion at all).
    if ((where === "theme.preset" || where === "theme.motion") && text)
      return ["setTheme", { [where.slice(6)]: text }];
    const brand = {
      "theme.density": "density",
      "theme.brand.primary": "primary",
      "theme.brand.background": "background",
      "theme.brand.font": "font",
    }[where];
    if (brand && value !== true && value !== false)
      return ["setTheme", { [brand]: text ?? "none" }];
  }
  // A page's icon in the menu.
  if (
    file === "smithable.ux.yml" &&
    path.length === 3 &&
    first === "pages" &&
    third === "icon" &&
    typeof name === "string"
  )
    return ["setIcon", { page: name, icon: typeof value === "string" ? value : "auto" }];
  // Access: the default, and what visitors may open, read and add.
  if (
    file === "smithable.auth.yml" &&
    path.length === 1 &&
    first === "defaultAccess" &&
    typeof value === "string"
  )
    return ["setDefaultAccess", { access: value }];
  if (
    file === "smithable.auth.yml" &&
    path.length === 2 &&
    first === "public" &&
    typeof key === "string" &&
    ["pages", "read", "create"].includes(key) &&
    (Array.isArray(value) || value === undefined)
  )
    return ["setPublic", { [key]: value ?? [] }];
  // Sign-in and roles: who may sign in and how, the administrators, the roles' descriptions and the
  // new users' role, Ask, and what other programs reach with a key, each through its operation.
  if (file === "smithable.auth.yml") {
    const where = path.join(".");
    const list = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
    if (where === "signIn.selfSignUp" && (value === undefined || typeof value === "boolean"))
      return ["setSignUp", { who: value === false ? "invited" : "anyone" }];
    if (where === "signIn.changeOwnName" && (value === undefined || typeof value === "boolean"))
      return ["setNameChange", { who: value === false ? "admins" : "people" }];
    if (where === "signIn.providers" && list(value) && (value as string[]).length)
      return ["setProviders", { providers: value }];
    if (where === "signIn.allowedDomains" && (value === undefined || list(value)))
      return ["setDomains", { domains: value ?? [] }];
    if (where === "admins" && list(value) && (value as string[]).length)
      return ["setAdmins", { admins: value }];
    // The roles' descriptions and the new users' role, with every role as it is (setRoles keeps
    // what each was granted, and a description it is given none for).
    const roles = at(whole, ["roles"]);
    if (
      isCondition(roles) &&
      (where === "defaultRole" || /^roles\.[^.]+\.description$/.test(where))
    ) {
      const described = Object.fromEntries(
        Object.entries(roles).map(([name, r]) => [
          name,
          name === path[1] && path[2] === "description"
            ? value
            : isCondition(r) && typeof r.description === "string"
              ? r.description
              : undefined,
        ]),
      );
      // setRoles keeps a description it is given none for, so one taken away stays with editSpec.
      // It also writes the new users' role each time: the one the file has is given again, and
      // with no such line and one role besides admin (which setRoles would write) editSpec writes it.
      const kept = at(whole, ["defaultRole"]);
      const others = Object.keys(roles).filter((r) => r !== "admin");
      const fits =
        typeof value === "string" &&
        value.trim() !== "" &&
        (where === "defaultRole" || typeof kept === "string" || others.length !== 1);
      if (fits)
        return [
          "setRoles",
          {
            roles: Object.fromEntries(Object.entries(described).map(([n, d]) => [n, d ?? ""])),
            ...(where === "defaultRole"
              ? { defaultRole: value }
              : typeof kept === "string"
                ? { defaultRole: kept }
                : {}),
          },
        ];
    }
    // Ask: who gets it and whether it may change things, written whole by setAssistant.
    if (path[0] === "assistant" && path.length <= 2) {
      if (path.length === 1 && value === undefined) return ["setAssistant", { for: [] }];
      const next = setIn(at(whole, ["assistant"]), path.slice(1), value) as
        | Record<string, unknown>
        | undefined;
      const who = next?.for;
      const words = typeof who === "string" ? [who] : list(who) ? (who as string[]) : [];
      if (words.length && (next?.may === undefined || next.may === "read" || next.may === "change"))
        return [
          "setAssistant",
          { for: words, ...(next?.may === "change" ? { may: "change" } : {}) },
        ];
    }
    // What other programs reach with a key, written whole by setApi; none of it turns it off.
    if (path[0] === "api" && path.length <= 3) {
      if (path.length === 1 && value === undefined) return ["setApi", {}];
      const next = setIn(at(whole, ["api"]), path.slice(1), value) as
        | Record<string, unknown>
        | undefined;
      const models =
        next?.models === "all" ? ["all"] : list(next?.models) ? (next?.models as string[]) : [];
      const assistants = next?.assistants;
      // "except" is only with all: an edit of it beside a list is editSpec's to refuse, in its
      // words, not an operation that writes nothing (a left-over one is dropped when models change).
      if (path[1] === "except" && models[0] !== "all") return undefined;
      if (
        models.length &&
        (next?.actions === undefined || list(next.actions) || next.actions === "all")
      )
        return [
          "setApi",
          {
            models,
            ...(next?.actions !== undefined
              ? { actions: next.actions === "all" ? ["all"] : next.actions }
              : {}),
            // "except" belongs with all; left over beside a list, editSpec's checks say so.
            ...(list(next?.except) && models[0] === "all" ? { except: next?.except } : {}),
            ...(assistants ? { assistants: true } : {}),
            ...(isCondition(assistants) && assistants.delete === true
              ? { assistantsDelete: true }
              : {}),
          },
        ];
    }
  }
  // A role: the whole app, or what it may do beyond the record rule, a grant at a time.
  if (file === "smithable.auth.yml" && first === "roles" && typeof key === "string") {
    if (path.length === 2 && value === "all") return ["grant", { role: key, what: "all" }];
    if (
      path.length === 3 &&
      typeof third === "string" &&
      ["pages", "read", "create", "write", "delete", "actions", "review"].includes(third) &&
      (Array.isArray(value) || value === "all" || value === undefined) &&
      // No actions named is the key left out, which grant cannot say: its none is no action at all,
      // the role's own records included, and is written only when it is what was chosen (T5767).
      !(third === "actions" && !(value as unknown[] | undefined)?.length)
    )
      return [
        "grant",
        {
          role: key,
          what: third,
          names: value === "all" ? ["all"] : value?.length ? value : ["none"],
        },
      ];
    if (path.length === 3 && third === "actions" && value === "none")
      return ["grant", { role: key, what: third, names: ["none"] }];
  }
  if (file === "smithable.yml") {
    const model = typeof key === "string" ? key : "";
    // What a thing means, for the assistant and developers: the app's intent, a model's or a
    // field's description and intent (setMeaning; empty removes it).
    const meaning = (concept: string, which: string) =>
      (typeof value === "string" || value === undefined) &&
      ["description", "intent"].includes(which)
        ? (["setMeaning", { concept, [which]: value ?? "" }] as [string, Record<string, unknown>])
        : undefined;
    if (path.length === 2 && first === "app" && key === "intent") return meaning("app", "intent");
    // What an action means; timers, outgoing mail, payments and incoming calls taken away, and
    // their keys set, each through its own operation.
    if (
      first === "actions" &&
      model &&
      path.length === 3 &&
      (path[2] === "description" || path[2] === "intent")
    )
      return meaning(model, path[2]);
    if (model && path.length === 2 && value === undefined) {
      if (first === "timers") return ["removeTimer", { name: model }];
      if (first === "outgoing") return ["removeOutgoing", { outgoing: model }];
      if (first === "payments") return ["removePayment", { name: model }];
      if (first === "incoming") return ["removeIncoming", { name: model }];
    }
    if (first === "timers" && model && path.length === 3) {
      const which = String(path[2]);
      if (which === "where" && (value === undefined || isCondition(value)))
        return ["setTimer", { name: model, where: value ?? {} }];
      if (
        ["on", "at", "every", "cron", "run"].includes(which) &&
        (value === undefined || typeof value === "string")
      )
        return ["setTimer", { name: model, [which]: value ?? "none" }];
    }
    if (first === "outgoing" && model && path.length === 3 && path[2] === "to")
      if (typeof value === "string" || (Array.isArray(value) && value.length))
        return ["setOutgoingTo", { outgoing: model, to: value }];
    if (first === "payments" && model) {
      const which = path.slice(2).join(".");
      const pay = (args: Record<string, unknown>) =>
        ["setPayment", { name: model, ...args }] as [string, Record<string, unknown>];
      if ((which === "on" || which === "amount") && typeof value === "string")
        return pay({ [which]: value });
      if (which === "description" && (value === undefined || typeof value === "string"))
        return pay({ description: value || "none" });
      if (which === "paid.set" && (value === undefined || isCondition(value)))
        return pay({ paidSet: value ?? "none" });
      if (which === "refund.by" && (value === undefined || (Array.isArray(value) && value.length)))
        return pay({ refundBy: value ?? ["none"] });
    }
    // A page's lists, filters and choices, each through its own operation (the lists written whole).
    if (first === "pages" && model) {
      const page = model;
      const own = path[2];
      const op = (name: string, args: Record<string, unknown>) =>
        [name, { page, ...args }] as [string, Record<string, unknown>];
      if (path.length === 3) {
        const list = { search: "setSearch", filters: "setFilters", sortable: "setSortable" }[
          String(own)
        ];
        if (list && (value === undefined || Array.isArray(value)))
          return op(list, { fields: value ?? [] });
        if (own === "export" && (value === undefined || value === false))
          return op("setExport", { offered: value === false ? "off" : "on" });
        if (own === "import" && (value === undefined || typeof value === "boolean"))
          return op("setImport", { offered: value === undefined ? "rule" : value ? "on" : "off" });
        if (
          own === "favorites" &&
          (value === undefined || typeof value === "boolean" || value === "only")
        )
          return op("setFavorites", { mode: value === "only" ? "only" : value ? "on" : "off" });
        if (own === "mine" && (value === undefined || typeof value === "boolean"))
          return op("setMine", { mode: value ? "on" : "off" });
        if (own === "period") {
          if (value === undefined) return op("setPeriod", { field: "none" });
          if (typeof value === "string") return op("setPeriod", { field: value });
          if (isCondition(value)) return op("setPeriod", { byModel: value });
        }
        // What the page means; an action of the same name would take setMeaning's concept.
        const actions = (whole as { actions?: Record<string, unknown> } | undefined)?.actions;
        if ((own === "description" || own === "intent") && !actions?.[page])
          return meaning(page, own);
      }
      if (own === "contact" && path.length <= 4) {
        if (path.length === 3 && value === undefined) return op("setContact", {});
        const next = setIn(at(whole, path.slice(0, 3)), path.slice(3), value) as unknown;
        const contact = typeof next === "string" ? { to: next } : (next as Record<string, unknown>);
        const said = {
          ...(typeof contact?.to === "string" ? { to: contact.to } : {}),
          ...(typeof contact?.keep === "string" ? { keep: contact.keep } : {}),
        };
        if (Object.keys(said).length) return op("setContact", said);
      }
      // A landing page's or a page of sections' parts: one taken away, and which records one shows.
      // (The hero's buttons and shortcuts stay with editSpec: their keys are every section's.)
      const section = path[3];
      if ((own === "landing" || own === "sections") && typeof section === "string") {
        if (path.length === 4 && value === undefined) return op("removeSection", { section });
        const key = path[4];
        if (path.length === 5 && key === "where" && (value === undefined || isCondition(value)))
          return op("setSectionWhere", { section, where: value ?? {} });
      }
      // A filter's value until the viewer chooses: one filter at a time, "none" taking it away.
      if (own === "defaultFilter" && path.length <= 4) {
        // setDefaultFilter reads several values from one text by its commas: a value with a comma
        // of its own stays with editSpec.
        const comma = (v: unknown): boolean =>
          Array.isArray(v)
            ? v.some((x) => String(x).includes(","))
            : isCondition(v) && Object.values(v).some(comma);
        if (comma(value)) return undefined;
        const asText = (v: unknown) =>
          Array.isArray(v) ? v.map(String).join(",") : v === undefined ? "none" : String(v);
        if (path.length === 4)
          return op("setDefaultFilter", { field: path[3], value: asText(value) });
        const before = (at(whole, path) ?? {}) as Record<string, unknown>;
        const after = (isCondition(value) ? value : {}) as Record<string, unknown>;
        const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
          (k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]),
        );
        if (changed.length === 1)
          return op("setDefaultFilter", {
            field: changed[0],
            value: asText(after[changed[0] ?? ""]),
          });
      }
    }
    if (first === "models" && model) {
      const own = path[2];
      if (
        path.length === 4 &&
        value === undefined &&
        ["capacity", "schedule", "occupies"].includes(String(own))
      )
        return undefined;
      // These operations keep optional keys they are not given. A complete local draft that
      // removed one must replace the group, as an individual key's removal already does.
      if (
        path.length === 3 &&
        ["thread", "capacity", "schedule", "occupies"].includes(String(own)) &&
        isCondition(value)
      ) {
        const before = at(whole, path);
        const gone = isCondition(before)
          ? Object.keys(before).filter((key) => !(key in value))
          : [];
        // Not when the cancelling deadline goes: closesChanges needs it, and the group written
        // whole by its own operation leaves both out.
        const deadline = (own === "capacity" || own === "occupies") && gone.includes("cancelUntil");
        if (gone.length && !deadline) return undefined;
      }
      if (path.length === 3 && (own === "description" || own === "intent"))
        return meaning(model, own);
      if (
        path.length === 3 &&
        own === "trash" &&
        (typeof value === "boolean" || value === undefined)
      )
        return ["setTrash", { model, trash: value === true }];
      // A show window (show-window.md): on or off through its own operation, which asks first when
      // turning it off would put records outside their times back on show.
      if (
        path.length === 3 &&
        own === "window" &&
        (typeof value === "boolean" || value === undefined)
      )
        return ["setWindow", { model, window: value === true }];
      if (
        path.length === 3 &&
        own === "ownedBy" &&
        (typeof value === "string" || value === undefined)
      )
        return ["setOwner", { model, ...(value ? { field: value } : {}) }];
      if (path.length === 3 && own === "namedBy") {
        if (value === undefined || (Array.isArray(value) && !value.length))
          return ["setNamedBy", { model, none: true }];
        if (typeof value === "string") return ["setNamedBy", { model, parts: [value] }];
        if (Array.isArray(value) && value.length) return ["setNamedBy", { model, parts: value }];
      }
      if (path.length === 3 && own === "review") {
        if (value === undefined || (Array.isArray(value) && !value.length))
          return ["setReview", { model, fields: ["none"] }];
        if (value === "all") return ["setReview", { model, fields: ["all"] }];
        if (Array.isArray(value) && value.length) return ["setReview", { model, fields: value }];
      }
      // A field's rules: who fills it, locked, required while a condition holds, unique.
      if (path.length === 5 && own === "fields" && typeof field === "string") {
        const which = path[4];
        if (which === "description" || which === "intent")
          return meaning(`${model}.${field}`, which);
        const rules = (args: Record<string, unknown>) =>
          ["setFieldRules", { model, field, ...args }] as [string, Record<string, unknown>];
        if (which === "by" && (value === "app" || value === undefined))
          return rules({ by: value ?? "" });
        if (which === "sequence" && (value === undefined || typeof value === "boolean"))
          return rules({ sequence: value === true });
        // Its default and bounds, each through its own operation.
        if (which === "default") {
          // An emptied box ("") takes the default away, as no value does.
          if (value === undefined || value === "")
            return ["setFieldDefault", { model, field, remove: true }];
          if (["string", "number", "boolean"].includes(typeof value))
            return ["setFieldDefault", { model, field, value: String(value) }];
        }
        if (
          (which === "min" || which === "max") &&
          (value === undefined || typeof value === "number")
        ) {
          // Taken away: the other bound stays, so both are written again without this one.
          const other = which === "min" ? "max" : "min";
          const kept = at(whole, [...path.slice(0, 4), other]);
          if (value === undefined)
            return typeof kept === "number"
              ? undefined
              : ["setFieldRange", { model, field, none: true }];
          return ["setFieldRange", { model, field, [which]: value }];
        }
        if (
          which === "unique" &&
          (value === undefined ||
            typeof value === "boolean" ||
            value === "owner" ||
            value === "app")
        )
          return rules({ unique: String(value ?? false) });
        if (which === "locked") {
          if (value === true) return rules({ once: true, locked: {} });
          if (value === undefined || value === false) return rules({ once: false, locked: {} });
          if (isCondition(value)) return rules({ once: false, locked: value });
        }
        // Always required is the type's "!" (changeField); a condition is the field's rule.
        if (which === "required" && (value === undefined || isCondition(value)))
          return rules({ required: value ?? {} });
      }
      // A conversation's fields, the whole setting or one of its keys, through setThread.
      if (own === "thread" && path.length >= 3 && path.length <= 4) {
        if (path.length === 3 && value === undefined) return ["setThread", { model, none: true }];
        const next = setIn(at(whole, path.slice(0, 3)), path.slice(3), value);
        // A key taken away is left to editSpec: setThread keeps what it is not given.
        if (next && (path.length === 3 || value !== undefined)) {
          const side = next.side as { field?: unknown; ours?: unknown } | undefined;
          // A side half given (its field without our value) is kept by editSpec until whole.
          const paired = typeof side?.field === "string" && typeof side.ours === "string";
          if (side !== undefined && !paired) return undefined;
          const args = {
            ...(typeof next.body === "string" ? { body: next.body } : {}),
            ...(typeof next.author === "string" ? { author: next.author } : {}),
            ...(paired ? { side: side?.field, ours: side?.ours } : {}),
          };
          if (Object.keys(args).length) return ["setThread", { model, ...args }];
        }
      }
      // A limit per referenced record, written whole by setCapacity.
      if (own === "capacity" && path.length >= 3) {
        if (path.length === 3 && value === undefined)
          return ["setCapacity", { model, per: "none" }];
        const next = setIn(at(whole, path.slice(0, 3)), path.slice(3), value);
        if (next && typeof next.per === "string" && next.max !== undefined)
          return [
            "setCapacity",
            {
              model,
              per: next.per,
              max: String(next.max),
              ...(isCondition(next.where) ? { where: next.where } : {}),
              ...(typeof next.closes === "string" ? { closes: next.closes } : {}),
              ...(typeof next.cancelUntil === "string" ? { cancelUntil: next.cancelUntil } : {}),
              // Only with a deadline to close by; a deadline taken away takes it along.
              ...(typeof next.cancelUntil === "string" && typeof next.closesChanges === "boolean"
                ? { closesChanges: next.closesChanges }
                : {}),
            },
          ];
      }
      // When a booked record is free, written whole by setSchedule (its hours, breaks, gap, time away).
      if (own === "schedule" && path.length >= 3) {
        if (path.length === 3 && value === undefined)
          return ["setSchedule", { model, hours: "none" }];
        const next = setIn(at(whole, path.slice(0, 3)), path.slice(3), value);
        if (next && isCondition(next.hours) && Object.keys(next.hours).length)
          return [
            "setSchedule",
            {
              model,
              hours: next.hours,
              ...(next.breaks !== undefined ? { breaks: next.breaks } : {}),
              ...(next.gap !== undefined ? { gap: String(next.gap) } : {}),
              ...(next.away !== undefined ? { away: next.away } : {}),
            },
          ];
      }
      // Whose time a record takes, written whole by setOccupies.
      if (own === "occupies" && path.length >= 3) {
        if (path.length === 3 && value === undefined)
          return ["setOccupies", { model, resource: "none" }];
        const next = setIn(at(whole, path.slice(0, 3)), path.slice(3), value);
        const text = (key: string) => (typeof next?.[key] === "string" ? next[key] : undefined);
        if (next && text("resource") && text("starts") && text("duration"))
          return [
            "setOccupies",
            {
              model,
              resource: text("resource"),
              starts: text("starts"),
              duration: text("duration"),
              ...(isCondition(next.while) ? { while: next.while } : {}),
              ...(text("cancelUntil") ? { cancelUntil: text("cancelUntil") } : {}),
              // Only with a deadline to close by; a deadline taken away takes it along.
              ...(text("cancelUntil") && typeof next.closesChanges === "boolean"
                ? { closesChanges: next.closesChanges }
                : {}),
              ...(text("cancelTo") ? { cancelTo: text("cancelTo") } : {}),
            },
          ];
      }
      // Fields unique together: one rule added, taken away or given another scope is one setUnique.
      if (own === "unique" && path.length >= 3) {
        const rules = (list: unknown) =>
          (Array.isArray(list) ? list : []).map((e) =>
            Array.isArray(e)
              ? { fields: e.map(String) }
              : {
                  fields: ((e as { fields?: unknown[] })?.fields ?? []).map(String),
                  scope: (e as { scope?: string })?.scope,
                },
          );
        const before = rules(at(whole, path.slice(0, 3)));
        const after = rules(
          path.length === 3 ? value : setIn(at(whole, path.slice(0, 3)), path.slice(3), value),
        );
        const key = (r: { fields: string[] }) => [...r.fields].sort().join(" ");
        const gone = before.filter((b) => !after.some((a) => key(a) === key(b)));
        const added = after.filter(
          (a) => !before.some((b) => key(a) === key(b) && a.scope === b.scope),
        );
        if (gone.length === 1 && !added.length)
          return ["setUnique", { model, fields: gone[0]?.fields, remove: true }];
        if (added.length === 1 && !gone.length && (added[0]?.fields.length ?? 0) >= 2)
          return [
            "setUnique",
            {
              model,
              fields: added[0]?.fields,
              ...(added[0]?.scope ? { scope: added[0].scope } : {}),
            },
          ];
      }
    }
  }
  return undefined;
}

const GRANT_MODELS = ["read", "create", "write", "delete", "review"];

/**
 * The names a list of names in the auth file offers (its roles' and visitors' grants): the pages,
 * the kinds of record or the custom actions of the app, read from smithable.yml.
 */
/**
 * The values a fixed choice offers at a path, narrowed where the file around it allows fewer: a
 * chart's view offers its split views only once it has a series, and only them while it has one
 * (T2910), so the form never sends a view core refuses for the missing or extra series. The value
 * it has stays offered.
 */
export function valuesFor(
  file: string,
  path: (string | number)[],
  values: string[],
  spec: unknown,
): string[] {
  const chart =
    file === "smithable.yml" &&
    path[0] === "pages" &&
    path.at(-1) === "view" &&
    ((path.length === 5 && path[2] === "dashboard") ||
      (path.length === 6 &&
        (path[2] === "sections" || path[2] === "landing") &&
        path[4] === "chart"));
  if (!chart) return values;
  const own = at(spec, path.slice(0, -1)) as Record<string, unknown> | undefined;
  const split = (view: string) => view === "groupedBar" || view === "stackedBar";
  const series = own?.series !== undefined;
  // What the chart counts, and its by as the file writes it: a date's type, or a choice's
  // values (one reference away, a choice too). A tile with no by is no chart: no view to offer;
  // a by not read here offers bars alone.
  const average = own?.average !== undefined;
  const model = String(own?.count ?? String(own?.sum ?? own?.average ?? "").split(".")[0]);
  const by = typeof own?.by === "string" ? own.by : "";
  const typeOf = (on: string, name: string) => {
    const field = at(spec, ["models", on, "fields", name]);
    return String(
      typeof field === "object" && field && !Array.isArray(field)
        ? (field as Record<string, unknown>).type
        : (field ?? ""),
    );
  };
  // One reference away, and no further: a choice of the model the reference points to.
  const [first = "", second, further] = by.split(".");
  const type =
    second !== undefined
      ? typeOf(typeOf(model, first).replace(/[!?]$/, ""), second)
      : typeOf(model, first);
  const choice = further === undefined && type.includes("|");
  const date = second === undefined && /^date(time)?!?$/.test(type);
  const fits = (view: string) =>
    by !== "" &&
    (split(view)
      ? series && !(average && view === "stackedBar")
      : !series &&
        (view === "bar" ||
          (view === "line" && date) ||
          ((view === "pie" || view === "donut") && choice && !average)));
  return values.filter((view) => view === own?.view || fits(view));
}

export function choicesFor(file: string, path: (string | number)[], spec: unknown): string[] {
  if (file !== "smithable.auth.yml") return [];
  const what =
    path[0] === "roles" && path.length === 3
      ? path[2]
      : path[0] === "public" && path.length === 2
        ? path[1]
        : undefined;
  const keys = (key: string) =>
    Object.keys(((spec ?? {}) as Record<string, Record<string, unknown> | undefined>)[key] ?? {});
  if (what === "pages") return keys("pages");
  if (what === "actions") return keys("actions");
  if (typeof what === "string" && GRANT_MODELS.includes(what)) return keys("models");
  return [];
}

/**
 * The operation that renames an entry of a named map, when there is one: a field, a kind of
 * record, a page, an action or a query through its rename, which keeps its data (an action's or a
 * query's code) and follows every reference.
 * Undefined offers no rename (a plain edit would lose it).
 */
export function renameFor(
  file: string,
  path: (string | number)[],
  to: string,
): [string, Record<string, unknown>] | undefined {
  const [first, model, third, from] = path;
  if (
    file === "smithable.yml" &&
    path.length === 4 &&
    first === "models" &&
    third === "fields" &&
    typeof model === "string" &&
    typeof from === "string"
  )
    return ["renameField", { model, from, to }];
  if (file === "smithable.yml" && path.length === 2 && typeof model === "string") {
    if (first === "models") return ["renameModel", { from: model, to }];
    if (first === "pages") return ["renamePage", { from: model, to }];
    if (first === "actions") return ["renameAction", { from: model, to }];
    if (first === "queries") return ["renameQuery", { from: model, to }];
  }
  return undefined;
}

/**
 * What a control is called for a screen reader when its key gives no label of its own: the last
 * name on its path in words, and a list's item by its place.
 */
export function pathLabel(path: readonly (string | number)[]): string {
  const last = path.at(-1);
  if (typeof last === "number") return `${pathLabel(path.slice(0, -1))} ${last + 1}`;
  return humanize(last ?? "") || "Value";
}
