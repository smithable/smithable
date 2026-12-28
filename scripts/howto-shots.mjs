// The how-to pages' pictures for docs.smithable.ai: each page's starter made fresh, changed with the
// page's own commands, served and photographed in light mode as WebP into docs/site/<page>/, with a
// copy in --copy for review when it is given. No model is called: Ask's two pictures are answered
// by a stand-in for the host's model on this machine, which looks things up as a model would. The
// start-hosted guide's first picture is smithable.ai's public start page, only read (Build it is
// never pressed); its other two need the hosted service and are made by that service's own script.
// Run after `pnpm build`: `node scripts/howto-shots.mjs [actions|api|ask|assistants|language|start…]
// [--copy <dir>]`, or all the public pictures with `pnpm shots`. Not part of `check`.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { validateSpec } from "../packages/core/dist/index.js";
import {
  appDb,
  newApp,
  op,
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
    // Off the gates' ports and the other picture scripts' (8403, 8404).
    port: { type: "string", default: process.env.HOWTO_SHOTS_PORT ?? "8405" },
    start: { type: "string", default: "https://smithable.ai/" },
  },
});
const port = Number(opts.port);
const base = `http://localhost:${port}`;
if (opts.copy) mkdirSync(opts.copy, { recursive: true });

/** A page's route, from the app's spec. */
function route(dir, pageId) {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: readFileSync(join(dir, "smithable.yml"), "utf8"),
  });
  const page = ir.pages.find((p) => p.id === pageId);
  if (!page) throw new Error(`no page ${pageId}`);
  return page.route;
}

/**
 * Writes docs/site/<name>.webp from the page (its top `height` pixels, when given), or an element
 * of it: an element's picture is the element alone, without Ask's button floating over it.
 */
async function save(browser, name, page, target = page, height) {
  await page.waitForTimeout(500); // pictures and fonts settle
  const png = await target.screenshot({
    animations: "disabled",
    style: `[data-part="ai-mark"]${target === page ? "" : ', [data-kit="ask-launch"]'} { visibility: hidden !important }`,
    ...(height ? { clip: { x: 0, y: 0, width: page.viewportSize().width, height } } : {}),
  });
  const file = join(repo, "docs/site", `${name}.webp`);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, await webp(browser, png));
  if (opts.copy) copyFileSync(file, join(opts.copy, `${name.replace("/", "-")}.webp`));
  console.log(file);
}

/** The keys card on a team page, once a key is made for the purpose given. */
async function makeKey(page, purpose, role) {
  const keys = page.locator('[data-kit="keys"]');
  await keys.getByLabel("What it is for").fill(purpose);
  if (role) await keys.getByLabel("Role").selectOption({ label: role });
  await keys.getByRole("button", { name: "Make a key" }).click();
  await keys.locator('[data-part="key"]').waitFor({ timeout: 10000 });
  return keys;
}

/**
 * A stand-in for the host's model (an OpenAI-style chat service), for Ask on the status starter:
 * "Is anything down" is looked up as the status down, or, once Component.status's description
 * says what down means, as every status but operational; then it captions what it found.
 */
async function standInModel() {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const { messages = [] } = JSON.parse(body || "{}");
      const found = messages.findLast((m) => m.role === "tool");
      const wide = String(messages[0]?.content).includes("not only the value down");
      const find = {
        id: "1",
        type: "function",
        function: {
          name: "find",
          arguments: JSON.stringify({
            kind: "Component",
            where: { status: wide ? ["degraded", "down", "maintenance"] : "down" },
          }),
        },
      };
      const message = !found
        ? { content: null, tool_calls: [find] }
        : { content: wide ? "Payments – degraded" : "none" };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message }],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        }),
      );
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  return `http://127.0.0.1:${server.address().port}`;
}

/** Asks in the app's Ask panel and waits for the answer, marked AI. */
async function ask(page, question) {
  const panel = page.locator('dialog[aria-labelledby="ask-title"]');
  // A click before the page has loaded its code opens nothing (a server just restarted): again.
  for (let attempt = 1; !(await panel.isVisible()); attempt++) {
    if (attempt > 5) throw new Error("Ask's panel did not open");
    await page.locator('[data-kit="ask-launch"]').click();
    await panel.waitFor({ state: "visible", timeout: 3000 }).catch(() => {});
  }
  await panel.getByLabel("Question").fill(question);
  await panel.getByRole("button", { name: "Ask", exact: true }).click();
  await panel.locator("[data-answer]").last().getByText("AI", { exact: true }).waitFor();
  return panel;
}

// Each how-to page: its starter, the commands the page gives, then its pictures. An app is made per
// page, as the page itself does.
const PAGES = {
  // docs/site/actions.md: the invoicing starter's four new actions, on an invoice that was sent.
  actions: {
    starter: "invoicing",
    ops: [
      ["addAction", "reopen", "--on", "Invoice", "--when", "status=sent", "--set", "status=draft"],
      [
        "addAction",
        "postpone",
        "--on",
        "Invoice",
        "--when",
        "status=sent | overdue",
        "--set",
        "dueOn=",
        "--set",
        "status=sent",
      ],
      [
        "addAction",
        "lateFee",
        "--on",
        "Invoice",
        "--when",
        "status=overdue",
        "--add",
        "InvoiceLine.description=Late payment fee",
        "--add",
        "InvoiceLine.unitPrice=25",
      ],
      [
        "addAction",
        "duplicate",
        "--on",
        "Invoice",
        "--copy",
        "status=draft",
        "--copy",
        "issuedOn=TODAY()",
        "--copy",
        "number=",
        "--with",
        "lines",
      ],
    ],
    async shoot(page, dir, browser) {
      await signIn(page, base, "admin", dir);
      const db = appDb(dir);
      const { id } = db.prepare("select id from invoices where status = 'sent' order by id").get();
      db.close();
      await open(page, `${base}${route(dir, "invoices").replace(/\/$/, "")}/${id}`);
      await page.getByRole("button", { name: "Postpone" }).waitFor();
      await save(browser, "actions/invoice-buttons", page, page, 620);
      await page.getByRole("button", { name: "Postpone" }).click();
      const dialog = page.getByRole("dialog", { name: "Postpone" });
      await dialog.getByLabel(/^Due on/).waitFor();
      await save(browser, "actions/postpone-dialog", page, dialog);
    },
  },
  // docs/site/api.md: a Staff key for an uptime monitor, on the status starter's team page.
  api: {
    starter: "status",
    async shoot(page, dir, browser) {
      await signIn(page, base, "admin", dir);
      await open(page, `${base}${route(dir, "team")}`);
      const keys = await makeKey(page, "Uptime monitor", "Staff");
      await tallViewport(page);
      await save(browser, "api/keys", page, keys);
    },
  },
  // docs/site/ask.md: "Is anything down right now?" on the status starter, before and after
  // setMeaning says what down means.
  ask: {
    starter: "status",
    model: true,
    async shoot(page, dir, browser, restart) {
      await signIn(page, base, "admin", dir);
      await open(page, `${base}/`);
      const question = "Is anything down right now?";
      await save(browser, "ask/literal", page, await ask(page, question));
      op(
        dir,
        "setMeaning",
        "Component.status",
        "--description",
        "In a question, down or not working means any status but operational, not only the value down.",
      );
      await restart();
      await open(page, `${base}/`);
      const panel = await ask(page, question);
      await save(browser, "ask/explained", page, panel.locator("[data-answer]").last());
    },
  },
  // docs/site/assistants.md: a key for Claude Code on the api starter's team page.
  assistants: {
    starter: "api",
    async shoot(page, dir, browser) {
      await signIn(page, base, "admin", dir);
      await open(page, `${base}${route(dir, "team")}`);
      const keys = await makeKey(page, "Claude Code");
      await save(browser, "assistants/key", page, keys.getByRole("status"));
    },
  },
  // docs/site/language.md: the booking starter in Swedish, its sessions list.
  language: {
    starter: "booking",
    ops: [
      ["setLanguage", "sv"],
      ["nameRecords", "ClassType", "Passtyp", "Passtyper"],
      ["nameRecords", "Instructor", "Instruktör", "Instruktörer"],
      ["nameRecords", "Session", "Pass", "Pass"],
      ["nameRecords", "Booking", "Bokning", "Bokningar"],
      ["nameRecords", "Post", "Inlägg", "Inlägg"],
      ["nameRecords", "Message", "Meddelande", "Meddelanden"],
      ["setText", "Boka en matta", "models", "Booking", "reserve", "book"],
      ["setText", "Inga mattor kvar", "models", "Booking", "reserve", "full"],
      ["setText", "Schema", "pages", "schedule", "title"],
      ["setText", "En stund bara för dig.", "pages", "schedule", "subtitle"],
      ["setText", "Börjar", "models", "Session", "fields", "startsAt", "label"],
      ["setText", "Platser", "models", "Session", "fields", "capacity", "label"],
      ["setText", "Mina bokningar", "pages", "my-bookings", "title"],
      ["setText", "Schema", "menus", "schedule", "label"],
      ["setText", "Studion", "menus", "studioSetup", "label"],
      ["setText", "Webbplats", "menus", "website", "label"],
      ["setText", "Om oss", "pages", "about", "title"],
      ["setText", "Platser kvar", "models", "Session", "fields", "placesLeft", "label"],
    ],
    // Dates are written the way the reader's browser writes them: a Swedish reader's.
    locale: "sv-SE",
    async shoot(page, dir, browser) {
      await signIn(page, base, "admin", dir);
      await open(page, `${base}${route(dir, "sessions")}`);
      await page.getByRole("heading", { name: "Pass", exact: true }).waitFor();
      await save(browser, "language/sessions", page);
    },
  },
  // docs/site/start-hosted.md: smithable.ai's start page with the Booking example in the box.
  start: {
    viewport: { width: 1440, height: 900 },
    async shoot(page, _dir, browser) {
      await open(page, opts.start);
      await save(browser, "start-hosted/start", page);
    },
  },
};

const chosen = positionals.length ? positionals : Object.keys(PAGES);
const browser = await chromium.launch();
try {
  for (const name of chosen) {
    const how = PAGES[name];
    if (!how) throw new Error(`no pictures for ${name}; one of ${Object.keys(PAGES).join(", ")}`);
    const dir = how.starter ? newApp(how.starter, `howto-${name}`) : undefined;
    for (const args of how.ops ?? []) op(dir, ...args);
    const env = how.model
      ? { ASSISTANT_URL: await standInModel(), ASSISTANT_MODEL: "stand-in" }
      : {};
    let stop = dir ? await serveDev(dir, port, env) : () => {};
    // The server again, once the old one has let the port go.
    const restart = async () => {
      stop();
      while (
        await fetch(`${base}/health`).then(
          () => true,
          () => false,
        )
      )
        await new Promise((r) => setTimeout(r, 250));
      stop = await serveDev(dir, port, env);
    };
    const context = await pictureContext(browser, {
      viewport: how.viewport ?? { width: 1280, height: 800 },
      colorScheme: "light",
      locale: how.locale ?? "en-US",
      timezoneId: "Europe/Mariehamn",
    });
    try {
      await how.shoot(await context.newPage(), dir, browser, restart);
    } finally {
      await context.close();
      stop();
    }
  }
} finally {
  await browser.close();
}
