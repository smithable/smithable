// After pnpm build, run node scripts/booking-search.mjs --plan for the candidate settings.
// To capture, pass --dependencies /path/to/booking/node_modules [--port 9162] [case ...].
// Only use dependencies of a trusted generated booking app. No install or external pictures.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { generate } from "../packages/cli/dist/generate.js";
import { bookingHomeScore, bookingScore, bookingTrials, heroLayout } from "./booking-options.mjs";
import { chooseSession, dialogShows, heroIssues, opens, runCase } from "./booking-search-rules.mjs";
import { open, pictureContext, repo, run, serveDev } from "./dev-app.mjs";
import { heroUnreadable } from "./hero-contrast.mjs";
import { checkPorts, claimPort } from "./ports.mjs";

const starter = join(repo, "examples/booking");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const SESSIONS = "[data-kit=calendar] ol button";
const RESERVE = "dialog[open] [data-kit=reserve]";
const SIGN_IN = { name: "Sign in to book" };

/**
 * The class every view of the run shows (T3817): the first that a visitor can still book, this week's or the
 * next week's, chosen once from the schedule and kept as where to find it again. The seed moves each class to
 * this week and the next, so after Thursday 17:30 this week's Power flow has started and cannot be booked.
 * Nothing is booked: each class is only opened and closed.
 */
async function pickSession(page, base) {
  const list = async (week) => {
    await open(page, `${base}/schedule`);
    for (let i = 0; i < week; i++) {
      await page.getByRole("button", { name: "Next", exact: true }).click();
      await page.waitForLoadState("networkidle");
    }
    return page.locator(SESSIONS).evaluateAll((buttons) =>
      buttons.map((b, index) => ({
        index,
        title: b.querySelector("span.font-medium")?.innerText.trim() ?? "",
        text: b.innerText,
      })),
    );
  };
  const canBook = async (session) => {
    await page.locator(SESSIONS).nth(session.index).click();
    const reserve = page.locator(RESERVE);
    const timeout = 4000;
    const bookable = await Promise.race([
      reserve
        .getByRole("link", SIGN_IN)
        .waitFor({ timeout })
        .then(
          () => true,
          () => false,
        ),
      reserve
        .getByText(/Booking closed at/)
        .waitFor({ timeout })
        .then(
          () => false,
          () => false,
        ),
    ]);
    if (bookable) session.url = page.url();
    await page.keyboard.press("Escape");
    await page.locator("dialog[open]").waitFor({ state: "hidden" });
    return bookable;
  };
  const chosen = await chooseSession(list, canBook);
  assert(chosen, "No class this week or the next can be booked");
  const url = new URL(chosen.url);
  const id = url.searchParams.get("open");
  assert(id, "The chosen class did not open by its address");
  url.searchParams.delete("open");
  return { ...chosen, id, path: `/schedule${url.search}` };
}

async function capture(browser, base, out, width, colorScheme, expectedHero, picked) {
  const height = width === 390 ? 844 : 900;
  const context = await pictureContext(browser, {
    colorScheme,
    reducedMotion: "reduce",
    viewport: { width, height },
  });
  try {
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const views = [];
    async function measure(screen, action) {
      const key = [screen, width, colorScheme].join("-");
      await page.evaluate(async () => {
        for (const image of document.images) image.loading = "eager";
        await Promise.all([...document.images].map((image) => image.decode().catch(() => {})));
        await document.fonts.ready;
      });
      await action.click({ trial: true });
      await page.mouse.move(2, 2);
      await page.evaluate(() => {
        document.activeElement?.blur();
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(600);
      const { issues, bottom, metrics } = await action.evaluate((el, mode) => {
        const issues = [];
        const root = document.documentElement;
        const scope = document.querySelector("dialog[open]") ?? document;
        const box = el.getBoundingClientRect();
        if (root.scrollWidth > innerWidth) issues.push("horizontal overflow");
        if (root.dataset.appearance !== mode) issues.push("wrong appearance");
        if ([...document.images].some((i) => !i.complete || !i.naturalWidth))
          issues.push("broken image");
        if (!scope.querySelector("h1,h2,h3,#calendar-record")?.innerText)
          issues.push("missing heading");
        if (
          [...scope.querySelectorAll("h1,h2,h3,button,a,label")].some(
            (e) =>
              e.clientWidth > 0 &&
              e.getBoundingClientRect().height > 4 &&
              e.scrollWidth > e.clientWidth + 2,
          )
        )
          issues.push("clipped text");
        if (
          box.top < 0 ||
          box.bottom > innerHeight ||
          box.left < 0 ||
          box.right > innerWidth ||
          !el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
        )
          issues.push("action outside first screen or obscured");
        // Inspect wraps and alignment separately. A multi-line class can include its time.
        const items = [...scope.querySelectorAll("h1,h2,h3,button,a")].flatMap((item) => {
          const r = item.getBoundingClientRect();
          if (!r.width || !r.height || r.top < 0 || r.bottom > innerHeight) return [];
          const text = document.createRange();
          text.selectNodeContents(item);
          const lines = new Set(
            [...text.getClientRects()]
              .filter((rect) => rect.width > 0)
              .map((rect) => Math.round(rect.top)),
          );
          return [
            {
              text: item.innerText.trim(),
              left: r.left,
              top: r.top,
              font: parseFloat(getComputedStyle(item).fontSize),
              lines: lines.size,
            },
          ];
        });
        const metrics = {
          items,
          actionLeft: box.left,
          runningAnimations: document.getAnimations().filter((a) => a.playState === "running")
            .length,
        };
        return { issues, bottom: box.bottom, metrics };
      }, colorScheme);
      // Measure at the real viewport before enlarging a fixed dialog's backdrop for the picture.
      if (screen === "member") {
        const tall = await page.evaluate(() => document.documentElement.scrollHeight + 96);
        await page.setViewportSize({ width, height: tall });
        await page.waitForTimeout(400);
      }
      const png = await page.screenshot({
        path: join(out, `${key}.png`),
        fullPage: screen !== "member",
        animations: "disabled",
      });
      assert.equal(png.readUInt32BE(16), width);
      // This probe replaces the hero image, so it must run after the real picture. A cover or photo hero that
      // the trial's own UX file asks for and the page lacks is an issue, so that its score is null (T3817).
      if (screen === "home") {
        const hero = page.locator("[data-hero]");
        const pictures = await page
          .locator('[data-hero]:is([data-layout="cover"],[data-layout="photo"]) img.object-cover')
          .count();
        const layout = (await hero.count()) ? await hero.first().getAttribute("data-layout") : null;
        issues.push(...heroIssues(expectedHero, { layout, pictures }));
        if (pictures) issues.push(...(await heroUnreadable(page)));
      }
      views.push({ key, height, bottom, issues, metrics, sha256: hash(png) });
    }
    await open(page, `${base}/`);
    await measure("home", page.getByRole("link", { name: "See the schedule" }).first());
    picked.session ??= await pickSession(page, base);
    const chosen = picked.session;
    await open(page, `${base}${chosen.path}`);
    const session = page.locator(SESSIONS).nth(chosen.index);
    await measure("schedule", session);
    await session.click();
    // The same class in every view, still open for booking; it is never booked, only looked at.
    const opened = await page
      .waitForURL((url) => opens(url.href, chosen.id), { timeout: 5000 })
      .then(
        () => true,
        () => false,
      );
    assert(opened, `The chosen class ${chosen.title} did not open (${page.url()})`);
    const reserve = page.locator(RESERVE);
    const offered = await reserve
      .getByRole("link", SIGN_IN)
      .waitFor({ timeout: 10000 })
      .then(
        () => true,
        () => false,
      );
    assert(offered, `The chosen class ${chosen.title} can no longer be booked`);
    await reserve.getByRole("link", SIGN_IN).click();
    await page.locator("[data-dev-role=member]").click();
    await reserve.getByRole("button", { name: "Book a mat" }).waitFor();
    // Signing in must leave the same class open: another date of it has the same name and time.
    assert(opens(page.url(), chosen.id), `Signing in left ${page.url()}, not class ${chosen.id}`);
    assert(
      dialogShows(await page.locator("dialog[open]").innerText(), chosen),
      `The dialog does not show ${chosen.title}`,
    );
    await measure("member", reserve.getByRole("button", { name: "Book a mat" }));
    return views;
  } finally {
    await context.close();
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      plan: { type: "boolean" },
      dependencies: { type: "string" },
      port: { type: "string", default: "9162" },
    },
  });
  const { trials, rejected } = bookingTrials();
  const chosen = positionals.length
    ? positionals.map((name) => {
        const trial = trials.find((x) => x.name === name);
        assert(trial, `Unknown option ${name}`);
        return trial;
      })
    : trials;
  assert.equal(new Set(chosen).size, chosen.length, "Duplicate case");
  const settings = chosen.map(({ name, digest, steps }) => ({ name, digest, steps }));
  if (values.plan) return console.log(JSON.stringify({ settings, rejected }, null, 2));
  assert(
    values.dependencies,
    "Supply --dependencies pointing at a generated booking app's node_modules",
  );
  const port = Number(values.port);
  assert(Number.isInteger(port) && port > 1024 && port < 65536);
  checkPorts("booking search", [port]);
  const root = mkdtempSync(join(tmpdir(), "booking-search-"));
  console.log(root);
  const save = (file, data) =>
    writeFileSync(join(root, file), `${JSON.stringify(data, null, 2)}\n`);
  save("settings.json", { settings, rejected });
  const dir = join(root, "app");
  mkdirSync(dir);
  for (const name of ["public", "samples"])
    cpSync(join(starter, name), join(dir, name), { recursive: true });
  cpSync(resolve(values.dependencies), join(dir, "node_modules"), {
    recursive: true,
    verbatimSymlinks: true,
  });
  const results = [];
  const picked = {};
  const browser = await chromium.launch();
  try {
    for (const { name, files, digest } of chosen) {
      const out = join(root, name);
      const expectedHero = heroLayout(files);
      await runCase(
        {
          // The last case's server must have let go of the port before this case's files are written.
          claim: (n) => claimPort(port, n),
          write: () => {
            mkdirSync(out);
            for (const [key, file] of Object.entries({
              spec: "smithable.yml",
              auth: "smithable.auth.yml",
              ux: "smithable.ux.yml",
              content: "smithable.content.yml",
            }))
              writeFileSync(join(dir, file), files[key]);
          },
          generate: async () => {
            const first = results.length === 0;
            assert.equal(
              await generate(
                dir,
                { out: console.log, err: console.error },
                { tools: first, installed: true, force: false },
              ),
              0,
            );
            if (first) {
              const pkg = JSON.parse(readFileSync(join(dir, "package.json")));
              const versions = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).map(
                ([name, target]) => ({
                  name,
                  target,
                  actual: JSON.parse(readFileSync(join(dir, "node_modules", name, "package.json")))
                    .version,
                }),
              );
              save("versions.json", versions);
              run(["node_modules/.bin/tsx", "src/db/seed.ts"], dir);
            }
          },
          serve: () => serveDev(dir, port),
          capture: async () => {
            const views = [];
            for (const width of [1440, 390])
              for (const mode of ["light", "dark"])
                views.push(
                  ...(await capture(
                    browser,
                    `http://127.0.0.1:${port}`,
                    out,
                    width,
                    mode,
                    expectedHero,
                    picked,
                  )),
                );
            results.push({
              name,
              digest,
              belowActionPercent: bookingScore(views),
              homeBelowActionPercent: bookingHomeScore(views),
              views,
            });
            save("results.json", results);
          },
        },
        name,
      );
    }
  } finally {
    await browser.close();
  }
}
if (import.meta.main) await main();
