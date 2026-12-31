// The starters' pictures for docs.smithable.ai (docs/site/starters.md): each starter made fresh,
// served, and photographed at desktop width in light mode, two pictures each, as WebP (encoded by
// the browser, so no image library is needed) in docs/site/starters/<starter>-<n>.webp, and a copy
// of the set in --copy for review when it is given. No model is called.
// Run after `pnpm build`: `node scripts/starter-shots.mjs [starter…] [--copy <dir>]`, or all the
// public pictures with `pnpm shots`. Not part of `check`.
// `--2x --copy <dir>` takes a round for review at double sharpness instead, as <starter>-<n>@2x.png in
// that folder alone: the docs' pictures keep their size and are not written.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { validateSpec } from "../packages/core/dist/index.js";
import {
  appDb,
  newApp,
  open,
  pictureContext,
  repo,
  serveDev,
  signIn,
  tallViewport,
  webp,
} from "./dev-app.mjs";
import { walkGuard } from "./walk-guard.mjs";

// One heavy job at a time on this machine (T2027).
walkGuard();

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    copy: { type: "string" },
    "2x": { type: "boolean", default: false },
    port: { type: "string", default: process.env.STARTER_SHOTS_PORT ?? "8403" },
  },
});

const twice = opts["2x"];
if (twice && !opts.copy)
  throw new Error("--2x takes a round for review: name its folder with --copy.");

// Per starter, its two pictures: [page id, "list", "new" or a record's number, who looks, the whole
// page, what to do on the page before the picture].
// A visitor sees what the public sees; a role signs in through the development sign-in.
const SHOTS = {
  crm: [
    ["customers", "list", "admin"],
    ["customers", 1, "admin"],
  ],
  booking: [
    ["home", "list", "visitor"],
    ["schedule", "list", "visitor", true],
  ],
  invoicing: [
    ["home", "list", "visitor"],
    ["invoices", 6, "admin"], // a draft with Send invoice and Print
  ],
  marketplace: [
    ["catalog", "list", "visitor"],
    ["catalog", 1, "visitor"],
  ],
  records: [
    ["home", "list", "visitor"],
    ["items", 1, "admin"],
  ],
  status: [
    ["home", "list", "visitor"],
    ["incidents", 1, "admin"],
  ],
  // The cases with their unread counts, and a case's conversation with the reply box.
  support: [
    ["cases", "list", "admin"],
    ["cases", 8, "admin", true], // a question about a price: a sign-in trouble read as a fault of the app itself
  ],
  // The next stop, the staff orders, the catering form and the ordering menu.
  kiosk: [
    [
      "where",
      "list",
      "visitor",
      true,
      async (page, dir) => {
        const db = appDb(dir);
        const tomorrow = Date.now() + 86_400_000;
        const starts = new Date(tomorrow).setUTCHours(10, 0, 0, 0);
        db.prepare(
          "UPDATE stops SET starts_at = ?, ends_at = ?, directions_url = ?, status = 'confirmed' WHERE place = 'Harbour market'",
        ).run(starts, starts + 10_800_000, "https://example.com/map");
        db.close();
        await page.reload();
        await page.getByRole("heading", { name: "Harbour market" }).waitFor();
      },
    ],
    ["orders", "list", "admin"],
    ["catering", "list", "visitor", true],
    ["menu", "list", "visitor", true],
  ],
  // The free times a customer chooses from, and the shop's day with a column per barber (the
  // starter has no appointments: today's few are written first).
  barbers: [
    [
      "appointments",
      "new",
      "member",
      false,
      async (page) => {
        const service = page.getByLabel(/^Service/);
        if ((await service.evaluate((e) => e.tagName)) === "SELECT")
          await service.selectOption({ label: "Haircut" });
        else {
          await service.fill("Hairc");
          await page.getByRole("option", { name: "Haircut", exact: true }).click();
        }
        await page.locator('[data-kit="slots"] [data-part="time"]').first().waitFor();
      },
    ],
    [
      "day",
      "list",
      "admin",
      false,
      async (page, dir) => {
        const db = appDb(dir);
        const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Mariehamn" }).format(
          new Date(),
        );
        // The shop's clock: Mariehamn's offset from UTC today (summer time or not).
        const noon = new Date(`${today}T12:00:00Z`);
        const offset =
          Number(
            new Intl.DateTimeFormat("en-GB", {
              timeZone: "Europe/Mariehamn",
              hour: "2-digit",
              hourCycle: "h23",
            }).format(noon),
          ) - 12;
        const at = (clock) => Date.parse(`${today}T${clock}:00Z`) - offset * 3_600_000;
        const add = db.prepare(
          "insert into appointments (service_id, barber_id, starts_at, name, status, created_at, updated_at) values (?, ?, ?, ?, ?, 0, 0)",
        );
        for (const [service, barber, clock, name, status] of [
          [1, 1, "09:00", "Mikael Lind", "confirmed"],
          [3, 1, "10:00", "Anders Holm", "confirmed"],
          [2, 1, "13:30", "Jonas Eklund", "requested"],
          [4, 2, "09:30", "Ella Nyström", "confirmed"],
          [1, 2, "11:00", "Karin Berg", "requested"],
          [3, 2, "14:00", "Leo Sundqvist", "confirmed"],
        ])
          add.run(service, barber, at(clock), name, status);
        db.close();
        await open(page, `${base}/day?day=${today}`);
      },
    ],
  ],
  restaurant: [
    [
      "home",
      "list",
      "visitor",
      false,
      async (page) => {
        await page.getByRole("link", { name: "Book a table" }).first().waitFor();
      },
    ],
    [
      "menu",
      "list",
      "visitor",
      false,
      // The house menu, whatever the day: a seasonal one takes its place only within its dates.
      async (page, dir) => {
        const db = appDb(dir);
        db.prepare("UPDATE menus SET status = 'draft' WHERE kind = 'seasonal'").run();
        db.close();
        await page.reload();
        await page.getByRole("heading", { name: "House menu" }).waitFor();
      },
    ],
  ],
  // A past project with its estimate request as a visitor sees it, and the enquiries to follow up.
  builder: [
    ["projects", 1, "visitor", true],
    ["enquiries", "list", "admin"],
  ],
  // The front page, the public people, then the team's messages.
  business: [
    ["home", "list", "visitor", true],
    ["people", "list", "visitor"],
    ["messages", "list", "admin"],
  ],
  // The pictured jobs, a project with two pictures and an enquiry, then the landing portfolio.
  painter: [
    ["jobs", "list", "visitor"],
    ["jobs", 6, "visitor", true],
    ["home", "list", "visitor", true],
  ],
  // The public sample's landing page, and the sample plan it leads to.
  product: [
    ["home", "list", "visitor", true],
    ["sample", "list", "visitor", true],
  ],
  api: [
    ["admin", "tasks", "admin"],
    // A key just made: the card with the call to copy and an assistant's lines.
    [
      "team",
      "list",
      "admin",
      true,
      async (page) => {
        const keys = page.locator('[data-kit="keys"]');
        await keys.getByLabel("What it is for").fill("Assistant");
        await keys.getByRole("button", { name: "Make a key" }).click();
        await keys.locator('[data-part="key"]').waitFor({ timeout: 10000 });
      },
    ],
  ],
};
const starters = positionals.length ? positionals : Object.keys(SHOTS);
const port = Number(opts.port);
const base = `http://localhost:${port}`;
const out = join(repo, "docs/site/starters");
if (!twice) mkdirSync(out, { recursive: true });
if (opts.copy) mkdirSync(opts.copy, { recursive: true });

const browser = await chromium.launch();
try {
  for (const starter of starters) {
    if (!SHOTS[starter]) throw new Error(`no shots for ${starter}; add them to SHOTS`);
    const dir = newApp(starter, `shots-${starter}`);
    const { ir } = validateSpec({
      path: "smithable.yml",
      text: readFileSync(join(dir, "smithable.yml"), "utf8"),
    });
    const stop = await serveDev(dir, port);
    try {
      for (const [n, [pageId, which, who, fullPage = false, before]] of SHOTS[starter].entries()) {
        const spec = ir.pages.find((p) => p.id === pageId);
        if (!spec) throw new Error(`${starter} has no page ${pageId}`);
        const path = which === "list" ? spec.route : `${spec.route.replace(/\/$/, "")}/${which}`;
        const context = await pictureContext(browser, {
          viewport: { width: 1280, height: 800 },
          deviceScaleFactor: twice ? 2 : 1,
          colorScheme: "light",
        });
        const page = await context.newPage();
        if (who !== "visitor") await signIn(page, base, who, dir);
        await open(page, `${base}${path}`);
        if (before) await before(page, dir);
        // A whole page reads as it scrolls: the form's Save row in its place, not stuck mid-form,
        // and the sidebar as tall as the page.
        if (fullPage) {
          await page.addStyleTag({
            content:
              '[data-kit="model-form"] [data-part="actions"] { position: static !important }',
          });
          await tallViewport(page);
        }
        await page.waitForTimeout(500); // pictures and fonts settle
        const png = await page.screenshot({
          fullPage,
          animations: "disabled",
          style: '[data-part="ai-mark"] { visibility: hidden !important }',
        });
        const file = twice
          ? join(opts.copy, `${starter}-${n + 1}@2x.png`)
          : join(out, `${starter}-${n + 1}.webp`);
        writeFileSync(file, twice ? png : await webp(browser, png));
        if (opts.copy && !twice) copyFileSync(file, join(opts.copy, `${starter}-${n + 1}.webp`));
        console.log(`${file}  (${path} as ${who})`);
        await context.close();
      }
    } finally {
      stop();
    }
  }
} finally {
  await browser.close();
}
