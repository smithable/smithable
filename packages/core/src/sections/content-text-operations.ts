import { notText } from "../content/texts.js";
import {
  ASSISTANT_TEXTS,
  BUSINESS_TEXTS,
  type BusinessTexts,
  LANGUAGES,
  sectionItemTexts,
} from "../content.js";
import type { YamlEditor, YamlValue } from "../edit.js";
import { humanize, plural } from "../naming.js";
import { type Editors, type Note, type Operation, OperationError, refTo } from "../operation.js";
import { pageModel } from "../patterns.js";
import { noSection, noSuch } from "../plain.js";
import { contentIn, put } from "./content-edit.js";

/** A list's value with its texts empty: the places of a translation still to be made. */
function emptied(value: unknown): YamlValue {
  if (typeof value === "string") return "";
  if (Array.isArray(value)) return value.map(emptied);
  if (!value || typeof value !== "object") return value as YamlValue;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, inner]) =>
      notText(key, inner) || typeof inner === "number" || typeof inner === "boolean"
        ? []
        : [[key, emptied(inner)]],
    ),
  );
}

/**
 * A language matches a list's items by their place (languages.md §2): the list a text is in gets
 * the places of the app's own first, its texts left empty, where the language has none yet.
 */
function placesFor(editors: Editors, content: YamlEditor, path: string[]) {
  if (content === editors.content) return;
  for (let end = 1; end < path.length; end++) {
    const at = path.slice(0, end);
    const own = editors.content.get(at);
    if (!Array.isArray(own)) continue;
    const said = content.get(at) ?? [];
    if (!Array.isArray(said) || said.length >= own.length) continue;
    content.put(at, [...said, ...own.slice(said.length).map(emptied)] as YamlValue);
  }
}

/**
 * Sets one visible text in smithable.content.yml, e.g. a page's subtitle or a field's label,
 * as clicking a text in the preview and retyping it does. An empty text removes it, so the
 * text Smithable derives from names comes back. Which paths exist is the content file's own
 * validation, run after every operation.
 */
export const setText: Operation<{ path: string[]; text: string; language?: string }> = {
  name: "setText",
  sets: ["smithable.content.yml:**"],
  summary:
    'Change a visible text, e.g. path [pages, customers, subtitle] or [models, Customer, fields, email, label] ("" restores the default).',
  schema: {
    type: "object",
    required: ["path", "text"],
    additionalProperties: false,
    properties: {
      path: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        description: "Where in smithable.content.yml, e.g. [pages, customers, title].",
      },
      text: {
        type: "string",
        description: 'The new text; "" restores the default.',
        "x-may-be-empty": true,
      },
      language: {
        enum: [...LANGUAGES],
        description:
          "In one of the app's other languages: its file, smithable.content.<language>.yml.",
      },
    },
  },
  positional: ["text", "...path"],
  describe: ({ path, text, language }) =>
    `${text ? `Change the text ${path.join(".")} to "${text}"` : `Restore the text ${path.join(".")}`}${language ? ` in ${language}` : ""}`,
  destructive: () => false,
  apply(editors, { path, text, language }) {
    const content = contentIn(editors, language);
    if (text) placesFor(editors, content, path);
    const parent = path.slice(0, -1);
    const before = content.get(path);
    // A stored file is not text, and a picture holding one changes only by choosing another file,
    // which a person does (media-storage.md §2).
    const last = path[path.length - 1];
    if (last === "asset" || (last === "src" && content.has([...parent, "asset"])))
      throw new OperationError(
        "This picture is a stored file, not text: choose another in Photos and videos.",
      );
    // An item of a plain list, e.g. one of a plan's features.
    if (Array.isArray(content.get(parent)) && typeof content.get(path) === "string") {
      if (text === "") throw new OperationError("A list's item has no default text.");
      content.setItem(parent, Number(path[path.length - 1]), text);
    } else if (text === "") {
      if (!content.has(path)) throw new OperationError(`${path.join(".")} has no text of its own.`);
      content.removeAndPrune(path, 0);
    } else put(content, path, text);
    // Another file is not known to be made by an AI, nor to have the old one's smaller copies:
    // the picture loses its mark, its kind and its widths, or wide screens would show the old
    // picture (and a kind left without the mark is an error, picture-kinds.md §2).
    if (path[path.length - 1] === "src" && before !== text)
      for (const key of ["generated", "kind", "library", "width", "widths"])
        if (content.has([...parent, key])) content.remove([...parent, key]);
    return [];
  },
};

/**
 * Several visible texts at once, each as setText would set it, in one change that one undo takes
 * back: a language file's first draft (docs/design/languages.md §1) is a hundred of them.
 */

export const setTexts: Operation<{ texts: Record<string, string>; language?: string }> = {
  name: "setTexts",
  summary:
    'Change several visible texts at once, each by its path in dots, e.g. { "pages.customers.title": "Kunder" }; with language, in that language file. A key with a dot in it (a choice value like "e.g.") cannot be reached this way: use setText.',
  schema: {
    type: "object",
    required: ["texts"],
    additionalProperties: false,
    properties: {
      texts: {
        type: "object",
        additionalProperties: { type: "string" },
        minProperties: 1,
        description:
          'Path in dots → text, e.g. { "models.Customer.label": "Kund" }; "" restores the default.',
      },
      language: {
        enum: [...LANGUAGES],
        description:
          "In one of the app's other languages: its file, smithable.content.<language>.yml.",
      },
    },
  },
  positional: [],
  describe: ({ texts, language }) =>
    `Change ${Object.keys(texts).length} texts${language ? ` in ${language}` : ""}`,
  destructive: () => false,
  apply(editors, { texts, language }, ir) {
    const content = contentIn(editors, language);
    for (const [path, text] of Object.entries(texts)) {
      const parts = path.split(".");
      if (/^pages\.[^.]+\.[^.]+\.items\.\d+(?:\.|$)/.test(path)) {
        const item = parts.slice(0, 5);
        const section = ir.pages
          .find((page) => page.id === parts[1])
          ?.sections.find((entry) => entry.name === parts[2]);
        if (
          section &&
          sectionItemTexts(section.kind) &&
          !(content.has(item) || editors.content.has(item))
        )
          throw new OperationError(
            `There is no ${item.join(".")}. Use setItems to set the section's list first.`,
          );
      }
      setText.apply(editors, { path: parts, text, ...(language ? { language } : {}) }, ir);
    }
    return [];
  },
};

/**
 * Ask's visible texts (docs/design/ask-defaults.md §2): its name, greeting, placeholder and the
 * sentence of what it is for. Each one given is set; "" clears it, so the kit's words come back.
 */
export const setAssistantTexts: Operation<{
  name?: string;
  greeting?: string;
  placeholder?: string;
  about?: string;
}> = {
  name: "setAssistantTexts",
  summary:
    'Set the texts of Ask, the assistant in the app: its name ("Ask" by default), the first line it shows, the question box\'s placeholder, and one sentence of what it is for (shown and given to the model); "" clears one.',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", description: 'The panel\'s name, e.g. Nova; "" for "Ask".' },
      greeting: { type: "string", description: "The first line it shows." },
      placeholder: { type: "string", description: "The question box's placeholder." },
      about: { type: "string", description: "One sentence of what it is for." },
    },
  },
  positional: [],
  describe: (args) =>
    `Ask's texts: ${ASSISTANT_TEXTS.filter((k) => args[k] !== undefined)
      .map((k) => (args[k] ? `${k} "${args[k]}"` : `${k} as the app says it`))
      .join(", ")}`,
  destructive: () => false,
  apply(editors, args) {
    const given = ASSISTANT_TEXTS.filter((k) => args[k] !== undefined);
    if (!given.length)
      throw new OperationError("Give one of name, greeting, placeholder or about.");
    for (const key of given) {
      const text = (args[key] as string).trim();
      const path = ["assistant", key];
      if (text) put(editors.content, path, text);
      else if (editors.content.has(path)) editors.content.removeAndPrune(path, 0);
    }
    return [];
  },
};

/** The firm's own details, once (`business`); each one given is set, "" takes it away. */
export const setBusiness: Operation<BusinessTexts> = {
  name: "setBusiness",
  summary:
    "Set the firm's own details in one place: name, address, phone, email, hours. Contact sections, a footer's line and the privacy page show them where they say none of their own (a section's own text, e.g. pages.home.contact.phone, wins: setText \"\" on it shows the firm's); \"\" takes one away. It never changes who gets the app's mail.",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      name: { type: "string", description: "The firm's name." },
      address: { type: "string", description: "Its address, on one line or several." },
      phone: { type: "string", description: "The number people call." },
      email: { type: "string", description: "The address people write to; shown only." },
      hours: { type: "string", description: "Opening hours, one per line." },
    },
  },
  positional: [],
  describe: (args) =>
    `The firm's details: ${BUSINESS_TEXTS.filter((k) => args[k] !== undefined)
      .map((k) => (args[k]?.trim() ? `${k} "${args[k]?.trim()}"` : `no ${k}`))
      .join(", ")}`,
  destructive: () => false,
  apply({ content }, args, ir) {
    const given = BUSINESS_TEXTS.filter((k) => args[k] !== undefined);
    if (!given.length)
      throw new OperationError("Give one of name, address, phone, email or hours.");
    for (const key of given) {
      const text = (args[key] as string).trim();
      if (text) put(content, ["business", key], text);
      else if (content.has(["business", key])) content.removeAndPrune(["business", key], 0);
    }
    // A contact section's own text wins, so the new one is not shown there. Said, never cleared
    // here: it may be another office's.
    const kept = ir.pages.flatMap((page) =>
      page.sections
        .filter((section) => section.kind === "contact")
        .flatMap(({ name }) =>
          given.flatMap((key) => {
            const path = ["pages", page.id, name, key];
            const own = content.get(path);
            const text = (args[key] as string).trim();
            return typeof own === "string" && own.trim() && text && own.trim() !== text
              ? [`${path.join(".")} keeps its own "${own.trim()}"`]
              : [];
          }),
        ),
    );
    return kept.length ? [{ note: `not shown everywhere: ${kept.join(", ")}` }] : [];
  },
};

/**
 * Calls a kind of record by other names in one change: its names for one and for several, and
 * the title (and so the menu entry) of each of its list pages that carried the old name for
 * several, so the app never says "New job" under "Orders".
 */
export const nameRecords: Operation<{ model: string; one: string; several?: string }> = {
  name: "nameRecords",
  summary:
    "Call a kind of record by other names, for one and for several, and retitle its list pages that carried the old name.",
  schema: {
    type: "object",
    required: ["model", "one"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      one: { type: "string", description: 'The name for one, e.g. "Job".' },
      several: {
        type: "string",
        description:
          'The name for several, e.g. "Jobs"; without it, the plural of the name for one.',
      },
    },
  },
  positional: ["model", "one", "several"],
  describe: ({ model, one, several }) =>
    `Call ${model} records "${one.trim()}" and "${several?.trim() || plural(one.trim())}"`,
  destructive: () => false,
  apply({ content }, { model, one, several }, ir) {
    if (!ir.models.some((m) => m.name === model))
      throw noSuch("model", model, ir, `There is no kind of record named "${model}".`);
    const single = one.trim();
    if (!single) throw new OperationError("Give the name for one.");
    const many = several?.trim() || plural(single);
    const own = (path: string[]) => {
      const text = content.get(path);
      return typeof text === "string" ? text : undefined;
    };
    const label = own(["models", model, "label"]);
    const beforeOne = label ?? humanize(model);
    const before =
      own(["models", model, "pluralLabel"]) ?? (label ? plural(label) : humanize(plural(model)));
    put(content, ["models", model, "label"], single);
    put(content, ["models", model, "pluralLabel"], many);
    for (const page of ir.pages)
      if (
        page.pattern.kind === "crud" &&
        pageModel(page) === model &&
        (own(["pages", page.id, "title"]) ?? humanize(page.id)) === before
      )
        put(content, ["pages", page.id, "title"], many);
    // The fields that point at it, where they carried its old name: Order.customer "Customer",
    // Customer.orders "Orders".
    for (const m of ir.models)
      for (const f of m.fields) {
        if (f.type.kind !== "relation" || f.type.model !== model) continue;
        const path = ["models", m.name, "fields", f.name, "label"];
        if ((own(path) ?? humanize(f.name)) === (f.type.many ? before : beforeOne))
          put(content, path, f.type.many ? many : single);
      }
    // A menu with a label of its own that was the old name.
    const menus = content.get(["menus"]);
    if (menus && typeof menus === "object" && !Array.isArray(menus))
      for (const key of Object.keys(menus))
        if (own(["menus", key, "label"]) === before) put(content, ["menus", key, "label"], many);
    return [];
  },
};

/**
 * A section's items at once (a features section's points, a FAQ's questions and answers, the
 * testimonials), in place of the ones it had: a first draft writes them from what a page or a
 * description says, so the section is not a heading over nothing. No items removes them.
 */
export const setItems: Operation<{
  page: string;
  section: string;
  items: Record<string, string>[];
  language?: string;
}> = {
  name: "setItems",
  summary:
    "Set a landing section's items, in place of its others: features { title, text }, faq { question, answer }, testimonials { quote, name, role }, footer { label, link }, pricing { name, price, period, text, button }; no items removes them.",
  schema: {
    type: "object",
    required: ["page", "section", "items"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. home." }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The section, e.g. features or faq." },
      ),
      items: {
        type: "array",
        maxItems: 12,
        items: { type: "object", additionalProperties: { type: "string" } },
        description: 'Each item\'s texts by key, e.g. [{ "question": "…", "answer": "…" }].',
      },
      language: {
        enum: [...LANGUAGES],
        description:
          "In one of the app's other languages: its file, smithable.content.<language>.yml.",
      },
    },
  },
  positional: ["page", "section"],
  describe: ({ page, section, items }) =>
    items.length
      ? `Give the ${section} section of ${page} ${items.length} item${items.length === 1 ? "" : "s"}`
      : `Remove the items of the ${section} section of ${page}`,
  destructive: () => false,
  apply(editors, { page, section, items, language }, ir) {
    const found = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section);
    if (!found) throw noSection(page, section, ir);
    const keys = sectionItemTexts(found.kind);
    if (!keys)
      throw new OperationError(`A ${found.kind} section has no items of texts to set here.`);
    for (const item of items)
      for (const [key, value] of Object.entries(item)) {
        if (!keys.includes(key))
          throw new OperationError(
            `A ${found.kind} section's item has no "${key}": its texts are ${keys.join(", ")}.`,
          );
        if (typeof value !== "string") throw new OperationError(`"${key}" is a text.`);
      }
    const content = contentIn(editors, language);
    const path = ["pages", page, section, "items"];
    const kept = items.filter((item) => Object.values(item).some((v) => v.trim()));
    const before = content.get(path);
    content.put(path, kept.length ? kept : undefined, { prune: 0 });
    return content === editors.content ? translationsFollow(editors, path, before, kept) : [];
  },
};

/**
 * The other languages match a section's items by their place, so each language's list is written
 * again in the new order (languages.md §2): a text that is as before keeps its translation, a new
 * or changed one is left empty, to be filled in.
 */
function translationsFollow(
  { content, translations }: Editors,
  path: string[],
  before: unknown,
  items: Record<string, string>[],
): Note[] {
  const old: Record<string, unknown>[] = Array.isArray(before) ? before : [];
  // For each new item, the places it may have had: the one with most of its texts first, then its own.
  const from = items.map((item, i) => {
    const alike = (at: number) =>
      Object.entries(item).filter(([key, text]) => text.trim() && old[at]?.[key] === text).length;
    return [...old.keys()]
      .filter(alike)
      .sort((a, b) => alike(b) - alike(a) || Number(b === i) - Number(a === i));
  });
  const texts = items.map((item) =>
    Object.entries(item).filter(([key, text]) => text.trim() && !notText(key, text)),
  );
  const moved: string[] = [];
  const written: string[] = [];
  for (const language of (content.get(["languages"]) as string[] | undefined) ?? []) {
    const file = translations.get(language);
    if (!file) continue;
    const now = file.get(path);
    const said: Record<string, unknown>[] = Array.isArray(now) ? now : [];
    // Written before the app's own list was: its places are all there is to go by.
    if (!old.length && said.length) continue;
    const next = texts.map((entries, i) =>
      Object.fromEntries(
        entries.map(([key, text]) => {
          const at = from[i]?.find((j) => old[j]?.[key] === text && said[j]?.[key]);
          const word = at === undefined ? "" : (said[at]?.[key] as string);
          if (word && at !== i && !moved.includes(language)) moved.push(language);
          return [key, word];
        }),
      ),
    );
    file.put(path, next.length ? next : undefined, { prune: 0 });
    written.push(language);
  }
  const fresh = texts.flatMap((entries, i) =>
    entries.filter(([key, text]) => !from[i]?.some((j) => old[j]?.[key] === text)),
  ).length;
  return [
    ...(moved.length ? [{ note: `the texts in ${moved.join(", ")} moved with their items` }] : []),
    ...(fresh && written.length
      ? [
          {
            note: `${fresh} new ${fresh === 1 ? "text is" : "texts are"} left empty in ${written.join(", ")}, to be translated`,
          },
        ]
      : []),
  ];
}
