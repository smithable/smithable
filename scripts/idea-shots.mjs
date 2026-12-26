// The pictures Smith shows with an idea ("From an example app"), as WebP into
// apps/studio/public/ideas/: each idea's starter made fresh, given the idea where it has none of its
// own yet, served and photographed in light mode. No model is called. The Monday mail has no
// picture: it is a mail, not a page. Run after `pnpm build`:
// `node scripts/idea-shots.mjs [calendar|due|chart|copy|trash|saved|window…] [--copy <dir>]`.
// Not part of `check`.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { runOperation } from "../packages/cli/dist/op.js";
import { validateAuth, validateSpec } from "../packages/core/dist/index.js";
import { ideas } from "../packages/index/dist/index.js";
import { appDb, newApp, open, pictureContext, repo, serveDev, signIn, webp } from "./dev-app.mjs";
import { walkGuard } from "./walk-guard.mjs";

// One heavy job at a time on this machine (T2027).
walkGuard();

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    copy: { type: "string" },
    // Off the gates' ports and the other picture scripts' (8403 to 8405).
    port: { type: "string", default: process.env.IDEA_SHOTS_PORT ?? "8406" },
  },
});
const base = `http://localhost:${opts.port}`;
if (opts.copy) mkdirSync(opts.copy, { recursive: true });

const read = (dir) => {
  const text = (name) => readFileSync(join(dir, name), "utf8");
  const files = { spec: text("smithable.yml"), auth: text("smithable.auth.yml") };
  const { ir } = validateSpec({ path: "smithable.yml", text: files.spec });
  return { files, ir, auth: validateAuth({ path: "auth", text: files.auth }, ir).auth };
};
const route = (dir, id) => read(dir).ir.pages.find((p) => p.id === id).route;

/** Gives the app the idea, as Add it does; what its steps were. */
async function add(dir, id) {
  const { files, ir, auth } = read(dir);
  const [idea] = ideas(files, ir, auth, undefined, [id]);
  if (!idea) throw new Error(`the starter in ${dir} is not offered ${id}`);
  const { steps } = idea.choices[0];
  const said = [];
  const io = { out: (t) => said.push(t), err: (t) => said.push(t) };
  // One change, as Studio makes it.
  if ((await runOperation(dir, io, "batch", { operations: steps }, {})) !== 0)
    throw new Error(`${id} was refused: ${said.join("")}`);
  return steps[0].args;
}

const table = (dir, sql) => {
  const db = appDb(dir);
  try {
    return db.prepare(sql).get();
  } finally {
    db.close();
  }
};

// Each idea's starter, and where it is seen. `give`: the starter has none of its own.
const SHOTS = {
  calendar: { starter: "booking", at: (dir) => route(dir, "schedule") },
  due: {
    starter: "builder",
    role: "admin",
    at: (dir) => read(dir).ir.pages.find((p) => p.pattern.kind === "dashboard").route,
  },
  chart: { starter: "crm", role: "admin", give: true, at: (dir, { page }) => route(dir, page) },
  copy: {
    starter: "kiosk",
    role: "admin",
    give: true,
    at: (dir) => `${route(dir, "orders")}/${table(dir, "select id from orders order by id").id}`,
  },
  trash: {
    starter: "invoicing",
    role: "admin",
    give: true,
    at: (dir) => route(dir, "clients"),
    // Two deleted, as somebody would, so there is something in the trash to see.
    async before(page, url) {
      for (let i = 0; i < 2; i++) {
        await open(page, url);
        await page.locator("main table tbody tr a, main li a").first().click();
        await page.getByRole("button", { name: "Delete" }).first().click();
        await page
          .getByRole("dialog")
          .getByRole("button", { name: /Delete|trash/ })
          .click();
        await page.waitForLoadState("networkidle");
      }
      await open(page, url);
      await page.getByRole("link", { name: /trash/i }).first().click();
      await page.waitForLoadState("networkidle");
    },
  },
  saved: { starter: "marketplace", at: (dir) => route(dir, "catalog") },
  window: {
    starter: "barbers",
    role: "admin",
    give: true,
    at: (dir) => `${route(dir, "barbers").replace(/\/$/, "")}/new`,
  },
};

const wanted = positionals.length ? positionals : Object.keys(SHOTS);
for (const id of wanted) if (!SHOTS[id]) throw new Error(`no picture is made for ${id}`);
const out = join(repo, "apps/studio/public/ideas");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
let failed = 0;
try {
  for (const id of wanted) {
    const shot = SHOTS[id];
    const dir = newApp(shot.starter, `idea-${id}`);
    const given = shot.give ? await add(dir, id) : {};
    const stop = await serveDev(dir, Number(opts.port));
    const context = await pictureContext(browser, {
      viewport: { width: 960, height: 600 },
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    try {
      if (shot.role) await signIn(page, base, shot.role, dir);
      const url = `${base}${shot.at(dir, given)}`;
      if (shot.before) await shot.before(page, url);
      else await open(page, url);
      // What the idea is about, in the middle of the picture where the page is longer.
      if (id === "chart") await page.locator("main svg").last().scrollIntoViewIfNeeded();
      if (id === "window")
        await page
          .getByLabel(/appear|show from/i)
          .first()
          .scrollIntoViewIfNeeded();
      await page.waitForTimeout(700); // pictures and fonts settle
      const png = await page.screenshot({
        animations: "disabled",
        style: '[data-part="ai-mark"], [data-kit="ask-launch"] { visibility: hidden !important }',
      });
      const file = join(out, `${id}.webp`);
      writeFileSync(file, await webp(browser, png));
      if (opts.copy) copyFileSync(file, join(opts.copy, `${id}.webp`));
      console.log(file);
    } catch (error) {
      // The others are still made; what was on the page is kept to look at.
      failed++;
      const seen = join(dir, "..", `${id}-failed.png`);
      await page.screenshot({ path: seen }).catch(() => {});
      console.error(`${id}: ${error.message}\n${seen}`);
    } finally {
      await context.close();
      await stop();
    }
  }
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
