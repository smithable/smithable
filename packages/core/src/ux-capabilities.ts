// Bounded presentation capabilities shared by operation schemas and contextual editors.
// Keep this module free of registry/parser imports: themes may consult it during initialization.
import { CARDS_LOOKS, HEADER_MATERIALS } from "./look-plugins.js";

export const NAVIGATIONS = ["sidebar", "topbar", "topbar-centered"] as const;
export const CHROMES = ["light", "dark"] as const;
/**
 * Where the menu's links sit (T4299): the context's own (auto, explicit, above anything inherited),
 * a bar across the top, a sidebar, or not drawn (the bar or sidebar and the account stay).
 */
export const MENU_PLACEMENTS = ["auto", "top", "side", "none"] as const;
/** The menu's background: as the header, the page's plain surface, a soft tint of it, or inverse. */
export const MENU_TONES = ["match", "plain", "soft", "contrast"] as const;
export const ACTIVES = ["filled", "subtle", "underline"] as const;
export const LANDING_WIDTHS = ["contained", "wide", "full"] as const;
export const HEADER_LOOKS: Record<string, readonly string[]> = {
  position: ["sticky", "scrolling"],
  over: ["none", "hero"],
  // Scroll: past the first screen's top the bar draws in to a smaller card, in the same space.
  compact: ["none", "scroll"],
  // Its material (look-plugins.ts): its own surface (none), a bar of glass the page shows
  // through, across the top (translucent, translucent-own) or inset from the edges, rounded
  // (floating-glass), or an opaque one (own-design, seamless-line, flat-tint, flat-contrast).
  look: HEADER_MATERIALS,
};

export interface UxCapability {
  label: string;
  operation: string;
  argument: string;
  scope: "app" | "page";
  kinds?: readonly string[];
  values: readonly string[];
  reset: string;
  fallback: string;
  path: readonly string[];
  rawPath: readonly string[];
  fixed?: Readonly<Record<string, string>>;
  requires?: "picture" | "thread" | "filters" | "capacity";
  structural: boolean;
  themeDefault: boolean;
}

export const UX_CAPABILITIES = {
  navigation: {
    label: "Menu layout",
    operation: "setMenuLayout",
    argument: "navigation",
    scope: "app",
    values: NAVIGATIONS,
    reset: "inherit",
    fallback: "sidebar",
    path: ["navigation"],
    rawPath: ["navigation"],
    structural: true,
    themeDefault: true,
  },
  chrome: {
    label: "Menu surface",
    operation: "setChrome",
    argument: "chrome",
    scope: "app",
    values: CHROMES,
    reset: "inherit",
    fallback: "theme",
    path: ["chrome"],
    rawPath: ["chrome"],
    structural: false,
    themeDefault: true,
  },
  menuActive: {
    label: "Active menu item",
    operation: "setMenuActive",
    argument: "active",
    scope: "app",
    values: ACTIVES,
    reset: "inherit",
    fallback: "auto",
    path: ["menuActive"],
    rawPath: ["menuActive"],
    structural: true,
    themeDefault: true,
  },
  menuPlacement: {
    label: "Menu placement",
    operation: "setMenuPlacement",
    argument: "placement",
    scope: "app",
    values: MENU_PLACEMENTS,
    reset: "inherit",
    fallback: "auto",
    path: ["menu", "placement"],
    rawPath: ["menu", "placement"],
    structural: true,
    themeDefault: true,
  },
  menuTone: {
    label: "Menu background",
    operation: "setMenuTone",
    argument: "tone",
    scope: "app",
    values: MENU_TONES,
    reset: "inherit",
    fallback: "match",
    path: ["menu", "tone"],
    rawPath: ["menu", "tone"],
    structural: false,
    themeDefault: true,
  },
  pageMenuPlacement: {
    label: "Menu placement",
    operation: "setMenuPlacement",
    argument: "placement",
    scope: "page",
    values: MENU_PLACEMENTS,
    reset: "inherit",
    fallback: "auto",
    path: ["menu", "placement"],
    rawPath: ["menu", "placement"],
    structural: true,
    themeDefault: false,
  },
  pageMenuTone: {
    label: "Menu background",
    operation: "setMenuTone",
    argument: "tone",
    scope: "page",
    values: MENU_TONES,
    reset: "inherit",
    fallback: "match",
    path: ["menu", "tone"],
    rawPath: ["menu", "tone"],
    structural: false,
    themeDefault: false,
  },
  width: {
    label: "Page width",
    operation: "setLandingWidth",
    argument: "width",
    scope: "page",
    kinds: ["landing"],
    values: LANDING_WIDTHS,
    reset: "inherit",
    fallback: "contained",
    path: ["width"],
    rawPath: ["width"],
    structural: true,
    themeDefault: true,
  },
  headerPosition: {
    label: "Header position",
    operation: "setSectionLook",
    argument: "value",
    fixed: { section: "header", key: "position" },
    scope: "page",
    kinds: ["landing"],
    values: HEADER_LOOKS.position ?? [],
    reset: "inherit",
    fallback: "sticky",
    path: ["header", "position"],
    rawPath: ["header", "position"],
    structural: true,
    themeDefault: true,
  },
  headerOver: {
    label: "Header over picture",
    operation: "setSectionLook",
    argument: "value",
    fixed: { section: "header", key: "over" },
    scope: "page",
    kinds: ["landing"],
    values: HEADER_LOOKS.over ?? [],
    reset: "inherit",
    fallback: "none",
    path: ["header", "over"],
    rawPath: ["header", "over"],
    structural: true,
    themeDefault: true,
  },
  headerCompact: {
    label: "Header on scroll",
    operation: "setSectionLook",
    argument: "value",
    fixed: { section: "header", key: "compact" },
    scope: "page",
    kinds: ["landing"],
    values: HEADER_LOOKS.compact ?? [],
    reset: "inherit",
    fallback: "none",
    path: ["header", "compact"],
    rawPath: ["header", "compact"],
    structural: true,
    themeDefault: false,
  },
  pageCards: {
    label: "Cards",
    operation: "setSectionLook",
    argument: "value",
    fixed: { section: "page", key: "cards" },
    scope: "page",
    kinds: ["landing"],
    values: CARDS_LOOKS,
    reset: "inherit",
    fallback: "none",
    path: ["cards"],
    rawPath: ["cards"],
    structural: true,
    themeDefault: false,
  },
  headerLook: {
    label: "Header material",
    operation: "setSectionLook",
    argument: "value",
    fixed: { section: "header", key: "look" },
    scope: "page",
    kinds: ["landing"],
    values: HEADER_LOOKS.look ?? [],
    reset: "inherit",
    fallback: "none",
    path: ["header", "look"],
    rawPath: ["header", "look"],
    structural: true,
    themeDefault: true,
  },
  mark: {
    label: "Record marks",
    operation: "setTableMark",
    argument: "mark",
    scope: "page",
    kinds: ["crud"],
    values: ["initials", "picture", "none"],
    reset: "inherit",
    fallback: "none",
    path: ["mark"],
    rawPath: ["table", "mark"],
    requires: "picture",
    structural: true,
    themeDefault: true,
  },
  rowActions: {
    label: "Row actions",
    operation: "setRowActions",
    argument: "actions",
    scope: "page",
    kinds: ["crud"],
    values: ["below", "menu"],
    reset: "inherit",
    fallback: "below",
    path: ["rowActions"],
    rawPath: ["table", "actions"],
    structural: true,
    themeDefault: true,
  },
  filtersLook: {
    label: "Filter presentation",
    operation: "setFiltersLook",
    argument: "look",
    scope: "page",
    kinds: ["crud", "calendar"],
    values: ["default", "chips"],
    reset: "inherit",
    fallback: "default",
    path: ["filtersLook"],
    rawPath: ["filters", "look"],
    requires: "filters",
    structural: true,
    themeDefault: true,
  },
  calendarView: {
    label: "Calendar view",
    operation: "setCalendarView",
    argument: "view",
    scope: "page",
    kinds: ["calendar"],
    values: ["week", "agenda", "days"],
    reset: "inherit",
    fallback: "week",
    path: ["calendar", "view"],
    rawPath: ["calendar", "view"],
    structural: true,
    themeDefault: true,
  },
  capacityLook: {
    label: "Capacity presentation",
    operation: "setCalendarCapacity",
    argument: "look",
    scope: "page",
    kinds: ["calendar"],
    values: ["number", "pips", "bar"],
    reset: "number",
    fallback: "number",
    path: ["calendar", "capacity", "look"],
    rawPath: ["calendar", "capacity", "look"],
    requires: "capacity",
    structural: true,
    themeDefault: false,
  },
  recordHeader: {
    label: "Record header",
    operation: "setRecordSummary",
    argument: "look",
    fixed: { place: "header" },
    scope: "page",
    kinds: ["crud"],
    values: ["summary", "none"],
    reset: "inherit",
    fallback: "none",
    path: ["recordHeader"],
    rawPath: ["record", "header"],
    structural: true,
    themeDefault: true,
  },
  formAside: {
    label: "Form aside",
    operation: "setRecordSummary",
    argument: "look",
    fixed: { place: "aside" },
    scope: "page",
    kinds: ["crud"],
    values: ["summary", "none"],
    reset: "inherit",
    fallback: "none",
    path: ["formAside"],
    rawPath: ["form", "aside"],
    structural: true,
    themeDefault: true,
  },
  recordPictures: {
    label: "Record pictures",
    operation: "setRecordPictures",
    argument: "look",
    scope: "page",
    kinds: ["crud"],
    values: ["aside", "top", "none"],
    reset: "inherit",
    fallback: "none",
    path: ["recordPictures"],
    rawPath: ["record", "pictures"],
    requires: "picture",
    structural: true,
    themeDefault: true,
  },
  recordFirst: {
    label: "Record opening",
    operation: "setRecordFirst",
    argument: "first",
    scope: "page",
    kinds: ["crud"],
    values: ["form", "thread"],
    reset: "inherit",
    fallback: "form",
    path: ["recordFirst"],
    rawPath: ["record", "first"],
    requires: "thread",
    structural: true,
    themeDefault: true,
  },
  recordList: {
    label: "Related list presentation",
    operation: "setRecordList",
    argument: "look",
    scope: "page",
    kinds: ["crud"],
    values: ["table", "thread", "inline"],
    reset: "table",
    fallback: "table",
    path: ["lists"],
    rawPath: ["record", "lists"],
    structural: true,
    themeDefault: false,
  },
} as const satisfies Record<string, UxCapability>;
export type UxCapabilityId = keyof typeof UX_CAPABILITIES;

export interface UxChoiceContext {
  kind?: string;
  hasPicture?: boolean;
  hasThread?: boolean;
  hasFilters?: boolean;
  hasSummary?: boolean;
  summaryReason?: string;
  headerOverHero?: boolean;
  /** The page is in the public site's frame (a landing or articles page, or frame: site). */
  siteFrame?: boolean;
  /** The header's position, compact and material as they are: for the pairs refused. */
  header?: { position?: string; compact?: string; look?: string };
}
/** Explanations shared by controls and inherited-default compatibility checks. Core validation
 * remains authoritative when an operation applies the requested value. */
/** The header's choices that make the refused pairs, by capability, as the key each sets. */
const HEADER_PAIR_KEYS: Partial<Record<string, "position" | "compact" | "look">> = {
  headerPosition: "position",
  headerCompact: "compact",
  headerLook: "look",
};

export function uxChoiceProblem(
  id: UxCapabilityId,
  value: string,
  context: UxChoiceContext,
): string | undefined {
  const cap: UxCapability = UX_CAPABILITIES[id];
  if (cap.scope === "page" && context.kind && cap.kinds && !cap.kinds.includes(context.kind))
    return `This choice is for ${cap.kinds?.join(" or ")} pages.`;
  if (
    ((id === "mark" && value === "picture") || (id === "recordPictures" && value !== "none")) &&
    !context.hasPicture
  )
    return "This model has no picture field.";
  if (id === "recordFirst" && value === "thread" && !context.hasThread)
    return "Choose a related list as a conversation first.";
  if (id === "filtersLook" && value === "chips" && !context.hasFilters)
    return "This page has no filters.";
  if ((id === "recordHeader" || id === "formAside") && value === "summary" && !context.hasSummary)
    return context.summaryReason ?? "This model has no status, amount or date fields to summarize.";
  if (id === "pageMenuPlacement" && value === "side" && context.siteFrame)
    return "The public site has a top bar: Side is for the workspace.";
  if (id === "headerOver" && value === "hero" && !context.headerOverHero)
    return "A header can float over a cover or photo hero.";
  // The pairs the ux check refuses (readHeaderLook), from either side: only the header's own
  // choices are laid over what it has, so another capability's last key never trips them.
  const key = HEADER_PAIR_KEYS[id];
  if (!key || !context.header) return undefined;
  const h = { ...context.header, [key]: value };
  if ((h.look === "translucent" || h.look === "translucent-own") && h.position === "scrolling")
    return "A translucent header shows the page scrolling under it: keep it sticky.";
  if (h.look === "floating-glass" && h.compact === "scroll")
    return "A floating header is a card already: it does not draw in on scroll.";
  return undefined;
}
