// The hero deck's pictures (docs/design/hero-deck.md): for each starter one change made three ways
// in Studio (Smith, the No code view, the line in smithable.yml) and the record's form before
// and after it. Takes the changes from scripts/hero-shots.json; writes
// docs/site/brand/hero/<starter>/{prompt,nocode,code,before,after}.webp and deck.json, with a copy
// in --copy for review when it is given. The sentences are read by the wording rules, so no model runs and the
// pictures are the same on every run; a sentence they do not read stops the script.
// Run after `pnpm build`: `node scripts/hero-shots.mjs [starter…] [--copy <dir>]`. Not part of `check`.

import { spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { cli, newApp, repo } from "./dev-app.mjs";
import { codeModeOn, openFormEntry, openPreviewAddress, openSmith } from "./studio-form-checks.mjs";
import { walkGuard } from "./walk-guard.mjs";

// One heavy job at a time on this machine (T2027).
walkGuard();

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    copy: { type: "string" },
    port: { type: "string", default: process.env.HERO_SHOTS_PORT ?? "8404" },
  },
});
const CHANGES = JSON.parse(readFileSync(join(repo, "scripts/hero-shots.json"), "utf8"));
const starters = positionals.length ? positionals : Object.keys(CHANGES);
const port = Number(opts.port);
const out = join(repo, "docs/site/brand/hero");
const deckFile = join(out, "deck.json");
const deck = (() => {
  try {
    return JSON.parse(readFileSync(deckFile, "utf8"));
  } catch {
    return {};
  }
})();

/** The three cards' common size at 2×, so they read as a deck: 560×420. */
const CARD = { width: 1120, height: 840 };
// The result pictures: the preview this wide (1758 pixels at 2×), as the start page shows them (T3023).
const PREVIEW_WIDTH = 879;

/** The browser's own WebP encoder, as starter-shots.mjs does it. With `frame`, the picture is
 * fitted whole into that size, centred on white, Studio's own background. */
async function webp(browser, png, frame) {
  const page = await browser.newPage();
  const data = await page.evaluate(
    async ([b64, frame]) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const { width, height } = frame ?? img;
      const canvas = Object.assign(document.createElement("canvas"), { width, height });
      const g = canvas.getContext("2d");
      g.fillStyle = "#fff";
      g.fillRect(0, 0, width, height);
      const k = Math.min(1, width / img.width, height / img.height);
      const [w, h] = [img.width * k, img.height * k];
      g.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
      return canvas.toDataURL("image/webp", 0.85).split(",")[1];
    },
    [png.toString("base64"), frame],
  );
  await page.close();
  return Buffer.from(data, "base64");
}

/** The spec with a line added at the end of a model's fields, where addField puts it. */
function withLine(text, model, line) {
  const lines = text.split("\n");
  const start = lines.indexOf(`  ${model}:`);
  const fields = lines.findIndex((l, i) => i > start && l === "    fields:");
  if (start < 0 || fields < 0) throw new Error(`no fields of ${model} in smithable.yml`);
  let end = fields + 1;
  while (end < lines.length && /^( {6}\S| {8})/.test(lines[end])) end++;
  lines.splice(end, 0, `      ${line}`);
  return lines.join("\n");
}

/** Studio on the project, with no model set up: a sentence the rules miss fails visibly. */
async function startStudio(dir) {
  const server = spawn("node", [cli, "studio", dir, "--port", String(port)], {
    detached: true,
    stdio: "ignore",
    env: { ...process.env, XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "hero-config-")) },
  });
  const stop = () => {
    try {
      process.kill(-server.pid);
    } catch {}
  };
  process.on("exit", stop);
  for (let i = 0; i < 240; i++) {
    try {
      if ((await fetch(`http://localhost:${port + 1}/health`)).ok) return stop;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  stop();
  throw new Error("Studio did not start");
}

async function shoot(browser, starter, change) {
  const files = join(out, starter);
  mkdirSync(files, { recursive: true });
  const save = async (name, png, frame) => {
    const file = join(files, `${name}.webp`);
    writeFileSync(file, await webp(browser, png, frame));
    if (opts.copy) copyFileSync(file, join(opts.copy, `${starter}-${name}.webp`));
    console.log(file);
  };
  const dir = newApp(starter, `hero-${starter}`);
  const stop = await startStudio(dir);
  try {
    // A page of its own context: Studio's windows stand as for a new visitor.
    let page;
    let frame;
    const open = async () => {
      page = await browser.newPage({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 2,
        colorScheme: "light",
        // Day first, as the app's own date text: a native date input reads 01/12/2026, not 12/01/2026.
        locale: "en-GB",
      });
      await page.goto(`http://localhost:${port}/?guide=off`);
      frame = page.locator('iframe[title="App preview"]');
    };
    await open();
    // Studio's side arrows would cover the pictures' edges.
    const hideArrows = () =>
      page.evaluate(() => {
        for (const b of document.querySelectorAll("button"))
          if (["‹", "›"].includes(b.textContent)) b.style.visibility = "hidden";
      });
    // Whole elements with a margin, and more above them for the card's badge, down to what is
    // above them (`over`), so no word is cut at an edge.
    const clip = async (locators, over, pad = 12, top = 40) => {
      const boxes = [];
      for (const l of locators) boxes.push(await l.boundingBox());
      const floor = over ? await over.boundingBox().then((b) => b.y + b.height + 8) : 0;
      const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad);
      const y = Math.max(floor, Math.min(...boxes.map((b) => b.y)) - top);
      const r = Math.max(...boxes.map((b) => b.x + b.width)) + pad;
      const b = Math.max(...boxes.map((b) => b.y + b.height)) + pad;
      return page.screenshot({ clip: { x, y, width: r - x, height: b - y } });
    };
    // A window as wide as gives the preview `width` pixels: Studio's panes take what they take.
    const previewWidth = async (width) => {
      let w = 1600;
      for (let i = 0; i < 8; i++) {
        await page.setViewportSize({ width: w, height: 1800 });
        await page.waitForTimeout(500);
        const got = (await frame.boundingBox())?.width ?? 0;
        if (got >= width && got < width + 4) return;
        // Up, never by 0: a frame at 878.75 would stall a rounded step.
        w += Math.ceil(width - got);
      }
      throw new Error(`${starter}: no window gives the preview ${width} pixels`);
    };
    // The record's form, whole and from the page's top, in a preview wide enough to show it as the
    // app does: before and after line up, and after is taller by what the change added. The start
    // page shows it about 580 pixels wide, so the preview is PREVIEW_WIDTH wide whatever Studio's
    // panes take beside it: wider only adds weight and makes the form's text smaller (T3023).
    const result = async (changed) => {
      await previewWidth(PREVIEW_WIDTH);
      await page
        .locator('section[aria-busy="true"]', {
          has: page.getByRole("heading", { name: "Preview" }),
        })
        .waitFor({ state: "detached", timeout: 90000 });
      const go = async (path) => {
        await openPreviewAddress(page);
        await page.getByLabel("Preview address").fill(path);
        await page.getByLabel("Preview address", { exact: true }).press("Enter");
      };
      // Signed in on the sign-in page first, then to the record's page, as record-undo.mjs does;
      // asked again while the preview still stands on the sign-in page (a loaded machine).
      const at = () => {
        const inner = page.frames().find((f) => f !== page.mainFrame());
        // A frame on its way to a page has no address yet.
        return inner && URL.canParse(inner.url()) ? new URL(inner.url()).pathname : "";
      };
      await go("/sign-in");
      for (let i = 0; i < 3; i++) {
        const admin = frame.contentFrame().getByRole("button", { name: "Sign in as admin" });
        if (
          await admin.waitFor({ timeout: 30000 }).then(
            () => true,
            () => false,
          )
        ) {
          await admin.click();
          for (let t = 0; t < 60 && at() === "/sign-in"; t++) await page.waitForTimeout(1000);
          await page.waitForTimeout(3000);
        }
        await go(change.route);
        await page.waitForTimeout(6000);
        if (at() === change.route) break;
      }
      if (at() !== change.route)
        throw new Error(`${starter}: the preview is at ${at()}, not ${change.route}`);
      await frame
        .contentFrame()
        .locator("main")
        .getByLabel(/\S/)
        .first()
        .waitFor({ timeout: 90000 });
      // The picture must be of the right side of the change: the field there after it, not before.
      const added = frame.contentFrame().locator("main").getByLabel(change.name).first();
      if (changed) await added.waitFor({ timeout: 90000 });
      else if (await added.count())
        throw new Error(`${starter}: the form already has ${change.name}`);
      // A preview that still compiles may load its page once more under the measurement.
      const measure = () =>
        frame
          .contentFrame()
          .locator("body")
          .evaluate(() => {
            window.scrollTo(0, 0);
            const forms = [...document.querySelectorAll("main form")];
            if (!forms.length) return document.documentElement.scrollHeight;
            return Math.ceil(Math.max(...forms.map((f) => f.getBoundingClientRect().bottom)) + 40);
          });
      const bottom = await measure().catch(async () => {
        await page.waitForTimeout(6000);
        return measure();
      });
      await page.waitForTimeout(500);
      const fb = await frame.boundingBox();
      if (bottom > fb.height) throw new Error(`${starter}: the form is taller than the preview`);
      if (fb.width < PREVIEW_WIDTH)
        throw new Error(`${starter}: the preview is ${fb.width} wide, not ${PREVIEW_WIDTH}`);
      await hideArrows();
      const png = await page.screenshot({
        clip: { x: fb.x, y: fb.y, width: PREVIEW_WIDTH, height: bottom },
        animations: "disabled",
      });
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.waitForTimeout(1000);
      return png;
    };
    await save("before", await result(false));

    // Edit by prompt: the sentence sent to Smith and the rules' proposal, before Apply.
    await openSmith(page);
    await page
      .getByLabel("Describe a change, or ask a question", { exact: true })
      .fill(change.sentence);
    await page.getByLabel("Describe a change, or ask a question", { exact: true }).press("Enter");
    const proposal = page.getByRole("region", { name: "Proposal" });
    await proposal.waitFor({ timeout: 60000 });
    const said = await proposal.innerText();
    if (!/by rule, no AI/.test(said))
      throw new Error(`${starter}: the rules did not read "${change.sentence}":\n${said}`);
    await page.waitForTimeout(500);
    // The sentence's own bubble and the proposal under it.
    const bubble = page.getByText(change.sentence, { exact: true }).first();
    await save("prompt", await clip([bubble, proposal], undefined, 12, 10), CARD);
    await proposal.getByRole("button", { name: "Discard", exact: true }).click();
    await proposal.waitFor({ state: "detached" });

    // Edit by code: the line in smithable.yml, saved when the editor is left (this applies the
    // change, once).
    await codeModeOn(page);
    await page.getByRole("tab", { name: "Code", exact: true }).click();
    const editor = page.getByLabel("smithable.yml");
    await editor.waitFor({ timeout: 30000 });
    const text = await editor.evaluate((e) => e.value);
    await editor.evaluate(
      (e, v) => {
        e.value = v;
      },
      withLine(text, change.model, change.line),
    );
    await editor.focus();
    await page
      .locator("header")
      .first()
      .click({ position: { x: 400, y: 10 } });
    await page.getByText("Saved", { exact: true }).waitFor({ timeout: 90000 });
    // Under 1024 pixels Studio gives the editor the window's width and room for enough lines.
    await page.setViewportSize({ width: 1000, height: 1100 });
    await codeModeOn(page);
    await page.getByRole("tab", { name: "Code", exact: true }).click();
    await page.waitForTimeout(1000);
    const yml = page.locator(".cm-editor", { has: page.getByLabel("smithable.yml") });
    const line = yml.locator(".cm-line", { hasText: change.line }).first();
    // The editor draws only the lines near what it shows: go down until the new one is there.
    const scroller = yml.locator(".cm-scroller").first();
    for (let i = 0; i < 40 && !(await line.count()); i++) {
      await scroller.evaluate((e) => e.scrollBy(0, e.clientHeight / 2));
      await page.waitForTimeout(200);
    }
    await line.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await line.click();
    await page.keyboard.press("Home");
    await yml
      .locator(".cm-scroller")
      .first()
      .evaluate((e) => {
        e.scrollLeft = 0;
      });
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForTimeout(500);
    await hideArrows();
    // The card's size of the editor at its own text size, whole lines with the new one near the
    // end; a long line runs off the card's right edge, as in an editor.
    const eb = await yml.boundingBox();
    const rows = await yml.locator(".cm-line").evaluateAll((ls) =>
      ls.map((l) => {
        const b = l.getBoundingClientRect();
        return { text: l.textContent, top: b.top, bottom: b.bottom };
      }),
    );
    const here = rows.findIndex((r) => r.text.trim() === change.line);
    const visible = (r) => r && r.top >= eb.y && r.bottom <= eb.y + eb.height;
    const fits = (a, b) => rows[b].bottom - rows[a].top <= CARD.height / 2;
    let first = here;
    let last = here;
    while (last < here + 3 && visible(rows[last + 1]) && fits(first, last + 1)) last++;
    while (visible(rows[first - 1]) && fits(first - 1, last)) first--;
    await save(
      "code",
      await page.screenshot({
        clip: {
          x: eb.x,
          y: rows[first].top,
          width: CARD.width / 2,
          height: rows[last].bottom - rows[first].top,
        },
      }),
      CARD,
    );

    // The result after: the same page, in Studio opened anew so its windows stand as before.
    await page.close();
    await open();
    await page.waitForTimeout(4000);
    await save("after", await result(true));

    // Edit without code: the new field in No code's Data list, with its type.
    // Studio opened anew is a new browser: Code mode (kept per person) is off, and with it the
    // No code and Code tabs. On, as before the code picture.
    await page.setViewportSize({ width: 1280, height: 1100 });
    await codeModeOn(page);
    await page.getByRole("tab", { name: "No code", exact: true }).click();
    const data = page
      .getByRole("region", { name: "What the app does" })
      .locator('details[data-key="models"]')
      .first();
    if (!(await data.evaluate((d) => d.open))) await data.locator("summary").first().click();
    const record = await openFormEntry(page, data, change.model);
    const field = await openFormEntry(page, record, change.line.split(":")[0]);
    await field.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await page.evaluate(() => document.activeElement?.blur());
    await page.waitForTimeout(500);
    await save("nocode", await clip([field], undefined, 8, 40), CARD);
    await page.close();
  } finally {
    stop();
  }
  const at = (name) => `${starter}/${name}.webp`;
  deck[starter] = {
    sentence: change.sentence,
    form: { "Kind of record": change.model, Name: change.name, Holds: change.holds },
    lines: [change.line],
    route: change.route,
    files: {
      prompt: at("prompt"),
      nocode: at("nocode"),
      code: at("code"),
      before: at("before"),
      after: at("after"),
    },
    alt: {
      prompt: `Smith in Studio: "${change.sentence}" and the change proposed`,
      nocode: `Studio's No code view with the field ${change.name} and its type, ${change.holds}`,
      code: `smithable.yml in Studio's editor with the new line "${change.line}"`,
      before: `The app's ${change.route} page before the change`,
      after: `The app's ${change.route} page after the change: ${change.result}`,
    },
  };
  if (change.values) deck[starter].form.Values = change.values;
}

if (opts.copy) mkdirSync(opts.copy, { recursive: true });
const browser = await chromium.launch();
try {
  for (const starter of starters) {
    if (!CHANGES[starter]) throw new Error(`no change for ${starter}; add it to hero-shots.json`);
    await shoot(browser, starter, CHANGES[starter]);
    const ordered = Object.fromEntries(
      Object.keys(CHANGES)
        .filter((s) => deck[s])
        .map((s) => [s, deck[s]]),
    );
    // One short line in an array stays on one line, as the formatter writes it.
    const json = JSON.stringify(ordered, null, 2).replace(/\[\n\s+("[^"\n]*")\n\s+\]/g, "[$1]");
    writeFileSync(deckFile, `${json}\n`);
  }
} finally {
  await browser.close();
}
