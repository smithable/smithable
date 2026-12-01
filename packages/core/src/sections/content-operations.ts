import { parse, stringify } from "yaml";
import { confirmationOf } from "../contact-map.js";
import {
  ASSET_ID,
  ASSISTANT_TEXTS,
  derivedTexts,
  FILM_HEIGHTS,
  FILM_SECONDS,
  FILM_SRC,
  IMAGE_SRC,
  LANGUAGES,
  LOGO_SRC,
  notText,
  sectionItemTexts,
  sectionTakesPicture,
} from "../content.js";
import type { YamlEditor, YamlValue } from "../edit.js";
import { initialsForm } from "../initials.js";
import type { SpecIR } from "../ir.js";
import { mediaSlots } from "../media.js";
import { humanize, plural } from "../naming.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../operation.js";
import { pageModel } from "../patterns.js";

/**
 * Sets one visible text in smithable.content.yml, e.g. a page's subtitle or a field's label,
 * as clicking a text in the preview and retyping it does. An empty text removes it, so the
 * text Smithable derives from names comes back. Which paths exist is the content file's own
 * validation, run after every operation.
 */
const setText: Operation<{ path: string[]; text: string; language?: string }> = {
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
      text: { type: "string", description: 'The new text; "" restores the default.' },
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
    const main = (editors.content.get(["language"]) as string | undefined) ?? LANGUAGES[0];
    const content =
      language === undefined || language === main
        ? editors.content
        : editors.translations.get(language);
    if (!content)
      throw new OperationError(
        `The app is not in "${language}": add it first (smithable op addLanguage ${language}).`,
      );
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
/**
 * The owner's review of a privacy page (legal-page.md §6.4): records that they read its
 * description of the app as it is now. The host computes the facts' fingerprint and the day; the
 * record names nobody, and undo takes it back like any change.
 */
const reviewPrivacyPage: Operation<{ page: string; facts: string; on: string }> = {
  name: "reviewPrivacyPage",
  sets: ["smithable.content.yml:pages.*.reviewed", "smithable.content.yml:pages.*.reviewed.*"],
  summary:
    "Record that the owner reviewed the privacy page's description of the app as it is now: the fingerprint of its facts and the day (UTC). It asks again when the facts change.",
  schema: {
    type: "object",
    required: ["page", "facts", "on"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Privacy page" }),
      facts: {
        type: "string",
        pattern: "^[0-9a-f]{16}$",
        description: "The fingerprint of the page's facts, as the host computes it.",
      },
      on: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "The day, UTC." },
    },
  },
  positional: ["page", "facts", "on"],
  describe: ({ page }) => `Reviewed the ${page} page's description of the app`,
  destructive: () => false,
  apply(editors, { page, facts, on }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    if (found?.pattern.kind !== "legal")
      throw new OperationError(`"${page}" is not a privacy page.`);
    if (!/^[0-9a-f]{16}$/.test(facts))
      throw new OperationError("The facts' fingerprint is sixteen hexadecimal digits.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new OperationError("The day is written 2026-11-13.");
    put(editors.content, ["pages", page, "reviewed", "facts"], facts);
    put(editors.content, ["pages", page, "reviewed", "on"], on);
    return [];
  },
};

const setTexts: Operation<{ texts: Record<string, string>; language?: string }> = {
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
    for (const [path, text] of Object.entries(texts))
      setText.apply(
        editors,
        { path: path.split("."), text, ...(language ? { language } : {}) },
        ir,
      );
    return [];
  },
};

/**
 * Ask's visible texts (docs/design/ask-defaults.md §2): its name, greeting, placeholder and the
 * sentence of what it is for. Each one given is set; "" clears it, so the kit's words come back.
 */
const setAssistantTexts: Operation<{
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

/** Sets a text (or a picture), creating missing parents (e.g. a page with no texts yet), but not list items. */
function put(content: YamlEditor, path: string[], text: YamlValue) {
  if (content.has(path)) return content.set(path, text);
  const parent = path.slice(0, -1);
  let found = parent;
  while (found.length > 0 && !content.has(found)) found = found.slice(0, -1);
  if (Array.isArray(content.get(found))) throw new OperationError(`There is no ${path.join(".")}.`);
  content.add(parent, path[path.length - 1] as string, text);
}

/**
 * Calls a kind of record by other names in one change: its names for one and for several, and
 * the title (and so the menu entry) of each of its list pages that carried the old name for
 * several, so the app never says "New job" under "Orders".
 */
const nameRecords: Operation<{ model: string; one: string; several?: string }> = {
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
      throw new OperationError(`There is no kind of record named "${model}".`);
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

/** The app's language (docs/design/language.md §2): the kit's words follow it. */
const setLanguage: Operation<{ language: string }> = {
  name: "setLanguage",
  summary: `The language of everything a person reads in the app: ${LANGUAGES.join(", ")}.`,
  schema: {
    type: "object",
    required: ["language"],
    additionalProperties: false,
    properties: {
      language: {
        enum: [...LANGUAGES],
        description: "A language the app kit has words in. The maker's own texts stay as written.",
      },
    },
  },
  positional: ["language"],
  describe: ({ language }) => `Set the app's language to ${language}`,
  destructive: () => false,
  apply(editors, { language }) {
    if (language === LANGUAGES[0]) {
      if (editors.content.has(["language"])) editors.content.remove(["language"]);
    } else put(editors.content, ["language"], language);
    return [];
  },
};

/**
 * A language file with every text a person reads, each to be filled in (languages.md §1): the
 * content file's own, in its shape, and those derived from names.
 */
function emptyTranslation(content: string, language: string, ir: SpecIR): string {
  const blank = (value: unknown, parent?: string): unknown =>
    typeof value === "string"
      ? ""
      : Array.isArray(value)
        ? value.map((v) => blank(v))
        : value && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .filter(([k, v]) => !notText(k, v, parent))
                .map(([k, v]) => [k, blank(v, k)]),
            )
          : value;
  const {
    smithableContent: _v,
    language: _l,
    languages: _ls,
    logo: _logo,
    initials: _initials,
    ...texts
  } = (parse(content) ?? {}) as Record<string, unknown>;
  const tree = blank(texts) as Record<string, unknown>;
  // The texts derived from names beside the content file's own (in the tree already, in its shape).
  paths: for (const path of derivedTexts(ir).keys()) {
    const keys = path.split(".");
    let at: Record<string, unknown> = tree;
    for (const key of keys.slice(0, -1)) {
      const next = at[key];
      if (Array.isArray(next)) continue paths;
      if (!next || typeof next !== "object") at[key] = {};
      at = at[key] as Record<string, unknown>;
    }
    const last = keys.at(-1) as string;
    if (!(last in at)) at[last] = "";
  }
  const body = Object.keys(tree).length ? stringify(tree) : "";
  return `# The app's texts in ${language}: the keys of smithable.content.yml, each to be filled in.
# One left empty shows in the app's own language.
smithableContent: 0.1
${body}`;
}

/** Another language the app is offered in (docs/design/languages.md §2), with its file to fill in. */
const addLanguage: Operation<{ language: string }> = {
  name: "addLanguage",
  summary: `Offer the app in another language too, with its own file of the app's texts to fill in: ${LANGUAGES.join(", ")}.`,
  schema: {
    type: "object",
    required: ["language"],
    additionalProperties: false,
    properties: {
      language: {
        enum: [...LANGUAGES],
        description: "A language the app kit has words in, other than the app's own.",
      },
    },
  },
  positional: ["language"],
  describe: ({ language }) => `Offer the app in ${language} too`,
  destructive: () => false,
  apply({ content, translations }, { language }, ir) {
    const main = (content.get(["language"]) as string | undefined) ?? LANGUAGES[0];
    if (language === main) throw new OperationError(`${language} is the app's own language.`);
    const now = (content.get(["languages"]) as string[] | undefined) ?? [];
    // Listed already: its file is written again only when it is missing.
    if (now.includes(language) && translations.get(language))
      throw new OperationError(`The app is in ${language} already.`);
    if (now.includes(language)) {
      translations.add(language, emptyTranslation(content.text, language, ir));
      return [];
    }
    if (content.has(["languages"])) content.set(["languages"], [...now, language]);
    else content.add([], "languages", [language]);
    translations.add(language, emptyTranslation(content.text, language, ir));
    return [];
  },
};

/** Takes a language away, and its file with its texts. */
const removeLanguage: Operation<{ language: string }> = {
  name: "removeLanguage",
  summary: "Stop offering the app in one of its other languages; its file of texts goes too.",
  schema: {
    type: "object",
    required: ["language"],
    additionalProperties: false,
    properties: {
      language: { enum: [...LANGUAGES], description: "One of the app's other languages." },
    },
  },
  positional: ["language"],
  describe: ({ language }) => `Stop offering the app in ${language}`,
  // Its texts go with it.
  destructive: () => true,
  apply({ content, translations }, { language }) {
    const now = (content.get(["languages"]) as string[] | undefined) ?? [];
    if (!now.includes(language)) throw new OperationError(`The app is not offered in ${language}.`);
    const rest = now.filter((l) => l !== language);
    if (rest.length) content.set(["languages"], rest);
    else content.remove(["languages"]);
    translations.remove(language);
    return [];
  },
};

/**
 * The app's mark (docs/design/app-logo.md §1): a file under public/images/, shown before the
 * name in the shell and the landing header and linked as the tab icon. An empty src removes it.
 */
const setLogo: Operation<{ src?: string; alt?: string }> = {
  name: "setLogo",
  summary:
    'The app\'s mark, a file under public/images/ shown before its name and as its tab icon ("" removes it).',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      src: {
        type: "string",
        description:
          "The file, e.g. images/logo.webp (webp, avif, jpg, png or svg); none removes it.",
      },
      alt: {
        type: "string",
        description: "What the mark shows; without it, the one it has, else the app's name.",
      },
    },
  },
  positional: ["src"],
  describe: ({ src }) => (src ? `Use ${src} as the app's logo` : "Remove the app's logo"),
  destructive: () => false,
  apply({ content }, { src, alt }, ir) {
    if (!src) {
      if (!content.has(["logo"])) throw new OperationError("The app has no logo.");
      content.remove(["logo"]);
      return [];
    }
    if (!LOGO_SRC.test(src))
      throw new OperationError(
        `"${src}" is not a file under public/images/: give it as images/<file> (webp, avif, jpg, png or svg).`,
      );
    const had = content.get(["logo", "alt"]);
    const text = alt?.trim() || (typeof had === "string" ? had : `The ${ir.app.name} logo`);
    if (content.has(["logo"])) content.set(["logo"], { src, alt: text });
    else content.add([], "logo", { src, alt: text });
    return [];
  },
};

/**
 * The one or two letters on the app's tile, its favicon (docs/design/app-logo.md §0), when not the
 * ones by rule. None goes back to the rule.
 */
const setInitials: Operation<{ initials?: string }> = {
  name: "setInitials",
  summary:
    'The one or two letters on the app\'s tile, its tab icon ("" goes back to the first letters of its first two words).',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      initials: {
        type: "string",
        description: "One or two letters or digits, e.g. SY; none goes back to the rule.",
      },
    },
  },
  positional: ["initials"],
  describe: ({ initials }) =>
    initials ? `Put ${initials} on the app's tile` : "Put the app's initials by rule on its tile",
  destructive: () => false,
  apply({ content }, { initials }) {
    const given = initials?.trim();
    if (!given) {
      if (!content.has(["initials"]))
        throw new OperationError("The app's initials are by rule already.");
      content.remove(["initials"]);
      return [];
    }
    if (!initialsForm(given))
      throw new OperationError(
        `"${given}" is not one or two letters or digits: give the initials, e.g. SY.`,
      );
    if (content.has(["initials"])) content.set(["initials"], given);
    else content.add([], "initials", given);
    return [];
  },
};

/**
 * A landing section's own picture (a hero's, a media-and-text section's): another file under
 * public/images/, or none. A new file is not known to be made by an AI nor to have smaller copies,
 * so the mark, kind and widths go; the alt stays unless given. No src removes the picture, in
 * every language file too; the section is then shown without one. With item, a gallery's picture
 * by its place: no src removes that item, its caption with it (the release review's Remove,
 * picture-kinds.md §6). With asset, a file the hosted service keeps (media-storage.md §2): a
 * person's choice, never a model's, whose sizes the host gives from the service's record.
 */
const setSectionPicture: Operation<{
  page: string;
  section: string;
  src?: string;
  asset?: string;
  rendition?: { width: number; widths?: number[] };
  library?: { provider: string; style: string; subject: string };
  alt?: string;
  item?: number;
  was?: string;
}> = {
  name: "setSectionPicture",
  sets: ["smithable.content.yml:pages.*.*.image", "smithable.content.yml:pages.*.*.items"],
  summary:
    "Set a landing section's picture, or a gallery, features or media-and-text item picture by its place, to a file under public/images/ with what it shows. No src removes it. Media-and-text items can be added in order, up to three.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. home." }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The section, e.g. hero." },
      ),
      src: {
        type: "string",
        description: "The file, e.g. images/team.webp (webp, avif, jpg or png); none removes it.",
      },
      asset: {
        type: "string",
        description: "A stored file's id from the photo library, in place of src.",
        "x-not-for-models": true,
      },
      rendition: {
        type: "object",
        description: "The stored file's renditions, from the service's record: never a caller's.",
        required: ["width"],
        additionalProperties: false,
        properties: {
          width: { type: "integer", minimum: 100, maximum: 4000 },
          widths: { type: "array", items: { type: "integer", minimum: 1 } },
        },
        "x-host": true,
      },
      library: {
        type: "object",
        description:
          "Where a stored photograph from the hosted service's picture library came from (picture-providers.md §4), from the service's answer: never a caller's.",
        required: ["provider", "style", "subject"],
        additionalProperties: false,
        properties: {
          provider: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,31}$" },
          style: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,31}$" },
          subject: { type: "string", minLength: 1 },
        },
        "x-host": true,
      },
      alt: {
        type: "string",
        description: "What the picture shows; without it, the one it has.",
      },
      item: {
        type: "integer",
        minimum: 0,
        description:
          "A picture by its place, from 0. A media-and-text section takes up to three extra pictures in order.",
      },
      was: {
        type: "string",
        description:
          "The file the caller saw there (a review's row); refused when another is there now.",
      },
    },
  },
  positional: ["page", "section", "src"],
  describe: ({ page, section, src, asset, alt, item }) => {
    const which = `${item === undefined ? "the picture" : `picture ${item + 1}`} of the ${section} section of ${page}`;
    // A stored file's id is no name a person knows (T1697): its description, when it has one,
    // else only that the picture changed (T1699).
    return src
      ? `Use ${src} as ${which}`
      : asset
        ? alt?.trim()
          ? `Use the picture “${alt.trim()}” as ${which}`
          : `Changed ${which}`
        : `Remove ${which}`;
  },
  destructive: () => false,
  apply(
    { content, translations },
    { page, section, src: file, asset, rendition, library, alt, item, was },
    ir,
  ) {
    if (file !== undefined && asset !== undefined)
      throw new OperationError("Give the picture's file or a stored file, not both.");
    if (library && asset === undefined)
      throw new OperationError("Only a stored file comes from the picture library.");
    // Either names the new picture; the checks below that ask whether one is given ask of both.
    const src = file ?? asset;
    const found = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section);
    if (!found) throw new OperationError(`The ${page} page has no section named "${section}".`);
    const picturePath =
      item === undefined
        ? ["pages", page, section, "image"]
        : ["pages", page, section, "items", String(item), "image"];
    const there = content.get([...picturePath, "src"]) ?? content.get([...picturePath, "asset"]);
    if (was !== undefined && there !== was)
      throw new OperationError(
        `The picture there is no longer ${was}: another change came between. Look again.`,
      );
    const languages = (content.get(["languages"]) as string[] | undefined) ?? [];
    const items = ["pages", page, section, "items"];
    let append = false;
    if (item !== undefined) {
      if (!["gallery", "features", "mediaText"].includes(found.kind))
        throw new OperationError(`A ${found.kind} section's pictures cannot be set by place.`);
      const list = content.get(items);
      const length = Array.isArray(list) ? list.length : 0;
      append = found.kind === "mediaText" && src !== undefined && item === length && item < 3;
      if (item >= length && !append)
        throw new OperationError(`The ${section} section has no picture ${item + 1}.`);
      if (src === undefined && found.kind !== "features") {
        // The item goes, its caption with it, in every language file that has it.
        content.removeItem(items, item);
        if (length === 1) content.removeAndPrune(items, 0);
        for (const language of languages) {
          const other = translations.get(language);
          const theirs = other?.get(items);
          if (other && Array.isArray(theirs) && item < theirs.length) {
            other.removeItem(items, item);
            if (theirs.length === 1) other.removeAndPrune(items, 0);
          }
        }
        return [];
      }
    } else if (!sectionTakesPicture(found.kind))
      throw new OperationError(`A ${found.kind} section has no picture of its own.`);
    const path =
      item === undefined ? ["pages", page, section, "image"] : [...items, String(item), "image"];
    if (src === undefined) {
      if (!content.has(path)) throw new OperationError(`The ${section} section has no picture.`);
      emptyPlace(content, path);
      for (const language of languages) {
        const other = translations.get(language);
        if (other?.has(path)) emptyPlace(other, path);
      }
      return [];
    }
    if (asset !== undefined && !ASSET_ID.test(asset))
      throw new OperationError(
        `"${asset}" is not a stored file's id: m_ and 26 letters and digits.`,
      );
    if (file !== undefined && rendition)
      throw new OperationError("A file under public/images/ has no stored renditions.");
    const made = rendition && renditionOf(rendition);
    if (file !== undefined && !IMAGE_SRC.test(file))
      throw new OperationError(
        `"${file}" is not a file under public/images/: give it as images/<file> (webp, avif, jpg or png).`,
      );
    const had = content.get([...path, "alt"]);
    const text = alt?.trim() || (typeof had === "string" ? had : "");
    if (!text)
      throw new OperationError("Say what the picture shows (alt), for people who cannot see it.");
    const before = content.get(path);
    const same =
      !!before &&
      typeof before === "object" &&
      (asset !== undefined
        ? (before as { asset?: unknown }).asset === asset
        : (before as { src?: unknown }).src === file);
    // A new stored file comes with the sizes the host read; the one already there keeps its own
    // when only its words change (Studio's Save).
    if (asset !== undefined && !rendition && !same)
      throw new OperationError(
        "A stored file is placed by the hosted service, which knows its sizes: choose it in Photos and videos.",
      );
    // A stored file's sizes are the record's at each setting: one the service added since reaches it.
    const image: Record<string, YamlValue> = same
      ? { ...(before as Record<string, YamlValue>), alt: text, ...made }
      : asset !== undefined
        ? { asset, alt: text, ...made }
        : { src: file as string, alt: text };
    // A library photograph says so beside its kind, as the image library's pictures do; a later
    // change of style replaces only these (picture-providers.md §4, §5).
    // Its origin is the service's record: a photograph, so no AI mark or kept answer stays from before.
    if (library && asset !== undefined) {
      delete image.generated;
      delete image.kept;
    }
    if (library && asset !== undefined)
      Object.assign(image, {
        kind: "photograph",
        library: {
          provider: library.provider,
          style: library.style,
          subject: library.subject.trim(),
        },
      });
    if (same && made && !made.widths) delete image.widths;
    if (append) {
      if (content.has(items)) content.appendItem(items, { image });
      else put(content, items, [{ image }]);
    } else if (content.has(path)) content.set(path, image);
    else put(content, path, image);
    // Another language's words for the old picture say nothing of a new one: the main alt stands in.
    if (!same)
      for (const language of languages) {
        const other = translations.get(language);
        if (other?.has(path)) other.removeAndPrune(path, 0);
      }
    return [];
  },
};

/**
 * A stored file's renditions as a slot names them (media-storage.md §1): the largest made as
 * `width`, the others narrowest first as `widths`.
 */
function renditionOf({ width, widths = [] }: { width: number; widths?: number[] }) {
  // The largest copy names the file the page shows, so it is never swapped for a smaller one.
  if (!Number.isInteger(width) || width < 100 || width > 4000)
    throw new OperationError("The stored file's largest copy must be 100 to 4000 pixels wide.");
  // A smaller copy outside the content file's range is left out; at most six, the widest, are kept
  // (readWidths).
  const copies = [...new Set(widths)]
    .filter((w) => Number.isInteger(w) && w >= 100 && w < width)
    .sort((a, b) => a - b)
    .slice(-6);
  return { width, ...(copies.length ? { widths: copies } : {}) };
}

/**
 * Takes stored files out of every place that names them, in one change and so one undo step: the
 * hosted service's take-off after the owner deleted them (media-storage.md §2). A section's own
 * picture goes; a gallery's or media-and-text section's item goes with its caption, the highest
 * place first, so the places before it stay as they are; a features card keeps its words and a
 * tile its label; any other place holding one (a hero's film) goes whole. The same places go in
 * every language file. A person's choice, never a model's (forModels); each emptied place is its
 * lostMedia, confirmed like any other.
 */
const removeMedia: Operation<{ asset: string[] }> = {
  name: "removeMedia",
  summary:
    "Take stored files out of every place that shows them, in one change: a section's picture, a gallery or media-and-text item with its caption, a features card's or tile's picture, a hero's film.",
  schema: {
    type: "object",
    required: ["asset"],
    additionalProperties: false,
    properties: {
      asset: {
        type: "array",
        minItems: 1,
        items: { type: "string" },
        description:
          "The stored files' ids, e.g. m_01hz8k3q4r5s6t7v8w9x0y1z2a; repeat --asset for more.",
        "x-not-for-models": true,
      },
    },
  },
  positional: ["...asset"],
  describe: ({ asset }) =>
    `Take stored file${asset.length === 1 ? "" : "s"} ${asset.join(", ")} out of every place`,
  destructive: () => false,
  apply({ content, translations }, { asset }, ir) {
    for (const id of asset)
      if (!ASSET_ID.test(id))
        throw new OperationError(
          `"${id}" is not a stored file's id: m_ and 26 letters and digits.`,
        );
    const slots = mediaSlots(content.get([])).filter((s) => asset.includes(s.asset));
    const languages = (content.get(["languages"]) as string[] | undefined) ?? [];
    const editors = [content, ...languages.flatMap((language) => translations.get(language) ?? [])];
    // Last first: an item taken out moves only the places after it, which are done by then.
    for (const { at } of slots.reverse()) {
      const [top, page, section, list, place, last] = at;
      const kind = top === "pages" ? sectionKind(ir, page, section) : undefined;
      if (
        at.length === 6 &&
        list === "items" &&
        last === "image" &&
        (kind === "gallery" || kind === "mediaText")
      ) {
        const items = at.slice(0, 4);
        const i = Number(place);
        for (const editor of editors) {
          const theirs = editor.get(items);
          if (!Array.isArray(theirs) || i >= theirs.length) continue;
          if (theirs.length === 1) editor.removeAndPrune(items, 0);
          else editor.removeItem(items, i);
        }
      } else for (const editor of editors) if (editor.has(at)) emptyPlace(editor, at);
    }
    const nowhere = asset.filter((id) => !slots.some((s) => s.asset === id));
    return nowhere.length
      ? [
          {
            note: `${nowhere.join(", ")} ${nowhere.length === 1 ? "is" : "are"} in no place, so nothing of ${nowhere.length === 1 ? "it" : "them"} changed`,
          },
        ]
      : [];
  },
};

/**
 * Takes a picture out of its place. A list item stays, as {} when the picture was all it held, so
 * a language file's later items keep matching the content file's by place.
 */
function emptyPlace(editor: YamlEditor, at: string[]) {
  const item = editor.get(at.slice(0, 5));
  if (
    at[3] === "items" &&
    at.length === 6 &&
    item &&
    typeof item === "object" &&
    Object.keys(item).length === 1
  )
    editor.setItem(at.slice(0, 4), Number(at[4]), {});
  else editor.removeAndPrune(at, at[3] === "items" ? 5 : 0);
}
const sectionKind = (ir: SpecIR, page?: string, section?: string) =>
  ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section)?.kind;

/** A stored film's record as the host read it from the service (media-storage.md §7, T1472). */
interface FilmRecord {
  width: number;
  height: number;
  heights: number[];
  duration: number;
  sound: boolean;
}

/**
 * A hero's film (section-film.md): a short silent loop over its picture. Only a file's name is
 * checked here; the host reads its bytes. A stored film (media-storage.md §7) is a person's choice,
 * never a model's, checked against the record the host gives. A new picture drops the film
 * (setSectionPicture), since it was made to play over the old one.
 */
const setSectionFilm: Operation<{
  page: string;
  section: string;
  src?: string;
  asset?: string;
  record?: FilmRecord;
}> = {
  name: "setSectionFilm",
  sets: ["smithable.content.yml:pages.*.*.image.film"],
  summary:
    "Set a hero's film, a short silent loop over its picture (an MP4 under public/images/); no src removes it. The picture stays and shows first.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. home." }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The hero, e.g. hero." },
      ),
      src: {
        type: "string",
        description: "The file, e.g. images/hero.mp4; none removes the film.",
      },
      asset: {
        type: "string",
        description: "A stored film's id from the photo library, in place of src.",
        "x-not-for-models": true,
      },
      record: {
        type: "object",
        description: "The stored film's record from the service: never a caller's.",
        required: ["width", "height", "heights", "duration", "sound"],
        additionalProperties: false,
        properties: {
          width: { type: "number" },
          height: { type: "number" },
          heights: { type: "array", items: { type: "integer" } },
          duration: { type: "number" },
          sound: { type: "boolean" },
        },
        "x-host": true,
      },
    },
  },
  positional: ["page", "section", "src"],
  // A stored video's id is no name a person knows (T1699): only that the video changed.
  describe: ({ page, section, src, asset }) =>
    src
      ? `Play ${src} over the picture of the ${section} section of ${page}`
      : asset
        ? `Changed the video of the ${section} section of ${page}`
        : `Remove the film of the ${section} section of ${page}`,
  destructive: () => false,
  apply({ content }, { page, section, src, asset, record }, ir) {
    const found = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section);
    if (!found) throw new OperationError(`The ${page} page has no section named "${section}".`);
    if (found.kind !== "hero")
      throw new OperationError(`Only a hero takes a film; ${section} is a ${found.kind} section.`);
    if (src !== undefined && asset !== undefined)
      throw new OperationError("Give the film's file or a stored film, not both.");
    const film = ["pages", page, section, "image", "film"];
    if (src === undefined && asset === undefined) {
      if (!content.has(film)) throw new OperationError(`The ${section} section has no film.`);
      content.removeAndPrune(film, 0);
      return [];
    }
    const image = ["pages", page, section, "image"];
    if (
      typeof content.get([...image, "src"]) !== "string" &&
      typeof content.get([...image, "asset"]) !== "string"
    )
      throw new OperationError(
        `The ${section} section has no picture: a film plays over one, so set the picture first.`,
      );
    if (src !== undefined && record)
      throw new OperationError("A file under public/images/ has no stored record.");
    if (src !== undefined && !FILM_SRC.test(src))
      throw new OperationError(
        `"${src}" is not an MP4 file under public/images/: give it as images/<file>.mp4.`,
      );
    if (asset !== undefined && !ASSET_ID.test(asset))
      throw new OperationError(
        `"${asset}" is not a stored file's id: m_ and 26 letters and digits.`,
      );
    const before = content.get(film) as Record<string, YamlValue> | undefined;
    const same = asset !== undefined && before?.asset === asset;
    // A new stored film comes with the record the host read; the one already there keeps its own.
    if (asset !== undefined && !record && !same)
      throw new OperationError(
        "A stored film is placed by the hosted service, which knows its record: choose it in Photos and videos.",
      );
    // The owner's file: the origin of the film there before says nothing of it. The same stored
    // film keeps its origin, with its renditions as the record has them now.
    const value: Record<string, YamlValue> =
      src !== undefined
        ? { src }
        : same
          ? { ...before, ...(record ? { heights: filmHeights(record) } : {}) }
          : { asset: asset as string, heights: filmHeights(record as FilmRecord) };
    if (content.has(film)) content.set(film, value);
    else put(content, film, value);
    return [];
  },
};

/**
 * A stored film's renditions from its record, or why it may not play over a hero
 * (section-film.md §2, media-storage.md §7). The renditions are the playing rules' size and
 * silence: the service makes them at most 1080 high and strips their sound, so a larger source, or
 * one with sound (the record's `sound`, said by the panel), is fine. Only the length is the
 * source's own. The record says what the service found and made, so no file is read here.
 */
function filmHeights({ width, height, heights, duration }: FilmRecord): number[] {
  if (!(duration >= FILM_SECONDS[0] && duration <= FILM_SECONDS[1]))
    throw new OperationError(
      `This video runs ${Number(duration).toFixed(1)} seconds; a hero's film runs ${FILM_SECONDS[0]} to ${FILM_SECONDS[1]}.`,
    );
  if (!(width > 0 && height > 0))
    throw new OperationError(
      "The service's record of this video has no size. Try again in a moment.",
    );
  const made = FILM_HEIGHTS.filter((h) => heights.includes(h));
  if (!made.length)
    throw new OperationError(
      "The service has not made this video's renditions yet. Try again in a moment.",
    );
  return made;
}

/**
 * The release review's Keep (picture-kinds.md §6): the owner keeps a picture an AI made where it
 * presents their work, a hero's or a section's (a gallery's by its place), and is not asked again
 * until another picture takes its place. Written on the picture in the content file, so undo takes
 * it back; not kept takes it off.
 */
const keepPicture: Operation<{
  page: string;
  section: string;
  item?: number;
  kept?: boolean;
  was?: string;
}> = {
  name: "keepPicture",
  sets: ["smithable.content.yml:pages.*.*.image.kept", "smithable.content.yml:pages.*.*.items"],
  summary:
    "Keep a picture an AI made in a hero, or in a section whose pictures are the owner's work (a gallery's by its place), so the release review does not ask again; kept false asks again.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. home." }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The section, e.g. hero." },
      ),
      item: {
        type: "integer",
        minimum: 0,
        description: "A gallery's picture by its place, from 0.",
      },
      kept: { type: "boolean", description: "false asks again; kept when not given." },
      was: {
        type: "string",
        description:
          "The file the caller saw there (a review's row); refused when another is there now.",
      },
    },
  },
  positional: ["page", "section", "item"],
  describe: ({ page, section, item, kept }) =>
    `${kept === false ? "Ask again about" : "Keep"} ${item === undefined ? "the picture" : `picture ${item + 1}`} of the ${section} section of ${page}`,
  destructive: () => false,
  apply({ content }, { page, section, item, kept = true, was }, ir) {
    const found = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section);
    if (!found) throw new OperationError(`The ${page} page has no section named "${section}".`);
    // Only a picture the release review asks about: kept ahead elsewhere, it would go unasked
    // once its section is said to be the owner's work.
    if (found.kind !== "hero" && found.pictures !== "work")
      throw new OperationError(
        `Only the hero's pictures and those of a section with "pictures: work" are kept; ${section} has none the review asks about.`,
      );
    const picturePath =
      item === undefined
        ? ["pages", page, section, "image"]
        : ["pages", page, section, "items", String(item), "image"];
    if (was !== undefined && content.get([...picturePath, "src"]) !== was)
      throw new OperationError(
        `The picture there is no longer ${was}: another change came between. Look again.`,
      );
    if (item !== undefined && found.kind !== "gallery" && found.kind !== "mediaText")
      throw new OperationError(`A ${found.kind} section's pictures cannot be kept by place.`);
    const path =
      item === undefined
        ? ["pages", page, section, "image"]
        : ["pages", page, section, "items", String(item), "image"];
    const image = content.get(path) as { generated?: unknown } | undefined;
    if (!image || typeof image !== "object")
      throw new OperationError(`The ${section} section has no such picture.`);
    if (image.generated !== true)
      throw new OperationError("Only a picture an AI made is kept: this one is the owner's own.");
    if (kept) put(content, [...path, "kept"], true);
    else if (content.has([...path, "kept"])) content.remove([...path, "kept"]);
    else throw new OperationError("This picture is not kept.");
    return [];
  },
};

/**
 * A section's items at once (a features section's points, a FAQ's questions and answers, the
 * testimonials), in place of the ones it had: a first draft writes them from what a page or a
 * description says, so the section is not a heading over nothing. No items removes them.
 */
const setItems: Operation<{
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
    if (!found) throw new OperationError(`The ${page} page has no section named "${section}".`);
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
    const main = (editors.content.get(["language"]) as string | undefined) ?? LANGUAGES[0];
    const content =
      language === undefined || language === main
        ? editors.content
        : editors.translations.get(language);
    if (!content)
      throw new OperationError(
        `The app is not in "${language}": add it first (smithable op addLanguage ${language}).`,
      );
    const path = ["pages", page, section, "items"];
    const kept = items.filter((item) => Object.values(item).some((v) => v.trim()));
    if (!kept.length) {
      if (content.has(path)) content.removeAndPrune(path, 0);
    } else if (content.has(path)) content.set(path, kept);
    else content.add(path.slice(0, -1), "items", kept);
    return [];
  },
};

/**
 * A contact section's point for its map, confirmed by the owner for the address it shows
 * (docs/design/contact-map.md §2): Studio's Confirm point and the CLI's coordinate pair. The
 * confirmation is written here only, so a changed address or point asks for it again.
 */
const setContactPlace: Operation<{ page: string; section: string; lat?: number; lon?: number }> = {
  name: "setContactPlace",
  sets: ["smithable.content.yml:pages.*.*.at"],
  summary:
    "Set and confirm a contact section's point for its map (lat and lon, as the owner placed it at the entrance); none takes it away.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: refTo({ ref: "section", page: "page", label: "Section" }),
      lat: { type: "number", minimum: -90, maximum: 90, description: "Latitude in degrees." },
      lon: { type: "number", minimum: -180, maximum: 180, description: "Longitude in degrees." },
    },
  },
  positional: ["page", "section", "lat", "lon"],
  describe: ({ page, section, lat, lon }) =>
    lat === undefined
      ? `Take away the map point of the ${section} section of ${page}`
      : `Confirm ${lat}, ${lon} as the map point of the ${section} section of ${page}`,
  destructive: () => false,
  apply({ content }, { page, section, lat, lon }, ir) {
    const found = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section);
    if (!found) throw new OperationError(`The ${page} page has no section named "${section}".`);
    if (found.kind !== "contact")
      throw new OperationError(
        `Only a contact section has a map point; ${section} is a ${found.kind} section.`,
      );
    const path = ["pages", page, section, "at"];
    if (lat === undefined && lon === undefined) {
      if (!content.has(path)) throw new OperationError(`The ${section} section has no map point.`);
      content.remove(path);
      return [];
    }
    if (
      typeof lat !== "number" ||
      typeof lon !== "number" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    )
      throw new OperationError("Give both lat (-90 to 90) and lon (-180 to 180).");
    const address = content.get(["pages", page, section, "address"]);
    if (typeof address !== "string" || !address.trim())
      throw new OperationError(
        `The ${section} section has no address: write it first, so the point is confirmed for it.`,
      );
    put(content, path, { lat, lon, confirmedFor: confirmationOf(address, lat, lon) });
    return [];
  },
};

export const contentOperations: AnyOperation[] = [
  setContactPlace,
  reviewPrivacyPage,
  setText,
  setTexts,
  setItems,
  setSectionPicture,
  removeMedia,
  setSectionFilm,
  keepPicture,
  nameRecords,
  setLanguage,
  addLanguage,
  removeLanguage,
  setLogo,
  setInitials,
  setAssistantTexts,
];
