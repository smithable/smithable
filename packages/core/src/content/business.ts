// The firm's own details in one place (`business` in smithable.content.yml), shown wherever a
// section that has such details says none of its own.
import type { ContentIR, SectionContent } from "../content.js";
import type { SpecIR } from "../ir.js";

/** The details, in the order the operation and the file give them. */
export const BUSINESS_TEXTS = ["name", "address", "phone", "email", "hours"] as const;
export type BusinessTexts = Partial<Record<(typeof BUSINESS_TEXTS)[number], string>>;

/** On one line: an address may be written on several. */
const oneLine = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(", ");

/** What a kind of section takes from the block when it says nothing itself; none for the others. */
function given(kind: string, of: BusinessTexts): Partial<SectionContent> {
  const { name, address, phone, email, hours } = of;
  const line = address && oneLine(address);
  if (kind === "contact") return { address, phone, email, hours };
  if (kind === "operator") return { name, address: line, email };
  if (kind === "footer") return { text: [name, line].filter(Boolean).join(" · ") };
  return {};
}

/** A text shown from the block: its page, section and key. */
export interface BusinessShown {
  page: string;
  section: string;
  key: string;
}

/**
 * The content with the block's details in every section that has a place for them and says
 * nothing: a contact section, a footer's line, a privacy page's operator. A section's own text
 * wins, by the section's kind alone; an operator named on its own page is another party, so none
 * of these details are put beside its name. For showing only: who gets the app's mail is
 * `outgoing`'s. Without a block the content is returned as it is.
 */
export function withBusiness(
  content: ContentIR,
  ir: SpecIR,
): { content: ContentIR; shown: BusinessShown[] } {
  const { business, translations } = content;
  if (!business) return { content, shown: [] };
  const places = ir.pages.flatMap((page) =>
    page.pattern.kind === "legal"
      ? [{ page: page.id, section: "operator", kind: "operator" }]
      : page.sections.map(({ name, kind }) => ({ page: page.id, section: name, kind })),
  );
  const shown: (BusinessShown & { kind: string })[] = places.flatMap(({ page, section, kind }) => {
    const own = content.pages[page]?.sections?.[section] ?? {};
    if (kind === "operator" && own.name) return [];
    return Object.entries(given(kind, business)).flatMap(([key, text]) =>
      text && !own[key as keyof SectionContent] ? [{ page, section, kind, key }] : [],
    );
  });
  // The same places in a language's file, so its words for the block stand where the app's do. A
  // place it has no words for stays empty there: the app's own are no translation of themselves,
  // and would stand against one given elsewhere for the same text.
  const filled = (of: ContentIR, details: BusinessTexts, app?: BusinessTexts): ContentIR => {
    const pages = { ...of.pages };
    // From the last to the first, each put before what is there: in the order a file gives them.
    for (const { page, section, kind, key } of [...shown].reverse()) {
      const own = pages[page]?.sections?.[section];
      const text = given(kind, details)[key as keyof SectionContent];
      if (!text || own?.[key as keyof SectionContent]) continue;
      if (app && text === given(kind, app)[key as keyof SectionContent]) continue;
      pages[page] = {
        ...pages[page],
        sections: { ...pages[page]?.sections, [section]: { [key]: text, ...own, [key]: text } },
      };
    }
    return { ...of, pages };
  };
  // In a line of several details, one the language's file leaves out is said as the app says it.
  const said = (own: BusinessTexts = {}) => ({
    ...business,
    ...Object.fromEntries(Object.entries(own).filter(([, text]) => text)),
  });
  return {
    content: {
      ...filled(content, business),
      ...(translations
        ? {
            translations: Object.fromEntries(
              Object.entries(translations).map(([language, of]) => [
                language,
                of?.business ? filled(of, said(of.business), business) : of,
              ]),
            ),
          }
        : {}),
    },
    shown: shown.map(({ page, section, key }) => ({ page, section, key })),
  };
}
