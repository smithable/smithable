// The looks' sheet (docs/design/look-plugins.md §8), run by `node scripts/theme-sheet.mjs --looks`:
// every named field look of the registry on the product starter, each on its plain hero (light
// tone, under the header standing over it, with the untreated section after it in view) and on its
// inverse band (dark tone, between two untreated sections), in light and dark, on a desktop and a
// phone. The cases come from the registry, so a look without a case cannot be. Pictures show the
// still form (animations disabled), as the first paint and reduced motion do.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import {
  builtInThemes,
  CARDS_LOOKS,
  FIELD_LOOKS,
  HEADER_MATERIALS,
} from "../packages/core/dist/index.js";
import { newApp, op, open as openUrl, serveDev } from "./dev-app.mjs";
import { walkGuard } from "./walk-guard.mjs";

const DEVICES = [
  ["desktop", { width: 1280, height: 800 }],
  ["phone", { width: 390, height: 844 }],
];
// Each place a field stands on the product starter's home page: its tone, and the section.
const PLACES = [
  ["hero", "hero"],
  ["inverse band", "handoffView"],
];

export async function lookSheet({ out, port }) {
  // One heavy job at a time on this machine (T2027).
  walkGuard();
  const looks = FIELD_LOOKS.filter((look) => look !== "none");
  if (!looks.length) throw new Error("The registry has no field look.");
  const base = `http://localhost:${port}`;
  const dir = newApp("product", "look-sheet");
  console.log(`made the sheet app in ${dir}`);
  mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const shots = [];
  try {
    for (const look of looks) {
      for (const [, section] of PLACES) op(dir, "setSectionLook", "home", section, "field", look);
      // A running server keeps the stylesheet it loaded first: started anew for each look.
      const stop = await serveDev(dir, port);
      try {
        for (const [device, viewport] of DEVICES) {
          const context = await browser.newContext({ viewport });
          try {
            const page = await context.newPage();
            for (const colorScheme of ["light", "dark"]) {
              await page.emulateMedia({ colorScheme });
              await openUrl(page, `${base}/`);
              await page.evaluate(() => document.fonts.ready);
              for (const [place, section] of PLACES) {
                const box = await sectionBox(page, section);
                // The header and what comes before stay in view at the top of the page.
                const y = place === "hero" ? 0 : Math.max(0, box.top - 160);
                const png = await page.screenshot({
                  fullPage: true,
                  animations: "disabled",
                  clip: { x: 0, y, width: viewport.width, height: box.after + 200 - y },
                });
                shots.push({
                  look,
                  label: `${look}, ${place}, ${device}, ${colorScheme}`,
                  device,
                  src: `data:image/png;base64,${png.toString("base64")}`,
                });
              }
            }
          } finally {
            await context.close();
          }
        }
      } finally {
        stop();
      }
    }
    // One page per look: desktop shots in a row of four, the phone's beside them.
    for (const look of looks) {
      const own = shots.filter((s) => s.look === look);
      const html = `<!doctype html><meta charset="utf-8"><style>
      body { margin: 0; padding: 24px; background: #888; font: 600 20px system-ui, sans-serif; color: #111; }
      h1 { margin: 0 0 16px; font-size: 32px; }
      main { display: grid; grid-template-columns: repeat(4, 1fr); gap: 24px; align-items: start; }
      figure { margin: 0 0 24px; } figcaption { margin-bottom: 6px; }
      img { display: block; box-shadow: 0 2px 8px #0005; }
      .desktop img { width: 100%; } .phone img { width: 60%; }
    </style><h1></h1><main>${own
      .map(
        (s) =>
          `<figure class="${s.device}"><figcaption>${s.label}</figcaption><img src="${s.src}"></figure>`,
      )
      .join("")}</main>`;
      const sheet = await browser.newPage({ viewport: { width: 2600, height: 1200 } });
      await sheet.setContent(html);
      await sheet.locator("h1").evaluate((heading, title) => {
        heading.textContent = title;
      }, `Field look: ${look} (look plugin), on the product starter`);
      const file = join(out, `look-${look}.png`);
      await sheet.screenshot({ path: file, fullPage: true });
      await sheet.close();
      console.log(file);
    }
  } finally {
    await browser.close();
  }
}

/** Where a section starts, and a little into the section after it, in page pixels. */
async function sectionBox(page, section) {
  return page.evaluate((section) => {
    const sections = [...document.querySelectorAll('[data-kit="section"]')];
    const at = sections.findIndex((s) => s.getAttribute("data-section") === section);
    const next = sections[at + 1];
    if (at < 0 || !next) throw new Error(`No section ${section}, or none after it, on the page.`);
    const top = sections[at].getBoundingClientRect().top + window.scrollY;
    const end = next.getBoundingClientRect().top + window.scrollY;
    return { top, after: Math.min(end, document.documentElement.scrollHeight - 200) };
  }, section);
}

/**
 * The glass sheet (look plugins step 2), run by `node scripts/theme-sheet.mjs --glass`: each
 * header look of the registry on the product starter, with the page's cards in each cards look
 * (frosted with translucent, clear with floating-glass), at the top over the hero's field and
 * scrolled so the bar stands over the first cards; and a theme of glass cards (dusk) before and
 * after its new edge and shadow, the before drawn with its old variables put back. Desktop and
 * phone, light and dark.
 */
export async function glassSheet({ out, port }) {
  walkGuard();
  const headers = HEADER_MATERIALS.filter((look) => look !== "none");
  const cards = CARDS_LOOKS.filter((look) => look !== "none");
  if (headers.length !== 2 || cards.length !== 2)
    throw new Error("The sheet pairs two header looks with two cards looks.");
  const base = `http://localhost:${port}`;
  const dir = newApp("product", "glass-sheet");
  console.log(`made the sheet app in ${dir}`);
  mkdirSync(out, { recursive: true });
  // A floating bar is the card a compact one draws in to: the starter's compact header is let go.
  op(dir, "setSectionLook", "home", "header", "compact", "default");
  const dusk = builtInThemes().find((t) => t.name === "dusk");
  if (dusk?.style.surfaces.cards !== "glass") throw new Error("dusk is no theme of glass cards.");
  // Before this step a glass theme's cards took the theme's shadow under a lit top edge, and a
  // border of the page's text at 12% (themes.ts before T3169).
  const before = `:root, :root.dark, .dark { --card-shadow: ${dusk.shadow === "none" ? "" : `${dusk.shadow}, `}inset 0 1px 0 color-mix(in oklab, white 22%, transparent) !important; --card-border-color: color-mix(in oklab, var(--foreground) 12%, transparent) !important; --card-blur: blur(14px) saturate(1.2) !important; }`;
  const configs = [
    ...headers.map((header, i) => ({
      name: `header-${header}`,
      title: `Header look ${header}, the page's cards ${cards[i]} (look plugins bar and glass), on the product starter`,
      set: () => {
        op(dir, "setSectionLook", "home", "header", "look", header);
        op(dir, "setSectionLook", "home", "page", "cards", cards[i]);
      },
      variants: [["", undefined]],
    })),
    {
      name: "theme-dusk-before-after",
      title: "A theme of glass cards (dusk), before and after the edge and shadow of glass-frosted",
      set: () => {
        op(dir, "setSectionLook", "home", "header", "look", "default");
        op(dir, "setSectionLook", "home", "page", "cards", "default");
        // Dusk gives the plain hero no field, so the header cannot stand over it.
        op(dir, "setSectionLook", "home", "header", "over", "default");
        op(dir, "setTheme", "--preset", "dusk");
      },
      variants: [
        ["before, ", before],
        ["after, ", undefined],
      ],
    },
  ];
  const browser = await chromium.launch();
  try {
    for (const config of configs) {
      config.set();
      const shots = [];
      const stop = await serveDev(dir, port);
      try {
        for (const [device, viewport] of DEVICES) {
          const context = await browser.newContext({ viewport });
          try {
            const page = await context.newPage();
            // A reload keeps the scroll it had: each shot starts from the top it asks for.
            await context.addInitScript(() => {
              history.scrollRestoration = "manual";
            });
            for (const colorScheme of ["light", "dark"]) {
              await page.emulateMedia({ colorScheme });
              for (const [variant, style] of config.variants) {
                await openUrl(page, `${base}/`);
                if (style) await page.addStyleTag({ content: style });
                await page.evaluate(() => document.fonts.ready);
                for (const where of ["top", "over the cards"]) {
                  const top = where === "top" ? 0 : (await sectionBox(page, "walkthrough")).top;
                  await page.evaluate((y) => window.scrollTo(0, Math.max(0, y - 40)), top);
                  // The bar takes its surface past the hero in one transition.
                  await page.waitForTimeout(700);
                  const png = await page.screenshot({ animations: "disabled" });
                  shots.push({
                    label: `${variant}${where}, ${device}, ${colorScheme}`,
                    device,
                    src: `data:image/png;base64,${png.toString("base64")}`,
                  });
                }
              }
            }
          } finally {
            await context.close();
          }
        }
      } finally {
        stop();
      }
      const html = `<!doctype html><meta charset="utf-8"><style>
      body { margin: 0; padding: 24px; background: #888; font: 600 20px system-ui, sans-serif; color: #111; }
      h1 { margin: 0 0 16px; font-size: 32px; }
      main { display: grid; grid-template-columns: repeat(4, 1fr); gap: 24px; align-items: start; }
      figure { margin: 0 0 24px; } figcaption { margin-bottom: 6px; }
      img { display: block; box-shadow: 0 2px 8px #0005; }
      .desktop img { width: 100%; } .phone img { width: 60%; }
    </style><h1></h1><main>${shots
      .map(
        (s) =>
          `<figure class="${s.device}"><figcaption>${s.label}</figcaption><img src="${s.src}"></figure>`,
      )
      .join("")}</main>`;
      const sheet = await browser.newPage({ viewport: { width: 2600, height: 1200 } });
      await sheet.setContent(html);
      await sheet.locator("h1").evaluate((heading, title) => {
        heading.textContent = title;
      }, config.title);
      const file = join(out, `glass-${config.name}.png`);
      await sheet.screenshot({ path: file, fullPage: true });
      await sheet.close();
      console.log(file);
    }
  } finally {
    await browser.close();
  }
}
