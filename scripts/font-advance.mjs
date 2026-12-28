// Each hosted face's mean letter width, capitals, small letters and digits, and the height of its
// capitals and small letters, in em at the weight the app's
// name takes (700, or the face's heaviest below it): the tables FONT_ADVANCE and FONT_HEIGHT in
// packages/adapter-tanstack/src/fonts.ts, by which the sidebar fits a long name in a wide brand
// face by CSS alone (T3180) and the public header sets a small-looking one larger (T3839). Run again when the font table grows, then paste its output there.
// Usage, after `pnpm build`: node scripts/font-advance.mjs <a generated app with node_modules>
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { FONT_ASSETS } from "../packages/adapter-tanstack/dist/index.js";
import { walkGuard } from "./walk-guard.mjs";

const app = resolve(process.argv[2] ?? "");
if (!process.argv[2]) throw new Error("Name a generated app whose node_modules hold the fonts.");
// Every upright file: a fixed face keeps each weight in a file of its own.
const links = FONT_ASSETS.flatMap((a) =>
  a.variants
    .filter((v) => !v.file.includes("italic"))
    .map(
      (v) =>
        `<link rel="stylesheet" href="${pathToFileURL(join(app, "node_modules", a.package, v.file))}">`,
    ),
).join("");
walkGuard();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  // A page of its own on disk: one set from about:blank may not read the fonts' file URLs.
  const dir = mkdtempSync(join(tmpdir(), "font-advance-"));
  writeFileSync(
    join(dir, "index.html"),
    `<!doctype html><html><head>${links}</head><body></body></html>`,
  );
  await page.goto(pathToFileURL(join(dir, "index.html")).href);
  rmSync(dir, { recursive: true });
  const rows = await page.evaluate(async (assets) => {
    const out = [];
    for (const a of assets) {
      const weight = Math.min(700, a.weights[1]);
      const faces = await document.fonts.load(`${weight} 100px "${a.family}"`, "Aa");
      // An empty answer means the browser would draw a fallback: refuse, never measure that.
      if (!faces.length) throw new Error(`${a.font} did not load`);
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.font = `${weight} 100px "${a.family}"`;
      const mean = (s) => Math.ceil(ctx.measureText(s).width / s.length) / 100;
      const height = (s) => Math.round(ctx.measureText(s).actualBoundingBoxAscent) / 100;
      out.push([
        a.font,
        mean("ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
        mean("abcdefghijklmnopqrstuvwxyz"),
        mean("0123456789"),
        height("H"),
        height("x"),
      ]);
    }
    return out;
  }, FONT_ASSETS);
  for (const [font, upper, lower, digits] of rows)
    console.log(`  ${JSON.stringify(font)}: [${upper}, ${lower}, ${digits}],`);
  console.log("");
  for (const [font, , , , capital, small] of rows)
    console.log(`  ${JSON.stringify(font)}: [${capital}, ${small}],`);
} finally {
  await browser.close();
}
