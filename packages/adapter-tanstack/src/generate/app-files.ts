// The app's own files beside its code: its package, lock and app module, and its tile.
import { appInitials, emptyUx, hexOf, kebab, resolveLook, type SpecIR } from "@smithable/core";
import { iconsModule } from "../icons.js";
import { type GenerateOptions, HEADER, literal } from "../shared.js";
import { STACK_INSTALL_INPUTS, STACK_PROFILE } from "../stack.js";
import { STACK_PINS_HASH } from "../stack-pins.js";

/** The app's name as a package, an image and a volume are named: letters, digits and hyphens. */
export const appSlug = (ir: SpecIR) => kebab(ir.app.name.replace(/[^A-Za-z0-9 -]/g, "")) || "app";
export function packageJson(ir: SpecIR, packages: Record<string, string> = {}): string {
  const pkg = {
    name: appSlug(ir),
    private: true,
    type: "module",
    packageManager: STACK_INSTALL_INPUTS.packageManager,
    imports: { "#/*": "./src/*" },
    scripts: {
      dev: "vite dev --port 3000",
      build: "vite build",
      start: "node server.mjs",
      typecheck: "tsc",
      test: "vitest run",
      "test:smoke": "playwright test",
      routes: "tsr generate",
      "db:generate": "drizzle-kit generate",
      "db:seed": "tsx src/db/seed.ts",
      "db:studio": "drizzle-kit studio",
    },
    // The same for every app of a stack profile, whatever the app uses (sign-in, a Markdown
    // field, its theme's font): a change to the app then never changes what must be installed,
    // so nothing has to be fetched for it (a hosted workspace has no way to). What an app does
    // not import is not in its build. Only the owner's own packages (setPackage) differ.
    dependencies: Object.fromEntries(
      Object.entries({
        ...STACK_INSTALL_INPUTS.dependencies,
        ...STACK_INSTALL_INPUTS.fonts,
        ...STACK_INSTALL_INPUTS.markdown,
        ...packages,
      }).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    ),
    devDependencies: STACK_INSTALL_INPUTS.devDependencies,
  };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

export function smithableLock(ir: SpecIR, options: GenerateOptions): string {
  const lock = {
    smithable: options.smithableVersion,
    ...(options.kitRevision ? { kitRevision: options.kitRevision } : {}),
    spec: ir.specVersion,
    adapter: "tanstack",
    stackProfile: STACK_PROFILE.id,
    stackPinsHash: STACK_PINS_HASH,
  };
  return `${JSON.stringify(lock, null, 2)}\n`;
}

export function appModule(ir: SpecIR): string {
  const app = {
    name: ir.app.name,
    currency: ir.app.currency ?? "EUR",
    ...(ir.app.timezone ? { timeZone: ir.app.timezone } : {}),
  };
  return `${HEADER}import type { AppUi } from "#/kit/model";

export const app: AppUi = ${literal(app)};
`;
}

/**
 * The app's tile (app-logo.md §0): its one or two initials on the theme's light-mode primary, a
 * fifth of the side round at the corners. One palette for both modes: a favicon cannot follow the
 * mode a visitor picks inside the app. Its letters take their direction from themselves, so two
 * right-to-left initials stand in their own order; a name with no letter gives the tile alone.
 */
export function favicon(
  ir: SpecIR,
  options: Pick<GenerateOptions, "ux" | "themes" | "content">,
): string {
  const { light } = resolveLook(options.ux ?? emptyUx(), options.themes).tokens;
  const letters = appInitials(ir.app.name, options.content?.initials).replace(
    /[&<>]/g,
    (c) => `&#${c.charCodeAt(0)};`,
  );
  const two = [...letters.matchAll(/[\p{L}\p{N}]\p{M}*/gu)].length > 1;
  const text = letters
    ? `\n  <text x="16" y="${two ? 21 : 22}" text-anchor="middle" style="unicode-bidi:plaintext" font-family="system-ui, sans-serif" font-size="${two ? 14 : 18}" font-weight="700" fill="${hexOf(light["primary-foreground"])}">${letters}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">
  <rect width="32" height="32" rx="6.4" fill="${hexOf(light.primary)}"/>${text}
</svg>
`;
}

/** The tile as PNGs for a home screen, in the favicon's colours and initials. */
function appIcons(ir: SpecIR, options: Pick<GenerateOptions, "ux" | "themes" | "content">): string {
  const { light } = resolveLook(options.ux ?? emptyUx(), options.themes).tokens;
  return iconsModule(
    hexOf(light.primary),
    hexOf(light["primary-foreground"]),
    appInitials(ir.app.name, options.content?.initials),
  );
}

export { appIcons };
