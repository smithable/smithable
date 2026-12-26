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

/** What the idea is about, in the middle of the picture where the page is longer. */
const middle = (part) => part.evaluate((el) => el.scrollIntoView({ block: "center" }));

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
    // Two deleted lately, so there is something in the trash to see.
    async before(page, url, dir) {
      const db = appDb(dir);
      const { changes } = db
        .prepare(
          "update clients set deleted_at = ? - id * 86400000 where id in (select id from clients order by id limit 2)",
        )
        .run(Date.now());
      db.close();
      if (changes !== 2) throw new Error(`${changes} of the example's clients are in the trash`);
      await open(page, `${url}/trash`);
      await page
        .getByRole("button", { name: /restore/i })
        .first()
        .waitFor();
    },
  },
  saved: {
    starter: "marketplace",
    role: "member",
    at: (dir) => route(dir, "catalog"),
    // One kept, beside one that is not.
    async before(page, url) {
      await open(page, url);
      const heart = page.locator('main [data-part="save"]').first();
      const kept = page.locator('main [data-part="save"][aria-pressed="true"]').first();
      for (let i = 0; i < 4 && !(await kept.isVisible()); i++) {
        await heart.click();
        await kept.waitFor({ timeout: 20_000 }).catch(() => {});
      }
      await kept.waitFor();
      await middle(heart);
      await page.mouse.move(0, 0);
    },
  },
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
    let stop = () => {};
    const context = await pictureContext(browser, {
      viewport: { width: 960, height: 600 },
      colorScheme: "light",
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    // The dev server makes each page's code when it is first asked for: long on a busy machine.
    page.setDefaultTimeout(180_000);
    try {
      stop = await serveDev(dir, Number(opts.port));
      if (shot.role) await signIn(page, base, shot.role, dir);
      const url = `${base}${shot.at(dir, given)}`;
      // The dev server loads a page again once it has seen what the page needs: that, first.
      await open(page, url);
      await page.waitForTimeout(3000);
      if (shot.before) await shot.before(page, url, dir);
      else await open(page, url);
      if (id === "chart") await middle(page.locator("main ol:has(.bg-chart-1)").last());
      if (id === "window") await middle(page.getByText("On show", { exact: true }).last());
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
