// The texts of a content file by their paths (../content.ts), and what a language file says for
// them (docs/design/languages.md).
import type { ContentIR } from "../content.js";
import type { SpecIR } from "../ir.js";
import { humanize, several } from "../naming.js";
import { siteTarget } from "../site-menu.js";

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
 * A page's parts as the file has them, where they are read apart (PageContent): a section stands
 * under the page itself. A review of the privacy page is no text.
 */
const inFile = (path: string): string | undefined => {
  const [, page, part, rest] =
    /^(pages\.[^.]+)\.(sections|formSections|privacy)\.(.+)$/.exec(path) ?? [];
  if (!page || !rest) return path;
  if (part === "privacy" && rest.startsWith("reviewed.")) return undefined;
  return part === "formSections" ? `${page}.form.sections.${rest}` : `${page}.${rest}`;
};

/**
 * Every text of a content file by its path there (pages.home.title, pages.home.hero.title), as
 * setText and setTexts take it; the app's languages and its mark aside: what a language file has to
 * say again.
 */
export function textPaths(content: ContentIR): Map<string, string> {
  const paths = new Map<string, string>();
  const walk = (value: unknown, at: string) => {
    if (typeof value === "string") {
      const path = inFile(at);
      if (path) paths.set(path, value);
    } else if (value && typeof value === "object")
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
    derived.set(`models.${model.name}.pluralLabel`, several(label));
    for (const field of model.fields) {
      derived.set(`models.${model.name}.fields.${field.name}.label`, humanize(field.name));
      if (field.type.kind === "choice")
        for (const value of field.type.values)
          derived.set(`models.${model.name}.fields.${field.name}.values.${value}`, humanize(value));
    }
  }
  for (const page of ir.pages) {
    derived.set(`pages.${page.id}.title`, humanize(page.id));
    if (page.pattern.kind === "dashboard")
      for (const item of page.pattern.items)
        derived.set(`pages.${page.id}.${item.name}.label`, humanize(item.name));
  }
  // A menu's heading in the navigation, the app's or the site's (the main menu has none).
  for (const menu of [...ir.navigation, ...(ir.siteNavigation ?? [])])
    if (menu.name !== "main") derived.set(`menus.${menu.name}.label`, humanize(menu.name));
  // A link of the site's to a section says the section's name.
  for (const link of [...(ir.siteNavigation ?? []).flatMap((m) => m.pages), ir.siteButton ?? ""]) {
    const { page, section } = siteTarget(link);
    if (section) derived.set(`pages.${page}.${section}.menu`, humanize(section));
  }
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
