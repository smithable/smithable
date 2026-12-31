// Page patterns (ARCHITECTURE §10.4), each registered as one object: how it is written in
// smithable.yml (schema, parser), what the IR knows about it (models, icon, menu, texted parts),
// its own operations, and how its pages follow a change made elsewhere (a field renamed or
// removed). A new pattern is one entry here; menus, icons, texts, access and the index ask it.
// The patterns themselves are in patterns/, one file per family; this file registers them.
import type { ParsedNode } from "yaml";
import "./condition.js";
import "./context.js";
import type { ParseContext } from "./context.js";
import type { YamlEditor } from "./edit.js";
import "./hours.js";
import "./ir.js";
import type { PageIR, PatternKind, PatternOf, SpecIR } from "./ir.js";
import "./naming.js";
import type { AnyOperation, Effect, Note, Refusal } from "./operation.js";
import "./samples.js";
import type { JsonSchema } from "./section.js";
import "./sections/document.js";
import "./sections/list-keys.js";
import "./sections/models.js";
import "./sections/names.js";
import "./sections/page-operations.js";
import "./suggest.js";

export interface PagePattern<K extends PatternKind = PatternKind> {
  kind: K;
  /** The schema of the page key that selects the pattern (`crud: Model`, `landing: …`). */
  schema: JsonSchema;
  /** How it is written, for the message when a page has no pattern. */
  example: string;
  parse(
    ctx: ParseContext,
    value: ParsedNode | null,
    where: string,
    parsed: Partial<SpecIR>,
  ): PatternOf<K> | undefined;
  /** Every model its pages show. */
  models(pattern: PatternOf<K>): string[];
  /** The model its pages list and edit record by record (crud), if any. */
  manages?(pattern: PatternOf<K>): string;
  /** Its navigation icon when none is set; without one it is suggested by the model's name. */
  icon?: string;
  /** In the main menu when the spec names no menus; landing and onboarding pages are ways in. */
  inMenu: boolean;
  /** Routes its pages take besides their own (a data page's model lists), for the duplicate check. */
  routes?(route: string, pattern: PatternOf<K>): string[];
  /** The roles that may open its pages when a page says nothing; every role without it. */
  access?: string[];
  /** Its named parts with texts in smithable.content.yml: name → kind of text. */
  parts?(pattern: PatternOf<K>): Record<string, string>;
  /** Custom queries its pages show. */
  queries?(pattern: PatternOf<K>): string[];
  /** The models visitors must read for its public pages to show anything; by default `models`. */
  reads?(pattern: PatternOf<K>): string[];
  /** Models visitors add records of from its pages without an account (contact forms). */
  forms?(pattern: PatternOf<K>): string[];
  /** Operations that make or change pages of this pattern. */
  operations?: AnyOperation[];
  /** Keeps a page of this pattern in step with an effect elsewhere, or refuses the change. */
  follow?(
    spec: YamlEditor,
    page: PageIR & { pattern: PatternOf<K> },
    effect: Effect,
    ir: SpecIR,
  ): Refusal | Note | undefined;
}

// The families load after the modules above, which load in the order they always have: core's
// modules import one another, and a family loaded first would reach them in another order.
import { onboarding, settings, users } from "./patterns/account.js";
import { calculator } from "./patterns/calculator.js";
import { calendar } from "./patterns/calendar.js";
import { articles, legal } from "./patterns/content.js";
import { custom } from "./patterns/custom.js";
import { dashboard } from "./patterns/dashboard.js";
import { order } from "./patterns/order.js";
import { crud, data, review } from "./patterns/records.js";
import { followSections, landing, partSections, sectionsPage } from "./patterns/sections.js";

export {
  followSections,
  isOwnSection,
  LANDING_SECTIONS,
  linkedSections,
  partSections,
  readSections,
} from "./patterns/sections.js";

/** Every page pattern, by kind. TypeScript insists on one entry per kind of the IR. */
export const PAGE_PATTERNS: { [K in PatternKind]: PagePattern<K> } = {
  crud,
  landing,
  sections: sectionsPage,
  dashboard,
  settings,
  onboarding,
  users,
  data,
  review,
  calendar,
  calculator,
  articles,
  custom,
  legal,
  order,
};

export const PATTERN_KINDS = Object.keys(PAGE_PATTERNS) as PatternKind[];

/** A page's pattern with what is known about it (the lookup TypeScript cannot type). */
export function patternInfo(page: PageIR) {
  const info = PAGE_PATTERNS[page.pattern.kind] as unknown as PagePattern<"crud">;
  const pattern = page.pattern as PatternOf<"crud">;
  // The page's parts add to what its kind brings: their records, their forms and their texts.
  const parts = partSections(page);
  const shown = parts.flatMap((s) => (s.model ? [s.model] : []));
  return {
    models: () => [...info.models(pattern), ...shown],
    reads: () => [...(info.reads ?? info.models)(pattern), ...shown],
    manages: () => info.manages?.(pattern),
    icon: info.icon,
    inMenu: info.inMenu,
    access: info.access,
    routes: (route: string) => info.routes?.(route, pattern) ?? [],
    parts: (): Record<string, string> => ({
      ...info.parts?.(pattern),
      ...Object.fromEntries(parts.map((s) => [s.name, s.kind])),
      // A record page's contact block: its heading, text, button and thanks (marketplace.md §2.4).
      ...(page.contact ? { contact: "contactBlock" } : {}),
    }),
    queries: () => info.queries?.(pattern) ?? [],
    forms: () => [
      ...(info.forms?.(pattern) ?? []),
      ...parts.flatMap((s) => (s.form ? [s.form] : [])),
      // A record page's contact block keeps a copy of what a visitor sends.
      ...(page.contact?.keep ? [page.contact.keep] : []),
    ],
    follow: (spec: YamlEditor, effect: Effect, ir: SpecIR) => {
      const own = info.follow?.(spec, page as PageIR & { pattern: PatternOf<"crud"> }, effect, ir);
      if (own && "refusal" in own) return own;
      const parts = followSections(spec, page, effect);
      if (parts && "refusal" in parts) return parts;
      if (own && parts) return { note: `${own.note}; ${parts.note}` };
      return own ?? parts;
    },
  };
}

/** The model a crud page manages; other pages have none. */
export function pageModel(page: PageIR): string | undefined {
  return patternInfo(page).manages();
}

/** Every model a page shows: a crud page's, a landing page's records, a dashboard's tiles. */
export function pageModels(page: PageIR): string[] {
  return [...new Set(patternInfo(page).models())];
}
