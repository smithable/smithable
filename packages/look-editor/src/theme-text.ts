// A theme as the file a project writes (docs/spec/v0.1.md, Themes), and one field of it changed.
// The lab's controls and its text view both edit this text: it is what Save writes.
import {
  DEFAULT_STYLE,
  deriveTokens,
  hexOf,
  SHADOWS,
  type ThemeIR,
  TOKEN_NAMES,
  type Tokens,
} from "@smithable/core";
import { parseDocument, stringify } from "yaml";

/** The colors a theme gives in each mode; the parser derives the rest from them. */
const GIVEN = ["background", "foreground", "card", "primary", "muted", "border", "accent"] as const;
const GROUPS = ["headings", "labels", "surfaces", "buttons", "pictures", "tables"] as const;

/** A built-in theme as a file, to start from: what makes it, the defaults left out. */
export function themeText(theme: ThemeIR): string {
  const shadow = Object.entries(SHADOWS).find(([, css]) => css === theme.shadow)?.[0] ?? "none";
  // Labels left unsaid follow the headings (their case; wide tracking with capitals), so that
  // is the default they are compared with, not the modern shape's.
  const labelsDefault = {
    case: theme.style.headings.case,
    tracking: theme.style.headings.case === "upper" ? "wide" : "normal",
  };
  const changed = (group: (typeof GROUPS)[number]) =>
    Object.fromEntries(
      Object.entries(theme.style[group]).filter(
        ([key, value]) =>
          ((group === "labels" ? labelsDefault : DEFAULT_STYLE[group]) as Record<string, unknown>)[
            key
          ] !== value,
      ),
    );
  const colors = (mode: "light" | "dark") => {
    // Compare in the parser's hex representation. Keep effective exceptions, while colours
    // that already derive correctly continue to follow primary/background edits.
    const given = Object.fromEntries(
      GIVEN.map((token) => [token, hexOf(theme[mode][token])]),
    ) as Pick<Tokens, (typeof GIVEN)[number]> & Partial<Tokens>;
    for (const token of TOKEN_NAMES)
      if (hexOf(deriveTokens(given, mode)[token]) !== hexOf(theme[mode][token]))
        given[token] = hexOf(theme[mode][token]);
    return given;
  };
  return stringify({
    smithableTheme: 0.1,
    name: theme.name,
    ...(theme.defaults ? { defaults: theme.defaults } : {}),
    fonts: {
      body: theme.font,
      ...(theme.style.headingFont ? { heading: theme.style.headingFont } : {}),
      ...(theme.style.labelsFont ? { labels: theme.style.labelsFont } : {}),
      ...(theme.style.brandFont ? { brand: theme.style.brandFont } : {}),
      ...(theme.style.cardsFont ? { cards: theme.style.cardsFont } : {}),
    },
    radius: theme.radius,
    shadow,
    density: theme.density,
    motion: theme.motion,
    ...(theme.style.texture !== DEFAULT_STYLE.texture ? { texture: theme.style.texture } : {}),
    chroma: theme.chroma,
    ...(theme.modes !== "both" ? { modes: theme.modes } : {}),
    ...Object.fromEntries(
      GROUPS.map((group) => [group, changed(group)] as const).filter(
        ([, v]) => Object.keys(v).length,
      ),
    ),
    ...(theme.modes !== "dark" ? { light: colors("light") } : {}),
    ...(theme.modes !== "light" ? { dark: colors("dark") } : {}),
  });
}

/** The text with one field set; the body font where the file names it (`font` or `fonts.body`). */
/** A field's value as the file has it (the body font under font or fonts.body); undefined when absent. */
export function getField(text: string, path: (string | number)[]): unknown {
  const doc = parseDocument(text);
  const at = path.join(".") === "fonts.body" && doc.has("font") ? ["font"] : path;
  return doc.getIn(at);
}

export function setField(text: string, path: (string | number)[], value: unknown): string {
  const doc = parseDocument(text);
  const at = path.join(".") === "fonts.body" && doc.has("font") ? ["font"] : path;
  if (value === undefined) doc.deleteIn(at);
  else doc.setIn(at, value);
  return String(doc);
}

/** Remove optional authored colours explicitly; keep the three required palette anchors. */
export function resetColors(text: string, mode: "light" | "dark"): string {
  const doc = parseDocument(text);
  for (const token of TOKEN_NAMES)
    if (!["background", "foreground", "primary"].includes(token)) doc.deleteIn([mode, token]);
  return String(doc);
}
