import { isScalar, isSeq, LineCounter, type ParsedNode, parseDocument } from "yaml";
import { modelAccess } from "./access.js";
import type { AuthIR } from "./auth.js";
import { confirmPlaceholderProblem } from "./confirm-text.js";
import {
  checkKeys,
  type Entry,
  mapEntries,
  ParseContext,
  readBoolean,
  readString,
} from "./context.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import { initialsForm } from "./initials.js";
import { channelsOf, type ModelIR, type OutgoingIR, type SpecIR, USER_MODEL } from "./ir.js";
import { capitalize, humanize, plural } from "./naming.js";
import { patternInfo } from "./patterns.js";
import { titleField } from "./samples.js";
import { DOCUMENT_TEXTS } from "./sections/document.js";
import { notSendable, workedOutFrom, workedOutRefused } from "./sections/outgoing.js";
import { didYouMean } from "./suggest.js";
import { placeholdersOf } from "./template.js";
import { rejectUnsafeText } from "./text-safety.js";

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
  /**
   * A contact section's place for its map (docs/design/contact-map.md), given, never looked up;
   * confirmedFor is the owner's confirmation of this address and point (confirmationOf).
   */
  at?: { lat: number; lon: number; confirmedFor?: string };
  /** The map placeholder's notice and buttons; the kit's words where not given. */
  mapNotice?: string;
  mapShow?: string;
  mapSkip?: string;
  mapHide?: string;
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

/** A picture's file, relative to the app's public/ folder. */
export const IMAGE_SRC = /^images\/([\w-][\w.-]*\/)*[\w-][\w.-]*\.(webp|avif|jpe?g|png)$/;
/** A mark's file: a picture's, or an SVG (a maker's own logo usually is one). */
export const LOGO_SRC = /^images\/([\w-][\w.-]*\/)*[\w-][\w.-]*\.(webp|avif|jpe?g|png|svg)$/;
/** A stored file's id (media-storage.md §1): `m_` and 26 Crockford base32 characters. */
export const ASSET_ID = /^m_[0-9a-hjkmnp-tv-z]{26}$/;
/** A film's file: an MP4 under public/images/; its bytes are the host's to check (section-film.md §2). */
export const FILM_SRC = /^images\/([\w-][\w.-]*\/)*[\w-][\w.-]*\.mp4$/;
/** The heights a stored film's renditions may have (media-storage.md §7). */
export const FILM_HEIGHTS = [720, 1080] as const;
/** A hero film's rules (section-film.md §2): its length in seconds, and its largest shown size. */
export const FILM_SECONDS = [3, 12] as const;
export const FILM_LONG_SIDE = 1920;
export const FILM_SHORT_SIDE = 1080;

/** Whether a kind of section shows one picture of its own (a hero, a media-and-text section). */
export const sectionTakesPicture = (kind: string) => SECTION_TEXTS[kind]?.image === true;

/** The keys of a kind of section's items that are plain texts (a pricing plan's features and a gallery's picture are not); none when its items are not texts alone. */
export function sectionItemTexts(kind: string): string[] | undefined {
  if (kind === "gallery") return undefined;
  const texts = SECTION_TEXTS[kind]?.items?.filter((key) => key !== "features" && key !== "image");
  return texts?.length ? texts : undefined;
}

/** The keys a kind of section's texts may have in the content file: its texts, and items, image or fields when it takes them. */
export function sectionTextKeys(
  kind: string,
): { texts: string[]; items?: string[]; image?: true; fields?: true } | undefined {
  return SECTION_TEXTS[kind];
}

/** The texts each kind of section takes, and the keys of its items. */
const SECTION_TEXTS: Record<
  string,
  { texts: string[]; items?: string[]; image?: true; fields?: true }
> = {
  mediaText: {
    texts: ["eyebrow", "title", "text", "button", "caption"],
    image: true,
    items: ["image"],
  },
  hero: { texts: ["eyebrow", "title", "subtitle", "button", "secondButton"], image: true },
  features: { texts: ["eyebrow", "title", "text"], items: ["title", "text", "image"], image: true },
  records: { texts: ["eyebrow", "title", "text"] },
  pricing: {
    texts: ["eyebrow", "title", "text"],
    items: ["name", "price", "period", "text", "features", "button"],
  },
  testimonials: { texts: ["eyebrow", "title"], items: ["quote", "name", "role"] },
  faq: { texts: ["eyebrow", "title"], items: ["question", "answer"] },
  callToAction: { texts: ["title", "text", "button"], image: true },
  // Opening hours one per line; "thanks" is shown once a visitor has sent the form.
  contact: {
    texts: [
      "eyebrow",
      "title",
      "text",
      "address",
      "phone",
      "email",
      "hours",
      "button",
      "thanks",
      "mapNotice",
      "mapShow",
      "mapSkip",
      "mapHide",
    ],
  },
  // A record page's contact block; the kit's words where a text is not given.
  contactBlock: { texts: ["title", "text", "button", "thanks"] },
  gallery: { texts: ["eyebrow", "title", "text"], items: ["image", "caption"] },
  // A calculator section: its heading, the results' heading, and its fields' labels and help.
  calculator: { texts: ["title", "text", "results"], fields: true },
  custom: { texts: ["title", "text"] },
  // A text section: a heading and its paragraphs.
  text: { texts: ["eyebrow", "title", "text"], image: true },
  // A calculator page's results heading.
  results: { texts: ["title"] },
  // A link is a page's address ("/pricing") or a full one ("https://…", "mailto:…").
  footer: { texts: ["text"], items: ["label", "link"] },
  tile: { texts: ["label"] },
  step: { texts: ["title", "text"] },
  // A privacy page's operator: who runs the app and how to reach them, and where it is hosted.
  operator: { texts: ["name", "address", "email", "country", "hosting"] },
};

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

/**
 * What a placed picture is (docs/design/picture-kinds.md §2): made by an image model and looking
 * real, made by one and drawn, or a photograph. A picture marked generated without a kind counts
 * as the first.
 */
export const PICTURE_KINDS = ["ai-realistic", "ai-drawn", "photograph"] as const;
export type PictureKind = (typeof PICTURE_KINDS)[number];

/** Whether a generated picture of this kind carries the badge while aiBadge is unsaid. */
export const badgedByDefault = (kind: PictureKind | undefined) =>
  kind !== "ai-drawn" && kind !== "photograph";

/** Why switching the AI badge off waits for the owner's word while a realistic AI picture is placed. */
export const AI_BADGE_OFF_REFUSAL =
  "The app has AI pictures that look real: whether its audience must be told an AI made them is your responsibility. Switch the badge off again with acknowledged (--acknowledged) to say so.";

export const CONTENT_VERSION = "0.1";

export function emptyContent(): ContentIR {
  return { language: LANGUAGES[0], models: {}, pages: {}, menus: {}, actions: {}, outgoing: {} };
}

/**
 * Keys of the content file whose values no person reads as words: a picture's file, an address
 * to go to, the operator's contact details, numbers. Not texts to translate, and not in a
 * language file (docs/design/languages.md §2).
 */
export const NOT_TEXT = new Set([
  "src",
  "link",
  "to",
  "href",
  "icon",
  "for",
  "generated",
  "kept",
  "kind",
  "email",
  "phone",
  "vatNumber",
  "paymentTermDays",
]);

/**
 * A key and its value that no person reads: a plain value under a NOT_TEXT key. A field named
 * email holds an object, and a choice's values (under `values`) are always texts.
 */
export const notText = (key: string, value: unknown, parent?: string) =>
  parent !== "values" && NOT_TEXT.has(key) && (value === null || typeof value !== "object");

/**
 * Every text of a content file by its path (pages.home.title), the app's languages and its
 * mark aside: what a language file has to say again.
 */
export function textPaths(content: ContentIR): Map<string, string> {
  const paths = new Map<string, string>();
  const walk = (value: unknown, at: string) => {
    if (typeof value === "string") paths.set(at, value);
    else if (value && typeof value === "object")
      for (const [key, inner] of Object.entries(value))
        if (!notText(key, inner, at.split(".").at(-1))) walk(inner, at ? `${at}.${key}` : key);
  };
  for (const [key, value] of Object.entries(content))
    if (!["language", "languages", "translations", "logo", "initials"].includes(key))
      walk(value, key);
  return paths;
}

/**
 * Every text a person reads that a language file can say again, by its path: the content
 * file's own and those derived from names (a model's label and plural, a field's label, a
 * choice's values, a page's title, an action's button), each with the app's words for it.
 */
export function textsToTranslate(content: ContentIR, ir: SpecIR): Map<string, string> {
  const texts = derivedTexts(ir);
  for (const [path, text] of textPaths(content)) texts.set(path, text);
  return texts;
}

/** The texts the app derives from names, by their path in the content file, each in its words. */
export function derivedTexts(ir: SpecIR): Map<string, string> {
  const derived = new Map<string, string>();
  for (const model of ir.models) {
    const label = humanize(model.name);
    derived.set(`models.${model.name}.label`, label);
    derived.set(`models.${model.name}.pluralLabel`, plural(label));
    for (const field of model.fields) {
      derived.set(`models.${model.name}.fields.${field.name}.label`, humanize(field.name));
      if (field.type.kind === "choice")
        for (const value of field.type.values)
          derived.set(`models.${model.name}.fields.${field.name}.values.${value}`, humanize(value));
    }
  }
  for (const page of ir.pages) derived.set(`pages.${page.id}.title`, humanize(page.id));
  // A menu's heading in the navigation (the main menu has none).
  for (const menu of ir.navigation)
    if (menu.name !== "main") derived.set(`menus.${menu.name}.label`, humanize(menu.name));
  for (const action of ir.actions)
    derived.set(`actions.${action.name}.label`, humanize(action.name));
  return derived;
}

/**
 * A language's texts by the app's own (docs/design/languages.md §4, gettext's model): each text
 * of textsToTranslate the language file says, keyed by the text in the app's language, and in
 * lower case beside it for the words the kit puts in a sentence ("New customer"). An empty
 * translation is left out, so the app's own shows. Two texts alike with different translations
 * take the one whose path sorts first; `shared` names them.
 */
export function translationMap(
  content: ContentIR,
  translation: ContentIR,
  ir: SpecIR,
): { texts: Record<string, string>; shared: { text: string; paths: [string, string][] }[] } {
  const own = textsToTranslate(content, ir);
  const said = textPaths(translation);
  const texts: Record<string, string> = {};
  const from = new Map<string, [string, string][]>();
  for (const path of [...own.keys()].sort()) {
    const text = own.get(path) as string;
    const word = said.get(path)?.trim();
    if (!word) continue;
    from.set(text, [...(from.get(text) ?? []), [path, word]]);
    if (!(text in texts)) texts[text] = word;
  }
  // Then the lower-case variants, only where no text of its own is that already.
  for (const [text, word] of Object.entries({ ...texts })) {
    const lower = text.toLowerCase();
    if (!(lower in texts)) texts[lower] = word.toLowerCase();
  }
  const shared = [...from]
    .filter(([, ways]) => new Set(ways.map(([, w]) => w)).size > 1)
    .map(([text, paths]) => ({ text, paths }));
  return { texts, shared };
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

/** A page's title, and the texts of its landing sections or dashboard tiles. */
function readPage(ctx: ParseContext, node: ParsedNode | null, id: string, ir: SpecIR): PageContent {
  const where = `page "${id}"`;
  const page = ir.pages.find((p) => p.id === id);
  const parts = page ? patternInfo(page).parts() : {};
  const result: PageContent = {};
  const calculatorFields =
    page?.pattern.kind === "calculator" ? page.pattern.calculator.fields : undefined;
  for (const entry of mapEntries(ctx, node, where) ?? []) {
    if (entry.key === "title" || entry.key === "subtitle" || entry.key === "description") {
      const text = readString(ctx, entry.value, `"${entry.key}" of ${where}`);
      if (text !== undefined) result[entry.key] = text;
      continue;
    }
    if (entry.key === "fields" && calculatorFields) {
      result.fields = readFieldTexts(ctx, entry.value, `the fields of ${where}`, calculatorFields);
      continue;
    }
    if (
      entry.key === "form" &&
      (page?.pattern.kind === "crud" ||
        page?.pattern.kind === "settings" ||
        page?.pattern.kind === "onboarding")
    ) {
      // form: { sections: { contact: { title: How to reach them } } }
      const formWhere = `"form" of ${where}`;
      const form = checkKeys(ctx, mapEntries(ctx, entry.value, formWhere) ?? [], formWhere, {
        allowed: ["sections"],
      });
      const sections = form.find((e) => e.key === "sections");
      if (sections) {
        result.formSections = {};
        for (const section of mapEntries(ctx, sections.value, `"sections" of ${formWhere}`) ?? [])
          result.formSections[section.key] = readTexts(
            ctx,
            section.value,
            `section "${section.key}" of ${formWhere}`,
            ["title"],
          );
      }
      continue;
    }
    if (entry.key === "document" && page?.document) {
      result.document = readTexts(ctx, entry.value, `"document" of ${where}`, [...DOCUMENT_TEXTS]);
      continue;
    }
    if (page?.pattern.kind === "legal" && entry.key === "reviewed") {
      const at = `"reviewed" of ${where}`;
      const keys = checkKeys(ctx, mapEntries(ctx, entry.value, at) ?? [], at, {
        allowed: ["facts", "on"],
      });
      const text = (key: string) => {
        const found = keys.find((e) => e.key === key);
        return found ? readString(ctx, found.value, `"${key}" of ${at}`) : undefined;
      };
      const facts = text("facts");
      const on = text("on");
      if (facts && on) {
        result.privacy = result.privacy ?? {};
        result.privacy.reviewed = { facts, on };
      } else
        ctx.error(
          entry.keyNode,
          "invalid-value",
          `${at} is { facts: <fingerprint>, on: <date> }, written by reviewPrivacyPage.`,
        );
      continue;
    }
    if (page?.pattern.kind === "legal" && ["keeps", "services", "custom"].includes(entry.key)) {
      result.privacy = result.privacy ?? {};
      const privacy = result.privacy;
      const at = `"${entry.key}" of ${where}`;
      if (entry.key === "custom") {
        const text = readString(ctx, entry.value, at);
        if (text !== undefined) privacy.custom = text;
      } else if (entry.key === "keeps") {
        privacy.keeps = {};
        for (const kept of mapEntries(ctx, entry.value, at) ?? []) {
          const text = readString(ctx, kept.value, `"${kept.key}" of ${at}`);
          if (text !== undefined) privacy.keeps[kept.key] = text;
          // A renamed or removed model does not lose its line silently.
          if (!ir.models.some((m) => m.name === kept.key))
            ctx.warning(
              kept.keyNode,
              "privacy-keeps-unknown",
              `${at} names "${kept.key}", which is no kind of record of this app.`,
              didYouMean(
                kept.key,
                ir.models.map((m) => m.name),
              ),
            );
        }
      } else if (entry.value && isSeq(entry.value)) {
        privacy.services = [];
        for (const [i, item] of entry.value.items.entries()) {
          const itemAt = `service ${i + 1} of ${at}`;
          const keys = checkKeys(ctx, mapEntries(ctx, item as ParsedNode, itemAt) ?? [], itemAt, {
            allowed: ["name", "for", "where"],
          });
          const text = (key: string) => {
            const found = keys.find((e) => e.key === key);
            return found ? readString(ctx, found.value, `"${key}" of ${itemAt}`) : undefined;
          };
          const name = text("name");
          if (!name) continue;
          const service: { name: string; for?: string; where?: string } = { name };
          const purpose = text("for");
          const place = text("where");
          if (purpose) service.for = purpose;
          if (place) service.where = place;
          privacy.services.push(service);
        }
      } else
        ctx.error(
          entry.keyNode,
          "invalid-value",
          `${at} is a list: - { name: …, for: …, where: … }.`,
        );
      continue;
    }
    const kind = parts[entry.key];
    const rules = kind === undefined ? undefined : SECTION_TEXTS[kind];
    if (!rules) {
      ctx.error(
        entry.keyNode,
        "unknown-key",
        `${capitalize(where)} has no title, subtitle, section or tile named "${entry.key}".`,
        didYouMean(entry.key, ["title", "subtitle", ...Object.keys(parts)]),
      );
      continue;
    }
    const partWhere = `"${entry.key}" of ${where}`;
    const known = checkKeys(ctx, mapEntries(ctx, entry.value, partWhere) ?? [], partWhere, {
      allowed: [
        ...rules.texts,
        ...(rules.items ? ["items"] : []),
        ...(rules.image ? ["image"] : []),
        ...(rules.fields ? ["fields"] : []),
        ...(kind === "hero" ? ["tiles"] : []),
        ...(kind === "contact" ? ["at"] : []),
      ],
    });
    const section: SectionContent = readTexts(
      ctx,
      null,
      partWhere,
      [],
      known.filter(
        (e) =>
          e.key !== "items" &&
          e.key !== "image" &&
          e.key !== "fields" &&
          e.key !== "tiles" &&
          e.key !== "at",
      ),
    );
    const fields = known.find((e) => e.key === "fields");
    const sectionFields =
      page?.pattern.kind === "landing"
        ? page.pattern.sections.find((s) => s.name === entry.key)?.calculator?.fields
        : undefined;
    if (fields && sectionFields)
      section.fields = readFieldTexts(
        ctx,
        fields.value,
        `the fields of ${partWhere}`,
        sectionFields,
      );
    const items = known.find((e) => e.key === "items");
    if (items && rules.items) {
      section.items = readItems(ctx, items.value, partWhere, rules.items);
      if (
        kind === "mediaText" &&
        (section.items.length > 3 || section.items.some((item) => !item.image))
      )
        ctx.error(
          items.value,
          "invalid-value",
          `The items of ${partWhere} are up to three extra pictures, each with an image and its alternative text.`,
        );
    }
    const image = known.find((e) => e.key === "image");
    if (image) {
      const read = readImage(ctx, image.value, `the image of ${partWhere}`, kind === "hero");
      if (read) section.image = read;
    }
    // A tiles hero's tiles, by its shortcuts' pages: each a label and a picture.
    const tiles = known.find((e) => e.key === "tiles");
    if (tiles) {
      const shortcuts =
        page?.pattern.kind === "landing"
          ? (page.pattern.sections.find((s) => s.name === entry.key)?.shortcuts ?? [])
          : [];
      section.tiles = {};
      for (const tile of named(
        ctx,
        tiles.value,
        `the tiles of ${partWhere}`,
        shortcuts,
        "shortcut",
      )) {
        const at = `tile "${tile.key}" of ${partWhere}`;
        const parts = checkKeys(ctx, mapEntries(ctx, tile.value, at) ?? [], at, {
          allowed: ["label", "image"],
        });
        const read: { label?: string; image?: ContentImage } = readTexts(
          ctx,
          null,
          at,
          [],
          parts.filter((p) => p.key === "label"),
        );
        const picture = parts.find((p) => p.key === "image");
        if (picture) {
          const pic = readImage(ctx, picture.value, `the image of ${at}`);
          if (pic) read.image = pic;
        }
        section.tiles[tile.key] = read;
      }
    }
    // A contact section's place: two finite numbers in range, never looked up.
    const at = known.find((e) => e.key === "at");
    if (at) {
      const point = Object.fromEntries(
        (mapEntries(ctx, at.value, `the place of ${partWhere}`) ?? []).map((p) => [
          p.key,
          // A list or a mapping stays a node, so it fails the checks below instead of passing as absent.
          isScalar(p.value) ? p.value.value : p.value,
        ]),
      );
      const { lat, lon, confirmedFor } = point;
      if (
        Object.keys(point).some((k) => k !== "lat" && k !== "lon" && k !== "confirmedFor") ||
        (confirmedFor !== undefined &&
          (typeof confirmedFor !== "string" || !/^[0-9a-f]{64}$/.test(confirmedFor))) ||
        typeof lat !== "number" ||
        typeof lon !== "number" ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        Math.abs(lat) > 90 ||
        Math.abs(lon) > 180
      )
        ctx.error(
          at.value,
          "invalid-value",
          `The place of ${partWhere} is { lat: 60.0973, lon: 19.9348 }: lat from -90 to 90, lon from -180 to 180; confirmedFor, when given, is 64 lowercase hex digits.`,
        );
      else section.at = { lat, lon, ...(typeof confirmedFor === "string" ? { confirmedFor } : {}) };
    }
    result.sections = { ...result.sections, [entry.key]: section };
  }
  return result;
}

/** Labels and help for a calculator's fields, by name. */
function readFieldTexts(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  fields: readonly { name: string }[],
): Record<string, FieldContent> {
  const result: Record<string, FieldContent> = {};
  for (const field of named(
    ctx,
    node,
    where,
    fields.map((f) => f.name),
    "field",
  )) {
    result[field.key] = readTexts(ctx, field.value, `field "${field.key}" of ${where}`, [
      "label",
      "help",
    ]);
  }
  return result;
}

/** A picture's texts, whether an AI made it (`generated: true`) and what it is (`kind`). */
function readPicture(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  sized = true,
  film = false,
): {
  film?: ParsedNode | null;
  src?: string;
  asset?: string;
  alt?: string;
  generated?: true;
  kept?: true;
  kind?: PictureKind;
  library?: ContentLibrary;
  width?: number;
  widths?: number[];
} {
  // A mark is shown small: one file.
  const entries = checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, {
    allowed: [
      "src",
      "alt",
      "generated",
      ...(sized ? ["asset", "kind", "library", "kept", "width", "widths"] : []),
      ...(film ? ["film"] : []),
    ],
  });
  const reel = entries.find((e) => e.key === "film");
  const flag = entries.find((e) => e.key === "generated");
  const keep = entries.find((e) => e.key === "kept");
  const sort = entries.find((e) => e.key === "kind");
  const kind = sort && readPictureKind(ctx, sort.value, where);
  const from = entries.find((e) => e.key === "library");
  const library = from && readLibrary(ctx, from.value, where);
  const own = entries.find((e) => e.key === "width");
  const copies = entries.find((e) => e.key === "widths");
  const texts = readTexts(
    ctx,
    node,
    where,
    ["src", "alt", "asset"],
    entries.filter(
      (e) =>
        e !== flag &&
        e !== keep &&
        e !== sort &&
        e !== from &&
        e !== own &&
        e !== copies &&
        e !== reel,
    ),
  );
  const width = own && readWidths(ctx, own.value, where, false)?.[0];
  const widths = copies && readWidths(ctx, copies.value, where, true);
  // The file itself is always offered, or a phone would load the smallest enlargement.
  const misfit =
    widths &&
    (!width
      ? `"widths" of ${where} needs "width", the file's own width, beside it.`
      : widths.includes(width)
        ? `"widths" of ${where} lists its copies' widths: the file's own (${width}) is not one of them.`
        : texts.src && imageAt(texts.src, width) === texts.src
          ? `"widths" of ${where} needs a file whose name ends in a lower-case extension (images/hero.webp): its copies are named after it.`
          : undefined);
  if (misfit) ctx.error(copies?.value ?? null, "invalid-value", misfit);
  const generated = flag && readBoolean(ctx, flag.value, `"generated" of ${where}`) === true;
  // The two say the same thing twice, so they must agree, or the badge would follow the wrong one.
  if (kind && (kind === "photograph") === Boolean(generated))
    ctx.error(
      sort?.value ?? null,
      "invalid-value",
      kind === "photograph"
        ? `"kind" of ${where} is photograph, but it says "generated: true": an AI picture is ai-realistic or ai-drawn.`
        : `"kind" of ${where} is ${kind}, a picture an AI made: say "generated: true" beside it.`,
    );
  const kept = keep && readBoolean(ctx, keep.value, `"kept" of ${where}`) === true;
  // Kept answers the release review's question about a picture an AI made; on another it is noise.
  if (kept && !generated)
    ctx.error(
      keep?.value ?? null,
      "invalid-value",
      `"kept" of ${where} says the owner kept a picture an AI made: it needs "generated: true" beside it.`,
    );
  // The library's pictures are photographs it stores: a file of the project's own has no library.
  if (library && (kind !== "photograph" || texts.asset === undefined))
    ctx.error(
      from?.value ?? null,
      "invalid-value",
      `"library" of ${where} says which library photograph it is: it needs "asset" and "kind: photograph" beside it.`,
    );
  return {
    ...texts,
    ...(reel ? { film: reel.value } : {}),
    ...(generated ? { generated: true as const } : {}),
    ...(kept && generated ? { kept: true as const } : {}),
    ...(kind ? { kind } : {}),
    ...(library && kind === "photograph" && texts.asset !== undefined ? { library } : {}),
    ...(width ? { width } : {}),
    ...(widths && !misfit ? { widths } : {}),
  };
}

const LIBRARY_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** A picture's `library`: `{ provider, style, subject }`, two lower-case names and a text. */
function readLibrary(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
): ContentLibrary | undefined {
  const at = `"library" of ${where}`;
  const entries = checkKeys(ctx, mapEntries(ctx, node, at) ?? [], at, {
    allowed: ["provider", "style", "subject"],
  });
  const value = (key: string) => {
    const n = entries.find((e) => e.key === key)?.value;
    return isScalar(n) && typeof n.value === "string" ? n.value.trim() : "";
  };
  const provider = value("provider");
  const style = value("style");
  const subject = value("subject");
  if (LIBRARY_NAME.test(provider) && LIBRARY_NAME.test(style) && subject)
    return { provider, style, subject };
  ctx.error(
    node,
    "invalid-value",
    `${capitalize(at)} needs "provider" and "style" (lower-case names, e.g. a-provider) and "subject" (what it shows).`,
  );
  return undefined;
}

/** A picture's `kind`: one of PICTURE_KINDS. */
function readPictureKind(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
): PictureKind | undefined {
  const value = isScalar(node) ? node.value : undefined;
  if ((PICTURE_KINDS as readonly unknown[]).includes(value)) return value as PictureKind;
  ctx.error(
    node,
    "invalid-value",
    `"kind" of ${where} must be ${PICTURE_KINDS.join(", ")}: what the picture is.`,
  );
  return undefined;
}

const PIXELS = (w: unknown): w is number =>
  typeof w === "number" && Number.isInteger(w) && w >= 100 && w <= 4000;

/**
 * A picture's `width` (one number) or `widths` (one to six, each wider than the last), in whole
 * pixels from 100 to 4000.
 */
function readWidths(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  list: boolean,
): number[] | undefined {
  const values = list
    ? (isSeq(node) ? node.items : []).map((i) => (isScalar(i) ? i.value : undefined))
    : [isScalar(node) ? node.value : undefined];
  if (
    values.length >= 1 &&
    values.length <= 6 &&
    values.every((w, n): w is number => PIXELS(w) && (n === 0 || w > (values[n - 1] as number)))
  )
    return values as number[];
  ctx.error(
    node,
    "invalid-value",
    list
      ? `"widths" of ${where} must list one to six widths in pixels (100 to 4000), narrowest first, e.g. [800, 2400]: its copies'.`
      : `"width" of ${where} must be its width in pixels, a whole number from 100 to 4000.`,
  );
  return undefined;
}

/** A picture: `{ src: images/<file>, alt: <what it shows>, generated?: true }`. */
function readImage(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  filmed = false,
): ContentImage | undefined {
  const { src, asset, alt, generated, kept, kind, library, width, widths, film } = readPicture(
    ctx,
    node,
    where,
    true,
    // A language file's picture says what it shows only, and a film has no words.
    filmed && !ctx.emptyTexts,
  );
  // In a language file a picture says what it shows only: its file is the content file's.
  if (ctx.emptyTexts) {
    if (asset !== undefined)
      ctx.error(
        node,
        "invalid-value",
        `${capitalize(where)} in a language file says what it shows ("alt") only: its "asset" is the content file's.`,
      );
    return { alt: alt ?? "" } as ContentImage;
  }
  if (asset !== undefined) {
    if (!storedChecks(ctx, node, where, { src, asset, alt, width, widths })) return undefined;
  } else if (!src || !IMAGE_SRC.test(src)) {
    ctx.error(
      node,
      "invalid-value",
      `"src" of ${where} must be a file in the app's public/images/ folder, e.g. images/hero.webp (webp, avif, jpg or png).`,
    );
    return undefined;
  } else if (!alt) {
    ctx.error(
      node,
      "invalid-value",
      `${capitalize(where)} needs "alt": what it shows, for people who cannot see it.`,
    );
    return undefined;
  }
  return {
    ...(asset !== undefined ? { asset } : { src }),
    alt: alt as string,
    ...(generated ? { generated } : {}),
    ...(kept ? { kept } : {}),
    ...(kind ? { kind } : {}),
    ...(library ? { library } : {}),
    ...(width ? { width } : {}),
    ...(widths ? { widths } : {}),
    ...(film !== undefined ? optional("film", readFilm(ctx, film, `the film of ${where}`)) : {}),
  };
}

/**
 * A stored picture's checks (media-storage.md §1): a valid id, no `src` beside it, and the width of
 * its largest rendition, which names its file. The rest (widths, generated, kind, film) is read as
 * a file's picture's is.
 */
function storedChecks(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  {
    src,
    asset,
    alt,
    width,
    widths,
  }: { src?: string; asset: string; alt?: string; width?: number; widths?: number[] },
): boolean {
  const fault =
    src !== undefined
      ? `${capitalize(where)} names its file twice: "asset" (a stored file) or "src" (a file in public/images/), not both.`
      : !ASSET_ID.test(asset)
        ? `"asset" of ${where} must be a stored file's id: m_ and 26 letters and digits, as the photo library gives it.`
        : !width
          ? `${capitalize(where)} needs "width" beside "asset": the width of its largest copy, which names its file.`
          : widths?.some((w) => w >= width)
            ? `"widths" of ${where} must all be narrower than its "width", the largest copy's.`
            : !alt
              ? `${capitalize(where)} needs "alt": what it shows, for people who cannot see it.`
              : undefined;
  if (fault) ctx.error(node, "invalid-value", fault);
  return !fault;
}

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as Partial<Record<K, V>>;

/**
 * A film over a picture: `{ src: images/<file>.mp4, generated?, kind? }`, or a stored film's
 * `{ asset, heights }` (media-storage.md §7). Only its name is checked here; the host reads a
 * file's bytes (section-film.md §2), and the operation checks a stored film's record.
 */
function readFilm(ctx: ParseContext, node: ParsedNode | null, where: string) {
  const entries = checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, {
    allowed: ["src", "asset", "heights", "generated", "kind"],
  });
  const stored = entries.find((e) => e.key === "asset");
  const rungs = entries.find((e) => e.key === "heights");
  const flag = entries.find((e) => e.key === "generated");
  const sort = entries.find((e) => e.key === "kind");
  const kind = sort && readPictureKind(ctx, sort.value, where);
  const generated = flag && readBoolean(ctx, flag.value, `"generated" of ${where}`) === true;
  const { src, asset } = readTexts(
    ctx,
    node,
    where,
    ["src", "asset"],
    entries.filter((e) => e !== flag && e !== sort && e !== rungs),
  );
  if (kind && (kind === "photograph") === Boolean(generated))
    ctx.error(
      sort?.value ?? null,
      "invalid-value",
      `"kind" of ${where} must agree with "generated": a photograph is not made by an AI, and an AI's film says "generated: true".`,
    );
  if (stored) {
    const node = rungs?.value ?? null;
    const heights = (isSeq(node) ? node.items : []).map((i) => (isScalar(i) ? i.value : undefined));
    const fault =
      src !== undefined
        ? `${capitalize(where)} names its file twice: "asset" (a stored file) or "src" (a file in public/images/), not both.`
        : !asset || !ASSET_ID.test(asset)
          ? `"asset" of ${where} must be a stored file's id: m_ and 26 letters and digits, as the photo library gives it.`
          : !heights.length ||
              heights.some(
                (h, i) =>
                  !(FILM_HEIGHTS as readonly unknown[]).includes(h) ||
                  (i > 0 && (h as number) <= (heights[i - 1] as number)),
              )
            ? `"heights" of ${where} must list its renditions' heights, lowest first, from ${FILM_HEIGHTS.join(" and ")}, e.g. [720, 1080].`
            : undefined;
    if (fault) {
      ctx.error(node, "invalid-value", fault);
      return undefined;
    }
    const film: ContentFilm = { asset, heights: heights as number[] };
    if (generated) film.generated = true;
    if (kind) film.kind = kind;
    return film;
  }
  if (rungs)
    ctx.error(
      rungs.value,
      "invalid-value",
      `"heights" of ${where} belong to a stored film only, beside its "asset".`,
    );
  if (!src || !FILM_SRC.test(src)) {
    ctx.error(
      node,
      "invalid-value",
      `"src" of ${where} must be an MP4 file in the app's public/images/ folder, e.g. images/hero.mp4.`,
    );
    return undefined;
  }
  const film: ContentFilm = { src };
  if (generated) film.generated = true;
  if (kind) film.kind = kind;
  return film;
}

/**
 * The file of a picture's copy at a width: `images/hero.webp` at 2400 is `images/hero-2400.webp`.
 * A preview's address tag (`?v=…`, which changes with the file) stays on it.
 */
export const imageAt = (src: string, width: number) => {
  const at = src.indexOf("?");
  const file = at < 0 ? src : src.slice(0, at);
  return `${file.replace(/(\.[a-z0-9]+)$/, `-${width}$1`)}${at < 0 ? "" : src.slice(at)}`;
};

/**
 * A picture's file under the app's public/ folder: its own, or a stored file's largest rendition
 * (media-storage.md §3: `media/<asset>/w<width>.webp`).
 */
export const pictureFile = (image: Pick<ContentImage, "src" | "asset" | "width">) =>
  image.asset !== undefined ? `media/${image.asset}/w${image.width}.webp` : (image.src ?? "");

/** The file of a picture's copy at a width: a stored file's rendition, or imageAt's copy. */
export const pictureAt = (image: Pick<ContentImage, "src" | "asset">, width: number) =>
  image.asset !== undefined
    ? `media/${image.asset}/w${width}.webp`
    : imageAt(image.src ?? "", width);

/**
 * A film's files under the app's public/ folder: its own, or a stored film's tallest rendition,
 * with its lowest beside it for a small screen when there are two (media-storage.md §7).
 */
export function filmFiles(film: ContentFilm): { src: string; smaller?: string } {
  if (film.asset === undefined) return { src: film.src ?? "" };
  const [low, high] = film.heights ?? [];
  const at = (h: number | undefined) => `media/${film.asset}/${h}.mp4`;
  return high === undefined ? { src: at(low) } : { src: at(high), smaller: at(low) };
}

/** A list of items, each a mapping of texts; a pricing plan's features are a list of texts. */
function readItems(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  allowed: string[],
): Record<string, string | string[] | ContentImage>[] {
  if (!isSeq(node)) {
    ctx.error(node, "invalid-value", `"items" of ${where} must be a list.`);
    return [];
  }
  return node.items.map((item, i) => {
    const itemWhere = `item ${i + 1} of ${where}`;
    const texts: Record<string, string | string[] | ContentImage> = {};
    for (const { key, value } of checkKeys(
      ctx,
      mapEntries(ctx, item as ParsedNode, itemWhere) ?? [],
      itemWhere,
      { allowed },
    )) {
      if (key === "image") {
        const image = readImage(ctx, value, `the image of ${itemWhere}`);
        if (image) texts[key] = image;
      } else if (key === "link") {
        const link = readString(ctx, value, `"link" of ${itemWhere}`);
        if (link !== undefined && !/^(\/|https?:\/\/|mailto:|tel:)/.test(link))
          ctx.error(
            value,
            "invalid-value",
            `"link" of ${itemWhere} must be a page's address like /pricing, or start with https://, mailto: or tel:.`,
          );
        else if (link !== undefined) texts[key] = link;
      } else if (key === "features" && isSeq(value)) {
        texts[key] = value.items.flatMap((f) => {
          const text = readString(ctx, f as ParsedNode, `a feature of ${itemWhere}`);
          return text === undefined ? [] : [text];
        });
      } else {
        const text = readString(ctx, value, `"${key}" of ${itemWhere}`);
        if (text !== undefined) texts[key] = text;
      }
    }
    return texts;
  });
}

/** Entries of a mapping whose keys must name things that exist in the spec. */
function named(
  ctx: ParseContext,
  node: ParsedNode | null,
  what: string,
  known: string[],
  kind: string,
): Entry[] {
  const entries = mapEntries(ctx, node, what) ?? [];
  return entries.filter((entry) => {
    if (known.includes(entry.key)) return true;
    ctx.error(
      entry.keyNode,
      `unknown-${kind}`,
      `There is no ${kind} named "${entry.key}" in smithable.yml.`,
      didYouMean(entry.key, known),
    );
    return false;
  });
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

/** Reads plain text keys of a mapping (or the given entries). */
function readTexts(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  allowed: string[],
  given?: Entry[],
): Record<string, string> {
  const entries = given ?? checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, { allowed });
  const texts: Record<string, string> = {};
  for (const { key, value } of entries) {
    const text = readString(ctx, value, `"${key}" of ${where}`);
    if (text !== undefined) texts[key] = text;
  }
  return texts;
}

/** The document a crud page of the model has, if any (record-documents.md §4). */
function documentOf(model: string, ir: SpecIR) {
  return ir.pages?.find((p) => p.pattern.kind === "crud" && p.pattern.model === model && p.document)
    ?.document;
}
