// The ux file's theme operations (../ux-operations.ts): setting the app's or a landing page's
// theme, resetting one of its keys, and applying or adding a theme.

import { formatDiagnostic } from "../../diagnostics.js";
import { LOOK_KEYS, type LookKey, type LookReset, sameLookTheme } from "../../look.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { called } from "../../plain.js";
import { parseTheme } from "../../theme.js";
import { resetThemeSetting, writeThemeSettings } from "../../theme-look-edit.js";
import { FONTS, THEME_AREAS, THEME_PRESETS } from "../../ux.js";

export const setTheme: Operation<{
  preset?: string;
  primary?: string;
  background?: string;
  font?: string;
  density?: string;
  motion?: string;
  area?: string;
  page?: string;
}> = {
  name: "setTheme",
  sets: [
    "smithable.ux.yml:theme.preset",
    "smithable.ux.yml:theme.motion",
    "smithable.ux.yml:theme.density",
    "smithable.ux.yml:theme.brand.primary",
    "smithable.ux.yml:theme.brand.background",
    "smithable.ux.yml:theme.brand.font",
    "smithable.ux.yml:theme.area",
    "smithable.ux.yml:pages.*.theme.preset",
    "smithable.ux.yml:pages.*.theme.motion",
    "smithable.ux.yml:pages.*.theme.density",
    "smithable.ux.yml:pages.*.theme.brand",
  ],
  summary:
    'Choose the theme preset, primary (brand) color, background color, font, density or motion. The color argument is primary (a hex color). Use preset for a named theme ("none" removes a color or the font; for motion it means no motion).',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      preset: {
        type: "string",
        description: `A built-in theme (${THEME_PRESETS.join(", ")}) or one of the project's themes/<name>.yml.`,
      },
      primary: { type: "string", description: 'A color like "#2563eb", or "none".' },
      background: {
        type: "string",
        description:
          'A background color like "#f5efe6" (a wash in light and dark mode), or "none".',
      },
      font: { type: "string", description: `${FONTS.join(", ")}, or "none".` },
      density: {
        type: "string",
        enum: ["comfortable", "standard", "compact", "none"],
        description:
          'How much space the lists and forms take; on a page, "none" returns to the app\'s.',
      },
      motion: {
        type: "string",
        enum: ["none", "subtle", "lively"],
        description:
          "How much the app moves. subtle: a field's rays sway and nothing enters on scroll (use it for moving light with still cards); lively adds the entrances. A visitor's reduced-motion setting always wins.",
      },
      area: {
        type: "string",
        enum: [...THEME_AREAS, "none"],
        description:
          "What kind of app it is, for the two looks Studio suggests first; it changes no look by itself. The app's only.",
      },
      page: refTo(
        { ref: "page", label: "Landing page" },
        { description: "A landing page given its own theme; without it, the app's theme." },
      ),
    },
  },
  positional: [],
  // "Use the corporate theme", "Set the look: primary color #1d4ed8, compact density".
  describe: ({ page, ...args }) => {
    const { preset, ...rest } = args as Record<string, unknown>;
    const where = page ? ` on the ${page} page` : "";
    const WORDS: Record<string, string> = {
      primary: "primary color",
      background: "background",
      area: "looks suggested for",
    };
    const others = Object.entries(rest).map(([k, v]) =>
      k === "motion" && v === "none"
        ? "no motion"
        : k === "density" || k === "font" || k === "motion"
          ? `${v} ${k}`
          : `${WORDS[k] ?? k} ${v}`,
    );
    const named = String(preset);
    const theme =
      preset === undefined
        ? ""
        : `Use the ${named.charAt(0).toUpperCase()}${named.slice(1)} theme${where}`;
    if (!others.length) return theme || `Set the look${where}`;
    return theme
      ? `${theme}, with ${others.join(", ")}`
      : `Set the look${where}: ${others.join(", ")}`;
  },
  destructive: () => false,
  apply({ ux }, args, ir) {
    writeThemeSettings(ux, args, ir);
    return [];
  },
};

/** Explicit reset, including density/motion where "none" already has another meaning. */
export const resetThemeOverride: Operation<{ key: LookKey; page?: string }> = {
  name: "resetThemeOverride",
  summary: "Remove one authored theme override so it inherits again.",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["key"],
    properties: {
      key: { type: "string", enum: LOOK_KEYS },
      page: refTo({ ref: "page", label: "Landing page" }),
    },
  },
  positional: ["key"],
  describe: ({ key, page }) => `Reset ${key} to inherited${page ? ` on ${page}` : ""}`,
  destructive: () => false,
  apply({ ux }, args, ir) {
    resetThemeSetting(ux, args, ir);
    return [];
  },
};

export type ApplyThemeArgs = {
  name: string;
  text: string;
  mode: "create" | "update" | "select";
  page?: string;
  resets?: LookReset[];
  /** The font, density and brand color chosen with the theme, kept in the same change (T4161). */
  settings?: { font?: string; density?: string; primary?: string };
};

// The host's precondition (the source revision the draft was opened on) and its request id are
// not arguments of the operation: the host passes them beside it (the CLI's OpFlags), so they
// stay out of the operation log, the Smithable-Op trailer and a redo's record.
export const applyTheme: Operation<ApplyThemeArgs> = {
  name: "applyTheme",
  summary:
    "Create or update a project theme and select it, with requested override resets, as one change. Built-ins must be forked under a new name.",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["name", "text", "mode"],
    properties: {
      name: { type: "string", pattern: "^[a-z][a-z0-9-]{0,63}$" },
      settings: {
        type: "object",
        additionalProperties: false,
        properties: {
          font: { type: "string" },
          density: { type: "string", enum: ["comfortable", "standard", "compact"] },
          primary: { type: "string" },
        },
      },
      text: { type: "string" },
      mode: { type: "string", enum: ["create", "update", "select"] },
      page: refTo({ ref: "page", label: "Landing page" }),
      resets: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["key"],
          properties: {
            key: { type: "string", enum: LOOK_KEYS.filter((key) => key !== "preset") },
            page: { type: "string" },
          },
        },
      },
    },
  },
  positional: ["name"],
  describe: ({ name, mode, page }) =>
    `${mode === "update" ? "Update" : mode === "select" ? "Select" : "Create"} theme ${name} and use it${page ? ` on ${page}` : ""}`,
  destructive: () => false,
  apply(editors, args, ir) {
    const { name, text, mode, page, resets = [], settings } = args;
    if (text.length > 262144 || resets.length > 16)
      throw new OperationError(
        "A theme apply accepts at most 256 KiB of text and 16 override resets.",
      );
    if (mode !== "select" && THEME_PRESETS.includes(name as never))
      throw new OperationError(
        `The built-in theme "${name}" is immutable. Fork it under a new name.`,
        {
          plain: `${called(name)} is a theme that comes with Smithable and stays as it is. Choose another name for yours.`,
        },
      );
    const parsed = parseTheme({ path: `themes/${name}.yml`, text });
    if (!parsed.theme)
      throw new OperationError(
        `The theme is refused:\n${parsed.diagnostics.map(formatDiagnostic).join("\n")}`,
      );
    if (parsed.theme.name !== name)
      throw new OperationError(
        `The file says "name: ${parsed.theme.name}"; use that name or rename the draft.`,
      );
    if (mode === "select") {
      const saved = editors.themes.get?.(name);
      if (!saved || !sameLookTheme(saved, parsed.theme))
        throw new OperationError(
          "This draft differs from the saved theme; update a project theme or create a copy.",
        );
    }
    if (mode === "create" && editors.themes.names.includes(name))
      throw new OperationError(
        `There is already a theme "${name}"; update it or choose a new name.`,
        {
          plain: `There is already a theme called ${called(name)}. Update it or choose another name.`,
        },
      );
    if (
      mode === "update" &&
      (!editors.themes.projectNames?.includes(name) || !editors.themes.update)
    )
      throw new OperationError(`There is no project theme "${name}" to update.`, {
        plain: `There is no theme of your own called ${called(name)} to update. Save it as a new one.`,
      });
    // Validate every scope before any host file is changed. Only explicitly requested resets go.
    for (const reset of resets) resetThemeOverride.apply(editors, reset, ir);
    setTheme.apply(editors, { preset: name, ...(page ? { page } : {}) }, ir);
    // The settings are the app's, never one page's: the theme may be chosen for a page alone.
    if (settings && Object.keys(settings).length) setTheme.apply(editors, { ...settings }, ir);
    const source = text.endsWith("\n") ? text : `${text}\n`;
    if (mode === "create") editors.themes.add(parsed.theme, source);
    else if (mode === "update") editors.themes.update?.(parsed.theme, source);
    return [];
  },
};

export const addTheme: Operation<{ name: string; text: string; use?: boolean }> = {
  name: "addTheme",
  summary: "Add a theme of the project's own (themes/<name>.yml), and use it with --use.",
  schema: {
    type: "object",
    required: ["name", "text"],
    additionalProperties: false,
    properties: {
      name: { type: "string", description: 'The theme\'s name, kebab-case, like "forest".' },
      text: {
        type: "string",
        description:
          "The theme file's text: smithableTheme: 0.1, a font, at least three colors per mode (see the spec, Themes). On the command line, --text @path reads a file.",
      },
      use: { type: "boolean", description: "Also make it the app's theme." },
    },
  },
  positional: ["name"],
  describe: ({ name, use }) => `Add theme ${name}${use ? " and use it" : ""}`,
  destructive: () => false,
  apply(editors, { name, text, use }) {
    const path = `themes/${name}.yml`;
    const parsed = parseTheme({ path, text });
    if (!parsed.theme)
      throw new OperationError(
        `The theme is refused:\n${parsed.diagnostics.map((d) => `  ${formatDiagnostic(d)}`).join("\n")}`,
      );
    if (parsed.theme.name !== name)
      throw new OperationError(
        `The file says "name: ${parsed.theme.name}": add it as that, or change the name in the file.`,
      );
    if (editors.themes.names.includes(name))
      throw new OperationError(
        `There is already a theme "${name}"${THEME_PRESETS.includes(name as never) ? ", built in" : ` (${path})`}: choose another name.`,
        { plain: `There is already a theme called ${called(name)}. Choose another name.` },
      );
    editors.themes.add(parsed.theme, text.endsWith("\n") ? text : `${text}\n`);
    if (use) editors.ux.put(["theme", "preset"], name, { prune: 0 });
    return [];
  },
};
