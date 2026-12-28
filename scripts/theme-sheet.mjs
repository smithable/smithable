// The theme sheet: every theme on the same pages of a real app, so themes are judged side by
// side (by a person or a vision model) on what the kit draws, not on a thumbnail. Makes a booking
// app once, adds the field types the starter lacks so the form shows every control, then for each
// theme applies it through the operation layer and screenshots the landing page, a list, a form
// and a dialog in light and dark, laid out on one page per theme.
// Run after `pnpm build`: `node scripts/theme-sheet.mjs [preset | themes/<name>.yml …] [--out <dir>]`.
// Without themes it shoots the four presets. Use --all for every built-in theme. Not part of `check`.
// `--2x` takes a theme's sheet at double sharpness, as <theme>@2x.png, for a round for review.
// `--options --out <new folder>` checks the full registry (scripts/option-sheet.mjs).
// `--looks` shoots the looks' sheet instead (scripts/look-sheet.mjs): every named field look of the
// registry on the product starter, desktop and phone, light and dark; `--glass` the glass sheet:
// each header and cards look, and a glass theme before and after its edge and shadow.
import { mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import {
  INK_WASH_GREYSCALE_CUTOFF,
  inkWashTreatment,
} from "../packages/cli/dist/picture-recolour.js";
import { loadSpec } from "../packages/cli/dist/validate.js";
import { resolveLook, themeNames } from "../packages/core/dist/index.js";
import { newApp, op, open as openUrl, serveDev, signIn } from "./dev-app.mjs";
import { checkAdminHeading, checkContactForm, checkRenderedFonts } from "./theme-form-checks.mjs";
import { walkGuard } from "./walk-guard.mjs";

// One heavy job at a time on this machine (T2027).
walkGuard();

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    all: { type: "boolean" },
    looks: { type: "boolean" },
    options: { type: "boolean" },
    glass: { type: "boolean" },
    "2x": { type: "boolean", default: false },
    out: { type: "string" },
    port: { type: "string", default: process.env.THEME_SHEET_PORT ?? "8402" },
  },
});
if (opts.all && positionals.length) throw new Error("Use --all or name the themes to render.");
const themes = opts.all
  ? themeNames()
  : positionals.length
    ? positionals
    : ["modern", "minimal", "playful", "corporate"];
const scale = opts["2x"] ? 2 : 1;
if (opts["2x"] && (opts.options || opts.looks || opts.glass))
  throw new Error("--2x goes with the themes' own sheets only.");
if (opts["2x"] && !opts.out)
  throw new Error("--2x takes a round for review: name its folder with --out.");
const port = Number(opts.port);
const base = `http://localhost:${port}`;
if (opts.options) {
  if (opts.all || opts.looks || opts.glass || positionals.length || !opts.out)
    throw new Error("Use --options with an explicit --out folder and no other sheets.");
  const { optionSheet } = await import("./option-sheet.mjs");
  await optionSheet({ out: opts.out, port });
  process.exit(0);
}
opts.out ??= "/mnt/c/Users/johan/Pictures/claude/themes";
if (opts.looks) {
  const { lookSheet } = await import("./look-sheet.mjs");
  await lookSheet({ out: opts.out, port });
  process.exit(0);
}
if (opts.glass) {
  const { glassSheet } = await import("./look-sheet.mjs");
  await glassSheet({ out: opts.out, port });
  process.exit(0);
}

const dir = newApp("booking", "theme-sheet");
console.log(`made the sheet app in ${dir}`);
// The controls the booking starter has no field for.
op(dir, "addField", "ClassType", "price", "money");
op(dir, "addField", "ClassType", "dropIn", "bool");
op(dir, "addField", "ClassType", "website", "url");
op(dir, "addField", "ClassType", "contact", "email");

/**
 * The dev server is started anew for each theme: a running server keeps serving the stylesheet
 * and font it loaded first.
 */
const serve = () => serveDev(dir, port);
const open = (page, path) => openUrl(page, `${base}${path}`);

// The shots on a sheet: [label, path, what to do before the picture, full page]. A dialog shot
// waits for its dialog; a hover shot shows the element in its own hue, a step lighter or darker.
const SHOTS = [
  ["Landing page", "/", null, true],
  // The sessions: a table (the class types are cards since look-gap step 1).
  ["List", "/sessions", null, false],
  [
    "Hover, the new button",
    "/sessions",
    (page) => page.getByRole("link", { name: /^New/ }).first().hover(),
    false,
  ],
  ["Hover, a row", "/sessions", (page) => page.getByRole("row").nth(1).hover(), false],
  ["Form", "/class-types/new", null, true],
  [
    "Dialog",
    "/class-types/1",
    (page) =>
      page
        .getByRole("button", { name: /^Delete/ })
        .first()
        .click(),
    false,
  ],
];

mkdirSync(opts.out, { recursive: true });
const browser = await chromium.launch();
try {
  for (const theme of themes) {
    const name = theme.endsWith(".yml") ? basename(theme, ".yml") : theme;
    if (theme.endsWith(".yml")) op(dir, "addTheme", name, "--text", `@${resolve(theme)}`, "--use");
    else op(dir, "setTheme", "--preset", name);
    const project = loadSpec(dir, { out: () => {}, err: (text) => process.stderr.write(text) });
    if (!project.ux) throw new Error(`Could not read the applied look for ${name}.`);
    const { primary, chromaText, treatment } = inkWashTreatment(
      resolveLook(project.ux, project.themes).tokens.light.primary,
    );
    const measurement = `Light primary ${primary} · OKLCH chroma ${chromaText} · Ink wash ${treatment} (greyscale cutoff ${INK_WASH_GREYSCALE_CUTOFF}, inclusive)`;
    const stop = await serve();
    let context;
    try {
      context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: scale,
      });
      const page = await context.newPage();
      // Signed in as an admin, so the list, form and dialog are open to the camera.
      await signIn(page, base, "admin");
      const shots = [];
      for (const colorScheme of ["light", "dark"]) {
        await page.emulateMedia({ colorScheme });
        for (const [label, path, act, fullPage] of SHOTS) {
          await open(page, path);
          await page.evaluate(() => document.fonts.ready);
          if (label === "Landing page") {
            await checkContactForm(page);
            await checkRenderedFonts(page);
          }
          if (label === "List") await checkAdminHeading(page);
          // A click before a freshly started dev server's page is ready does nothing: try again.
          if (act && !label.startsWith("Dialog")) {
            await act(page);
            await page.waitForTimeout(300);
          }
          for (let attempt = 1; act && label.startsWith("Dialog"); attempt++) {
            await act(page);
            try {
              await page
                .getByRole("alertdialog")
                .or(page.getByRole("dialog"))
                .first()
                .waitFor({ timeout: 5000 });
              await page.waitForTimeout(300);
              break;
            } catch (error) {
              if (attempt === 3) throw error;
              await open(page, path);
            }
          }
          const png = await page.screenshot({ fullPage, animations: "disabled" });
          shots.push({
            label: `${label}, ${colorScheme}`,
            src: `data:image/png;base64,${png.toString("base64")}`,
          });
        }
      }
      // One page per theme: light on the left, dark on the right, the four shots down each.
      const html = `<!doctype html><meta charset="utf-8"><style>
      body { margin: 0; padding: 24px; background: #888; font: 600 20px system-ui, sans-serif; color: #111; }
      h1 { margin: 0 0 16px; font-size: 32px; }
      p { margin: 0 0 24px; }
      main { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; align-items: start; }
      figure { margin: 0 0 24px; } figcaption { margin-bottom: 6px; }
      img { width: 100%; display: block; box-shadow: 0 2px 8px #0005; }
    </style><h1></h1><p>${measurement}</p><main>${[0, 1]
      .map(
        (half) =>
          `<div>${shots
            .slice(half * SHOTS.length, (half + 1) * SHOTS.length)
            .map((s) => `<figure><figcaption>${s.label}</figcaption><img src="${s.src}"></figure>`)
            .join("")}</div>`,
      )
      .join("")}</main>`;
      const sheet = await browser.newPage({
        viewport: { width: 2600, height: 1200 },
        deviceScaleFactor: scale,
      });
      await sheet.setContent(html);
      await sheet.locator("h1").evaluate((heading, title) => {
        heading.textContent = title;
      }, name);
      const file = join(opts.out, `${name}${opts["2x"] ? "@2x" : ""}.png`);
      await sheet.screenshot({ path: file, fullPage: true });
      await sheet.close();
      console.log(file);
      console.log(measurement);
    } finally {
      await context?.close();
      stop();
    }
  }
} finally {
  await browser.close();
}
// The app stays for a look: `pnpm exec vite dev` in it shows the last theme.
