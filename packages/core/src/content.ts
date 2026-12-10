import { isScalar, isSeq, LineCounter, type ParsedNode, parseDocument } from "yaml";
import { modelAccess } from "./access.js";
import type { AuthIR } from "./auth.js";
import { confirmPlaceholderProblem } from "./confirm-text.js";
import { checkKeys, type Entry, mapEntries, ParseContext, readString } from "./context.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import { initialsForm } from "./initials.js";
import { channelsOf, type ModelIR, type OutgoingIR, type SpecIR, USER_MODEL } from "./ir.js";
import { capitalize, humanize, plural } from "./naming.js";
import "./patterns.js";
import { titleField } from "./samples.js";
import "./sections/document.js";
import type { DOCUMENT_TEXTS } from "./sections/document.js";
import { notSendable, workedOutFrom, workedOutRefused } from "./sections/outgoing.js";
import { didYouMean } from "./suggest.js";
import { placeholdersOf } from "./template.js";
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

/**
 * An action's question before it runs (record-documents.md §6): only for one that asks
 * (`confirm: true`), with placeholders of the record it runs on.
 */
function checkConfirmText(ctx: ParseContext, texts: Entry[], name: string, ir: SpecIR): void {
  const entry = texts.find((t) => t.key === "confirm");
  if (!entry || !isScalar(entry.value) || typeof entry.value.value !== "string") return;
  const action = ir.actions.find((a) => a.name === name);
  if (!action || action.custom || !action.confirm) {
    ctx.error(
      entry.keyNode,
      "invalid-confirm",
      `"confirm" of action "${name}" is the question its button asks first, and the action does not ask.`,
      action && !action.custom
        ? `Add "confirm: true" to action ${name} in smithable.yml.`
        : undefined,
    );
    return;
  }
  for (const path of new Set(placeholdersOf(entry.value.value))) {
    const problem = confirmPlaceholderProblem(path, action, ir);
    if (problem)
      ctx.error(
        entry.value,
        "invalid-placeholder",
        `"confirm" of action "${name}": ${problem.message}`,
        problem.hint,
      );
  }
}

/**
 * The placeholders of an outgoing entry's subject and text (docs/design/outgoing-templates.md
 * §3 and §4): each a path the entry can fill, and none the recipient may not read.
 */
function checkOutgoingTexts(
  ctx: ParseContext,
  texts: Entry[],
  name: string,
  ir: SpecIR,
  auth?: AuthIR,
): void {
  const entry = ir.outgoing.find((o) => o.name === name);
  if (!entry) return;
  let any = false;
  for (const { key, value } of texts) {
    if (!isScalar(value) || typeof value.value !== "string") continue;
    const where = `"${key}" of outgoing "${name}"`;
    for (const path of new Set(placeholdersOf(value.value))) {
      // A link or a name reveals nothing of the record, nor do a list mail's count and day; the rest
      // does, {view} too: its link opens the record's document.
      const quiet = entry.list ? ["link", "by", "count", "date"] : ["link", "by", "pay"];
      if (!quiet.includes(path)) any = true;
      // The link is the recipient's alone: a subject is shown in lists and notices, the text is not.
      if ((path === "view" || path === "pay") && key === "subject") {
        ctx.error(
          value,
          `${path}-in-subject`,
          `${where}: "{${path}}" is a link for the mail's text, not its subject.`,
          `Move {${path}} into the text.`,
        );
        continue;
      }
      const problem = placeholderProblem(path, entry, ir, auth);
      if (!problem) continue;
      if (problem.warning)
        ctx.warning(value, problem.code, `${where}: ${problem.message}`, problem.hint);
      else ctx.error(value, problem.code, `${where}: ${problem.message}`, problem.hint);
    }
  }
  // A role that may not read the record is warned about for the default body (auth.ts); a text
  // written for them with the record's values in it is a mistake, not an oversight.
  const r = entry.recipient;
  const when = entry.when;
  const model = "model" in when ? ir.models.find((m) => m.name === when.model) : undefined;
  // A push or a text shows its subject on a locked screen (notifications.md §6): a placeholder
  // that reaches a field about a person is said. One that looks sensitive (`sensitiveKind`) is
  // refused in every text already (`notSendable`).
  const subject = texts.find((t) => t.key === "subject")?.value;
  if (model && channelsOf(entry)?.some((c) => c !== "mail") && isScalar(subject))
    for (const path of new Set(placeholdersOf(String(subject.value)))) {
      const why = aboutAPerson(path, model, ir);
      // A placeholder refused already is said once.
      const refused = placeholderProblem(path, entry, ir, auth);
      if (why && (!refused || refused.warning))
        ctx.warning(
          subject,
          "subject-on-locked-screen",
          `"subject" of outgoing "${name}": {${path}} ${why}, and a push or a text shows its subject on a locked screen, to whoever holds the phone.`,
          "Leave it out of the subject, or tell by mail alone; {number} or a time is fine.",
        );
    }
  if (any && auth && model && channelsOf(entry) && r?.kind === "role") {
    const read = modelAccess(model, auth).read;
    if (!read.public && !read.roles.includes(r.role)) {
      const at = texts.find((t) => isScalar(t.value))?.value;
      if (at)
        ctx.error(
          at,
          "recipient-cannot-read",
          `Outgoing "${name}" ${channelsOf(entry)?.includes("mail") ? "mails" : "tells"} every ${r.role} the ${model.name}'s values, which ${r.role} may not read.`,
          `Let ${r.role} read ${model.name} (read: [${model.name}] under roles.${r.role} in smithable.auth.yml), or ${channelsOf(entry)?.includes("mail") ? "mail" : "tell"} another role.`,
        );
    }
  }
}

/**
 * What a placeholder reveals about a person, by the field's type (an email, a phone, a user) or
 * by being the name of whoever made the change; undefined for anything else. A title ({title},
 * or a reference's {customer}) is checked by the fields that name the record.
 */
function aboutAPerson(path: string, model: ModelIR, ir: SpecIR, depth = 0): string | undefined {
  if (path === "by") return "names the person whose change it is";
  const [first = "", second] = path.split(".");
  const fieldOf = (m: ModelIR, name: string | undefined) => m.fields.find((x) => x.name === name);
  const named = (m: ModelIR): string | undefined =>
    depth > 1
      ? undefined
      : (
          m.nameParts?.map((p) => (p.through ? `${p.through}.${p.field}` : p.field)) ?? [
            titleField(m),
          ]
        )
          .map((p) => aboutAPerson(p, m, ir, depth + 1))
          .find(Boolean);
  if (first === "title" && second === undefined) return named(model);
  let f = fieldOf(model, first === "before" ? second : first);
  if (f?.type.kind === "relation" && first !== "before") {
    if (f.type.model === USER_MODEL) return "names a user";
    const target = f.type.model;
    const other = ir.models.find((m) => m.name === target);
    if (!other) return undefined;
    if (second === undefined) return named(other);
    f = fieldOf(other, second);
  } else if (second !== undefined && first !== "before") return undefined;
  if (!f) return undefined;
  if (f.type.kind === "scalar" && f.type.name === "email") return "is an email address";
  if (f.type.kind === "scalar" && f.type.name === "phone") return "is a phone number";
  return f.type.kind === "relation" && f.type.model === USER_MODEL ? "names a user" : undefined;
}

type PlaceholderProblem = { code: string; message: string; hint?: string; warning?: true };

/**
 * What is wrong with one placeholder of an outgoing text, if anything: the paths of
 * outgoing-templates.md §3 and, with the auth rules, the recipient's view of §4.
 */
export function placeholderProblem(
  path: string,
  entry: OutgoingIR,
  ir: SpecIR,
  auth?: AuthIR,
): PlaceholderProblem | undefined {
  const bad = (message: string, hint?: string, code = "invalid-placeholder") => ({
    code,
    message,
    ...(hint ? { hint } : {}),
  });
  if ("custom" in entry.when)
    return bad(
      `a custom action's mail shows its input and output and takes no placeholders; "{${path}}" cannot be filled.`,
    );
  // A list mail has no record: how many it shows and the day it is for (reports.md §2.2).
  if (entry.list)
    return path === "count" || path === "date"
      ? undefined
      : bad(
          `a list mail has no record, so "{${path}}" cannot be filled; its placeholders are {count} (how many records) and {date} (the day).`,
        );
  const model = ir.models.find((m) => "model" in entry.when && m.name === entry.when.model);
  if (!model) return undefined;
  const changed = "event" in entry.when && entry.when.event === "changed";
  const parts = path.split(".");
  if (parts.length > 2 || parts.some((p) => !p))
    return bad(
      `"{${path}}" is not a field, or a reference's field one hop away, like {number} or {customer.name}.`,
    );
  const [first = "", second] = parts;
  // A worked-out field of the record itself, worked out when the mail is written (record-documents.md §3).
  const worked = workedOutRefused(Boolean(channelsOf(entry)), entry.when);
  const offered = () => [
    ...model.fields
      .filter(
        (f) =>
          (f.formula ? !worked && !workedOutFrom(f, model, ir.models) : true) && !notSendable(f),
      )
      .map((f) => f.name),
    "title",
    "link",
    "by",
    ...(!entry.list && documentOf(model.name, ir) ? ["view"] : []),
    ...(changed ? ["before.<field>"] : []),
  ];
  const unknown = (of: { name: string; fields: { name: string }[] }, name: string) =>
    bad(
      `${of.name} has no field named "${name}".`,
      didYouMean(name, of === model ? offered() : of.fields.map((f) => f.name)) ??
        `The placeholders here: ${offered().join(", ")}.`,
      "unknown-placeholder",
    );
  const cannot = (
    of: string,
    f: { name: string; formula?: unknown; type: OutgoingFieldType },
    formula = worked,
  ) => {
    const field = f as Parameters<typeof notSendable>[0];
    const why =
      (f.formula ? (formula ?? workedOutFrom(field, model, ir.models)) : undefined) ??
      notSendable(field);
    return why ? bad(`${of}.${f.name} ${why}, so it cannot fill a placeholder.`) : undefined;
  };
  if (second === undefined) {
    if (first === "title" || first === "link") return undefined;
    // The pay link (payments.md §4.1): one record's page where someone without an account pays it,
    // by the model's payments entry (a model has one), when it pays an existing record.
    if (first === "pay") {
      const paying = ir.payments.find((p) => p.on === model.name);
      if (!paying || paying.when === "created")
        return bad(
          `"{pay}" links to the page where a ${model.name} is paid, and no payments entry pays an existing ${model.name}.`,
        );
      if (entry.list)
        return bad(`"{pay}" links to one record's payment, and this mail lists several.`);
      if ("event" in entry.when && entry.when.event === "deleted")
        return bad(`"{pay}" links to a ${model.name}'s payment, and a deleted one is not paid.`);
      return entry.to === "mail"
        ? undefined
        : bad(`"{pay}" is a link for a mail's recipients, and this entry sends no mail.`);
    }
    // The link to a copy of what was sent (record-documents.md §5), for one record's mail.
    if (first === "view") {
      if (!documentOf(model.name, ir))
        return bad(
          `"{view}" links to a copy of the ${model.name}'s document as sent, and no crud page of ${model.name} has a "document".`,
        );
      if (entry.list)
        return bad(`"{view}" links to one record's copy, and this mail lists several.`);
      // The copy is read when the mail is queued: a deleted record has none to send.
      if ("event" in entry.when && entry.when.event === "deleted")
        return bad(
          `"{view}" links to a copy of the ${model.name} as sent, and a deleted one has none to send.`,
        );
      return entry.to === "mail"
        ? undefined
        : bad(`"{view}" is a link for a mail's recipients, and this entry sends no mail.`);
    }
    if (first === "by") {
      const r = entry.recipient;
      if (r && (r.kind === "field" || (r.kind === "list" && r.each.kind === "field")))
        return {
          code: "by-to-address",
          message: `"{by}" tells the address on the record the name of the person whose change it is.`,
          hint: "Leave it out if the people who get this mail should not see who in the app made the change.",
          warning: true,
        };
      return undefined;
    }
    if (first === "before")
      return bad(`"{before}" needs a field: "{before.status}" says what the status was.`);
    const f = model.fields.find((x) => x.name === first);
    if (!f) return unknown(model, first);
    return cannot(model.name, f);
  }
  if (first === "before") {
    if (!changed)
      return bad(
        `"{${path}}" says what a field was before a change, so it goes with "${model.name} changed" only.`,
      );
    const f = model.fields.find((x) => x.name === second);
    if (!f) return unknown(model, second);
    return cannot(model.name, f, "is worked out when the record is read, and not kept from before");
  }
  const ref = model.fields.find((x) => x.name === first);
  if (!ref) return unknown(model, first);
  if (ref.type.kind !== "relation" || ref.type.many)
    return bad(
      `${model.name}.${first} is not a reference to one record, so "{${path}}" leads nowhere.`,
    );
  const otherName = ref.type.model;
  const other = ir.models.find((m) => m.name === otherName);
  if (!other) return undefined;
  const f = other.fields.find((x) => x.name === second);
  if (!f) return unknown(other, second);
  const why = cannot(
    other.name,
    f,
    "is worked out on its own record, one hop away, which a mail does not read",
  );
  if (why) return why;
  // The recipient's view (§4): the referenced record's title is in every mail already; another
  // of its fields only for a role that may read the other model.
  if (second === titleField(other) || other.nameParts?.some((p) => p.field === second))
    return undefined;
  if (!auth || !channelsOf(entry)) return undefined;
  const r = entry.recipient;
  const read = modelAccess(other, auth).read;
  if (read.public) return undefined;
  if (r?.kind === "role" && read.roles.includes(r.role)) return undefined;
  // An owner has some role; when every role that is not admin may read the other model, so may they.
  if (
    r?.kind === "owner" &&
    auth.roles
      .filter((role) => role.name !== "admin")
      .every((role) => read.roles.includes(role.name))
  )
    return undefined;
  const who = !r
    ? "the recipient"
    : r.kind === "role"
      ? r.role
      : r.kind === "owner"
        ? `a ${model.name}'s owner`
        : `the address in ${r.kind === "field" ? r.path.join(".") : `${r.list}.${r.each.kind === "owner" ? "owner" : r.each.field}`}`;
  return {
    code: "placeholder-not-readable",
    message: `"{${path}}" would tell ${who} what ${other.name}.${second} holds, which ${who} may not read.`,
    hint: `Use {${first}} (its title)${r?.kind === "role" ? `, or let ${r.role} read ${other.name}` : ""}.`,
  };
}

type OutgoingFieldType = SpecIR["models"][number]["fields"][number]["type"];

/** The document a crud page of the model has, if any (record-documents.md §4). */
function documentOf(model: string, ir: SpecIR) {
  return ir.pages?.find((p) => p.pattern.kind === "crud" && p.pattern.model === model && p.document)
    ?.document;
}
