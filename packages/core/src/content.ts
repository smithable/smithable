import { isScalar, isSeq, LineCounter, type ParsedNode, parseDocument } from "yaml";
import "./access.js";
import type { AuthIR } from "./auth.js";
import "./confirm-text.js";
import { checkKeys, mapEntries, ParseContext, readString } from "./context.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import { initialsForm } from "./initials.js";
import "./ir.js";
import type { SpecIR } from "./ir.js";
import { capitalize, humanize, plural } from "./naming.js";
import "./patterns.js";
import "./samples.js";
import "./sections/document.js";
import type { DOCUMENT_TEXTS } from "./sections/document.js";
import "./sections/outgoing.js";
import "./suggest.js";
import "./template.js";
import { rejectUnsafeText } from "./text-safety.js";

export { sectionItemTexts, sectionTakesPicture, sectionTextKeys } from "./content/pages.js";
export {
  AI_BADGE_OFF_REFUSAL,
  ASSET_ID,
  badgedByDefault,
  FILM_HEIGHTS,
  FILM_LONG_SIDE,
  FILM_SECONDS,
  FILM_SHORT_SIDE,
  FILM_SRC,
  filmFiles,
  IMAGE_SRC,
  imageAt,
  LOGO_SRC,
  PICTURE_KINDS,
  type PictureKind,
  pictureAt,
  pictureFile,
} from "./content/pictures.js";
export { placeholderProblem } from "./content/placeholders.js";
export {
  derivedTexts,
  NOT_TEXT,
  notText,
  textPaths,
  textsToTranslate,
  translationMap,
} from "./content/texts.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import { readPage } from "./content/pages.js";
import { LOGO_SRC, type PictureKind, readPicture } from "./content/pictures.js";
import { checkConfirmText, checkOutgoingTexts } from "./content/placeholders.js";
import { named, readTexts } from "./content/shared.js";
import { notText, textPaths, textsToTranslate, translationMap } from "./content/texts.js";

/**
 * Visible text from smithable.content.yml (ARCHITECTURE §3.3). Everything is optional:
 * texts not listed here are derived from names.
 */
/** The languages the app kit has words for (docs/design/language.md §3); the first is the default. */
export const LANGUAGES = ["en", "sv"] as const;
export type Language = (typeof LANGUAGES)[number];

export interface ContentIR {
  /** The language of everything a person reads in the app: the kit's words follow it. */
  language: Language;
  /**
   * The other languages the app is offered in (docs/design/languages.md §2), each with its own
   * file, smithable.content.<language>.yml, of the same keys.
   */
  languages?: Language[];
  /** Each other language's texts, read from its file by the host; the app's own where one is empty. */
  translations?: Partial<Record<Language, ContentIR>>;
  /** The app's mark, before its name in the shell and the landing header, and its tab icon. */
  logo?: ContentImage;
  /** The one or two letters on the app's tile (its favicon), when not the ones by rule (initials.ts). */
  initials?: string;
  models: Record<string, ModelContent>;
  pages: Record<string, PageContent>;
  menus: Record<string, { label?: string }>;
  /** An action's button and page title (label, else its name in words) and what it does (help: its tooltip and its dialog's line), by its name in smithable.yml. */
  actions: Record<string, { label?: string; help?: string; confirm?: string }>;
  /** An outgoing mail's subject and the text above the record (integrations.md §4.1b). */
  outgoing: Record<string, { subject?: string; text?: string }>;
  /** The consent bar's own words (docs/design/analytics.md §3), where the kit's are not wanted. */
  consent?: { text?: string; accept?: string; decline?: string };
  /**
   * Ask, the assistant in the app (docs/design/ask-defaults.md §2): the panel's name, the first
   * line it shows, the input's placeholder, and one sentence of what it is for (shown under the
   * greeting and given to the model). The kit's words where none is said.
   */
  assistant?: AssistantTexts;
}

export interface AssistantTexts {
  name?: string;
  greeting?: string;
  placeholder?: string;
  about?: string;
}

/** The assistant's texts, in the order the operation and the file give them. */
export const ASSISTANT_TEXTS = ["name", "greeting", "placeholder", "about"] as const;

export interface PageContent {
  /**
   * A privacy page's facts only the maker knows (legal-page.md §6.2): how long each kind of
   * record is kept, in the maker's words; other services the operator uses that the files do not
   * show; and what the owner's own functions do.
   */
  privacy?: {
    keeps?: Record<string, string>;
    services?: { name: string; for?: string; where?: string }[];
    custom?: string;
    /** The owner's review (§6.4): the fingerprint of the facts reviewed and the day, UTC. */
    reviewed?: { facts: string; on: string };
  };
  title?: string;
  /** A line under the title, e.g. "Keep every relationship in view." */
  subtitle?: string;
  /** What search engines show under the page's name (its meta description); public pages. */
  description?: string;
  /** Texts of a landing page's sections and a dashboard's tiles, by name. */
  sections?: Record<string, SectionContent>;
  /** A calculator page's fields' labels and help. */
  fields?: Record<string, FieldContent>;
  /** The headings of a form's sections (smithable.ux.yml), by section name. */
  formSections?: Record<string, { title?: string }>;
  /** A crud page's document's words (record-documents.md §4.1): its title, the blocks' headings, the button. */
  document?: Partial<Record<(typeof DOCUMENT_TEXTS)[number], string>>;
}

export interface SectionContent {
  /** A media/text section picture caption. */
  caption?: string;
  /** A short line over the title (a hero's or a section's), e.g. what the section is. */
  eyebrow?: string;
  title?: string;
  subtitle?: string;
  text?: string;
  button?: string;
  /** A hero's second button (secondButton in smithable.yml); the page's title when not given. */
  secondButton?: string;
  label?: string;
  /** A contact section's details; hours one per line, thanks once the form is sent. */
  address?: string;
  phone?: string;
  email?: string;
  hours?: string;
  thanks?: string;
  /** A privacy page's operator: who runs the app, their country, where it is hosted. */
  name?: string;
  country?: string;
  hosting?: string;
  /** Features, plans, testimonials or questions, depending on the section. */
  items?: Record<string, string | string[] | ContentImage>[];
  /** A calculator section's results heading, and its fields' labels and help. */
  results?: string;
  fields?: Record<string, FieldContent>;
  /** A hero's picture: a file in the app's public/images/, and what it shows. */
  image?: ContentImage;
  /** A tiles hero's tiles, by the shortcut's page: its picture and its label (else the page's title). */
  tiles?: Record<string, { label?: string; image?: ContentImage }>;
}

export interface ContentImage {
  /** A file of the project's, under public/images/; or else `asset`. */
  src?: string;
  /**
   * A file the hosted service keeps (media-storage.md §1): its renditions are fetched into
   * public/media/<asset>/, and `width` and `widths` name the ones made. Exactly one of `src` and
   * `asset`.
   */
  asset?: string;
  alt: string;
  /** Made by an AI (the image library's pictures): the app says so on pictures that could pass for photographs. */
  generated?: true;
  /** What the picture is, as the image library said when it was placed (picture-kinds.md §2). */
  kind?: PictureKind;
  /**
   * A stored photograph from the hosted service's picture library (picture-providers.md §4): which
   * provider, style and subject it came from, so a later change of style replaces it and leaves the
   * owner's own pictures. Written by the host beside `kind`, only with `asset`.
   */
  library?: ContentLibrary;
  /**
   * The owner kept a picture an AI made where it presents their work (picture-kinds.md §6): the
   * release review does not ask again. Gone as soon as the picture changes (forgetKept).
   */
  kept?: true;
  /** The file's own width in pixels, so a screen may choose it among its copies. */
  width?: number;
  /**
   * The widths in pixels of its copies, narrowest first, each a file beside it named by its width
   * (`images/hero.webp` at 2400 is `images/hero-2400.webp`), so a wide screen loads a sharp
   * picture and a phone a small one.
   */
  widths?: number[];
  /** A short silent loop over the picture (section-film.md): a hero's only. */
  film?: ContentFilm;
}

/** Where a stored library photograph came from: lower-case names, and the subject it shows. */
export interface ContentLibrary {
  provider: string;
  style: string;
  subject: string;
}

/**
 * A film over a picture: its file under public/images/, or a stored file (media-storage.md §7)
 * with the heights of its renditions, and its own origin, as a picture's. Exactly one of `src` and
 * `asset`.
 */
export interface ContentFilm {
  src?: string;
  asset?: string;
  /** A stored film's renditions, by height, lowest first: `<h>.mp4` each, from the record. */
  heights?: number[];
  generated?: true;
  kind?: PictureKind;
}

export interface ModelContent {
  label?: string;
  pluralLabel?: string;
  fields: Record<string, FieldContent>;
  /** The reservation block's words, for a model with a capacity. */
  reserve?: Record<string, string>;
}

/** The reservation block's texts: the buttons, and what it says when full or booked. */
export const RESERVE_TEXTS = ["book", "cancel", "full", "booked"];

export interface FieldContent {
  label?: string;
  help?: string;
  values?: Record<string, string>;
}

export const CONTENT_VERSION = "0.1";

export function emptyContent(): ContentIR {
  return { language: LANGUAGES[0], models: {}, pages: {}, menus: {}, actions: {}, outgoing: {} };
}

/** Parses smithable.content.yml and checks every reference against the spec. */
export function validateContent(
  file: { path: string; text: string },
  ir: SpecIR,
  /** A language file (smithable.content.<language>.yml): the content file it translates. */
  translation?: { of: ContentIR; language: Language },
  /**
   * The auth rules, for the recipient's view of an outgoing text's placeholders
   * (docs/design/outgoing-templates.md §4); without them only the paths are checked.
   */
  auth?: AuthIR,
): { content?: ContentIR; diagnostics: Diagnostic[] } {
  const lines = new LineCounter();
  const doc = parseDocument(file.text, {
    lineCounter: lines,
    uniqueKeys: true,
    prettyErrors: false,
  });
  const ctx = new ParseContext(file.path, lines);
  const content = emptyContent();
  const done = () => ({
    ...(hasErrors(ctx.diagnostics) ? {} : { content }),
    diagnostics: [...ctx.diagnostics].sort((a, b) => a.line - b.line || a.column - b.column),
  });

  for (const error of doc.errors) {
    ctx.errorAtOffset(
      error.pos[0],
      error.code === "DUPLICATE_KEY" ? "duplicate-key" : "yaml-syntax",
      error.message.split("\n")[0] ?? "",
    );
  }
  if (hasErrors(ctx.diagnostics)) return done();
  rejectUnsafeText(ctx, doc);

  const root = doc.contents as ParsedNode | null;
  const entries = mapEntries(ctx, root, "smithable.content.yml") ?? [];
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const version = byKey.get("smithableContent");
  const versionText = isScalar(version?.value)
    ? (version.value.source ?? String(version.value.value))
    : undefined;
  if (versionText !== CONTENT_VERSION) {
    ctx.error(
      version?.value ?? root,
      "invalid-version",
      `The content file must start with "smithableContent: ${CONTENT_VERSION}".`,
    );
    return done();
  }
  const known = checkKeys(ctx, entries, "smithable.content.yml", {
    allowed: [
      "smithableContent",
      // A language file holds the texts only: the app's languages and its mark are the content file's.
      ...(translation ? [] : ["language", "languages", "logo", "initials"]),
      "models",
      "pages",
      "menus",
      "actions",
      "consent",
      "outgoing",
      "assistant",
    ],
  });

  if (translation) {
    content.language = translation.language;
    ctx.emptyTexts = true;
  }
  // Where each model's entry is, for a warning about the model.
  const modelKeys = new Map<string, ParsedNode>();
  for (const { key, value } of known) {
    if (key === "language") {
      const language = readString(ctx, value, '"language"');
      if (language === undefined) continue;
      if ((LANGUAGES as readonly string[]).includes(language))
        content.language = language as Language;
      else
        ctx.error(
          value,
          "unknown-language",
          `The app kit has no words in "${language}". Languages: ${LANGUAGES.join(", ")}.`,
        );
    }
    if (key === "languages") {
      const given = isSeq(value) ? value.items : [];
      if (!isSeq(value))
        ctx.error(
          value,
          "invalid-languages",
          '"languages" is a list of language codes, e.g. [sv].',
        );
      const languages: Language[] = [];
      for (const item of given as ParsedNode[]) {
        const code = isScalar(item) ? String(item.value) : "";
        if (!(LANGUAGES as readonly string[]).includes(code))
          ctx.error(
            item,
            "unknown-language",
            `The app kit has no words in "${code}". Languages: ${LANGUAGES.join(", ")}.`,
          );
        else if (languages.includes(code as Language))
          ctx.error(item, "invalid-languages", `"${code}" is in "languages" twice.`);
        else languages.push(code as Language);
      }
      content.languages = languages;
    }
    if (key === "logo") {
      const { src, alt, generated } = readPicture(ctx, value, '"logo"', false);
      if (!src || !LOGO_SRC.test(src))
        ctx.error(
          value,
          "logo-src",
          '"src" of "logo" must be a file in the app\'s public/images/ folder, e.g. images/logo.webp (webp, avif, jpg, png or svg).',
        );
      else if (!alt) ctx.error(value, "logo-alt", '"logo" needs "alt": what the mark shows.');
      else content.logo = { src, alt, ...(generated ? { generated } : {}) };
    }
    if (key === "initials") {
      const initials = readString(ctx, value, '"initials"');
      if (initials && !initialsForm(initials))
        ctx.error(
          value,
          "initials-form",
          '"initials" is one or two letters (or digits), e.g. SY; nothing said, the first letters of the app\'s first two words.',
        );
      else if (initials) content.initials = initials;
    }
    if (key === "consent")
      content.consent = readTexts(ctx, value, '"consent"', ["text", "accept", "decline"]);
    if (key === "assistant")
      content.assistant = readTexts(ctx, value, '"assistant"', [...ASSISTANT_TEXTS]);
    if (key === "models") readModels(ctx, value, ir, content, modelKeys);
    if (key === "pages") {
      for (const page of named(
        ctx,
        value,
        `"pages"`,
        ir.pages.map((p) => p.id),
        "page",
      )) {
        content.pages[page.key] = readPage(ctx, page.value, page.key, ir);
      }
    }
    if (key === "menus") {
      for (const menu of named(
        ctx,
        value,
        `"menus"`,
        ir.navigation.map((m) => m.name),
        "menu",
      )) {
        content.menus[menu.key] = readTexts(ctx, menu.value, `menu "${menu.key}"`, ["label"]);
      }
    }
    if (key === "actions") {
      for (const action of named(
        ctx,
        value,
        `"actions"`,
        ir.actions.map((a) => a.name),
        "action",
      )) {
        const where = `action "${action.key}"`;
        const texts = checkKeys(ctx, mapEntries(ctx, action.value, where) ?? [], where, {
          allowed: ["label", "help", "confirm"],
        });
        content.actions[action.key] = readTexts(ctx, action.value, where, [], texts);
        checkConfirmText(ctx, texts, action.key, ir);
      }
    }
    if (key === "outgoing") {
      for (const o of named(
        ctx,
        value,
        `"outgoing"`,
        ir.outgoing.map((x) => x.name),
        "outgoing",
      )) {
        const where = `outgoing "${o.key}"`;
        const texts = checkKeys(ctx, mapEntries(ctx, o.value, where) ?? [], where, {
          allowed: ["subject", "text"],
        });
        content.outgoing[o.key] = readTexts(ctx, o.value, where, ["subject", "text"], texts);
        checkOutgoingTexts(ctx, texts, o.key, ir, auth);
      }
    }
  }
  // The app's own language is not one of its others.
  if (content.languages?.includes(content.language))
    ctx.error(
      byKey.get("languages")?.value ?? root,
      "invalid-languages",
      `"${content.language}" is the app's own language ("language"), not one of "languages".`,
    );
  // A language file has the content file's texts and no others; one it lacks shows in the
  // app's language, said once with the count.
  if (translation) {
    // Texts only: what no person reads stays the content file's.
    const found: string[] = [];
    const walk = (value: unknown, at: string) => {
      if (value && typeof value === "object")
        for (const [key, inner] of Object.entries(value)) {
          const path = at ? `${at}.${key}` : key;
          if (notText(key, inner, at.split(".").at(-1))) found.push(path);
          else walk(inner, path);
        }
    };
    walk(doc.toJS(), "");
    if (found.length)
      ctx.error(
        root,
        "unknown-key",
        `A language file holds texts only, and ${found.slice(0, 3).join(", ")}${found.length > 3 ? ", …" : ""} ${found.length === 1 ? "is" : "are"} not one: ${found.length === 1 ? "it stays" : "they stay"} in smithable.content.yml.`,
      );
    const here = textPaths(content);
    const missing = [...textsToTranslate(translation.of, ir).keys()].filter(
      (path) => !here.get(path)?.trim(),
    );
    // One text, two translations: the app can show only one (languages.md §4).
    for (const { text, paths } of translationMap(translation.of, content, ir).shared)
      ctx.warning(
        root,
        "text-shared",
        `The text "${text}" has different words here (${paths.map(([p, w]) => `${p}: ${w}`).join(", ")}); the app shows "${paths[0]?.[1]}" for both.`,
      );
    if (missing.length)
      ctx.warning(
        root,
        "text-untranslated",
        `${missing.length} ${missing.length === 1 ? "text is" : "texts are"} not in ${file.path} yet (${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ", …" : ""}): they show in the app's language until they are.`,
      );
    return done();
  }
  // In another language a plural made by an English rule reads wrong: each model says its own.
  // The warning sits on the model's entry when it has one, else on the language key.
  if (content.language !== "en")
    for (const model of ir.models)
      if (!content.models[model.name]?.pluralLabel)
        ctx.warning(
          modelKeys.get(model.name) ?? byKey.get("language")?.keyNode ?? root,
          "plural-in-english",
          `${model.name}: the plural would be made by an English rule ("${plural(content.models[model.name]?.label ?? humanize(model.name))}"); give it a pluralLabel.`,
        );
  // A privacy page says who runs the app: without the operator's name it says so to visitors.
  for (const page of ir.pages)
    if (page.pattern.kind === "legal" && !content.pages[page.id]?.sections?.operator?.name)
      ctx.warning(
        byKey.get("pages")?.value ?? byKey.get("language")?.keyNode ?? root,
        "operator-unknown",
        `The privacy page "${page.id}" does not say who runs the app: give the operator's name under pages.${page.id}.operator (name, address, email, country, hosting).`,
      );
  return done();
}

function readModels(
  ctx: ParseContext,
  node: ParsedNode | null,
  ir: SpecIR,
  content: ContentIR,
  modelKeys: Map<string, ParsedNode>,
): void {
  for (const model of named(
    ctx,
    node,
    `"models"`,
    ir.models.map((m) => m.name),
    "model",
  )) {
    modelKeys.set(model.key, model.keyNode);
    const spec = ir.models.find((m) => m.name === model.key);
    const where = `model "${model.key}"`;
    const entries = mapEntries(ctx, model.value, where) ?? [];
    const known = checkKeys(ctx, entries, where, {
      allowed: ["label", "pluralLabel", "fields", "reserve"],
    });
    const result: ModelContent = { fields: {} };
    for (const { key, value, keyNode } of known) {
      if (key === "label" || key === "pluralLabel") {
        const text = readString(ctx, value, `"${key}" of ${where}`);
        if (text !== undefined) result[key] = text;
      }
      if (key === "reserve") {
        if (spec && !spec.capacity)
          ctx.error(
            keyNode,
            "invalid-key",
            `${capitalize(where)} has no capacity, so nothing is reserved on it.`,
          );
        else result.reserve = readTexts(ctx, value, `"reserve" of ${where}`, RESERVE_TEXTS);
      }
      if (key !== "fields" || !spec) continue;
      for (const field of named(
        ctx,
        value,
        `the fields of ${where}`,
        spec.fields.map((f) => f.name),
        "field",
      )) {
        const fieldWhere = `field "${model.key}.${field.key}"`;
        const specField = spec.fields.find((f) => f.name === field.key);
        const fieldEntries = mapEntries(ctx, field.value, fieldWhere) ?? [];
        const fieldKnown = checkKeys(ctx, fieldEntries, fieldWhere, {
          allowed: ["label", "help", "values"],
        });
        const texts: FieldContent = readTexts(
          ctx,
          null,
          fieldWhere,
          [],
          fieldKnown.filter((e) => e.key !== "values"),
        );
        const values = fieldKnown.find((e) => e.key === "values");
        if (values) {
          const choices = specField?.type.kind === "choice" ? specField.type.values : [];
          if (choices.length === 0) {
            ctx.error(
              values.keyNode,
              "invalid-key",
              `${capitalize(fieldWhere)} is not a choice field, so it has no values.`,
            );
          } else {
            texts.values = {};
            for (const choice of named(
              ctx,
              values.value,
              `the values of ${fieldWhere}`,
              choices,
              "value",
            )) {
              const text = readString(ctx, choice.value, `The text for "${choice.key}"`);
              if (text !== undefined) texts.values[choice.key] = text;
            }
          }
        }
        result.fields[field.key] = texts;
      }
    }
    content.models[model.key] = result;
  }
}
