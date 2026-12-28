// The app's theme in the ux file (../ux.ts): the built-in themes' names, and a theme's keys read.

import type { ParsedNode } from "yaml";
import { checkKeys, mapEntries, type ParseContext, readString } from "../context.js";
import { plainly, plainMissing } from "../plain.js";
import { didYouMean } from "../suggest.js";
import { FONTS, type ThemeIR, themeNamed, themeNames, withBackground } from "../theme.js";
import { PICKED_THEME_NAMES } from "../theme-picked.js";
import type { UxIR } from "../ux.js";

/** The built-in themes' names: the design delivery's four, then the theme library's nine and the theme lab's three. */
export const THEME_PRESETS = [
  ...PICKED_THEME_NAMES,
  "modern",
  "minimal",
  "playful",
  "corporate",
  "coastal",
  "navy",
  "editorial",
  "woodland",
  "contrast",
  "nordic",
  "pastel",
  "midnight",
  "craft",
  "restaurant",
  "street-food",
  "cafe",
  "warm-service",
  "quiet-workspace",
  "ink-and-brass",
  "workbench",
  "stillwater",
  "brass",
  "paperwork",
  "monochrome",
  "softbox",
  "helpdesk",
] as const;
export type ThemePreset = (typeof THEME_PRESETS)[number];

/**
 * What kind of app it is, for the looks Studio suggests first (theme.area): a closed list, written
 * by a starter or a draft and changed by the owner, never guessed from the app's names. It
 * changes no look by itself.
 */
export const THEME_AREAS = [
  "booking",
  "trades",
  "food",
  "health",
  "services",
  "finance",
  "shop",
  "education",
  "events",
  "community",
  "internal",
  "developer",
  "property",
  "travel",
  "publishing",
  "nonprofit",
  "product",
] as const;
export type ThemeArea = (typeof THEME_AREAS)[number];

/**
 * A theme's keys (preset, brand, density, motion) into `target`: the app's, or a landing page's
 * own. The app's alone may say its area.
 */
export function readTheme(
  ctx: ParseContext,
  value: ParsedNode | null,
  where: string,
  themes: readonly ThemeIR[] | undefined,
  target: Partial<UxIR["theme"]>,
  app = false,
): void {
  let densityGiven = false;
  let motionGiven = false;
  let backgroundAt: ParsedNode | null = null;
  for (const entry of checkKeys(ctx, mapEntries(ctx, value, where) ?? [], where, {
    allowed: ["preset", "brand", "density", "motion", ...(app ? ["area"] : [])],
    later: ["radius", "darkMode"],
  })) {
    if (entry.key === "preset") {
      const preset = readString(ctx, entry.value, `"preset"`);
      const names = themeNames(themes);
      if (preset !== undefined && !names.includes(preset)) {
        ctx.error(
          entry.value,
          "unknown-preset",
          `There is no theme "${preset}".`,
          didYouMean(preset, names) ?? `Available: ${names.join(", ")}.`,
          plainly(plainMissing("theme", preset, names)),
        );
      } else if (preset !== undefined) target.preset = preset;
    } else if (entry.key === "area") {
      const area = readString(ctx, entry.value, `"area"`);
      if ((THEME_AREAS as readonly (string | undefined)[]).includes(area))
        target.area = area as ThemeArea;
      else if (area !== undefined)
        ctx.error(
          entry.value,
          "invalid-value",
          `"area" is one of ${THEME_AREAS.join(", ")}.`,
          didYouMean(area, THEME_AREAS),
        );
    } else if (entry.key === "density") {
      const density = readString(ctx, entry.value, `"density"`);
      densityGiven = true;
      if (density === "comfortable" || density === "standard" || density === "compact")
        target.density = density;
      else if (density !== undefined)
        ctx.error(
          entry.value,
          "invalid-value",
          `"density" must be comfortable, standard or compact.`,
        );
    } else if (entry.key === "motion") {
      const motion = readString(ctx, entry.value, `"motion"`);
      motionGiven = true;
      if (motion === "none" || motion === "subtle" || motion === "lively") target.motion = motion;
      else if (motion !== undefined)
        ctx.error(entry.value, "invalid-value", `"motion" must be none, subtle or lively.`);
    } else {
      for (const brand of checkKeys(ctx, mapEntries(ctx, entry.value, `"brand"`) ?? [], `"brand"`, {
        allowed: ["primary", "background", "font"],
      })) {
        const text = readString(ctx, brand.value, `"${brand.key}"`);
        if (text === undefined) continue;
        if (brand.key === "primary" || brand.key === "background") {
          if (/^#[0-9a-fA-F]{6}$/.test(text)) target[brand.key] = text.toLowerCase();
          else
            ctx.error(
              brand.value,
              "invalid-color",
              `"${brand.key}" must be a color like "#2563eb".`,
            );
          if (brand.key === "background") backgroundAt = brand.value;
        } else if ((FONTS as readonly string[]).includes(text)) {
          target.font = text;
        } else {
          ctx.error(
            brand.value,
            "unknown-font",
            `"${text}" is not one of the available fonts.`,
            didYouMean(text, FONTS) ?? `Available: ${FONTS.join(", ")}.`,
          );
        }
      }
    }
  }
  // A background the theme cannot keep readable (a color too loud for text) is said, not used.
  const theme = themeNamed(target.preset ?? "modern", themes);
  if (target.background && theme && !withBackground(theme, target.background)) {
    ctx.warning(
      backgroundAt,
      "unreadable-background",
      `On the background ${target.background}, the ${theme.name} theme's text would not read; it keeps its own background.`,
    );
    delete target.background;
  }
  // Without a density of its own, a theme's own (corporate is compact).
  const own = target.preset ? themeNamed(target.preset, themes)?.density : undefined;
  if (!densityGiven && own) target.density = own;
  // The same for motion (playful is lively).
  const moves = target.preset ? themeNamed(target.preset, themes)?.motion : undefined;
  if (!motionGiven && moves) target.motion = moves;
}
