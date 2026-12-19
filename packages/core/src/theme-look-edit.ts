// Shared source edits for theme operations and read-only drafts of a validated project IR.
import type { AuthIR } from "./auth.js";
import { YamlEditor } from "./edit.js";
import type { SpecIR } from "./ir.js";
import type { LookReset } from "./look.js";
import { OperationError } from "./operation.js";
import type { ThemeIR } from "./theme.js";
import { validateUx } from "./ux.js";

export interface ThemeSettingsEdit {
  page?: string;
  preset?: string;
  primary?: string;
  background?: string;
  font?: string;
  density?: string;
  motion?: string;
  area?: string;
}
export function writeThemeSettings(
  ux: YamlEditor,
  { page, ...args }: ThemeSettingsEdit,
  ir: SpecIR,
): void {
  if (Object.keys(args).length === 0)
    throw new OperationError(
      "Say what to set: preset, primary, background, font, density, motion or area.",
    );
  // A landing page's own theme lives under the page, with the same keys as the app's.
  if (page !== undefined && ir.pages.find((p) => p.id === page)?.pattern.kind !== "landing")
    throw new OperationError(
      `Only a landing page has a theme of its own; there is no landing page "${page}".`,
    );
  const at = page === undefined ? ["theme"] : ["pages", page, "theme"];
  if (page === undefined && args.density === "none")
    throw new OperationError(
      "The app's density is comfortable, standard or compact; \"none\" returns a landing page's density to the app's.",
    );
  // On a page, "none" returns a key to the app's theme; for the app it removes a brand key.
  // For motion alone, "none" is a value: no motion.
  if (args.preset !== undefined)
    ux.put([...at, "preset"], page && args.preset === "none" ? undefined : args.preset, {
      prune: 0,
    });
  if (args.density !== undefined)
    ux.put([...at, "density"], page && args.density === "none" ? undefined : args.density, {
      prune: 0,
    });
  if (args.motion !== undefined) ux.put([...at, "motion"], args.motion, { prune: 0 });
  if (args.area !== undefined) {
    if (page !== undefined)
      throw new OperationError(
        "The area is the app's: a landing page's theme has none of its own.",
      );
    ux.put(["theme", "area"], args.area === "none" ? undefined : args.area, { prune: 0 });
  }
  for (const key of ["primary", "background", "font"] as const) {
    const value = args[key];
    if (value !== undefined)
      ux.put([...at, "brand", key], value === "none" ? undefined : value, { prune: 0 });
  }
}

export function resetThemeSetting(ux: YamlEditor, { key, page }: LookReset, ir: SpecIR): void {
  if (page !== undefined && ir.pages.find((p) => p.id === page)?.pattern.kind !== "landing")
    throw new OperationError(
      `Only a landing page has a theme of its own; there is no landing page "${page}".`,
    );
  const at = page === undefined ? [] : ["pages", page];
  ux.put(
    [...at, "theme", ...(["primary", "background", "font"].includes(key) ? ["brand", key] : [key])],
    undefined,
    { prune: 0 },
  );
}

/** Drafts never reparse the plugin-owned spec grammar or execute plugins. The host supplies
 * its already validated IR. Only UX theme selection/resets are staged; all persisted changes
 * still go through the complete canonical operation validation and checkpoint pipeline. */
export function stageThemeSelection(
  project: {
    ir: SpecIR;
    uxText: string;
    themes: ThemeIR[];
    auth?: AuthIR;
    sectionImages?: Record<string, string[]>;
  },
  /** The settings tried on (Look tries a font or a density as it does a preset), then the resets. */
  { resets, ...settings }: ThemeSettingsEdit & { resets?: LookReset[] },
) {
  const read = (text: string) => {
    const result = validateUx(
      { path: "smithable.ux.yml", text },
      project.ir,
      project.themes,
      project.auth,
      project.sectionImages,
    );
    if (!result.ux) throw new OperationError(result.diagnostics.map((d) => d.message).join("\n"));
    return result.ux;
  };
  read(project.uxText);
  const editor = new YamlEditor(project.uxText);
  for (const reset of resets ?? []) resetThemeSetting(editor, reset, project.ir);
  const { page, ...set } = settings;
  if (Object.values(set).some((value) => value !== undefined))
    writeThemeSettings(editor, { ...set, ...(page ? { page } : {}) }, project.ir);
  return { uxText: editor.text, ux: read(editor.text) };
}
