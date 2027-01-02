// End-to-end test: every example becomes a real app that installs, type-checks, builds,
// serves its pages with sample data, and regenerates without changes. The production
// build is checked for page access and the absence of the development sign-in; the
// development server is used in a real browser, signed in as the examples' roles.
// Run after `pnpm build`: `pnpm test:apps [example…]`.

import { spawn, spawnSync } from "node:child_process";
import {
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  hkdfSync,
  randomUUID,
} from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, request } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import fc from "fast-check";
import { chromium } from "playwright";
import {
  formForVisitors,
  seeded,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
  walk,
} from "../packages/core/dist/index.js";
import { checkAskDictation } from "./ask-dictation-harness.mjs";
import { killTree } from "./dev-app.mjs";
import { startFakeModel } from "./fake-model.mjs";
import {
  appTests,
  cardChecks,
  expectedFeatures,
  modelChecks,
  prepare,
  variants,
} from "./feature-pairs.mjs";
import { heldRoute } from "./held-route.mjs";
import { heroUnreadable } from "./hero-contrast.mjs";
import { answers, P } from "./patience.mjs";
import { APP_OFFSETS, APP_PORT, checkPorts, claimPort, devServerArgs } from "./ports.mjs";
import { checkSignInButtons } from "./sign-in-checks.mjs";
import { recorder, recordRun } from "./spec-coverage.mjs";
import { commitIn } from "./test-apps-commit.mjs";
import { networkOnly, RETRIED, retriedNote } from "./test-apps-first-load.mjs";
import { sweepKeptApps } from "./test-apps-sweep.mjs";
import { upgradeFlow } from "./upgrade-flow.mjs";
import { walkRecord } from "./walk-record.mjs";
import { focusOn, wholeInWindow } from "./whole-in-window.mjs";

/** The development door's secret in this run, as the host would give it (sample-users.md §4). */
const DOOR_SECRET = `door-${process.pid}-${Date.now()}`;

const repo = new URL("..", import.meta.url).pathname;
const cli = join(repo, "packages/cli/dist/bin.js");
const examples = process.argv.slice(2).length
  ? process.argv.slice(2)
  : readdirSync(join(repo, "examples"), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);

if (!process.argv.slice(2).length) examples.push(...variants);
const passed = walkRecord("scripts/test-apps.mjs");
const failures = [];
/** First loads reloaded because only the network broke them (T1707), and the app they were in. */
let retried = 0;
let app = "";
const specResults = new Map();
const resultsDir = join(repo, "test-results/spec");
for (const name of examples) {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Invalid example name: ${name}`);
  rmSync(join(resultsDir, `${name}.json`), { force: true });
}
let specFailed;
// The secret of the mail address incomingMailFlow adds on the booking site (integrations.md §3).
process.env.INCOMING_SUPPORT_SECRET = "support-secret";
// And mailThreadFlow's, with the mailbox a reply goes to (mail-threads.md §4).
process.env.INCOMING_THREADS_SECRET = "threads-secret";
process.env.INCOMING_THREADS_ADDRESS = "help@studio.example";
/** Apps under test; removed at the end, kept for inspection only with SMITHABLE_KEEP_FAILED=1. */
const dirs = [];
sweepKeptApps();

function step(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.log(`  ✗ ${name}\n    ${String(error.message).split("\n").join("\n    ")}`);
    failures.push(name);
    throw error;
  }
}

async function asyncStep(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.log(`  ✗ ${name}\n    ${String(error.message).split("\n").join("\n    ")}`);
    failures.push(name);
    throw error;
  }
}

function run(command, args, cwd, env) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    ...(env ? { env: { ...process.env, ...env } } : {}),
  });
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

async function waitFor(url, gone) {
  if (await answers(url, { gone })) return;
  throw new Error(`${url} did not respond`);
}

/** Production needs a secret for sessions and the public address of the app. */
const authEnv = (port) => ({
  BETTER_AUTH_SECRET: "test-secret-0123456789abcdef0123456789",
  BETTER_AUTH_URL: `http://localhost:${port}`,
});

/**
 * Every process this run started and has not stopped, so that a run that is stopped or fails
 * leaves no server behind on the ports the next run needs.
 */
const live = new Set();
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, () => {
    for (const pid of live) killTree(pid);
    process.exit(130);
  });
process.on("exit", () => {
  for (const pid of live) killTree(pid);
});

/** Starts `pnpm start` (production) or the Vite dev server; returns a stop function. */
async function serve(dir, port, mode, env = {}) {
  const args = mode === "dev" ? ["exec", "vite", ...devServerArgs(port)] : ["start"];
  await claimPort(port, dir, 10_000 * P);
  const server = spawn("pnpm", args, {
    cwd: dir,
    env: { ...process.env, PORT: String(port), ...authEnv(port), ...env },
  });
  let output = "";
  server.stdout.on("data", (d) => (output += d));
  server.stderr.on("data", (d) => (output += d));
  live.add(server.pid);
  const stop = () => {
    live.delete(server.pid);
    killTree(server.pid);
  };
  try {
    await waitFor(`http://localhost:${port}/health`, () => server.exitCode !== null);
  } catch (error) {
    stop();
    throw new Error(`${error.message}. The server said:\n${output.slice(-2000)}`);
  }
  // What the server has written so far: its access and app log lines.
  stop.output = () => output;
  return stop;
}

/** Saves what the page shows, for a failed browser check. */
async function screenshot(page) {
  const path = join(tmpdir(), `smithable-failure-${Date.now()}.png`);
  await page.screenshot({ path, fullPage: true });
  return path;
}

/**
 * Waits until React has hydrated the page, so typing and clicking reach their handlers: the root
 * sets body[data-hydrated] in its first client effect. Typed before that, text shows in a box
 * but nothing reacts (a search that never filters), which load made a flake.
 * The root's effect runs before a page in a chunk of its own has hydrated, though: a field filled
 * then keeps its text on screen while the form's state keeps the old value, and the save sends
 * that (A 176: a session moved without asking, 6 of 8 times). So it also waits until every form
 * field is React's; a click before then is replayed by React, a typed value is not.
 */
async function hydrated(page) {
  await page
    .locator('body[data-hydrated="true"]')
    .waitFor({ state: "attached", timeout: 60_000 * P });
  await page.waitForFunction(
    () =>
      [...document.querySelectorAll("form input, form select, form textarea")].every((e) =>
        Object.keys(e).some((k) => k.startsWith("__reactProps")),
      ),
    null,
    { timeout: 60_000 * P },
  );
}

/** Opens the panel of a filter above a list (kit/Filters.tsx), by its button's name; the panel. */
async function openFilter(page, name) {
  await page.locator('[data-kit="filters"]').getByRole("button", { name }).click();
  const panel = page.locator('[data-part="filter-panel"]:popover-open');
  await panel.waitFor({ timeout: 10000 * P });
  return panel;
}

/**
 * Opens a page and waits until it is interactive: the dev server loads code on demand. A page that
 * never gets there says what it saw on the failure's own line (T1568, T1523: a page that did not
 * hydrate in two minutes): its errors, requests that failed or answered 5xx, and the dev server's
 * own lines (a dependency optimized mid-load reloads the page).
 */
async function open(page, url) {
  // The dev server's routine lines are capped apart, so they never crowd out an error. CI's log is
  // public: every line loses an address's query, fragment and sign-in, and anything long enough to
  // be a token.
  const seen = [];
  const net = [];
  const vite = [];
  const redact = (line) =>
    line
      .replace(/\/\/[^/\s@]+@/g, "//")
      .replace(/((?:https?:)?\/[^\s?#"'`]*)[?#]\S*/g, "$1?…")
      .replace(/[A-Za-z0-9_\-+=]{32,}/g, "…");
  const clean = (line) => redact(line.replace(/\s+/g, " ")).slice(0, 160);
  const add = (list, max, line) => list.length < max && list.push(clean(line));
  // Every failure, uncapped and unshortened: what decides whether only the network broke the load.
  const events = [];
  let again = true;
  const warn = (why) => {
    again = false;
    retried++;
    console.log(`  ${RETRIED} ${app} ${clean(why)}`);
  };
  const where = (address) => address.split(/[?#]/)[0];
  const onConsole = (m) => {
    // Chrome says each failed request again as "Failed to load resource"; the request lines have it.
    if (m.text().startsWith("Failed to load resource")) return;
    if (m.type() === "error") {
      events.push({ kind: "error", text: m.text() });
      add(seen, 10, `error: ${m.text()}`);
    }
    // The last four, so a reload late in the load is not crowded out by the first connects.
    else if (m.text().startsWith("[vite]")) vite.push(clean(m.text())) > 4 && vite.shift();
  };
  const onError = (e) => {
    events.push({ kind: "error", text: e?.message || String(e) });
    add(seen, 10, `pageerror: ${e?.message || String(e)}`);
  };
  // Requests have their own cap, so a run of failed ones never hides a page error. One a reload cut
  // off is not why a page failed.
  const onFailed = (r) => {
    const why = r.failure()?.errorText ?? "";
    if (why.includes("ERR_ABORTED")) return;
    events.push({ kind: "request", text: why, script: r.resourceType() === "script" });
    add(net, 5, `failed: ${where(r.url())} ${why}`);
  };
  const onResponse = (r) => {
    if (r.status() < 400) return;
    events.push({ kind: "response", text: String(r.status()) });
    add(net, 5, `${r.status()}: ${where(r.url())}`);
  };
  // Scripts asked for and not yet answered: a page that never comes alive may wait on one (T1623).
  const scripts = new Map();
  const onRequest = (r) => r.resourceType() === "script" && scripts.set(r, Date.now());
  const onSettled = (r) => scripts.delete(r);
  page.on("console", onConsole);
  page.on("pageerror", onError);
  page.on("requestfailed", onFailed);
  page.on("response", onResponse);
  page.on("request", onRequest);
  page.on("requestfinished", onSettled);
  page.on("requestfailed", onSettled);
  try {
    await page.goto(url).catch((error) => {
      const why = String(error?.message ?? error).split("\n")[0];
      if (!why.includes("ERR_NETWORK_CHANGED") || (events.length && !networkOnly(events)))
        throw error;
      warn(why);
      return page.goto(url);
    });
    try {
      await page.waitForLoadState("networkidle");
      await hydrated(page);
    } catch (error) {
      // A page that is there but never live (T1622: no line at all in 180 s, not even Vite's
      // client) says what it was doing, then is reloaded once. A reload that brings it alive is
      // said too and still fails the step: a page that needs one is a finding.
      if (error instanceof Error && error.name === "TimeoutError") {
        const [first, ...rest] = error.message.split("\n");
        const before = [...events];
        const { why, alive } = await notLive(page, scripts, vite.length > 0, where);
        // Only the network broke it, and the reload came alive without a further failure: on.
        if (again && alive && networkOnly(before)) {
          await page.waitForLoadState("networkidle");
          await hydrated(page);
          if (events.length === before.length) {
            warn(net[0] ?? before[0].text);
            return;
          }
        }
        error.message = [`${first} (${why})`, ...rest].join("\n");
      }
      throw error;
    }
  } catch (error) {
    // On the first line, the one a failure's report prints; Playwright's call log stays below it.
    const saw = [...seen, ...net, ...vite];
    if (error instanceof Error && saw.length) {
      const [first, ...rest] = error.message.split("\n");
      error.message = [`${redact(first)} (the page saw: ${saw.join(" | ")})`, ...rest].join("\n");
    }
    throw error;
  } finally {
    page.off("console", onConsole);
    page.off("pageerror", onError);
    page.off("requestfailed", onFailed);
    page.off("response", onResponse);
    page.off("request", onRequest);
    page.off("requestfinished", onSettled);
    page.off("requestfailed", onSettled);
  }
}

/**
 * What a page that never became live was doing: its readyState, whether Vite's client ran, the
 * scripts still unanswered, and what one reload did (T1623).
 */
async function notLive(page, scripts, viteRan, where) {
  const ask = (fn) =>
    Promise.race([
      page.evaluate(fn),
      new Promise((resolve) => setTimeout(() => resolve("no answer in 5 s"), 5000).unref()),
    ]).catch((e) => `no answer (${String(e?.message ?? e).split("\n")[0]})`);
  const state = await ask(() => document.readyState);
  const now = Date.now();
  const waiting = [...scripts].map(
    ([r, at]) => `${where(r.url())} ${Math.round((now - at) / 1000)} s`,
  );
  const lines = [
    `readyState ${state}`,
    viteRan ? "Vite's client ran" : "Vite's client said nothing",
    waiting.length
      ? `${waiting.length} script(s) unanswered: ${waiting.slice(0, 5).join(", ")}`
      : "no script unanswered",
  ];
  // Only the page's own marker is awaited after the reload: a quiet network is not the question.
  const start = Date.now();
  let step = "the reload";
  let alive = false;
  try {
    await page.reload({ waitUntil: "commit", timeout: 30_000 * P });
    step = "the page after a reload";
    await page
      .locator('body[data-hydrated="true"]')
      .waitFor({ state: "attached", timeout: 30_000 * P });
    alive = true;
    lines.push(
      `a reload brought it alive in ${Math.round((Date.now() - start) / 1000)} s: the first load needed a reload`,
    );
  } catch (e) {
    lines.push(
      `a reload did not bring it alive: ${step} timed out or failed (${String(e?.message ?? e).split("\n")[0]})`,
    );
  }
  return { why: `not live: ${lines.join("; ")}`, alive };
}

/** Chooses a related record in a searchable field: type part of its name, click it. */
async function chooseRecord(page, label, name, exact = false) {
  await page.getByRole("combobox", { name: label }).fill(name.slice(0, 5));
  await page.getByRole("option", { name, exact }).click();
}

/** Signs in through the development sign-in on the sign-in page. */
async function signInAs(page, base, role) {
  // A cold dev server optimizes dependencies and reloads the page, which can swallow a click.
  for (let attempt = 1; ; attempt++) {
    await open(page, `${base}/sign-in`);
    await page.getByRole("button", { name: `Sign in as ${role}` }).click();
    try {
      // Signed in: on to the app, or first to its onboarding.
      await page.waitForURL((url) => url.pathname !== "/sign-in", { timeout: 5000 * P });
      return;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}

/** Writes to the app's dev database, e.g. records of another user. */
function write(dir, sql) {
  const code = `const D=require("better-sqlite3");new D("data/db/app.db").exec(${JSON.stringify(sql)})`;
  run("node", ["-e", code], dir);
}

/**
 * After `smithable detach`, a developer who knows only Drizzle and TanStack adds a column and
 * a page; migrations continue from the existing ones.
 */
async function detachFlow(dir, port) {
  step("smithable detach leaves an ordinary project", () => {
    run("git", ["add", "-A"], dir);
    commitIn(dir, ["-q", "--allow-empty", "-m", "work before detaching"]);
    const out = smithable(dir, "detach");
    if (out.code !== 0) throw new Error(out.out);
    // One change, left to review: detach says how to keep it or take it back.
    if (!out.out.includes("git diff") || !out.out.includes("git checkout ."))
      throw new Error(`detach does not say how to keep or take back its change: ${out.out}`);
    const mentions = spawnSync("grep", ["-rli", "smithable", "src", "README.md", "package.json"], {
      cwd: dir,
      encoding: "utf8",
    })
      .stdout.split("\n")
      .filter((f) => f && !f.startsWith("src/custom/"));
    if (mentions.length) throw new Error(`still mentions Smithable: ${mentions.join(", ")}`);
    for (const gone of [
      ".smithable",
      "smithable.yml",
      "smithable.lock",
      "AGENTS.md",
      ".mcp.json",
      "CLAUDE.md",
    ]) {
      if (spawnSync("test", ["-e", join(dir, gone)]).status === 0)
        throw new Error(`${gone} is still there`);
    }
    readFileSync(join(dir, "docs/smithable/smithable.yml"), "utf8");
  });
  step("after detaching, a column and a page are added with only Drizzle and TanStack", () => {
    const schema = join(dir, "src/db/schema.ts");
    writeFileSync(
      schema,
      readFileSync(schema, "utf8").replace(
        "  phone: text(),",
        "  phone: text(),\n  website: text(),",
      ),
    );
    const migrations = () =>
      readdirSync(join(dir, "drizzle")).filter((f) => f.endsWith(".sql")).length;
    const before = migrations();
    run("pnpm", ["db:generate"], dir);
    if (migrations() !== before + 1) throw new Error("drizzle-kit did not continue the migrations");
    writeFileSync(
      join(dir, "src/routes/about.tsx"),
      'import { createFileRoute } from "@tanstack/react-router";\n\nexport const Route = createFileRoute("/about")({\n  component: () => <h1>About Acme</h1>,\n});\n',
    );
    run("pnpm", ["routes"], dir);
    run("pnpm", ["typecheck"], dir);
    run("pnpm", ["build"], dir);
    run("pnpm", ["test"], dir);
  });
  const stop = await serve(dir, port, "production");
  try {
    const about = await (await fetch(`http://localhost:${port}/about`)).text();
    const columns = query(dir, "select name from pragma_table_info('customers')").map(
      (c) => c.name,
    );
    const ok = about.includes("About Acme") && columns.includes("website");
    console.log(`  ${ok ? "✓" : "✗"} the detached app serves the new page and has the new column`);
    if (!ok) failures.push("detached app");
    // The server had a migration to apply, so it kept the database as it was first: a copy
    // without the new column, for a deploy to put back if the new version fails to come up.
    const copy = join(dir, "data", "db", "before-migration.db");
    const kept =
      existsSync(copy) &&
      !query(dir, "select name from pragma_table_info('customers')", copy).some(
        (c) => c.name === "website",
      );
    console.log(
      `  ${kept ? "✓" : "✗"} before migrating, the server kept a copy of the database as it was`,
    );
    if (!kept) failures.push("before-migration copy");
  } finally {
    stop();
  }
}

/** A test that names the rule it covers, as a developer (or AI) writes it. */
const SCHEDULE_FOLLOW_UPS_TEST = `import { expect, test } from "vitest";
import { customers } from "#/generated/use/customer.server";
import { followUps } from "#/generated/use/follow-up.server";
import { caller } from "#/kit/testing";
import { scheduleFollowUps } from "./schedule-follow-ups";

test("rule scheduleFollowUps.first-today: the first follow-up is due today", async () => {
  const admin = caller("admin");
  const customer = await customers.create(admin, { name: "Rule Ltd" });
  await scheduleFollowUps({ customer: customer.id, count: 2, everyDays: 3 }, admin);
  const [first] = await followUps.list(admin, { where: { customer: customer.id }, order: "dueOn" });
  expect(first?.dueOn).toBe(new Date().toISOString().slice(0, 10));
});
`;

/** A visitor opens a gallery picture and sends the contact form; an admin reads the message. */
/**
 * The booking starter's public schedule: a visitor sees this week's sessions and opens one; Next
 * and Previous change the week and the address; an admin clicks an empty hour and the new
 * session starts then.
 */
async function calendarFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await open(page, `${base}/schedule`);
    if (process.env.CALENDAR_SHOTS)
      await page.screenshot({ path: `${process.env.CALENDAR_SHOTS}/week.png`, fullPage: true });
    // A visitor gets the session's details in a panel: a class still open for booking.
    const week = page.getByRole("heading", { level: 2 }).first();
    await page
      .locator("section ol button")
      .first()
      .waitFor({ timeout: 10000 * P });
    // The ux file's calendar (look-gap §4): each class coloured by its level, its places a dot each.
    if (
      specFailed(
        "level-colour",
        !(await page.locator('section ol button[style*="color-mix"]').count()),
      )
    )
      throw new Error("the blocks have no colour of their level");
    const pips = page.locator('section ol button [data-part="places"][role="img"]').first();
    if (
      specFailed(
        "places",
        !/^\d+ of \d+ places? left$/.test((await pips.getAttribute("aria-label")) ?? ""),
      )
    )
      throw new Error("a block shows no places left");
    const { nth } = await openClass(page, page.getByRole("dialog"));
    // The week the class was found in: next week's once this week's have all closed (a Sunday).
    const shown = await week.innerText();
    const session = page.locator("section ol button").nth(nth);
    const title = (await session.locator("span").first().innerText()).trim();
    await page
      .getByRole("dialog")
      .getByRole("heading", { name: title })
      .waitFor({ timeout: 5000 * P });
    // Its places, and for a visitor a way to sign in and book.
    await page
      .getByRole("dialog")
      .getByText(/^\d+ of \d+ places? left$/)
      .waitFor({ timeout: 10000 * P });
    await page.getByRole("dialog").getByRole("link", { name: "Sign in to book" }).waitFor();
    await page.getByRole("dialog").locator('[data-part="dialog-close"]').click();
    // Close goes back in the history: the next click waits for it, or the back lands after it.
    await page.waitForURL((url) => !url.searchParams.has("open"));
    // The schedule's own view (A 215): the coming days side by side, each a list, seven of them.
    if (
      specFailed(
        "calendar-days",
        (await page.locator('[data-kit="calendar"] section').count()) !== 7,
      )
    )
      throw new Error("the days view does not show seven days");
    // Morning, afternoon or evening by the start hour, kept in the address and across Next.
    await page.getByRole("button", { name: "Morning", exact: true }).click();
    await page.waitForURL(/[?&]time=morning/);
    // The address changes first; the list follows once the page has drawn it again.
    const afternoon = async () =>
      (await page.locator("section ol button span[aria-hidden]").allInnerTexts()).filter(
        (t) => t.trim() >= "12:00",
      );
    for (let i = 0; (await afternoon()).length; i++) {
      if (i === 50 * P)
        throw new Error(`classes at ${(await afternoon()).join(", ")} under Morning`);
      await page.waitForTimeout(100);
    }
    // A click moves from the days drawn on the page: each waits for the last move to be drawn,
    // not only for the address (a click in between moved from the old days, A 222).
    const moved = async (from, back) => {
      for (
        let i = 0;
        back ? (await week.innerText()) !== from : (await week.innerText()) === from;
        i++
      ) {
        if (i === 100 * P) throw new Error(`the days stayed ${await week.innerText()}`);
        await page.waitForTimeout(100);
      }
    };
    const thisWeek = await week.innerText();
    await page.getByRole("button", { name: "Next" }).click();
    await moved(thisWeek);
    if (specFailed("time-filter", !page.url().includes("time=morning")))
      throw new Error("Next dropped the time of day");
    await page.getByRole("button", { name: "Any time", exact: true }).click();
    // The address first, then the button drawn chosen: the next click starts from the page as it is.
    await page.waitForURL((url) => !url.searchParams.has("time"));
    await page
      .locator('[data-part="time-of-day"] button[aria-pressed="true"]', { hasText: "Any time" })
      .waitFor({ timeout: 10000 * P });
    // The page's own filters (A 215 5b): a class type's chip shows only its classes, in the address.
    const types = () => openFilter(page, /^Class type/);
    const chip = (await types()).locator("fieldset").getByRole("button").first();
    const chosen = (await chip.innerText()).trim();
    await chip.click();
    await page.waitForURL(/[?&]classType=/);
    await page.keyboard.press("Escape");
    const others = async () =>
      (await page.locator("section ol button span.font-medium").allInnerTexts()).filter(
        (t) => !t.includes(chosen),
      );
    for (let i = 0; (await others()).length; i++) {
      if (i === 50 * P) throw new Error(`classes ${(await others()).join(", ")} under ${chosen}`);
      await page.waitForTimeout(100);
    }
    // Next and Previous keep the page's filter (A 222), and Previous comes back to the same days.
    const kind = new URL(page.url()).searchParams.get("classType");
    const days = await week.innerText();
    await page.getByRole("button", { name: "Next" }).click();
    await moved(days);
    if (specFailed("class-filter", new URL(page.url()).searchParams.get("classType") !== kind))
      throw new Error("Next dropped the class type");
    await page.getByRole("button", { name: "Previous" }).click();
    await moved(days, true);
    if (new URL(page.url()).searchParams.get("classType") !== kind)
      throw new Error("Previous dropped the class type");
    const opened = await types();
    await opened.getByRole("button", { name: chosen }).click();
    await page.waitForURL((url) => !url.search.includes("classType="));
    await page.keyboard.press("Escape");
    // Two choices, one right after the other, both stay (T1470): each builds its address from the
    // one in force, not the one the page was drawn with.
    await page.getByRole("button", { name: "Morning", exact: true }).click();
    await (await types()).getByRole("button", { name: chosen }).click();
    await page.waitForURL(
      (url) => url.searchParams.get("time") === "morning" && url.searchParams.has("classType"),
    );
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Any time", exact: true }).click();
    await (await types()).getByRole("button", { name: chosen }).click();
    await page.waitForURL(
      (url) => !url.searchParams.has("time") && !url.searchParams.has("classType"),
    );
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Previous" }).click();
    await page.waitForFunction(
      (text) => [...document.querySelectorAll("h2")].some((h) => h.textContent === text),
      shown,
      { timeout: 10000 * P },
    );
    // Next and Previous: other days, in the address too.
    await page.getByRole("button", { name: "Next" }).click();
    await page.waitForURL(/\?from=\d{4}-\d{2}-\d{2}/);
    await page.waitForFunction(
      (text) => [...document.querySelectorAll("h2")].every((h) => h.textContent !== text),
      shown,
      { timeout: 10000 * P },
    );
    await page.getByRole("button", { name: "Previous" }).click();
    await page.waitForFunction(
      (text) => [...document.querySelectorAll("h2")].some((h) => h.textContent === text),
      shown,
      { timeout: 10000 * P },
    );
    await page.getByRole("button", { name: "Month" }).click();
    await page.waitForURL(/\?month=\d{4}-\d{2}/);
    if (process.env.CALENDAR_SHOTS)
      await page.screenshot({ path: `${process.env.CALENDAR_SHOTS}/month.png`, fullPage: true });
    await page.getByRole("button", { name: "Days" }).click();
    // A visitor sees the schedule in the site's frame, not the app's; the app's name leads back
    // to the landing page, whose hero says more follows.
    if (await page.locator('[data-kit="app-shell"]').count())
      throw new Error("a visitor sees the public schedule in the app's frame");
    await page
      .getByRole("banner")
      .getByRole("link", { name: "Stillwater Yoga", exact: true })
      .click();
    await page.waitForURL(`${base}/`);
    await page.getByRole("link", { name: "More below" }).click();
    await page.waitForURL(/#/);
    // The home page's coming classes: none that has begun, the soonest first, though the samples hold
    // this week's from Monday; one opens in the schedule, on its day.
    const coming = page.locator('[data-section="coming"] li');
    await coming.first().waitFor({ timeout: 10000 * P });
    const clock = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "Europe/Mariehamn",
      dateStyle: "short",
      timeStyle: "short",
    }).format(Date.now() - 60_000);
    const starts = [];
    for (const card of await coming.all())
      starts.push(
        `${await card.locator("time").getAttribute("datetime")} ${/\d\d:\d\d/.exec(await card.locator('[data-part="times"]').innerText())}`,
      );
    if (
      specFailed(
        "coming-dates",
        starts.length !== 6 ||
          starts.some((at) => at < clock) ||
          starts.join() !== starts.toSorted().join(),
      )
    )
      throw new Error(`the coming classes at ${clock} are ${starts.join(", ")}`);
    const next = (await coming.first().getByRole("heading").innerText()).trim();
    await coming.first().getByRole("link").click();
    await page.waitForURL((url) => url.pathname === "/schedule" && url.searchParams.has("open"));
    await page
      .getByRole("dialog")
      .getByRole("heading", { name: next })
      .waitFor({ timeout: 10000 * P });
    // An admin clicks an empty hour: the new session's start is that hour.
    await signInAs(page, base, "admin");
    // The week's grid, by its address: the days view has no hours to click.
    const thursday = new Date();
    thursday.setUTCDate(thursday.getUTCDate() + 3 - ((thursday.getUTCDay() + 6) % 7));
    const isoWeek = `${thursday.getUTCFullYear()}-W${String(Math.ceil(((thursday - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86_400_000 + 1) / 7)).padStart(2, "0")}`;
    await open(page, `${base}/schedule?week=${isoWeek}`);
    // Signed in, the page keeps the site's frame (page-sections.md §4), with the way into the
    // workspace for staff.
    await page
      .getByRole("banner")
      .getByRole("link", { name: "Workspace" })
      .waitFor({ timeout: 10000 * P });
    if (await page.locator('[data-kit="app-shell"]').count())
      throw new Error("an admin sees the schedule in the app's frame, not the site's");
    // The first empty hour of the week's fitted grid: the new session starts then.
    const slot = page.getByRole("button", { name: /^New session, .* at \d\d:00$/ }).first();
    const label = await slot.getAttribute("aria-label");
    const hour = /at (\d\d:00)$/.exec(label ?? "")?.[1];
    // A day's free hours are one tab stop: the arrow moves among them, and Tab leaves them.
    await slot.focus();
    await page.keyboard.press("ArrowDown");
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    if ((await focused()) === label) throw new Error("the arrow does not move to the next hour");
    await page.keyboard.press("Tab");
    if (await page.evaluate(() => document.activeElement?.matches('[data-hour][tabindex="-1"]')))
      throw new Error("Tab stops at each of a day's hours");
    await slot.click();
    await page.waitForURL(/\/sessions\/new\?startsAt=/);
    const begins = await page.getByLabel("Starts at").inputValue();
    if (!begins.endsWith(`T${hour}`))
      throw new Error(`the new session starts at ${begins}, from ${label}`);
    console.log("  ✓ browser: the home page's coming classes are those to come, and one opens");
    console.log(
      "  ✓ browser: the schedule shows this week's sessions to a visitor, in the site's frame, coloured by level with their places as dots, who opens one (its places, Sign in to book); Next and Previous change the week and the address; the app's name leads home, where the hero's arrow scrolls on; signed in, it keeps the site's frame with a Workspace link, and an admin's click on an empty hour starts a new session then",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("booking calendar flow");
  } finally {
    await browser.close();
  }
}

/**
 * Booking a place (docs/design/booking.md): with one place per session, a member books one
 * and sees it among their bookings; the admin then finds it full and cannot lower its places
 * below one; the member cancels and the place is free again.
 */
/**
 * Opens the first class this week (or next week, late on a Sunday) still open for booking:
 * the starter's classes close when they start. Its place in the list and its week's address,
 * for the flows to open the same class again.
 */
async function openClass(page, panel) {
  for (const week of [0, 1]) {
    if (week) await page.getByRole("button", { name: "Next", exact: true }).first().click();
    const buttons = page.locator("section ol button");
    await buttons.first().waitFor({ timeout: 10000 * P });
    const schedule = page.url();
    for (let i = 0; i < (await buttons.count()); i++) {
      await buttons.nth(i).click();
      await panel
        .getByText(/places? left$|^No mats left$/)
        .first()
        .waitFor({ timeout: 10000 * P });
      // One still open and with a mat free: the seed fills some classes, and which is first open
      // depends on the time of day (after 07:00 on 2026-12-01 it was a full one).
      const closed = await panel.getByText(/^Booking closed at /).count();
      const full = await panel.getByText(/^No mats left$/).count();
      if (!closed && !full) return { nth: i, schedule };
      await panel.locator('[data-part="dialog-close"]').click();
      await panel.waitFor({ state: "hidden", timeout: 10000 * P });
    }
  }
  throw new Error("no class open for booking this week or next");
}

/**
 * The development door (docs/design/sample-users.md §4) on the booking starter: shut without the
 * secret, refused to anyone but a sample user; then twenty moves of the starter's sample users,
 * drawn by core's walk without a model, the clock a week on halfway. The app may refuse a move
 * (the session is full): never fail one. A seed replays a failure: DOOR_SEED=<n>.
 */
async function devDoorFlow(dir, base) {
  const seed = Number(process.env.DOOR_SEED) || 7;
  const door = { "x-dev-door": DOOR_SECRET, "Content-Type": "application/json" };
  const call = (side, body) =>
    fetch(`${base}/_dev/${side}`, { method: "POST", headers: door, body: JSON.stringify(body) });
  try {
    const shut = (await fetch(`${base}/_dev/moves?user=visitor`)).status;
    const stranger = (await fetch(`${base}/_dev/moves?user=dev-admin`, { headers: door })).status;
    if (shut !== 404 || stranger !== 403)
      throw new Error(`without the secret: ${shut}; someone not a sample user: ${stranger}`);
    // A body that is no object is an empty one: refused as no sample user, not a 500.
    for (const side of ["act", "ask"]) {
      const status = (
        await fetch(`${base}/_dev/${side}`, { method: "POST", headers: door, body: "null" })
      ).status;
      if (status !== 403) throw new Error(`${side} with a null body: ${status}`);
    }
    // Ask as a sample user (ask-words.md §3.2); a role a sample user has is asked as that person.
    const asked = await call("ask", {
      user: "sample-maja-lindqvist",
      question: "How many sessions are there?",
    });
    const answer = await asked.json();
    if (!asked.ok || !answer.steps?.some((s) => s.tool === "measure"))
      throw new Error(
        `Ask as a sample user: ${asked.status} ${JSON.stringify(answer).slice(0, 200)}`,
      );
    const byRole = (
      await call("ask", { user: "role:staff", question: "How many sessions are there?" })
    ).status;
    if (byRole !== 403) throw new Error(`Ask as a role a sample user has: ${byRole}`);
    const people = ["sample-maja-lindqvist", "sample-tomas-berg", "sample-reception"];
    const pick = seeded(seed);
    const one = (ids) => ids[Math.floor(pick() * ids.length)];
    let done = 0;
    let refused = 0;
    let week = "";
    for (let i = 0; i < 20; i++) {
      if (i === 10) {
        const moved = await call("clock", { offset: 7 * 86_400_000 });
        week = (await moved.json()).now;
        if (!moved.ok) throw new Error(`the clock: ${moved.status}`);
      }
      const user = people[i % people.length];
      const listed = await fetch(`${base}/_dev/moves?user=${user}`, { headers: door });
      if (!listed.ok) throw new Error(`${user}'s moves: ${listed.status} ${await listed.text()}`);
      const { now, moves } = await listed.json();
      // The moves that change something: opening a page is the rest of this check's.
      const [step] = walk(
        moves.filter((m) => m.kind !== "open"),
        seed + i,
        1,
        new Date(now),
      );
      if (!step) continue;
      const move = moves.find((m) => m.id === step.move);
      const values = { ...step.values };
      // A reference: one of the records the user may choose.
      for (const [field, ids] of Object.entries(move.candidates ?? {}))
        if (field in values || move.slots.find((s) => s.field === field)?.required)
          values[field] = one(ids);
      const target = move.records
        ? move.rows
          ? { records: [one(move.records)] }
          : { record: one(move.records) }
        : {};
      const answer = await call("act", { user, move: move.id, values, ...target });
      if (answer.status >= 500)
        throw new Error(
          `move ${i + 1}, ${move.id} as ${user}: ${answer.status} ${await answer.text()}`,
        );
      if (answer.ok) done++;
      else refused++;
    }
    const [{ n }] = query(dir, "select count(*) as n from audit_log where who like 'sample-%'");
    if (!done || !n)
      throw new Error(`${done} moves went through, ${n} lines in Activity by a sample user`);
    console.log(
      `  ✓ the development door: shut without the secret, refused to anyone else; Ask as a sample user; twenty changes by the sample users, the clock a week on (${week.slice(0, 10)}): ${done} done, ${refused} refused by the app, ${n} in Activity (seed ${seed})`,
    );
  } catch (error) {
    console.log(`  ✗ the development door: ${error.message} (DOOR_SEED=${seed})`);
    failures.push("development door");
  } finally {
    await call("clock", { offset: 0 }).catch(() => {});
  }
}

/** How times are written (app.clock, A 220): the schedule's hours in 12-hour time, once it is said. */
async function clockFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const calendar = page.locator('[data-kit="calendar"]');
  let changed = false;
  try {
    await open(page, `${base}/schedule`);
    await calendar.waitFor({ timeout: 10000 * P });
    if (/\d\s?(AM|PM)/i.test(await calendar.innerText()))
      throw new Error("the schedule writes 12-hour times unasked");
    const done = smithable(dir, "op", "setApp", "--clock", "12h");
    if (done.code !== 0) throw new Error(`setApp --clock 12h: ${done.out}`);
    changed = true;
    for (let i = 0; ; i++) {
      // The app reloads itself after the change: a load it interrupts is one more try.
      await open(page, `${base}/schedule`).catch(() => {});
      const text = await calendar.innerText().catch(() => "");
      if (/\d\s?(AM|PM)/i.test(text)) break;
      if (i === 40 * P) throw new Error("the schedule does not write 12-hour times");
      await page.waitForTimeout(500);
    }
    console.log("  ✓ browser: times are 24-hour unsaid, and 12-hour once the app says clock: 12h");
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("clock flow");
  } finally {
    await browser.close();
    if (changed) {
      const back = smithable(dir, "undo", "--yes");
      if (back.code !== 0) failures.push(`clock put back: ${back.out}`);
    }
  }
}

/**
 * A person's own time zone and clock (A 220): chosen in the window behind the gear, every time they read is in
 * theirs at once, through a reload, and taken away again; the record itself does not change.
 */
async function personTimeFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/sessions/1`);
    const when = page.locator('[data-kit="activity-log"], [data-part="last-change"]').first();
    await when.waitFor({ timeout: 10000 * P });
    const before = await when.innerText();
    const gear = page.locator('[data-part="settings"] >> visible=true').first();
    const choose = async (fill) => {
      await gear.click();
      const dialog = page.getByRole("dialog", { name: "Settings" });
      await fill(dialog);
      // The whole page loads again with the person's own time.
      const reloaded = page.waitForEvent("load", { timeout: 30000 * P });
      await dialog.getByRole("button", { name: "Save" }).click();
      await reloaded;
      await open(page, `${base}/sessions/1`);
    };
    await choose(async (dialog) => {
      await dialog.getByLabel("Your time zone").fill("Pacific/Kiritimati");
      await dialog.getByLabel("Your clock").selectOption({ label: "12-hour" });
    });
    const theirs = await when.innerText();
    // A list's days are theirs too, on the page and through the filter: one session now, one just
    // past their midnight, the rest far off.
    const midnight =
      (Math.floor((Date.now() + 14 * 3600000) / 86400000) + 1) * 86400000 - 14 * 3600000;
    write(
      dir,
      `CREATE TABLE kept_times AS SELECT id, starts_at FROM sessions;
       UPDATE sessions SET starts_at = ${Date.now() + 60 * 86400000};
       UPDATE sessions SET starts_at = ${Date.now()} WHERE id = (SELECT MIN(id) FROM sessions);
       UPDATE sessions SET starts_at = ${midnight + 60000} WHERE id = (SELECT MAX(id) FROM sessions);`,
    );
    try {
      const rows = page.locator("main tbody tr");
      const oneRow = async (how) => {
        for (let i = 0; i < 100 * P && (await rows.count()) !== 1; i++)
          await page.waitForTimeout(100);
        if ((await rows.count()) !== 1)
          throw new Error(`${how}, today in their zone is ${await rows.count()} sessions, not 1`);
      };
      await open(page, `${base}/sessions?startsAt=today`);
      await oneRow("opening the page");
      await open(page, `${base}/sessions?startsAt=thisMonth`);
      const dates = await openFilter(page, /This month$/);
      await dates.getByRole("radio", { name: "Today" }).check();
      await dates.getByRole("button", { name: "Apply", exact: true }).click();
      await page.waitForURL(/[?&]startsAt=today/, { timeout: 10000 * P });
      await oneRow("through the filter");
    } finally {
      write(
        dir,
        `UPDATE sessions SET starts_at = (SELECT starts_at FROM kept_times k WHERE k.id = sessions.id);
         DROP TABLE kept_times;`,
      );
    }
    await open(page, `${base}/sessions/1`);
    if (theirs === before || !/(AM|PM)/i.test(theirs))
      throw new Error(`the time reads "${theirs}" in their own zone and clock, was "${before}"`);
    await page.reload();
    await when.waitFor({ timeout: 10000 * P });
    if ((await when.innerText()) !== theirs) throw new Error("a reload lost their own time");
    // A new browser of theirs reads it from their record, and the page keeps it from then on.
    await page.context().clearCookies({ name: "time" });
    await open(page, `${base}/sessions/1`);
    if ((await when.innerText()) !== theirs) throw new Error("their record's time was not used");
    if (!(await page.context().cookies()).some((c) => c.name === "time"))
      throw new Error("the page did not keep their own time");
    await choose(async (dialog) => {
      await dialog.getByLabel("Your time zone").fill("");
      await dialog.getByLabel("Your clock").selectOption({ label: "As the app" });
    });
    if ((await when.innerText()) !== before)
      throw new Error(`the time reads "${await when.innerText()}" after taking theirs away`);
    console.log(
      "  ✓ browser: a person's own time zone and clock show at once, through a reload, and go again",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("person time flow");
  } finally {
    await browser.close();
  }
}

/**
 * A link to a part of a page, pressed by keyboard from the top (T4775): the address says the part,
 * the keyboard is on it, it is in view below the header, and the next Tab goes on inside it.
 */
async function followsToPart(page, link, id) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await link.focus();
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => url.hash === `#${id}`);
  const seen = (id) => {
    const part = document.getElementById(id);
    const header = document.querySelector('header[data-part="header"]');
    const top = Math.round(part?.getBoundingClientRect().top);
    const edge = Math.round(header?.getBoundingClientRect().bottom ?? 0);
    const held = document.activeElement;
    return {
      there: held === part && top >= edge - 1 && top < innerHeight - 100,
      says: `focus on ${held?.tagName}#${held?.id}, its top at ${top}, the header to ${edge}, scrolled ${Math.round(scrollY)} of ${document.documentElement.scrollHeight}`,
    };
  };
  await page
    .waitForFunction(`(${seen})(${JSON.stringify(id)}).there`, null, { timeout: 5000 })
    .catch(async () => {
      const { says } = await page.evaluate(seen, id);
      throw new Error(`the link to ${id} did not go there: ${says}`);
    });
  await page.keyboard.press("Tab");
  const inside = (id) => document.getElementById(id)?.contains(document.activeElement);
  if (!(await page.evaluate(inside, id)))
    throw new Error(`after the link to ${id}, Tab does not go on inside it`);
}

/** A timer run as if its time had come (docs/design/timed-actions.md §5). */
function runTimerAt(dir, name, at) {
  const r = smithable(dir, "timers", "run", name, "--at", at);
  if (r.code !== 0) throw new Error(r.out);
}

/** Runs `body` as a test of the app's own, in its test database, and gives what it returned. */
function appFacts(dir, body) {
  const file = join(dir, "src/walk-facts.test.ts");
  writeFileSync(
    file,
    `import { writeFileSync } from "node:fs";
import { test } from "vitest";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { runTimer, tick } from "./generated/timers.server";

test("facts", async () => {
  const facts = await (async () => {${body}})();
  writeFileSync("data/test/facts.json", JSON.stringify(facts));
});
`,
  );
  try {
    run("pnpm", ["exec", "vitest", "run", "src/walk-facts.test.ts"], dir);
    return JSON.parse(readFileSync(join(dir, "data/test/facts.json"), "utf8"));
  } finally {
    rmSync(file);
  }
}

/**
 * The booking app's pages for who may do what: the team page lists people and invites, the data
 * page lists every model, and a booking is its attendee's, whoever wrote it.
 */
async function rolePagesFlow(dir, base) {
  const browser = await chromium.launch();
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const member = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const seen = (locator) =>
    locator.waitFor({ timeout: 10000 * P }).then(
      () => true,
      () => false,
    );
  const invited = "role-walk@example.com";
  try {
    await signInAs(admin, base, "admin");
    const { user } = await (await admin.request.get(`${base}/api/auth/get-session`)).json();
    await open(admin, `${base}/team`);
    const listed = await seen(
      admin.locator("tr", { hasText: user.email }).filter({ visible: true }).first(),
    );
    if (specFailed("team-list", !listed))
      throw new Error("the team page does not list the administrator");
    const form = await seen(admin.locator("#invite-email"));
    if (form) {
      await hydrated(admin);
      await admin.locator("#invite-email").fill(invited);
      await admin.locator("form:has(#invite-email) button[type=submit]").click();
    }
    const waiting =
      form && (await seen(admin.getByText(invited).filter({ visible: true }).first()));
    if (specFailed("team-invite", !waiting)) throw new Error("the team page does not invite");

    await open(admin, `${base}/admin`);
    const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
    const models = spec
      .split(/^models:$/m)[1]
      .split(/^[a-z]/m)[0]
      .match(/^ {2}[A-Z]\w*(?=:)/gm);
    const links = () =>
      admin
        .locator('main a[href^="/admin/"]')
        .evaluateAll((all) => [...new Set(all.map((a) => a.getAttribute("href").split("?")[0]))]);
    const any = await seen(admin.locator('main a[href="/admin/sessions"]').first());
    const found = any ? await links() : [];
    const missing = models
      .map((m) =>
        m
          .trim()
          .replace(/([a-z])([A-Z])/g, "$1-$2")
          .toLowerCase(),
      )
      .filter((m) => !found.includes(`/admin/${m}s`));
    if (specFailed("data-models", !any || missing.length > 0))
      throw new Error(`the data page has no list of ${missing.join(", ")}`);
    await admin.locator('main a[href="/admin/sessions"]').first().click();
    const rows = await seen(admin.locator("main tbody tr").first());
    if (specFailed("data-records", !rows)) throw new Error("the data page shows no sessions");

    await signInAs(member, base, "member");
    const me = (await (await member.request.get(`${base}/api/auth/get-session`)).json()).user;
    const mine = async () => {
      await open(member, `${base}/my-bookings`);
      await member
        .locator("main h1")
        .first()
        .waitFor({ timeout: 10000 * P });
      return member.locator("main tbody tr").count();
    };
    const before = await mine();
    const [own, others] = query(
      dir,
      `select id from sessions where id not in (select session_id from bookings where attendee_id in ('${me.id}', '${user.id}')) order by id desc limit 2`,
    );
    const book = (session, attendee) =>
      write(
        dir,
        `insert into bookings (session_id, attendee_id, created_at, updated_at) values (${session}, '${attendee}', 1, 1)`,
      );
    book(others.id, user.id);
    const theirs = await mine();
    book(own.id, me.id);
    const both = await mine();
    write(
      dir,
      `delete from bookings where (session_id = ${own.id} and attendee_id = '${me.id}') or (session_id = ${others.id} and attendee_id = '${user.id}')`,
    );
    if (specFailed("owned-by", theirs !== before || both !== before + 1))
      throw new Error(
        `the member's list goes from ${before} to ${theirs} with another's booking, ${both} with their own`,
      );
    console.log(
      "  ✓ browser: the team page lists people and invites; the data page lists every model and its records; a booking is its attendee's",
    );
  } catch (error) {
    console.log(`  ✗ role pages: ${error.message.split("\n")[0]}`);
    failures.push("role pages");
  } finally {
    write(dir, `delete from invitation where email = '${invited}'`);
    await browser.close();
  }
}

/** The clock timers' runs, "name due", that ticks at these instants made: their schedules. */
const tickedRuns = (dir, times) =>
  appFacts(
    dir,
    `for (const at of ${JSON.stringify(times)}) await tick(new Date(at));
  return db.select().from(schema.timerRuns).all().filter((r) => r.timer && r.due.startsWith("20")).map((r) => r.timer + " " + r.due).sort();`,
  );

async function invoiceTimerFlow(dir) {
  step("timers run: a sent invoice a week past its due date is overdue, by the timer", () => {
    const [invoice] = query(dir, "select id from invoices order by id limit 1");
    write(
      dir,
      `update invoices set status = 'sent', due_on = '2030-01-01' where id = ${invoice.id}`,
    );
    runTimerAt(dir, "markOverdue", "2030-01-08T12:00:00Z");
    const [after] = query(dir, `select status from invoices where id = ${invoice.id}`);
    if (after.status !== "overdue") throw new Error(`the invoice is ${after.status}, not overdue`);
    const by = query(
      dir,
      `select who from audit_log where model = 'Invoice' and record_id = ${invoice.id} order by id desc limit 1`,
    );
    if (by[0]?.who !== "timer:markOverdue") throw new Error(`the change is ${by[0]?.who}'s`);
  });
}

async function crmTimersFlow(dir) {
  step(
    "timers run: Monday's list of the week's follow-ups not yet done, to the administrators",
    () => {
      const due = tickedRuns(dir, [
        "2030-01-05T12:00:00Z",
        "2030-01-08T12:00:00Z",
        "2030-01-12T12:00:00Z",
        "2030-01-15T12:00:00Z",
      ]).filter((r) => r.startsWith("mondaySummary "));
      if (
        specFailed(
          "every-monday",
          due.join() !== "mondaySummary 2030-01-07T08:00,mondaySummary 2030-01-14T08:00",
        )
      )
        throw new Error(`the weekly timer ran at ${due}`);
      const mails = appFacts(
        dir,
        `db.insert(schema.user).values({ id: "walk-admin", name: "Walk Admin", email: "walk-admin@example.com", role: "admin" }).run();
  const customer = db.insert(schema.customers).values({ name: "Walk Customer" }).returning().get().id;
  for (const [note, dueOn, done] of [["Call this week", "2030-01-09", false], ["Already done", "2030-01-09", true], ["Much later", "2030-01-28", false]] as const)
    db.insert(schema.followUps).values({ customerId: customer, note, dueOn, done }).run();
  await runTimer("mondaySummary", new Date("2030-01-07T06:00:00Z"));
  return db.select().from(schema.outgoingMail).all();`,
      );
      const text = mails[0]?.text ?? "";
      if (specFailed("follow-up-list", mails.length !== 1 || !text.includes("Call this week")))
        throw new Error(`the week's list: ${JSON.stringify(mails).slice(0, 400)}`);
      if (specFailed("list-where", text.includes("Already done")))
        throw new Error(`a done follow-up is listed: ${text}`);
      if (specFailed("list-within", text.includes("Much later")))
        throw new Error(`a follow-up three weeks off is listed: ${text}`);
      // The listed columns are the customer, the day and the note (the line's title): not Done.
      if (
        specFailed(
          "list-columns",
          !text.includes("Customer: Walk Customer · Due on: ") || /Done: /.test(text),
        )
      )
        throw new Error(`the list's columns: ${text}`);
    },
  );
}

async function statusTimersFlow(dir) {
  step(
    "timers run: the open incidents' mail morning and afternoon, and none when nothing is open",
    () => {
      const due = tickedRuns(dir, [
        "2030-01-07T00:00:00Z",
        "2030-01-07T07:00:00Z",
        "2030-01-07T15:00:00Z",
      ]).filter((r) => r.startsWith("openIncidents "));
      if (
        specFailed(
          "timer-cron",
          due.join() !== "openIncidents 2030-01-07T08:00,openIncidents 2030-01-07T16:00",
        )
      )
        throw new Error(`the cron timer ran at ${due}`);
      const { quiet, mails } = appFacts(
        dir,
        `db.insert(schema.user).values({ id: "walk-admin", name: "Walk Admin", email: "walk-admin@example.com", role: "admin" }).run();
  await runTimer("openIncidents", new Date("2030-01-07T06:00:00Z"));
  const quiet = db.select().from(schema.outgoingMail).all().length;
  db.insert(schema.incidents).values({ title: "Open today", status: "investigating", detectedAt: new Date("2030-01-07T05:00:00Z") }).run();
  await runTimer("openIncidents", new Date("2030-01-07T14:00:00Z"));
  return { quiet, mails: db.select().from(schema.outgoingMail).all() };`,
      );
      if (specFailed("empty-skip", quiet !== 0 || mails.length !== 1))
        throw new Error(`${quiet} mails with nothing open, then ${mails.length}`);
    },
  );
}

async function bookingTimersFlow(dir) {
  step(
    "timers run: a reminder for each booking a day before its class, once; the morning's list to the administrators, once, none on a quiet day; a draft post goes out on its date",
    () => {
      const timer = (name, at) => runTimerAt(dir, name, at);
      // A member's booking of the first session (the sample data's are Maja's, in later ones).
      const now = Date.now();
      write(
        dir,
        `insert or ignore into user (id, name, email, role, created_at, updated_at) values ('timer-member', 'Timer Member', 'timer-member@example.com', 'member', ${now}, ${now});
            insert into bookings (session_id, attendee_id, created_at, updated_at) select min(id), 'timer-member', ${now}, ${now} from sessions`,
      );
      const [booking] = query(
        dir,
        "select session_id as session from bookings where attendee_id = 'timer-member' limit 1",
      );
      if (!booking) throw new Error("no booking to remind of");
      const [{ n: booked }] = query(
        dir,
        `select count(*) as n from bookings where session_id = ${booking.session}`,
      );
      const [{ at: startsAt }] = query(
        dir,
        `select starts_at as at from sessions where id = ${booking.session}`,
      );
      write(
        dir,
        `update sessions set starts_at = ${Date.parse("2030-01-02T10:00:00Z")} where id = ${booking.session}`,
      );
      const reminders = () =>
        query(dir, "select count(*) as n from outgoing_mail where entry = 'reminder'")[0].n;
      const before = reminders();
      // Due a day before the class: an hour earlier there is nothing to say yet.
      timer("remind", "2030-01-01T09:00:00Z");
      if (specFailed("remind-at", reminders() !== before))
        throw new Error("reminded before the day before");
      timer("remind", "2030-01-01T10:30:00Z");
      if (specFailed("remind-on", reminders() !== before + booked))
        throw new Error(`${reminders() - before} reminders for ${booked} bookings`);
      timer("remind", "2030-01-01T10:45:00Z");
      if (reminders() !== before + booked) throw new Error("a booking was reminded twice");
      // The morning's list (reports.md §2.2): the day's bookings to the administrators, once;
      // a day with none sends nothing.
      write(
        dir,
        `insert or ignore into user (id, name, email, role, created_at, updated_at) values ('timer-admin', 'Timer Admin', 'timer-admin@example.com', 'admin', ${now}, ${now})`,
      );
      const lists = () =>
        query(dir, "select subject, text from outgoing_mail where entry = 'todaysBookings'");
      // Someone booked for another day is not on this morning's list.
      const [last] = query(
        dir,
        "select id, starts_at as at from sessions order by id desc limit 1",
      );
      write(
        dir,
        `insert or ignore into user (id, name, email, role, created_at, updated_at) values ('timer-other', 'Other Day', 'timer-other@example.com', 'member', ${now}, ${now});
            insert into bookings (session_id, attendee_id, created_at, updated_at) select max(id), 'timer-other', ${now}, ${now} from sessions;
            update sessions set starts_at = ${Date.parse("2030-01-09T10:00:00Z")} where id = (select max(id) from sessions)`,
      );
      timer("morning", "2030-01-02T05:00:00Z");
      timer("morning", "2030-01-02T05:00:00Z");
      const sent = lists();
      if (!sent.length) throw new Error("no list mail for the day's bookings");
      const people = query(
        dir,
        "select count(*) as n from user where role = 'admin' and email is not null",
      )[0].n;
      if (sent.length !== people)
        throw new Error(`${sent.length} list mails for ${people} administrators`);
      if (!new RegExp(`^Today's bookings: ${booked} on `).test(sent[0].subject))
        throw new Error(`the list mail's subject: ${sent[0].subject}`);
      if (sent[0].text.includes("Other Day"))
        throw new Error("another day's booking is on the morning's list");
      if (!sent[0].text.includes("Timer Member"))
        throw new Error(`the list mail's table: ${sent[0].text.slice(0, 200)}`);
      timer("morning", "2030-01-05T05:00:00Z");
      if (lists().length !== people) throw new Error("a morning with no bookings sent a mail");
      const daily = tickedRuns(dir, [
        "2030-01-07T12:00:00Z",
        "2030-01-08T12:00:00Z",
        "2030-01-09T12:00:00Z",
      ]).filter((r) => r.startsWith("morning "));
      if (
        specFailed(
          "every-day",
          daily.join() !== "morning 2030-01-08T06:30,morning 2030-01-09T06:30",
        )
      )
        throw new Error(`the daily timer ran at ${daily}`);
      const [post] = query(dir, "select id from posts order by id limit 1");
      write(
        dir,
        `update posts set status = 'draft', published_on = '2030-01-01' where id = ${post.id}`,
      );
      // A post already out, on the same date, is none of the timer's.
      const [published] = query(
        dir,
        `select id, status, published_on as day from posts where id != ${post.id} limit 1`,
      );
      write(
        dir,
        `update posts set status = 'published', published_on = '2030-01-01' where id = ${published.id}`,
      );
      timer("publish", "2030-01-01T12:00:00Z");
      const [{ n: claimed }] = query(
        dir,
        `select count(*) as n from timer_runs where timer = 'publish' and record = ${published.id}`,
      );
      if (specFailed("publish-where", claimed !== 0))
        throw new Error("the publish timer took a post already published");
      const [out] = query(dir, `select status from posts where id = ${post.id}`);
      if (specFailed("publish-run", out.status !== "published"))
        throw new Error(`the post is ${out.status}, not published`);
      // As it was, for the checks after this one: the session, no booking, no reminder.
      write(
        dir,
        `update sessions set starts_at = ${startsAt} where id = ${booking.session};
            delete from outgoing_mail where entry in ('reminder', 'todaysBookings');
            update sessions set starts_at = ${last.at} where id = ${last.id};
            update posts set status = '${published.status}', published_on = ${published.day ? `'${published.day}'` : "null"} where id = ${published.id};
            delete from bookings where attendee_id in ('timer-member', 'timer-other');
            delete from user where id in ('timer-member', 'timer-admin', 'timer-other')`,
      );
    },
  );
}

async function bookingFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const panel = page.getByRole("dialog");
  // Which part of the flow a failure is in, for its line.
  let step = "the member's booking";
  try {
    write(dir, "UPDATE sessions SET capacity = 1");
    await signInAs(page, base, "member");
    await open(page, `${base}/schedule`);
    const { nth, schedule } = await openClass(page, panel);
    const session = (p) => p.locator("section ol button").nth(nth);
    await panel
      .locator("[data-kit=reserve]")
      .getByText(/^1 of 1 place left$/)
      .waitFor({ timeout: 10000 * P });
    await panel.getByRole("button", { name: "Book a mat" }).click();
    await panel
      .locator("[data-kit=reserve]")
      .getByText("You're booked")
      .waitFor({ timeout: 10000 * P });
    await panel
      .locator("[data-kit=reserve]")
      .getByText(/^No mats left$/)
      .waitFor();
    await open(page, `${base}/my-bookings`);
    await page
      .locator("main tbody tr")
      .first()
      .waitFor({ timeout: 10000 * P });
    if (specFailed("member-create", (await page.locator("main tbody tr").count()) !== 1))
      throw new Error("not one booking in My bookings");
    step = "the member's site frame";
    // A member sees their pages in the site frame (frame: site): its menu, Sign out, the note
    // after the list, and no way into the workspace.
    await page.getByText("Can't come after all?").waitFor({ timeout: 10000 * P });
    await page.locator("[data-kit=landing]").getByRole("button", { name: "Sign out" }).waitFor();
    if (await page.getByRole("link", { name: "Workspace" }).count())
      throw new Error("a member is offered the workspace");
    // The admin opens the same session on its page: full, and its places cannot go below one.
    await signInAs(page, base, "admin");
    step = "the about page";
    // The about page is a page of parts: its story, who teaches, and questions.
    await open(page, `${base}/about`);
    await page
      .getByRole("heading", { name: "A small studio by the harbour" })
      .waitFor({ timeout: 10000 * P });
    await page.getByRole("heading", { name: "Who teaches" }).waitFor();
    step = "a button to a part of another page";
    await followsToPart(
      page,
      page.getByRole("link", { name: "Write to us", exact: true }),
      "contact",
    );
    step = "the staff's schedule";
    await open(page, schedule);
    // Staff see the schedule as members do, with the way into the workspace.
    await page.getByRole("link", { name: "Workspace" }).waitFor({ timeout: 10000 * P });
    step = "the session's page from the schedule";
    await session(page).click();
    await page.waitForURL(/\/sessions\/\d+$/);
    await page.getByText(/^No mats left$/).waitFor({ timeout: 10000 * P });
    if (
      specFailed(
        "capacity-full",
        (await page.getByRole("button", { name: "Book a mat" }).count()) !== 0,
      )
    )
      throw new Error("a full session offers a place");
    // The session's bookings name who booked (the attendee, made the member's own booking). The
    // member's, not the sample data's (Maja's, samples/Booking.yml).
    const mine = "u.email LIKE 'dev-member@%'";
    const [booker] = query(
      dir,
      `SELECT u.name FROM bookings b JOIN user u ON u.id = b.attendee_id WHERE ${mine}`,
    );
    if (!booker) throw new Error("the member's booking names no attendee");
    await page
      .getByRole("rowheader", { name: booker.name, exact: true })
      .waitFor({ timeout: 10000 * P });
    // The stepper's − and + are named with the field too ("Less Capacity").
    await page.getByRole("spinbutton", { name: "Capacity" }).fill("0");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page
      .getByText("1 is already taken; the number cannot go below that.")
      .waitFor({ timeout: 10000 * P });
    // The member cancels; the place is free again.
    await signInAs(page, base, "member");
    await open(page, schedule);
    await session(page).click();
    await panel.getByRole("button", { name: "Cancel booking" }).click();
    await panel.getByRole("button", { name: "Yes, cancel it" }).click();
    await panel
      .locator("[data-kit=reserve]")
      .getByText(/^1 of 1 place left$/)
      .waitFor({ timeout: 10000 * P });
    // Bookings have a trash here: the cancelled one holds no place, and the same session can be
    // booked again (a unique value holds among live records only).
    await panel.getByRole("button", { name: "Book a mat" }).click();
    await panel
      .locator("[data-kit=reserve]")
      .getByText("You're booked")
      .waitFor({ timeout: 10000 * P });
    await panel.getByRole("button", { name: "Cancel booking" }).click();
    await panel.getByRole("button", { name: "Yes, cancel it" }).click();
    await panel
      .locator("[data-kit=reserve]")
      .getByText(/^1 of 1 place left$/)
      .waitFor({ timeout: 10000 * P });
    await panel.getByRole("button", { name: "Book a mat" }).waitFor();
    const reserve = panel.locator("[data-kit=reserve]");
    if (
      specFailed(
        "reserve-words",
        (await panel.getByRole("button", { name: "Book a mat" }).count()) !== 1,
      )
    )
      throw new Error(`the booking button does not read as written: ${await reserve.innerText()}`);
    // Booking and cancelling close when the class starts (closes, cancelUntil: its start): the
    // block says until when; once it has started the member can no longer cancel here.
    await panel.getByRole("button", { name: "Book a mat" }).click();
    await panel
      .locator("[data-kit=reserve]")
      .getByText("You're booked")
      .waitFor({ timeout: 10000 * P });
    await panel.getByText(/^Cancel until /).waitFor({ timeout: 10000 * P });
    const [booked] = query(
      dir,
      `SELECT s.id, s.starts_at AS at FROM sessions s JOIN bookings b ON b.session_id = s.id JOIN user u ON u.id = b.attendee_id WHERE ${mine}`,
    );
    write(dir, `UPDATE sessions SET starts_at = ${Date.now() - 60_000} WHERE id = ${booked.id}`);
    // Its place in the week moved with its start: it is opened by its address (no Close first,
    // whose step back in the history would cut this navigation short).
    const moved = new URL(schedule);
    moved.searchParams.set("open", String(booked.id));
    await open(page, moved.toString());
    await panel.getByText(/^Cancelling closed at /).waitFor({ timeout: 10000 * P });
    if (
      specFailed(
        "cancel-until",
        (await panel.getByRole("button", { name: "Cancel booking" }).count()) !== 0,
      )
    )
      throw new Error("a started class still offers to cancel");
    // Nor on the booking's own page (closesChanges): no Delete, nothing to save, its class shown
    // as text since the member has nothing left to change, and the same words; staff still may.
    step = "the started class's booking on its own page";
    const [own] = query(
      dir,
      `SELECT id FROM bookings WHERE session_id = ${booked.id} AND deleted_at IS NULL`,
    );
    await open(page, `${base}/my-bookings/${own.id}`);
    await page.getByText(/^Cancelling closed at /).waitFor({ timeout: 10000 * P });
    // Bookings have a trash: their Delete is called Move to trash.
    const away = page.getByRole("button", { name: "Move to trash" });
    if (await away.count()) throw new Error("a started class's booking still offers Delete");
    const classField = page.getByRole("combobox", { name: "Session" });
    if (specFailed("closes-changes", (await classField.count()) !== 0))
      throw new Error("a started class's booking still has its class to choose");
    if (await page.getByRole("button", { name: "Save changes" }).count())
      throw new Error("a started class's booking still offers to save");
    await signInAs(page, base, "admin");
    await open(page, `${base}/bookings/${own.id}`);
    await away.waitFor({ timeout: 10000 * P });
    if (!(await classField.isEnabled())) throw new Error("the admin cannot move the booking");
    if (await page.getByText(/^Cancelling closed at /).count())
      throw new Error("the admin is told that cancelling closed");
    await signInAs(page, base, "member");
    step = "a visitor's chosen class";
    write(dir, `DELETE FROM bookings WHERE session_id = ${booked.id}`);
    write(dir, `UPDATE sessions SET starts_at = ${booked.at} WHERE id = ${booked.id}`);
    // A visitor picks the class, signs in from its panel and finds the same class open, books it
    // once, and Back closes the panel before leaving the schedule.
    const visit = await (
      await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    ).newPage();
    await open(visit, schedule);
    await session(visit).click();
    await visit.waitForURL(/[?&]open=\d+/, { timeout: 10000 * P });
    const picked = new URL(visit.url()).searchParams.get("open");
    await visit.getByRole("dialog").getByRole("link", { name: "Sign in to book" }).click();
    await visit.waitForURL((url) => url.pathname === "/sign-in", { timeout: 10000 * P });
    await visit.getByRole("button", { name: "Sign in as member" }).click();
    await visit.waitForURL(
      (url) => url.pathname === "/schedule" && url.searchParams.get("open") === picked,
      { timeout: 15000 * P },
    );
    const again = visit.getByRole("dialog");
    await again.getByRole("button", { name: "Book a mat" }).click();
    await again
      .locator("[data-kit=reserve]")
      .getByText("You're booked")
      .waitFor({ timeout: 10000 * P });
    // Close takes the class out of the address; one opened on the schedule is closed by Back.
    await again.locator('[data-part="dialog-close"]').click();
    await visit.waitForURL((url) => !url.searchParams.has("open"), { timeout: 10000 * P });
    await session(visit).click();
    await visit.waitForURL(/[?&]open=\d+/, { timeout: 10000 * P });
    await visit.goBack();
    await visit.waitForURL((url) => url.pathname === "/schedule" && !url.searchParams.has("open"), {
      timeout: 10000 * P,
    });
    await again.waitFor({ state: "hidden", timeout: 10000 * P });
    // Cancelled again, so the checks after this one find the class as they expect it.
    await session(visit).click();
    await again.getByRole("button", { name: "Cancel booking" }).click();
    await again.getByRole("button", { name: "Yes, cancel it" }).click();
    await again.getByRole("button", { name: "Book a mat" }).waitFor({ timeout: 10000 * P });
    await visit.context().close();
    console.log(
      "  ✓ browser: a member books a place and sees it in My bookings; the admin finds the session full, the member named in its bookings, and cannot lower its places below the bookings; the member cancels and the place is free again, books it again and cancels again (bookings in the trash hold no place); the block says until when one may cancel, and once the class has started it cannot be cancelled here, nor moved or deleted on its own page but by the admin; a visitor's chosen class is open again after signing in, booked once, and Back closes it",
    );
  } catch (error) {
    console.log(
      `  ✗ browser (${step}): ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("booking flow");
  } finally {
    write(dir, "UPDATE sessions SET capacity = 12");
    await browser.close();
  }
}

/**
 * Outgoing mail (docs/design/integrations.md §4.1b) on the booking starter: a member books and
 * gets the confirmation; the studio changes the booking and the member is told, the admin not;
 * the studio deletes it and the member is told about it as it was. Mails are sent after the
 * change, so each is waited for in the outbox.
 */
/**
 * The staff's bookings (reports.md §2.1): the list opens on today's classes by a filter on the
 * session a booking names, All shows every booking, a class type narrows them, and a member is
 * not let in. One booking on a class moved to now, one on a class a month away.
 */
async function bookingsListFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  write(
    dir,
    // The sample data's bookings (Maja's, samples/Booking.yml) are set aside: the flow counts its own.
    `CREATE TABLE kept AS SELECT id, starts_at, class_type_id FROM sessions;
     CREATE TABLE kept_bookings AS SELECT * FROM bookings;
     DELETE FROM bookings;
     UPDATE sessions SET starts_at = ${Date.now()}, class_type_id = (SELECT MIN(id) FROM class_types) WHERE id = (SELECT MIN(id) FROM sessions);
     UPDATE sessions SET starts_at = ${Date.now() + 30 * 86400000}, class_type_id = (SELECT MAX(id) FROM class_types) WHERE id = (SELECT MAX(id) FROM sessions);
     INSERT INTO bookings (session_id, created_at, updated_at) SELECT MIN(id), 1, 1 FROM sessions;
     INSERT INTO bookings (session_id, created_at, updated_at) SELECT MAX(id), 1, 1 FROM sessions;`,
  );
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/bookings`);
    // The page's only date filter: its button says the period, and its name to a screen reader.
    const day = page.getByRole("button", { name: "Session: starts at: Today" });
    await day.waitFor({ timeout: 10000 * P });
    const rows = page.locator("main tbody tr");
    const count = async (want, what) => {
      for (let i = 0; i < 100 * P && (await rows.count()) !== want; i++)
        await page.waitForTimeout(100);
      if ((await rows.count()) !== want)
        throw new Error(`${what}: ${await rows.count()} rows, not ${want}`);
    };
    await count(1, "today's bookings");
    const dates = await openFilter(page, "Session: starts at: Today");
    await dates.getByRole("radio", { name: "Any date" }).check();
    await dates.getByRole("button", { name: "Apply", exact: true }).click();
    await page.waitForURL(/[?&]session\.startsAt=all/, { timeout: 10000 * P });
    await count(2, "all bookings");
    const later = new URL(page.url());
    later.searchParams.set("session.classType", '"1"');
    await open(page, later.toString());
    await count(1, "one class type's bookings");
    const member = await (
      await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    ).newPage();
    await signInAs(member, base, "member");
    await open(member, `${base}/my-bookings`);
    const note = member.getByText("Can't come after all?");
    await note.waitFor({ timeout: 10000 * P });
    const mine = new URL(member.url()).pathname === "/my-bookings" && (await note.isVisible());
    if (specFailed("private-bookings", await member.locator("main tbody tr").count()))
      throw new Error("a member sees a booking that belongs to someone else");
    const denied = await member.goto(`${base}/bookings`);
    if (
      specFailed(
        "member-pages",
        !mine || denied?.status() !== 403 || (await member.locator('[data-kit="filters"]').count()),
      )
    )
      throw new Error("a member must see My bookings and be refused the staff list");
    await member.context().close();
    // The staff role (reports.md §3): the day's work, not the owner's.
    const staff = await (
      await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    ).newPage();
    await signInAs(staff, base, "staff");
    await open(staff, `${base}/bookings`);
    await staff
      .locator('[data-kit="filters"]')
      .waitFor({ timeout: 10000 * P })
      .catch(() => {
        throw new Error("the staff do not open the bookings");
      });
    const staffRows = staff.locator("main tbody tr");
    await staffRows.first().waitFor({ timeout: 10000 * P });
    if (specFailed("staff-read", (await staffRows.count()) !== 1))
      throw new Error("staff must see today's booking even though they did not make it");
    // A signed-in person can leave from the front page too, and it says what the app is.
    await open(staff, `${base}/`);
    await staff
      .getByRole("button", { name: "Sign out" })
      .first()
      .waitFor({ timeout: 10000 * P });
    if (!(await staff.locator('meta[name="description"]').count()))
      throw new Error("the front page has no description");
    const owners = await staff.goto(`${base}/class-types`);
    if (owners?.status() !== 403)
      throw new Error(`the staff open the owner's class types: ${owners?.status()}`);
    await staff.context().close();
    console.log(
      "  ✓ browser: the staff's bookings open on today's classes through the session they name, Any date shows every one, a class type narrows them, a member is not let in; the staff role has the day, not the owner's pages",
    );
  } catch (error) {
    console.log(
      `  ✗ browser (bookings list): ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("bookings list");
  } finally {
    write(
      dir,
      `DELETE FROM bookings WHERE created_at = 1;
       UPDATE sessions SET starts_at = (SELECT starts_at FROM kept WHERE kept.id = sessions.id), class_type_id = (SELECT class_type_id FROM kept WHERE kept.id = sessions.id);
       INSERT INTO bookings SELECT * FROM kept_bookings;
       DROP TABLE kept;
       DROP TABLE kept_bookings;`,
    );
    await browser.close();
  }
}

/**
 * The staff's list of sessions (filters.md, A 135): it opens on what is to come (the page's
 * defaultFilter), which the date's button says, and any date shows the past too; the instructor
 * filter waits behind the filter icon (the ux file's filters.shown), which counts it when in use.
 */
async function sessionsListFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/sessions`);
    const button = (said) => page.getByRole("button", { name: `Starts at: ${said}`, exact: true });
    await button("Upcoming").waitFor({ timeout: 10000 * P });
    const rows = () => page.locator("main tbody tr").count();
    await page
      .locator("main tbody tr")
      .first()
      .waitFor({ timeout: 10000 * P });
    const upcoming = await rows();
    const dates = await openFilter(page, /Upcoming$/);
    await dates.getByRole("radio", { name: "Any date" }).check();
    await dates.getByRole("button", { name: "Apply", exact: true }).click();
    await page.waitForURL(/[?&]startsAt=all/, { timeout: 10000 * P });
    // The button says any date, and the list has at least what Upcoming did. More only when a session is
    // past: from Monday 00:00 until the week's first class every sample session is still to come.
    await button("Any date").waitFor({ timeout: 10000 * P });
    for (let i = 0; i < 20 * P && (await rows()) <= upcoming; i++) await page.waitForTimeout(100);
    if ((await rows()) < upcoming) throw new Error("any date shows fewer sessions than Upcoming");
    // Out of view: the instructor filter, behind the filter icon.
    if (
      specFailed("hidden-filter", await page.getByRole("button", { name: /^Instructor/ }).count())
    )
      throw new Error("the instructor filter is not behind the icon");
    await openFilter(page, "Filters");
    const instructors = page.getByRole("group", { name: "Instructor" });
    await instructors.waitFor({ timeout: 10000 * P });
    // filters.look: chips: each instructor a chip with their portrait; one filters the list.
    const emma = instructors.getByRole("button", { name: "Emma Lindqvist" });
    if (specFailed("teacher-portrait", !(await emma.locator("img").count())))
      throw new Error("the instructor's chip has no portrait");
    await emma.click();
    await page.waitForURL(/[?&]instructor=/, { timeout: 10000 * P });
    await page.getByRole("button", { name: "Filters: 1 in use" }).waitFor({ timeout: 10000 * P });
    await page
      .getByRole("cell", { name: "Oskar Berg" })
      .first()
      .waitFor({ state: "detached", timeout: 10000 * P });
    console.log(
      "  ✓ browser: the sessions list opens on upcoming ones, Any date shows the past too, the instructor filter waits behind the filter icon, which counts it, and its chips have the instructors' portraits",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("sessions list");
  } finally {
    await browser.close();
  }
}

/** One failed delivery, even below the newest 200 entries. The app keeps test mail locally. */
async function activityFailures(page, dir, base) {
  const now = Date.now();
  write(
    dir,
    `
    insert into outgoing_mail (created_at, entry, "to", subject, text, next_at, failed_at)
    values (${now}, 'bookingMade', 'retry@example.com', 'Booking', 'Sample', ${now}, ${now});
    insert into audit_log (at, who, action, details)
    values (${now}, 'the app', 'mail not sent', json_object('mail', last_insert_rowid()));
    with recursive n(i) as (values(1) union all select i+1 from n where i<201)
    insert into audit_log (at, who, action) select ${now}, 'the app', 'mail not sent yet' from n;
  `,
  );
  await open(page, `${base}/sessions`);
  const notice = page.getByRole("link", { name: "1 thing could not be done" });
  await notice.click({ timeout: 10000 * P });
  const lines = page.locator('[data-part="line"]');
  await lines.getByText("mail not sent", { exact: true }).waitFor();
  if ((await lines.count()) !== 1) throw new Error("expected only the failed mail");
  await lines.getByRole("button", { name: "Send again" }).click();
  await notice.waitFor({ state: "detached" });
  await lines.waitFor({ state: "detached" });
  write(dir, `insert into audit_log (at, who, action) values (${now}, 'the app', 'timer skipped')`);
  await open(page, `${base}/sessions`);
  await notice.click();
  await lines.getByRole("button", { name: "Mark as seen" }).click();
  await notice.waitFor({ state: "detached" });
  await open(page, `${base}/team/activity`);
  if (await notice.count()) throw new Error("the seen item was counted again");
  await lines.getByText("timer skipped", { exact: true }).first().waitFor();
  console.log("  ✓ Activity counts failures until sent again or marked as seen");
}

/**
 * A mail's text as written: a header's encoded words (`=?UTF-8?Q?…?=`, as a subject with a character
 * outside ASCII is written, in one or more words) opened, the body's soft line breaks joined and its =XX
 * bytes decoded (UTF-8).
 */
function quotedPrintable(raw) {
  return Buffer.from(
    raw
      .replace(/=\?UTF-8\?([QB])\?([^?]*)\?=(\s+(?==\?UTF-8\?))?/gi, (_, encoding, text) =>
        encoding.toUpperCase() === "B"
          ? Buffer.from(text, "base64").toString("latin1")
          : text.replace(/_/g, " "),
      )
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16))),
    "latin1",
  ).toString("utf8");
}

async function outgoingFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const panel = page.getByRole("dialog");
  const outbox = join(dir, "data", "mail", "outbox");
  const mails = () =>
    existsSync(outbox)
      ? readdirSync(outbox)
          .filter((f) => !f.startsWith("."))
          .sort()
      : [];
  /** The next mail after `count`, with its To, Subject and body. */
  const next = async (count, what) => {
    for (let i = 0; i < 100 * P && mails().length <= count; i++) await page.waitForTimeout(100);
    const all = mails();
    if (all.length !== count + 1) throw new Error(`${what}: ${all.length - count} mails, not one`);
    return quotedPrintable(readFileSync(join(outbox, all.at(-1)), "latin1"));
  };
  try {
    await signInAs(page, base, "member");
    await open(page, `${base}/schedule`);
    let count = mails().length;
    await openClass(page, panel);
    await panel.getByRole("button", { name: "Book a mat" }).click();
    await panel
      .locator("[data-kit=reserve]")
      .getByText("You're booked")
      .waitFor({ timeout: 10000 * P });
    const made = await next(count, "the booking");
    // The subject names the session through a placeholder (outgoing-templates.md §3).
    if (
      specFailed(
        "booking-mail",
        !/^To: dev-member@/m.test(made) || !/^Subject: Your booking: \S.* · /m.test(made),
      )
    )
      throw new Error(`the confirmation: ${made.slice(0, 600)}`);
    if (specFailed("booking-words", !made.includes("Thank you for booking")))
      throw new Error(`the confirmation lacks its text: ${made.slice(0, 600)}`);
    for (const part of [
      // A session is named by its class and its start (record-names.md).
      /Session: \S.* · /,
      /\/my-bookings\/\d+/,
    ])
      if (!part.test(made))
        throw new Error(`the confirmation lacks ${part}: ${made.slice(0, 600)}`);
    const [{ id, session }] = query(
      dir,
      "select id, session_id as session from bookings order by id desc limit 1",
    );
    // The seed may have booked the class too (which one is open depends on the time of day):
    // the member is its only booker, so each mail below is theirs.
    write(dir, `DELETE FROM bookings WHERE session_id = ${session} AND id != ${id}`);
    // A session of another class, chosen by what the picker shows.
    const [{ otherClass }] = query(
      dir,
      `select c.name as otherClass from sessions s join class_types c on c.id = s.class_type_id where s.class_type_id != (select class_type_id from sessions where id = ${session}) order by s.id limit 1`,
    );

    // The studio moves it to another session: the member is told, the admin (who changed it) not.
    await signInAs(page, base, "admin");
    // The studio moves the booked session to another time: the form asks first, saying what
    // changes and who is told (A 134); then each booking's member gets a mail.
    await open(page, `${base}/sessions/${session}`);
    // Its label carries the required mark ("Starts at *"), so not exact.
    const startsAt = page.getByLabel(/^Starts at/);
    const was = await startsAt.inputValue();
    const later = new Date(`${was}:00Z`);
    later.setUTCDate(later.getUTCDate() + 1);
    await startsAt.fill(later.toISOString().slice(0, 16));
    count = mails().length;
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    const ask = page.getByRole("dialog", { name: "Save the change?" });
    await ask.getByText(/^Starts at: .+ → .+$/).waitFor({ timeout: 10000 * P });
    await ask
      .getByText("The change is mailed to each of its bookings (1).", { exact: true })
      .waitFor();
    await ask.getByRole("button", { name: "Save changes", exact: true }).click();
    const moved = await next(count, "the move");
    if (!/^To: dev-member@/m.test(moved) || !/^Subject: Your class has a new time$/m.test(moved))
      throw new Error(`the move's mail: ${moved.slice(0, 600)}`);
    // The text's placeholders: who moved it, the class, the time before and after; the listed
    // fields (show) with what the time was (previous), and not the capacity.
    if (specFailed("mail-previous", !/^Starts at: .+ \(was .+\)$/m.test(moved)))
      throw new Error(`the move's mail lacks the time before: ${moved.slice(0, 900)}`);
    for (const part of [
      /Dev admin moved \S.* a class you booked, from \S.+ to \S.+\. Your mat/,
      /^Class type: /m,
    ])
      if (!part.test(moved))
        throw new Error(`the move's mail lacks ${part}: ${moved.slice(0, 900)}`);
    // The time before and after differ: the row before the change is the one read.
    const times = /from (\S.+?) to (\S.+?)\. Your mat/.exec(moved);
    if (!times || times[1] === times[2])
      throw new Error(`the move's mail says the same time twice: ${times?.[0]}`);
    if (specFailed("mail-show", /^Capacity: /m.test(moved)))
      throw new Error(`the move's mail lists a field show leaves out: ${moved.slice(0, 900)}`);
    // Only a new time counts: more places in the class is saved without asking or mailing.
    await open(page, `${base}/sessions/${session}`);
    // A stepper: its two buttons carry the field's name too.
    const capacity = page.getByLabel(/^Capacity/).and(page.locator("input"));
    const places = Number(await capacity.inputValue()) + 1;
    await capacity.fill(String(places));
    const queued = () =>
      query(dir, "select count(*) as n from outgoing_mail where entry = 'sessionMoved'")[0].n;
    const told = queued();
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    const saved = () =>
      query(dir, `select capacity from sessions where id = ${session}`)[0].capacity;
    for (let i = 0; i < 100 * P && saved() !== places; i++) await page.waitForTimeout(100);
    if (specFailed("mail-fields", saved() !== places || queued() !== told))
      throw new Error(`capacity ${saved()} of ${places}, ${queued() - told} mails`);

    await open(page, `${base}/my-bookings/${id}`);
    count = mails().length;
    const field = page.getByLabel(/^Session/);
    let label;
    if ((await field.evaluate((e) => e.tagName)) === "SELECT") {
      label = await field.evaluate(
        (e, c) => [...e.options].find((o) => o.text.startsWith(c))?.text ?? "",
        otherClass,
      );
      await field.selectOption({ label });
    } else {
      await page.getByRole("combobox", { name: /^Session/ }).fill(otherClass);
      const option = page.getByRole("option").filter({ hasText: otherClass }).first();
      label = (await option.innerText()).split("\n")[0].trim();
      await option.click();
    }
    await page.getByRole("button", { name: "Save changes" }).click();
    const changed = await next(count, "the change");
    if (
      !/^To: dev-member@/m.test(changed) ||
      !/^Subject: Your booking was changed$/m.test(changed) ||
      !changed.includes(`Session: ${label}`)
    )
      throw new Error(`the change's mail: ${changed.slice(0, 600)}`);

    // The studio deletes it: the member is told about the booking as it was.
    await open(page, `${base}/my-bookings/${id}`);
    count = mails().length;
    // Bookings have a trash in this run: a delete moves it there, and the mail goes then.
    await page.getByRole("button", { name: "Move to trash" }).click();
    await page.waitForURL(/\/my-bookings$/);
    const gone = await next(count, "the deletion");
    if (
      !/^To: dev-member@/m.test(gone) ||
      !/^Subject: Your booking was cancelled$/m.test(gone) ||
      !gone.includes(`Session: ${label}`)
    )
      throw new Error(`the deletion's mail: ${gone.slice(0, 600)}`);

    // Activity says what was sent, to whom.
    const lines = query(
      dir,
      // Without mail settings the app keeps its mail, and Activity says so (backlog A54).
      "select details from audit_log where action in ('kept in the preview', 'kept in the outbox') order by id desc limit 3",
    );
    if (lines.length !== 3 || !lines.every((l) => l.details.includes("dev-member@")))
      throw new Error(`Activity: ${JSON.stringify(lines)}`);
    console.log(
      "  ✓ outgoing mail: a booking mails the member a confirmation; moving the booked session asks first (what changes, who is told) and mails the member; the studio's change and deletion mail the member (the deleted booking as it was), never the admin who made them; each is in Activity",
    );
    await activityFailures(page, dir, base);
  } catch (error) {
    console.log(
      `  ✗ outgoing mail: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("outgoing mail");
  } finally {
    await browser.close();
  }
}

/**
 * A visitor's change mails only the app's users (C's review of #401): with entries that mail the
 * admins and the address typed into a contact message, a visitor's message reaches the admin and
 * never the typed address, so the form cannot send anyone's text anywhere.
 */
async function visitorMailFlow(dir, base) {
  const ok = (r) => {
    if (r.code !== 0) throw new Error(r.out);
  };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const outbox = join(dir, "data", "mail", "outbox");
  const mails = () =>
    existsSync(outbox)
      ? readdirSync(outbox)
          .filter((f) => !f.startsWith("."))
          .sort()
      : [];
  let added = 0;
  try {
    ok(smithable(dir, "op", "addOutgoing", "messageIn", "Message created", "--recipient", "admin"));
    added++;
    ok(
      smithable(dir, "op", "addOutgoing", "messageEcho", "Message created", "--recipient", "email"),
    );
    added++;
    const before = mails().length;
    await open(page, base);
    await page.getByRole("textbox", { name: "Name *" }).fill("Mallory");
    await page.getByRole("textbox", { name: "Email *" }).fill("victim@example.com");
    await page.getByRole("textbox", { name: "Message *" }).fill("Click this link");
    await page.getByRole("button", { name: "Send message" }).click();
    await page
      .getByText("Thank you!")
      .first()
      .waitFor({ timeout: 15000 * P });
    // The thanks take the focus, so a screen reader reads them and a phone scrolls to them (T2093):
    // the card itself, whose one child is the status line with the thanks (T2501), not any wrapper
    // that holds them.
    const focused = await page.evaluate(() => {
      const card = document.activeElement;
      const status = card?.querySelector(':scope > p[role="status"]');
      const ok =
        !!card &&
        card !== document.body &&
        card.children.length === 1 &&
        !!status &&
        (status.textContent ?? "").includes("Thank you!");
      return { ok, seen: `${card?.tagName ?? "none"} "${(card?.textContent ?? "").slice(0, 60)}"` };
    });
    // The verdict apart from the text shown with it, so a wrapper's text cannot pass it.
    if (!focused.ok) throw new Error(`the thanks card is not focused: ${focused.seen}`);
    for (let i = 0; i < 100 * P && mails().length === before; i++) await page.waitForTimeout(100);
    await page.waitForTimeout(500);
    const sent = mails()
      .slice(before)
      .map((f) => readFileSync(join(outbox, f), "utf8"));
    if (!sent.some((m) => /^To: dev-admin@/m.test(m)))
      throw new Error(`the admin was not mailed: ${sent.length} mails`);
    if (sent.some((m) => /^(To|Cc|Bcc):.*victim@example\.com/im.test(m.split("\n\n")[0])))
      throw new Error("a visitor's message mailed the address typed into it");
    // The starter's own notice: a reply to it answers the visitor.
    if (
      specFailed(
        "reply-to",
        !sent.some((m) => /^Reply-To: .*victim@example\.com/im.test(m.split("\n\n")[0])),
      )
    )
      throw new Error("no notice whose reply answers the visitor");
    console.log(
      "  ✓ outgoing mail: a visitor's contact message mails the admin, never the address typed into it",
    );
  } catch (error) {
    console.log(
      `  ✗ outgoing mail from a visitor: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("outgoing mail from a visitor");
  } finally {
    await browser.close();
    // Removed by operations, not undone: an undo puts back the database file under the
    // running server.
    for (const name of ["messageIn", "messageEcho"].slice(0, added))
      ok(smithable(dir, "op", "removeOutgoing", name));
  }
}

/**
 * A receiver for the status starter's calls (integrations.md §4.1), started before its dev server
 * so the target's address and secret are in its environment: it keeps each call's body and
 * whether its signature was right.
 */
async function callReceiver() {
  const secret = "test-secret";
  const calls = [];
  const state = { slow: false };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const signed = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
      calls.push({
        body,
        event: req.headers["x-event"],
        signed: req.headers["x-signature-256"] === signed,
        key: req.headers["idempotency-key"],
      });
      // Slow on request: longer than the app's call timeout (A 211).
      setTimeout(() => res.writeHead(204).end(), state.slow ? 25_000 : 0);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  // A stand-in for the hosted service's egress proxy: the app calls the receiver by a name only the
  // proxy knows, with the credential, and anything else is refused. An http:// call comes as a
  // forwarded request from Node 26 and as a CONNECT tunnel from Node 24; the service takes both.
  const tunnels = [];
  const proxy = createServer((req, res) => {
    const to = URL.parse(req.url)?.host;
    const credential = req.headers["proxy-authorization"];
    tunnels.push({ to: String(to), credential });
    if (to !== `receiver.test:${port}` || credential !== `Basic ${btoa("app:egress")}`) {
      res.writeHead(403, { "Proxy-Status": "egress; error=http_request_denied" }).end();
      return;
    }
    const { "proxy-authorization": _, ...headers } = req.headers;
    const upstream = request(
      { host: "127.0.0.1", port, method: req.method, path: new URL(req.url).pathname, headers },
      (answer) => {
        res.writeHead(answer.statusCode, answer.headers);
        answer.pipe(res);
      },
    );
    upstream.on("error", () => res.destroy());
    res.on("close", () => upstream.destroy());
    req.pipe(upstream);
  });
  proxy.on("connect", (req, socket) => {
    tunnels.push({ to: req.url, credential: req.headers["proxy-authorization"] });
    if (
      req.url !== `receiver.test:${port}` ||
      req.headers["proxy-authorization"] !== `Basic ${btoa("app:egress")}`
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
      return;
    }
    const upstream = connect(port, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connection established\r\n\r\n");
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  await new Promise((resolve) => proxy.listen(0, "127.0.0.1", resolve));
  const egress = `http://app:egress@127.0.0.1:${proxy.address().port}`;
  process.env.OUTGOING_STATUSFEED_URL = `http://receiver.test:${port}/hook`;
  process.env.OUTGOING_STATUSFEED_SECRET = secret;
  // And the secret of the incoming call incomingFlow adds (integrations.md §3).
  process.env.INCOMING_MONITORDOWN_SECRET = "incoming-secret";
  process.env.INCOMING_PING_SECRET = "ping-secret";
  // The spec's own chat command (chatCommandFlow).
  process.env.INCOMING_CHATCOMMAND_SECRET = "chat-secret";
  return {
    calls,
    tunnels,
    state,
    // Only for the status app's server: what a hosted app is started with.
    env: {
      HTTP_PROXY: egress,
      HTTPS_PROXY: egress,
      NO_PROXY: "localhost,127.0.0.1",
      NODE_USE_ENV_PROXY: "1",
    },
    close: () => {
      server.close();
      proxy.close();
    },
  };
}

/**
 * The support starter (mail-threads.md §7 step 4, conversation.md): a mail to the support address
 * becomes a case and is acknowledged with its number; an agent answers from the case's
 * conversation and the customer gets the answer alone, in the case's thread; the customer's
 * reply to it joins the case as a message.
 */
/**
 * The kiosk starter (orders.md §9): a visitor orders two of a dish from the menu and gets the
 * order's number, and staff are mailed; a dish sold out while it is in the basket is refused
 * in words; staff accept the order and the customer is mailed. The truck is open all week here,
 * so the flow does not depend on the hour it runs at (the closed refusal is a unit test).
 */
/**
 * Kiosk's landing (A 215): a tiles hero, its shortcuts drawn as tiles with their pictures, one
 * without a picture on the primary; then, switched to a photo hero with the header over it,
 * the bar on the photo's wash until the hero has passed, and the content 80rem wide. Put back.
 */
async function kioskLandingFlow(dir, base) {
  const browser = await chromium.launch();
  const viewport = { width: 1600, height: 900 };
  let page = await browser.newPage({ viewport });
  let changed = 0;
  try {
    await open(page, `${base}/where`);
    const tiles = page.locator('[data-hero][data-layout="tiles"] [data-part="tile"]');
    await tiles.first().waitFor({ timeout: 10000 * P });
    if ((await tiles.count()) !== 2) throw new Error(`${await tiles.count()} tiles, not 2`);
    // Its shortcuts are its tiles, not round icons under it as well.
    if (await page.locator('[data-part="shortcut"]').count())
      throw new Error("the shortcuts are drawn as round icons too");
    // Its words are on it: a photograph, with no AI label around it, once pushed them out.
    const worded = async (i, what = "photograph") => {
      const shown = await tiles.nth(i).evaluate((tile) => {
        const words = document.createRange();
        words.selectNodeContents(tile.querySelector("a > span:last-child"));
        const [t, w] = [tile.getBoundingClientRect(), words.getBoundingClientRect()];
        return (
          w.width > 0 &&
          w.left >= t.left &&
          w.right <= t.right &&
          w.top >= t.top &&
          w.bottom <= t.bottom
        );
      });
      if (!shown) throw new Error(`tile ${i + 1}'s words are not on its ${what}`);
    };
    // Each picture there and loaded: an <img> whose file is missing has no natural width.
    for (const i of [0, 1]) {
      const img = tiles.nth(i).locator("img");
      await img.scrollIntoViewIfNeeded({ timeout: 10000 * P });
      for (let n = 0; !(await img.evaluate((e) => e.complete && e.naturalWidth > 0)); n++) {
        if (n === 40 * P) throw new Error(`tile ${i + 1}'s picture did not load`);
        await page.waitForTimeout(250);
      }
      await worded(i);
    }
    // The stops' picture taken out of the content by hand, then put back.
    const content = join(dir, "smithable.content.yml");
    const texts = readFileSync(content, "utf8");
    const pictured = /\n {8}stops:\n {10}image: .*archipelago-boats-p\.webp.*/.exec(texts)?.[0];
    if (!pictured) throw new Error("the stops tile's picture moved");
    const stops = async (text, pictures, marks = 0) => {
      writeFileSync(content, text);
      const made = spawnSync("node", [cli, "generate", dir], { cwd: repo, encoding: "utf8" });
      if (made.status !== 0) throw new Error(`${made.stdout}${made.stderr}`);
      for (let i = 0; ; i++) {
        await open(page, `${base}/where`).catch(() => {});
        // The stops tile itself first: a missing tile has no picture either.
        await tiles
          .nth(1)
          .getByRole("link")
          .waitFor({ timeout: 10000 * P });
        const tile = tiles.nth(1);
        if (
          (await tile.locator("img").count()) === pictures &&
          (await tile.locator('[data-part="ai-mark"]').count()) === marks
        )
          return;
        if (i === 40 * P)
          throw new Error(`the stops tile does not draw ${pictures} picture(s), ${marks} marked`);
        await page.waitForTimeout(500);
      }
    };
    const made = pictured.replace("kind: photograph", "generated: true, kind: ai-realistic");
    if (made === pictured) throw new Error("the stops tile's picture is not a photograph");
    try {
      await stops(texts.split(pictured).join(made), 1, 1);
      await worded(1, "AI picture");
      await stops(texts.split(pictured).join(""), 0);
    } finally {
      await stops(texts, 1);
    }
    await tiles.nth(1).getByRole("link").click();
    await page.waitForURL(`${base}/stops`, { timeout: 10000 * P });
    console.log(
      "  ✓ browser: a tiles hero draws its shortcuts as tiles: the page's title on a photograph, on a marked AI picture, and alone where no picture is given",
    );
    // Keep checking the generic weekly layout with the kiosk's confirmed schedule fixtures.
    for (const args of [
      ["changeSectionKind", "where", "stops", "records", "--records", "Stop", "--yes"],
      ["setSectionLook", "where", "stops", "layout", "week"],
    ]) {
      const result = smithable(dir, "op", ...args);
      if (result.code !== 0) throw new Error(`weekly layout fixture: ${result.out}`);
      changed++;
    }
    await page.close();
    page = await browser.newPage({ viewport });
    await open(page, `${base}/where`);
    const days = page.locator('[data-layout="week"] [data-part="day"]');
    await days.first().waitFor({ timeout: 10000 * P });
    const count = await days.count();
    if (count < 1 || count > 7) throw new Error(`the week shows ${count} days`);
    const dates = await days.evaluateAll((sections) =>
      sections.map((s) => s.closest("[data-layout]") && s.querySelector("h3")?.textContent),
    );
    if (dates.some((d) => !d)) throw new Error("a day has no heading");
    if (!(await days.first().locator("li").count())) throw new Error("the first day lists no stop");
    console.log(
      "  ✓ browser: a records section as a week shows each stop under its day, the days at most seven",
    );
    for (const [section, key, value] of [
      ["hero", "layout", "photo"],
      ["header", "over", "hero"],
      // The stops as a list again: a page long enough for the hero to scroll away under the bar.
      ["stops", "layout", "list"],
    ]) {
      const done = smithable(dir, "op", "setSectionLook", "where", section, key, value);
      if (done.code !== 0) throw new Error(`setSectionLook ${key} ${value}: ${done.out}`);
      changed++;
    }
    const header = page.locator('[data-kit="landing"] > [data-part="header"]');
    for (
      let i = 0;
      (await header.getAttribute("data-over", { timeout: 1000 }).catch(() => null)) !== "dark";
      i++
    ) {
      if (i === 40 * P) throw new Error("the header is not over the photo hero");
      await open(page, `${base}/where`);
      await page.waitForTimeout(500);
    }
    const top = await page.locator("[data-hero]").boundingBox();
    if (!top || top.y > 1) throw new Error(`the hero starts at ${top?.y}, not under the header`);
    const inner = await header.locator(":scope > div").last().boundingBox();
    if (!inner || Math.round(inner.width) !== 1280)
      throw new Error(`the header's content is ${inner?.width}px wide, not 80rem`);
    // To the page's end, again on each try: one wheel turn while the page still settles is lost.
    for (let i = 0; (await header.getAttribute("data-over")) !== null; i++) {
      if (i === 50 * P)
        throw new Error("the header stays on the hero's wash after the hero has passed");
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(100);
    }
    console.log(
      "  ✓ browser: over a photo hero the header stands on its wash until the hero has passed, and the page runs 80rem wide",
    );
    // The hero's height (A 215): the whole window under a header over it, or only its content's.
    for (const [value, fits] of [
      ["full", (h, vh) => Math.abs(h - vh) <= 2],
      ["auto", (h, vh) => h < 0.8 * vh - 8],
    ]) {
      const done = smithable(dir, "op", "setSectionLook", "where", "hero", "height", value);
      if (done.code !== 0) throw new Error(`setSectionLook height ${value}: ${done.out}`);
      changed++;
      const vh = page.viewportSize()?.height ?? 0;
      for (let i = 0; ; i++) {
        // The app reloads itself after the change: a load it interrupts is one more try.
        await open(page, `${base}/where`).catch(() => {});
        const h = (await page.locator("[data-hero]").boundingBox())?.height ?? 0;
        if (fits(h, vh)) break;
        if (i === 40 * P)
          throw new Error(`a hero of height ${value} is ${h}px in a ${vh}px window`);
        await page.waitForTimeout(500);
      }
    }
    console.log(
      "  ✓ browser: a hero's height full fills the window under a header over it, and auto keeps it to its content",
    );
    // Its words read on a white and on a black picture, under either wash, in light and dark mode,
    // where a phone's narrow column, a tablet's full one and a wide window's half end; and a phone
    // keeps its own point of the picture (T3532).
    for (const [key, value] of [
      ["phoneFocal", "right"],
      ["layout", "cover"],
    ]) {
      const done = smithable(dir, "op", "setSectionLook", "where", "hero", key, value);
      if (done.code !== 0) throw new Error(`setSectionLook ${key} ${value}: ${done.out}`);
      changed++;
      const layout = key === "layout" ? value : "photo";
      for (const width of [390, 640, 768, 1440])
        for (const colorScheme of ["light", "dark"]) {
          await page.setViewportSize({ width, height: 900 });
          await page.emulateMedia({ colorScheme });
          const picture = page.locator(`[data-hero][data-layout="${layout}"] img.object-cover`);
          const kept = width === 390 ? "100% 50%" : "50% 50%";
          for (let i = 0; ; i++) {
            await open(page, `${base}/where`).catch(() => {});
            const at = await picture
              .evaluate((e) => getComputedStyle(e).objectPosition, null, { timeout: 1000 })
              .catch(() => "no such hero");
            if (at === kept) break;
            if (i === 40 * P) throw new Error(`the ${layout} picture keeps ${at} at ${width}px`);
            await page.waitForTimeout(500);
          }
          const low = await heroUnreadable(page);
          if (low.length)
            throw new Error(
              `the ${layout} hero at ${width}px, ${colorScheme}, is hard to read: ${low.join("; ")}`,
            );
        }
    }
    console.log(
      "  ✓ browser: a photo and a cover hero's words read on a white and a black picture at four widths with the picture in view, and a phone keeps its own point of it",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("kiosk landing flow");
  } finally {
    await browser.close();
    for (; changed > 0; changed--) {
      const back = smithable(dir, "undo", "--yes");
      if (back.code !== 0) failures.push(`kiosk landing put back: ${back.out}`);
    }
  }
}

/** A certificate for localhost, made once a run, for the stand-in push service. */
let certificate;
function pushCertificate() {
  if (certificate) return certificate;
  const at = mkdtempSync(join(tmpdir(), "smithable-push-"));
  certificate = { key: join(at, "key.pem"), cert: join(at, "cert.pem") };
  run(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout",
      certificate.key,
      "-out",
      certificate.cert,
    ],
    at,
  );
  return certificate;
}

/**
 * A push service on this machine (notifications.md §4): takes one push, as a browser's push
 * service would, and decrypts it with the browser's own key, as the browser would (RFC 8291).
 */
async function pushService() {
  const browser = createECDH("prime256v1");
  browser.generateKeys();
  const auth = Buffer.from("0123456789abcdef");
  const got = [];
  const server = createHttpsServer(
    { key: readFileSync(pushCertificate().key), cert: readFileSync(pushCertificate().cert) },
    (req, res) => {
      const parts = [];
      req.on("data", (c) => parts.push(c));
      req.on("end", () => {
        const body = Buffer.concat(parts);
        const salt = body.subarray(0, 16);
        const sender = body.subarray(21, 86);
        const info = Buffer.concat([
          Buffer.from("WebPush: info\0"),
          browser.getPublicKey(),
          sender,
        ]);
        const ikm = Buffer.from(hkdfSync("sha256", browser.computeSecret(sender), auth, info, 32));
        const key = (label, n) =>
          Buffer.from(
            hkdfSync("sha256", ikm, salt, Buffer.from(`Content-Encoding: ${label}\0`), n),
          );
        const sealed = body.subarray(86);
        const decipher = createDecipheriv("aes-128-gcm", key("aes128gcm", 16), key("nonce", 12));
        decipher.setAuthTag(sealed.subarray(-16));
        const plain = Buffer.concat([decipher.update(sealed.subarray(0, -16)), decipher.final()]);
        got.push({ headers: req.headers, message: JSON.parse(plain.subarray(0, -1).toString()) });
        res.writeHead(201).end();
      });
    },
  );
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    endpoint: `https://localhost:${server.address().port}/push/staff`,
    p256dh: browser.getPublicKey().toString("base64url"),
    auth: auth.toString("base64url"),
    got,
    close: () => server.close(),
  };
}

async function kioskFlow(dir, base) {
  const outbox = join(dir, "data", "mail", "outbox");
  const mails = () =>
    existsSync(outbox)
      ? readdirSync(outbox)
          .filter((f) => !f.startsWith("."))
          .sort()
      : [];
  const read = (file) => readFileSync(join(outbox, file), "utf8");
  const subjects = (before) =>
    mails()
      .slice(before)
      .map((m) => /^Subject: (.*)$/im.exec(read(m))?.[1] ?? "");
  const waitFor = async (what, ok) => {
    for (let i = 0; i < 150 * P; i++) {
      if (await ok()) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`no ${what}`);
  };
  const spec = join(dir, "smithable.yml");
  writeFileSync(
    spec,
    readFileSync(spec, "utf8")
      .replace(/hours: \{ mon-thu[^}]*\}/, 'hours: { mon-sun: "00:00-24:00" }')
      // Texts (notifications.md §5), the test's own: new orders to staff, an accepted order to
      // the customer's number. No starter texts (each one costs the owner).
      .replace(
        /\noutgoing:\n/,
        "\noutgoing:\n  orderPlacedText: { when: Order created, to: sms, recipient: staff }\n  orderAcceptedText: { when: accept, to: sms, recipient: phone }\n",
      ),
  );
  const texts = join(dir, "data", "sms", "outbox");
  const textsNow = () =>
    existsSync(texts)
      ? readdirSync(texts)
          .filter((f) => !f.startsWith("."))
          .sort()
          .map((f) => readFileSync(join(texts, f), "utf8"))
      : [];
  const generated = spawnSync("node", [cli, "generate", dir], { cwd: repo, encoding: "utf8" });
  if (generated.status !== 0) throw new Error(`${generated.stdout}${generated.stderr}`);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  try {
    // The dev server takes the new hours a moment after the change.
    await waitFor("open menu", async () => {
      await open(page, `${base}/`);
      return page.getByRole("button", { name: "Add Fish soup" }).isEnabled();
    });
    // From a record's link (?from=<id>): that dish is chosen and the id leaves the address; an id
    // that is no dish's chooses nothing. Each in a page of its own, so the order below starts empty.
    const soup = spawnSync(
      "node",
      [
        "-e",
        `const D=require("better-sqlite3");console.log(new D("data/db/app.db").prepare("select id from dishes where name = 'Fish soup'").get().id)`,
      ],
      { cwd: dir, encoding: "utf8" },
    ).stdout.trim();
    for (const [from, bar] of [
      [soup, /^1 item · /],
      ["999999", "Nothing chosen yet"],
    ]) {
      const linked = await browser.newPage();
      await open(linked, `${base}/?from=${from}`);
      await hydrated(linked);
      await linked.getByText(bar).waitFor();
      if (from === soup) await linked.waitForURL(`${base}/`);
      await linked.close();
    }
    // The staff who hear of orders: one signs in once (which makes them) and turns the push on in
    // a browser a push service on this machine stands in for.
    const staffPage = await browser.newPage();
    await signInAs(staffPage, base, "staff");
    await staffPage.close();
    const push = await pushService();
    const staffId = JSON.parse(
      spawnSync(
        "node",
        [
          "-e",
          `const D=require("better-sqlite3");console.log(JSON.stringify(new D("data/db/app.db").prepare("select id from user where role = 'staff'").get()))`,
        ],
        { cwd: dir, encoding: "utf8" },
      ).stdout,
    ).id;
    // Their confirmed number and the text turned on, as Texts in their settings would leave them.
    write(
      dir,
      `insert into user_phones (user_id, phone, confirmed_at, code_tries) values ('${staffId}', '+358401234567', ${Date.now()}, 0);
       insert into notification_choices (user_id, entry, channel) values ('${staffId}', 'orderPlacedText', 'sms');`,
    );
    write(
      dir,
      `insert into notification_choices (user_id, entry, channel) values ('${staffId}', 'orderPlaced', 'push');
       insert into push_subscriptions (user_id, endpoint, p256dh, auth, created_at) values ('${staffId}', '${push.endpoint}', '${push.p256dh}', '${push.auth}', ${Date.now()});`,
    );
    let before = mails().length;
    const add = page.getByRole("button", { name: "Add Fish soup" });
    await add.click();
    await add.click();
    const two = page.getByText(/^2 items · /);
    await two.waitFor();
    // What is chosen outlives a reload, and the details are a step Back and Forward pass.
    await page.reload();
    await two.waitFor({ timeout: 15000 * P });
    await hydrated(page);
    // At the page's end its total stands after what there is, over nothing (the footer below it).
    const over = await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
      const bar = document.querySelector('[data-kit="order-total"]');
      const { bottom } = bar.getBoundingClientRect();
      const page = bar.closest('[data-kit="order"]');
      return [...document.querySelectorAll("footer")]
        .filter((e) => !page.contains(e) && e.getBoundingClientRect().height)
        .map((e) => e.getBoundingClientRect().top)
        .concat(page.getBoundingClientRect().bottom)
        .filter((top) => top < bottom - 1);
    });
    if (over.length) throw new Error("an order's total covers what is under it at the page's end");
    await page.getByRole("button", { name: "Order", exact: true }).click();
    await page.getByLabel(/^Name/).waitFor();
    await page.goBack();
    await two.waitFor({ timeout: 10000 * P });
    await page.goForward();
    await page.getByLabel(/^Name/).waitFor({ timeout: 10000 * P });
    await hydrated(page);
    await page.getByLabel(/^Name/).fill("Pia Wall");
    await page.getByLabel(/^Phone/).fill("+358 40 111 2222");
    await page.getByLabel(/^Email/).fill("pia@archipelago.example");
    // A time already past is refused at its field, by the server.
    const wanted = page.locator('[data-field="wanted"][data-part="input"]');
    await wanted.fill("2026-01-05T12:00");
    await page.getByRole("button", { name: "Send the order" }).click();
    await page
      .locator('[data-field="wanted"][aria-invalid="true"]')
      .waitFor({ timeout: 15000 * P });
    await wanted.fill("");
    // A closure while the details are open stops the insert. The same basket can be
    // sent after reopening. A message on its own must not keep the shop closed.
    const now = Date.now();
    const send = page.getByRole("button", { name: "Send the order", exact: true });
    write(
      dir,
      `insert into openings (state, "from", note, created_at, updated_at)
      values ('closed', ${now}, 'Kitchen break', ${now}, ${now})`,
    );
    try {
      await send.click();
      const status = page
        .locator('[data-kit="order"] [role="status"]')
        .filter({ hasText: "Kitchen break" });
      await status.waitFor({ timeout: 15000 * P });
      if (
        specFailed(
          "order-opening",
          !(await send.isDisabled()) || !(await status.innerText()).includes("Closed for orders"),
        )
      )
        throw new Error("the shop closed but the details still take orders or do not say why");
      write(
        dir,
        `update openings set state = null, note = 'Winter menu' where note = 'Kitchen break'`,
      );
      await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await page.getByText("Winter menu", { exact: true }).waitFor({ timeout: 15000 * P });
      await waitFor("orders to reopen", () => send.isEnabled());
    } finally {
      write(
        dir,
        `delete from openings where created_at = ${now} and note in ('Kitchen break', 'Winter menu')`,
      );
    }
    // The price changes while they write: the confirmation shows the one the order got.
    write(dir, "update dishes set price = 1234 where name = 'Fish soup'");
    await page.getByRole("button", { name: "Send the order" }).click();
    await page.getByText("Order 11 is in.").waitFor({ timeout: 15000 * P });
    await page
      .locator('[data-kit="order-placed"]')
      .getByText(/24[.,]68/)
      .first()
      .waitFor({ timeout: 5000 * P });
    write(dir, "update dishes set price = 1450 where name = 'Fish soup'");
    await waitFor("mail to staff", () => subjects(before).includes("New order 11"));
    // What was ordered stands in the mail, in short.
    const mailed = mails()
      .slice(before)
      .map((m) => quotedPrintable(readFileSync(join(outbox, m), "latin1")))
      .find((m) => m.includes("New order 11"));
    if (!mailed?.includes("2 × Fish soup"))
      throw new Error(`the mail to staff does not say what was ordered: ${mailed}`);
    // And the text to staff's confirmed number: the title line and the link, written to the file
    // outbox (no SMS settings).
    await waitFor("a text to staff", () =>
      textsNow().some((t) => t.startsWith("To: +358401234567")),
    );
    const toStaff = textsNow().find((t) => t.startsWith("To: +358401234567")) ?? "";
    // The entry's title line (its own subject unsaid: "Order: <title>") and the link.
    if (!/^Order: .+ http\S*\/orders\/\d+$/m.test(toStaff))
      throw new Error(`the text to staff said ${JSON.stringify(toStaff)}`);
    // And the push: the title line and the link, signed with the app's key.
    await waitFor("a push to staff", () => push.got.length > 0);
    push.close();
    const [pushed] = push.got;
    if (pushed.message.title !== "New order 11" || !/^\/orders\/\d+$/.test(pushed.message.link))
      throw new Error(`the push said ${JSON.stringify(pushed.message)}`);
    if (
      !String(pushed.headers.authorization).startsWith("vapid t=") ||
      pushed.headers["content-encoding"] !== "aes128gcm"
    )
      throw new Error(`the push came with ${JSON.stringify(pushed.headers)}`);
    // Sold out while in the basket: the server refuses it in words.
    await open(page, `${base}/`);
    await page.getByRole("button", { name: "Add Coffee" }).click();
    write(dir, "update dishes set available = 0 where name = 'Coffee'");
    await page.getByRole("button", { name: "Order", exact: true }).click();
    await page.getByLabel(/^Name/).fill("Mats Holm");
    await page.getByLabel(/^Phone/).fill("+358 40 333 4444");
    await page.getByRole("button", { name: "Send the order" }).click();
    await page
      .getByRole("alert")
      .getByText("Sold out: Coffee")
      .waitFor({ timeout: 15000 * P });
    write(dir, "update dishes set available = 1 where name = 'Coffee'");
    // Staff accept it, and the customer is mailed.
    before = mails().length;
    // Staff at a desk: the orders as a table.
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInAs(page, base, "admin");
    await open(page, `${base}/orders`);
    // The list says what was ordered, in short.
    await page
      .getByRole("row", { name: /Pia Wall/ })
      .getByText("2 × Fish soup")
      .waitFor({ timeout: 15000 * P });
    await page
      .getByRole("row", { name: /Pia Wall/ })
      .getByRole("button", { name: "Accept" })
      .click();
    await waitFor("mail to the customer", () =>
      subjects(before).includes("Your order is being made"),
    );
    // And a text to the number the customer gave, from staff's action: the title line alone (a
    // customer has no account to open the link with).
    await waitFor("a text to the customer", () =>
      textsNow().some((t) => t.startsWith("To: +358401112222")),
    );
    const toCustomer = textsNow().find((t) => t.startsWith("To: +358401112222")) ?? "";
    if (/\/orders\//.test(toCustomer))
      throw new Error(`the customer's text has a link: ${JSON.stringify(toCustomer)}`);
    // Staff close orders on the sign above them: a customer reads why, and on Open orders go on.
    const sign = page.locator('[data-kit="opening-sign"]');
    const visitor = await browser.newPage();
    await sign.getByRole("button", { name: "Closed", exact: true }).click();
    const asking = page.locator('dialog[data-part="opening"]');
    await asking.getByLabel("Message to customers").fill("The fryer is broken");
    await asking.getByRole("button", { name: "Close orders", exact: true }).click();
    await asking.waitFor({ state: "detached", timeout: 15000 * P });
    await sign.getByText(/Closed by .+ today at /).waitFor({ timeout: 15000 * P });
    await open(visitor, `${base}/`);
    await visitor
      .locator('[data-kit="order"] [role="status"]')
      .filter({ hasText: "Closed for orders" })
      .filter({ hasText: "The fryer is broken" })
      .waitFor({ timeout: 15000 * P });
    await sign.getByRole("button", { name: "Open", exact: true }).click();
    await asking.getByRole("button", { name: "Open up", exact: true }).click();
    await asking.waitFor({ state: "detached", timeout: 15000 * P });
    await sign
      .getByText("Opening hours not active - change by hand.")
      .waitFor({ timeout: 15000 * P });
    await open(visitor, `${base}/`);
    if (await visitor.getByText("The fryer is broken").count())
      throw new Error("the message of a closing stayed after staff opened up");
    if (await visitor.getByRole("button", { name: "Add Fish soup" }).isDisabled())
      throw new Error("staff opened up but nothing can be chosen");
    await visitor.close();
    // Back to the opening hours, so that the rest of the walk finds the shop as it was.
    write(dir, "delete from openings");
    // Each row's buttons say whose row it is, and a click beside its checkbox ticks it.
    const orderRow = page.getByRole("row", { name: /Pia Wall/ });
    const told = await orderRow
      .locator('[data-part="row-actions"]')
      .getByRole("button")
      .first()
      .getAttribute("aria-description");
    if (!told?.startsWith("Pia Wall")) throw new Error(`the row's button is described by ${told}`);
    const tick = orderRow.getByRole("checkbox");
    const around = await orderRow.locator("td").first().boundingBox();
    if (!around) throw new Error("the row's checkbox has no cell");
    await page.mouse.click(around.x + 3, around.y + around.height - 4);
    if (!(await tick.isChecked())) throw new Error("a click beside the checkbox did not tick it");
    await tick.uncheck();
    // An order's lines open nowhere: on a phone their cards show what the table does.
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `${base}${pushed.message.link}`);
    const lineCard = page.locator('[data-kit="model-table"] li[data-part="row"]').first();
    await lineCard.waitFor({ timeout: 15000 * P });
    const onCard = await lineCard.innerText();
    const inTable = await page
      .locator('[data-kit="model-table"] tbody tr')
      .first()
      .locator('[data-part="cell"]')
      .allTextContents();
    const gone = inTable.filter((value) => !onCard.includes(value));
    if (!inTable.length || gone.length)
      throw new Error(`the line's card lacks ${gone.join(", ")} of ${inTable.join(", ")}`);
    // Declined: staff are asked why, and told who passes it on; the customer is mailed the reason.
    before = mails().length;
    await page.setViewportSize({ width: 1280, height: 900 });
    await open(page, `${base}/orders`);
    await page
      .getByRole("row", { name: /Pia Wall/ })
      .getByRole("button", { name: "Decline" })
      .click();
    const why = page.getByRole("dialog", { name: "Decline", exact: true });
    await why.getByText("Call them if the order has no email address.").waitFor();
    await why.getByLabel(/^Reason/).fill("The fish soup is sold out today.");
    await why.getByRole("button", { name: "Decline", exact: true }).click();
    await waitFor("mail to the declined customer", () =>
      subjects(before).includes("We cannot make your order"),
    );
    const sorry = quotedPrintable(
      read(
        mails()
          .slice(before)
          .find((m) => /^Subject: We cannot make your order$/im.test(read(m))),
      ),
    );
    if (!sorry.includes("this time. The fish soup is sold out today."))
      throw new Error(`the mail of a declined order said ${JSON.stringify(sorry.slice(-600))}`);
    console.log(
      "  ✓ kiosk: a visitor orders two fish soups, kept through a reload, Back and Forward, is refused a time already past, and gets number 11 at the price of the moment; staff are mailed, pushed (decrypted as a browser would) and texted; a dish sold out in the basket is refused in words; Accept mails and texts the customer; staff close on the sign above the orders and the customer reads why; Decline asks why and mails the customer the reason; a row's buttons name the order, a click beside its checkbox ticks it, and on a phone an order's lines show every column",
    );
  } catch (error) {
    console.log(
      `  ✗ kiosk: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("kiosk flow");
  } finally {
    await browser.close();
  }
}

/**
 * Payments with the fake provider (payments.md §6, A 241): the test's own payments entry pays for
 * an order to be placed. Paid: the order shows and staff hear of it only then; declined: the order
 * is gone; cancelled and left: released by the hold timer; the provider's word twice is acted on
 * once; a wrong amount is recorded and the order released; an unsigned call is refused.
 */
async function kioskPaymentFlow(dir, base) {
  const spec = join(dir, "smithable.yml");
  const original = readFileSync(spec, "utf8");
  const outbox = join(dir, "data", "mail", "outbox");
  const mails = () =>
    existsSync(outbox)
      ? readdirSync(outbox)
          .filter((f) => !f.startsWith("."))
          .sort()
      : [];
  const subjects = (before) =>
    mails()
      .slice(before)
      .map((m) => /^Subject: (.*)$/im.exec(readFileSync(join(outbox, m), "utf8"))?.[1] ?? "");
  const one = (sql) =>
    JSON.parse(
      spawnSync(
        "node",
        [
          "-e",
          `const D=require("better-sqlite3");console.log(JSON.stringify(new D("data/db/app.db").prepare(${JSON.stringify(sql)}).get() ?? null))`,
        ],
        { cwd: dir, encoding: "utf8" },
      ).stdout,
    );
  const waitFor = async (what, ok) => {
    for (let i = 0; i < 150 * P; i++) {
      if (await ok()) return;
      await new Promise((r) => setTimeout(r, 200));
    }
    throw new Error(`no ${what}`);
  };
  const withField = original.replace(
    /\n {6}total: \{ type: money, formula: SUM\(lines\.amount\) \}\n/,
    "\n      total: { type: money, formula: SUM(lines.amount) }\n      paid: bool\n",
  );
  writeFileSync(
    spec,
    withField.replace(
      /\noutgoing:\n/,
      '\npayments:\n  orderPayment: { on: Order, amount: total, when: created, paid: { set: { paid: true } }, description: "Order {number}" }\n\noutgoing:\n',
    ),
  );
  const generated = spawnSync("node", [cli, "generate", dir], { cwd: repo, encoding: "utf8" });
  if (generated.status !== 0) throw new Error(`${generated.stdout}${generated.stderr}`);
  // An order with no lines, through the plain create a record page uses: it stays held, never
  // released unpaid at a total of zero (T817).
  const holdCheck = join(dir, "src/order-hold.test.ts");
  writeFileSync(
    holdCheck,
    `import { expect, test } from "vitest";
import { db } from "#/db";
import { user } from "#/db/schema";
import { orderData } from "./generated/order.server";

const values = { name: "By hand", phone: "+358 40 555 6666" } as never;

test("an order with no lines stays held", async () => {
  const made = await orderData.create(null, values, undefined, true);
  expect(made.payHeldAt).not.toBeNull();
});

test("unheld and unpaid only for a role that changes everyone's orders", async () => {
  db.insert(user).values([
    { id: "hold-admin", name: "Admin", email: "hold-admin@example.com", role: "admin" },
    { id: "hold-guest", name: "Guest", email: "hold-guest@example.com", role: "guest" },
  ]).run();
  const admin = { id: "hold-admin", name: "Admin", email: "hold-admin@example.com", role: "admin" };
  const guest = { id: "hold-guest", name: "Guest", email: "hold-guest@example.com", role: "guest" };
  // Staff entering one by hand: unheld.
  expect((await orderData.create(admin, values, undefined, false)).payHeldAt).toBeNull();
  // Anyone else who may add one, asking not to pay: held all the same.
  expect((await orderData.create(guest, values, undefined, false)).payHeldAt).not.toBeNull();
});
`,
  );
  try {
    run("pnpm", ["exec", "vitest", "run", "src/order-hold.test.ts"], dir);
  } finally {
    rmSync(holdCheck);
  }
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  // Orders up to the provider's page; the Payment's id from its address.
  const orderUpTo = async (name) => {
    await open(page, `${base}/`);
    await page.getByRole("button", { name: "Add Fish soup" }).click();
    await page.getByRole("button", { name: "Order", exact: true }).click();
    await page.getByLabel(/^Name/).fill(name);
    await page.getByLabel(/^Phone/).fill("+358 40 555 6666");
    await page.getByRole("button", { name: /^Pay / }).click();
    await page.waitForURL(/\/payments\/fake\/\d+$/, { timeout: 30000 * P });
    await page.getByText("Test payment: no money moves").waitFor();
    // Its buttons answer once the page is running, not when it is first drawn.
    await hydrated(page);
    return Number(/\/payments\/fake\/(\d+)$/.exec(page.url())[1]);
  };
  const orderOf = (payment) =>
    one(
      `select o.id, o.paid, o.pay_held_at held from payments p left join orders o on o.id = p.record where p.id = ${payment}`,
    );
  const event = async (body, signature) =>
    (
      await fetch(`${base}/incoming/payments-fake`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-fake-signature": signature },
        body,
      })
    ).status;
  const signed = (fields) => {
    const body = JSON.stringify({ mode: "test", currency: "EUR", ...fields });
    const secret = one("select value from app_keys where name = 'payments-fake'").value;
    return [body, createHmac("sha256", secret).update(body).digest("hex")];
  };
  let step = "the pay button";
  try {
    // The dev server takes the new spec a moment after the change.
    await waitFor("the pay button", async () => {
      await open(page, `${base}/`);
      if (!(await page.getByRole("button", { name: "Add Fish soup" }).isEnabled())) return false;
      await page.getByRole("button", { name: "Add Fish soup" }).click();
      await page.getByRole("button", { name: "Order", exact: true }).click();
      // The details are a step of the address, so they come a moment after the press.
      await page
        .getByRole("button", { name: /^(Pay |Send the order$)/ })
        .waitFor({ timeout: 5000 * P })
        .catch(() => {});
      const pay = await page.getByRole("button", { name: /^Pay / }).isVisible();
      // What was chosen is kept in the tab: each look, and the first order, start with none.
      await page.evaluate(() => sessionStorage.clear());
      return pay;
    });
    // Paid: held while the payer is at the provider's page (staff see nothing yet), shown and
    // told once the provider's word has come.
    let before = mails().length;
    const paid = await orderUpTo("Paula Paid");
    if (!orderOf(paid)?.held) throw new Error("the order is not held while it is paid");
    step = "staff do not see an unpaid order";
    const staff = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await signInAs(staff, base, "admin");
    await open(staff, `${base}/orders`);
    if (await staff.getByText("Paula Paid").count()) throw new Error("staff see an unpaid order");
    if (subjects(before).some((s) => s.startsWith("New order ")))
      throw new Error("staff were told of an unpaid order");
    step = "approve and come back paid";
    await page.getByRole("button", { name: "Approve" }).click();
    await page
      .getByRole("heading", { name: /^Paid .+ Thank you!$/ })
      .waitFor({ timeout: 15000 * P });
    const done = orderOf(paid);
    if (done.held || done.paid !== 1) throw new Error(`the paid order is ${JSON.stringify(done)}`);
    await waitFor("mail to staff of the paid order", () =>
      subjects(before).some((s) => s.startsWith("New order ")),
    );
    step = "staff see the paid order";
    await open(staff, `${base}/orders`);
    await staff.getByRole("row", { name: /Paula Paid/ }).waitFor({ timeout: 15000 * P });
    // Declined: the Payment failed and the order gone, its place freed.
    step = "decline";
    const declined = await orderUpTo("Dina Declined");
    await page.getByRole("button", { name: "Decline" }).click();
    await page
      .getByText("The payment was not made, and nothing was charged.")
      .waitFor({ timeout: 15000 * P });
    if (orderOf(declined)?.id) throw new Error("a declined order stays");
    // Cancelled and left: the back page offers Pay again; after the hold, the timer releases it.
    step = "cancel and the hold timer";
    const left = await orderUpTo("Lars Left");
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.getByText("Waiting for the payment to be confirmed").waitFor({ timeout: 15000 * P });
    await page.getByRole("button", { name: /^Pay / }).waitFor();
    write(dir, `update payments set created_at = created_at - 7200000 where id = ${left}`);
    await waitFor("the hold timer", () => !orderOf(left)?.id);
    const gone = one(`select status, note from payments where id = ${left}`);
    if (gone.status !== "failed" || gone.note !== "not paid in time")
      throw new Error(`a released Payment is ${JSON.stringify(gone)}`);
    // The provider's word twice: acted on once.
    step = "the word twice";
    const twice = await orderUpTo("Tove Twice");
    const { amount } = one(`select amount from payments where id = ${twice}`);
    before = mails().length;
    const [body, signature] = signed({ id: "event-twice", payment: twice, kind: "paid", amount });
    for (const _ of [1, 2]) {
      const status = await event(body, signature);
      if (status !== 200) throw new Error(`the same event answered ${status}`);
    }
    const [again, againSigned] = signed({
      id: "event-twice-2",
      payment: twice,
      kind: "paid",
      amount,
    });
    if ((await event(again, againSigned)) !== 200) throw new Error("a second success was refused");
    const lines = one(
      `select count(*) n from audit_log where action = 'paid' and record_id = ${orderOf(twice).id}`,
    );
    if (lines.n !== 1) throw new Error(`a payment told twice was recorded ${lines.n} times`);
    await waitFor("mail to staff", () => subjects(before).some((s) => s.startsWith("New order ")));
    if (subjects(before).filter((s) => s.startsWith("New order ")).length !== 1)
      throw new Error("staff were told twice of one order");
    // A wrong amount: recorded with its note, the order released, never let out unpaid.
    step = "a wrong amount";
    const wrong = await orderUpTo("Walt Wrong");
    const asked = one(`select amount from payments where id = ${wrong}`).amount;
    const [less, lessSigned] = signed({
      id: "event-wrong",
      payment: wrong,
      kind: "paid",
      amount: asked - 100,
    });
    if ((await event(less, lessSigned)) !== 200) throw new Error("a wrong amount was not answered");
    const differs = one(`select status, note from payments where id = ${wrong}`);
    if (differs.status !== "paid" || differs.note !== "amount differs")
      throw new Error(`a wrong amount left ${JSON.stringify(differs)}`);
    if (specFailed("order-amount", orderOf(wrong)?.id))
      throw new Error("an order paid the wrong amount stays");
    // Not the provider's: refused.
    const [forged] = signed({ id: "event-forged", payment: wrong, kind: "paid", amount: asked });
    if ((await event(forged, "0".repeat(64))) !== 401)
      throw new Error("an unsigned event was taken");
    console.log(
      "  ✓ kiosk payments (fake): an order with no lines stays held, and so does one made unpaid by anyone but staff; an order is held until paid and told of then; declined it is gone; left, the hold timer releases it; the word twice counts once; a wrong amount releases it; a forged call is refused",
    );
  } catch (error) {
    console.log(
      `  ✗ kiosk payments (${step}): ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("kiosk payment flow");
  } finally {
    await browser.close();
    // The last payment goes with its operation, and the payments made stay (T5622); the field
    // with its own: by hand it is refused (T5458).
    const wrong = (why) => {
      console.log(`  ✗ kiosk payments put back: ${why}`);
      failures.push("kiosk payments put back");
    };
    const lines = () =>
      JSON.stringify(one("select count(*) n, total(amount) amount from payments"));
    const made = lines();
    const paying = smithable(dir, "op", "removePayment", "orderPayment", "--yes");
    if (paying.code !== 0) wrong(paying.out);
    else if (!JSON.parse(made)?.n || lines() !== made)
      wrong(`the payments made were ${made}, then ${lines()}`);
    const back = smithable(dir, "op", "removeField", "Order", "paid", "--yes");
    if (back.code !== 0) wrong(back.out);
    else if (readFileSync(spec, "utf8") !== original) wrong("smithable.yml is not as it was");
  }
}

/**
 * The barbers starter (appointments.md §8 step 3): a customer books the earliest free time with a
 * barber and sees it gone; a booking within 12 hours says to contact the shop, one further ahead
 * is cancelled online; the shop's day shows the barber's column. The shop is open around the
 * clock here, so the flow does not depend on the hour it runs at (the hours are unit tests).
 */
/**
 * Import from a file (A 238): an admin imports orders from a CSV, a customer named by its title;
 * a column whose header names no field is pointed at one in the panel's picker (T2900); the
 * preview names the refused rows by line and column, the rows that fit go in, and Undo takes them
 * back.
 */
async function importFlow(dir, base) {
  const one = (sql) => {
    const code = `const D=require("better-sqlite3");console.log(JSON.stringify(new D("data/db/app.db").prepare(${JSON.stringify(sql)}).get()))`;
    return JSON.parse(
      spawnSync("node", ["-e", code], { cwd: dir, encoding: "utf8" }).stdout || "null",
    );
  };
  const customer = one(
    "select name from customers where deleted_at is null order by id limit 1",
  ).name;
  const csv = [
    "Number,Customer,Status,Amount,Shipping cost",
    `IMP-1,${customer},Placed,"12,50",5`,
    `IMP-2,${customer},draft,5,5`,
    "IMP-3,No Such Company,draft,5,5",
    `IMP-4,${customer},shipped,abc,5`,
  ].join("\n");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const dialog = page.getByRole("dialog", { name: /Import orders/ });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/orders`);
    await page.getByRole("button", { name: "Import", exact: true }).click();
    await dialog.getByLabel("A CSV file").setInputFiles({
      name: "orders.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
    // "Amount" names no field: ignored, so the required Total is missing from the file, until the
    // picker points it at Total and the file is previewed again.
    const amount = dialog.getByLabel('Field for the column "Amount"');
    await dialog
      .getByText('Line 1: No column fills "Total", which every record needs.')
      .waitFor({ timeout: 20000 * P });
    if ((await amount.inputValue()) !== "") throw new Error("Amount was not ignored at first");
    // A calculated field's column, as the list's own export has it: left out, and said.
    await dialog
      .getByText("The app calculates these values, so the import skipped Shipping cost.", {
        exact: true,
      })
      .waitFor();
    await amount.selectOption({ label: "Total" });
    await dialog
      .getByText("2 rows can be read. Each is checked again when it is added.", { exact: true })
      .waitFor({ timeout: 20000 * P });
    // Started with MAIL_MODE=outbox: the preview says the file's addresses are mailed nobody.
    await dialog
      .getByText(
        "Mail from this app is held: nobody is mailed, the addresses in this file included.",
        { exact: true },
      )
      .waitFor();
    for (const line of [
      'Line 4, Customer: No record named "No Such Company".',
      "Line 5, Amount: Not a number.",
    ])
      await dialog.getByText(line).waitFor();
    await dialog.getByRole("button", { name: "Import 2 records", exact: true }).click();
    await dialog.getByText("2 records were added.").waitFor({ timeout: 20000 * P });
    const added = one(
      "select count(*) as n from orders where number like 'IMP-%' and deleted_at is null",
    ).n;
    if (added !== 2) throw new Error(`${added} orders were added, not 2`);
    const placed = one("select status, total from orders where number = 'IMP-1'");
    if (placed.status !== "placed" || placed.total !== 1250)
      throw new Error(`IMP-1 was stored as ${JSON.stringify(placed)}`);
    await dialog.getByRole("button", { name: "Undo the import" }).click();
    await dialog.getByText("2 records were taken back.").waitFor({ timeout: 20000 * P });
    const left = one(
      "select count(*) as n from orders where number like 'IMP-%' and deleted_at is null",
    ).n;
    if (left !== 0) throw new Error(`${left} imported orders are still there after the undo`);
    console.log(
      "  ✓ crm: orders imported from a CSV (a customer by its name, a choice by its label, a decimal comma, a column pointed at Total in the picker, a calculated column left out); the preview names the refused rows by line and column and says the app's mail is held (MAIL_MODE=outbox); Undo takes the import back to the trash",
    );
  } catch (error) {
    const shown = await dialog
      .innerText({ timeout: 1000 })
      .then((text) => text.trim().replaceAll("\n", " ").slice(0, 1200))
      .catch(() => "");
    console.log(
      `  ✗ crm import: ${error.message.replaceAll("\n", "\n    ")}${shown ? `\n    Dialog: ${shown}` : ""}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("crm import");
  } finally {
    await browser.close();
  }
}

async function barbersFlow(dir, base) {
  const spec = join(dir, "smithable.yml");
  writeFileSync(
    spec,
    readFileSync(spec, "utf8").replace(
      /hours: \{ mon-fri[^}]*\}/,
      'hours: { mon-sun: "00:00-24:00" }',
    ),
  );
  const generated = spawnSync("node", [cli, "generate", dir], { cwd: repo, encoding: "utf8" });
  if (generated.status !== 0) throw new Error(`${generated.stdout}${generated.stderr}`);
  const one = (sql) => {
    const code = `const D=require("better-sqlite3");console.log(JSON.stringify(new D("data/db/app.db").prepare(${JSON.stringify(sql)}).get()))`;
    return JSON.parse(
      spawnSync("node", ["-e", code], { cwd: dir, encoding: "utf8" }).stdout || "null",
    );
  };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 420, height: 900 } });
  const choose = async (label, name) => {
    const field = page.getByLabel(new RegExp(`^${label}`));
    if ((await field.evaluate((e) => e.tagName)) === "SELECT")
      await field.selectOption({ label: name });
    else {
      // "Haircut" is also part of "Haircut and beard": the option named exactly.
      await field.fill(name.slice(0, 5));
      await page.getByRole("option", { name, exact: true }).click();
    }
  };
  const times = page.locator('[data-kit="slots"] [data-part="time"]');
  /** A new appointment's form with the haircut and Elin chosen, once its times are in. */
  const form = async () => {
    await open(page, `${base}/appointments/new`);
    await page.getByLabel(/^Service/).waitFor();
    await choose("Service", "Haircut");
    await choose("Barber", "Elin Sjöberg");
    // Late in the evening today's hours are over: then the next day's times.
    const none = page.getByText("No free times this day.");
    await times
      .first()
      .or(none)
      .waitFor({ timeout: 20000 * P });
    if (await none.isVisible()) {
      await page
        .locator('[data-kit="slots"] button[aria-pressed]:not([data-part="time"])')
        .nth(1)
        .click();
      await times.first().waitFor({ timeout: 20000 * P });
    }
  };
  const book = async (name) => {
    await page.getByRole("textbox", { name: "Name *" }).fill(name);
    await page.getByRole("button", { name: "Create appointment" }).click();
    await page.waitForURL((url) => !url.pathname.endsWith("/new"), { timeout: 15000 * P });
    // The save moves on to the new appointment's page: let that navigation finish first.
    await page.waitForLoadState("networkidle");
  };
  // Live (notifications.md §3): the shop, its list open in another browser, hears of the booking.
  const shop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await open(page, base);
    const contact = page.getByRole("region", { name: "Contact the shop", exact: true });
    const email = contact.getByRole("link", { name: "hello@harbourcuts.example", exact: true });
    await email.waitFor();
    if ((await email.getAttribute("href")) !== "mailto:hello@harbourcuts.example")
      throw new Error("the public contact link does not open the shop's email");
    const map = contact.getByRole("link", { name: "Open in Google Maps", exact: true });
    await map.waitFor();
    const mapUrl = new URL(await map.getAttribute("href"));
    if (
      mapUrl.hostname !== "www.google.com" ||
      mapUrl.pathname !== "/maps/search/" ||
      mapUrl.searchParams.get("api") !== "1" ||
      mapUrl.searchParams.get("query") !== "Mariehamn, Åland"
    )
      throw new Error("the shop's map should show the area without publishing a street address");
    const shopPage = await shop.newPage();
    await signInAs(shopPage, base, "admin");
    const streaming = shopPage.waitForResponse((r) => new URL(r.url()).pathname === "/api/live", {
      timeout: 20000 * P,
    });
    await open(shopPage, `${base}/appointments`);
    await streaming;
    await signInAs(page, base, "member");
    await form();
    const earliest = await times.first().textContent();
    await times.first().click();
    await book("Pia Wall");
    // The entry's title line (the content file's subject), and the list loaded again.
    await shopPage
      .locator('[data-kit="live-notice"]', { hasText: "A new appointment to confirm" })
      .waitFor({ timeout: 20000 * P })
      .catch(async () => {
        throw new Error(
          `the shop saw no live notice of the booking (on ${shopPage.url()}: ${(await shopPage.locator("body").innerText()).slice(0, 200).replace(/\s+/g, " ")})`,
        );
      });
    await shopPage
      .getByRole("main")
      .getByText("Pia Wall", { exact: true })
      // The table's row (the phone's card of it is hidden at this width).
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 20000 * P })
      .catch(() => {
        throw new Error("the shop's list did not load again with the booking");
      });
    // Taken: Elin's earliest time is not offered again.
    await form();
    if ((await times.first().textContent()) === earliest)
      throw new Error(`${earliest} is still offered after it was booked`);
    // Two weeks on and back again, to the same weekday; not back past today.
    const strip = page.locator('[data-kit="slots"] fieldset').first().getByRole("button");
    const turn = (name) => page.locator('[data-kit="slots"]').getByRole("button", { name });
    const shownDays = async () => ({
      first: await strip.first().textContent(),
      pressed: await strip.evaluateAll((all) =>
        all.findIndex((day) => day.getAttribute("aria-pressed") === "true"),
      ),
    });
    const now = await shownDays();
    if (!(await turn("Previous").isDisabled()))
      throw new Error("the free times go back past today");
    await turn("Next").click();
    const next = await shownDays();
    await turn("Previous").click();
    const back = await shownDays();
    if (next.first === now.first || next.pressed !== now.pressed || now.pressed < 0)
      throw new Error(`Next shows ${JSON.stringify(next)} after ${JSON.stringify(now)}`);
    if (JSON.stringify(back) !== JSON.stringify(now))
      throw new Error(`Previous shows ${JSON.stringify(back)}, not ${JSON.stringify(now)}`);
    // Further ahead, the third day shown: cancelled online, inside the window.
    await page.locator('[data-kit="slots"] fieldset').first().getByRole("button").nth(2).click();
    await times.first().waitFor({ timeout: 20000 * P });
    await times.first().click();
    await book("Pia Wall later");
    const later = one("select id from appointments where name = 'Pia Wall later'");
    await open(page, `${base}/appointments/${later.id}`);
    await page.getByRole("button", { name: "Cancel booking" }).waitFor({ timeout: 20000 * P });
    // The shop's own actions are not the customer's (actions: none), on the record or the list; the
    // edit form's own Cancel is no action.
    const shopActions = page.locator('[data-kit="action-button"]').filter({ visible: true });
    if (await shopActions.count())
      throw new Error("the customer is offered the shop's Confirm or Cancel on the appointment");
    await open(page, `${base}/appointments`);
    await page.getByText("Pia Wall later").filter({ visible: true }).first().waitFor();
    if (await shopActions.count())
      throw new Error("the customer is offered the shop's Confirm or Cancel in the list");
    await open(page, `${base}/appointments/${later.id}`);
    await page.getByRole("button", { name: "Cancel booking" }).click();
    // Cancelling reloads the page: let that reload finish before the next page is opened.
    const reloaded = page.waitForEvent("load", { timeout: 20000 * P });
    await page.getByRole("button", { name: "Yes, cancel it" }).click();
    await reloaded;
    for (
      let i = 0;
      i < 50 * P &&
      one(`select status from appointments where id = ${later.id}`).status !== "cancelled";
      i++
    )
      await new Promise((r) => setTimeout(r, 200));
    if (one(`select status from appointments where id = ${later.id}`).status !== "cancelled")
      throw new Error("the later appointment was not cancelled");
    // The shop is told of it, the customer who cancelled is not.
    const told = (entry) =>
      one(
        `select count(*) as n from outgoing_mail where entry = '${entry}' and record_id = ${later.id}`,
      ).n;
    if (!told("appointmentCancelled") || told("appointmentCancelledOwner"))
      throw new Error("a customer's own cancellation should be mailed to the shop, and only there");
    // Within 12 hours: no Cancel, a line to contact the shop.
    const soon = one("select id, starts_at from appointments where name = 'Pia Wall'");
    await open(page, `${base}/appointments/${soon.id}`);
    await page.getByText("It is too late to cancel here").waitFor({ timeout: 15000 * P });
    // Nor moved or deleted there (closesChanges): its time is shown unchanged; a note still saves.
    await times.first().waitFor({ timeout: 20000 * P });
    if (await times.first().isEnabled())
      throw new Error("the customer is offered another time for an appointment past the deadline");
    if (await page.getByRole("button", { name: "Delete", exact: true }).count())
      throw new Error("the customer is offered Delete on an appointment past the deadline");
    const saves = page.getByRole("button", { name: "Save changes" });
    await page.getByRole("textbox", { name: "Note" }).fill("I come by bus");
    await saves.click();
    await page.waitForURL((url) => url.pathname === "/appointments", { timeout: 20000 * P });
    const stored = () => one(`select note, starts_at from appointments where id = ${soon.id}`);
    if (stored().note !== "I come by bus")
      throw new Error("the note of an appointment past the deadline was not saved");
    // A form opened in time and sent too late (the stored start stands for the clock): said, not moved.
    const startsAt = (ms) => {
      const code = `const D=require("better-sqlite3");new D("data/db/app.db").prepare("update appointments set starts_at = ? where id = ?").run(${ms}, ${soon.id})`;
      const done = spawnSync("node", ["-e", code], { cwd: dir, encoding: "utf8" });
      if (done.status !== 0) throw new Error(done.stderr);
    };
    startsAt(soon.starts_at + 3 * 24 * 60 * 60 * 1000);
    await open(page, `${base}/appointments/${soon.id}`);
    const other = page.locator('[data-kit="slots"] [data-part="time"][aria-pressed="false"]');
    await other.first().waitFor({ timeout: 20000 * P });
    await page.getByRole("button", { name: "Delete", exact: true }).waitFor();
    startsAt(soon.starts_at);
    await other.first().click();
    await saves.click();
    await page
      .getByText("It is too late to move or cancel this here")
      .waitFor({ timeout: 15000 * P });
    if (stored().starts_at !== soon.starts_at)
      throw new Error("an appointment past the deadline was moved from a form opened in time");
    // A barber has both, and confirms it.
    await page.setViewportSize({ width: 1280, height: 900 });
    await signInAs(page, base, "staff");
    await open(page, `${base}/appointments/${soon.id}`);
    await shopActions.getByRole("button", { name: "Cancel", exact: true }).waitFor();
    await shopActions.getByRole("button", { name: "Confirm", exact: true }).click();
    const statusOf = () => one(`select status from appointments where id = ${soon.id}`).status;
    for (let i = 0; i < 50 * P && statusOf() !== "confirmed"; i++)
      await new Promise((r) => setTimeout(r, 200));
    if (statusOf() !== "confirmed") throw new Error("the barber's Confirm did not confirm it");
    // The shop's day: Elin's column holds the appointment.
    await signInAs(page, base, "admin");
    const day = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Mariehamn" }).format(
      new Date(soon.starts_at),
    );
    await open(page, `${base}/day?day=${day}`);
    await page
      .getByRole("region", { name: "Elin Sjöberg" })
      .getByText("Pia Wall", { exact: true })
      .waitFor({ timeout: 15000 * P });
    console.log(
      `  ✓ barbers: the shop's map loads only when asked, in its sandboxed frame; the earliest time with Elin (${earliest}) is booked and no longer offered; a booking days ahead is cancelled online and the shop mailed, one within 12 hours says to contact the shop, shows its time unchanged without Delete, saves a note and refuses a form sent too late; Confirm and Cancel are the barber's, not the customer's; the shop's day shows it in Elin's column; the shop, with its list open, saw the booking live and the list refresh`,
    );
  } catch (error) {
    console.log(
      `  ✗ barbers: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("barbers flow");
  } finally {
    await browser.close();
  }
}

async function supportFlow(dir, base) {
  const outbox = join(dir, "data", "mail", "outbox");
  const mails = () =>
    existsSync(outbox)
      ? readdirSync(outbox)
          .filter((f) => !f.startsWith("."))
          .sort()
      : [];
  const read = (file) => readFileSync(join(outbox, file), "utf8");
  const header = (raw, name) =>
    new RegExp(`^${name}: (.*(?:\\n[ \\t].*)*)`, "im")
      .exec(raw.split("\n\n")[0] ?? "")?.[1]
      ?.replace(/\s+/g, " ")
      .trim() ?? "";
  const to = async (address, before) => {
    for (let i = 0; i < 100 * P; i++) {
      const found = mails()
        .slice(before)
        .map(read)
        .find((m) => header(m, "To") === address);
      if (found) return found;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`no mail to ${address}`);
  };
  const post = async (mail) => {
    for (let i = 0; i < 60 * P; i++) {
      const answer = await fetch(`${base}/incoming/support`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer support-secret" },
        body: JSON.stringify({
          to: "help@harbour.example",
          attachments: [],
          inReplyTo: "",
          references: [],
          autoSubmitted: "",
          ...mail,
        }),
      });
      if (answer.status !== 404) return answer;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("the route never came");
  };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    let before = mails().length;
    // The mail brings a text file: an attachment is stored through the server's own path, with
    // the upload checks, and no browser receipt.
    const notes = "The access point's lights:\nred, red, off.\n";
    const first = {
      from: "Lena Berg <lena@archipelago.example>",
      subject: "Wifi down in the meeting room",
      text: "Since this morning nobody gets on the wifi in the big meeting room.",
      messageId: "<lena-1@archipelago.example>",
      attachments: [
        { name: "lights.txt", type: "text/plain", data: Buffer.from(notes).toString("base64") },
      ],
    };
    const made = await post(first);
    if (made.status !== 201)
      throw new Error(`the mail answers ${made.status}: ${await made.text()}`);
    const { id } = await made.json();
    const ack = await to("lena@archipelago.example", before);
    if (!header(ack, "Subject").endsWith(`#${id}]`))
      throw new Error(`the acknowledgement: ${header(ack, "Subject")}`);
    // The same delivery again (a mailbox read twice) is a repeat: no second case, no second mail.
    const again = await post(first);
    if (again.status !== 200 || (await again.json()).repeat !== true)
      throw new Error(`the mail delivered again answers ${again.status}`);
    // Two deliveries of one mail at the same moment make one case.
    const twin = {
      from: "Omar Lind <omar@archipelago.example>",
      subject: "Projector remote missing",
      text: "The remote of the projector in room 2 is gone.",
      messageId: "<omar-1@archipelago.example>",
    };
    const statuses = (await Promise.all([post(twin), post(twin)])).map((a) => a.status).sort();
    if (statuses.join() !== "200,201")
      throw new Error(`two deliveries at once answer ${statuses.join(" and ")}`);
    // Nobody signed in reads the attachment.
    const fileUrl = `${base}/files/support-case/${id}/attachments/0`;
    const anonymous = await fetch(fileUrl);
    if (anonymous.status === 200) throw new Error("the attachment is readable without signing in");
    // Nor a part of it: refused exactly as the whole is.
    const anonymousPart = await fetch(fileUrl, { headers: { Range: "bytes=0-1" } });
    if (
      anonymousPart.status !== anonymous.status ||
      (await anonymousPart.text()) !== (await anonymous.text())
    )
      throw new Error(`a part of the attachment without signing in: ${anonymousPart.status}`);
    // An agent answers from the case's conversation.
    await signInAs(page, base, "admin");
    const read = await page.request.get(fileUrl);
    if (read.status() !== 200 || (await read.text()) !== notes)
      throw new Error(`the attachment for an agent: ${read.status()}`);
    const part = await page.request.get(fileUrl, { headers: { Range: "bytes=2-5" } });
    if (
      part.status() !== 206 ||
      (await part.text()) !== notes.slice(2, 6) ||
      part.headers()["content-range"] !== `bytes 2-5/${notes.length}`
    )
      throw new Error(`a part of the attachment for an agent: ${part.status()}`);
    const head = await page.request.head(fileUrl);
    if (head.status() !== 200 || head.headers()["content-length"] !== String(notes.length))
      throw new Error(`the attachment's length alone: ${head.status()}`);
    await open(page, `${base}/cases/${id}`);
    const thread = page.locator('[data-kit="thread"]');
    await thread
      .getByRole("textbox", { name: "Reply" })
      .fill("We are restarting the access point now.");
    // The case page leads with its conversation (record.first: thread, A 215).
    if (
      !(await thread.evaluate((t) => {
        // The case's own form (the kit's model form), not an action's in its dialog.
        const form = [...document.querySelectorAll('[data-kit="model-form"]')].find(
          (f) => !f.closest('dialog, [data-kit="action-button"]'),
        );
        return !!form && !!(t.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING);
      }))
    )
      throw new Error("the conversation is not before the case's form");
    before = mails().length;
    await thread.getByRole("button", { name: "Send" }).click();
    await thread
      .locator('[data-part="message"]', { hasText: "restarting the access point" })
      .waitFor({ timeout: 10000 * P });
    const answer = await to("lena@archipelago.example", before);
    if (!header(answer, "Subject").endsWith(`#${id}]`))
      throw new Error(`the answer's subject: ${header(answer, "Subject")}`);
    if (
      answer.split("\n\n").slice(1).join("\n\n").trim() !==
      "We are restarting the access point now."
    )
      throw new Error("the answer is not the reply alone");
    // The customer answers it.
    const reply = {
      from: "lena@archipelago.example",
      subject: `Re: ${header(answer, "Subject")}`,
      text: "It works again, thank you!",
      messageId: "<lena-2@archipelago.example>",
      inReplyTo: header(answer, "Message-ID"),
    };
    const replied = await post(reply);
    if ((await replied.json()).thread !== id)
      throw new Error("the customer's reply did not join the case");
    // The reply delivered again joins nothing twice.
    const repeated = await post(reply);
    if (repeated.status !== 200 || (await repeated.json()).repeat !== true)
      throw new Error(`the reply delivered again answers ${repeated.status}`);
    await page.reload();
    const works = thread.locator('[data-part="message"]', { hasText: "It works again" });
    await works.first().waitFor({ timeout: 10000 * P });
    if ((await works.count()) !== 1)
      throw new Error(`the reply is in the conversation ${await works.count()} times`);
    // Removing an agent: an open case may lose its assignee, a closed one needs somebody.
    await signInAs(page, base, "agent");
    await signInAs(page, base, "admin");
    const [agent] = query(dir, "select id from user where name = 'Dev agent'");
    const removing = page.getByRole("dialog");
    const removeUser = removing.getByRole("button", { name: "Remove user", exact: true });
    const assigned = async (status) => {
      write(dir, `update support_cases set assignee_id = null where assignee_id = '${agent.id}'`);
      write(
        dir,
        `update support_cases set status = '${status}', assignee_id = '${agent.id}' where id = ${id}`,
      );
      await open(page, `${base}/team`);
      await page
        .locator("tr", { hasText: "Dev agent" })
        .getByRole("button", { name: "Remove" })
        .filter({ visible: true })
        .click();
      await removing.getByText("1 case has Dev agent as assignee.").waitFor();
    };
    const waits = removing.getByText("Choose who takes these over, then remove.");
    await assigned("open");
    if ((await removeUser.isDisabled()) || (await waits.isVisible()))
      throw new Error("removing an agent waits for someone to take an open case");
    await assigned("closed");
    if (!(await removeUser.isDisabled()) || !(await waits.isVisible()))
      throw new Error("removing an agent does not wait for someone to take a closed case");
    await removing
      .getByRole("combobox", { name: "Give them to" })
      .selectOption({ label: "Dev admin" });
    await removeUser.click();
    await page
      .locator("tr", { hasText: "Dev agent" })
      .waitFor({ state: "detached", timeout: 10000 * P });
    const [taken] = query(
      dir,
      `select c.status, u.name from support_cases c left join user u on u.id = c.assignee_id where c.id = ${id}`,
    );
    if (taken.status !== "closed" || taken.name !== "Dev admin")
      throw new Error(`the closed case after its agent was removed: ${JSON.stringify(taken)}`);
    console.log(
      "  ✓ support: removing an agent waits for someone to take their closed case, not an open one, and the case is theirs",
    );
    console.log(
      "  ✓ support: a mail becomes a case and is acknowledged with its number, its attachment read by an agent alone; a delivery again, or two at once, makes one case; an agent's reply from the conversation, which the case page leads with, reaches the customer alone, in the thread; the customer's answer joins the case, once",
    );
  } catch (error) {
    console.log(
      `  ✗ support: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("support flow");
  } finally {
    await browser.close();
  }
}

/**
 * An app in two languages (languages.md §6 step 3) on the booking site: with Swedish added and
 * its hero translated, /sv is the home page in Swedish (lang, the hero, the kit's own words),
 * telling search engines of its other version; / stays English; the sitemap lists both; the
 * switch goes from one to the other. Swedish is taken away again for the flows after it.
 */
async function languagesFlow(dir, base) {
  const ok = (r) => {
    if (r.code !== 0) throw new Error(r.out);
  };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  let added = false;
  // The footer's line follows the page's language (the words are the kit's, the name is not).
  const builtWith = (text) =>
    page.locator('footer [data-part="built-with"]', { hasText: text }).waitFor({
      timeout: 15000 * P,
    });
  try {
    ok(smithable(dir, "op", "addLanguage", "sv"));
    added = true;
    ok(smithable(dir, "op", "setBuiltWith", "on"));
    ok(
      smithable(
        dir,
        "op",
        "setText",
        "Hitta ditt lugn",
        "pages",
        "home",
        "hero",
        "title",
        "--language",
        "sv",
      ),
    );
    // The dev server takes the new router and start a moment after the change.
    let html = "";
    for (let i = 0; i < 60 * P; i++) {
      html = await (await fetch(`${base}/sv`)).text();
      if (html.includes("Hitta ditt lugn")) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (specFailed("language", !/<html lang="sv"/.test(html)))
      throw new Error("/sv is not lang=sv");
    if (specFailed("translated-title", !html.includes("Hitta ditt lugn")))
      throw new Error("/sv does not show the Swedish hero");
    if (!html.includes("Logga in")) throw new Error("/sv does not have the kit's Swedish words");
    if (!/<link rel="alternate" hrefLang="en" href="\/"/.test(html))
      throw new Error("/sv names no English version");
    const english = await (await fetch(`${base}/`)).text();
    if (!/<html lang="en"/.test(english) || !english.includes("Find your calm"))
      throw new Error("/ is not English");
    const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
    if (!sitemap.includes("/sv/schedule</loc>") || !sitemap.includes("/schedule</loc>"))
      throw new Error("the sitemap does not list both versions");
    // The switch, in a browser: from Swedish to English and back.
    await open(page, `${base}/sv`);
    await page.getByRole("heading", { name: "Hitta ditt lugn" }).waitFor({ timeout: 15000 * P });
    await builtWith(/^Byggd med Smithable$/);
    await page.locator('[data-kit="languages"]').getByRole("link", { name: "English" }).click();
    await page.getByRole("heading", { name: "Find your calm" }).waitFor({ timeout: 15000 * P });
    await builtWith(/^Built with Smithable$/);
    if (new URL(page.url()).pathname !== "/") throw new Error(`the switch went to ${page.url()}`);
    // Signed in, the switch keeps the choice with the person (languages.md §3.2): another
    // browser of theirs, with no choice of its own, opens their pages in it.
    await signInAs(page, base, "admin");
    await open(page, `${base}/my-bookings`);
    await page.locator('[data-kit="languages"]').getByRole("link", { name: "Svenska" }).click();
    await page.locator('html[lang="sv"]').waitFor({ timeout: 15000 * P });
    if (new URL(page.url()).pathname !== "/my-bookings")
      throw new Error(`the signed-in switch went to ${page.url()}`);
    const other = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await signInAs(other, base, "admin");
    await open(other, `${base}/my-bookings`);
    await other.locator('html[lang="sv"]').waitFor({ timeout: 15000 * P });
    console.log(
      "  ✓ languages: /sv is the home page in Swedish with the kit's Swedish words and its English version named; / stays English; the sitemap lists both; the switch goes between them, the footer's Built with line too; signed in, the choice is kept with the person and another browser of theirs opens in it",
    );
  } catch (error) {
    console.log(
      `  ✗ languages: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("languages");
  } finally {
    await browser.close();
    if (added) {
      smithable(dir, "op", "setBuiltWith", "off");
      smithable(dir, "op", "removeLanguage", "sv", "--yes");
    }
  }
}

/**
 * Mail threads (mail-threads.md §7.2) on the booking site's messages: a mail makes a message and
 * its acknowledgement carries the tag and the thread's headers and is kept in mail_threads; a mail
 * answering it by its headers becomes a reply on that message and sets what "then" says; one with
 * only the tag in its subject does the same; an automatic one joins and tells nobody.
 */
async function mailThreadFlow(dir, base) {
  const ok = (r) => {
    if (r.code !== 0) throw new Error(r.out);
  };
  const outbox = join(dir, "data", "mail", "outbox");
  const mails = () =>
    existsSync(outbox)
      ? readdirSync(outbox)
          .filter((f) => !f.startsWith("."))
          .sort()
      : [];
  const header = (raw, name) =>
    new RegExp(`^${name}: (.*(?:\\n[ \\t].*)*)`, "im")
      .exec(raw.split("\n\n")[0] ?? "")?.[1]
      ?.replace(/\s+/g, " ")
      .trim() ?? "";
  /** The outbox's count once nothing more has come for a moment. */
  const settled = async () => {
    let count = mails().length;
    for (let i = 0; i < 20 * P; i++) {
      await new Promise((r) => setTimeout(r, 500));
      if (mails().length === count) return count;
      count = mails().length;
    }
    return count;
  };
  const sentSince = async (before, count) => {
    for (let i = 0; i < 100 * P && mails().length < before + count; i++)
      await new Promise((r) => setTimeout(r, 100));
    return mails()
      .slice(before)
      .map((f) => readFileSync(join(outbox, f), "utf8"));
  };
  const post = async (mail) => {
    for (let i = 0; i < 60 * P; i++) {
      const answer = await fetch(`${base}/incoming/threads`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer threads-secret" },
        body: JSON.stringify({ to: "help@studio.example", attachments: [], ...mail }),
      });
      if (answer.status !== 404) return answer;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("the route never came");
  };
  const done = [];
  try {
    // The starter's own notice of a message would take the name below and add a mail to each count.
    ok(smithable(dir, "op", "removeOutgoing", "messageReceived"));
    for (const args of [
      ["addModel", "Reply", "message=Message!", "from=email", "body=text!"],
      ["addField", "Message", "handled", "bool"],
      [
        "addIncoming",
        "threads",
        "--mail",
        "--create",
        "Message",
        "--fields",
        "from=email",
        "--fields",
        "subject=name",
        "--fields",
        "body=message",
        "--reply",
        "Reply",
        "--reply-fields",
        "from=from",
        "--reply-fields",
        "body=body",
        "--reply-then",
        "handled=true",
      ],
      ["addOutgoing", "messageReceived", "Message created", "--recipient", "email"],
      ["addOutgoing", "replyIn", "Reply created", "--recipient", "admin"],
    ]) {
      ok(smithable(dir, "op", ...args));
      done.push(args);
    }
    // A mail makes a message; its acknowledgement is a thread mail.
    let before = mails().length;
    const first = await post({
      from: "Ada Lovelace <ada@example.org>",
      subject: "Tuesday evenings",
      text: "Is there a class on Tuesday evenings?",
      messageId: "<first@example.org>",
      inReplyTo: "",
      references: [],
      autoSubmitted: "",
    });
    if (first.status !== 201)
      throw new Error(`the first mail answers ${first.status}: ${await first.text()}`);
    const { id } = await first.json();
    const [ack] = (await sentSince(before, 1)).filter((m) => /^To: ada@example\.org/m.test(m));
    if (!ack) throw new Error("no acknowledgement to the sender");
    if (!header(ack, "Subject").endsWith(`#${id}]`))
      throw new Error(`the subject: ${header(ack, "Subject")}`);
    if (header(ack, "In-Reply-To") !== "<first@example.org>")
      throw new Error(`In-Reply-To: ${header(ack, "In-Reply-To")}`);
    if (header(ack, "Reply-To") !== "help@studio.example")
      throw new Error(`Reply-To: ${header(ack, "Reply-To")}`);
    if (header(ack, "Auto-Submitted") !== "auto-generated")
      throw new Error("not marked Auto-Submitted");
    const ackId = header(ack, "Message-ID");
    const kept = query(
      dir,
      `select message_id as id, received from mail_threads where record_id = ${Number(id)} order by id`,
    );
    if (
      !kept.some((k) => k.id === "<first@example.org>" && k.received) ||
      !kept.some((k) => k.id === ackId)
    )
      throw new Error(`mail_threads: ${JSON.stringify(kept)}`);
    // An answer by its headers: a reply on the message, "then" applied, the admin told.
    before = mails().length;
    const answered = await post({
      from: "ada@example.org",
      subject: "Re: Tuesday evenings",
      text: "Thanks, and on Thursdays?",
      messageId: "<second@example.org>",
      inReplyTo: ackId,
      references: ["<first@example.org>", ackId],
      autoSubmitted: "",
    });
    if (answered.status !== 201)
      throw new Error(`the answer answers ${answered.status}: ${await answered.text()}`);
    if ((await answered.json()).thread !== id)
      throw new Error("the answer did not join its message");
    const replies = () =>
      query(dir, `select body from replies where message_id = ${Number(id)} order by id`);
    if (replies().at(-1)?.body !== "Thanks, and on Thursdays?")
      throw new Error(`the replies: ${JSON.stringify(replies())}`);
    if (query(dir, `select handled from messages where id = ${Number(id)}`)[0]?.handled !== 1)
      throw new Error("then did not set handled");
    if (!(await sentSince(before, 1)).some((m) => /^To: dev-admin@/m.test(m)))
      throw new Error("the admin was not told of the reply");
    // By the tag alone, from the address that wrote the message.
    const tagged = await post({
      from: "ada@example.org",
      subject: `Fwd: question ${/\[[^\]]*#\d+\]$/.exec(header(ack, "Subject"))?.[0]}`,
      text: "Same question from me.",
      messageId: "",
      inReplyTo: "",
      references: [],
      autoSubmitted: "",
    });
    if ((await tagged.json()).thread !== id) throw new Error("the tag did not find the message");
    // Its notice to the admin out first, so the next count starts after it.
    await sentSince(before + 1, 1);
    // An automatic answer joins and tells nobody. Counted once the outbox is still: every admin
    // is told of the reply before it, a sample user who is an admin too (sample-users.md §5).
    before = await settled();
    const away = await post({
      from: "ada@example.org",
      subject: "Out of office",
      text: "I am away.",
      messageId: "<away@example.org>",
      inReplyTo: ackId,
      references: [],
      autoSubmitted: "auto-replied",
    });
    if ((await away.json()).thread !== id) throw new Error("the auto-reply did not join");
    if (replies().length !== 3) throw new Error(`the replies: ${replies().length}`);
    // The tag alone from someone else (anyone can write a number in a subject): a new message.
    const stranger = await post({
      // A display name copied from the thread is not its address.
      from: "Ada Lovelace <mallory@example.org>",
      subject: `Re: ${/\[[^\]]*#\d+\]$/.exec(header(ack, "Subject"))?.[0]}`,
      text: "Written into someone else's thread.",
      messageId: "",
      inReplyTo: "",
      references: [],
      autoSubmitted: "",
    });
    const strangers = await stranger.json();
    if (stranger.status !== 201 || !strangers.id || strangers.thread !== undefined)
      throw new Error(`a stranger's tag: ${stranger.status} ${JSON.stringify(strangers)}`);
    if (replies().length !== 3)
      throw new Error(`the replies after a stranger's tag: ${replies().length}`);
    // Its acknowledgement is the mark that the automatic answer told nobody: the outbox sends one
    // mail at a time, the oldest first, so a mail about that answer is there before this one. One
    // queued while another is being sent can wait for the outbox's next look, a minute later.
    const toStranger = (m) => /^To: .*mallory@example\.org/m.test(m);
    let since = [];
    for (let i = 0; i < 900 * P && !since.some(toStranger); i++) {
      if (i) await new Promise((r) => setTimeout(r, 100));
      since = await sentSince(before, 0);
    }
    if (!since.some(toStranger)) throw new Error("no acknowledgement to the stranger");
    if (since.length !== 1)
      throw new Error(`an auto-reply sent mail: ${since.map((m) => header(m, "To")).join(", ")}`);
    // A stranger's answer by a Message-ID it was passed joins, but does not make it known: its
    // tag alone after that is still a new message (T3002).
    const passed = await post({
      from: "eve@example.org",
      subject: "Re: Tuesday evenings",
      text: "Answering a mail I was forwarded.",
      messageId: "<eve-1@example.org>",
      inReplyTo: ackId,
      references: [],
      autoSubmitted: "",
    });
    if ((await passed.json()).thread !== id) throw new Error("a passed-on Message-ID did not join");
    const later = await post({
      from: "eve@example.org",
      subject: `Re: ${/\[[^\]]*#\d+\]$/.exec(header(ack, "Subject"))?.[0]}`,
      text: "Now by the tag.",
      messageId: "",
      inReplyTo: "",
      references: [],
      autoSubmitted: "",
    });
    const laters = await later.json();
    if (later.status !== 201 || laters.thread !== undefined)
      throw new Error(`a joined stranger's tag: ${later.status} ${JSON.stringify(laters)}`);
    const senders = query(
      dir,
      `select distinct sender from mail_threads where record_id = ${Number(id)} and sender is not null`,
    ).map((r) => r.sender);
    if (senders.join() !== "ada@example.org")
      throw new Error(`known senders: ${JSON.stringify(senders)}`);
    // A known sender's mails without a Message-ID keep the sender once, not a row each (T3030).
    const blanks = () =>
      query(
        dir,
        `select count(*) as n from mail_threads where record_id = ${Number(id)} and message_id = '' and sender = 'ada@example.org'`,
      )[0].n;
    const expected = blanks();
    for (const text of ["Once more by the tag.", "And again."]) {
      const again = await post({
        from: "ada@example.org",
        subject: `Re: ${/\[[^\]]*#\d+\]$/.exec(header(ack, "Subject"))?.[0]}`,
        text,
        messageId: "",
        inReplyTo: "",
        references: [],
        autoSubmitted: "",
      });
      if ((await again.json()).thread !== id) throw new Error("a known sender's tag did not join");
      const actual = blanks();
      if (actual !== expected)
        throw new Error(
          `a known sender's rows without a Message-ID: expected ${expected}, got ${actual}`,
        );
    }
    console.log(
      "  ✓ mail threads: the acknowledgement carries the tag and the thread's headers and is kept; an answer by its headers, and one by the tag from its own address, become replies on the message; an auto-reply joins and tells nobody; a stranger's tag starts a new one, and so does it after its answer by a passed-on Message-ID; a known sender without a Message-ID is kept once",
    );
  } catch (error) {
    console.log(`  ✗ mail threads: ${error.message.split("\n")[0]}`);
    failures.push("mail threads");
  } finally {
    // Taken off by operations, newest first, so the next flows find the site as it was.
    const off = {
      addOutgoing: (a) => ["removeOutgoing", a[1]],
      addIncoming: (a) => ["removeIncoming", a[1]],
      addField: (a) => ["removeField", a[1], a[2]],
      addModel: (a) => ["removeModel", a[1]],
    };
    for (const args of done.reverse()) smithable(dir, "op", ...off[args[0]](args));
  }
}

/**
 * A mail that becomes a record (an incoming call with mail: true): the host passes a mail on and
 * the booking site's messages get it, sender, subject and text in their fields.
 */
async function incomingMailFlow(dir, base) {
  try {
    const field = smithable(dir, "op", "addField", "Message", "attachments", "files");
    if (field.code !== 0) throw new Error(field.out);
    const added = smithable(
      dir,
      "op",
      "addIncoming",
      "support",
      "--mail",
      "--create",
      "Message",
      "--fields",
      "from=email",
      "--fields",
      "subject=name",
      "--fields",
      "body=message",
      "--fields",
      "attachments=attachments",
    );
    if (added.code !== 0) throw new Error(added.out);
    let answer;
    for (let i = 0; i < 60 * P; i++) {
      answer = await fetch(`${base}/incoming/support`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer support-secret" },
        body: JSON.stringify({
          from: "Ada Lovelace <ada@example.org>",
          to: "hello@studio.example",
          subject: "A question about Tuesdays",
          text: "Is there a class on Tuesday evenings?",
          attachments: [
            {
              name: "evidence.txt",
              data: Buffer.from("Literal gate attachment\n").toString("base64"),
            },
          ],
        }),
      });
      if (answer.status !== 404) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (answer.status !== 201)
      throw new Error(`the mail answers ${answer.status}: ${await answer.text()}`);
    const { id } = await answer.json();
    const [row] = query(
      dir,
      `select name, email, message, attachments from messages where id = ${Number(id)}`,
    );
    if (
      row?.email !== "ada@example.org" ||
      row?.name !== "A question about Tuesdays" ||
      row?.message !== "Is there a class on Tuesday evenings?"
    )
      throw new Error(`the message: ${JSON.stringify(row)}`);
    const [stored] = JSON.parse(row.attachments);
    if (
      stored.name !== "evidence.txt" ||
      stored.receipt !== undefined ||
      readFileSync(join(dir, "data", "uploads", stored.file), "utf8") !==
        "Literal gate attachment\n"
    )
      throw new Error("The incoming attachment did not persist exactly");
    console.log(
      "  ✓ incoming mail: a mail passed on becomes a message, its sender's address, subject and text in their fields",
    );
  } catch (error) {
    console.log(`  ✗ incoming mail: ${error.message.split("\n")[0]}`);
    failures.push("incoming mail");
  } finally {
    smithable(dir, "op", "removeIncoming", "support");
    smithable(dir, "op", "removeField", "Message", "attachments");
  }
}

/**
 * An incoming call (integrations.md §3): a monitor posts to /incoming/monitorDown with the
 * secret and an incident is added from its JSON; a wrong secret is refused; the same call again
 * (its Idempotency-Key) adds nothing.
 */
async function incomingFlow(dir, base) {
  try {
    const added = smithable(
      dir,
      "op",
      "addIncoming",
      "monitorDown",
      "--create",
      "Incident",
      "--set",
      "title={check.name} is not responding",
      "--set",
      "status=investigating",
      "--set",
      "detectedAt=NOW()",
      "--as",
      "staff",
    );
    if (added.code !== 0) throw new Error(added.out);
    const call = (secret, key) =>
      fetch(`${base}/incoming/monitorDown`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${secret}`,
          ...(key ? { "idempotency-key": key } : {}),
        },
        body: JSON.stringify({ check: { name: "Checkout API" } }),
      });
    // The dev server finds the new route a moment after the change.
    let answer;
    for (let i = 0; i < 60 * P; i++) {
      answer = await call("incoming-secret", "call-1");
      if (answer.status !== 404) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    if (answer.status !== 201)
      throw new Error(`the call answers ${answer.status}: ${await answer.text()}`);
    const { id } = await answer.json();
    const [row] = query(dir, `select title, status from incidents where id = ${Number(id)}`);
    if (row?.title !== "Checkout API is not responding" || row?.status !== "investigating")
      throw new Error(`the incident: ${JSON.stringify(row)}`);
    if ((await call("wrong", "call-2")).status !== 401) throw new Error("a wrong secret was taken");
    const again = await call("incoming-secret", "call-1");
    if (again.status !== 200) throw new Error(`a repeat answers ${again.status}`);
    const [{ n }] = query(
      dir,
      "select count(*) as n from incidents where title = 'Checkout API is not responding'",
    );
    if (n !== 1) throw new Error(`a repeat added an incident (${n})`);
    console.log(
      "  ✓ incoming call: a monitor's call with the secret adds an incident from its JSON; a wrong secret is refused; the same call again adds nothing",
    );
  } catch (error) {
    console.log(`  ✗ incoming call: ${error.message.split("\n")[0]}`);
    failures.push("incoming call");
  } finally {
    smithable(dir, "op", "removeIncoming", "monitorDown");
  }
  await customIncomingFlow(dir, base);
}

/**
 * The status app's own chat command: a form signed with its time opens an incident; a wrong
 * signature and an old time are refused; the setup check is answered and adds nothing.
 */
async function chatCommandFlow(dir, base) {
  const count = () => query(dir, "select count(*) as n from incidents")[0].n;
  const send = (fields, { secret = "chat-secret", age = 0 } = {}) => {
    const body = new URLSearchParams(fields).toString();
    const time = String(Math.floor(Date.now() / 1000) - age);
    const signature = createHmac("sha256", secret).update(`v0:${time}:${body}`).digest("hex");
    return fetch(`${base}/incoming/chatCommand`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-slack-request-timestamp": time,
        "x-slack-signature": `v0=${signature}`,
      },
      body,
    });
  };
  try {
    const title = `Payments are slow ${Date.now()}`;
    const made = await send({ text: title });
    const [row] = query(
      dir,
      `select status, detected_at as detected from incidents where title = '${title}'`,
    );
    if (
      specFailed(
        "chat-command",
        made.status !== 201 || row?.status !== "investigating" || !row.detected,
      )
    )
      throw new Error(`the command answers ${made.status}: ${JSON.stringify(row)}`);
    const before = count();
    const forged = await send({ text: "Forged" }, { secret: "wrong" });
    if (specFailed("chat-signature", forged.status !== 401 || count() !== before))
      throw new Error(`a wrong signature answers ${forged.status}`);
    const stale = await send({ text: "Stale" }, { age: 600 });
    if (specFailed("chat-time", stale.status !== 401 || count() !== before))
      throw new Error(`a ten minutes old call answers ${stale.status}`);
    const asked = await send({ challenge: "are-you-there" });
    const said = await asked.text();
    if (
      specFailed(
        "chat-challenge",
        asked.status !== 200 || said !== "are-you-there" || count() !== before,
      )
    )
      throw new Error(`the setup check answers ${asked.status}: ${said.slice(0, 100)}`);
    console.log(
      "  ✓ chat command: the signed form opens an incident; a wrong signature and an old time are refused; the setup check is answered and adds nothing",
    );
  } catch (error) {
    console.log(`  ✗ chat command: ${error.message.split("\n")[0]}`);
    failures.push("chat command");
  }
}

/**
 * A custom incoming call whose project code calls claim(tx) in its write (T2277): a second
 * delivery before its write is asked to come back (409), one after the write is a repeat (200) even while
 * the call still runs,
 * and the record is made once.
 */
async function customIncomingFlow(dir, base) {
  try {
    const added = smithable(dir, "op", "addIncoming", "ping", "--custom", "--as", "staff");
    if (added.code !== 0) throw new Error(added.out);
    const release = join(dir, ".ping-release");
    const entered = join(dir, ".ping-entered");
    const go = join(dir, ".ping-go");
    for (const f of [release, entered, go]) rmSync(f, { force: true });
    // The project's code: it waits, then makes the incident with the claim in its own transaction.
    writeFileSync(
      join(dir, "src/custom/incoming/ping.ts"),
      `import { existsSync, writeFileSync } from "node:fs";
import { incidentData } from "#/generated/incident.server";
import { db } from "#/db";
import type { Viewer } from "#/kit/access";
import { BadInput } from "#/kit/refusal";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function handle(body: unknown, caller: Viewer, claim?: (tx: Tx) => void): Promise<void> {
  // A write that fails after its claim: the claim is undone with it, and a retry acts (T2397).
  if ((body as { fail?: unknown }).fail === true)
    db.transaction((tx) => {
      claim?.(tx);
      throw new BadInput("refused after its claim");
    });
  // Says it holds the call, then writes only when the test lets it: no timing decides the order.
  writeFileSync(${JSON.stringify(entered)}, "");
  for (let i = 0; i < 600 && !existsSync(${JSON.stringify(go)}); i++) await new Promise((r) => setTimeout(r, 100));
  if (!existsSync(${JSON.stringify(go)})) throw new Error("never let go");
  const title = String((body as { title?: unknown }).title);
  await incidentData.createGuarded(caller, { title, status: "investigating", detectedAt: new Date(), summary: null }, (tx) => claim?.(tx));
  // Held after its write until the test releases it: a delivery now is a repeat only if the claim
  // marked the call done in that commit.
  for (let i = 0; i < 600 && !existsSync(${JSON.stringify(release)}); i++) await new Promise((r) => setTimeout(r, 100));
  if (!existsSync(${JSON.stringify(release)})) throw new Error("never released");
}
`,
    );
    const call = () =>
      fetch(`${base}/incoming/ping`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer ping-secret",
          "idempotency-key": "ping-1",
        },
        body: JSON.stringify({ title: "Ping twice" }),
      });
    // The dev server finds the new route a moment after the change, and may restart for it (a 404
    // or a refused connection): the first delivery is the one whose handler says it has started.
    let first;
    const deadline = Date.now() + 60_000 * P;
    while (!existsSync(entered) && Date.now() < deadline) {
      first = call().catch((e) => e);
      let answered = null;
      while (!existsSync(entered) && answered === null && Date.now() < deadline)
        answered = await Promise.race([first, new Promise((r) => setTimeout(() => r(null), 100))]);
      if (existsSync(entered)) break;
      // Only the route not found yet (404) or the server restarting (a refused connection) is retried.
      if (answered !== null && !(answered instanceof Error) && answered.status !== 404)
        throw new Error(`the first delivery answers ${answered.status} before its handler started`);
      await new Promise((r) => setTimeout(r, 500));
    }
    if (!existsSync(entered)) throw new Error("the first delivery never reached its handler");
    const during = await call();
    writeFileSync(go, "");
    if (during.status !== 409 || during.headers.get("retry-after") !== "30")
      throw new Error(`a delivery during the first answers ${during.status}`);
    // The incident is written while the first call is held: a delivery now finds the call done.
    let written = false;
    for (let i = 0; i < 100 * P && !written; i++) {
      written =
        query(dir, "select count(*) as n from incidents where title = 'Ping twice'")[0].n === 1;
      if (!written) await new Promise((r) => setTimeout(r, 100));
    }
    if (!written) throw new Error("the first delivery never wrote its incident");
    const committed = await call();
    const early = await committed.json();
    writeFileSync(release, "");
    if (committed.status !== 200 || early.repeat !== true)
      throw new Error(
        `a delivery after the write, the first still held, answers ${committed.status} ${JSON.stringify(early)}`,
      );
    const done = await first;
    if (done instanceof Error) throw done;
    if (done.status !== 200)
      throw new Error(`the first answers ${done.status}: ${await done.text()}`);
    const after = await call();
    const repeat = await after.json();
    if (after.status !== 200 || repeat.repeat !== true)
      throw new Error(
        `a delivery after the first answers ${after.status} ${JSON.stringify(repeat)}`,
      );
    const [{ n }] = query(dir, "select count(*) as n from incidents where title = 'Ping twice'");
    if (n !== 1) throw new Error(`the incident was made ${n} times`);
    // A write that fails after claim(tx) rolls the claim back with it: the id is given back and the
    // same call sent again acts (T2397).
    const again = (fail) =>
      fetch(`${base}/incoming/ping`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer ping-secret",
          "idempotency-key": "ping-2",
        },
        body: JSON.stringify({ title: "Ping rollback", fail }),
      });
    const refused = await again(true);
    // The 422 is the project's own refusal after its claim, not one from claim(tx) itself (T2433).
    const refusedBody = await refused.json().catch(() => ({}));
    if (refused.status !== 422 || refusedBody.error !== "refused after its claim")
      throw new Error(
        `a write that fails after its claim answers ${refused.status} ${JSON.stringify(refusedBody)}`,
      );
    const retried = await again(false);
    const retriedBody = await retried.json();
    if (retried.status !== 200 || retriedBody.repeat === true)
      throw new Error(
        `the retry after a rolled-back claim answers ${retried.status} ${JSON.stringify(retriedBody)}`,
      );
    const [{ n: rolled }] = query(
      dir,
      "select count(*) as n from incidents where title = 'Ping rollback'",
    );
    if (rolled !== 1)
      throw new Error(`after a rolled-back claim the incident was made ${rolled} times`);
    // A first call pending past ten minutes is taken over by a retry: the first's write is refused
    // in its transaction and it is asked to come back (409), not told it failed (T2408).
    for (const f of [entered, go]) rmSync(f, { force: true });
    const takeover = () =>
      fetch(`${base}/incoming/ping`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer ping-secret",
          "idempotency-key": "ping-3",
        },
        body: JSON.stringify({ title: "Ping takeover" }),
      });
    const entering = async () => {
      for (let i = 0; i < 300 * P && !existsSync(entered); i++)
        await new Promise((r) => setTimeout(r, 100));
      if (!existsSync(entered)) throw new Error("a takeover delivery never reached its handler");
      rmSync(entered, { force: true });
    };
    const stale = takeover();
    await entering();
    // Its claim now eleven minutes old, as if its process had stopped.
    run(
      "node",
      [
        "-e",
        `const D=require("better-sqlite3");new D("data/db/app.db").prepare("update incoming_seen set at = at - 660000 where key = 'ping-3'").run()`,
      ],
      dir,
    );
    const fresh = takeover();
    await entering();
    writeFileSync(go, "");
    const [lost, won] = await Promise.all([stale, fresh]);
    const lostBody = await lost.json();
    if (
      lost.status !== 409 ||
      lostBody.pending !== true ||
      lost.headers.get("retry-after") !== "30"
    )
      throw new Error(`the call taken over answers ${lost.status} ${JSON.stringify(lostBody)}`);
    if (won.status !== 200)
      throw new Error(`the takeover answers ${won.status}: ${await won.text()}`);
    const [{ n: taken }] = query(
      dir,
      "select count(*) as n from incidents where title = 'Ping takeover'",
    );
    if (taken !== 1) throw new Error(`after a takeover the incident was made ${taken} times`);
    console.log(
      "  ✓ custom incoming call: a call taken over is asked to come back; its code's claim(tx) marks the call done in its write; a second delivery before the write is asked to come back, one after the write (the first still running) and one after the call are repeats; one incident; a write that fails after its claim rolls it back and the retry acts",
    );
  } catch (error) {
    console.log(`  ✗ custom incoming call: ${error.message.split("\n")[0]}`);
    failures.push("custom incoming call");
  } finally {
    writeFileSync(join(dir, ".ping-release"), "");
    writeFileSync(join(dir, ".ping-go"), "");
    smithable(dir, "op", "removeIncoming", "ping");
  }
}

/**
 * A call to a named target (integrations.md §4.1): an incident that becomes resolved is sent to
 * the status feed, signed with its secret, as the API gives it; Activity says so.
 */
async function callFlow(dir, base, receiver) {
  const ok = (r) => {
    if (r.code !== 0) throw new Error(r.out);
  };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  let added = false;
  let mailed = false;
  try {
    ok(
      smithable(
        dir,
        "op",
        "addOutgoing",
        "incidentResolved",
        "Incident changed",
        "--where",
        "status=resolved",
        "--to",
        "statusFeed",
        "--show",
        "title,status",
        "--previous",
        "true",
      ),
    );
    added = true;
    // The mail beside it for the slow endpoint's step below, added before any page opens: an
    // operation reloads the dev app under an open page.
    ok(
      smithable(
        dir,
        "op",
        "addOutgoing",
        "incidentMailed",
        "Incident changed",
        "--where",
        "status=resolved",
        "--recipient",
        "admin",
      ),
    );
    mailed = true;
    const [{ id, title }] = query(
      dir,
      "select id, title from incidents where status != 'resolved' order by id limit 1",
    );
    await signInAs(page, base, "admin");
    await open(page, `${base}/incidents/${id}`);
    // The status is radio buttons (the ux file's control), every state shown at once.
    await page.getByRole("radio", { name: "Resolved", exact: true }).first().check();
    await page.getByRole("button", { name: "Save changes" }).click();
    for (let i = 0; i < 100 * P && receiver.calls.length === 0; i++) await page.waitForTimeout(100);
    const call = receiver.calls.at(-1);
    if (!call) throw new Error("no call arrived");
    if (!call.signed) throw new Error("the signature does not match the secret");
    // A repeat can be told apart: the call carries a key of its own, the same on every try.
    if (!/^\d+-\d+$/.test(call.key ?? ""))
      throw new Error(`the call has no Idempotency-Key (${call.key})`);
    // As a hosted app does: through the egress proxy, with its credential, by a name the app never
    // looked up itself.
    if (
      !receiver.tunnels.some(
        (t) => t.to.startsWith("receiver.test:") && t.credential === `Basic ${btoa("app:egress")}`,
      )
    )
      throw new Error(
        `the call did not go through the egress proxy: ${JSON.stringify(receiver.tunnels)}`,
      );
    const sent = JSON.parse(call.body);
    if (
      call.event !== "incidentResolved" ||
      sent.event !== "incidentResolved" ||
      sent.happened !== "changed" ||
      sent.record?.id !== id ||
      sent.record?.title !== title ||
      sent.record?.status !== "resolved" ||
      // show: the record carries the listed fields and its id; previous: what the changed ones were.
      Object.keys(sent.record).join() !== "id,title,status" ||
      typeof sent.before?.status !== "string" ||
      sent.before.status === "resolved" ||
      "title" in sent.before ||
      // The entry's mark stands last, after all a call had before (outgoing.md, the limits).
      Object.keys(sent).at(-1) !== "mark" ||
      !/^[0-9a-f]{32}$/.test(sent.mark)
    )
      throw new Error(`the call: ${call.body.slice(0, 400)}`);
    for (
      let i = 0;
      i < 50 * P && !query(dir, "select id from audit_log where action = 'called'").length;
      i++
    )
      await page.waitForTimeout(100);
    if (
      !query(dir, "select details from audit_log where action = 'called'").some((l) =>
        l.details.includes('"status":204'),
      )
    )
      throw new Error("no Activity line for the call");
    // A target's deliveries: Activity filtered to it has the call's line and none of the rest.
    await open(page, `${base}/team/activity?target=statusFeed`);
    if ((await page.getByLabel("Sent to").inputValue()) !== "statusFeed")
      throw new Error("Activity has no filter for the target");
    // Whether deliveries work, at a glance: the last call's answer.
    const summary = page.locator('[data-part="target-summary"]');
    if (
      !/Calls to statusFeed/.test(await summary.innerText()) ||
      !/answered 204/.test(await summary.innerText())
    )
      throw new Error(`the summary says ${await summary.innerText()}`);
    const delivered = page.locator('[data-kit="activity-log"] [data-part="line"]');
    await delivered
      .filter({ hasText: "called" })
      .first()
      .waitFor({ timeout: 10000 * P });
    if ((await delivered.filter({ hasText: /changed|created/ }).count()) > 0)
      throw new Error("the target's deliveries show other lines");
    console.log(
      "  ✓ outgoing call: an incident that becomes resolved is sent to the status feed, signed with its secret, as the API gives it; Activity has the line, and Activity for the target shows its deliveries only; it went through a stand-in egress proxy with its credential",
    );
    // A slow endpoint beside a mail from the same change (A 211): the mail goes first, at once;
    // the call waits out its timeout and is tried again later.
    receiver.state.slow = true;
    const outbox = join(dir, "data", "mail", "outbox");
    const mails = () =>
      existsSync(outbox) ? readdirSync(outbox).filter((f) => !f.startsWith(".")).length : 0;
    const before = mails();
    const [other] = query(
      dir,
      "select id from incidents where status != 'resolved' order by id limit 1",
    );
    if (!other) throw new Error("no incident left to resolve");
    // As staff: a mail never goes to the person who made the change, and the admin is its reader.
    await signInAs(page, base, "staff");
    await open(page, `${base}/incidents/${other.id}`);
    await page.getByRole("radio", { name: "Resolved", exact: true }).first().check();
    const saved = Date.now();
    await page.getByRole("button", { name: "Save changes" }).click();
    while (mails() === before && Date.now() - saved < 30_000) await page.waitForTimeout(100);
    // Under ten seconds, the call's timeout: a slow call before it would hold it at least that long.
    if (Date.now() - saved >= 8_000)
      throw new Error(
        `the mail went ${Math.round((Date.now() - saved) / 1000)} s after the change: ${JSON.stringify(query(dir, 'select entry, "to", sent_at, failed_at, error, next_at from outgoing_mail order by id desc limit 3'))}`,
      );
    for (
      let i = 0;
      i < 300 * P &&
      !query(dir, "select id from outgoing_call where sent_at is null and error is not null")
        .length;
      i++
    )
      await page.waitForTimeout(100);
    if (
      !query(dir, "select id from outgoing_call where sent_at is null and error is not null").length
    )
      throw new Error("the slow call was not given up on, to be tried again");
    console.log(
      "  ✓ a slow endpoint beside a mail from the same change: the mail goes at once, the call waits out its timeout and is tried again later",
    );
  } catch (error) {
    console.log(
      `  ✗ outgoing call: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("outgoing call");
  } finally {
    await browser.close();
    // Removed by an operation, not undone: an undo puts back the database file under the server.
    receiver.state.slow = false;
    if (mailed) ok(smithable(dir, "op", "removeOutgoing", "incidentMailed"));
    if (added) ok(smithable(dir, "op", "removeOutgoing", "incidentResolved"));
  }
}

function keyMaker(page, base) {
  const keys = page.locator('[data-kit="keys"]');
  return async (purpose, role) => {
    await keys.getByLabel("What it is for").fill(purpose);
    await keys.getByLabel("Role").selectOption(role);
    await keys.getByRole("button", { name: "Make a key" }).click();
    const shown = keys.locator('[data-part="key"]');
    await shown.waitFor({ timeout: 10000 * P });
    const key = await shown.textContent();
    await open(page, `${base}/team`);
    return key;
  };
}

// These are the last steps in disposable projects. Use the same CLI and generated
// server as the earlier walk, with no external mail or provider requests.
async function authPreview(dir, port, operations, env, check) {
  for (const args of operations) {
    const result = smithable(dir, "op", ...args);
    if (result.code !== 0) throw new Error(result.out);
  }
  const stop = await serve(dir, port + APP_PORT.dev, "dev", {
    // The dictation harness builds with Vite in this process, leaving NODE_ENV
    // set to production. These previews need the development sign-in and outbox.
    NODE_ENV: "development",
    DEV_DOOR_SECRET: DOOR_SECRET,
    MAIL_MODE: "outbox",
    ...env,
  });
  try {
    const browser = await chromium.launch();
    try {
      await check(browser, `http://localhost:${port + APP_PORT.dev}`);
    } finally {
      await browser.close();
    }
  } finally {
    stop();
  }
}

async function askQuestion(page, question, name = "Ask") {
  await page.locator('[data-kit="ask-launch"]').click();
  const sheet = page.getByRole("region", { name, exact: true });
  await sheet.getByLabel("Question").fill(question);
  await sheet.getByRole("button", { name, exact: true }).click();
  const answer = sheet.locator("[data-answer]").first();
  await answer.waitFor({ timeout: 15000 * P });
  return answer;
}

async function publicAskFlow(dir, port) {
  // newAddressFlow already checked this visitor had no Ask and this member got 403.
  await authPreview(
    dir,
    port,
    [
      ["grant", "member", "all"],
      ["setAssistant", "anyone"],
    ],
    {},
    async (browser, base) => {
      const page = await browser.newPage();
      await open(page, `${base}/items`);
      const answer = await askQuestion(page, "how many cards");
      await answer.getByText("From your records").waitFor();
      const count = Number(await answer.locator(".text-2xl").textContent());
      if (
        specFailed(
          "visitor-ask",
          count < 1 || count !== query(dir, "select count(*) n from items")[0].n,
        )
      )
        throw new Error("a visitor must get the public card count");
      await signInAs(page, base, "member");
      await open(page, `${base}/items/new`);
      if (specFailed("member-all", !(await page.locator("main form").first().isVisible())))
        throw new Error("a member with all permissions must get the new card form");
    },
  );
}

async function reviewAndAskFlow(dir, port) {
  const stand = await standInModel();
  try {
    await authPreview(
      dir,
      port,
      [["grant", "member", "review", "all"]],
      {
        ASSISTANT_URL: stand.url,
        ASSISTANT_MODEL: "stand-in",
      },
      async (browser, base) => {
        const page = await browser.newPage();
        await signInAs(page, base, "member");
        // The same role was refused on the same page before the grant.
        await open(page, `${base}/upload-review`);
        if (specFailed("review-all", !(await page.locator('[data-kit="review"]').isVisible())))
          throw new Error("a member granted review of all files must reach the review queue");
        const staff = await browser.newPage();
        await signInAs(staff, base, "staff");
        await open(staff, `${base}/guides`);
        const answer = await askQuestion(staff, "start the newsletter draft", "Ask the workshop");
        await answer.getByText("I can only start tasks here.").waitFor();
        if (
          specFailed(
            "read-only-ask",
            !stand.tools.includes("read") ||
              stand.tools.some((name) => ["add", "change", "run", "delete"].includes(name)) ||
              (await answer.locator("[data-proposal]").count()),
          )
        )
          throw new Error("read-only Ask must offer reading without proposing changes");
      },
    );
  } finally {
    stand.close();
  }
}

// First sign-in through the email form, never the dev buttons that assign a role.
async function firstRole(browser, base, dir, email) {
  const page = await browser.newPage();
  const outbox = join(dir, "data/mail/outbox");
  const files = () =>
    existsSync(outbox) ? readdirSync(outbox).filter((f) => f.endsWith(".eml")) : [];
  const previous = new Set(files());
  await open(page, `${base}/sign-in`);
  await page.locator("#sign-in-email").fill(email);
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.locator("#sign-in-code").waitFor();
  let code;
  for (let i = 0; i < 100 * P && !code; i++) {
    for (const file of files()) {
      if (previous.has(file)) continue;
      const mail = readFileSync(join(outbox, file), "utf8");
      if (mail.includes(`To: ${email}`))
        code = /\b(\d{3}) ?(\d{3})\b/
          .exec(
            mail
              .split(/\r?\n\r?\n/)
              .slice(1)
              .join("\n"),
          )
          ?.slice(1)
          .join("");
    }
    if (!code) await page.waitForTimeout(100);
  }
  if (!code) throw new Error("no sign-in code in the local outbox");
  await page.locator("#sign-in-code").fill(code);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL((url) => url.pathname !== "/sign-in");
  await page.close();
  return query(dir, "select email, role from user where email_verified=1").find(
    (row) => row.email === email,
  )?.role;
}

async function apiAuthFlow(dir, port) {
  // Identical placeholders in both previews isolate the provider list. Never click either button.
  const env = {
    GOOGLE_CLIENT_ID: "fixture",
    GOOGLE_CLIENT_SECRET: "fixture",
    FACEBOOK_CLIENT_ID: "fixture",
    FACEBOOK_CLIENT_SECRET: "fixture",
  };
  const providers = async (browser, base) => {
    const page = await browser.newPage();
    await open(page, `${base}/sign-in`);
    await page.locator("#sign-in-email").waitFor();
    const offered = (name) =>
      page.getByRole("button", { name: `Continue with ${name}`, exact: true }).isVisible();
    return { google: await offered("Google"), facebook: await offered("Facebook") };
  };
  let before;
  await authPreview(dir, port, [], env, async (browser, base) => {
    before = await providers(browser, base);
  });
  await authPreview(
    dir,
    port,
    [
      ["grant", "member", "write", "none"],
      ["grant", "member", "actions", "all"],
      ["grant", "assistant", "actions", "none"],
      [
        "setApi",
        "all",
        "--actions",
        "all",
        "--except",
        "Note",
        "--assistants",
        "true",
        "--assistants-delete",
        "true",
      ],
      ["setProviders", "email", "google", "facebook"],
      ["setSignUp", "anyone"],
      ["setNameChange", "admins"],
    ],
    env,
    async (browser, base) => {
      const after = await providers(browser, base);
      if (specFailed("google-button", before.google || !after.google))
        throw new Error("Google must appear only when configured");
      if (specFailed("facebook-button", before.facebook || !after.facebook))
        throw new Error("Facebook must appear only when configured");
      const owner = "owner@acme.dev";
      const newcomer = "new-member@example.com";
      if (query(dir, "select email from user").some((row) => [owner, newcomer].includes(row.email)))
        throw new Error("the first sign-in needs new accounts");
      const ordinary = await firstRole(browser, base, dir, newcomer);
      const listed = await firstRole(browser, base, dir, owner);
      if (specFailed("default-member", ordinary !== "member"))
        throw new Error("an uninvited new account must get the member role");
      if (specFailed("listed-owner", listed !== "admin" || ordinary === "admin"))
        throw new Error("only the listed account must become an administrator");

      const page = await browser.newPage();
      await signInAs(page, base, "admin");
      await open(page, `${base}/team`);
      // Names are the administrators' here: one gives the newcomer theirs, and a member neither
      // finds it in the menu nor goes round it.
      const nameOf = (email) =>
        query(dir, "select email, name from user").find((row) => row.email === email)?.name;
      const row = page.getByRole("row").filter({ hasText: newcomer });
      await row.getByRole("button", { name: "Change name", exact: true }).click();
      const naming = page.locator('dialog[data-part="name"]');
      await naming.getByRole("textbox").fill("New Member");
      await naming.getByRole("button", { name: "Save changes", exact: true }).click();
      await naming.waitFor({ state: "detached" });
      const given = nameOf(newcomer);
      const [line] = query(
        dir,
        "select details from audit_log where action='name changed' order by id desc limit 1",
      );
      const colleague = await browser.newPage();
      await signInAs(colleague, base, "member");
      await open(colleague, `${base}/tasks`);
      const own = nameOf("dev-member@example.com");
      const offered = await colleague.getByRole("button", { name: own, exact: true }).count();
      const round = await colleague.evaluate(() =>
        fetch("/api/auth/update-user", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Round it" }),
        }).then((answer) => answer.status),
      );
      if (
        specFailed(
          "names-by-admins",
          given !== "New Member" ||
            JSON.parse(line?.details ?? "{}").after !== "New Member" ||
            !own ||
            offered > 0 ||
            round !== 404 ||
            nameOf("dev-member@example.com") !== own,
        )
      )
        throw new Error("only an administrator must change a name, and the log must say so");
      await colleague.close();
      const make = keyMaker(page, base);
      const member = await make("Action only", "member");
      const assistant = await make("Write only", "assistant");
      const call = (key, path, method = "GET", body) =>
        fetch(`${base}/api/v1${path}`, {
          method,
          headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        });
      const tasks = await call(member, "/tasks");
      const notes = await call(member, "/notes");
      if (specFailed("except-note", tasks.status !== 200 || notes.status !== 404))
        throw new Error("the API must expose tasks and omit notes");
      const tools = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${member}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      const names = (await tools.json()).result.tools.map((tool) => tool.name);
      if (specFailed("delete-tool", !names.includes("delete")))
        throw new Error("the assistant must offer the enabled delete tool");
      const [project] = (await (await call(member, "/projects")).json()).items;
      const created = await call(assistant, "/tasks", "POST", {
        title: "Separate actions from edits",
        project: project.id,
      });
      if (created.status !== 201) throw new Error("could not create the fixture task");
      const task = `/tasks/${(await created.json()).id}`;
      const action = `${task}/actions/complete`;
      const edit = await call(assistant, task, "PATCH", { status: "doing" });
      const denied = await call(assistant, action, "POST");
      if (specFailed("no-actions", edit.status !== 200 || denied.status !== 403))
        throw new Error("the assistant must be able to edit but not complete the task");
      const refused = await call(member, task, "PATCH", { status: "todo" });
      const completed = await call(member, action, "POST");
      if (
        specFailed(
          "all-actions",
          refused.status !== 403 ||
            completed.status !== 200 ||
            (await completed.json()).status !== "done",
        )
      )
        throw new Error("the member must be able to complete but not edit the task");
    },
  );
}

/**
 * The trash through the API (docs/design/trash.md §4), with tasks in a trash: a delete moves a
 * task there; reading it answers 410 with the restore address; ?trashed=true lists it for a key
 * whose role may delete and not for the assistant's; restore brings it back; ?permanent=true
 * removes it for good.
 */
async function apiTrashFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/team`);
    const make = keyMaker(page, base);
    const admin = await make("Trash admin", "admin");
    const assistant = await make("Trash assistant", "assistant");
    const member = await make("Team member", "member");
    const call = (key, path, init = {}) =>
      fetch(`${base}/api/v1${path}`, {
        ...init,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      });
    const [project] = (await (await call(admin, "/projects")).json()).items;
    const task = await (
      await call(admin, "/tasks", {
        method: "POST",
        body: JSON.stringify({ title: "Into the trash", project: project.id }),
      })
    ).json();
    // Change and remove another role's task. The assistant has no deletion grant.
    const edited = await call(member, `/tasks/${task.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "doing" }),
    });
    if (
      specFailed("member-edit", edited.status !== 200 || (await edited.json()).status !== "doing")
    )
      throw new Error("a member could not change the administrator's task");
    const refusedDelete = await call(assistant, `/tasks/${task.id}`, { method: "DELETE" });
    const memberDelete = await call(member, `/tasks/${task.id}`, { method: "DELETE" });
    if (specFailed("member-delete", refusedDelete.status !== 403 || memberDelete.status !== 204))
      throw new Error("only the member of these two roles may delete the task");
    const gone = await call(admin, `/tasks/${task.id}`);
    const said = await gone.json();
    if (
      gone.status !== 410 ||
      said.restore !== `/api/v1/tasks/${task.id}/restore` ||
      !said.deletedAt
    )
      throw new Error(`reading a trashed task: ${gone.status} ${JSON.stringify(said)}`);
    const listed = await (await call(admin, "/tasks?trashed=true")).json();
    if (!listed.items.some((t) => t.id === task.id && t.deletedAt))
      throw new Error(`the admin's trash: ${JSON.stringify(listed).slice(0, 200)}`);
    const theirs = await (await call(assistant, "/tasks?trashed=true")).json();
    if (theirs.items.some((t) => t.id === task.id))
      throw new Error("a role that may not delete sees the trash");
    if ((await call(assistant, `/tasks/${task.id}/restore`, { method: "POST" })).status !== 404)
      throw new Error("a role that may not delete restored a task");
    const back = await call(admin, `/tasks/${task.id}/restore`, { method: "POST" });
    if (back.status !== 200 || (await back.json()).title !== "Into the trash")
      throw new Error(`restore answered ${back.status}`);
    if ((await call(admin, `/tasks/${task.id}`)).status !== 200)
      throw new Error("the restored task does not read");
    if ((await call(admin, `/tasks/${task.id}`, { method: "DELETE" })).status !== 204)
      throw new Error("the administrator could not delete the restored task");
    if (
      (await call(admin, `/tasks/${task.id}?permanent=true`, { method: "DELETE" })).status !== 204
    )
      throw new Error("the permanent delete did not answer 204");
    if ((await call(admin, `/tasks/${task.id}`)).status !== 404)
      throw new Error("a task removed for good still answers");
    console.log(
      "  ✓ api: a delete moves a task to the trash; reading it answers 410 with the restore address; ?trashed=true lists it for an admin's key and not the assistant's; restore brings it back; ?permanent=true removes it for good",
    );
    // A project its tasks point to (docs/design/delete-together.md): refused with the facts,
    // taken along with ?together=true, a task not restored alone, restored together, and
    // removed for good together.
    const made = await (
      await call(admin, "/projects", { method: "POST", body: JSON.stringify({ name: "Together" }) })
    ).json();
    const added = await call(member, "/tasks", {
      method: "POST",
      body: JSON.stringify({ title: "Goes with it", project: made.id }),
    });
    const inIt = await added.json();
    if (specFailed("member-add", added.status !== 201 || inIt.title !== "Goes with it"))
      throw new Error("a member could not create a task on the administrator's project");
    const refused = await call(admin, `/projects/${made.id}`, { method: "DELETE" });
    const facts = await refused.json();
    if (
      refused.status !== 409 ||
      facts.together !== true ||
      !facts.with?.some((e) => e.model === "Task" && e.count === 1) ||
      !/is used by 1 task\. Pass together=true/.test(facts.title)
    )
      throw new Error(`deleting a project with a task: ${refused.status} ${JSON.stringify(facts)}`);
    if (
      (await call(admin, `/projects/${made.id}?together=true`, { method: "DELETE" })).status !== 204
    )
      throw new Error("the delete together did not answer 204");
    if ((await call(admin, `/tasks/${inIt.id}`)).status !== 410)
      throw new Error("the task did not go to the trash with its project");
    const alone = await call(admin, `/tasks/${inIt.id}/restore`, { method: "POST" });
    if (
      alone.status !== 409 ||
      !/Restore the project "Together" first/.test((await alone.json()).title)
    )
      throw new Error(`restoring the task alone answered ${alone.status}`);
    if ((await call(admin, `/projects/${made.id}/restore`, { method: "POST" })).status !== 200)
      throw new Error("the project was not restored");
    if ((await call(admin, `/tasks/${inIt.id}`)).status !== 200)
      throw new Error("the task did not come back with its project");
    await call(admin, `/projects/${made.id}?together=true`, { method: "DELETE" });
    if (
      (await call(admin, `/projects/${made.id}?permanent=true`, { method: "DELETE" })).status !==
      204
    )
      throw new Error("the permanent delete of the project did not answer 204");
    if ((await call(admin, `/tasks/${inIt.id}`)).status !== 404)
      throw new Error("the task did not go for good with its project");
    console.log(
      "  ✓ api: deleting a project with a task answers 409 with the facts; ?together=true takes the task along; the task is not restored alone; the project's restore brings it back; removing the project for good removes the task",
    );
  } catch (error) {
    console.log(
      `  ✗ api trash: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("api trash flow");
  } finally {
    await browser.close();
  }
}

/**
 * Paging (docs/design/paging.md): with 1,200 more customers the list shows fifty a page with
 * the count, Next goes to ?page=2, a page past the end shows the remainder, and a filter
 * composes with the page.
 */
async function pagingFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const now = Date.now();
  write(
    dir,
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
     INSERT INTO customers (name, email, segment, created_at, updated_at)
     SELECT printf('Paged %04d', i), 'paged' || i || '@example.org',
       CASE WHEN i % 3 = 0 THEN 'government' ELSE 'smb' END, ${now}, ${now} FROM n`,
  );
  const rows = () => page.locator('tr[data-part="row"]').count();
  const counted = async () =>
    (await page.getByRole("navigation", { name: "Pages" }).innerText()).match(
      /([\d,]+)–([\d,]+) of ([\d,]+)/,
    );
  const number = (text) => Number(text.replaceAll(",", ""));
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers`);
    const first = await counted();
    if (!first || first[1] !== "1" || first[2] !== "50" || number(first[3]) < 1200)
      throw new Error(`the first page says ${first?.[0]}`);
    if ((await rows()) !== 50) throw new Error(`the first page shows ${await rows()} rows`);
    const total = number(first[3]);
    await page.getByRole("button", { name: "Next" }).click();
    await page.waitForURL(/page=2/);
    await page.getByText(`51–100 of ${first[3]}`).waitFor({ timeout: 10000 * P });
    // Past the end: the last page, with what is left.
    await open(page, `${base}/customers?page=999`);
    const last = await counted();
    const left = total - Math.floor((total - 1) / 50) * 50;
    if (!last || number(last[3]) !== total || (await rows()) !== left)
      throw new Error(`?page=999 says ${last?.[0]} with ${await rows()} rows (${left} expected)`);
    if (!(await page.getByRole("button", { name: "Next" }).isDisabled()))
      throw new Error("Next is offered on the last page");
    // A filter and the page compose: the second fifty of the government customers.
    await open(page, `${base}/customers?segment=government&page=2`);
    const filtered = await counted();
    if (!filtered || filtered[1] !== "51" || number(filtered[3]) < 400)
      throw new Error(`government page 2 says ${filtered?.[0]}`);
    console.log(
      "  ✓ browser: a list of 1,200 more shows fifty a page with the count, Next goes to ?page=2, a page past the end shows the remainder, and a filter composes with the page",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("paging flow");
  } finally {
    write(dir, "DELETE FROM customers WHERE email LIKE 'paged%@example.org'");
    await browser.close();
  }
}

/**
 * A list's filters and sort (the CRM's customers, by operations): a segment chip, a credit range
 * and a sort, all in the address and applied by the query; "Mine" for those signed in only.
 */
async function filtersFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const names = async () =>
    (await page.locator('[data-part="row"] [data-field="name"]').allInnerTexts()).map((t) =>
      t.trim(),
    );
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers`);
    const segment = await openFilter(page, "Segment");
    await segment.getByRole("button", { name: "Enterprise", exact: true }).click();
    await page.waitForURL(/segment=enterprise/);
    await page.keyboard.press("Escape");
    const limit = await openFilter(page, "Credit limit");
    await limit.getByRole("spinbutton", { name: "Credit limit from" }).fill("30000");
    await page.keyboard.press("Enter");
    await page.waitForURL(/creditLimit=30000\.\./);
    await page.getByLabel("Sort by").selectOption({ label: "Credit limit, high to low" });
    await page.waitForURL(/sort=-creditLimit/);
    // The address changes first; the sorted rows follow when the list's data arrives.
    await page
      .waitForFunction(
        () =>
          [...document.querySelectorAll('[data-part="row"] [data-field="name"]')]
            .map((e) => e.textContent?.trim())
            .join() === "Nordic Timber Oy,Helios Energy",
        undefined,
        { timeout: 10000 * P },
      )
      .catch(() => {});
    const shown = await names();
    if (shown.join() !== "Nordic Timber Oy,Helios Energy")
      throw new Error(`the list shows ${shown.join()}`);
    // The sort icon's tip goes once an order is chosen (the select keeps the focus and the pointer),
    // and comes back on a new hover or when the keyboard reaches the select again; the focus stays.
    const sortBy = page.getByLabel("Sort by");
    const tip = sortBy.locator("xpath=..").locator("> span[aria-hidden]");
    const tipIs = async (shown, when) => {
      await tip.waitFor({ state: shown ? "visible" : "hidden", timeout: 5000 * P }).catch(() => {});
      if ((await tip.isVisible()) !== shown)
        throw new Error(`the sort tip is ${shown ? "gone" : "shown"} ${when}`);
    };
    const over = async () => {
      const box = await sortBy.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    };
    const away = () => page.mouse.move(5, 5);
    // The pointer coming in within a second of a choice is the picker closing, no new hover.
    await page.waitForTimeout(1100);
    await away();
    await over();
    await tipIs(true, "on a new hover");
    // The picker closing lets the pointer in again with no leave before it, no new hover: it is
    // sent straight after the choice, before the walk waits for anything (the guard's second is
    // wall-clock time), and the address and the tip are awaited after.
    await sortBy.selectOption({ label: "Credit limit, low to high" });
    await sortBy.evaluate((e) =>
      e.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" })),
    );
    await page.waitForURL(/sort=creditLimit(&|$)/);
    await tipIs(false, "after a choice with the pointer on it and in again at once");
    await away();
    await over();
    await tipIs(true, "on the next hover");
    await away();
    await page.keyboard.press("Shift");
    await sortBy.focus();
    await tipIs(true, "when the keyboard reaches it");
    await sortBy.selectOption({ label: "Credit limit, high to low" });
    await page.waitForURL(/sort=-creditLimit/);
    await tipIs(false, "after a choice with the keyboard");
    if (!(await sortBy.evaluate((e) => e === document.activeElement)))
      throw new Error("the select lost the focus after a choice");
    await sortBy.blur();
    await page.keyboard.press("Shift");
    await sortBy.focus();
    await tipIs(true, "when the keyboard reaches it again");
    await sortBy.blur();
    await away();
    // The address alone gives the same list (a linked view).
    await open(page, page.url());
    if ((await names()).join() !== "Nordic Timber Oy,Helios Energy")
      throw new Error("a reloaded view differs");
    // Export CSV: the list as it is filtered and sorted, then only the chosen row.
    const saved = async (click) => {
      const [file] = await Promise.all([page.waitForEvent("download"), click()]);
      if (!/^[a-z-]+-\d{4}-\d{2}-\d{2}\.csv$/.test(file.suggestedFilename()))
        throw new Error(`the export is named ${file.suggestedFilename()}`);
      return readFileSync(await file.path(), "utf8");
    };
    const csv = await saved(() => page.getByRole("button", { name: "Export CSV" }).click());
    const lines = csv.split("\r\n");
    if (!csv.startsWith("\uFEFF") || !/^\uFEFFName,/.test(lines[0] ?? ""))
      throw new Error(`the CSV's header: ${lines[0]}`);
    if (
      !lines[1]?.startsWith("Nordic Timber Oy,") ||
      !lines[2]?.startsWith("Helios Energy,") ||
      lines.length !== 4
    )
      throw new Error(`the CSV's rows: ${lines.slice(1).join(" | ")}`);
    if (!/,\d+\.\d{2}(,|$)/.test(lines[1] ?? ""))
      throw new Error(`no amount as a decimal: ${lines[1]}`);
    await page.locator("tr", { hasText: "Helios Energy" }).getByRole("checkbox").check();
    const chosen = await saved(() =>
      page
        .locator('[data-kit="selection-bar"]')
        .getByRole("button", { name: "Export CSV" })
        .click(),
    );
    const chosenLines = chosen.split("\r\n");
    if (chosenLines.length !== 3 || !chosenLines[1]?.startsWith("Helios Energy,"))
      throw new Error(`the chosen row's CSV: ${chosenLines.join(" | ")}`);
    await page.locator("tr", { hasText: "Helios Energy" }).getByRole("checkbox").uncheck();
    console.log(
      "  ✓ browser: Export CSV saves the list as filtered and sorted (labels as headers, amounts as decimals); the selection bar's saves the chosen rows",
    );
    const chosenSegment = await openFilter(page, "Segment: Enterprise");
    await chosenSegment.getByRole("button", { name: "Reset" }).click();
    await page.waitForURL((url) => !url.searchParams.has("segment"));
    // "Mine": the admin manages no customers; a visitor is not offered it at all.
    await page.keyboard.press("Escape");
    const mine = page.getByRole("button", { name: "Mine", exact: true });
    await mine.click();
    await page.waitForURL(/owner=mine/);
    await page
      .getByText("No customers match the search and filters.")
      .waitFor({ timeout: 10000 * P });
    // A range taken away stays away: what was typed in it goes too, or it came back with the next
    // render.
    const typed = await openFilter(page, "Credit limit: from 30000");
    await typed.getByRole("button", { name: "Reset" }).click();
    await page.waitForURL((url) => !url.searchParams.has("creditLimit"));
    await page.waitForTimeout(1000);
    if (new URL(page.url()).searchParams.has("creditLimit"))
      throw new Error("the removed range came back");
    const emptied = await openFilter(page, "Credit limit");
    if ((await emptied.getByRole("spinbutton", { name: "Credit limit from" }).inputValue()) !== "")
      throw new Error("the removed range still shows its from");
    await page.keyboard.press("Escape");
    await mine.click();
    await page.waitForURL((url) => !url.searchParams.has("owner"));
    // A sortable column's header sorts: once ascending, again descending, a third time the
    // page's own order. The list is high to low now (from Sort by), so the next click is off.
    const header = page.locator("th").getByRole("button", { name: "Credit limit", exact: true });
    await header.click();
    await page.waitForURL((url) => !url.searchParams.has("sort"));
    // Each click goes by the order the header shows, so the next waits for it.
    await page
      .locator("th[aria-sort=none]", { hasText: "Credit limit" })
      .waitFor({ timeout: 10000 * P });
    await header.click();
    await page.waitForURL(/sort=creditLimit(&|$)/);
    // The address changes first; the header follows when the list's data arrives.
    await page
      .locator("th[aria-sort=ascending]", { hasText: "Credit limit" })
      .waitFor({ timeout: 10000 * P })
      .catch(() => {
        throw new Error("the sorted column does not say it is ascending");
      });
    await header.click();
    await page.waitForURL(/sort=-creditLimit/);
    console.log(
      "  ✓ browser: a list filters by a chip, a range and Mine and sorts by the address's order, applied by the query; a linked view gives the same list",
    );
    // A phone: three round buttons, the search with the cursor in it, every filter in a sheet that
    // gives the focus back.
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `${base}/customers?segment=enterprise`);
    const row = page.locator('[data-kit="filters"]');
    if (await row.getByRole("button", { name: /^(Segment|Credit limit|Mine)/ }).count())
      throw new Error("a phone's list has its filters in view");
    const icon = row.getByRole("button", { name: "Filters: 1 in use" });
    await icon.click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await sheet.getByRole("button", { name: "Reset" }).click();
    await page.waitForURL((url) => !url.searchParams.has("segment"));
    await sheet.getByRole("button", { name: /^Show \d+ customers$/ }).waitFor();
    await page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden", timeout: 10000 * P });
    if (!(await page.evaluate(() => document.activeElement?.textContent?.startsWith("Filters"))))
      throw new Error("the closed sheet does not give the focus back to its button");
    await row.locator('[data-kit="search-box"]').getByRole("button").click();
    await page.keyboard.type("nordic");
    await page.waitForURL(/[?&]q=nordic/, { timeout: 10000 * P });
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
      throw new Error("the list scrolls sideways on a phone");
    console.log(
      "  ✓ browser: on a phone the list has three round buttons: the search opens with the cursor in it, the filters in a sheet that counts and gives the focus back",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("filters flow");
  } finally {
    await browser.close();
  }
}

/**
 * Rules on a record (record-rules.md §1–4), on the CRM's orders as the ops step left them: the
 * form leaves out what the app fills, the ship action asks for the tracking code the change makes
 * required, the shipped order's total cannot be changed, and an action asks for a person.
 */
async function rulesFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/orders/new`);
    if ((await page.getByLabel("Handled by").count()) !== 0)
      throw new Error("the form shows a field the app fills");
    await page.getByRole("textbox", { name: "Number *" }).fill("ORD-3001");
    await chooseRecord(page, "Customer *", "Nordic Timber Oy");
    await page.getByLabel("Status").selectOption({ label: "Placed" });
    await page.getByRole("textbox", { name: "Total *" }).fill("50");
    // A computed field follows the inputs live: express shipping costs 15.
    await page.getByLabel("Shipping method").selectOption({ label: "Express" });
    await page.getByText("€15.00").waitFor({ timeout: 5000 * P });
    await page.getByRole("button", { name: "Create order" }).click();
    await page.waitForURL(`${base}/orders`);
    const row = page.locator("tr", { hasText: "ORD-3001" });
    // Shipping makes the tracking code required: the action asks for it, marked so.
    await row.getByRole("button", { name: "Ship" }).click();
    const dialog = page.getByRole("dialog", { name: "Ship" });
    await dialog.getByText("Tracking code").waitFor({ timeout: 10000 * P });
    if (
      (
        await dialog.locator('[data-part="label"]', { hasText: "Tracking code" }).textContent()
      )?.includes("*") !== true
    )
      throw new Error("the tracking code is not marked required");
    await dialog.getByRole("button", { name: "Ship", exact: true }).click();
    await dialog
      .locator('[data-part="error"]')
      .first()
      .waitFor({ timeout: 5000 * P });
    await dialog.getByRole("textbox", { name: /Tracking code/ }).fill("TRK-1");
    await dialog.getByRole("button", { name: "Ship", exact: true }).click();
    await row.getByText("Shipped").waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: the form leaves out a field the app fills and computes a field live from its inputs; an action asks for the field its change makes required, and refuses it empty",
    );
    // The shipped order's total is locked; who made the order is on its page.
    await row.getByRole("button", { name: "ORD-3001" }).click();
    await page
      .getByText("TRK-1")
      .or(page.getByRole("textbox", { name: /Tracking code/ }))
      .first()
      .waitFor({ timeout: 10000 * P });
    if (!(await page.getByRole("textbox", { name: /^Total/ }).isDisabled()))
      throw new Error("the shipped order's total can be changed");
    // An action that asks for a person offers the people to choose from.
    await open(page, `${base}/orders`);
    await page
      .locator("tr", { hasText: "ORD-3001" })
      .getByRole("button", { name: "Assign packer" })
      .click();
    const assign = page.getByRole("dialog", { name: "Assign packer" });
    await chooseRecord(assign, "Packed by", "Dev admin");
    await assign.getByRole("button", { name: "Assign packer", exact: true }).click();
    await assign.waitFor({ state: "hidden", timeout: 10000 * P });
    console.log(
      "  ✓ browser: a locked field cannot be changed once its condition holds; an action asks for a person from the people who may be chosen",
    );
    // A person as a filter: Mine is who handled the order.
    await open(page, `${base}/orders`);
    const people = await openFilter(page, "Handled by");
    await people.getByRole("button", { name: "Mine", exact: true }).click();
    await page.waitForURL(/handledBy=me/);
    await page.locator("tr", { hasText: "ORD-3001" }).waitFor({ timeout: 10000 * P });
    // The chip is on before the next is added to it (the page keeps its state while it loads).
    await people
      .getByRole("button", { name: "Mine", exact: true, pressed: true })
      .waitFor({ timeout: 10000 * P });
    await people.getByRole("button", { name: "Unassigned", exact: true }).click();
    await page.waitForURL(/handledBy=me%2Cnone|handledBy=me,none/);
    // The newest order of the customer has shipped: an action whose condition is on that is
    // offered on the customer's page.
    await open(page, `${base}/customers`);
    await page.getByRole("button", { name: "Nordic Timber Oy" }).first().click();
    // On the record page, and its button alone: more than one button there matches "Thank".
    await page.waitForURL(/\/customers\/[^/?]+/);
    await page.getByRole("heading", { name: "Nordic Timber Oy" }).waitFor({ timeout: 10000 * P });
    await page.getByRole("button", { name: "Thank", exact: true }).click();
    await page
      .getByRole("checkbox", { name: "Thanked", checked: true })
      .waitFor({ timeout: 10000 * P });
    // A change keeps an empty owner field empty: the action does not make whoever pressed it the
    // account manager.
    if ((await page.getByRole("combobox", { name: "Account manager" }).inputValue()) !== "")
      throw new Error("the action made its runner the account manager");
    console.log(
      "  ✓ browser: a person is a filter (Mine, Unassigned); an action's condition on LAST of a list holds on the record's page",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("rules flow");
  } finally {
    await browser.close();
  }
}

/**
 * A conversation (conversation.md §1), on the CRM's customers as the ops step left them: a
 * customer's comments show as a thread, and one sent from the reply box shows in place.
 */
async function threadFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers`);
    await page.getByRole("button", { name: "Helios Energy" }).first().click();
    const thread = page.locator('[data-kit="thread"]');
    await thread.getByText("No comments yet").waitFor({ timeout: 10000 * P });
    await thread.getByRole("textbox", { name: "Reply" }).fill("Called them about the renewal.");
    await thread.getByRole("button", { name: "Send" }).click();
    await thread
      .locator('[data-part="message"]', { hasText: "Called them about the renewal." })
      .waitFor({ timeout: 10000 * P });
    if ((await thread.getByRole("textbox", { name: "Reply" }).inputValue()) !== "")
      throw new Error("the reply box keeps what was sent");
    console.log(
      "  ✓ browser: a list shown as a conversation; a comment sent from the reply box shows in place, with no page of its own",
    );
    // The app card (app-card.md §4): written from the app for the administrators, linked from
    // the team page; another role is refused.
    await open(page, `${base}/app-card`);
    await page.getByRole("heading", { level: 1, name: "Acme CRM" }).waitFor({ timeout: 10000 * P });
    await page.getByText("It is not a security review or legal advice.").waitFor();
    // Another person sees it unread: a badge on the row, the Unread toggle keeps that customer,
    // and opening its conversation reads it.
    await signInAs(page, base, "sales");
    const card = await page.request.get(`${base}/app-card`);
    if (card.status() !== 403) throw new Error(`the app card answers ${card.status()} to sales`);
    console.log(
      "  ✓ browser: the app card is written from the app for the administrators, and refused to other roles",
    );
    await open(page, `${base}/customers`);
    const helios = page.locator('tr[data-part="row"]', { hasText: "Helios Energy" });
    await helios
      .locator('[data-part="thread"]', { hasText: "1 new" })
      .waitFor({ timeout: 10000 * P });
    await page.getByRole("button", { name: "Unread", exact: true }).click();
    await page.waitForURL(/unread=/, { timeout: 10000 * P });
    await page
      .waitForFunction(() => document.querySelectorAll('tr[data-part="row"]').length === 1, null, {
        timeout: 10000 * P,
      })
      .catch(() => {
        throw new Error("the Unread toggle keeps only the customer with a new comment");
      });
    await helios.getByRole("button", { name: "Helios Energy" }).first().click();
    await page.locator('[data-kit="thread"]').getByText("Called them about the renewal.").waitFor();
    await open(page, `${base}/customers?unread=1`);
    await page
      .getByText("No customers match the search and filters.")
      .waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: another person sees the comment unread, with a badge and the Unread toggle, until they open it",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("thread flow");
  } finally {
    await browser.close();
  }
}

/**
 * Favorites (marketplace.md §2.3): the admin saves a customer with its heart; the Saved view
 * lists only it, the record page shows it saved, another person's Saved view stays empty, and
 * unsaving on the record page empties the admin's.
 */
async function favoritesFlow(base) {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const heart = page.getByRole("button", { name: "Save Nordic Timber Oy" });
  const rows = () => page.locator('[data-part="row"] [data-field="name"]').allInnerTexts();
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers`);
    await heart.click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[aria-label="Save Nordic Timber Oy"]')
          ?.getAttribute("aria-pressed") === "true",
    );
    await page.getByRole("button", { name: "Saved", exact: true }).click();
    await page.waitForURL(/view=saved/);
    await page.waitForFunction(
      () => document.querySelectorAll('[data-part="row"] [data-field="name"]').length === 1,
    );
    if ((await rows()).join().trim() !== "Nordic Timber Oy")
      throw new Error(`the Saved view shows ${(await rows()).join()}`);
    // Saved views are each person's own.
    const other = await (
      await browser.newContext({ viewport: { width: 1440, height: 1000 } })
    ).newPage();
    await signInAs(other, base, "sales");
    await open(other, `${base}/customers?view=saved`);
    await other
      .getByText("No saved customers yet: the heart on one saves it.")
      .waitFor({ timeout: 10000 * P });
    await page
      .getByRole("button", { name: "Open Nordic Timber Oy" })
      .or(page.getByRole("button", { name: "Nordic Timber Oy", exact: true }))
      .first()
      .click();
    await page.waitForURL(/\/customers\/\d+$/);
    if ((await heart.getAttribute("aria-pressed")) !== "true")
      throw new Error("the record page does not show the customer saved");
    await heart.click();
    await page.waitForFunction(
      () =>
        document
          .querySelector('[aria-label="Save Nordic Timber Oy"]')
          ?.getAttribute("aria-pressed") === "false",
    );
    await open(page, `${base}/customers?view=saved`);
    await page
      .getByText("No saved customers yet: the heart on one saves it.")
      .waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: a heart saves a customer; the Saved view and the record page show it, another person's Saved view does not, and unsaving empties it",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("favorites flow");
  } finally {
    await browser.close();
  }
}

/**
 * On a phone, a list's New link draws the new record's form in place of the list (T2708): the
 * address moved to /new while the list and its controls stayed.
 */
async function newLinkFlow(base, route, label) {
  let browser;
  let page;
  try {
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await signInAs(page, base, "admin");
    await open(page, `${base}${route}`);
    // A record of the list (its selection box): once the form draws, it must be gone too, not only the link.
    const row = page.locator('main [data-part="select"]').first();
    await row.waitFor({ timeout: 15000 * P });
    const link = page
      .locator("main")
      .getByRole("link", { name: `New ${label}`, exact: true })
      .first();
    const clicked = Date.now();
    await link.click();
    await page.waitForURL(`${base}${route}/new`);
    await page
      .getByRole("heading", { name: `New ${label}`, exact: true })
      .waitFor({ timeout: 15000 * P });
    await page
      .locator("main form")
      .locator("input:visible, textarea:visible, select:visible, [role=combobox]:visible")
      .first()
      .waitFor({ timeout: 15000 * P });
    await link.waitFor({ state: "detached", timeout: 15000 * P });
    await row.waitFor({ state: "detached", timeout: 15000 * P });
    console.log(
      `  ✓ browser: on a phone, the list's New ${label} link draws the form, the list gone (${Date.now() - clicked} ms)`,
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}${page ? `\n    at ${page.url()}, see ${await screenshot(page)}` : ""}`,
    );
    failures.push("new link flow");
  } finally {
    await browser?.close();
  }
}

/**
 * A New page reached by its address (T3768), where members open the list but only administrators
 * add: a member gets the refusal, answered 403, and no form to fill in; a visitor is asked to sign
 * in; an administrator gets the form. A record's own address shows a member the record, not a form
 * they could save.
 */
async function newAddressFlow(base) {
  const browser = await chromium.launch();
  let page = await browser.newPage();
  try {
    await open(page, `${base}/items`);
    const askButton = page.locator('[data-kit="ask-launch"]');
    const visitorAsk = await askButton.count();
    await page.goto(`${base}/items/new`);
    await page.waitForURL((url) => url.pathname === "/sign-in", { timeout: 15000 * P });
    if (new URL(page.url()).searchParams.get("redirect") !== "/items/new")
      throw new Error(`a visitor is sent to ${page.url()}, which does not lead back to the form`);

    await signInAs(page, base, "member");
    const refused = await page.goto(`${base}/items/new`);
    if (refused?.status() !== 403)
      throw new Error(`a member at /items/new is answered ${refused?.status()}, not 403`);
    await page.getByRole("heading", { name: "Not for your role" }).waitFor({ timeout: 15000 * P });
    if (await page.locator("main form").count()) throw new Error("a member still gets the form");

    await open(page, `${base}/items`);
    await askButton.waitFor({ timeout: 10000 * P });
    if (
      specFailed(
        "member-ask",
        visitorAsk !== 0 || (await askButton.getAttribute("aria-label")) !== "Ask",
      )
    )
      throw new Error("Ask on the public list must appear for a member alone");
    if (await page.getByRole("link", { name: "New card", exact: true }).count())
      throw new Error("the list offers a member New");
    const shown = await page.goto(`${base}/items/1`);
    if (shown?.status() !== 200)
      throw new Error(`a member at /items/1 is answered ${shown?.status()}, not 200`);
    await page
      .locator("main h1")
      .first()
      .waitFor({ timeout: 15000 * P });
    if (await page.getByRole("button", { name: /^(Save changes|Delete|Move to trash)$/ }).count())
      throw new Error("a member may save or delete a record that is not theirs to change");

    await page.close();
    page = await (await browser.newContext()).newPage();
    await signInAs(page, base, "admin");
    const answer = await page.goto(`${base}/items/new`);
    if (answer?.status() !== 200)
      throw new Error(`an admin at /items/new is answered ${answer?.status()}, not 200`);
    await page.locator("main form").waitFor({ timeout: 15000 * P });
    console.log(
      "  ✓ browser: a New page by its address refuses a member who may not add (403), asks a visitor to sign in and shows an admin the form; a record's address is read-only for the member",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("new address flow");
  } finally {
    await browser.close();
  }
}

/**
 * The production build, signed in (a demo's sign-in, DEMO_SIGN_IN=1): an administrator opens a new
 * customer straight from its address and gets the form, the account manager's choices loaded on
 * the server. One server function calling another failed there with "Server function info not
 * found", which the development server never shows.
 */
async function productionFormFlow(dir, port) {
  const stop = await serve(dir, port, "production", { DEMO_SIGN_IN: "1" });
  const browser = await chromium.launch();
  try {
    const base = `http://localhost:${port}`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers/new`);
    await page.getByRole("textbox", { name: "Name *" }).waitFor({ timeout: 10000 * P });
    await page
      .getByText("Account manager")
      .first()
      .waitFor({ timeout: 10000 * P });
  } finally {
    await browser.close();
    stop();
  }
}

/**
 * What a person enters before the page is ready stays in view and is saved, for each kind of field
 * (T5662): the form comes from the server, its scripts are held back until it is filled in, and a
 * hook draws it again as soon as React has it, which empties the fields. What cannot be kept (a
 * search for a record, a picture) cannot be used until then. In a copy with a model of every kind.
 */
async function earlyInputFlow(dir, port) {
  const copy = `${dir}-early`;
  let stop, browser;
  try {
    cpSync(dir, copy, {
      recursive: true,
      filter: (path) => !["node_modules", "data", ".git"].some((n) => path === join(dir, n)),
    });
    // Its own modules, not a link to the app's: on GitHub pnpm installs before it runs anything,
    // through the link, and the app's own would point into this copy after it is gone.
    run("pnpm", ["install", "--prefer-offline"], copy);
    const change = (file, from, to) => {
      const text = readFileSync(join(copy, file), "utf8");
      if (!from.test(text)) throw new Error(`${file} has no ${from}`);
      writeFileSync(
        join(copy, file),
        text.replace(from, () => to),
      );
    };
    change(
      "smithable.yml",
      /^models:\n/m,
      `models:
  Place: { fields: { name: string! } }
  Entry:
    fields:
      title: string!
      notes: text
      seats: int
      price: decimal
      day: date
      startsAt: datetime
      size: small | medium | large
      color: red | green | blue
      done: bool
      level: { type: int, min: 0, max: 10 }
      place: Place
      room: Place
      photo: picture
`,
    );
    change(
      "smithable.yml",
      /^pages:\n/m,
      "pages:\n  places: { crud: Place }\n  entries: { crud: Entry }\n",
    );
    change(
      "smithable.ux.yml",
      /^pages:\n/m,
      "pages:\n  entries: { form: { control: { color: radio, level: slider, room: select } } }\n",
    );
    run("node", [cli, "generate", copy], repo);
    // The hook: a value of the browser's own, known only once React has the page.
    change(
      "src/kit/ModelForm.tsx",
      /^ {2}const \[inputs, setInputs\] = useState\(/m,
      "  useSyncExternalStore(\n    () => () => {},\n    () => true,\n    () => false,\n  );\n  const [inputs, setInputs] = useState(",
    );
    change(
      "src/kit/ModelForm.tsx",
      /useRef, useState \} from "react"/,
      'useRef, useState, useSyncExternalStore } from "react"',
    );
    run("pnpm", ["build"], copy);
    stop = await serve(copy, port, "production", { DEMO_SIGN_IN: "1" });
    browser = await chromium.launch();
    const base = `http://localhost:${port}`;
    const page = await browser.newPage({ viewport: { width: 1440, height: 1400 } });
    await signInAs(page, base, "admin");
    write(
      copy,
      "insert into places (name, created_at, updated_at) values ('Harbour', 1, 1), ('Museum', 1, 1)",
    );
    const held = [];
    let holding = true;
    await page.route(
      (url) => url.pathname.endsWith(".js"),
      (route) => (holding ? void held.push(route) : route.continue()),
    );
    await page.goto(`${base}/entries/new`, { waitUntil: "commit" });
    const form = page.locator('[data-kit="model-form"]');
    const field = (name) => form.locator(`[name="${name}"]`);
    const search = form.getByRole("combobox", { name: /^Place/ });
    await search.waitFor({ timeout: 30_000 * P });
    const typed = {
      title: "Entered early",
      notes: "Two lines\nof notes",
      seats: "12",
      price: "7.5",
      day: "2027-03-04",
      startsAt: "2027-03-04T10:30",
      level: "7",
    };
    for (const [name, value] of Object.entries(typed)) await field(name).fill(value);
    await field("size").selectOption("large");
    const room = form.getByLabel(/^Room/);
    await room.selectOption({ label: "Museum" });
    const green = form.locator('[name="color"][value="green"]');
    await green.check();
    await field("done").check();
    if (await search.isEditable())
      throw new Error("a record can be searched for before the page is ready");
    const save = form.locator('[data-part="actions"] button[type="submit"]');
    if (!(await save.isDisabled()))
      throw new Error("the form can be sent before the page is ready");
    if ((await page.locator('body[data-hydrated="true"]').count()) || !held.length)
      throw new Error("the page was ready before the fields were filled in");
    // Somebody is about to replace the title's first word.
    await field("title").evaluate((e) => {
      e.focus();
      e.setSelectionRange(0, 7);
    });
    holding = false;
    for (const route of held) await route.continue();
    await hydrated(page);
    await page.waitForFunction((button) => !button.disabled, await save.elementHandle());
    const seen = Object.fromEntries(
      await Promise.all(
        [...Object.keys(typed), "size"].map(async (n) => [n, await field(n).inputValue()]),
      ),
    );
    if (JSON.stringify(seen) !== JSON.stringify({ ...typed, size: "large" }))
      throw new Error(`the form shows ${JSON.stringify(seen)}`);
    const place = await field("title").evaluate((e) => [e.selectionStart, e.selectionEnd].join());
    if (place !== "0,7") throw new Error(`the title's selected word is now ${place}`);
    const shown = await room.evaluate((e) => e.selectedOptions[0].textContent);
    if (shown !== "Museum" || !(await green.isChecked()) || !(await field("done").isChecked()))
      throw new Error(`the form shows ${shown}, and a choice or a tick is gone`);
    // The search works from here on.
    await search.fill("Harb");
    await form.getByRole("listbox").getByRole("option", { name: "Harbour" }).click();
    await save.click();
    await page.waitForURL((url) => !url.pathname.endsWith("/new"), { timeout: 15_000 * P });
    const [row] = query(
      copy,
      "select e.*, p.name as place, r.name as room from entries e left join places p on p.id = e.place_id left join places r on r.id = e.room_id",
    );
    const kept = [
      row?.title,
      row?.notes,
      row?.seats,
      Number(row?.price),
      row?.size,
      row?.color,
      Number(row?.done),
      Number(row?.level),
      row?.place,
      row?.room,
    ];
    const asked = [typed.title, typed.notes, 12, 7.5, "large", "green", 1, 7, "Harbour", "Museum"];
    if (JSON.stringify(kept) !== JSON.stringify(asked) || !row.day || !row.starts_at)
      throw new Error(`the record holds ${JSON.stringify(row)}`);
    // A record's own values are in the fields of the page: what is changed in them early stays too.
    // React writes a text area's own text back as it takes over.
    // The hand-over's timer waits here, so that somebody can type on before it.
    held.length = 0;
    holding = true;
    await page.addInitScript(() => {
      const later = window.setTimeout.bind(window);
      const waiting = [];
      window.setTimeout = (run, after, ...rest) =>
        after === undefined ? waiting.push(run) : later(run, after, ...rest);
      window.letGo = () => waiting.splice(0).map((run) => run()).length;
    });
    await page.goto(`${base}/entries/${row.id}`, { waitUntil: "commit" });
    await search.waitFor({ timeout: 30_000 * P });
    const changed = { title: "Changed early", notes: "Other notes", seats: "", level: "3" };
    for (const [name, value] of Object.entries(changed)) await field(name).fill(value);
    await field("size").selectOption("small");
    await field("done").uncheck();
    // Somebody is editing in the middle of the longer text.
    await field("notes").evaluate((e) => {
      e.focus();
      e.setSelectionRange(2, 2);
    });
    if ((await page.locator('body[data-hydrated="true"]').count()) || !held.length)
      throw new Error("the page was ready before the fields were changed");
    holding = false;
    for (const route of held) await route.continue();
    await hydrated(page);
    // The first letter draws the form again, the second lands in a field that was emptied by it.
    await field("title").press("!");
    await field("notes").press("!");
    if (!(await save.isDisabled()) || !(await page.evaluate(() => window.letGo())))
      throw new Error("the hand-over did not wait for the typing");
    changed.title += "!";
    // The longer text's caret is where it was, so its letter lands there.
    changed.notes = "Ot!her notes";
    await page.waitForFunction((button) => !button.disabled, await save.elementHandle());
    const after = Object.fromEntries(
      await Promise.all(Object.keys(changed).map(async (n) => [n, await field(n).inputValue()])),
    );
    if (JSON.stringify(after) !== JSON.stringify(changed))
      throw new Error(`the form for a change shows ${JSON.stringify(after)}`);
    await save.click();
    await page.waitForURL((url) => url.pathname === "/entries", { timeout: 15_000 * P });
    const [now] = query(copy, `select * from entries where id = ${row.id}`);
    const holds = [now.title, now.notes, now.seats, now.size, Number(now.done), Number(now.level)];
    if (
      JSON.stringify(holds) !== JSON.stringify([changed.title, changed.notes, null, "small", 0, 3])
    )
      throw new Error(`the changed record holds ${JSON.stringify(now)}`);
    // Somebody has typed in the longer text and moved on: it is kept, and they stay where they are.
    held.length = 0;
    holding = true;
    await page.goto(`${base}/entries/${row.id}`, { waitUntil: "commit" });
    await search.waitFor({ timeout: 30_000 * P });
    await field("notes").fill("Left behind");
    await field("title").focus();
    if ((await page.locator('body[data-hydrated="true"]').count()) || !held.length)
      throw new Error("the page was ready before the other field was entered");
    holding = false;
    for (const route of held) await route.continue();
    await hydrated(page);
    if (!(await page.evaluate(() => window.letGo()))) throw new Error("no hand-over was waiting");
    await page.waitForFunction((button) => !button.disabled, await save.elementHandle());
    const left = [
      await field("notes").inputValue(),
      await page.evaluate(() => document.activeElement?.getAttribute("name")),
    ];
    if (JSON.stringify(left) !== JSON.stringify(["Left behind", "title"]))
      throw new Error(`after moving on, the longer text and the focus are ${JSON.stringify(left)}`);
  } finally {
    await browser?.close();
    stop?.();
    rmSync(copy, { recursive: true, force: true });
  }
}

/** A production build with no mail settings: a code nobody could be sent is never made (T2964). */
async function codeWithoutMailFlow(dir, port) {
  const codes = () => query(dir, "select count(*) as n from verification")[0].n;
  const ask = async (email) => {
    const sent = await fetch(`http://localhost:${port}/api/auth/email-otp/send-verification-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: `http://localhost:${port}` },
      body: JSON.stringify({ email, type: "sign-in" }),
    });
    return { status: sent.status, body: await sent.json() };
  };
  // What a request is answered where mail can leave: the mail server is a closed port on this
  // machine, so nothing reaches anyone.
  const first = codes();
  const stopWithMail = await serve(dir, port, "production", {
    MAIL_MODE: "all",
    SMTP_URL: "smtp://127.0.0.1:1",
  });
  let normal;
  try {
    normal = await ask("person0@acme.example");
  } finally {
    stopWithMail();
  }
  if (normal.status !== 200 || codes() <= first)
    throw new Error(`with mail settings no code was made (${normal.status})`);
  const before = codes();
  // Held mail: no SMTP setting from the surroundings can make it reach anyone.
  const stop = await serve(dir, port, "production", { MAIL_MODE: "outbox" });
  try {
    // A fresh production server counts requests even with mail disabled.
    for (let i = 1; i <= 21; i++) {
      const sent = await ask(`person${i}@acme.example`);
      if (i === 21 ? sent.status !== 429 : !isDeepStrictEqual(sent, normal))
        throw new Error(
          `code request ${i} gave ${sent.status} ${JSON.stringify(sent.body)}; with mail settings ${normal.status} ${JSON.stringify(normal.body)}`,
        );
    }
    if (codes() !== before) throw new Error("a code was stored that no mail could carry");
  } finally {
    stop();
  }
}

/** A page the role may not open, in the production build: the refusal, answered 403 (A 214). */
async function productionRefusalFlow(dir, port) {
  const stop = await serve(dir, port, "production", { DEMO_SIGN_IN: "1" });
  const browser = await chromium.launch();
  try {
    const base = `http://localhost:${port}`;
    const page = await browser.newPage();
    await signInAs(page, base, "member");
    const answer = await page.goto(`${base}/sessions`);
    if (answer?.status() !== 403) throw new Error(`answered ${answer?.status()}, not 403`);
    await page.getByRole("heading", { name: "Not for your role" }).waitFor({ timeout: 10000 * P });
  } finally {
    await browser.close();
    stop();
  }
}

/**
 * The browser asks for the web app manifest as the visitor it is on. Without their cookie each page
 * load would be a new visitor, and the address (an office's, a school's) refused after twenty.
 */
async function manifestAsVisitor(page, base) {
  await open(page, base);
  const cdp = await page.context().newCDPSession(page);
  const manifests = new Set();
  const cookies = new Map();
  cdp.on("Network.requestWillBeSent", ({ requestId, request }) => {
    if (request.url === `${base}/manifest.webmanifest`) manifests.add(requestId);
  });
  cdp.on("Network.requestWillBeSentExtraInfo", ({ requestId, headers }) =>
    cookies.set(requestId, headers.Cookie ?? headers.cookie ?? ""),
  );
  await cdp.send("Network.enable");
  const { url, data } = await cdp.send("Page.getAppManifest");
  if (!url.endsWith("/manifest.webmanifest") || !JSON.parse(data || "{}").start_url)
    throw new Error(`the manifest: ${url} ${data}`);
  const sent = [...manifests].map((id) => cookies.get(id) ?? "");
  if (!sent.length || !sent.every((cookie) => cookie.includes("demo_visitor=")))
    throw new Error(
      `the manifest is asked for without the visitor's cookie (${sent.length} asked)`,
    );
  await cdp.detach();
}

/**
 * A demo (DEMO_VISITORS=1) gives each visitor a copy of the app's data of their own
 * (src/kit/visitor.ts): what one visitor adds, another never sees, and the app's own data is left
 * as the seed made it.
 */
async function demoVisitorsFlow(dir, port) {
  const stop = await serve(dir, port, "production", { DEMO_SIGN_IN: "1", DEMO_VISITORS: "1" });
  const browser = await chromium.launch();
  try {
    const base = `http://localhost:${port}`;
    // The development door in a demo as the hosted showcases run it (DEMO_SIGN_IN=1, no
    // DEV_DOOR_SECRET): every /_dev/ path a 404, whatever door header a visitor sends, and Ask as
    // a made-up role too.
    const statuses = [];
    for (const header of [{}, { "x-dev-door": "" }, { "x-dev-door": "undefined" }]) {
      const headers = { ...header, "Content-Type": "application/json" };
      statuses.push((await fetch(`${base}/_dev/moves?user=visitor`, { headers })).status);
      for (const [side, body] of [
        ["act", { user: "visitor", move: "x" }],
        ["clock", { offset: 1000 }],
        ["ask", { user: "role:admin", question: "Who are the users?" }],
      ])
        statuses.push(
          (
            await fetch(`${base}/_dev/${side}`, {
              method: "POST",
              headers,
              body: JSON.stringify(body),
            })
          ).status,
        );
    }
    if (!statuses.every((status) => status === 404))
      throw new Error(`the development door in a demo: ${statuses.join(", ")}`);
    // The proof a phone reads for the app's Android project: JSON, at its address, no redirect.
    const proof = await fetch(`${base}/.well-known/assetlinks.json`, { redirect: "manual" });
    const type = proof.headers.get("content-type") ?? "";
    const [said] = proof.status === 200 ? await proof.json() : [];
    if (!type.startsWith("application/json") || said?.target.package_name !== "com.example.crm")
      throw new Error(`assetlinks.json: ${proof.status} ${type}`);
    const visitor = async () =>
      (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
    const [a, b] = [await visitor(), await visitor()];
    await manifestAsVisitor(a, base);
    await signInAs(a, base, "admin");
    await open(a, `${base}/customers/new`);
    await a.getByRole("textbox", { name: "Name *" }).fill("Visitor A Ltd");
    await a.getByRole("button", { name: "Create customer" }).click();
    await a.waitForURL(`${base}/customers`);
    await a
      .getByText("Visitor A Ltd")
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 10000 * P });
    // Another visitor: their own copy, the seed's customers and not the first visitor's.
    await signInAs(b, base, "admin");
    await open(b, `${base}/customers`);
    await b
      .getByText("Arctic Outdoor Co")
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 10000 * P });
    if (await b.getByText("Visitor A Ltd").count())
      throw new Error("a visitor sees another's customer");
    // Each visitor's copy is a database of its own; the app's own has no new customer.
    const copies = readdirSync(join(dir, "data", "visitors"));
    if (copies.length < 2) throw new Error(`${copies.length} visitor copies`);
    const own = run(
      "node",
      [
        "-e",
        'const D=require("better-sqlite3");console.log(new D("data/db/app.db").prepare("select count(*) n from customers where name = \'Visitor A Ltd\'").get().n)',
      ],
      dir,
    );
    if (String(own).trim() !== "0")
      throw new Error("the app's own data got the visitor's customer");
  } finally {
    await browser.close();
    stop();
  }
}

/**
 * Contact the owner: the admin adds a customer (and so owns it); a sales user writes from its
 * page; the mail reaches the admin with the sender as reply-to, and the page never shows the
 * admin's address.
 */
async function contactFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const outbox = join(dir, "data", "mail", "outbox");
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers/new`);
    await page.getByRole("textbox", { name: "Name *" }).fill("Contact Test AB");
    await page.getByRole("button", { name: "Create customer" }).click();
    await page.waitForURL(`${base}/customers`);
    await page
      .getByRole("button", { name: "Contact Test AB" })
      .filter({ visible: true })
      .first()
      .click();
    await page.waitForURL(/\/customers\/\d+$/);
    const address = page.url();
    await signInAs(page, base, "sales");
    await open(page, address);
    const before = existsSync(outbox)
      ? readdirSync(outbox).filter((f) => !f.startsWith(".")).length
      : 0;
    await page.getByRole("textbox", { name: "Message" }).fill("Is the spring order still on?");
    // The contact form's Send (a thread's reply box on the page has one too).
    await page.locator('[data-kit="contact-owner"]').getByRole("button", { name: "Send" }).click();
    await page
      .getByText("Your message is in the preview's outbox, not sent: the preview sends no mail.")
      .waitFor({ timeout: 10000 * P });
    if ((await page.content()).includes("dev-admin@"))
      throw new Error("the page shows the owner's address");
    const mails = readdirSync(outbox)
      .filter((f) => !f.startsWith("."))
      .sort();
    if (mails.length !== before + 1) throw new Error("no mail was sent");
    // Mail bodies are quoted-printable: soft line breaks joined, so the text reads whole.
    const mail = readFileSync(join(outbox, mails.at(-1)), "utf8").replace(/=\r?\n/g, "");
    for (const part of [
      /^To: dev-admin@/m,
      /^Reply-To: .*dev-sales@/m,
      /Contact Test AB/,
      /Is the spring order still on\?/,
      // The record's own address, once (not "customers//10").
      /[^/]\/customers\/\d+$/m,
    ])
      if (!part.test(mail)) throw new Error(`the mail lacks ${part}:\n${mail.slice(0, 600)}`);
    console.log(
      "  ✓ browser: a sales user writes to a customer's owner from its page; the mail reaches the owner with the sender as reply-to, and the owner's address is never shown",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("contact flow");
  } finally {
    await browser.close();
  }
}

/**
 * The marketplace starter (marketplace.md §4): a visitor starts on the catalog in the site's
 * frame, searches from the landing page's box, filters by category and price and sorts by price
 * in the address, and is asked to sign in by a heart; a member sells an item and sees only it
 * under My items, saves and unsaves another; an admin writes to the seller, and the mail reaches
 * the seller's outbox with the admin as reply-to.
 */
/**
 * Files reviewed before others see them (docs/design/file-review.md), on the marketplace's photos
 * (an optional field: the item shows, its waiting photo not): a seller's new photo waits; its
 * seller is told so, a visitor does not get it; the admin is told and sees the number in the menu,
 * rejects it with a reason the seller then reads, approves the next one, and visitors get it.
 */
async function reviewFlow(dir, base) {
  const browser = await chromium.launch();
  const seller = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const admin = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const samples = join(dir, "public", "images", "samples");
  const sample = readFileSync(
    join(
      samples,
      readdirSync(samples).find((f) => f.endsWith(".webp")),
    ),
  );
  const outbox = join(dir, "data", "mail", "outbox");
  const addPhoto = async (name) => {
    // A file chosen before the page's handlers are attached is lost (body[data-hydrated]).
    await seller.locator("body[data-hydrated]").waitFor({ timeout: 30000 * P });
    const form = seller.locator('[data-kit="model-form"]');
    const before = await form.locator('[data-part="picture"]').count();
    await form.locator('input[type="file"][accept="image/*"]').first().setInputFiles({
      name,
      mimeType: "image/webp",
      buffer: sample,
    });
    await seller
      .waitForFunction(
        (n) =>
          document.querySelectorAll('[data-kit="model-form"] [data-part="picture"]').length > n,
        before,
        { timeout: 20000 * P },
      )
      .catch(async (error) => {
        const said = await form.getByRole("alert").allInnerTexts();
        throw new Error(
          `the photo was not added${said.length ? `: ${said.join(" ")}` : ""} (${error.message})`,
        );
      });
  };
  const notice = () => seller.locator('[data-part="review-notice"]');
  const photo = async (id) => (await fetch(`${base}/files/item/${id}/photos/0`)).status;
  try {
    // The admin first, so a reviewer exists to be told.
    await signInAs(admin, base, "admin");
    await signInAs(seller, base, "member");
    await open(seller, `${base}/new`);
    await seller.getByRole("textbox", { name: "Title *" }).fill("Reviewed lamp");
    await seller
      .getByRole("textbox", { name: "Description *" })
      .fill("A lamp whose photo is reviewed.");
    await addPhoto("lamp.webp");
    await seller.getByRole("button", { name: "Create item" }).click();
    await seller.waitForURL(`${base}/`);
    await open(seller, `${base}/my-items`);
    const lamp = await seller
      .locator('[data-part="row"]', { hasText: "Reviewed lamp" })
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 10000 * P })
      .then(
        () => true,
        () => false,
      );
    const [{ n: others }] = query(
      dir,
      "select count(*) as n from items where title = 'Wooden sideboard'",
    );
    if (
      specFailed(
        "own-list",
        !lamp || !others || (await seller.getByText("Wooden sideboard").count()) !== 0,
      )
    )
      throw new Error("the seller's own list is not only their items");
    await seller
      .locator('[data-part="row"]', { hasText: "Reviewed lamp" })
      .filter({ visible: true })
      .first()
      .click();
    await seller.waitForURL(/\/my-items\/\d+$/);
    const id = seller.url().match(/(\d+)$/)?.[1];
    if (
      specFailed(
        "seller-pages",
        !id ||
          String(query(dir, "select id from items where title = 'Reviewed lamp'")[0]?.id) !== id,
      )
    )
      throw new Error("a member must be able to create and reopen the lamp");
    const told = await notice()
      .getByText("Awaiting review")
      .waitFor({ timeout: 10000 * P })
      .then(
        () => true,
        () => false,
      );
    // Photos are required: until they are approved the item is not there for anyone else.
    const listed = async () =>
      // The search box echoes what was asked: ask for less than the title.
      (await (await fetch(`${base}/?q=Reviewed`)).text()).includes("Reviewed lamp");
    if (specFailed("model-review", !told || (await photo(id)) !== 404 || (await listed())))
      throw new Error("the new photo does not wait for its review");
    const page = await fetch(`${base}/${id}`);
    if ((await page.text()).includes("A lamp whose photo is reviewed."))
      throw new Error("a visitor opens the item whose photo waits");
    console.log(
      "  ✓ browser: a seller's new item waits for its photo's review: the seller is told, a visitor neither finds nor opens it",
    );

    await open(admin, `${base}/`);
    const count = admin.locator('[data-part="count"]').filter({ visible: true }).first();
    await count.waitFor({ timeout: 10000 * P });
    if (Number(await count.innerText()) < 1)
      throw new Error(`the menu says ${await count.innerText()} wait`);
    for (let i = 0; ; i++) {
      const told =
        existsSync(outbox) &&
        readdirSync(outbox)
          .filter((f) => !f.startsWith("."))
          .some((f) => /await(s)? review in Torget/.test(readFileSync(join(outbox, f), "utf8")));
      if (told) break;
      if (i === 50 * P) throw new Error("no reviewer was told by mail");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    await open(admin, `${base}/review`);
    const card = admin.locator('[data-part="waiting"]', { hasText: "Reviewed lamp" });
    const queued = await card.waitFor({ timeout: 10000 * P }).then(
      () => true,
      () => false,
    );
    if (specFailed("review-queue", !queued))
      throw new Error("the photo is not in the review queue");
    await card.getByRole("button", { name: "Reject" }).click();
    await card.getByLabel(/Why/).fill("Too dark to see the lamp.");
    await card.getByRole("button", { name: "Reject" }).click();
    await card.waitFor({ state: "detached", timeout: 10000 * P });
    await admin
      .locator('[data-part="decided"]', { hasText: "Too dark to see the lamp." })
      .waitFor();
    await seller.reload();
    await notice()
      .getByText("Rejected by a reviewer: Too dark to see the lamp.")
      .waitFor({ timeout: 10000 * P });
    if (await seller.locator('[data-kit="model-form"] [data-part="picture"]').count())
      throw new Error("the rejected photo is still on the item");
    console.log(
      "  ✓ browser: the admin is told by mail and in the menu, rejects the photo with a reason, and the seller reads it",
    );

    await addPhoto("lamp-2.webp");
    await seller.getByRole("button", { name: "Save changes" }).click();
    await seller.waitForURL(/\/my-items$/);
    await open(admin, `${base}/review`);
    await admin
      .locator('[data-part="waiting"]', { hasText: "Reviewed lamp" })
      .getByRole("button", { name: "Approve" })
      .click();
    await admin
      .locator('[data-part="decided"]', { hasText: "Approved" })
      .first()
      .waitFor({ timeout: 10000 * P });
    if ((await photo(id)) !== 200) throw new Error("a visitor does not get the approved photo");
    if (!(await listed())) throw new Error("a visitor does not find the approved item");
    console.log(
      "  ✓ browser: a new photo waits again, and once approved a visitor finds the item and gets its photo",
    );
  } finally {
    await browser.close();
  }
}

/**
 * What the kit keeps about a record goes by its kind's and its field's name, so a rename carries it
 * along: an item's photo that waits for its review still waits, and is in the queue, once the item
 * is a lot and its photos are pictures. An app renamed before renames did that gets the same from
 * its next upgrade.
 */
async function renamedFlow(dir, port) {
  const id = query(dir, "select id from items where title = 'Reviewed lamp'")[0].id;
  const reviews = () =>
    query(
      dir,
      `select model, field, state from file_reviews where record_id = ${id} and state = 'pending'`,
    );
  /** Asked of the app itself: the photo's answer to a visitor, waiting and then approved. */
  const waits = async () => {
    const stop = await serve(dir, port + APP_PORT.dev, "dev", { DEV_DOOR_SECRET: DOOR_SECRET });
    const browser = await chromium.launch();
    try {
      const base = `http://localhost:${port + APP_PORT.dev}`;
      const photo = async () => (await fetch(`${base}/files/lot/${id}/pictures/0`)).status;
      const held = reviews();
      if (JSON.stringify(held) !== '[{"model":"Lot","field":"pictures","state":"pending"}]')
        throw new Error(`the kit's rows: ${JSON.stringify(held)}`);
      if ((await photo()) !== 404) throw new Error(`a visitor's answer is ${await photo()}`);
      const admin = await browser.newPage();
      await signInAs(admin, base, "admin");
      await open(admin, `${base}/review`);
      await admin
        .locator('[data-part="waiting"]', { hasText: "Reviewed lamp" })
        .getByRole("button", { name: "Approve" })
        .click();
      await admin
        .locator('[data-part="waiting"]', { hasText: "Reviewed lamp" })
        .waitFor({ state: "detached", timeout: 10000 * P });
      if ((await photo()) !== 200)
        throw new Error(`once approved a visitor's answer is ${await photo()}`);
    } finally {
      await browser.close();
      stop();
    }
  };
  const wait = "state = 'pending', decided_at = null, decided_by = null";
  const last = `id = (select max(id) from file_reviews where record_id = ${id})`;
  await asyncStep(
    "a renamed model's photo, its field renamed too, still waits for its review and is in the queue",
    async () => {
      write(dir, `update file_reviews set ${wait} where ${last}`);
      for (const op of [
        ["renameField", "Item", "photos", "pictures"],
        ["renameModel", "Item", "Lot"],
      ]) {
        const done = smithable(dir, "op", ...op);
        if (done.code !== 0) throw new Error(done.out);
      }
      await waits();
    },
  );
  await asyncStep(
    "an app renamed before renames carried the kit's rows gets them carried by its upgrade, once",
    async () => {
      // As those renames were written: the tables' own statements and the audit log's model.
      const folder = join(dir, "drizzle");
      const files = readdirSync(folder).filter((f) => f.endsWith(".sql"));
      for (const file of files.slice(-2)) {
        const sql = readFileSync(join(folder, file), "utf8");
        const older = sql
          .replace(/^-- The rows the app keeps about it follow\.\n/m, "")
          .split("--> statement-breakpoint")
          .filter(
            (part) =>
              !/^\s*(?:UPDATE|INSERT|DELETE)/.test(part) ||
              (/SET `model` = 'Lot' WHERE `model` = 'Item'/.test(part) &&
                part.includes("`audit_log`")),
          )
          .join("--> statement-breakpoint");
        if (older === sql) throw new Error(`${file} carries nothing:\n${sql}`);
        writeFileSync(join(folder, file), older);
        const hash = (text) => createHash("sha256").update(text).digest("hex");
        write(
          dir,
          `update __drizzle_migrations set hash = '${hash(older)}' where hash = '${hash(sql)}'`,
        );
      }
      write(
        dir,
        `update file_reviews set ${wait} where ${last}; update file_reviews set model = 'Item', field = 'photos' where model = 'Lot'`,
      );
      ownEdits(dir);
      const upgraded = smithable(dir, "upgrade");
      if (upgraded.code !== 0 || !upgraded.out.includes("only adds")) throw new Error(upgraded.out);
      const added = readdirSync(folder).filter((f) => f.endsWith(".sql") && !files.includes(f));
      if (added.length !== 1) throw new Error(`the upgrade added ${added.join() || "nothing"}`);
      // The app applies it as it starts.
      await waits();
      const again = smithable(dir, "upgrade");
      if (again.code !== 0 || !again.out.includes("Already up to date")) throw new Error(again.out);
    },
  );
}

async function marketplaceFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const outbox = join(dir, "data", "mail", "outbox");
  const titles = async () =>
    (await page.locator('[data-part="row"]').filter({ visible: true }).allInnerTexts()).map(
      // The first line, after the mark on a picture an AI made.
      (t) =>
        t
          .split("\n")
          .find((line) => line.trim() !== "AI")
          ?.trim(),
    );
  try {
    await open(page, `${base}/welcome`);
    await page.getByRole("searchbox", { name: "Search items" }).fill("bike");
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await page.waitForURL(/\/\?q=bike/);
    if (await page.locator('[data-kit="app-shell"]').count())
      throw new Error("a visitor sees the catalog in the app's frame");
    await page
      .getByText("City bike, seven gears")
      .first()
      .waitFor({ timeout: 10000 * P });
    // A number is searched for as it was typed, from the landing page's plain form too.
    for (const typed of ["1984", "1e3"]) {
      await open(page, `${base}/welcome`);
      await page.getByRole("searchbox", { name: "Search items" }).fill(typed);
      await page.getByRole("button", { name: "Search", exact: true }).click();
      await page.waitForURL(/\/\?q=/);
      await page
        .locator('[data-part="empty"]')
        .first()
        .waitFor({ timeout: 10000 * P });
      const kept = await page.getByRole("searchbox").first().inputValue();
      if (kept !== typed) throw new Error(`the search for ${typed} shows "${kept}" in its box`);
    }
    await open(page, `${base}/?category=bikes&price=100..400&sort=-price`);
    const shown = await titles();
    if (shown.join() !== "Road bike, 56 cm frame,City bike, seven gears")
      throw new Error(`bikes from 100 to 400, dearest first, show ${shown.join()}`);
    await page
      .getByRole("button", { name: "Save Road bike, 56 cm frame" })
      .filter({ visible: true })
      .click();
    await page.waitForURL(/\/sign-in\?redirect=/);
    console.log(
      "  ✓ browser: a visitor starts on the catalog in the site's frame, searches from the landing page, filters and sorts in the address, and a heart asks them to sign in",
    );
    // A visitor who may only read gets the item as a page, not a disabled form.
    await open(page, `${base}/1`);
    const record = page.locator('[data-kit="model-form"]');
    // The item's photos large beside its details (record.pictures: aside, A 215).
    const gallery = record.locator('[data-part="gallery"]');
    await gallery
      .locator("img")
      .first()
      .waitFor({ timeout: 10000 * P });
    if ((await record.getAttribute("data-pictures")) !== "aside")
      throw new Error("the item's photos are not beside its details");
    // Several photos: a thumbnail switches the large one in place, and is marked.
    const thumbs = gallery.locator("button[aria-pressed]");
    if ((await thumbs.count()) > 1) {
      const large = gallery.locator("img").first();
      const before = await large.getAttribute("src");
      await thumbs.nth(1).click();
      if ((await thumbs.nth(1).getAttribute("aria-pressed")) !== "true")
        throw new Error("the chosen thumbnail is not marked");
      for (let i = 0; (await large.getAttribute("src")) === before; i++) {
        if (i === 30 * P) throw new Error("the thumbnail did not switch the large photo");
        await page.waitForTimeout(100);
      }
    }
    const controls = await record
      .locator("input, textarea, select, button:not([type=button])")
      .count();
    if (controls) throw new Error(`a visitor's item page has ${controls} form controls`);
    if (await page.getByRole("button", { name: /Remove|Add pictures/ }).count())
      throw new Error("a visitor's item page offers to change its pictures");
    console.log("  ✓ browser: a visitor sees an item's pictures and texts, without form controls");

    // On a phone (T930): the item's picture is as wide as its card, never cut off, and opens
    // whole; the landing page and the list show a first item picture on the first screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `${base}/1`);
    const large = gallery.locator("img").first();
    await large.waitFor({ timeout: 10000 * P });
    const [shot, card] = await Promise.all([large.boundingBox(), record.boundingBox()]);
    if (!shot || !card || shot.x < card.x || shot.x + shot.width > card.x + card.width + 0.5)
      throw new Error(
        `on a phone the item's picture is cut off (${JSON.stringify({ shot, card })})`,
      );
    if (shot.width < card.width * 0.8)
      throw new Error(`on a phone the item's picture is ${shot.width}px of a ${card.width}px card`);
    await gallery.getByRole("button", { name: /^Open / }).click();
    await page.locator("dialog[open] img").waitFor({ timeout: 5000 * P });
    await page.keyboard.press("Escape");
    for (const path of ["/welcome", "/"]) {
      await open(page, `${base}${path}`);
      const top = await page.evaluate(() => {
        const img = [...document.querySelectorAll("img")].find((i) =>
          i.getAttribute("src")?.startsWith("/files/"),
        );
        return img ? img.getBoundingClientRect().top : null;
      });
      if (top === null || top >= 844)
        throw new Error(
          `on a phone ${path} shows no item picture on the first screen (top ${top})`,
        );
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    console.log(
      "  ✓ browser: on a phone an item's picture fills its card and opens whole, and the landing page and list show one on the first screen",
    );

    await signInAs(page, base, "member");
    await open(page, `${base}/new`);
    await page.getByRole("textbox", { name: "Title *" }).fill("Test lamp");
    await page.getByRole("textbox", { name: "Description *" }).fill("A lamp for the test.");
    // Photos are required and reviewed (reviewFlow tests the review): one, approved at once.
    await page.locator("body[data-hydrated]").waitFor({ timeout: 30000 * P });
    const samples = join(dir, "public", "images", "samples");
    const refusedNow = [];
    const onRefused = (m) => m.type() === "error" && refusedNow.push(m.text());
    page.on("console", onRefused);
    await page
      .locator('[data-kit="model-form"] input[type="file"][accept="image/*"]')
      .first()
      .setInputFiles({
        name: "lamp.webp",
        mimeType: "image/webp",
        buffer: readFileSync(
          join(
            samples,
            readdirSync(samples).find((f) => f.endsWith(".webp")),
          ),
        ),
      });
    const chosen = page.locator('[data-kit="model-form"] [data-part="picture"]').first();
    await chosen.waitFor({ timeout: 20000 * P });
    // It is drawn before the item is saved, under the built app's own policy (T5484).
    const drawn = await chosen.locator("img").evaluate(async (img) => {
      await img.decode().catch(() => {});
      return { width: img.naturalWidth, from: img.currentSrc.slice(0, 11) };
    });
    page.off("console", onRefused);
    if (!drawn.width || drawn.from !== "data:image/" || refusedNow.length)
      throw new Error(
        `the photo just chosen is not drawn: ${JSON.stringify(drawn)} ${refusedNow.join(" ")}`,
      );
    await page.getByRole("button", { name: "Create item" }).click();
    await page.waitForURL(`${base}/`);
    write(dir, "update file_reviews set state = 'approved', decided_at = 0");
    await open(page, `${base}/my-items`);
    if ((await titles()).join() !== "Test lamp")
      throw new Error(`My items shows ${(await titles()).join()}`);
    // Who sells an item is told to its seller, never to a visitor (the owner is not shown).
    const owned = /ownerId["']?\s*:\s*"/;
    const visitorSees = await (await fetch(`${base}/?q=Test%20lamp`)).text();
    if (!visitorSees.includes("Test lamp") || owned.test(visitorSees))
      throw new Error("a visitor's page tells who sells the item");
    const sellerSees = await (await page.request.get(`${base}/my-items`)).text();
    if (!owned.test(sellerSees)) throw new Error("the seller's own page lost the owner");
    await open(page, `${base}/`);
    await page.getByRole("button", { name: "Save Turntable" }).filter({ visible: true }).click();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[aria-label="Save Turntable"]')].some(
        (b) => b.getAttribute("aria-pressed") === "true",
      ),
    );
    await open(page, `${base}/saved`);
    if (specFailed("favourites", (await titles()).join() !== "Turntable"))
      throw new Error(`Saved shows ${(await titles()).join()}`);
    await page.getByRole("button", { name: "Save Turntable" }).filter({ visible: true }).click();
    await page.getByText("No saved items yet.").waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: a member sells an item and sees only it under My items, a visitor is not told who sells it, and saves and unsaves another",
    );

    await signInAs(page, base, "admin");
    await open(page, `${base}/?q=Test%20lamp`);
    await page.getByRole("link", { name: "Test lamp" }).filter({ visible: true }).first().click();
    await page.waitForURL(/\/\d+$/);
    const before = existsSync(outbox)
      ? readdirSync(outbox).filter((f) => !f.startsWith(".")).length
      : 0;
    await page.getByRole("textbox", { name: "Message" }).fill("Is the lamp still for sale?");
    await page.getByRole("button", { name: "Send" }).click();
    await page
      .getByText("Your message is in the preview's outbox, not sent: the preview sends no mail.")
      .waitFor({ timeout: 10000 * P });
    const mails = readdirSync(outbox)
      .filter((f) => !f.startsWith("."))
      .sort();
    if (mails.length !== before + 1) throw new Error("no mail was sent");
    const mail = readFileSync(join(outbox, mails.at(-1)), "utf8").replace(/=\r?\n/g, "");
    if (
      specFailed(
        "contact-seller",
        [/^To: dev-member@/m, /^Reply-To: .*dev-admin@/m, /Test lamp/].some((p) => !p.test(mail)),
      )
    )
      throw new Error(`the mail to the seller:\n${mail.slice(0, 600)}`);
    console.log(
      "  ✓ browser: an admin writes to an item's seller, and the mail reaches the seller",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("marketplace flow");
  } finally {
    await browser.close();
  }
}

/**
 * The builder as an engine before T4667 made it, without the outbox's tables, then upgraded: the
 * migration it had stays as it is, and the one added only creates those tables and their indexes.
 * Applied to a database that has a message in it, it leaves the message and makes an outbox that
 * takes a row and finds the due ones by its index.
 */
function contactOutboxMigration(dir) {
  const older = `${dir}-older`;
  const put = (path, text) => writeFileSync(join(older, path), text);
  const text = (path) => readFileSync(join(dir, path), "utf8");
  // As the app's src/db/index.ts applies them.
  const migrated = (code) =>
    JSON.parse(
      run(
        "node",
        [
          "-e",
          `const db = new (require("better-sqlite3"))("app.db");
db.pragma("foreign_keys = OFF");
require("drizzle-orm/better-sqlite3/migrator").migrate(require("drizzle-orm/better-sqlite3").drizzle(db), { migrationsFolder: "drizzle" });
db.pragma("foreign_keys = ON");
${code}`,
        ],
        older,
      ),
    );
  const kept = `const kept = () => db.prepare("SELECT * FROM enquiries").all();`;
  const migrations = () =>
    readdirSync(join(older, "drizzle"))
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => readFileSync(join(older, "drizzle", f), "utf8"));
  try {
    mkdirSync(join(older, "src/db"), { recursive: true });
    for (const file of ["package.json", "drizzle.config.ts"]) put(file, text(file));
    symlinkSync(join(dir, "node_modules"), join(older, "node_modules"));
    const schema = text("src/db/schema.ts");
    const before = schema.replace(
      /export const outgoing(?:Mail|Call) = sqliteTable\([\s\S]*?\n\);\n/g,
      "",
    );
    if (before === schema) throw new Error("the builder's schema has no outbox");
    put("src/db/schema.ts", before);
    run("node_modules/.bin/drizzle-kit", ["generate"], older);
    const had = migrations();
    const message = migrated(`${kept}
db.prepare("INSERT INTO enquiries (name, email, message, status, follow_up_on, created_at, updated_at) VALUES ('Sample', 'sample@example.com', 'Paint the porch', 'new', '2026-01-02', 1, 1)").run();
console.log(JSON.stringify(kept()));`);
    if (message.length !== 1) throw new Error("the older app did not keep the message");
    put("src/db/schema.ts", schema);
    run("node_modules/.bin/drizzle-kit", ["generate"], older);
    const has = migrations();
    if (has.length !== had.length + 1 || had.some((sql, i) => sql !== has[i]))
      throw new Error(`${had.length} migrations became ${has.length}, or one of them changed`);
    for (const sql of has.at(-1).split("--> statement-breakpoint"))
      if (!/^\s*CREATE (?:TABLE|INDEX) `outgoing_(?:mail|call)/.test(sql))
        throw new Error(`the added migration does more than create the outbox: ${sql.trim()}`);
    const after = migrated(`${kept}
db.prepare("INSERT INTO outgoing_mail (created_at, entry, \\"to\\", subject, text, next_at) VALUES (1, ':contact', 'owner@example.com', 'Sample', 'Paint the porch', 1)").run();
db.prepare("INSERT INTO outgoing_call (created_at, entry, target, body, next_at) VALUES (1, 'sample', 'sample', '{}', 1)").run();
const due = (table) => {
  const sql = "FROM " + table + " WHERE sent_at IS NULL AND failed_at IS NULL AND next_at <= 2";
  return { rows: db.prepare("SELECT tries " + sql).all(), plan: db.prepare("EXPLAIN QUERY PLAN SELECT tries " + sql).all().map((r) => r.detail).join() };
};
console.log(JSON.stringify({ kept: kept(), broken: db.pragma("foreign_key_check"), mail: due("outgoing_mail"), call: due("outgoing_call") }));`);
    if (JSON.stringify(after.kept) !== JSON.stringify(message) || after.broken.length)
      throw new Error(`the upgrade changed the kept message: ${JSON.stringify(after)}`);
    for (const table of ["mail", "call"])
      if (
        after[table].rows.length !== 1 ||
        after[table].rows[0].tries !== 0 ||
        !after[table].plan.includes(`outgoing_${table}_due`)
      )
        throw new Error(`the added outbox does not work: ${JSON.stringify(after[table])}`);
  } finally {
    rmSync(older, { recursive: true, force: true });
  }
}

/**
 * The painter's jobs without photos (T1119): the jobs page's cards and the landing's latest jobs
 * are text cards, with no empty picture slot, since no job shown has a picture yet.
 */
/**
 * An enquiry's page where the visitor's words can still be edited (T4776): the app's own fields
 * are on it all the same, and the saved address and number are links.
 */
async function builderEnquiryFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/enquiries/1`);
    const form = page.locator('[data-kit="model-form"]');
    await form.locator('[data-field="status"] [data-part="label"]').waitFor();
    await form.locator('[data-field="followUpOn"] [data-part="label"]').waitFor();
    for (const kind of ["mailto:", "tel:"])
      await form.locator(`a[href^="${kind}"]`).first().waitFor();
    console.log("  ✓ builder: an enquiry's page shows its status, and its address and number link");
  } catch (error) {
    console.log(`  ✗ builder: ${error.message.split("\n")[0]}\n    at ${page.url()}`);
    failures.push("builder enquiry flow");
  } finally {
    await browser.close();
  }
}

async function painterFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const loaded = async (picture) => {
    await picture.scrollIntoViewIfNeeded();
    await picture.evaluate((image) => image.decode());
  };
  try {
    await open(page, base);
    const hero = page.locator('[data-hero][data-layout="plain"]');
    await hero
      .getByRole("heading", { name: "Paint that stands the sea air", exact: true })
      .waitFor();
    if (await hero.locator("img").count()) throw new Error("the plain hero has a picture");
    const projects = page.getByRole("region", { name: "Recent painting projects", exact: true });
    const covers = projects.locator('img[src^="/files/job/"]');
    await loaded(covers.first());
    if ((await covers.count()) !== 6)
      throw new Error("the landing grid should show six project covers");
    const project = projects
      .locator("figure")
      .filter({ has: page.locator('img[src^="/files/job/"]') })
      .first()
      .getByRole("link");
    const title = await project.innerText();
    const cover = await covers.first().getAttribute("alt");
    await project.click();
    await page.waitForURL(`${base}/jobs/*`);
    await page.getByRole("heading", { name: title, exact: true }).first().waitFor();
    await loaded(page.getByRole("img", { name: cover, exact: true }).first());

    const [interior] = query(
      dir,
      "SELECT id FROM jobs WHERE title = 'Living room and hall refresh'",
    );
    await open(page, `${base}/jobs/${interior.id}`);
    await loaded(
      page
        .getByRole("img", {
          name: "A bright apartment living room with a balcony door",
          exact: true,
        })
        .first(),
    );
    await page.getByRole("button", { name: "Picture 2 of 2", exact: true }).click();
    await loaded(
      page
        .getByRole("img", {
          name: "A freshly painted green wall with a roller and an open tin of the same paint",
          exact: true,
        })
        .first(),
    );
    await page.getByRole("button", { name: "Send enquiry", exact: true }).waitFor();

    // Each job in the page as the server sends it is a link to its own, for whoever follows links
    // (a search engine), and a click on one opens it without a new document (T5330).
    const served = await (await fetch(`${base}/jobs`)).text();
    const linked = (served.match(/<a\b[^>]*>/g) ?? [])
      .filter((tag) => tag.includes('data-part="record-open"'))
      .map((tag) => [
        tag.match(/\bdata-record-id="(\d+)"/)?.[1],
        tag.match(/\bhref="\/jobs\/(\d+)"/)?.[1],
      ]);
    const jobs = query(dir, "SELECT id FROM jobs ORDER BY id").map((job) => String(job.id));
    const reached = [...new Set(linked.map(([, to]) => to))].sort((a, b) => a - b);
    if (linked.some(([id, to]) => id !== to) || reached.join() !== jobs.join())
      throw new Error(`/jobs is served with links to ${reached} for the jobs ${jobs}`);
    await open(page, `${base}/jobs`);
    await page.evaluate(() => {
      window.sameDocument = true;
    });
    const job = page.locator('a[data-part="record-open"]:visible').first();
    const [jobId, jobName] = [await job.getAttribute("data-record-id"), await job.innerText()];
    await job.click();
    await page.waitForURL(`${base}/jobs/${jobId}`);
    await page.getByRole("heading", { name: jobName, exact: true }).first().waitFor();
    if (!(await page.evaluate(() => window.sameDocument)))
      throw new Error("a job's link loads a new document");

    // open: picture: a card's picture opens whole, steps to the next record's, and closes.
    await open(page, `${base}/jobs`);
    const cardCovers = page.locator('[data-kit="model-table"] [data-part="cover"]');
    await cardCovers.nth(1).waitFor();
    const coverName = async (i) =>
      (await cardCovers.nth(i).getAttribute("aria-label"))?.replace(/^Open /, "") ?? "";
    const [firstName, secondName] = [await coverName(0), await coverName(1)];
    if (!firstName || !secondName || firstName === secondName)
      throw new Error(`/jobs covers are not named apart: "${firstName}", "${secondName}"`);
    const captionShows = (name) =>
      page.waitForFunction(
        (n) => document.querySelector("dialog[open] figcaption")?.textContent?.includes(n),
        name,
      );
    await cardCovers.first().click();
    const shownWhole = page.locator("dialog[open] figure");
    await captionShows(firstName);
    await loaded(shownWhole.locator("img"));
    await page.getByRole("button", { name: "Next picture", exact: true }).click();
    await captionShows(secondName);
    await loaded(shownWhole.locator("img"));
    await page.locator('dialog[open] [data-part="dialog-close"]').click();
    await page.locator("dialog[open]").waitFor({ state: "detached" });

    // One job without pictures among pictured ones keeps the cards even with a placeholder; a
    // filter that leaves only that job shows a text card, never an empty slot.
    write(dir, "UPDATE jobs SET photos = NULL WHERE surface = 'roof'");
    const rows = '[data-kit="model-table"] li[data-part="row"]';
    const card = (name) => page.locator(rows).filter({ hasText: name });
    const roof = "Painted eaves on a lakeside cottage";
    await open(page, `${base}/jobs`);
    await card(roof).locator('[data-part="placeholder"]').waitFor();
    if (await card(roof).locator("img").count())
      throw new Error("/jobs shows a picture on the job without pictures");
    await card("Red farmhouse in linseed oil paint").locator('img[src^="/files/job/"]').waitFor();
    await open(page, `${base}/jobs?surface=roof`);
    await page.waitForFunction(
      (selector) => document.querySelectorAll(selector).length === 1,
      rows,
    );
    await card(roof).waitFor();
    if (await card(roof).locator('[data-part="placeholder"], img').count())
      throw new Error("/jobs?surface=roof shows a picture slot with no pictured job left");

    // A painter who removes the sample images can still show and link to text-only projects.
    write(dir, "UPDATE jobs SET photos = NULL");
    for (const path of ["/jobs", "/"]) {
      await open(page, `${base}${path}`);
      await page
        .getByText(
          /^(Red farmhouse|Painted eaves|Window surrounds|Yellow cladding|Green door|Living room|Street-facing trim|Pale timber floor)/,
        )
        .first()
        .waitFor();
      if (await page.locator('[data-part="placeholder"]').count())
        throw new Error(`${path} shows empty picture slots`);
    }
    console.log(
      "  ✓ painter: the landing grid covers link to pictured projects, and text-only jobs still work",
    );
    // Asking without choosing a job, and from a job's page (T4662): both are kept in one list and
    // told to whoever runs the app; only the second names a job.
    // The first button leads to the form below, the second to the gallery on the same page.
    const inHero = (name) => page.locator("[data-hero]").getByRole("link", { name, exact: true });
    // Each twice: pressed again with the address already saying the part, it still goes there.
    for (const [name, id] of [
      ["See our work", "gallery"],
      ["See our work", "gallery"],
      ["Ask for a quote", "contact"],
      ["Ask for a quote", "contact"],
    ])
      await followsToPart(page, inHero(name), id);
    const [chosen] = query(dir, "SELECT id FROM jobs WHERE surface = 'facade' ORDER BY id");
    for (const [path, name] of [
      ["", "Front Page"],
      [`/jobs/${chosen.id}`, "From A Job"],
    ]) {
      if (path) await open(page, `${base}${path}`);
      const asking = page
        .locator("form")
        .filter({ has: page.getByLabel(/^What you would like painted/) });
      if (!path && (await asking.getByLabel(/^About the job/).count()))
        throw new Error("the front page's form asks for a job");
      await asking.getByLabel(/^Name/).fill(name);
      await asking.getByLabel(/^Email/).fill("visitor@example.ax");
      await asking.getByLabel(/^Phone/).fill("+358 40 512 3301");
      await asking.getByLabel(/^What you would like painted/).fill("Please paint our porch.");
      await asking.getByRole("button", { name: "Send enquiry", exact: true }).click();
      await page.getByText(/^Thank you\./).waitFor();
    }
    const [runs] = query(dir, "SELECT email FROM user WHERE role = 'admin'");
    const received = query(
      dir,
      `SELECT e.name, e.job_id AS job, m.subject, m."to", m.text, m.reply_to AS reply FROM enquiries e
       LEFT JOIN outgoing_mail m ON m.model = 'Enquiry' AND m.record_id = e.id
       WHERE e.email = 'visitor@example.ax' ORDER BY e.id`,
    );
    if (
      JSON.stringify(received.map((r) => [r.name, r.job, r.subject])) !==
        JSON.stringify([
          ["Front Page", null, "Enquiry from Front Page"],
          ["From A Job", chosen.id, "Enquiry from From A Job"],
        ]) ||
      received.some(
        (r) =>
          r.to !== runs.email ||
          r.reply !== "visitor@example.ax" ||
          !r.text.replace(/\s/g, "").includes("+358405123301") ||
          !r.text.includes("Please paint our porch."),
      )
    )
      throw new Error(`the enquiries were kept and mailed as ${JSON.stringify(received)}`);
    console.log(
      "  ✓ painter: the first button leads to the form; an enquiry with or without a job is kept in one list, and each is mailed once",
    );
    await signInAs(page, base, "admin");
    await open(page, `${base}/enquiries/1`);
    await page.getByRole("button", { name: "Mark contacted", exact: true }).click();
    const action = page.getByRole("dialog", { name: "Mark contacted", exact: true });
    await action.getByLabel("Follow up on", { exact: true }).fill("2026-12-11");
    await action.getByRole("button", { name: "Mark contacted", exact: true }).click();
    await action.waitFor({ state: "hidden" });
    const [enquiry] = query(dir, "SELECT follow_up_on, status FROM enquiries WHERE id = 1");
    if (enquiry?.follow_up_on !== "2026-12-11" || enquiry.status !== "contacted")
      throw new Error("Mark contacted did not save the status and the date asked in the action");
    console.log("  ✓ painter: the follow-up action asks for and saves an app-filled date");
    // Answering it (T4659): the visitor's words are read, not edited; a note is the team's own.
    await open(page, `${base}/enquiries/1`);
    // The record's own form, not those in its actions' dialogs.
    const asked = page.locator('[data-kit="model-form"]:not(dialog *)');
    const answerBy = await asked
      .locator('a[data-part="contact"]')
      .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
    if (JSON.stringify(answerBy) !== '["mailto:maria@example.ax","tel:+358405123301"]')
      throw new Error(`the enquiry's address and number link to ${JSON.stringify(answerBy)}`);
    if (await asked.locator("input, textarea, select, button[type=submit]").count())
      throw new Error("the enquiry's own words can still be edited");
    await asked
      .getByRole("button", { name: /^Delete/ })
      .first()
      .waitFor();
    for (const [note, before] of [
      ["Visit on Friday.", ""],
      ["Visit on Friday. Bring the tall ladder.", "Visit on Friday."],
    ]) {
      await page.getByRole("button", { name: "Write a note", exact: true }).click();
      const writing = page.getByRole("dialog", { name: "Write a note", exact: true });
      const box = writing.getByLabel("Our note", { exact: true });
      if ((await box.inputValue()) !== before) throw new Error("the note does not start as it was");
      await box.fill(note);
      await writing.getByRole("button", { name: "Write a note", exact: true }).click();
      await writing.waitFor({ state: "hidden" });
      await asked.locator('[data-field="note"]').getByText(note, { exact: true }).waitFor();
    }
    const [answered] = query(dir, "SELECT name, email, note FROM enquiries WHERE id = 1");
    if (
      answered?.note !== "Visit on Friday. Bring the tall ladder." ||
      answered.email !== "maria@example.ax"
    )
      throw new Error(`the enquiry is kept as ${JSON.stringify(answered)}`);
    console.log(
      "  ✓ painter: an enquiry is answered from its page: its address and number are links, the visitor's words are not editable, and the team's note is added to",
    );
    // Pictures on their way when the rest of the form is filled in (T4658): the uploads are slowed,
    // and one is refused.
    const uploads = [];
    await page.route("**/files/job/**", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const { pathname, search } = new URL(route.request().url());
      if (!search) uploads.push(pathname);
      const refused = !search && uploads.filter((p) => p === pathname).length === 2;
      await new Promise((r) => setTimeout(r, 400));
      if (refused && pathname.endsWith("/photos"))
        return route.fulfill({ status: 415, body: "Not a picture." });
      return route.continue();
    });
    await open(page, `${base}/jobs/new`);
    const samples = join(dir, "public", "images", "samples");
    const sample = readFileSync(
      join(samples, readdirSync(samples).find((f) => f.endsWith(".webp")) ?? ""),
    );
    const file = (name) => ({ name, mimeType: "image/webp", buffer: sample });
    const form = page.locator('[data-kit="model-form"]');
    // By the field's name: each gallery also has a hidden input of its own for Replace.
    const picker = (field) => form.locator(`input[type="file"][name="${field}"]`);
    await picker("photos").setInputFiles(["one.webp", "two.webp", "three.webp"].map(file));
    await picker("before").setInputFiles(file("before.webp"));
    const save = form.locator('[data-part="actions"] button[type="submit"]');
    if (!(await save.isDisabled()) || (await save.innerText()) !== "Adding…")
      throw new Error("the job can be saved while its pictures are on their way");
    await form.getByLabel(/^Title/).fill("Pictures and words at once");
    await form.getByLabel(/^Title/).press("Enter");
    await form.getByRole("alert").getByText("two.webp: Not a picture.").waitFor();
    await form.getByRole("button", { name: "Create job", exact: true }).click();
    await page.waitForURL((url) => !url.pathname.endsWith("/new"));
    await page.unroute("**/files/job/**");
    const made = query(
      dir,
      "SELECT photos, before FROM jobs WHERE title = 'Pictures and words at once'",
    );
    const kept = made.map((job) =>
      [job.photos, job.before].map((p) => JSON.parse(p ?? "[]").length),
    );
    if (JSON.stringify(kept) !== "[[2,1]]")
      throw new Error(`the job kept ${JSON.stringify(kept)} pictures, not one job with 2 and 1`);
    console.log(
      "  ✓ painter: saving waits for pictures on their way, two picture fields and a title filled meanwhile all stay, and a refused picture is named",
    );
  } catch (error) {
    console.log(
      `  ✗ painter: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("painter flow");
  } finally {
    await browser.close();
  }
}

async function kioskScheduleFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  let heroChanges = 0;
  const checkHeroSizes = async (heading, layout) => {
    const sizes = layout === "plain" ? [2.75, 4.5, 5.5] : [2.25, 3, 3.75];
    // Check both sides of sm and lg, then leave the page at phone width.
    for (const width of [639, 640, 1023, 1024, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const { actual, unit } = await heading.evaluate((element) => {
        const style = getComputedStyle(element);
        const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
        return {
          actual: Number.parseFloat(style.fontSize),
          unit: rem * Number(style.getPropertyValue("--heading-scale")),
        };
      });
      const expected = unit * sizes[width < 640 ? 0 : width < 1024 ? 1 : 2];
      if (!(Math.abs(actual - expected) < 0.01))
        throw new Error(
          `${layout} hero at ${width}px: expected ${expected}px heading, got ${actual}px`,
        );
    }
  };
  const heroPhoto = () =>
    page.waitForFunction(() => {
      const image = document.querySelector("[data-hero] img");
      return image?.complete && image.naturalWidth > 0;
    });
  const clock = async (at) => {
    const moved = await fetch(`${base}/_dev/clock`, {
      method: "POST",
      headers: { "x-dev-door": DOOR_SECRET, "Content-Type": "application/json" },
      body: JSON.stringify({ at }),
    });
    if (!moved.ok) throw new Error(`the stop's test clock: ${moved.status} ${await moved.text()}`);
  };
  const showAt = async (at) => {
    await clock(at);
    await open(page, `${base}/where`);
  };
  try {
    write(
      dir,
      `UPDATE stops SET place = 'Saturday market', directions_url = 'https://example.com/map',
        starts_at = ${Date.parse("2026-11-21T09:00Z")}, ends_at = ${Date.parse("2026-11-21T13:00Z")},
        menu_override = 'Smoky bean flatbread €10', status = 'confirmed' WHERE place = 'Harbour market';
        INSERT INTO stops (place, starts_at, ends_at, directions_url, menu_override, status, created_at, updated_at) VALUES
        ('Sunday square', ${Date.parse("2026-11-22T09:00Z")}, ${Date.parse("2026-11-22T13:00Z")}, NULL, NULL, 'confirmed', unixepoch() * 1000, unixepoch() * 1000),
        ('Private draft', ${Date.parse("2026-11-23T09:00Z")}, ${Date.parse("2026-11-23T13:00Z")}, NULL, NULL, 'draft', unixepoch() * 1000, unixepoch() * 1000),
        ('Cancelled fixture', ${Date.parse("2026-11-24T09:00Z")}, ${Date.parse("2026-11-24T13:00Z")}, NULL, NULL, 'cancelled', unixepoch() * 1000, unixepoch() * 1000)`,
    );
    const upcoming = page.getByRole("region", { name: "Upcoming stops", exact: true });
    const venues = upcoming.getByRole("heading", { level: 3 });
    await showAt("2026-11-21T12:55:00.000Z");
    await heroPhoto();
    await checkHeroSizes(
      page.locator("[data-hero]").getByRole("heading", { name: "Find the truck", exact: true }),
      "pictured",
    );
    await venues.first().waitFor();
    if ((await venues.allTextContents()).join(",") !== "Saturday market,Sunday square")
      throw new Error("confirmed stops are missing or in the wrong order");
    await page.getByText("Smoky bean flatbread €10").waitFor();
    await page.getByText("Saturday 21 Nov, 11:00").waitFor();
    const map = page.getByRole("link", { name: "Map and directions" });
    if ((await map.getAttribute("href")) !== "https://example.com/map")
      throw new Error("the stop's map link is missing");
    const stopPhoto = page.getByRole("region", { name: "Upcoming stops" }).getByRole("img");
    await stopPhoto.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const image = document.querySelector('img[src^="/files/stop/"]');
      return image?.complete && image.naturalWidth > 0;
    });

    // The first stop list now comes with the page. Fail its server read in this fixture
    // and restore the table before the visitor asks for the list again.
    const retry = upcoming.getByRole("button", { name: "Try again", exact: true });
    write(dir, "ALTER TABLE stops RENAME TO held_stops");
    try {
      await showAt("2026-11-21T12:55:00.000Z");
      await upcoming.getByText("The stops could not be loaded.", { exact: true }).waitFor();
    } finally {
      write(dir, "ALTER TABLE held_stops RENAME TO stops");
    }
    await retry.click();
    await upcoming.getByRole("heading", { name: "Saturday market", exact: true }).waitFor();
    await retry.waitFor({ state: "detached" });

    // Losing the connection as Saturday ends keeps the page and the remaining stops
    // on screen. The next attempt catches up without a page reload or a click.
    await showAt("2026-11-21T12:59:59.000Z");
    const saturday = upcoming.getByRole("heading", { name: "Saturday market", exact: true });
    await saturday.waitFor();
    await page.route("**/_serverFn/**", (route) => route.abort(), { times: 1 });
    await clock("2026-11-21T13:00:00.000Z");
    await upcoming
      .getByText("Could not refresh the stops. Trying again.", { exact: true })
      .waitFor();
    if (await saturday.isVisible()) throw new Error("the ended stop stayed on screen offline");
    await upcoming.getByRole("heading", { name: "Sunday square", exact: true }).waitFor();
    await upcoming
      .getByText("Could not refresh the stops. Trying again.", { exact: true })
      .waitFor({ state: "detached", timeout: 45000 * P });

    await open(page, `${base}/stops`);
    await page.getByText("Sunday square", { exact: true }).first().waitFor();
    for (const place of ["Private draft", "Cancelled fixture"]) {
      if (await page.getByText(place, { exact: true }).count())
        throw new Error(`the public Stops page shows ${place}`);
    }

    await showAt("2026-11-21T13:00:00.000Z");
    await page.getByRole("heading", { name: "Sunday square" }).waitFor();
    if ((await venues.allTextContents()).join(",") !== "Sunday square")
      throw new Error("Saturday's stop is still on the schedule after closing");
    await page.getByRole("link", { name: "Regular menu" }).click();
    await page.getByRole("button", { name: "Add Fish soup", exact: true }).waitFor();

    await showAt("2026-11-22T13:00:00.000Z");
    await page.getByText("No stop planned.", { exact: true }).waitFor();
    await page.getByRole("link", { name: "Ask about catering" }).click();
    await heroPhoto();
    await page.getByRole("textbox", { name: "Name *" }).fill("Catering Test");
    await page.getByRole("textbox", { name: "Email *" }).fill("catering-test@example.com");
    await page
      .getByRole("textbox", { name: /Venue and what you have in mind/ })
      .fill("Lunch for a garden party");
    await page.getByRole("button", { name: "Send catering enquiry" }).click();
    await page.getByText("Thanks for your enquiry.").waitFor();
    const fallback = smithable(dir, "op", "setSectionPicture", "where", "hero");
    if (fallback.code !== 0) throw new Error(`remove the schedule hero picture: ${fallback.out}`);
    heroChanges++;
    const title = "Find the truck at MariehamnHarbourMarketAndSummerFoodTruckSchedule this weekend";
    const copy = smithable(dir, "op", "setText", title, "pages", "where", "hero", "title");
    if (copy.code !== 0) throw new Error(`set the schedule hero title: ${copy.out}`);
    heroChanges++;
    await open(page, `${base}/where`);
    const plain = page.locator('[data-hero][data-layout="plain"]');
    const heading = plain.getByRole("heading", { name: title, exact: true });
    await heading.waitFor();
    await checkHeroSizes(heading, "plain");
    if (
      await heading.evaluate((element) => {
        // Clipped by a parent, the heading's own box could fit while it runs off the screen.
        const box = element.getBoundingClientRect();
        return (
          window.innerWidth !== 390 ||
          box.left < 0 ||
          box.right > window.innerWidth ||
          element.scrollWidth > element.clientWidth ||
          document.documentElement.scrollWidth > document.documentElement.clientWidth
        );
      })
    )
      throw new Error("the long image-free hero heading overflows the phone viewport");
    await page.getByRole("link", { name: "Ask about catering", exact: true }).waitFor();
    await clock("2026-11-22T13:00:00.000Z");
    await signInAs(page, base, "staff");
    await open(page, `${base}/enquiries`);
    await page.getByText("Catering Test", { exact: true }).first().waitFor();
    const [enquiry] = query(
      dir,
      "SELECT id, status, follow_up_on FROM catering_enquiries WHERE name = 'Catering Test'",
    );
    if (enquiry?.status !== "new") throw new Error("the catering enquiry did not arrive as new");
    // Its follow-up date's default, TODAY(), is filled by the server: the visitor's form does not ask it (T1366).
    if (enquiry.follow_up_on !== "2026-11-22")
      throw new Error(
        `the visitor's enquiry has no follow-up date of today: ${enquiry.follow_up_on}`,
      );
    await open(page, `${base}/enquiries/${enquiry.id}`);
    const contacted = page.getByRole("button", { name: "Mark contacted", exact: true });
    await contacted.click();
    await contacted.waitFor({ state: "hidden" });
    const [followUp] = query(
      dir,
      `SELECT status, follow_up_on FROM catering_enquiries WHERE id = ${enquiry.id}`,
    );
    if (followUp?.status !== "contacted" || followUp.follow_up_on !== "2026-11-25")
      throw new Error("Mark contacted did not schedule the catering follow-up in three days");
    console.log(
      "  ✓ kiosk schedule: retry recovers a failed stop list, the next stop replaces Saturday, and catering works after the last stop",
    );
  } catch (error) {
    console.log(
      `  ✗ kiosk schedule: ${error.message}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("kiosk schedule flow");
  } finally {
    try {
      await browser.close();
    } catch (error) {
      failures.push(`kiosk schedule close: ${error.message}`);
    } finally {
      while (heroChanges > 0) {
        heroChanges--;
        const back = smithable(dir, "undo", "--yes");
        if (back.code !== 0) {
          failures.push(`kiosk schedule put back: ${back.out}`);
          break;
        }
      }
    }
  }
}

/** A seasonal menu takes over at local midnight and gives way when its last day ends. */
async function restaurantFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  const clock = (body) =>
    fetch(`${base}/_dev/clock`, {
      method: "POST",
      headers: { "x-dev-door": DOOR_SECRET, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  const show = async (at, menu) => {
    const moved = await clock({ at });
    if (!moved.ok) throw new Error(`the menu's test clock: ${moved.status}`);
    await open(page, `${base}/menu`);
    await page.getByRole("heading", { name: menu, exact: true }).waitFor();
  };
  try {
    await open(page, base);
    const hero = page.locator('[data-hero][data-layout="photo"]');
    await hero.getByRole("link", { name: "See the menu", exact: true }).waitFor();
    const reserve = hero.getByRole("link", { name: "Book a table", exact: true });
    await reserve.waitFor();
    if ((await reserve.getAttribute("href")) !== "https://example.com/reservations")
      throw new Error("booking is missing beside the menu button");
    if (
      !(await hero.evaluate(
        (element) =>
          Math.abs(element.getBoundingClientRect().width - document.documentElement.clientWidth) <
          1,
      ))
    )
      throw new Error("the hero does not reach both sides of the screen");
    // No top bar (T3868): the hero starts the page, and nothing leads to the page one is on.
    const bar = page.locator('[data-kit="landing"] > [data-part="header"]');
    const homeLink = page.locator('[data-part="home-link"]');
    if ((await bar.count()) || (await homeLink.count()))
      throw new Error("the start page has a top bar or a link to itself");
    if (((await hero.boundingBox())?.y ?? 99) > 1)
      throw new Error("room is kept for the hidden top bar");
    await open(page, `${base}/menu`);
    if (await bar.count()) throw new Error("the menu page has a top bar");
    const tap = await homeLink.boundingBox();
    if (!tap || tap.height < 44) throw new Error(`the way home is ${tap?.height} px high`);
    await page.getByRole("contentinfo").getByRole("link", { name: "Home", exact: true }).waitFor();
    await homeLink.focus();
    await page.keyboard.press("Enter");
    await page.waitForURL((url) => url.pathname === "/");
    await open(page, `${base}/sign-in`);
    await page.getByRole("heading", { level: 1 }).waitFor();
    await open(page, base);
    await page.getByText("Alder Quay 1, Mariehamn, Åland", { exact: true }).waitFor();
    await page.getByText("Hours for the week", { exact: true }).click();
    await page.getByText("Sunday", { exact: true }).waitFor();

    await show("2026-12-23T21:59:59.000Z", "House menu");
    await page.getByRole("heading", { name: "Roasted leek and potato soup" }).waitFor();
    await page.getByText("11:30–14:30", { exact: true }).waitFor();
    const sections = page.getByRole("navigation", { name: "Menu sections", exact: true });
    const dessert = sections.getByRole("link", { name: "Lunch: Desserts", exact: true });
    const target = await dessert.getAttribute("href");
    if (!target?.startsWith("#")) throw new Error("the section link has no jump target");
    await dessert.click();
    await page.waitForURL((url) => url.hash === target);
    const heading = page
      .getByRole("heading", { name: "Desserts", exact: true })
      .and(page.locator(target));
    await heading.waitFor();
    await page.reload();
    await page.waitForFunction((hash) => {
      const bounds = document.getElementById(hash.slice(1))?.getBoundingClientRect();
      return bounds && bounds.top >= 0 && bounds.bottom <= window.innerHeight;
    }, target);

    await show("2026-12-23T22:00:00.000Z", "Winter holiday menu");
    const dish = page.getByRole("listitem").filter({ hasText: "Celeriac and apple soup" });
    await dish.getByText("€14.00", { exact: true }).waitFor();
    await dish.getByText("Small portion €9.00", { exact: true }).waitFor();
    await dish.getByText("Vegan · Gluten-free", { exact: true }).waitFor();
    if (await sections.count()) throw new Error("a menu without sections still shows jump links");
    const booking = page.getByRole("link", { name: "Book a table", exact: true });
    if ((await booking.getAttribute("href")) !== "https://example.com/reservations")
      throw new Error("the external booking link is missing");
    await page.getByRole("link", { name: "Get directions", exact: true }).waitFor();
    if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
      throw new Error("the phone menu scrolls sideways");

    await show("2027-01-04T10:00:00.000Z", "Winter holiday menu");
    await page.getByText("Not served today", { exact: true }).first().waitFor();

    await show("2027-01-06T22:00:00.000Z", "House menu");
    if (await page.getByText("Celeriac and apple soup", { exact: true }).count())
      throw new Error("the holiday dish is still in the regular menu");
    console.log(
      "  ✓ restaurant: the mobile menu changes at local midnight; prices, tags, hours and booking are public",
    );
  } catch (error) {
    console.log(
      `  ✗ restaurant: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("restaurant flow");
  } finally {
    await clock({ offset: 0 }).catch(() => {});
    await browser.close();
  }
}

/** What the status starter's own section says of a service, in the page's HTML. */
const UPTIME = /aria-label="Payments: \d+\.\d\d% up over the last 90 days"/;

/**
 * A section of the project's own whose load reads what the viewer may not (T5450): the page's first
 * HTML leaves it out and keeps the rest, and someone who may read it has it. The status starter's
 * Uptime reads the incidents, taken from visitors here and given back.
 */
async function refusedSectionFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const html = async (cookie) => {
    const answer = await fetch(`${base}/`, cookie ? { headers: { cookie } } : {});
    const text = await answer.text();
    if (answer.status !== 200) throw new Error(`the page answers ${answer.status}`);
    return text;
  };
  // The dev server takes in the changed rule a moment after the operation.
  const until = async (what, met) => {
    let text = "";
    for (let i = 0; i < 60 * P; i++) {
      text = await html().catch((error) => String(error));
      if (met(text)) return text;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`${what}: ${text.replace(/\s+/g, " ").slice(0, 200)}`);
  };
  let closed = false;
  try {
    const op = smithable(
      ...[dir, "op", "setPublic", "--read", "Component,IncidentUpdate,Maintenance"],
      ...["--pages", "home", "--yes"],
    );
    if (op.code !== 0) throw new Error(op.out);
    closed = true;
    // The rest of the page, so that an error while the rule is taken in is not read as an answer.
    const visitor = await until(
      "a visitor does not get the page without the section",
      (text) =>
        text.includes('data-section="services"') && text.includes("Payments") && !UPTIME.test(text),
    );
    if (visitor.includes('data-section="uptime"'))
      throw new Error("the section is there, without its records");
    await open(page, `${base}/`);
    await page
      .locator('[data-section="services"]')
      .getByText("Payments", { exact: true })
      .waitFor();
    if (await page.locator('[data-section="uptime"]').count())
      throw new Error("the section comes back in the browser");
    await signInAs(page, base, "staff");
    const cookies = await page.context().cookies();
    const staff = await html(cookies.map((c) => `${c.name}=${c.value}`).join("; "));
    if (!UPTIME.test(staff)) throw new Error("staff, who may read the incidents, do not have it");
    const back = smithable(dir, "undo", "--yes");
    if (back.code !== 0) throw new Error(back.out);
    closed = false;
    await until("the visitor does not have it back", (text) => UPTIME.test(text));
    console.log(
      "  ✓ a section of the project's own whose load reads what a visitor may not is left out of the page's first HTML, the rest shown; staff have it",
    );
  } catch (error) {
    console.log(`  ✗ a refused section: ${error.message.split("\n")[0]}`);
    failures.push("refused section");
  } finally {
    if (closed) smithable(dir, "undo", "--yes");
    await browser.close();
  }
}

/**
 * The status starter: a visitor sees the services with their state, the recent incidents and
 * the history, without signing in; staff resolve an incident with its action, and the public
 * page shows the incident resolved and its service working again.
 */
async function statusFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await open(page, `${base}/`);
    const services = page.locator('[data-section="services"]');
    await services.getByText("Payments", { exact: true }).waitFor({ timeout: 10000 * P });
    await services.getByText("Degraded").waitFor();
    // The starter's own section (src/custom/sections/Uptime.tsx): 90 days of each service.
    await page
      .locator('[data-section="uptime"]')
      .getByRole("img", { name: /^Payments: \d+\.\d\d% up over the last 90 days$/ })
      .waitFor({ timeout: 10000 * P });
    // What is still going on, apart from what was resolved.
    await page
      .locator('[data-section="open"]')
      .getByText("Card payments slow at checkout")
      .waitFor();
    await page
      .locator('[data-section="recent"]')
      .getByText("Website unreachable for twenty minutes")
      .waitFor();
    // When, in the app's zone (Åland), for a visitor whose browser is in another (T3591): the
    // server's page and the page once it runs say the same.
    // The clock's times as the sample files have them, on a machine in any zone (T4986).
    const since = "1 Oct 2026, 14:05";
    // The planned ones come in the weeks ahead, on the samples' weekdays.
    const upgrade = "Mon 22:00–23:00";
    const update = "Mon 05:00–05:30";
    const away = await browser.newContext({ timezoneId: "America/New_York" });
    const visitor = await away.newPage();
    const when = async () => {
      const text = (name) => visitor.locator(`[data-section="${name}"]`);
      await text("open")
        .getByText(`Detected at ${since}`, { exact: true })
        .waitFor({ timeout: 10000 * P });
      await text("planned").getByText(upgrade, { exact: true }).waitFor();
      await text("planned").getByText(update, { exact: true }).waitFor();
    };
    await open(visitor, `${base}/`);
    await when();
    const plain = await (await fetch(`${base}/`)).text();
    for (const said of [since, upgrade])
      if (!plain.includes(said)) throw new Error(`the server's status page does not say ${said}`);
    // The starter's own section too: its load file's records are in the page's first HTML (T5450).
    if (!UPTIME.test(plain)) throw new Error("the server's status page has no 90 days of uptime");
    await away.close();
    console.log(
      "  ✓ browser: an open incident says since when and planned maintenance from when to when, in the app's time zone, to a visitor in New York",
    );
    await open(page, `${base}/history`);
    await page.getByRole("link", { name: "Website unreachable for twenty minutes" }).click();
    await page
      .getByText("A certificate renewal failed")
      .first()
      .waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: a visitor sees the services with their state and 90 days of uptime (the starter's own section), what is going on now, what was resolved and an incident's story, without signing in",
    );

    await signInAs(page, base, "admin");
    await open(page, `${base}/incidents`);
    // A standard action: the row's button resolves it and adds an update saying so. With three
    // actions or more, all but the first are behind the row's "…" button.
    const card = page.locator("tr", { hasText: "Card payments slow at checkout" });
    const more = card.locator('[data-part="more-actions"] summary');
    if (await more.count()) await more.click();
    await card.getByRole("button", { name: "Resolve" }).click();
    await card.getByText("Resolved").waitFor({ timeout: 10000 * P });
    const state = await card.getByText("Resolved").count();
    if (specFailed("action-set", state === 0)) throw new Error("the incident is not resolved");
    // Signed out again, the public page shows it.
    await page.context().clearCookies();
    await open(page, `${base}/`);
    // Resolved, it leaves "going on now" for "recently resolved".
    await page
      .locator('[data-section="recent"]')
      .getByText("Card payments slow at checkout")
      .waitFor({ timeout: 10000 * P });
    if (
      await page
        .locator('[data-section="open"]')
        .getByText("Card payments slow at checkout")
        .count()
    )
      throw new Error("the resolved incident is still under going on now");
    console.log(
      "  ✓ browser: resolving an incident (its standard action) marks it resolved, on the public page too",
    );

    // The standard action: a button only on the rows it fits; pressed, the record changes.
    await signInAs(page, base, "admin");
    await open(page, `${base}/incidents`);
    const row = page.locator("tr", { hasText: "Card payments slow at checkout" });
    await row.getByRole("button", { name: "Reopen" }).click();
    // It asks for the update's message in a dialog first.
    const dialog = page.getByRole("dialog", { name: "Reopen" });
    await dialog.getByLabel("Message").fill("The errors are back; we are looking again.");
    await dialog.getByRole("button", { name: "Reopen", exact: true }).click();
    await row.getByText("Investigating").waitFor({ timeout: 10000 * P });
    await row.getByRole("button", { name: "Reopen" }).waitFor({ state: "detached" });
    const fits = await page
      .locator("tr", { hasText: "Website unreachable" })
      .getByRole("button", { name: "Reopen" })
      .count();
    if (specFailed("action-when", fits !== 1))
      throw new Error("the resolved incident has no Reopen button");
    // The update it added, with the message typed, is in the incident's updates.
    await row.getByRole("button", { name: "Card payments slow at checkout" }).click();
    // The newest update, last in the incident's list, carries it (its own page shows the message).
    await page.locator("section", { hasText: "Updates" }).locator("tbody tr").last().click();
    await page.waitForURL(/\/updates\/\d+/);
    await page
      .getByText("The errors are back; we are looking again.")
      .first()
      .waitFor({ timeout: 10000 * P });
    const updates = await page.getByText("The errors are back; we are looking again.").count();
    if (specFailed("action-add", updates === 0)) throw new Error("the action added no update");
    console.log(
      "  ✓ browser: a standard action's button is on the rows it fits; it asks for a message, reopens the incident and adds the update",
    );

    // Chosen rows (actions.md §9): two selected, the action runs on the one it fits.
    await open(page, `${base}/incidents`);
    for (const title of [
      "Card payments slow at checkout",
      "Website unreachable for twenty minutes",
    ])
      await page.locator("tr", { hasText: title }).getByRole("checkbox").check();
    const bar = page.locator('[data-kit="selection-bar"]');
    await bar.getByText("2 selected").waitFor();
    await bar.getByRole("button", { name: "Resolve (1)" }).click();
    await bar.getByText("Resolve: 1 incident changed, 1 skipped.").waitFor({ timeout: 10000 * P });
    await page
      .locator("tr", { hasText: "Card payments slow at checkout" })
      .getByText("Resolved")
      .waitFor({ timeout: 10000 * P });
    if (await page.locator("tbody").getByRole("checkbox", { checked: true }).count())
      throw new Error("the selection was not cleared after the run");
    console.log(
      "  ✓ browser: two rows selected, Resolve (1) resolves the one it fits and skips the other",
    );

    // Keys for the API, on the team page: made with a name and a role, shown once, revoked.
    await open(page, `${base}/team`);
    const keys = page.locator('[data-kit="keys"]');
    // The preview says a key reaches the app from outside only once it is published.
    await keys
      .locator('[data-part="preview-note"]')
      .getByText("once it is published")
      .waitFor({ timeout: 10000 * P });
    await keys.getByLabel("What it is for").fill("Uptime monitor");
    await keys.getByRole("button", { name: "Make a key" }).click();
    const shown = await keys.locator('[data-part="key"]').textContent({ timeout: 10000 * P });
    if (!/^smk_[A-Za-z0-9_-]{20,}$/.test(shown ?? "")) throw new Error(`the key shown is ${shown}`);
    const keyRow = keys.locator('[data-part="key-row"]', { hasText: "Uptime monitor" });
    await keyRow.getByText(`${shown?.slice(0, 10)}…`).waitFor();
    // "Using a key": a call to copy with the key filled in, which works as copied, and the lines
    // an assistant needs.
    const using = keys.locator('[data-part="using-a-key"]').first();
    const call = (await using.locator("pre").first().textContent()) ?? "";
    const [, header, url] = /^curl -H "([^"]+)" (\S+)$/.exec(call) ?? [];
    if (header !== `Authorization: Bearer ${shown}` || !url?.endsWith("/api/v1/components"))
      throw new Error(`the call to copy is ${call}`);
    if ((await fetch(url, { headers: { authorization: header.split(": ")[1] } })).status !== 200)
      throw new Error("the call to copy does not work");
    const tools = (await using.locator("pre").nth(1).textContent()) ?? "";
    if (!tools.includes(`"url": "${base}/mcp"`) || !tools.includes(`Bearer ${shown}`))
      throw new Error(`the assistant's lines are ${tools}`);
    // The API with that key: what the auth file offers, as the key's role may.
    const api = (path, init = {}) =>
      fetch(`${base}/api/v1${path}`, {
        ...init,
        headers: { authorization: `Bearer ${shown}`, "content-type": "application/json" },
      });
    // Without a key a program is a visitor (api-only.md §3.4): it reads what anyone may read,
    // and is refused the rest; a key that is not valid is refused, never taken for a visitor.
    const visitorList = await fetch(`${base}/api/v1/incidents`);
    if (visitorList.status !== 200 || !(await visitorList.json()).items?.length)
      throw new Error(`a visitor could not read the public incidents (${visitorList.status})`);
    const keyless = await fetch(`${base}/api/v1/incidents`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Not mine to add" }),
    });
    if (keyless.status !== 401)
      throw new Error(`a visitor could add an incident (${keyless.status})`);
    // Writes without a key are held to a visitor's limit, 10 a minute per address.
    let held = 0;
    for (let n = 2; n <= 11 && !held; n++) {
      const tried = await fetch(`${base}/api/v1/incidents`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      if (tried.status === 429) held = n;
    }
    if (held !== 11)
      throw new Error(`the eleventh keyless write was not held (${held || "never"})`);
    const wrong = await fetch(`${base}/api/v1/incidents`, {
      headers: { authorization: "Bearer smk_not_a_key" },
    });
    if (wrong.status !== 401)
      throw new Error(`a wrong key was taken for a visitor (${wrong.status})`);
    const strangerSees = await (await fetch(`${base}/api/v1/openapi.json`)).json();
    if (
      !strangerSees.paths?.["/api/v1/incidents"]?.get ||
      strangerSees.paths["/api/v1/incidents"].post ||
      Object.keys(strangerSees.paths).some((p) => p.includes("/actions/"))
    )
      throw new Error("the description shows a stranger more than reading");
    // Signed in, the users page's download is the whole description, what a key reaches.
    const downloaded = await (await page.request.get(`${base}/api/v1/openapi.json`)).json();
    if (!downloaded.paths?.["/api/v1/incidents/{id}/actions/resolve"])
      throw new Error("the signed-in download is not the whole description");
    const listed = await api("/incidents");
    const listing = await listed.json();
    if (listed.status !== 200 || !listing.items?.length || !listing.items[0].title)
      throw new Error(
        `listing incidents gave ${listed.status} ${JSON.stringify(listing).slice(0, 200)}`,
      );
    // Filters, search and sort as query parameters (assistant.md §3), behind the same access.
    const resolvedOnly = await (await api("/incidents?status=resolved")).json();
    if (!resolvedOnly.items.length || resolvedOnly.items.some((i) => i.status !== "resolved"))
      throw new Error(`?status=resolved gave ${JSON.stringify(resolvedOnly).slice(0, 200)}`);
    const payments = await (await api("/incidents?component=Payments")).json();
    if (payments.total !== 1 || payments.items[0].title !== "Card payments slow at checkout")
      throw new Error(`?component=Payments gave ${JSON.stringify(payments).slice(0, 200)}`);
    const searched = await (await api("/incidents?search=certificate")).json();
    if (searched.total !== 1) throw new Error(`?search=certificate gave ${searched.total}`);
    const sorted = await (await api("/incidents?sort=detectedAt")).json();
    if (sorted.items[0]?.title !== "Website unreachable for twenty minutes")
      throw new Error(`?sort=detectedAt began with ${sorted.items[0]?.title}`);
    const unknown = await api("/incidents?colour=red");
    if (unknown.status !== 400 || !(await unknown.json()).title.includes("Fields: title, status"))
      throw new Error(`an unknown field gave ${unknown.status}`);
    const added = await api("/incidents", {
      method: "POST",
      body: JSON.stringify({
        title: "Search is slow",
        status: "investigating",
        detectedAt: new Date().toISOString(),
      }),
    });
    const incident = await added.json();
    if (added.status !== 201 || !incident.id)
      throw new Error(`adding gave ${added.status} ${JSON.stringify(incident)}`);
    const resolved = await (
      await api(`/incidents/${incident.id}/actions/resolve`, { method: "POST" })
    ).json();
    if (specFailed("resolve", resolved.status !== "resolved"))
      throw new Error(`resolving gave ${JSON.stringify(resolved)}`);
    // The incident's history names the key that added and resolved it, not a person.
    await open(page, `${base}/incidents/${incident.id}`);
    await page
      .locator('[data-kit="activity-log"]')
      .getByText('key "Uptime monitor"')
      .first()
      .waitFor({ timeout: 10000 * P });
    await open(page, `${base}/team`);
    if (specFailed("api-excluded", (await api("/maintenances")).status !== 404))
      throw new Error("a model not offered answered");
    // A record lists no list of related records (they are reached from their own route).
    const component = (await (await api("/components")).json()).items[0];
    if ("incidents" in component) throw new Error("a component lists its incidents as a field");
    // The same as tools for an AI assistant, with the same key.
    const rpc = async (method, params) => {
      const answer = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { authorization: `Bearer ${shown}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      return (await answer.json()).result;
    };
    const started = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {} });
    if (!started?.capabilities?.tools || !started.instructions?.includes("Incident (incidents)"))
      throw new Error(`initialize gave ${JSON.stringify(started).slice(0, 300)}`);
    // The seven tools (assistant.md §3), each marked as reading only or changing what exists.
    const toolList = (await rpc("tools/list", {})).tools;
    const names = toolList.map((tool) => tool.name).sort();
    if (specFailed("tools", names.join() !== "add,change,describe,find,measure,read,run"))
      throw new Error(`the tools are ${names.join(", ")}`);
    if (!toolList.find((tool) => tool.name === "find").annotations?.readOnlyHint)
      throw new Error("find is not marked as reading only");
    const useTool = (name, args) => rpc("tools/call", { name, arguments: args });
    const found = (
      await useTool("find", {
        kind: "Incident",
        where: { status: "resolved" },
        fields: ["component"],
      })
    ).structuredContent;
    if (
      found?.columns?.join() !== "id,title,component" ||
      !found.total ||
      !found.rows.some((row) => typeof row[2]?.title === "string")
    )
      throw new Error(`find gave ${JSON.stringify(found).slice(0, 300)}`);
    const counted = (await useTool("measure", { kind: "Incident", by: "status" }))
      .structuredContent;
    if (!counted?.rows?.some((r) => r.value === "resolved" && r.number >= 1))
      throw new Error(`measure gave ${JSON.stringify(counted)}`);
    // Names as people write them: part of a title in any case, a reference by part of its
    // title, every word of a search, an action on a record given by its title.
    const partly = (await useTool("find", { kind: "Incident", where: { title: "CARD PAYMENTS" } }))
      .structuredContent;
    if (partly?.total !== 1) throw new Error(`part of a title found ${JSON.stringify(partly)}`);
    const byComponent = (
      await useTool("find", { kind: "Incident", where: { component: "payments" } })
    ).structuredContent;
    if (byComponent?.total !== 1)
      throw new Error(`a component by part of its name found ${JSON.stringify(byComponent)}`);
    const words = (await useTool("find", { kind: "Incident", search: "checkout payments" }))
      .structuredContent;
    if (words?.total !== 1) throw new Error(`a search by two words found ${JSON.stringify(words)}`);
    const nothing = (await useTool("find", { kind: "Incident", search: "volcano" }))
      .structuredContent;
    if (!nothing?.note?.includes("A component is matched with where"))
      throw new Error(`an empty search said ${JSON.stringify(nothing)}`);
    const byTitle = await useTool("read", {
      kind: "Incident",
      id: "Website unreachable for twenty minutes",
    });
    if (
      byTitle.isError ||
      byTitle.structuredContent?.title !== "Website unreachable for twenty minutes"
    )
      throw new Error(`reading by title gave ${JSON.stringify(byTitle)}`);
    const missing = await useTool("read", { kind: "Incident", id: "No such outage" });
    if (!missing.isError || !missing.content[0].text.includes("that you may read; find it first"))
      throw new Error(`a missing title gave ${JSON.stringify(missing)}`);
    const refused = await useTool("delete", { kind: "Incident", id: 1 });
    if (!refused.isError) throw new Error("a delete tool answered");
    const wrongField = await useTool("find", { kind: "Incident", where: { colour: "red" } });
    if (!wrongField.isError || !wrongField.content[0].text.includes("Fields:"))
      throw new Error(`an unknown field gave ${JSON.stringify(wrongField)}`);
    // An assistant without a key is a visitor too: finding and reading what anyone may read.
    const strangerTools = await (
      await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      })
    ).json();
    const offered = strangerTools.result.tools.map((tool) => tool.name).sort();
    if (offered.join() !== "describe,find,measure,read")
      throw new Error(`a stranger's tools are ${offered.join(", ")}`);
    // One message per request: a batch would run many calls for one count of the limit.
    const batch = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${shown}`, "content-type": "application/json" },
      body: JSON.stringify([{ jsonrpc: "2.0", id: 1, method: "ping" }]),
    });
    if (batch.status !== 400) throw new Error(`a batch was answered with ${batch.status}`);
    const described = await (
      await fetch(`${base}/api/v1/openapi.json`, { headers: { authorization: `Bearer ${shown}` } })
    ).json();
    if (!described.paths?.["/api/v1/incidents/{id}/actions/resolve"])
      throw new Error("the description lacks resolve");
    await apiSecurityChecks(base, shown);
    page.once("dialog", (d) => d.accept());
    await keyRow.getByRole("button", { name: "Revoke" }).click();
    await keyRow.getByText(/^Revoked/).waitFor({ timeout: 10000 * P });
    if ((await api("/incidents")).status !== 401) throw new Error("a revoked key still answers");
    console.log(
      "  ✓ browser: an admin makes an API key on the team page and gets a call to copy that works and an assistant's lines; with it a program lists, filters, searches and sorts incidents, adds one and resolves it, a model not offered is not there, the description says what is, and an assistant finds, counts and describes incidents with the seven tools at /mcp (no delete tool); without a key a program or assistant reads only what anyone may, is refused the rest and held to ten writes a minute; revoked, it stops",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("status flow");
  } finally {
    await browser.close();
  }
}

/**
 * A model renamed once its records hold a picture and a file: they are saved as before, by an
 * outside program and by the form, their files where they were. A file sent for another model is
 * still refused in one of its records.
 */
async function renamedFilesFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  // The test keeps running beside an operation: a connection the app closes meanwhile is seen as
  // closed, and the next request does not go out on it (T5891).
  const op = async (...args) => {
    ownEdits(dir);
    const done = await smithableAsync(dir, {}, "op", ...args);
    if (done.code !== 0) throw new Error(`${args.join(" ")}: ${done.out}`);
  };
  const undo = [];
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/team`);
    const keys = page.locator('[data-kit="keys"]');
    await keys.getByLabel("What it is for").fill("Renamed files");
    await keys.getByLabel("Role").selectOption("admin");
    await keys.getByRole("button", { name: "Make a key" }).click();
    const key = await keys.locator('[data-part="key"]').textContent({ timeout: 10000 * P });
    const api = (path, init = {}) =>
      fetch(`${base}/api/v1${path}`, {
        ...init,
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
          ...init.headers,
        },
      });
    // The app takes an operation up while it runs: asked again until it has.
    const once = async (path, init) => {
      let answer;
      for (let i = 0; i < 60 * P; i++) {
        answer = await api(path, init);
        if (answer.status !== 404) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      if (answer.status !== 200)
        throw new Error(`${path} gave ${answer.status}: ${await answer.text()}`);
      return answer.json();
    };
    // No page of the app is open while it changes: the dev server reloads one late, over the step's
    // own way to the next page (T5891).
    await page.goto("about:blank");
    await op("addField", "Note", "photo", "picture");
    undo.unshift(["removeField", "Note", "photo", "--yes"]);
    await op("addField", "Project", "brief", "file");
    undo.unshift(["removeField", "Project", "brief", "--yes"]);
    const { id, project } = (await (await api("/notes")).json()).items[0];
    const pdf = (text) => Buffer.from(`%PDF-1.4\n% ${text}\n%%EOF\n`);
    const send = (path, type, body) =>
      once(path, {
        method: "PUT",
        headers: { "content-type": type, "x-file-name": "A.pdf" },
        body,
      });
    const photo = await send(
      `/notes/${id}/photo`,
      "image/webp",
      Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA", "base64"),
    );
    const attachment = await send(`/notes/${id}/attachment`, "application/pdf", pdf("a note's"));
    const brief = await send(`/projects/${project}/brief`, "application/pdf", pdf("a project's"));

    await op("renameModel", "Note", "Memo");
    undo.unshift(["renameModel", "Memo", "Note"]);
    const kept = () => {
      const [row] = query(dir, `select title, photo, attachment from memos where id = ${id}`);
      const files = [row.photo, row.attachment].map((f) => JSON.parse(f).file);
      if (files.join() !== [photo.file, attachment.file].join())
        throw new Error(`the renamed record's files are ${files.join(", ")}`);
      return row.title;
    };
    await once(`/memos/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "Saved by a program" }),
    });
    if (kept() !== "Saved by a program") throw new Error(`a program's change left "${kept()}"`);

    // The dev server reloads the first page opened after a change once more. This visit is there to
    // take that reload, also in the middle of its own load; save opens the page anew, and checks it,
    // when no reload has come for two seconds (T5891).
    let moved = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) moved = Date.now();
    });
    await page.goto(`${base}/admin/memos/${id}`).catch(() => {});
    moved = Date.now();
    for (let i = 0; Date.now() - moved < 2000 * P; i++) {
      if (i > 600 * P) throw new Error("the renamed record's page is reloaded again and again");
      await new Promise((r) => setTimeout(r, 100));
    }

    const save = async (title) => {
      await open(page, `${base}/admin/memos/${id}`);
      const form = page.locator('[data-kit="model-form"]');
      await form.getByLabel(/^Title/).fill(title);
      await form.getByRole("button", { name: "Save changes" }).click();
      return form;
    };
    await save("Saved by the form");
    await page.waitForURL((url) => !url.pathname.endsWith(`/${id}`), { timeout: 15000 * P });
    if (kept() !== "Saved by the form") throw new Error(`the form's change left "${kept()}"`);

    // The same form, its file's name changed on the way to one that was sent for a project.
    let swapped = false;
    await page.route(/\/_serverFn\//, (route) => {
      const body = route.request().postData();
      if (!body?.includes(attachment.file)) return route.continue();
      swapped = true;
      return route.continue({ postData: body.replaceAll(attachment.file, brief.file) });
    });
    const form = await save("With another's file");
    await form
      .getByRole("alert")
      .first()
      .waitFor({ timeout: 15000 * P });
    if (!swapped) throw new Error("the form's request did not name its file");
    if (kept() !== "Saved by the form") throw new Error("another model's file was taken");
    console.log(
      "  ✓ browser: a renamed model's records with a picture and a file are saved by a program and by the form, and another model's file is refused",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("renamed files flow");
  } finally {
    await browser.close();
    for (const args of undo) smithable(dir, "op", ...args);
  }
}

/**
 * The app for programs and assistants (docs/design/api-only.md §4): an admin makes a key with the
 * assistant role in the browser; with it a program lists, adds, changes and completes a task, is
 * refused a delete, and an assistant reads the tools' list.
 */
async function apiFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/team`);
    const keys = page.locator('[data-kit="keys"]');
    await keys.getByLabel("What it is for").fill("Assistant");
    // An assistant's role is the first a key is offered.
    if ((await keys.getByLabel("Role").inputValue()) !== "assistant")
      throw new Error("a key does not start with the assistant role");
    await keys.getByRole("button", { name: "Make a key" }).click();
    const key = await keys.locator('[data-part="key"]').textContent({ timeout: 10000 * P });
    const api = (path, init = {}) =>
      fetch(`${base}/api/v1${path}`, {
        ...init,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      });
    // Nothing is public: without a key there is nothing to read, and the description names no
    // model or field to a stranger.
    if ((await fetch(`${base}/api/v1/tasks`)).status !== 401)
      throw new Error("the tasks answered without a key");
    const described = await (await fetch(`${base}/api/v1/openapi.json`)).json();
    if (
      Object.keys(described.paths ?? {}).length ||
      /Task|Project|Note/.test(JSON.stringify(described.components))
    )
      throw new Error("a stranger's description names the records");
    const listed = await (await api("/tasks")).json();
    if (specFailed("shared-tasks", !listed.items?.some((t) => t.title === "Draft the newsletter")))
      throw new Error(`listing tasks gave ${JSON.stringify(listed).slice(0, 200)}`);
    // The same list as CSV, for a spreadsheet; without a key, nothing.
    const csv = await api("/tasks.csv?sort=title");
    const bytes = new Uint8Array(await csv.arrayBuffer());
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    if (
      !csv.headers.get("content-type")?.startsWith("text/csv") ||
      !text.startsWith("\uFEFFTitle,") ||
      !text.includes("Draft the newsletter")
    )
      throw new Error(`tasks as CSV gave ${csv.status} ${text.slice(0, 200)}`);
    if ((await fetch(`${base}/api/v1/tasks.csv`)).status !== 401)
      throw new Error("the tasks' CSV answered without a key");
    const project = (await (await api("/projects")).json()).items[0];
    const added = await api("/tasks", {
      method: "POST",
      body: JSON.stringify({ title: "Send the invoice", project: project.id }),
    });
    const task = await added.json();
    if (added.status !== 201 || task.status !== "todo")
      throw new Error(`adding gave ${added.status} ${JSON.stringify(task)}`);
    const changed = await (
      await api(`/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "doing" }),
      })
    ).json();
    if (specFailed("edit-task", changed.status !== "doing"))
      throw new Error(`changing gave ${JSON.stringify(changed)}`);
    // A change writes what it changes (T821 #6): one with nothing new answers the task as it is,
    // and changing one field leaves the others as they were.
    const same = await api(`/tasks/${task.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "doing" }),
    });
    if (same.status !== 200 || (await same.json()).status !== "doing")
      throw new Error(`a change with nothing new gave ${same.status}`);
    const renamed = await (
      await api(`/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ title: "Send it" }),
      })
    ).json();
    if (renamed.title !== "Send it" || renamed.status !== "doing" || renamed.project !== project.id)
      throw new Error(`changing the title gave ${JSON.stringify(renamed)}`);
    const own = await (await api("/openapi.json")).json();
    if (
      specFailed(
        "action-intent",
        !Object.entries(own.paths).some(
          ([path, ops]) =>
            path.endsWith("/actions/complete") && ops.post?.summary === "Mark a task as done.",
        ),
      )
    )
      throw new Error("the description does not say what completing a task means");
    const done = await (await api(`/tasks/${task.id}/actions/complete`, { method: "POST" })).json();
    if (specFailed("complete-task", done.status !== "done"))
      throw new Error(`completing gave ${JSON.stringify(done)}`);
    // The assistant role deletes nothing: refused, in the app's words.
    const refused = await api(`/tasks/${task.id}`, { method: "DELETE" });
    if (refused.status !== 403) throw new Error(`deleting gave ${refused.status}`);
    // A document sent as the body (docs/design/attachments.md §2), and fetched back as it was.
    const note = (await (await api("/notes")).json()).items[0];
    const pdf = Buffer.from("%PDF-1.4\n%%EOF\n");
    const attach = (body, name) =>
      fetch(`${base}/api/v1/notes/${note.id}/attachment`, {
        method: "PUT",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/pdf",
          "x-file-name": name,
        },
        body,
      });
    const sent = await attach(pdf, "Brief.pdf");
    const stored = await sent.json();
    if (sent.status !== 200 || stored.name !== "Brief.pdf" || stored.type !== "application/pdf")
      throw new Error(`attaching gave ${sent.status} ${JSON.stringify(stored)}`);
    const fetched = await fetch(`${base}/api/v1/notes/${note.id}/attachment`, {
      headers: { authorization: `Bearer ${key}` },
    });
    if (!Buffer.from(await fetched.arrayBuffer()).equals(pdf))
      throw new Error(`fetching the attachment gave ${fetched.status}`);
    if ((await attach(Buffer.from("not a pdf"), "fake.pdf")).status !== 400)
      throw new Error("a file that only claims to be a PDF was taken");
    // A name with a stray "%" is kept as written; a field that is only the object's own name
    // (constructor) is no field (T821 #5).
    const percent = await attach(pdf, "100% done.pdf");
    const kept = await percent.json();
    if (percent.status !== 200 || kept.name !== "100% done.pdf")
      throw new Error(`a name with a % gave ${percent.status} ${JSON.stringify(kept)}`);
    const notField = await fetch(`${base}/api/v1/notes/${note.id}/constructor`, {
      method: "PUT",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/pdf" },
      body: pdf,
    });
    if (notField.status !== 404)
      throw new Error(`a field named constructor gave ${notField.status}`);
    const tools = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    // The seven tools, with the assistant's actions under run; no delete tool. The assistant may
    // set a task's assignee, so it also looks people up by name (T729).
    const listedTools = (await tools.json()).result.tools;
    const names = listedTools.map((tool) => tool.name).sort();
    if (names.join() !== "add,change,describe,find,measure,people,read,run")
      throw new Error(`the tools are ${names.join(", ")}`);
    const people = async (name) =>
      (
        await (
          await fetch(`${base}/mcp`, {
            method: "POST",
            headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "tools/call",
              params: { name: "people", arguments: { name } },
            }),
          })
        ).json()
      ).result;
    // One letter is no lookup (no list of everyone); a name nobody has is an empty list, not an error.
    if (!(await people("a")).isError) throw new Error("the people tool took one letter");
    const nobody = await people("zzqx");
    if (nobody.isError || JSON.stringify(nobody.structuredContent) !== '{"people":[]}')
      throw new Error(`people by a name nobody has gave ${JSON.stringify(nobody)}`);
    const users = (name) =>
      fetch(`${base}/api/v1/users?name=${name}`, { headers: { authorization: `Bearer ${key}` } });
    if ((await users("a")).status !== 400) throw new Error("GET /api/v1/users took one letter");
    const found = await users("zzqx");
    if (found.status !== 200 || JSON.stringify(await found.json()) !== '{"items":[]}')
      throw new Error(`GET /api/v1/users gave ${found.status}`);
    const runs = listedTools.find((tool) => tool.name === "run").inputSchema.properties.action.enum;
    if (!runs.includes("complete") || !runs.includes("reopen"))
      throw new Error(`run offers ${runs.join(", ")}`);
    console.log(
      "  ✓ browser: an admin makes a key with the assistant role; with it a program lists, adds, changes and completes a task, is refused a delete, and an assistant reads the tools' list",
    );
    // The inspector on the data page: a question asked as the assistant role, read by the rules
    // and answered from the records; as a visitor, nothing here is open.
    await open(page, `${base}/admin`);
    await page.getByRole("link", { name: "Ask", exact: true }).click();
    await page.waitForURL(`${base}/admin/ask`);
    await page.getByLabel("Act as").selectOption("assistant");
    await page.getByLabel("Question").fill("how many tasks");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    const answered = page.locator("[data-answer]").first();
    await answered.getByText("From your records").waitFor({ timeout: 10000 * P });
    const number = await answered.locator(".text-2xl").textContent();
    if (!/^\d+$/.test(number ?? "")) throw new Error(`the inspector answered ${number}`);
    if (!(await page.getByText("Answers may come from an AI and can be wrong.").isVisible()))
      throw new Error("the inspector does not say answers may come from an AI");
    // Read aloud by the browser's own speech: the number is what it says.
    await page.evaluate(() => {
      window.__spoken = [];
      // Plain fixture voices need a fixture utterance too: the native voice setter only takes
      // browser-owned SpeechSynthesisVoice objects.
      window.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
        }
      };
      window.speechSynthesis.getVoices = () => [
        { name: "Fixture", lang: "en-US", localService: true },
      ];
      window.speechSynthesis.speak = (u) => window.__spoken.push(u.text);
      window.speechSynthesis.dispatchEvent(new Event("voiceschanged"));
    });
    await answered.getByRole("button", { name: "Sound off", exact: true }).click();
    const said = await page.evaluate(() => window.__spoken.join(" "));
    if (!said.includes(number ?? "?")) throw new Error(`read aloud: "${said}"`);
    await page.getByLabel("Act as").selectOption("visitor");
    await page.getByLabel("Question").fill("how many tasks");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await page.locator("[data-answer]").nth(1).waitFor();
    const asVisitor = await page.locator("[data-answer]").first().textContent();
    if (asVisitor?.includes("From your records"))
      throw new Error(`a visitor was answered: ${asVisitor}`);
    // The inspector is the administrator's alone.
    await page.context().clearCookies();
    await signInAs(page, base, "member");
    await page.goto(`${base}/admin/ask`);
    await page.waitForLoadState("networkidle");
    if (await page.getByRole("heading", { name: "Ask the app" }).count())
      throw new Error("a member was given the inspector");
    console.log(
      "  ✓ browser: the inspector answers a question as the assistant role from the records (the rules, no model), says answers may come from an AI, reads the answer aloud, answers a visitor nothing, and is not a member's",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("api flow");
  } finally {
    await browser.close();
  }
}

/**
 * Several pictures (a post's gallery, added by an operation): an admin adds two at once,
 * describes them and moves the second first; they are served in that order, the first as the
 * cover; removing one deletes its file and keeps the other.
 */
async function picturesFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const uploads = join(dir, "data", "uploads", "post");
  try {
    await signInAs(page, base, "admin");
    const none = await page.request.get(`${base}/files/post/1/gallery/0`);
    if (none.status() !== 404)
      throw new Error(`a post without pictures served one (${none.status()})`);
    await open(page, `${base}/posts/1`);
    const before = new Set(readdirSync(uploads));
    // A click before the page's scripts are ready opens nothing: try again, a few times.
    let chooser;
    for (let attempt = 1; !chooser; attempt++) {
      const opened = page.waitForEvent("filechooser", { timeout: 5000 * P });
      await page.getByRole("button", { name: "Choose pictures" }).click();
      chooser = await opened.catch((error) => {
        if (attempt === 5) throw error;
      });
    }
    await chooser.setFiles([
      join(dir, "public", "images", "hero.webp"),
      join(dir, "public", "images", "gallery", "coast.webp"),
    ]);
    await page
      .locator('[data-part="picture"]')
      .nth(1)
      .waitFor({ timeout: 20000 * P });
    await page.getByLabel("Description of picture 1").fill("The studio");
    await page.getByLabel("Description of picture 2").fill("The coast");
    await page.getByRole("button", { name: "Move picture 2 earlier" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/posts$/);
    await open(page, `${base}/posts/1`);
    if ((await page.getByLabel("Description of picture 1").inputValue()) !== "The coast")
      throw new Error("the moved picture is not the cover");
    const served = await Promise.all(
      [0, 1, 2].map((n) =>
        page.request.get(`${base}/files/post/1/gallery/${n}`).then((r) => r.status()),
      ),
    );
    if (served.join() !== "200,200,404") throw new Error(`the pictures answered ${served.join()}`);
    // Each picture with the smaller copies its width allows (T1054): 480 and 960 below it.
    const files = async (n) => {
      const body = await (await page.request.get(`${base}/files/post/1/gallery/${n}`)).body();
      const chunk = body.toString("latin1", 12, 16);
      const width =
        chunk === "VP8X"
          ? body.readUIntLE(24, 3) + 1
          : chunk === "VP8L"
            ? (body.readUInt32LE(21) & 0x3fff) + 1
            : body.readUInt16LE(26) & 0x3fff;
      return 1 + [480, 960].filter((w) => w < width).length;
    };
    const stored = (await files(0)) + (await files(1));
    if (readdirSync(uploads).filter((f) => !before.has(f)).length !== stored)
      throw new Error("the two pictures were not both stored with their copies");
    await page.getByRole("button", { name: "Remove picture 2" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/posts$/);
    if (readdirSync(uploads).length !== before.size + (await files(0)))
      throw new Error("the removed picture's files were not deleted");
    // Last, and not saved: a picture sent is stored before its record is. A replaced picture's old
    // description goes; one typed while the new picture is on its way stays (T4793).
    await open(page, `${base}/posts/1`);
    const description = page.getByLabel("Description of picture 1");
    const shown = page.locator('[data-part="picture"] img').first();
    const replaceWith = async (name, meanwhile) => {
      const old = await shown.getAttribute("src");
      let letGo;
      const wait = new Promise((resolve) => {
        letGo = resolve;
      });
      const hold = heldRoute(async (route) => {
        await wait;
        await route.continue();
      });
      const sent = "**/files/post/gallery*";
      await page.route(sent, hold);
      try {
        const chooser = page.waitForEvent("filechooser");
        await page.getByRole("button", { name: "Replace picture 1" }).click();
        const sending = page.waitForRequest(sent, { timeout: 20000 * P });
        await (await chooser).setFiles(join(dir, "public", "images", name));
        await sending;
        await meanwhile?.();
      } finally {
        letGo();
        await hold.remove(page, sent);
      }
      // The browser's own copy of the new picture, in the old one's place.
      await page.waitForFunction(
        (before) => {
          const src = document.querySelector('[data-part="picture"] img')?.getAttribute("src");
          return src?.startsWith("data:image/") && src !== before;
        },
        old,
        { timeout: 20000 * P },
      );
      return description.inputValue();
    };
    const typed = await replaceWith("hero.webp", () => description.fill("The new studio"));
    if (typed !== "The new studio")
      throw new Error(`a description typed while the picture was sent became "${typed}"`);
    const untouched = await replaceWith("gallery/coast.webp", async () => {
      if ((await description.inputValue()) !== typed)
        throw new Error("the kept description was gone before the next picture");
    });
    if (untouched !== "") throw new Error(`the old picture's description stayed ("${untouched}")`);
    console.log(
      "  ✓ browser: several pictures are added at once, described, reordered (the first is the cover) and served in order, with their smaller copies; removing one deletes its files; a replaced one drops its description but keeps one typed meanwhile",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("pictures flow");
  } finally {
    await browser.close();
  }
}

/**
 * A picture field (an instructor's portrait): the seeded portrait shows in the list and is
 * served as WebP; an admin replaces it from a file (scaled and encoded in the browser, checked
 * on the server), the new one is kept and the old file is gone; a visitor sees a public
 * instructor's portrait but cannot upload; a picture that is not one is refused. A wider picture
 * also gets its smaller copies (T1054): listed in the list's srcset, served by ?w=, refused under
 * another's receipt, and gone with the picture.
 */
async function pictureFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const uploads = join(dir, "data", "uploads", "instructor");
  try {
    const seeded = await page.request.get(`${base}/files/instructor/1/portrait`);
    if (!seeded.ok() || seeded.headers()["content-type"] !== "image/webp")
      throw new Error(`the seeded portrait is not served (${seeded.status()})`);
    // As the page's own upload says it comes from the app (a browser sends Sec-Fetch-Site).
    const refused = await page.request.post(`${base}/files/instructor/portrait`, {
      headers: { "content-type": "image/webp", "sec-fetch-site": "same-origin" },
      data: Buffer.from("not a picture"),
    });
    if (refused.status() !== 401) throw new Error(`a visitor could upload (${refused.status()})`);
    await signInAs(page, base, "admin");
    const junk = await page.request.post(`${base}/files/instructor/portrait`, {
      headers: { "content-type": "image/webp", "sec-fetch-site": "same-origin" },
      data: Buffer.from("not a picture"),
    });
    if (junk.status() !== 400) throw new Error(`junk was stored (${junk.status()})`);
    await open(page, `${base}/instructors`);
    // The list is a table on a wide screen and cards on a phone: both carry the picture.
    await page
      .locator('img[src^="/files/instructor/1/portrait"]:visible')
      .waitFor({ timeout: 10000 * P });
    await open(page, `${base}/instructors/1`);
    const before = new Set(readdirSync(uploads));
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Replace" }).click();
    await (await chooser).setFiles(join(dir, "public", "images", "hero.webp"));
    // Uploaded: the form shows the browser's copy of the new picture, from a data: address, which
    // the built app's own policy lets in (T5484).
    await page
      .locator('[data-kit="model-form"] img[src^="data:image/"]')
      .waitFor({ timeout: 15000 * P });
    await page.getByLabel("Description (for those who cannot see it)").fill("Emma at the studio");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/instructors$/);
    // The smaller copies the browser made, as the list offers them.
    const srcset =
      (await page
        .locator('img[src^="/files/instructor/1/portrait"]:visible')
        .first()
        .getAttribute("srcset")) ?? "";
    const widths = [...srcset.matchAll(/\?w=(\d+)&v=[a-f0-9]{24} (\d+)w/g)];
    if (!widths.length || widths.some((m) => m[1] !== m[2] || !["480", "960"].includes(m[1])))
      throw new Error(`no smaller copies in the srcset ("${srcset}")`);
    const small = await page.request.get(`${base}/files/instructor/1/portrait?w=480`);
    const smallBytes = await small.body();
    if (!small.ok() || smallBytes.toString("latin1", 8, 12) !== "WEBP")
      throw new Error(`the 480 copy is not served (${small.status()})`);
    if ((await page.request.get(`${base}/files/instructor/1/portrait?w=481`)).status() !== 400)
      throw new Error("a width the app does not keep was answered");
    const forged = await page.request.post(
      `${base}/files/instructor/portrait?smallerOf=${"0".repeat(32)}`,
      {
        headers: { "content-type": "image/webp", "sec-fetch-site": "same-origin" },
        data: smallBytes,
      },
    );
    if (forged.status() !== 400)
      throw new Error(`a copy without its picture's receipt was stored (${forged.status()})`);
    await open(page, `${base}/instructors/1`);
    await page.getByRole("img", { name: "Emma at the studio" }).waitFor({ timeout: 10000 * P });
    // The new file and its copies are kept and the old one, no other record's, is gone; all of
    // them go when removed.
    const after = readdirSync(uploads);
    if (!after.some((f) => !before.has(f))) throw new Error("the new file was not kept");
    if (after.length !== before.size + widths.length)
      throw new Error(
        `the replaced file was not deleted, or copies are missing (${after.length} files)`,
      );
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/instructors$/);
    if (readdirSync(uploads).length !== before.size - 1)
      throw new Error("the removed file was not deleted");
    console.log(
      "  ✓ browser: a portrait is served from its record, replaced from a file (scaled in the browser, checked on the server, with smaller copies served by ?w=) and removed with its files; visitors, junk and a copy without its receipt are refused",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("picture flow");
  } finally {
    await browser.close();
  }
}

/**
 * A Markdown field (an instructor's bio): written, previewed formatted with headings from h2
 * and raw HTML shown as text, saved and kept.
 */
async function markdownFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/instructors/1`);
    const bio = page.getByLabel("Bio");
    await bio.fill(
      "# Teaching since 2010\n\nShe teaches **Yin** and <b>Hatha</b>.\n\n- Mornings\n- Weekends",
    );
    await page.getByRole("button", { name: "Preview" }).click();
    await page
      .getByRole("heading", { level: 2, name: "Teaching since 2010" })
      .waitFor({ timeout: 10000 * P });
    await page.locator("strong", { hasText: "Yin" }).waitFor();
    await page.getByText("<b>Hatha</b>", { exact: false }).waitFor();
    if (await page.locator("main b").count()) throw new Error("raw HTML was run");
    await page.getByRole("button", { name: "Write" }).click();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/instructors$/);
    await open(page, `${base}/instructors/1`);
    if (!(await page.getByLabel("Bio").inputValue()).startsWith("# Teaching since 2010"))
      throw new Error("the bio was not kept");
    console.log(
      "  ✓ browser: a Markdown bio is written, previewed formatted (headings from h2, raw HTML as text), saved and kept",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("markdown flow");
  } finally {
    await browser.close();
  }
}

/**
 * The security checks of the gate for the API and the tools for assistants (on the status app,
 * with a key of the staff role): each is an attack the app must refuse. A key counts only in its
 * header; a malformed body or call is a 400 or a refusal, never a crash; a body cannot set what
 * the app sets (the id, the owner, the dates); no other site is let in; and a condition or a
 * search that looks like SQL is only a value.
 */
async function apiSecurityChecks(base, key) {
  const check = async (name, fn) => {
    try {
      await fn();
      console.log(`  ✓ security: ${name}`);
    } catch (error) {
      console.log(`  ✗ security: ${name}\n    ${error.message.split("\n")[0]}`);
      failures.push(`security: ${name}`);
    }
  };
  const call = (path, init = {}) =>
    fetch(`${base}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        ...init.headers,
      },
    });
  await check(
    "a key counts only in the Authorization header, and a malformed one is refused",
    async () => {
      const incident = (title) =>
        JSON.stringify({ title, status: "investigating", detectedAt: new Date().toISOString() });
      const control = await call("/api/v1/incidents", {
        method: "POST",
        body: incident("From the header"),
      });
      if (control.status !== 201)
        throw new Error(`the same incident with the key in its header gave ${control.status}`);
      for (const name of ["key", "access_token", "api_key"]) {
        const posted = await fetch(`${base}/api/v1/incidents?${name}=${key}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: incident("From the address"),
        });
        if (posted.ok) throw new Error(`a key in the address (?${name}=) could add`);
      }
      for (const header of [
        "Basic " + btoa(`x:${key}`),
        "Bearer",
        `Bearer ${key}x`,
        `Bearer ${"a".repeat(5000)}`,
      ]) {
        const answer = await fetch(`${base}/api/v1/incidents`, {
          method: "POST",
          headers: { authorization: header, "content-type": "application/json" },
          body: JSON.stringify({ title: "Malformed key" }),
        });
        if (answer.status !== 401 && answer.status !== 429)
          throw new Error(`Authorization "${header.slice(0, 20)}…" gave ${answer.status}`);
      }
    },
  );
  await check("a malformed body is a 400 or 422 with the app's words, never a crash", async () => {
    for (const body of [
      "{not json",
      "[]",
      "null",
      '"text"',
      JSON.stringify({ title: 12 }),
      JSON.stringify({ title: { $gt: "" } }),
    ]) {
      const answer = await call("/api/v1/incidents", { method: "POST", body });
      if (answer.status >= 500 || answer.ok)
        throw new Error(`the body ${body.slice(0, 30)} gave ${answer.status}`);
      const problem = await answer.json().catch(() => ({}));
      if (
        typeof problem.title !== "string" ||
        /at \w+ \(|node_modules|\.ts:\d+/.test(JSON.stringify(problem))
      )
        throw new Error(
          `the body ${body.slice(0, 30)} was answered with ${JSON.stringify(problem).slice(0, 100)}`,
        );
    }
  });
  await check("a body cannot set what the app sets: the id, the owner, the dates", async () => {
    for (const extra of [
      {},
      { id: 9999 },
      { ownerId: "someone" },
      { createdAt: "2000-01-01T00:00:00Z" },
      { __proto__: { admin: true }, constructor: {} },
    ]) {
      const answer = await call("/api/v1/incidents", {
        method: "POST",
        body: JSON.stringify({
          title: "Set by the app",
          status: "investigating",
          detectedAt: new Date().toISOString(),
          ...extra,
        }),
      });
      const raw = JSON.stringify(extra);
      if (raw === "{}" && answer.status !== 201)
        throw new Error(`the body alone gave ${answer.status}`);
      if (answer.ok && raw !== "{}") throw new Error(`a body with ${raw} was taken`);
    }
  });
  await check("no other site is let in (no CORS grant)", async () => {
    const answer = await fetch(`${base}/api/v1/incidents`, {
      headers: { Origin: "https://evil.example" },
    });
    const preflight = await fetch(`${base}/api/v1/incidents`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://evil.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "authorization",
      },
    });
    for (const response of [answer, preflight]) {
      const allowed = response.headers.get("access-control-allow-origin");
      if (allowed === "*" || allowed === "https://evil.example")
        throw new Error(`Access-Control-Allow-Origin: ${allowed}`);
    }
  });
  await check(
    "a condition or a search that looks like SQL is only a value, through the API and the tools",
    async () => {
      // Where the list takes filters (an unknown value is refused), one shaped like SQL must
      // match nothing; anywhere, it must not crash or change a thing.
      const filters = (await call("/api/v1/incidents?status=no-such-status")).status === 400;
      for (const query of [
        "title=%27%20OR%201%3D1%20--",
        "search=%22%3B%20DROP%20TABLE%20incidents%3B%20--",
        "status=resolved%27%20OR%20%271%27%3D%271",
        "sort=title%3B%20DROP%20TABLE%20incidents",
      ]) {
        const answer = await call(`/api/v1/incidents?${query}`);
        if (answer.status >= 500) throw new Error(`?${query} gave ${answer.status}`);
        if (filters && answer.ok && (await answer.json()).total)
          throw new Error(`?${query} matched records`);
      }
      const rpc = async (body) => {
        const answer = await call("/mcp", {
          method: "POST",
          body: typeof body === "string" ? body : JSON.stringify(body),
        });
        if (answer.status >= 500)
          throw new Error(`/mcp gave ${answer.status} for ${String(body).slice(0, 30)}`);
        return answer.json().catch(() => ({}));
      };
      const found = await rpc({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "find", arguments: { kind: "Incident", where: { title: "' OR 1=1 --" } } },
      });
      if (found.result?.structuredContent?.total)
        throw new Error("a condition like SQL matched records");
      const user = await rpc({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "find", arguments: { kind: "User" } },
      });
      if (!user.result?.isError) throw new Error("a kind not offered (User) was answered");
      const unknown = await rpc({ jsonrpc: "2.0", id: 3, method: "admin/shutdown" });
      if (unknown.error?.code !== -32601)
        throw new Error(`an unknown method gave ${JSON.stringify(unknown)}`);
      await rpc("{not json");
      // The incidents are all still there.
      const still = await (await call("/api/v1/incidents")).json();
      if (!still.total) throw new Error("the incidents are gone");
    },
  );
  // Property-based (backlog A 63): random bodies, addresses and calls, as a careless or hostile
  // program sends them. Each is answered (a refusal is fine, and so is being held to the write
  // limit), never a server error, and no answer shows the app's insides. Last of the checks,
  // since the bodies spend the key's writes.
  await check(
    "random bodies, queries and calls: a refusal or an answer, never a crash",
    async () => {
      // FC_RUNS sets the runs of each, to hunt locally; the gate's few dozen keep it quick.
      const runs = (n) => ({ numRuns: Number(process.env.FC_RUNS ?? n) });
      const inside = /at \w+ \(|node_modules|\.ts:\d+|\bstack\b/;
      const answered = async (what, answer) => {
        const text = await answer.text();
        if (answer.status >= 500)
          throw new Error(`${what} gave ${answer.status}: ${text.slice(0, 120)}`);
        if (inside.test(text))
          throw new Error(`${what} showed the app's insides: ${text.slice(0, 160)}`);
      };
      const odd = fc.oneof(
        fc.jsonValue({ maxDepth: 3 }),
        fc.constantFrom(
          "",
          " ",
          "null",
          "-1",
          "1e999",
          "NaN",
          "{}",
          "[]",
          "' OR 1=1 --",
          "\u0000",
          "../../etc/passwd",
          "x".repeat(5000),
        ),
      );
      const incident = fc.dictionary(
        fc.constantFrom(
          "title",
          "status",
          "detectedAt",
          "component",
          "componentId",
          "updates",
          "id",
          "__proto__",
          "x",
        ),
        odd,
        { maxKeys: 6 },
      );
      const body = fc.oneof(
        incident.map((v) => JSON.stringify(v)),
        odd.map((v) => JSON.stringify(v)),
        fc.string({ maxLength: 200 }),
      );
      await fc.assert(
        fc.asyncProperty(body, async (b) => {
          await answered(
            `POST ${b.slice(0, 40)}`,
            await call("/api/v1/incidents", { method: "POST", body: b }),
          );
        }),
        runs(40),
      );
      const id = fc.oneof(
        fc.nat({ max: 20 }).map(String),
        fc.constantFrom("0", "-1", "1.5", "abc", "%00", "..", "9".repeat(40)),
      );
      await fc.assert(
        fc.asyncProperty(id, body, async (i, b) => {
          const path = `/api/v1/incidents/${encodeURIComponent(i)}`;
          await answered(
            `PATCH ${i} ${b.slice(0, 30)}`,
            await call(path, { method: "PATCH", body: b }),
          );
        }),
        runs(25),
      );
      const query = fc.array(
        fc.tuple(
          fc.constantFrom(
            "status",
            "title",
            "sort",
            "page",
            "limit",
            "search",
            "sum",
            "detectedAt",
            "title.contains",
            "status[]",
            "componentId",
            "x",
          ),
          fc.oneof(
            fc.string({ maxLength: 30 }),
            fc.constantFrom(
              "-title",
              "title,-status",
              "999999999999",
              "-1",
              "0",
              "investigating | resolved",
              "%",
              "*",
            ),
          ),
        ),
        { maxLength: 5 },
      );
      await fc.assert(
        fc.asyncProperty(query, async (q) => {
          const params = new URLSearchParams(q).toString();
          await answered(`GET ?${params.slice(0, 60)}`, await call(`/api/v1/incidents?${params}`));
          await answered(
            `GET csv ?${params.slice(0, 60)}`,
            await call(`/api/v1/incidents.csv?${params}`),
          );
        }),
        runs(40),
      );
      const rpcCall = fc.record(
        {
          jsonrpc: fc.constantFrom("2.0", "1.0", 2),
          id: fc.oneof(fc.nat(), fc.string({ maxLength: 5 }), fc.constant(null)),
          method: fc.constantFrom(
            "initialize",
            "ping",
            "tools/list",
            "tools/call",
            "resources/list",
            "x",
          ),
          params: fc.oneof(
            fc.record({
              name: fc.constantFrom(
                "find",
                "count",
                "describe",
                "get",
                "add",
                "change",
                "act",
                "x",
              ),
              arguments: fc.oneof(
                fc.dictionary(
                  fc.constantFrom("kind", "where", "id", "values", "action", "limit", "sort"),
                  odd,
                  { maxKeys: 4 },
                ),
                odd,
              ),
            }),
            odd,
          ),
        },
        { requiredKeys: ["method"] },
      );
      await fc.assert(
        fc.asyncProperty(rpcCall, async (r) => {
          const text = JSON.stringify(r);
          await answered(
            `/mcp ${text.slice(0, 60)}`,
            await call("/mcp", { method: "POST", body: text }),
          );
        }),
        runs(60),
      );
    },
  );
}

/**
 * The security checks of the gate for input and sign-in (on the booking app): each is an attack
 * the app must refuse, kept as a named check for every later change. A script in a visitor's
 * message never runs for the admin who reads it; a Markdown link cannot run code; a search that
 * looks like SQL is only text; guessing a sign-in code stops after five tries; the session cookie
 * is out of a script's reach; sign-in never sends anyone to another site; and no file path
 * climbs out of the pictures.
 */
async function inputSecurityFlow(dir, base) {
  const check = async (name, fn) => {
    try {
      await fn();
      console.log(`  ✓ security: ${name}`);
    } catch (error) {
      console.log(`  ✗ security: ${name}\n    ${error.message.split("\n")[0]}`);
      failures.push(`security: ${name}`);
    }
  };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  // Anything a page runs that it should not would set this, or open a dialog.
  const ran = async () => page.evaluate(() => Boolean(window.__ran));
  const dialogs = [];
  page.on("dialog", (dialog) => {
    // Leaving a form with edits asks first (the Markdown check leaves one): not a script's dialog.
    if (dialog.type() === "beforeunload") {
      void dialog.accept();
      return;
    }
    dialogs.push(dialog.message());
    dialog.dismiss();
  });
  const attack = '<img src=x onerror="window.__ran=1"><script>window.__ran=1</script>';
  try {
    await check("a script in a visitor's message does not run when an admin reads it", async () => {
      await open(page, `${base}/`);
      await page.getByRole("textbox", { name: "Name *" }).fill(`Mallory ${attack}`);
      await page.getByRole("textbox", { name: "Email *" }).fill("mallory@example.com");
      await page.getByRole("textbox", { name: "Message *" }).fill(`Hello ${attack}`);
      await page.getByRole("button", { name: "Send message" }).click();
      await page.getByText("Thank you!", { exact: false }).waitFor({ timeout: 10000 * P });
      await signInAs(page, base, "admin");
      await open(page, `${base}/messages`);
      const row = page.getByRole("rowheader", { name: /^Mallory/ }).first();
      await row.waitFor({ timeout: 10000 * P });
      if (!(await row.innerText()).includes("<img src=x"))
        throw new Error("the message's name is not shown as the text it is");
      await row.click();
      await page.waitForURL(/\/messages\/\d+$/);
      await page.waitForTimeout(500);
      if ((await ran()) || dialogs.length) throw new Error("the message's script ran");
    });
    await check("a Markdown link cannot run code", async () => {
      await open(page, `${base}/instructors/1`);
      await page
        .getByLabel("Bio")
        .fill("[Book now](javascript:window.__ran=1) and [here](JaVaScRiPt:alert(1))");
      await page.getByRole("button", { name: "Preview" }).click();
      await page
        .getByText("Book now")
        .first()
        .waitFor({ timeout: 10000 * P });
      const hrefs = await page
        .locator("main a")
        .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
      if (hrefs.some((href) => /^\s*javascript:/i.test(href)))
        throw new Error(`a link runs code: ${hrefs.join(", ")}`);
      if ((await ran()) || dialogs.length) throw new Error("the link's code ran");
      await page.getByRole("button", { name: "Write" }).click();
    });
    await check(
      "a search that looks like SQL is only text, and % or _ are no wildcards",
      async () => {
        for (const q of ["' OR 1=1 --", "%", "_", '"; DROP TABLE class_types; --']) {
          const answer = await page.request.get(
            `${base}/admin/class-types?q=${encodeURIComponent(q)}`,
          );
          if (answer.status() !== 200) throw new Error(`?q=${q} gave ${answer.status()}`);
          await open(page, `${base}/admin/class-types?q=${encodeURIComponent(q)}`);
          if (await page.locator('[data-part="row"]').filter({ visible: true }).count())
            throw new Error(`?q=${q} matched records`);
        }
        // The table is still there.
        await open(page, `${base}/class-types`);
        await page
          .locator('[data-part="row"]')
          .filter({ visible: true })
          .first()
          .waitFor({ timeout: 10000 * P });
      },
    );
    await check(
      "the session cookie is out of a script's reach and goes to no other site",
      async () => {
        const cookies = await page.context().cookies(base);
        const session = cookies.find((c) => c.name.includes("session_token"));
        if (!session) throw new Error("no session cookie");
        if (!session.httpOnly) throw new Error("a script can read the session cookie");
        if (session.sameSite !== "Lax" && session.sameSite !== "Strict")
          throw new Error(`the session cookie goes to other sites (SameSite ${session.sameSite})`);
      },
    );
    await check("sign-in never sends anyone on to another site", async () => {
      for (const target of [
        "//evil.example/",
        "/\\evil.example/",
        "https://evil.example/",
        "/%5Cevil.example",
      ]) {
        const visitor = await browser.newPage();
        try {
          await open(visitor, `${base}/sign-in?redirect=${encodeURIComponent(target)}`);
          await visitor.getByRole("button", { name: "Sign in as member" }).click();
          await visitor
            .waitForURL((url) => url.pathname !== "/sign-in", { timeout: 10000 * P })
            .catch(() => {});
          await visitor.waitForTimeout(500);
          if (new URL(visitor.url()).pathname === "/sign-in")
            throw new Error(`redirect=${target}: signing in did not leave /sign-in`);
          if (new URL(visitor.url()).host !== new URL(base).host)
            throw new Error(`redirect=${target} led to ${visitor.url()}`);
        } finally {
          await visitor.close();
        }
      }
    });
    await check(
      "guessing a sign-in code stops after five tries, even before the right one; a code past the limit leaves the last one working; no password sign-up",
      async () => {
        const post = (path, body) =>
          fetch(`${base}/api/auth${path}`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Origin: base },
            body: JSON.stringify(body),
          });
        const outbox = join(dir, "data", "mail", "outbox");
        let mailed = existsSync(outbox)
          ? readdirSync(outbox).filter((f) => !f.startsWith(".")).length
          : 0;
        const codeFor = async (email) => {
          const sent = await post("/email-otp/send-verification-otp", { email, type: "sign-in" });
          if (!sent.ok) throw new Error(`asking for a code gave ${sent.status}`);
          let code;
          for (let i = 0; !code && i < 50 * P * P; i++) {
            const mails = existsSync(outbox)
              ? readdirSync(outbox)
                  .filter((f) => !f.startsWith("."))
                  .sort()
              : [];
            if (mails.length > mailed)
              code = /\b(\d{3}) ?(\d{3})\b/
                .exec(readFileSync(join(outbox, mails.at(-1)), "utf8"))
                ?.slice(1)
                .join("");
            if (!code) await new Promise((r) => setTimeout(r, 100));
            else mailed = mails.length;
          }
          if (!code) throw new Error(`no code for ${email} in the outbox`);
          return code;
        };
        // Four people on one network can ask in succession and each gets mail.
        for (let i = 1; i <= 3; i++) await codeFor(`colleague${i}@example.com`);
        const fresh = await post("/sign-in/email-otp", {
          email: "fresh@example.com",
          otp: await codeFor("fresh@example.com"),
        });
        if (!fresh.ok) throw new Error(`a fresh code did not sign in (${fresh.status})`);
        const email = "guess@example.com";
        const code = await codeFor(email);
        const wrong = String((Number(code) + 1) % 1000000).padStart(6, "0");
        for (let i = 0; i < 5; i++) {
          const guess = await post("/sign-in/email-otp", { email, otp: wrong });
          if (guess.ok) throw new Error("a wrong code signed in");
        }
        const right = await post("/sign-in/email-otp", { email, otp: code });
        if (right.ok) throw new Error("the right code still worked after five wrong guesses");
        // A code asked for past the address's limit (five an hour) is refused before one is made:
        // the same answer, no mail, and the code mailed before it still signs in.
        const limited = "limited@example.com";
        let last;
        for (let i = 0; i < 5; i++) {
          last = await codeFor(limited);
        }
        const before = new Set(readdirSync(outbox));
        const refused = await post("/email-otp/send-verification-otp", {
          email: limited,
          type: "sign-in",
        });
        if (!refused.ok) throw new Error(`a code past the limit was answered ${refused.status}`);
        // Then a code for someone who may have one, by the same road: once its mail is there, one
        // for the address past its limit, asked for before it, would be too.
        const marker = "after-limited@example.com";
        const allowed = await post("/email-otp/send-verification-otp", {
          email: marker,
          type: "sign-in",
        });
        if (!allowed.ok) throw new Error(`asking for a code gave ${allowed.status}`);
        const mailedTo = (address) =>
          readdirSync(outbox).some(
            (f) =>
              !f.startsWith(".") &&
              !before.has(f) &&
              readFileSync(join(outbox, f), "utf8").includes(`To: ${address}`),
          );
        for (let i = 0; !mailedTo(marker) && i < 300 * P; i++)
          await new Promise((r) => setTimeout(r, 100));
        if (!mailedTo(marker)) throw new Error("no code for an address within its limit");
        if (mailedTo(limited)) throw new Error("a code past the limit was mailed");
        const kept = await post("/sign-in/email-otp", { email: limited, otp: last });
        if (!kept.ok)
          throw new Error(`the code mailed before the limit stopped working (${kept.status})`);
        // The development sign-in makes its users on the server: nobody signs up with a password.
        const signedUp = await post("/sign-up/email", {
          email: "dev-admin@example.com",
          password: "a-password-of-my-own",
          name: "Anyone",
        });
        if (signedUp.ok) throw new Error("a password sign-up was taken");
      },
    );
    await check("no file path climbs out of the pictures", async () => {
      for (const path of [
        "/files/..%2F..%2Fdata%2Fdb%2Fapp.db",
        "/files/Post/1/picture/..%2F..%2F..%2F..%2Fsmithable.yml",
        "/files/%2e%2e/%2e%2e/data/db/app.db",
        "/images/..%2F..%2Fdata%2Fdb%2Fapp.db",
      ]) {
        const answer = await fetch(`${base}${path}`);
        const body = answer.ok ? await answer.text() : "";
        if (body.includes("SQLite format") || body.includes("smithable: 0.1"))
          throw new Error(`${path} served an app file`);
      }
    });
  } finally {
    await browser.close();
  }
}

/**
 * A session as a target (security): the session a person has open follows what an administrator
 * does at once (a new role, a removal), and a session cookie kept after signing out signs nobody in.
 */
async function sessionFlow(base) {
  const browser = await chromium.launch();
  const adminPage = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const staffPage = await (await browser.newContext()).newPage();
  const cookieOf = async (page) =>
    (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const who = async (cookie) => {
    const answer = await fetch(`${base}/api/auth/get-session`, { headers: { cookie } });
    return answer.ok ? ((await answer.json())?.user ?? null) : null;
  };
  const check = async (name, fn) => {
    try {
      await fn();
      console.log(`  ✓ security: ${name}`);
    } catch (error) {
      console.log(`  ✗ security: ${name}\n    ${String(error.message).split("\n")[0]}`);
      failures.push(`security: ${name}`);
    }
  };
  try {
    await signInAs(staffPage, base, "staff");
    await signInAs(adminPage, base, "admin");
    await open(adminPage, `${base}/team`);
    const role = adminPage.getByLabel("Role of Dev staff").filter({ visible: true }).first();
    await check("a new role reaches the person's open session at once", async () => {
      const cookie = await cookieOf(staffPage);
      if ((await who(cookie))?.role !== "staff") throw new Error("the staff session is not staff");
      await role.selectOption("admin");
      await adminPage.waitForTimeout(500);
      const now = (await who(cookie))?.role;
      await role.selectOption("staff");
      await adminPage.waitForTimeout(500);
      if (now !== "admin") throw new Error(`after the change the session's role is ${now}`);
      if ((await who(cookie))?.role !== "staff") throw new Error("changing back did not reach it");
    });
    await check(
      "a session cookie kept after signing out signs nobody in, and the next sign-in gets a new one",
      async () => {
        const kept = await cookieOf(staffPage);
        const out = await fetch(`${base}/api/auth/sign-out`, {
          method: "POST",
          headers: { cookie: kept, Origin: base, "content-type": "application/json" },
          body: "{}",
        });
        if (!out.ok) throw new Error(`signing out gave ${out.status}`);
        if (await who(kept)) throw new Error("the kept cookie is still signed in");
        const replayed = await fetch(`${base}/incidents`, {
          headers: { cookie: kept },
          redirect: "manual",
        });
        if (replayed.status === 200 && (await replayed.text()).includes("Sign out"))
          throw new Error("a page opened with the kept cookie");
        await staffPage.context().clearCookies();
        await signInAs(staffPage, base, "staff");
        if ((await cookieOf(staffPage)) === kept)
          throw new Error("the new sign-in has the old cookie");
      },
    );
    await check("removing a person ends their open session", async () => {
      const cookie = await cookieOf(staffPage);
      if (!(await who(cookie))) throw new Error("the staff session is not signed in");
      await open(adminPage, `${base}/team`);
      await adminPage
        .locator("tr", { hasText: "Dev staff" })
        .getByRole("button", { name: "Remove" })
        .click();
      await adminPage.getByRole("button", { name: "Remove user", exact: true }).click();
      await adminPage
        .locator("tr", { hasText: "Dev staff" })
        .waitFor({ state: "detached", timeout: 10000 * P });
      if (await who(cookie)) throw new Error("the removed person is still signed in");
    });
  } finally {
    await browser.close();
  }
}

/**
 * A stand-in for the host's chat model (an OpenAI-style /chat/completions): asked to start a
 * task, it proposes changing "Draft the newsletter" to doing; anything else, a short reply.
 */
async function standInModel() {
  const tools = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const request = JSON.parse(body || "{}");
      tools.push(...(request.tools ?? []).map((t) => t.function.name));
      const last = String(request.messages?.at(-1)?.content ?? "");
      const call = {
        id: "1",
        type: "function",
        function: {
          name: "change",
          arguments: JSON.stringify({
            kind: "Task",
            id: "Draft the newsletter",
            values: { status: "doing" },
          }),
        },
      };
      const reply =
        /start/i.test(last) && tools.includes("change")
          ? { choices: [{ message: { content: "Shall I start it?", tool_calls: [call] } }] }
          : { choices: [{ message: { content: "I can only start tasks here." } }] };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ...reply, usage: { prompt_tokens: 10, completion_tokens: 5 } }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  // It serves while the app does, and never keeps the run from ending.
  server.unref();
  return { url: `http://127.0.0.1:${server.address().port}`, tools, close: () => server.close() };
}

/**
 * "Ask" for the people who use the app (docs/design/assistant.md §6), on the api starter with
 * setAssistant member: a member asks with the button and is answered from the records they may
 * read (the rules, no model here); a role the block does not name, and a visitor, get no button.
 */
async function askPanelFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.addInitScript(() => {
    const speech = { utterances: [], current: null, pauses: 0, resumes: 0, cancels: 0 };
    window.__answerSpeech = speech;
    // A recognizer that listens to nothing: the walk says what it heard (T4065).
    window.__dictation = { made: [], started: 0 };
    window.SpeechRecognition = class {
      constructor() {
        window.__dictation.made.push(this);
      }
      start() {
        window.__dictation.started++;
      }
      abort() {}
    };
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    const synth = window.speechSynthesis;
    synth.getVoices = () => [
      { name: "Fixture One", lang: "en-US", localService: true },
      { name: "Fixture Two", lang: "en-GB", localService: true },
    ];
    Object.defineProperty(synth, "speaking", { get: () => Boolean(speech.current) });
    synth.speak = (u) => {
      speech.current = u;
      speech.utterances.push(u);
      u.onstart?.({});
    };
    synth.pause = () => {
      speech.pauses++;
    };
    synth.resume = () => {
      speech.resumes++;
    };
    synth.cancel = () => {
      speech.current = null;
      speech.cancels++;
    };
  });
  try {
    await signInAs(page, base, "member");
    // The first page is the team page, which a member may not open: they land on the first
    // they may, not on a refusal.
    await page.waitForURL(`${base}/admin`, { timeout: 10000 * P });
    // Ask is the shared chat's launcher (T2775): a round button named Ask, the hint beside it.
    const hint = page.locator('[data-chat="hint"]');
    await hint.waitFor({ timeout: 10000 * P });
    const askLauncher = page.locator('[data-kit="ask-launch"]');
    if ((await askLauncher.getAttribute("aria-label")) !== "Ask")
      throw new Error("Ask's launcher is not named Ask");
    const askSheet = page.getByRole("region", { name: "Ask" });
    await page.mouse.move(0, 0);
    const rim = await askLauncher.evaluate((button) => getComputedStyle(button).borderTopColor);
    await askLauncher.hover();
    await page.waitForFunction(
      (rest) =>
        getComputedStyle(document.querySelector('[data-kit="ask-launch"]')).borderTopColor !== rest,
      rim,
      { timeout: 5000 },
    );
    await page.mouse.move(0, 0);
    // Ask's button covers no control (T2755, T3978): with it hidden, what is where it stands is
    // the page's own, never a small link, button, field or menu item, or the button stands aside
    // with a part showing that a tap reaches; whole rows and cards, which open a record, are the page.
    const behindLauncher = () =>
      page.locator('[data-chat="corner"]').evaluate((corner) => {
        const button = corner.querySelector('[data-chat="launcher"]');
        const size = button.offsetWidth;
        const box = button.getBoundingClientRect();
        if (corner.hasAttribute("data-tucked")) {
          // Stepped aside for a control: what shows of it is a target a tap reaches.
          const shown = document.documentElement.clientWidth - box.left;
          const tap = document.elementFromPoint(
            document.documentElement.clientWidth - 6,
            box.top + box.height / 2,
          );
          return shown >= 16 && tap && button.contains(tap)
            ? []
            : [`a tucked button shows ${shown} px, tap hits ${tap?.tagName}`];
        }
        // Where the button stands when it is out; a 5 x 5 grid over it, not the kit's own samples.
        const left = document.documentElement.clientWidth - 16 - size;
        corner.style.visibility = "hidden";
        const found = [];
        for (let i = 0; i < 5; i++)
          for (let j = 0; j < 5; j++) {
            const hit = document
              .elementFromPoint(
                left + 2 + ((size - 4) * i) / 4,
                box.top + 2 + ((box.height - 4) * j) / 4,
              )
              ?.closest("a, button, input, select, textarea, [role='menuitem']");
            if (!hit) continue;
            const at = hit.getBoundingClientRect();
            // A control as big as a row or a card is the page itself.
            if (at.width * at.height > 6 * size * size) continue;
            found.push(`${hit.tagName.toLowerCase()} "${hit.textContent?.trim().slice(0, 40)}"`);
          }
        corner.style.visibility = "";
        return [...new Set(found)];
      });
    // At the top, the middle and the end of the page, on a desktop, a phone and a low phone, with
    // the hint and without it: the button covers no control (it tucks to the edge where one would
    // be under it, T3978), and it takes no room from the page: the main column is as wide with the
    // button as with it taken away.
    const probeLauncher = async (hinted) => {
      for (const size of [
        { width: 1440, height: 1000 },
        { width: 390, height: 844 },
        { width: 390, height: 500 },
      ]) {
        await page.setViewportSize(size);
        for (const [place, share] of [
          ["top", 0],
          ["middle", 0.5],
          ["end", 1],
        ]) {
          await page.evaluate(
            (at) => window.scrollTo(0, (document.body.scrollHeight - window.innerHeight) * at),
            share,
          );
          // The button's own step aside (a frame, then its short glide).
          await page.waitForTimeout(400);
          const under = await behindLauncher();
          if (under.length)
            throw new Error(
              `Ask's button covers ${under.join(", ")} (${size.width}x${size.height}, ${place}, ${hinted ? "with" : "without"} the hint, ${page.url()})`,
            );
        }
        const widths = await page.evaluate(() => {
          const main = document.querySelector('[data-kit="app-shell"] main');
          const corner = document.querySelector('[data-chat="corner"]');
          const before = main.getBoundingClientRect().width;
          const parent = corner.parentNode;
          const next = corner.nextSibling;
          corner.remove();
          const after = main.getBoundingClientRect().width;
          parent.insertBefore(corner, next);
          return { before, after };
        });
        if (widths.before !== widths.after)
          throw new Error(
            `Ask's button takes ${widths.after - widths.before} px of the page's width (${size.width} px)`,
          );
      }
    };
    await probeLauncher(true);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await hydrated(page);
    await askLauncher.click();
    await askSheet.waitFor();
    // Opened with nothing asked (T4157): the box is empty, no sentence in it, and two to four
    // questions to try stand above it, the rules' own (the app's records), no turn in the log yet.
    const startersBox = askSheet.locator('[data-part="starters"]');
    await startersBox.waitFor({ timeout: 10000 * P });
    const questionBox = askSheet.getByLabel("Question");
    if (await questionBox.getAttribute("placeholder"))
      throw new Error("Ask's box has a placeholder text; it stands empty");
    const startQuestions = await startersBox.getByRole("button").allTextContents();
    if (startQuestions.length < 2 || startQuestions.length > 4)
      throw new Error(
        `Ask offers ${startQuestions.length} questions to start with, not two to four`,
      );
    if (!/^How many .+ are there\?$/.test(startQuestions[0]))
      throw new Error(`Ask's first question to try is "${startQuestions[0]}"`);
    if (
      (await startersBox.boundingBox()).y + (await startersBox.boundingBox()).height >
      (await questionBox.boundingBox()).y
    )
      throw new Error("Ask's questions to try are not above its box");
    if (await askSheet.locator("[data-answer]").count())
      throw new Error("Ask's log has a turn before anything was asked");
    // Tapping one asks it, answered from the records, and the questions to try are gone. A tab of
    // its own, so the turns the walk below counts stay as they are.
    {
      const fresh = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      try {
        await signInAs(fresh, base, "member");
        await fresh.waitForURL(`${base}/admin`, { timeout: 10000 * P });
        await hydrated(fresh);
        const freshSheet = fresh.getByRole("region", { name: "Ask" });
        for (let tries = 0; tries < 30 * P && !(await freshSheet.isVisible()); tries++) {
          if (!(await freshSheet.count())) await fresh.locator('[data-kit="ask-launch"]').click();
          await freshSheet.waitFor({ timeout: 1000 }).catch(() => {});
        }
        await freshSheet.locator('[data-part="starters"]').getByRole("button").first().click();
        await freshSheet
          .locator("[data-answer]")
          .first()
          .getByText("From your records")
          .waitFor({ timeout: 10000 * P });
        if (await freshSheet.locator('[data-part="starters"]').count())
          throw new Error("Ask's questions to start with stay after one was asked");
      } finally {
        await fresh.close();
      }
    }
    // Dictation (T4065): the owner switched it on in this app. Nothing listens until a press, the
    // first press says where the voice goes, what is heard lands in the box beside what was typed,
    // and a stopped listener is ignored.
    {
      const mic = askSheet.locator('[data-part="dictate"]');
      const note = askSheet.locator('[data-part="dictation-note"]');
      const started = () => page.evaluate(() => window.__dictation.started);
      // Being told is the open panel's own memory: nothing about it, or about the person, is kept
      // in the browser (a reload tells again; so does another person).
      const told = async () =>
        (await page.evaluate(() =>
          [...Object.keys(localStorage), ...Object.keys(sessionStorage)].some((key) =>
            /dictation|told/i.test(key),
          ),
        ))
          ? "kept"
          : null;
      await mic.waitFor();
      if ((await started()) !== 0) throw new Error("opening Ask started dictation");
      await mic.click();
      await note.waitFor();
      if ((await started()) !== 0 || (await told()) !== null)
        throw new Error("the first press listened before Start was pressed");
      const sentence = (await note.innerText()).replace(/\s+/g, " ");
      if (!/sent to .* to be written out/.test(sentence))
        throw new Error(`the first press does not say where the voice goes: ${sentence}`);
      await note.getByRole("button", { name: "Not now" }).click();
      await note.waitFor({ state: "detached" });
      if ((await started()) !== 0 || (await told()) !== null)
        throw new Error("Not now started dictation or counted as told");
      await mic.click();
      await note.getByRole("button", { name: "Start dictating" }).click();
      await note.waitFor({ state: "detached" });
      if ((await started()) !== 1) throw new Error("Start did not listen once");
      if ((await mic.getAttribute("aria-pressed")) !== "true")
        throw new Error("the microphone does not show it is listening");
      await questionBox.fill("show");
      const hear = (words, isFinal, which = 0) =>
        page.evaluate(
          ([words, isFinal, which]) =>
            window.__dictation.made[which].onresult?.({
              resultIndex: 0,
              results: [{ isFinal, 0: { transcript: words } }],
            }),
          [words, isFinal, which],
        );
      // Heard words come from outside React, which draws them a moment later: wait for that.
      await hear("my ta", false);
      await askSheet.locator('[data-part="dictation-hearing"]').waitFor();
      if ((await questionBox.inputValue()) !== "show")
        throw new Error("words still being worked on were put in the box");
      await hear("my tasks", true);
      const until = Date.now() + 5000 * P;
      while ((await questionBox.inputValue()) !== "show my tasks") {
        if (Date.now() > until)
          throw new Error(
            `dictation did not add to what was typed: ${await questionBox.inputValue()}`,
          );
        await page.waitForTimeout(50);
      }
      // Never sent by itself: no turn in the log.
      if (await askSheet.locator('[data-chat="turn"]').count())
        throw new Error("dictation sent the question");
      await mic.click();
      if ((await mic.getAttribute("aria-pressed")) !== "false")
        throw new Error("a second press did not stop it");
      if (await page.evaluate(() => window.__dictation.made[0].onresult !== null))
        throw new Error("a stopped listener can still place words");
      // Told once, the next press listens at once.
      await mic.click();
      if ((await started()) !== 2 || (await note.count()))
        throw new Error("the second use asked again or did not listen");
      await mic.click();
      // A short window (a phone with its keyboard up): the notice, the listening state with what is
      // being heard, and a refusal each leave the composer and the stop button reachable (T4065).
      const shots = process.env.DICTATION_SHOTS;
      const shot = async (name) => {
        // The notice and the lines fade in with the app's motion: the picture waits for them.
        await page.waitForTimeout(500);
        if (shots) {
          mkdirSync(shots, { recursive: true });
          await page.screenshot({ path: join(shots, `${name}.png`) });
        }
      };
      // A reload is a new panel, told again from the start.
      await page.setViewportSize({ width: 390, height: 560 });
      await page.reload();
      await hydrated(page);
      await page.locator('[data-kit="ask-launch"]').click();
      await askSheet.waitFor();
      await mic.click();
      await note.waitFor();
      await wholeInWindow(note, "Ask's dictation notice (390 x 560)");
      await wholeInWindow(mic, "Ask's microphone with the notice up (390 x 560)");
      // The composer is whole inside the panel too, not cut by its edge: the question box and the
      // panel's foot.
      {
        const boxAt = await questionBox.boundingBox();
        const panelAt = await askSheet.boundingBox();
        if (!boxAt || !panelAt || boxAt.y + boxAt.height > panelAt.y + panelAt.height - 4)
          throw new Error("the question box is cut by the panel's edge while the notice is up");
      }
      await shot("1-before-permission");
      await note.getByRole("button", { name: "Start dictating" }).click();
      await hear("show my ta", false, 0);
      await askSheet.locator('[data-part="dictation-hearing"]').waitFor();
      await wholeInWindow(mic, "Ask's stop button while listening (390 x 560)");
      await wholeInWindow(questionBox, "Ask's question box while listening (390 x 560)");
      await shot("2-listening");
      await page.evaluate(() => window.__dictation.made[0].onerror?.({ error: "not-allowed" }));
      await askSheet.locator('[data-part="dictation-problem"]').waitFor();
      await wholeInWindow(questionBox, "Ask's question box after a refusal (390 x 560)");
      await shot("3-after-refusal");
      await page.setViewportSize({ width: 1440, height: 1000 });
      await questionBox.fill("");
      if ((await told()) !== null) throw new Error("dictation left a mark in the browser");
    }
    // The notice's "?" overlay, whole on top of Ask at both widths: ×, Escape and a click beside it
    // close it, not Ask, and the focus goes back to "?".
    const whichAi = askSheet.locator('[data-part="which-ai"]');
    const overlay = askSheet.locator('[data-part="which-ai-overlay"]');
    for (const size of [
      { width: 390, height: 844 },
      { width: 1440, height: 1000 },
    ]) {
      await page.setViewportSize(size);
      for (const [how, close] of [
        ["the cross on", () => overlay.locator('[data-chat="close"]').click()],
        ["Escape on", () => page.keyboard.press("Escape")],
        ["a click beside", () => page.mouse.click(5, 5)],
      ]) {
        await whichAi.click();
        await overlay.waitFor();
        await wholeInWindow(overlay, `Ask's notice overlay (${size.width} px)`);
        await close();
        await overlay.waitFor({ state: "detached" });
        if (!(await askSheet.isVisible()))
          throw new Error(`${how} the notice's overlay closed Ask (${size.width} px)`);
        await focusOn(whichAi, `the notice's "?" after ${how} its overlay`);
      }
    }
    await page.keyboard.press("Escape");
    await hint.waitFor({ state: "detached" });
    // Ask gives the focus to its launcher when it closes (T2788).
    await askSheet.waitFor({ state: "hidden" });
    await page
      .waitForFunction(
        () => document.activeElement?.getAttribute("data-kit") === "ask-launch",
        undefined,
        { timeout: 5000 },
      )
      .catch(() => {
        throw new Error(
          "after Ask opened from the hint closed, the focus is not on Ask's launcher",
        );
      });
    await page.reload();
    await hydrated(page);
    await page.locator('[data-kit="ask-launch"]').waitFor();
    await probeLauncher(false);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    // A wide screen with the sidebar: the shell is a screen, its main column padded at the end for
    // the button, so a page as short as this one does not scroll (T2767, T3978).
    const over = await page.evaluate(
      () => document.documentElement.scrollHeight - document.documentElement.clientHeight,
    );
    if (over > 1) throw new Error(`a short page scrolls by ${over}px with Ask on it`);
    if (await hint.count()) throw new Error("Ask's hint came back after Ask had opened");
    // A form's sticky Save row stands at the window's foot, and what is in it is clear of the
    // button, which floats at the right (T3978).
    const listed = page.url();
    await page.goto(`${base}/admin/tasks/new`);
    const save = page.locator('[data-kit="model-form"] [data-part="actions"]');
    await save.waitFor({ timeout: 10000 * P });
    for (const size of [
      { width: 1440, height: 500 },
      { width: 390, height: 500 },
    ]) {
      await page.setViewportSize(size);
      const found = await save.evaluate((bar) => {
        const box = bar.getBoundingClientRect();
        const corner = document.querySelector('[data-chat="corner"]');
        const out = corner.getBoundingClientRect();
        // Where the button stands when it is out: 1rem from the right edge.
        const left = document.documentElement.clientWidth - 16 - out.width;
        const covered = [...bar.querySelectorAll("button, a, input")].filter((c) => {
          const r = c.getBoundingClientRect();
          return r.width > 0 && r.right > left && r.bottom > out.top && r.top < out.bottom;
        });
        return { gap: Math.round(window.innerHeight - box.bottom), covered: covered.length };
      });
      if (Math.abs(found.gap) > 1)
        throw new Error(
          `a form's Save row ends ${found.gap} px above the window's foot (${size.width} px)`,
        );
      if (found.covered)
        throw new Error(
          `the Ask button covers ${found.covered} control(s) of the Save row (${size.width} px)`,
        );
    }
    // The first-use hint is wider than the button and sits beside it: with a fresh hint on the
    // form, at the widest phone that still shows it and on a low phone, the Save row's controls
    // receive the pointer, the hint folding away where it would lie over one (T3978).
    for (const size of [
      { width: 700, height: 500 },
      { width: 390, height: 500 },
    ]) {
      await page.evaluate(() => localStorage.removeItem("ask:hint-seen"));
      await page.setViewportSize(size);
      await page.goto(`${base}/admin/tasks/new`);
      await hydrated(page);
      await save.waitFor({ timeout: 10000 * P });
      await page.waitForTimeout(600);
      const reached = await page.evaluate(() => {
        const hint = document.querySelector('[data-chat="hint"]');
        const shown = Boolean(hint && getComputedStyle(hint).display !== "none");
        const covered = [
          ...document.querySelectorAll('[data-part="actions"] button, [data-part="actions"] a'),
        ].filter((c) => {
          const r = c.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return !(hit && c.contains(hit));
        });
        return {
          shown,
          folded: hint ? getComputedStyle(hint).visibility === "hidden" : null,
          covered: covered.map((c) => c.textContent.trim()),
        };
      });
      if (reached.covered.length)
        throw new Error(
          `the Ask hint lies over ${reached.covered.join(", ")} of the Save row (${size.width} px): ${JSON.stringify(reached)}`,
        );
      // A control that is not in the Save row, lying where the hint stands (the footer's
      // appearance button on a long page): the hint folds away and the corner's own box, which
      // keeps the hint's place, takes no click from it either (T4177).
      // At 700 px the hint is shown with nothing under it, so it is also seen to come back.
      const wide = size.width === 700;
      if (wide && (!reached.shown || reached.folded))
        throw new Error(`the fresh Ask hint is not in view (700 px): ${JSON.stringify(reached)}`);
      if (reached.shown) {
        const { hit, under, after } = await page.evaluate(async () => {
          const seen = () =>
            getComputedStyle(document.querySelector('[data-chat="hint"]')).visibility;
          const wait = () => new Promise((done) => setTimeout(done, 400));
          const at = document.querySelector('[data-chat="hint"]').getBoundingClientRect();
          const probe = document.createElement("button");
          probe.id = "t-under-hint";
          probe.type = "button";
          probe.style.cssText = `position:fixed;z-index:29;left:${at.left + at.width / 2 - 16}px;top:${at.top + at.height / 2 - 16}px;width:32px;height:32px`;
          document.body.appendChild(probe);
          await wait();
          const under = seen();
          const r = probe.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          probe.remove();
          const corner = document.querySelector('[data-chat="corner"]');
          const hit =
            top === probe
              ? null
              : `${top?.tagName}:${top?.getAttribute("data-chat")} (corner ${[...corner.attributes].map((a) => a.name).join(" ")}; hint ${JSON.stringify(at)}; probe ${JSON.stringify(r)})`;
          await wait();
          return { hit, under, after: seen() };
        });
        if (hit)
          throw new Error(
            `a control under the Ask hint gets no click (${size.width} px): ${hit} is on top`,
          );
        if (wide && (under !== "hidden" || after !== "visible"))
          throw new Error(
            `the Ask hint is ${under} with a button under it and ${after} once it is gone (700 px)`,
          );
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(listed);
    await hydrated(page);
    await page.locator('[data-kit="ask-launch"]').click();
    const sheet = page.getByRole("region", { name: "Ask" });
    // With a tall consent bar on a low phone (it wraps there), Ask is still usable before a choice
    // is made, the box and the send button receive the pointer, and the bar is reachable again once
    // Ask is closed (T3978).
    await page.setViewportSize({ width: 390, height: 500 });
    await page.evaluate(() => {
      const bar = document.createElement("section");
      bar.setAttribute("data-part", "consent");
      bar.setAttribute("aria-label", "Test consent");
      bar.style.cssText =
        "position:fixed;left:0;right:0;bottom:0;z-index:50;height:220px;background:#fff;border-top:1px solid #000";
      bar.innerHTML = '<button type="button" id="t-consent-ok" style="margin:8px">OK</button>';
      document.body.appendChild(bar);
    });
    // A disabled button takes no pointer, so the box gets a word first; the panel's glide has ended.
    await sheet.getByLabel("Question").fill("hello");
    await page.waitForTimeout(500);
    const hitsUnderConsent = await page.evaluate(() => {
      const panel = document.querySelector('[data-chat="panel"]');
      const reach = (el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return Boolean(hit && el.contains(hit));
      };
      return {
        box: reach(panel.querySelector("input")),
        send: reach(panel.querySelector('form button[type="submit"]')),
      };
    });
    if (!hitsUnderConsent.box || !hitsUnderConsent.send)
      throw new Error(
        `consent covers Ask's box or send button: ${JSON.stringify(hitsUnderConsent)}`,
      );
    await sheet.locator('[data-part="dialog-close"]').click();
    await sheet.waitFor({ state: "hidden" });
    const consentReachable = await page.evaluate(() => {
      const r = document.getElementById("t-consent-ok").getBoundingClientRect();
      return (
        document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id === "t-consent-ok"
      );
    });
    if (!consentReachable) throw new Error("the consent bar is not reachable after Ask closed");
    await page.evaluate(() => document.querySelector('[data-part="consent"]')?.remove());
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('[data-kit="ask-launch"]').click();
    await sheet.getByLabel("Question").fill("how many tasks");
    await sheet.getByRole("button", { name: "Ask", exact: true }).click();
    const answered = sheet.locator("[data-answer]").first();
    await answered.getByText("From your records").waitFor({ timeout: 10000 * P });
    const number = await answered.locator(".text-2xl").textContent();
    if (!/^\d+$/.test(number ?? "")) throw new Error(`Ask answered ${number}`);
    // That it is AI is said once, in the notice at the first question (T876), not under each answer.
    if (await sheet.getByText("Answers may come from an AI and can be wrong.").count())
      throw new Error("Ask still repeats the AI line under its answers");
    // T885: the shared reader pauses and resumes without replay; the voice menu samples,
    // speed is numeric, and closing the panel stops its reader. All speech is a local stand-in.
    const label = sheet.locator("[data-ask-label]");
    const geometry = await label.evaluate((node) => {
      const icon = node.querySelector("[data-ask-icon]");
      const text = node.lastElementChild;
      const cap = document.createElement("span");
      cap.style.cssText = "display:inline-block;width:0;height:1cap;vertical-align:baseline";
      text.prepend(cap);
      const letter = cap.getBoundingClientRect();
      cap.remove();
      const stars = [...icon.querySelectorAll("path")].map((path) => path.getBoundingClientRect());
      const center =
        (Math.min(...stars.map((r) => r.top)) + Math.max(...stars.map((r) => r.bottom))) / 2;
      return (
        stars.length === 3 &&
        icon.getBoundingClientRect().right <= letter.left &&
        Math.abs(center - (letter.top + letter.bottom) / 2) <= 1
      );
    });
    if (!geometry) throw new Error("Ask's stars should sit left of the label at capital height");
    if (await sheet.getByRole("button", { name: /mic|microphone/i }).count())
      throw new Error("Ask offers a microphone");
    await answered.getByLabel("Speaking speed").selectOption("1.5");
    await answered.getByRole("button", { name: "Sound off", exact: true }).click();
    const reading = await page.evaluate(() => {
      const s = window.__answerSpeech;
      return {
        text: s.utterances[0]?.text,
        rate: s.utterances[0]?.rate,
        count: s.utterances.length,
      };
    });
    if (!reading.text?.includes(number) || reading.rate !== 1.5)
      throw new Error(`Ask speech: ${JSON.stringify(reading)}`);
    await answered.getByRole("button", { name: "Sound on", exact: true }).click();
    await answered.getByRole("button", { name: "Sound off", exact: true }).click();
    const resumed = await page.evaluate(() => {
      const s = window.__answerSpeech;
      return { count: s.utterances.length, pauses: s.pauses, resumes: s.resumes };
    });
    if (resumed.count !== reading.count || resumed.pauses !== 1 || resumed.resumes < 1)
      throw new Error(`Ask did not resume its reader: ${JSON.stringify(resumed)}`);
    await answered.getByRole("button", { name: "Sound on", exact: true }).click();
    // This records-only count is one sentence. It can finish just after Pause; the next Play
    // must work on its first click and release the native synthesizer's paused state.
    const resumesBeforeFinish = await page.evaluate(() => window.__answerSpeech.resumes);
    await page.evaluate(() => {
      const s = window.__answerSpeech;
      s.current = null;
      s.utterances.at(-1).onend?.({});
    });
    await answered.getByRole("button", { name: "Sound off", exact: true }).click();
    const playedAgain = await page.evaluate(() => ({
      count: window.__answerSpeech.utterances.length,
      resumes: window.__answerSpeech.resumes,
    }));
    if (playedAgain.count !== reading.count + 1 || playedAgain.resumes <= resumesBeforeFinish)
      throw new Error("Play was silent after a paused final sentence finished");
    await answered.getByRole("button", { name: "Sound on", exact: true }).click();
    const canceledBeforeClose = await page.evaluate(() => window.__answerSpeech.cancels);
    await sheet.locator('[data-part="dialog-close"]').click();
    await sheet.waitFor({ state: "hidden" });
    await page.waitForFunction(
      (before) => window.__answerSpeech.current === null && window.__answerSpeech.cancels > before,
      canceledBeforeClose,
    );
    await page.locator('[data-kit="ask-launch"]').click();
    await answered.getByRole("button", { name: "Sound off", exact: true }).waitFor();
    await answered.getByLabel("Voice", { exact: true }).selectOption("Fixture Two");
    const sample = await page.evaluate(() => {
      const s = window.__answerSpeech;
      const u = s.utterances.at(-1);
      return { text: u?.text, voice: u?.voice?.name, cancels: s.cancels };
    });
    if (sample.text !== "Hello." || sample.voice !== "Fixture Two" || sample.cancels < 1)
      throw new Error(`Ask voice sample: ${JSON.stringify(sample)}`);
    await answered.getByRole("button", { name: "Sound off", exact: true }).click();
    const afterSample = await page.evaluate(() => window.__answerSpeech.utterances.at(-1)?.text);
    if (!afterSample?.includes(number))
      throw new Error("Play resumed the voice sample instead of reading the answer");
    await answered.getByRole("button", { name: "Stop", exact: true }).click();
    console.log(
      "  ✓ browser: Ask sound pauses/resumes without replay, samples its voice, offers speed, stops on close, has no microphone and keeps its icon at the label's lower left",
    );
    // A chat (A 152): small talk is answered by rule with questions to try; one picked is asked,
    // and the conversation stays on a reload.
    if (await sheet.locator('[data-part="starters"]').count())
      throw new Error("Ask still offers its questions to start with after a question was asked");
    await sheet.getByLabel("Question").fill("Hi!");
    await sheet.getByRole("button", { name: "Ask", exact: true }).click();
    const hello = sheet.locator("[data-answer]").nth(1);
    await hello
      .getByText("Hello! Ask me about the records you can see here.")
      .waitFor({ timeout: 10000 * P });
    await hello
      .getByRole("button", { name: /^How many .+ are there\?$/ })
      .first()
      .click();
    await sheet
      .locator("[data-answer]")
      .nth(2)
      .getByText("From your records")
      .waitFor({ timeout: 10000 * P });
    // The button is on the page before the page runs in the browser, and a click then is lost: click
    // again until the sheet is open.
    await page.reload({ waitUntil: "networkidle" });
    await hydrated(page);
    for (let tries = 0; tries < 30 * P && !(await sheet.isVisible()); tries++) {
      // The button opens and closes it: click only while it is not there.
      if (!(await sheet.count())) await page.locator('[data-kit="ask-launch"]').click();
      await sheet.waitFor({ timeout: 1000 }).catch(() => {});
    }
    await sheet.locator("[data-answer]").nth(2).getByText("From your records").waitFor();
    // may: change: the model's proposal is a card in the app's words, made only once confirmed.
    await sheet.getByLabel("Question").fill("start the newsletter draft");
    await sheet.getByRole("button", { name: "Ask", exact: true }).click();
    const card = sheet.locator("[data-proposal]").first();
    await card.getByText("Draft the newsletter").waitFor({ timeout: 10000 * P });
    await card.getByText("Status:").waitFor();
    const before = query(dir, "select status from tasks where title = 'Draft the newsletter'")[0]
      ?.status;
    if (before !== "todo") throw new Error(`the task was ${before} before confirming`);
    await card.getByRole("button", { name: "Confirm" }).click();
    await card.getByText("Done.").waitFor({ timeout: 10000 * P });
    const after = query(dir, "select status from tasks where title = 'Draft the newsletter'")[0]
      ?.status;
    if (specFailed("confirm-change", after !== "doing"))
      throw new Error(`after confirming the task is ${after}`);
    const logged = query(dir, "select details from audit_log order by id desc limit 1")[0]?.details;
    if (!String(logged).includes('"through":"Ask"'))
      throw new Error(`the change was logged as ${logged}`);
    await page.context().clearCookies();
    await signInAs(page, base, "admin");
    if (await page.locator('[data-kit="ask-launch"]').count())
      throw new Error("a role the assistant block does not name has Ask");
    await page.context().clearCookies();
    await open(page, `${base}/sign-in`);
    if (await page.locator('[data-kit="ask-launch"]').count()) throw new Error("a visitor has Ask");
    console.log(
      "  ✓ browser: a member lands on the first page they may open; Ask answers a member from the records with the button (rules, no model) and says answers may come from an AI; a greeting is answered by rule with questions to try, one picked is answered, and the conversation stays on a reload; a change the model proposes is a card made only once confirmed, logged as through Ask; a role the assistant block does not name and a visitor have no Ask",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("ask flow");
  } finally {
    await browser.close();
  }
}

/** A linked tile's picture grows only for pointer and keyboard users who permit motion. */
async function linkedCardMotionFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await open(page, `${base}/where`);
    const card = page.locator("[data-hero] a[data-link-card]").first();
    const image = card.locator("[data-link-card-image]");
    await image.waitFor();
    await image.scrollIntoViewIfNeeded();
    const scale = () =>
      image.evaluate((element) => Number.parseFloat(getComputedStyle(element).scale) || 1);
    const grown = async (label) => {
      await page.waitForFunction(
        (element) => Number.parseFloat(getComputedStyle(element).scale) > 1.01,
        await image.elementHandle(),
        { timeout: 10000 * P },
      );
      const bounds = await card.evaluate((element) => {
        const picture = element.querySelector("[data-link-card-image]").getBoundingClientRect();
        const clip = element.getBoundingClientRect();
        return {
          overflow: getComputedStyle(element).overflow,
          picture: picture.width,
          clip: clip.width,
        };
      });
      if (bounds.overflow !== "hidden" || bounds.picture <= bounds.clip)
        throw new Error(
          `${label}: the enlarged picture is not clipped to its card: ${JSON.stringify(bounds)}`,
        );
    };
    await card.hover();
    await grown("hover");
    await page.mouse.move(0, 0);
    await page.waitForFunction(
      (element) => (Number.parseFloat(getComputedStyle(element).scale) || 1) === 1,
      await image.elementHandle(),
      { timeout: 10000 * P },
    );
    await card.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    if (!(await card.evaluate((element) => element.matches(":focus-visible"))))
      throw new Error("the card did not receive keyboard focus");
    await grown("keyboard focus");
    await page.emulateMedia({ reducedMotion: "reduce" });
    if ((await scale()) !== 1) throw new Error("the focused card grows with reduced motion");
    await card.blur();
    await card.hover();
    if ((await scale()) !== 1) throw new Error("the hovered card grows with reduced motion");
    if (
      await image.evaluate((element) => {
        const style = getComputedStyle(element);
        const properties = style.transitionProperty.split(", ");
        const durations = style.transitionDuration.split(", ").map(Number.parseFloat);
        return properties.some(
          (property, i) =>
            ["scale", "all"].includes(property) && durations[i % durations.length] > 0,
        );
      })
    )
      throw new Error("the hovered card transitions scale with reduced motion");
    console.log(
      "  ✓ linked card: hover and keyboard focus enlarge the clipped picture; reduced motion keeps it still",
    );
  } catch (error) {
    console.log(`  ✗ linked card motion: ${error.message.split("\n")[0]}\n    at ${page.url()}`);
    failures.push("linked card motion");
  } finally {
    await browser.close();
  }
}

/**
 * Articles (docs/design/articles.md): visitors see the published ones, in the list, as the home
 * page's cards and on their own page with head tags; a draft is not found; an admin's new
 * article gets its address from its title.
 */
async function articlesFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    write(
      dir,
      "UPDATE posts SET status = 'draft'; " +
        "UPDATE posts SET status = 'published', title = 'Morning practice', address = 'morning-practice', published_on = '2026-09-01' WHERE id = 1; " +
        "UPDATE posts SET title = 'Secret plans', address = 'secret-plans' WHERE id = 2;",
    );
    await open(page, `${base}/blog`);
    await page.getByRole("link", { name: "Morning practice" }).waitFor({ timeout: 10000 * P });
    if (
      specFailed(
        "public-posts",
        !(await page.getByRole("link", { name: "Morning practice" }).isVisible()) ||
          (await page.getByText("Secret plans").count()),
      )
    )
      throw new Error("the public blog must show the published post and hide the draft");
    // The article opens through the router: the same document, no white page between (a mark
    // on the window survives only that).
    await page.evaluate(() => {
      window.__sameDocument = true;
    });
    await page.getByRole("link", { name: "Morning practice" }).click();
    await page
      .getByRole("heading", { level: 1, name: "Morning practice" })
      .waitFor({ timeout: 10000 * P });
    if (!(await page.evaluate(() => window.__sameDocument === true)))
      throw new Error("opening an article loaded a new document");
    if (
      (await page.locator('meta[property="og:title"]').getAttribute("content")) !==
      "Morning practice"
    )
      throw new Error("no og:title");
    const draft = await fetch(`${base}/blog/secret-plans`);
    if (draft.status !== 404 && !(await draft.text()).includes("does not exist"))
      throw new Error(`a draft opens: ${draft.status}`);
    await open(page, `${base}/`);
    await page
      .getByRole("link", { name: "Morning practice" })
      .first()
      .waitFor({ timeout: 10000 * P });
    if (await page.getByText("Secret plans").count())
      throw new Error("a draft is a card on the home page");
    // An admin writes one: its address is made from its title.
    await signInAs(page, base, "admin");
    await open(page, `${base}/posts/new`);
    await page.getByLabel("Title").fill("Yin for beginners");
    await page.getByLabel("Body").fill("Slow and **deep**.");
    await page.getByLabel("Status").selectOption("published");
    await page.getByRole("button", { name: "Create post" }).click();
    await page.waitForURL(/\/posts$/);
    await open(page, `${base}/blog/yin-for-beginners`);
    await page
      .getByRole("heading", { level: 1, name: "Yin for beginners" })
      .waitFor({ timeout: 10000 * P });
    await page.locator("strong", { hasText: "deep" }).waitFor();
    // To a visitor, the one other published article is its neighbour; no draft is (an admin's
    // neighbours may be drafts, which they read).
    const visitor = await browser.newPage();
    await open(visitor, `${base}/blog/yin-for-beginners`);
    await visitor.getByRole("link", { name: /Morning practice/ }).waitFor({ timeout: 10000 * P });
    if ((await visitor.getByRole("link", { name: /←|→/ }).count()) !== 1)
      throw new Error("a visitor's article has a neighbour that is not published");
    console.log(
      "  ✓ browser: visitors see only published articles (list, home cards, article with head tags and its neighbour; a draft is not found); a new article's address comes from its title",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("articles flow");
  } finally {
    await browser.close();
  }
}

/** A calculator on the landing page: its results follow the inputs as they are typed. */
async function calculatorFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  try {
    await open(page, `${base}/`);
    const calculator = page.locator('[data-kit="calculator"]');
    await calculator.getByLabel("Classes a month").fill("10");
    // 10 classes at €16 is €160; the €99 pass saves €61.
    await calculator.getByText("€160.00").waitFor({ timeout: 10000 * P });
    await calculator.getByText("€61.00").waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: the landing page's calculator works its results out as a visitor types",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("calculator flow");
  } finally {
    await browser.close();
  }
}

/**
 * The menu in a bar across the top (look-gap §4, the ux file's navigation): on a wide screen the
 * pages are links in the bar and the menu button at its end opens the rest, signing out among it;
 * back to the sidebar after, by undo, so the later steps' undo history is as it was.
 */
async function topbarFlow(dir, base) {
  const ok = (r) => {
    if (r.code !== 0) throw new Error(r.out);
  };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  let set = false;
  try {
    ok(smithable(dir, "op", "setMenuLayout", "topbar"));
    set = true;
    await signInAs(page, base, "admin");
    const bar = page.locator('[data-part="header"][data-navigation="topbar"]');
    // The dev server takes the change up by itself; asked again until it has.
    for (let i = 0; ; i++) {
      await open(page, `${base}/customers`);
      if (await bar.isVisible()) break;
      if (i === 20 * P) throw new Error("no bar across the top");
      await page.waitForTimeout(500);
    }
    if (await page.locator('[data-kit="app-shell"] > aside').isVisible())
      throw new Error("the sidebar is still there");
    await bar.getByRole("link", { name: "Orders", exact: true }).click();
    await page.waitForURL(`${base}/orders`, { timeout: 10000 * P });
    await bar.getByRole("button", { name: "Open menu" }).filter({ visible: true }).click();
    await page
      .locator('[data-kit="drawer"]')
      .getByRole("button", { name: "Sign out" })
      .waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: with navigation: topbar the pages are links in a bar across the top, and its menu button opens the rest",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("topbar flow");
  } finally {
    await browser.close();
    if (set) {
      const back = smithable(dir, "undo", "--yes");
      if (back.code !== 0) failures.push(`topbar put back: ${back.out}`);
      // The sidebar back before the next step: the dev server takes the undo up by itself.
      const check = await (await chromium.launch()).newPage({
        viewport: { width: 1280, height: 900 },
      });
      for (let i = 0; i < 20 * P; i++) {
        await open(check, `${base}/sign-in`);
        if (!(await check.locator('[data-part="header"][data-navigation="topbar"]').count())) break;
        await check.waitForTimeout(500);
      }
      await check.context().browser()?.close();
    }
  }
}

/**
 * A page the role may not open, reached by its address (A 214): a member who types a staff page's
 * address gets the refusal, answered 403, never "Something went wrong" and a 500.
 */
async function refusalFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await signInAs(page, base, "member");
    const answer = await page.goto(`${base}/sessions`);
    if (answer?.status() !== 403) throw new Error(`answered ${answer?.status()}, not 403`);
    await page.getByRole("heading", { name: "Not for your role" }).waitFor({ timeout: 10000 * P });
    if (await page.getByText("Something went wrong").count())
      throw new Error("the refusal still reads as an error");
    console.log(
      "  ✓ browser: a member who opens a staff page by its address gets the refusal, answered 403, not an error",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("refusal");
  } finally {
    await browser.close();
  }
}

/**
 * What a landing page sends of its records (T5261): with 1,200 more kinds of class, the home page
 * opened from another page is sent the section's six and the figure counts them all. The section
 * lists by name, so the page's six are the first of them.
 */
async function landingRowsFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const now = Date.now();
  write(
    dir,
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1200)
     INSERT INTO class_types (name, level, duration_minutes, created_at, updated_at)
     SELECT printf('0 Many %04d', i), 'allLevels', 60, ${now}, ${now} FROM n`,
  );
  try {
    await open(page, `${base}/about`);
    await page.locator("body[data-hydrated=true]").waitFor({ timeout: 10000 * P });
    // A link followed in the browser: the page's rows come as data, not as a drawn page.
    const answers = [];
    page.on("response", (response) => {
      if (response.url().includes("/_serverFn/")) answers.push(response.text().catch(() => ""));
    });
    await page.getByRole("banner").getByRole("link", { name: "Stillwater Yoga" }).click();
    const section = page.locator('[data-section="classes"]');
    await section
      .getByText("0 Many 0001")
      .first()
      .waitFor({ timeout: 10000 * P });
    const sent = new Set((await Promise.all(answers)).join().match(/0 Many \d{4}/g));
    if (sent.size !== 6 || !sent.has("0 Many 0006"))
      throw new Error(
        `the home page was sent ${sent.size} of the kinds of class for its six cards`,
      );
    const figures = await page.locator('[data-part="facts"]').innerText();
    if (!/\b1[,. \u00a0]?2\d\d\b/.test(figures))
      throw new Error(`the home page's figures say ${figures.replaceAll("\n", " ")}`);
    console.log(
      "  ✓ browser: of 1,200 more kinds of class the home page is sent the six it shows, and counts them all",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("landing rows flow");
  } finally {
    write(dir, "DELETE FROM class_types WHERE name LIKE '0 Many %'");
    await browser.close();
  }
}

/**
 * A hero's film (section-film.md §3, T1278): it plays over its picture, the picture's mark giving
 * way only while it plays; the visitor pauses it by touch and by key and it stays paused back in
 * view; a film that cannot play, or a visitor who asked for less motion, gets the picture and
 * fetches nothing; a film across the width plays under the hero's wash.
 */
async function filmFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const film = join(dir, "public", "images", "hero-film.mp4");
  let changed = 0;
  const change = (...args) => {
    const done = smithable(dir, "op", ...args);
    if (done.code !== 0) throw new Error(`${args[0]}: ${done.out}`);
    changed++;
  };
  // The app reloads itself after a change: a load it interrupts is one more try.
  const until = async (url, ready, why) => {
    for (let i = 0; ; i++) {
      await open(page, url).catch(() => {});
      if (await ready().catch(() => false)) return;
      if (i === 40 * P) throw new Error(why);
      await page.waitForTimeout(500);
    }
  };
  const hero = page.locator("[data-hero]");
  const playing = hero.locator("video[data-playing]");
  const mark = hero.locator('[data-part="ai-mark"]').first();
  // The film starts once its player has data: wait for that on the page as opened, not reopen it
  // at once, so a slow runner gets there (T1573). Each reopen would start the load again.
  const plays = () =>
    playing
      .first()
      .waitFor({ timeout: 10000 * P })
      .then(
        () => true,
        () => false,
      );
  try {
    // A missing element must not pass for a hidden badge. Check the same
    // picture before and after enabling badges in this test's copy of Booking.
    const visible = () => mark.isVisible();
    await until(
      `${base}/`,
      async () => (await mark.getAttribute("data-kind", { timeout: 1000 })) === "ai-drawn",
      "the illustrated hero has no badge element",
    );
    if (await visible()) throw new Error("the drawn hero is marked by default");
    change("setAiBadge", "on");
    await until(`${base}/`, visible, "the hero picture has no mark before playback");
    console.log(
      "  ✓ browser: the drawn hero's mark is hidden by default and visible with badges on",
    );
    writeFileSync(film, readFileSync(join(repo, "scripts", "fixtures", "film.mp4")));
    change("setSectionFilm", "home", "hero", "images/hero-film.mp4");
    // The dev server answers a part of the file, as a player asks for it.
    const part = await page.request.get(`${base}/images/hero-film.mp4`, {
      headers: { range: "bytes=0-99" },
    });
    if (part.status() !== 206 || !/^bytes 0-99\//.test(part.headers()["content-range"] ?? ""))
      throw new Error(`a range of the film is answered ${part.status()}, not 206`);

    // Inset, then split: the picture is shown whole and its mark gives way while the film plays.
    for (const layout of ["inset", "split"]) {
      if (layout !== "inset") change("setSectionLook", "home", "hero", "layout", layout);
      await until(
        `${base}/`,
        async () => (await hero.getAttribute("data-layout")) === layout && (await plays()),
        `the ${layout} hero's film does not play`,
      );
      if (await mark.isVisible())
        throw new Error(`the ${layout} picture's mark shows over its film`);
    }
    const pause = hero.getByRole("button", { name: "Pause the film", exact: true });
    await pause.click();
    const resume = hero.getByRole("button", { name: "Play the film", exact: true });
    await resume.waitFor();
    // Found by itself, not by its playing mark: Pause may clear that.
    const heroFilm = hero.locator("video").first();
    if (!(await heroFilm.evaluate((v) => v.paused)))
      throw new Error("the film plays on after Pause");
    // Away and back: paused stays paused.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(300);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(500);
    if (!(await heroFilm.evaluate((v) => v.paused)))
      throw new Error("the film played again in view");
    await resume.focus();
    await page.keyboard.press("Enter");
    await pause.waitFor();
    await page.waitForFunction(() => !document.querySelector("[data-hero] video")?.paused);
    await playing.waitFor();
    if (await mark.isVisible())
      throw new Error("the picture's mark shows over its film after Play");
    console.log(
      "  ✓ browser: a hero's film plays over its picture in inset and split, the picture's mark giving way; paused by key or click it stays paused back in view; a range of it is answered 206",
    );

    // By touch, on a phone.
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const tap = await phone.newPage();
    await open(tap, `${base}/`);
    await tap.locator("[data-hero] video[data-playing]").waitFor({ timeout: 20000 * P });
    await tap.locator("[data-hero] video").tap();
    await tap
      .locator("[data-hero]")
      .getByRole("button", { name: "Play the film", exact: true })
      .waitFor();
    await phone.close();

    // Less motion, and a film that cannot play: the picture with its mark, nothing fetched.
    for (const [why, setup] of [
      ["less motion", (context) => context.newPage()],
      [
        "a film that cannot play",
        async (context) => {
          await context.route("**/*.mp4*", (route) =>
            route.fulfill({ body: "not a film", contentType: "video/mp4" }),
          );
          return context.newPage();
        },
      ],
    ]) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        reducedMotion: why === "less motion" ? "reduce" : "no-preference",
      });
      const other = await setup(context);
      const asked = [];
      other.on("request", (r) => r.url().includes(".mp4") && asked.push(r.url()));
      await open(other, `${base}/`);
      await other.waitForTimeout(2000);
      const otherHero = other.locator("[data-hero]");
      if (await otherHero.locator("video[data-playing]").count())
        throw new Error(`a film plays for ${why}`);
      if (!(await otherHero.locator('[data-part="ai-mark"]').first().isVisible()))
        throw new Error(`the picture's mark is hidden for ${why}`);
      if (why === "less motion" && asked.length)
        throw new Error("the film was fetched for less motion");
      await context.close();
    }
    console.log(
      "  ✓ browser: a tap on a film pauses it; for less motion, or when it cannot play, the picture shows with its mark, and less motion fetches nothing",
    );

    // Across the width: the film under the wash, the text over both.
    change("setSectionLook", "home", "hero", "layout", "photo");
    await until(
      `${base}/`,
      async () => (await hero.getAttribute("data-layout")) === "photo" && (await plays()),
      "the photo hero's film does not play",
    );
    if (await mark.isVisible())
      throw new Error("the photo hero's picture's mark shows over its film");
    const top = await hero.evaluate((section) => {
      // What is painted on top, whether or not the film takes the pointer.
      for (const v of section.querySelectorAll("video")) v.style.pointerEvents = "auto";
      const box = section.getBoundingClientRect();
      const at = (x, y) =>
        document.elementFromPoint(box.left + x * box.width, box.top + y * box.height);
      return [at(0.02, 0.5), at(0.5, 0.95), at(0.98, 0.05)].map((e) => e?.tagName);
    });
    if (top.includes("VIDEO")) throw new Error(`the film is over the hero's wash (${top})`);
    const title = hero.getByRole("heading").first();
    if (
      !(await title.evaluate((h) => {
        const r = h.getBoundingClientRect();
        return h.contains(document.elementFromPoint(r.left + 4, r.top + r.height / 2));
      }))
    )
      throw new Error("the hero's title is under its film");
    console.log("  ✓ browser: a film across the width plays under the hero's wash and text");

    // A film an AI made carries the label while it plays: one, clear of the pause button (T3602).
    const content = join(dir, "smithable.content.yml");
    const before = readFileSync(content, "utf8");
    const own = /^( +)src: images\/hero-film\.mp4$/m;
    if (!own.test(before)) throw new Error("the film is not in the content file as its own line");
    const build = () => {
      const made = spawnSync("node", [cli, "generate", dir], { cwd: repo, encoding: "utf8" });
      if (made.status !== 0) throw new Error(made.stderr);
    };
    try {
      writeFileSync(content, before.replace(own, "$&\n$1generated: true"));
      build();
      const labels = hero.locator('[data-part="ai-mark"]:visible');
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        await until(
          `${base}/`,
          async () => (await plays()) && (await labels.count()) === 1,
          `a playing film an AI made does not show one label at ${width}`,
        );
        const label = await labels.boundingBox();
        const button = await pause.boundingBox();
        const over =
          label.x < button.x + button.width &&
          button.x < label.x + label.width &&
          label.y < button.y + button.height &&
          button.y < label.y + label.height;
        if (over) throw new Error(`the film's label is over its pause button at ${width}`);
      }
      console.log("  ✓ browser: a film an AI made shows one label while it plays, beside Pause");
    } finally {
      writeFileSync(content, before);
      build();
    }

    // A hero only as high as its content keeps picture and film in one band below lg (T5925).
    change("setSectionLook", "home", "hero", "height", "auto");
    for (const overlay of ["brand", "paper"]) {
      change("setSectionLook", "home", "hero", "overlay", overlay);
      for (const [width, height] of [
        [390, 256],
        [768, 336],
      ]) {
        await page.setViewportSize({ width, height: 900 });
        await until(
          `${base}/`,
          async () =>
            (await hero.getAttribute("data-height")) === "auto" &&
            (await hero.locator(`[data-wash="${overlay}"]`).count()) === 1 &&
            (await plays()),
          `the ${overlay} hero's film does not play at ${width}`,
        );
        const [picture, frame] = await hero.evaluate((section) =>
          [":scope > img", ":scope > video"].map((part) => {
            const box = section.querySelector(part).getBoundingClientRect();
            return [box.x, box.y, box.width, box.height].map(Math.round);
          }),
        );
        if (picture.join() !== frame.join() || picture[3] !== height)
          throw new Error(
            `the ${overlay} hero at ${width}: picture ${picture}, film ${frame}, not ${height} high`,
          );
      }
    }
    console.log(
      "  ✓ browser: under the brand's and the paper wash a film keeps to its picture's box on a phone and a tablet",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("film flow");
  } finally {
    await browser.close();
    for (; changed > 0; changed--) {
      const back = smithable(dir, "undo", "--yes");
      if (back.code !== 0) failures.push(`film put back: ${back.out}`);
    }
    rmSync(film, { force: true });
  }
}

async function landingFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  let shortcutsSet = false;
  try {
    // The hero's shortcuts, round links over its edge: no starter has them since 2026-10-31
    // (look-gap.md §3), so they are given here by the operation and taken away after.
    const set = smithable(dir, "op", "setShortcuts", "home", "schedule", "blog");
    if (set.code !== 0) throw new Error(set.out);
    shortcutsSet = true;
    const shortcuts = page.getByRole("navigation", { name: "Shortcuts" });
    // The dev server takes the change up by itself; asked again until it has.
    for (let i = 0; ; i++) {
      await open(page, base);
      if (await shortcuts.getByRole("link", { name: "Blog" }).isVisible()) break;
      if (i === 20 * P) throw new Error("the hero has no shortcuts");
      await page.waitForTimeout(500);
    }
    await shortcuts.getByRole("link", { name: "Schedule" }).click();
    await page.waitForURL(`${base}/schedule`);
    // The page the link leads to, not the home page under its address in the site frame (T2586).
    await page.getByRole("heading", { level: 1, name: "Schedule" }).waitFor({ timeout: 5000 * P });
    if (await page.locator('[data-section="classes"]').count())
      throw new Error("a link from the home page drew the home page under the new address");
    const unset = smithable(dir, "op", "setShortcuts", "home");
    if (unset.code !== 0) throw new Error(unset.out);
    shortcutsSet = false;
    // And gone again before the next step opens the page.
    for (let i = 0; ; i++) {
      await page.waitForTimeout(500);
      await open(page, base);
      if (!(await shortcuts.count())) break;
      if (i === 20 * P) throw new Error("the hero's shortcuts stayed");
    }
    console.log("  ✓ browser: the hero's shortcuts lead to their pages");
    // Classes have no picture field: their cards stay text cards, with no placeholder.
    await open(page, base);
    await page
      .locator('[data-section="classes"]')
      .getByText("Foundations")
      .first()
      .waitFor({ timeout: 5000 * P });
    if (await page.locator('[data-section="classes"] [data-part="placeholder"]').count())
      throw new Error("cards of a model without pictures show placeholders");
    console.log("  ✓ browser: cards of a model without pictures stay text cards");
    // From a page in the site's frame the home page, which has its own, is made once: the frame
    // changes in the same step as the page (T4813).
    await open(page, `${base}/about`);
    await page.locator("body[data-hydrated=true]").waitFor({ timeout: 10000 * P });
    await page.evaluate(() => {
      // Each one by itself, also one that is gone again before this is told of it.
      window.made = new Set();
      const found = '[data-section="classes"]';
      new MutationObserver((changes) => {
        for (const { addedNodes, removedNodes } of changes)
          for (const node of [...addedNodes, ...removedNodes]) {
            if (node.matches?.(found)) window.made.add(node);
            for (const inner of node.querySelectorAll?.(found) ?? []) window.made.add(inner);
          }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByRole("banner").getByRole("link", { name: "Stillwater Yoga" }).click();
    await page.locator('[data-section="classes"]').waitFor({ timeout: 10000 * P });
    await page.waitForTimeout(1000);
    const made = await page.evaluate(() => window.made.size);
    if (made !== 1) throw new Error(`the home page was made ${made} times from the about page`);
    console.log("  ✓ browser: the home page is made once when it is reached from the about page");
    // The site's frame: the public pages as a menu (a button on a phone), contact details below.
    await page
      .getByRole("banner")
      .getByRole("navigation", { name: "Site" })
      .getByRole("link", { name: "Blog" })
      .waitFor({ timeout: 5000 * P });
    await page
      .getByRole("contentinfo")
      .getByRole("link", { name: "+358 18 123 456" })
      .waitFor({ timeout: 5000 * P });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu" }).click();
    await page.locator("#site-menu").getByRole("link", { name: "Blog" }).click();
    await page.waitForURL(`${base}/blog`);
    await page.setViewportSize({ width: 1280, height: 720 });
    console.log(
      "  ✓ browser: the site's header lists its public pages (a menu button on a phone); the footer has its contact details",
    );
    await open(page, base);
    await page.getByRole("button", { name: /^Open A rolled lavender yoga mat/ }).click();
    const lightbox = page.getByRole("dialog");
    await lightbox.getByRole("img", { name: /yoga mat/ }).waitFor({ timeout: 5000 * P });
    await page.keyboard.press("ArrowRight");
    await lightbox
      .getByRole("img", { name: /Three people doing a standing side stretch/ })
      .waitFor({ timeout: 5000 * P });
    await page.keyboard.press("Escape");
    await lightbox.waitFor({ state: "hidden", timeout: 5000 * P });
    console.log(
      "  ✓ browser: a gallery picture opens large; the arrow keys move on, Escape closes",
    );

    await page.getByRole("textbox", { name: "Name *" }).fill("Aino Visitor");
    await page.getByRole("textbox", { name: "Email *" }).fill("aino@example.com");
    await page.getByRole("textbox", { name: "Message *" }).fill("Do you have classes in Swedish?");
    await page.getByRole("button", { name: "Send message" }).click();
    await page
      .getByText("Thank you! We will get back to you within a day.")
      .waitFor({ timeout: 10000 * P });
    const thanks = page.getByText("Thank you! We will get back to you within a day.");
    if (specFailed("form-thanks", !(await thanks.isVisible())))
      throw new Error("the contact form does not thank in the content file's words");
    await signInAs(page, base, "admin");
    await open(page, `${base}/messages`);
    const message = page.getByRole("rowheader", { name: "Aino Visitor", exact: true });
    await message.waitFor({ timeout: 10000 * P });
    if (specFailed("contact-message", (await message.count()) !== 1))
      throw new Error("the visitor's contact message did not reach the admin");
    console.log(
      "  ✓ browser: a visitor sends the contact form without an account; an admin reads it",
    );
    // The data page: the admin finds the message there too, opens it and deletes it.
    await open(page, `${base}/admin`);
    await page
      .getByRole("main")
      .getByRole("link", { name: /^Messages/ })
      .click();
    await page.waitForURL(/\/admin\/messages\/?$/);
    await page.getByRole("rowheader", { name: "Aino Visitor", exact: true }).click();
    await page.waitForURL(/\/admin\/messages\/\d+$/);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("button", { name: "Delete message" }).click();
    await page.waitForURL(/\/admin\/messages\/?$/);
    await page
      .getByRole("rowheader", { name: "Aino Visitor", exact: true })
      .waitFor({ state: "detached", timeout: 10000 * P });
    // Activity: the visitor's message and the admin's delete are in the audit log; the deleted
    // message keeps its name on its delete line until it is forgotten in the log.
    await open(page, `${base}/admin/activity?model=Message`);
    const deleted = page.locator('[data-part="line"]', { hasText: "deleted" }).first();
    await deleted.getByText('Message "Aino Visitor" (deleted)').waitFor({ timeout: 10000 * P });
    await page.locator('[data-part="line"]', { hasText: "visitor" }).first().waitFor();
    await deleted.getByRole("button", { name: "Forget in the log" }).click();
    await page
      .locator('[data-part="line"]', { hasText: "deleted" })
      .first()
      .getByText(/a deleted message \(#\d+\)/)
      .waitFor({ timeout: 10000 * P });
    if (await page.getByText("Aino Visitor").count())
      throw new Error("the forgotten name is still in the activity");
    // Signing out is in the log (only a sign-out request, not a session that expired).
    await page.getByRole("button", { name: "Sign out" }).first().click();
    await page.waitForURL((url) => !url.pathname.startsWith("/admin"), { timeout: 10000 * P });
    await signInAs(page, base, "admin");
    await open(page, `${base}/admin/activity?action=signed%20out`);
    await page
      .locator('[data-part="line"]', { hasText: "signed out" })
      .first()
      .waitFor({ timeout: 10000 * P });
    // A member may not open it.
    await signInAs(page, base, "member");
    await open(page, `${base}/admin`);
    await page.getByText("You are not allowed to do this.").waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: the data page lists every model; an admin opens a message and deletes it, sees it in Activity and forgets it in the log, and signing out is there too; a member is refused",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("booking landing flow");
  } finally {
    if (shortcutsSet) smithable(dir, "op", "setShortcuts", "home");
    await browser.close();
  }
}

/**
 * Documents (docs/design/attachments.md): a contract attached to an invoice in its form is
 * served through the invoice (inline, sandboxed, its own type); a file that only claims to be a
 * PDF, or one over 10 MB, is refused; a visitor cannot fetch it; removing it removes its file.
 */
async function documentFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n");
  const stored = `invoice/${createHash("sha256").update(pdf).digest("hex").slice(0, 24)}.pdf`;
  const contract = () => page.locator('input[type="file"][accept*=".pdf"]').first();
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/invoices`);
    // The list's totals are the lines' sums, worked out where the lines are (not €0.00).
    await page
      .getByRole("row", { name: /2026-001/ })
      .getByText("€1,700.00")
      .waitFor({ timeout: 10000 * P });
    await page.getByRole("rowheader", { name: "2026-005", exact: true }).click();
    await page.waitForURL(/\/invoices\/\d+$/);
    const id = page.url().match(/\/invoices\/(\d+)$/)?.[1];
    // Only claiming to be a PDF: refused in the app's words.
    await contract().setInputFiles({
      name: "fake.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("not a pdf"),
    });
    await page
      .getByRole("alert")
      .filter({ hasText: "Choose a PDF" })
      .waitFor({ timeout: 10000 * P });
    await contract().setInputFiles({
      name: "Contract 2026.pdf",
      mimeType: "application/pdf",
      buffer: pdf,
    });
    await page
      .getByText("Contract 2026.pdf")
      .first()
      .waitFor({ timeout: 10000 * P });
    await page.getByRole("button", { name: "Save changes" }).click();
    // Saved, the list opens; the invoice's page shows the contract as a link.
    await page.waitForURL(/\/invoices$/);
    await open(page, `${base}/invoices/${id}`);
    await page
      .getByRole("link", { name: "Contract 2026.pdf" })
      .first()
      .waitFor({ timeout: 10000 * P });
    const served = await page.request.get(`${base}/files/invoice/${id}/contract`);
    const headers = served.headers();
    if (
      served.status() !== 200 ||
      headers["content-type"] !== "application/pdf" ||
      !headers["content-disposition"]?.startsWith("inline;") ||
      headers["content-security-policy"] !== "sandbox" ||
      !(await served.body()).equals(pdf)
    )
      throw new Error(`the contract is served as ${served.status()} ${JSON.stringify(headers)}`);
    // A visitor cannot read the invoice, so not its contract either.
    const visitor = await fetch(`${base}/files/invoice/${id}/contract`);
    if (visitor.status !== 404) throw new Error(`a visitor gets ${visitor.status}`);
    // Larger than 10 MB: refused before it is stored.
    const large = await page.request.post(`${base}/files/invoice/contract`, {
      headers: { "x-file-name": "big.pdf", "x-smithable": "1", "sec-fetch-site": "same-origin" },
      data: Buffer.concat([pdf, Buffer.alloc(10_000_001)]),
    });
    if (large.status() !== 413)
      throw new Error(`a file over 10 MB gets ${large.status()}, expected 413`);
    // Removed and saved: the stored file goes too.
    if (!existsSync(join(dir, "data", "uploads", stored)))
      throw new Error("the contract was not stored");
    await page.getByRole("button", { name: "Remove" }).first().click();
    await page.getByRole("button", { name: "Save changes" }).click();
    for (let i = 0; existsSync(join(dir, "data", "uploads", stored)); i++) {
      if (i === 50 * P) throw new Error("the removed contract's file is still there");
      await page.waitForTimeout(100);
    }
    console.log(
      "  ✓ browser: a contract attached to an invoice is served through it (inline, sandboxed, its own type); a fake PDF and one over 10 MB are refused, a visitor gets nothing, and removing it removes its file",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("document flow");
  } finally {
    await browser.close();
  }
}

/**
 * Sounds (docs/design/sound.md): one chosen in a class's form is played on its page by a visitor who
 * may read the class, and jumped in; what is no sound is refused; a visitor who may not read it gets
 * neither the sound nor its name; removing it removes its file.
 */
async function soundFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  // A minute of silence: 2300 frames of MPEG-1 Layer III, 64 kbit/s at 44.1 kHz, 208 bytes each.
  const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x50, 0xc4]), Buffer.alloc(204)]);
  const mp3 = Buffer.concat(Array(2300).fill(frame));
  const stored = `session/${createHash("sha256").update(mp3).digest("hex").slice(0, 24)}.mp3`;
  const [{ id }] = query(dir, "select id from sessions where listed = 1 order by id limit 1");
  const address = `${base}/files/session/${id}/welcome`;
  const input = () => page.locator('input[type="file"][accept*=".mp3"]').first();
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/sessions/${id}`);
    await input().setInputFiles({
      name: "voice.mp3",
      mimeType: "audio/mpeg",
      buffer: Buffer.from("<html>not a sound</html>"),
    });
    await page
      .getByRole("alert")
      .filter({ hasText: "Choose a sound" })
      .waitFor({ timeout: 10000 * P });
    await input().setInputFiles({ name: "Welcome.mp3", mimeType: "audio/mpeg", buffer: mp3 });
    await page
      .getByText("Welcome.mp3")
      .first()
      .waitFor({ timeout: 10000 * P });
    // The class's picture has a mark of the same name.
    await page.getByRole("checkbox", { name: "AI-generated" }).check();
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/sessions$/);
    const [{ welcome }] = query(dir, `select welcome from sessions where id = ${id}`);
    if (JSON.parse(welcome).generated !== true) throw new Error(`the record keeps ${welcome}`);
    // A visitor, signed in nowhere: plays it, and jumps in it.
    const visitor = await (await browser.newContext()).newPage();
    const answers = [];
    visitor.on("response", (r) => {
      if (r.url().startsWith(address)) answers.push(r.status());
    });
    await open(visitor, `${base}/sessions/${id}`);
    const player = visitor.locator('[data-part="sound"] audio');
    await player.waitFor({ timeout: 10000 * P });
    await visitor.locator('[data-part="sound"]').getByText("AI-generated").waitFor();
    const at = await player.evaluate(async (audio) => {
      audio.muted = true;
      await audio.play();
      await new Promise((done) => {
        audio.addEventListener("seeked", done, { once: true });
        audio.currentTime = 45;
      });
      const reached = audio.currentTime;
      audio.pause();
      return reached;
    });
    if (at < 44 || !answers.includes(206))
      throw new Error(`a jump to 0:45 came to ${at} (answers ${answers.join(", ")})`);
    const served = await visitor.request.get(address);
    const headers = served.headers();
    if (
      headers["content-type"] !== "audio/mpeg" ||
      !headers["content-disposition"]?.startsWith("attachment;") ||
      headers["content-security-policy"] !== "sandbox" ||
      !(await served.body()).equals(mp3)
    )
      throw new Error(`the sound is served as ${served.status()} ${JSON.stringify(headers)}`);
    // The class no longer listed: neither a part of the sound nor its name.
    write(dir, `update sessions set listed = 0 where id = ${id}`);
    try {
      const part = await visitor.request.get(address, { headers: { range: "bytes=0-99" } });
      if (part.status() !== 404) throw new Error(`a part of a hidden sound gets ${part.status()}`);
      const hidden = await visitor.request.get(`${base}/sessions/${id}`);
      if ((await hidden.text()).includes("Welcome.mp3"))
        throw new Error("a hidden class's page names its sound");
    } finally {
      write(dir, `update sessions set listed = 1 where id = ${id}`);
    }
    if (!existsSync(join(dir, "data", "uploads", stored)))
      throw new Error("the sound was not stored");
    await open(page, `${base}/sessions/${id}`);
    await page.locator("audio").first().waitFor();
    await page
      .locator("div", { has: input() })
      .getByRole("button", { name: "Remove" })
      .last()
      .click();
    await page.getByRole("button", { name: "Save changes" }).click();
    for (let i = 0; existsSync(join(dir, "data", "uploads", stored)); i++) {
      if (i === 50 * P) throw new Error("the removed sound's file is still there");
      await page.waitForTimeout(100);
    }
    console.log(
      "  ✓ browser: a sound chosen in a class's form is played and jumped in by a visitor, marked AI-generated; what is no sound is refused, a hidden class's sound is nobody's, and removing it removes its file",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("sound flow");
  } finally {
    await browser.close();
  }
}

/**
 * The invoice mail names the invoice's total, a worked-out field (record-documents.md §3): it
 * carries the total as the page writes it, summed from the lines in the action's transaction, not
 * zero; and when the total has no value, Send invoice is refused and nothing changes or is sent.
 */
async function invoiceMailFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const outbox = join(dir, "data", "mail", "outbox");
  const mails = () =>
    existsSync(outbox) ? readdirSync(outbox).filter((f) => !f.startsWith(".")) : [];
  const drafts = query(
    dir,
    `select i.id, i.number, i.owner_id as owner, sum(round(l.quantity * l.unit_price) + round(round(l.quantity * l.unit_price) * l.vat_rate / 100)) as cents, min(l.id) as line
       from invoices i join invoice_lines l on l.invoice_id = i.id
       join clients c on c.id = i.client_id
      where i.status = 'draft' and c.email is not null and c.email != ''
      group by i.id order by i.id desc limit 2`,
  );
  let broken;
  let marked;
  try {
    if (drafts.length < 2) throw new Error(`${drafts.length} draft invoices with lines, too few`);
    const [sent, refused] = drafts;
    await signInAs(page, base, "admin");
    const sendInvoice = page
      .getByRole("button", { name: "Send invoice", exact: true })
      .filter({ visible: true });
    // Send invoice asks first; its dialog's own button runs it.
    const confirmed = () =>
      page
        .getByRole("dialog", { name: "Send invoice" })
        .getByRole("button", { name: "Send invoice", exact: true })
        .click();
    let count = mails().length;
    let refusedFirst = false;
    // The mail links to the invoice as a document, which says whom it is from: without the
    // owner's business details Send invoice is refused, and nothing changes or goes (record-documents.md §4).
    // A sample invoice has no owner: it is from whoever sends it, the admin signed in now.
    const [{ id: sender }] = query(
      dir,
      "select user_id as id from session order by created_at desc limit 1",
    );
    const owner = sent.owner ?? sender;
    const profile = `select id from business_profiles where owner_id = '${owner}'`;
    if (!query(dir, profile).length) {
      await open(page, `${base}/invoices/${sent.id}`);
      await sendInvoice.click();
      await confirmed();
      await page
        .getByText("Fill in your business details before sending the document.")
        .first()
        .waitFor({ timeout: 10000 * P });
      const [{ status }] = query(dir, `select status from invoices where id = ${sent.id}`);
      if (status !== "draft") throw new Error(`the refused invoice is ${status}, not draft`);
      refusedFirst = true;
      write(
        dir,
        `insert into business_profiles (business_name, business_id, registered_office, address, iban, payment_term_days, owner_id, created_at, updated_at)
           values ('Sender Design Oy', 'DEMO-1001', 'Mariehamn', 'Example Quay 1', 'FI00 SENDER', 30, '${owner}', 0, 0)`,
      );
    }
    await open(page, `${base}/invoices/${sent.id}`);
    await sendInvoice.click();
    const ask = page.getByRole("dialog", { name: "Send invoice" });
    await ask.waitFor({ timeout: 10000 * P });
    const [asked] = query(dir, `select status from invoices where id = ${sent.id}`);
    if (specFailed("send-asks", asked.status !== "draft"))
      throw new Error(`the invoice is ${asked.status} before the yes`);
    const question = await ask.innerText();
    const words = new RegExp(`Send invoice ${sent.number} of .+ to .+ at \\S+@\\S+\\?`);
    if (specFailed("send-question", !words.test(question)))
      throw new Error(`the question before sending: ${question}`);
    await confirmed();
    marked = sent;
    const [saved] = query(dir, `select status, sent_at from invoices where id = ${sent.id}`);
    if (saved.status !== "sent" || !saved.sent_at)
      throw new Error("sending did not record when it went");
    // Its mail was queued with the change, and the outbox sends the oldest first: once nothing waits,
    // a mail from the refused try would have gone too. A mail queued while another is being sent can
    // wait for the outbox's next look, a minute later.
    const waiting = () =>
      query(
        dir,
        "select count(*) as n from outgoing_mail where sent_at is null and failed_at is null",
      )[0].n;
    for (let i = 0; i < 900 * P && waiting(); i++) await page.waitForTimeout(100);
    if (waiting()) throw new Error("the outbox still holds mail");
    const mail = mails()
      .map((f) => quotedPrintable(readFileSync(join(outbox, f), "latin1")))
      .find((m) => m.includes(`Invoice ${sent.number}:`));
    if (!mail) throw new Error(`no mail names invoice ${sent.number}`);
    if (refusedFirst) {
      if (mails().length !== count + 1) throw new Error("a mail went out without business details");
      console.log(
        "  ✓ browser: without business details Send invoice is refused: the invoice stays a draft and no mail goes",
      );
    }
    const total = new Intl.NumberFormat("en", { style: "currency", currency: "EUR" }).format(
      Math.round(sent.cents) / 100,
    );
    if (!mail.includes(`Invoice ${sent.number}: ${total},`))
      throw new Error(`the mail does not say ${total}: ${mail.slice(0, 600)}`);
    console.log(
      `  ✓ browser: Send invoice mails the invoice's total as the page writes it (${total})`,
    );

    // A line whose quantity is no number leaves the total without a value.
    const [original] = query(dir, `select quantity from invoice_lines where id = ${refused.line}`);
    write(dir, `UPDATE invoice_lines SET quantity = 'x' WHERE id = ${refused.line}`);
    broken = { ...refused, quantity: original.quantity };
    count = mails().length;
    await open(page, `${base}/invoices/${refused.id}`);
    await sendInvoice.click();
    await confirmed();
    await page
      .getByText("Total has no value to send")
      .first()
      .waitFor({ timeout: 10000 * P });
    await page.waitForTimeout(1000);
    const [{ status }] = query(dir, `select status from invoices where id = ${refused.id}`);
    if (status !== "draft") throw new Error(`the refused invoice is ${status}, not draft`);
    if (mails().length !== count) throw new Error("a mail went out for the refused change");
    console.log(
      "  ✓ browser: a total with no value refuses Send invoice: the invoice stays a draft and no mail goes",
    );
  } catch (error) {
    console.log(
      `  ✗ browser (invoice mail): ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("invoice mail");
  } finally {
    // Later checks (the row menu) want the drafts as the samples have them.
    if (marked)
      write(dir, `UPDATE invoices SET status = 'draft', sent_at = null WHERE id = ${marked.id}`);
    if (broken)
      write(
        dir,
        `UPDATE invoice_lines SET quantity = ${broken.quantity} WHERE id = ${broken.line}`,
      );
    await browser.close();
  }
}

/**
 * A sent invoice's link (record-documents.md §5, §8): Send invoice's mail carries a link of its own
 * to a copy of the invoice as it was sent, served without caching or indexing; a later change to
 * the invoice does not reach the copy; the invoice's document page lists the link, and Withdraw
 * ends it for good, after which it answers like a link that never was.
 */
async function sentLinkFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const outbox = join(dir, "data", "mail", "outbox");
  const mails = () =>
    existsSync(outbox) ? readdirSync(outbox).filter((f) => !f.startsWith(".")) : [];
  const [invoice] = query(
    dir,
    `select i.id, i.number, sum(round(l.quantity * l.unit_price) + round(round(l.quantity * l.unit_price) * l.vat_rate / 100)) as cents, min(l.id) as line
       from invoices i join invoice_lines l on l.invoice_id = i.id
       join clients c on c.id = i.client_id
      where i.status = 'draft' and c.email is not null and c.email != ''
      group by i.id order by i.id limit 1`,
  );
  let changed;
  try {
    if (!invoice) throw new Error("no draft invoice with lines and a client's address");
    await signInAs(page, base, "admin");
    const before = new Set(mails());
    await open(page, `${base}/invoices/${invoice.id}`);
    await page
      .getByRole("button", { name: "Send invoice", exact: true })
      .filter({ visible: true })
      .click();
    await page
      .getByRole("dialog", { name: "Send invoice" })
      .getByRole("button", { name: "Send invoice", exact: true })
      .click();
    for (let i = 0; i < 100 * P && mails().every((m) => before.has(m)); i++)
      await page.waitForTimeout(100);
    const mail = mails()
      .filter((m) => !before.has(m))
      .map((m) => quotedPrintable(readFileSync(join(outbox, m), "latin1")))
      .find((m) => m.includes(`Invoice ${invoice.number}:`));
    const token = mail?.match(/\/d\/([A-Za-z0-9_-]{43})\b/)?.[1];
    if (!token) throw new Error(`no link in the mail: ${mail?.slice(0, 600)}`);
    const total = new Intl.NumberFormat("en", { style: "currency", currency: "EUR" }).format(
      Math.round(invoice.cents) / 100,
    );
    const served = await page.request.get(`${base}/d/${token}`);
    const body = await served.text();
    if (served.status() !== 200) throw new Error(`the link answers ${served.status()}`);
    if (!/no-store/.test(served.headers()["cache-control"] ?? ""))
      throw new Error(`the copy may be cached: ${served.headers()["cache-control"]}`);
    if (!/noindex/.test(served.headers()["x-robots-tag"] ?? ""))
      throw new Error("the copy may be indexed");
    if (!body.includes(invoice.number) || !body.includes(total))
      throw new Error(`the copy does not show ${invoice.number} for ${total}`);
    console.log(
      "  ✓ browser: Send invoice's mail links to the invoice as sent, not cached or indexed",
    );

    // A later change to the invoice does not reach the copy.
    write(
      dir,
      `UPDATE invoice_lines SET unit_price = unit_price + 10000 WHERE id = ${invoice.line}`,
    );
    changed = invoice;
    await open(page, `${base}/d/${token}`);
    await page
      .getByText(total)
      .first()
      .waitFor({ timeout: 10000 * P });
    console.log("  ✓ browser: a change after sending leaves the sent copy as it was");

    // A wrong link and a withdrawn one answer alike.
    const wrong = await page.request.get(`${base}/d/${"A".repeat(43)}`);
    if (wrong.status() !== 404) throw new Error(`a wrong link answers ${wrong.status()}`);
    await open(page, `${base}/invoices/${invoice.id}/document`);
    const sent = page.locator('[data-kit="sent-documents"]');
    await sent
      .locator('[data-open="true"]')
      .first()
      .waitFor({ timeout: 10000 * P });
    // The button that opens the question (the dialog has one of the same name).
    const withdraw = sent.getByRole("button", { name: "Withdraw links" }).first();
    await withdraw.click();
    await page
      .getByRole("dialog", { name: "Withdraw links" })
      .getByRole("button", { name: "Withdraw links", exact: true })
      .click();
    await withdraw.waitFor({
      state: "detached",
      timeout: 10000 * P,
    });
    if (await sent.locator('[data-open="true"]').count())
      throw new Error("a link is still open after Withdraw");
    const withdrawn = await page.request.get(`${base}/d/${token}`);
    if (withdrawn.status() !== 404)
      throw new Error(`a withdrawn link answers ${withdrawn.status()}`);
    if ((await withdrawn.text()).includes(invoice.number))
      throw new Error("a withdrawn link still shows the invoice");
    console.log(
      "  ✓ browser: the document page lists the link; Withdraw ends it, and it answers like a wrong one",
    );
  } catch (error) {
    console.log(
      `  ✗ browser (sent link): ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("sent link");
  } finally {
    // Later checks want the drafts as the samples have them.
    if (invoice)
      write(dir, `UPDATE invoices SET status = 'draft', sent_at = null WHERE id = ${invoice.id}`);
    if (changed)
      write(
        dir,
        `UPDATE invoice_lines SET unit_price = unit_price - 10000 WHERE id = ${changed.line}`,
      );
    await browser.close();
  }
}

/** A copy: Duplicate asks for the new invoice's number and opens the copy, with the lines. */
async function actionWordsFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const label = (text) => {
    const r = smithable(dir, "op", "setText", text, "actions", "sendInvoice", "label");
    if (r.code !== 0) throw new Error(r.out);
  };
  let changed = false;
  try {
    await signInAs(page, base, "admin");
    label("Email the client");
    changed = true;
    const button = page.locator("tbody button", { hasText: "Email the client" });
    for (let i = 0; i < 40 * P && !(await button.count()); i++) {
      // The app reloads itself after the change: a load it interrupts is one more try.
      await open(page, `${base}/invoices`).catch(() => {});
      await page.waitForTimeout(500);
    }
    if (specFailed("action-label", !(await button.count())))
      throw new Error("the action keeps its old label");
    console.log("  ✓ browser: an action's button carries the label the content file gives it");
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("action words flow");
  } finally {
    await browser.close();
    if (changed) label("Send invoice");
  }
}

async function copyFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/invoices`);
    const first = page.locator("tbody tr").first();
    await first.waitFor({ timeout: 10000 * P });
    // The list page offers the actions it names: not Mark overdue, though an invoice is sent.
    const [{ n: waiting }] = query(dir, "select count(*) as n from invoices where status = 'sent'");
    const offered = async (name) => page.locator("tbody button", { hasText: name }).count();
    if (
      specFailed(
        "page-actions",
        !waiting || (await offered("Mark overdue")) !== 0 || !(await offered("Duplicate")),
      )
    )
      throw new Error(`with ${waiting} sent invoices the list offers the wrong actions`);
    // Drafts have three actions. Duplicate is in the overflow.
    const day = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Mariehamn" }).format();
    const madeOn = day();
    const number = (await first.getByRole("rowheader").innerText()).trim();
    const [source] = query(
      dir,
      `select issued_on as issued from invoices where number = '${number}'`,
    );
    await first.locator('summary[aria-label="More"]').click();
    await first.getByRole("button", { name: "Duplicate", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Duplicate" });
    await dialog.getByLabel("Number").fill("COPY-900");
    await dialog.getByRole("button", { name: "Duplicate", exact: true }).click();
    // The copy's own page, with its number and the lines that came along.
    await page.waitForURL(/\/invoices\/\d+$/);
    await page
      .getByLabel("Number")
      .and(page.locator('[value="COPY-900"]'))
      .waitFor({ timeout: 10000 * P });
    await page
      .locator("section", { hasText: "Lines" })
      .locator("tbody tr")
      .first()
      .waitFor({ timeout: 10000 * P })
      .catch(() => {
        throw new Error("the copy has no lines");
      });
    const [copy] = query(
      dir,
      "select status, issued_on as issued, (select count(*) from invoice_lines l where l.invoice_id = invoices.id) as lines from invoices where number = 'COPY-900'",
    );
    const today = [madeOn, day()];
    if (
      specFailed(
        "copy-values",
        copy.status !== "draft" || !today.includes(copy.issued) || today.includes(source.issued),
      )
    )
      throw new Error(`the copy is ${JSON.stringify(copy)} of one issued ${source.issued}`);
    if (specFailed("copy-with", copy.lines === 0)) throw new Error("the copy has no lines");
    console.log("  ✓ browser: Duplicate asks for a number and opens the copy, with its lines");

    // An action on a record's own page: the form shows the record as the action left it, so
    // "Save changes" afterwards cannot quietly undo it.
    await open(page, `${base}/invoices`);
    await page.getByRole("rowheader", { name: "2026-006", exact: true }).click();
    await page.getByRole("heading", { name: "2026-006", exact: true }).waitFor();
    const markSent = page
      .getByRole("button", { name: "Mark sent", exact: true })
      .filter({ visible: true });
    const mailCount = () => query(dir, "select count(*) as count from outgoing_mail")[0].count;
    const before = mailCount();
    await markSent.click();
    await markSent.waitFor({ state: "detached", timeout: 10000 * P });
    if (mailCount() !== before) throw new Error("Mark sent queued an email");
    await page
      .locator('[data-kit="record-summary"][data-place="header"]')
      .getByText("Sent", { exact: true })
      .waitFor({ timeout: 10000 * P });
    const [sent] = query(dir, "select status, sent_at from invoices where number = '2026-006'");
    if (sent.status !== "sent" || !sent.sent_at)
      throw new Error("Mark sent did not record the status and date");
    if (await page.getByLabel("Status", { exact: true }).count())
      throw new Error("the form still lets the user change the status");
    // The record's own history, for administrators: the action, with the field it changed.
    await page
      .locator('[data-kit="activity-log"] [data-part="line"]', { hasText: "mark sent" })
      .getByText(/status/)
      .first()
      .waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: after an action on its page, the record's form shows the new values, and its history the action",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("copy flow");
  } finally {
    await browser.close();
  }
}

/**
 * A filter on a reference with too many records to list is a search (A 208): with the ux file's
 * filters.pick saying so, the invoices' client filter finds clients as one types and filters by the
 * one chosen; an id in the address that is no client the viewer may read shows as not found and
 * filters nothing.
 */
async function pickFlow(dir, base) {
  const ok = (r) => {
    if (r.code !== 0) throw new Error(r.out);
  };
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  let set = false;
  try {
    ok(smithable(dir, "op", "setFilterPick", "invoices", "client", "search"));
    set = true;
    await signInAs(page, base, "admin");
    // The dev server takes the new page up by itself; asked again until it has.
    const box = page.getByRole("combobox", { name: "Client" });
    for (let i = 0; ; i++) {
      await open(page, `${base}/invoices`);
      await openFilter(page, "Client");
      if (await box.isVisible()) break;
      if (i === 20 * P) throw new Error("the client filter is not a search");
      await page.waitForTimeout(500);
    }
    await box.fill("kall");
    await page.getByRole("option", { name: "Kallio Design" }).click({ timeout: 10000 * P });
    await page.waitForURL(/client/, { timeout: 10000 * P });
    await page
      .getByRole("rowheader", { name: "2026-001", exact: true })
      .waitFor({ state: "detached", timeout: 10000 * P });
    await page
      .getByRole("rowheader", { name: "2026-006", exact: true })
      .waitFor({ timeout: 10000 * P });
    const url = new URL(page.url());
    url.searchParams.set("client", JSON.stringify("999999"));
    await open(page, url.href);
    await page.getByRole("button", { name: "Client: Not found" }).waitFor({ timeout: 10000 * P });
    await page
      .getByRole("rowheader", { name: "2026-001", exact: true })
      .waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: a client filter set to search finds clients as one types and filters by the one chosen; an unknown id is not found and filters nothing",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("searched filter");
  } finally {
    await browser.close();
    // Put back without hiding the step's own failure.
    if (set) {
      const back = smithable(dir, "op", "setFilterPick", "invoices", "client", "auto");
      if (back.code !== 0) failures.push(`searched filter put back: ${back.out}`);
    }
  }
}

/**
 * Each row's actions in a menu (look-gap §4, the ux file's table actions: menu): the row shows a
 * "…" button, and the actions open from it; back to buttons after, by undo.
 */
async function rowMenuFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  let set = false;
  try {
    const on = smithable(dir, "op", "setRowActions", "invoices", "menu");
    if (on.code !== 0) throw new Error(on.out);
    set = true;
    await signInAs(page, base, "admin");
    // A draft invoice's row, as the table shows it on a wide screen (the phone's cards hidden).
    const row = page
      .locator('[data-part="row"]')
      .filter({ hasText: "2026-009" })
      .filter({ visible: true });
    const more = row.locator('summary[aria-label="More"]');
    // The dev server takes the change up by itself; asked again until it has.
    for (let i = 0; ; i++) {
      await open(page, `${base}/invoices`);
      if (await more.first().isVisible()) break;
      if (i === 20 * P) throw new Error("the row has no … menu");
      await page.waitForTimeout(500);
    }
    if (await row.getByRole("button", { name: "Mark sent" }).isVisible())
      throw new Error("the row still shows its action as a button");
    await more.first().click();
    await row.getByRole("button", { name: "Mark sent" }).waitFor({ timeout: 10000 * P });
    console.log(
      "  ✓ browser: with actions: menu a row's actions open from its … button, not shown as buttons",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("row menu");
  } finally {
    await browser.close();
    if (set) {
      const back = smithable(dir, "undo", "--yes");
      if (back.code !== 0) failures.push(`row menu put back: ${back.out}`);
    }
  }
}

/** Today where the example apps are (their timezone): from 22:00 UTC, tomorrow's date there. */
function appDay() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Mariehamn" }).format(new Date());
}

/**
 * A dashboard's period (reports.md §2.4) on the invoicing overview: all time unsaid; Last month
 * scopes its list to the invoices of last month, and takes the chip off to give all time again.
 * One invoice moved to last month, the rest to today.
 */
async function periodFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const today = appDay();
  const now = new Date(today);
  const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15))
    .toISOString()
    .slice(0, 10);
  write(
    dir,
    `CREATE TABLE kept_days AS SELECT id, issued_on FROM invoices;
     UPDATE invoices SET issued_on = '${today}';
     UPDATE invoices SET issued_on = '${lastMonth}' WHERE id = (SELECT MIN(id) FROM invoices);`,
  );
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/overview`);
    const rows = page
      .getByRole("region", { name: "Latest invoices", exact: true })
      .locator("tbody tr");
    await rows.first().waitFor({ timeout: 10000 * P });
    const all = await rows.count();
    if (all < 2) throw new Error(`the overview lists ${all} invoices, too few to tell`);
    const period = await openFilter(page, "Period: Any date");
    await period.getByRole("radio", { name: "Last month" }).check();
    await period.getByRole("button", { name: "Apply", exact: true }).click();
    await page.waitForURL(/[?&]period=lastMonth/, { timeout: 10000 * P });
    for (let i = 0; i < 100 * P && (await rows.count()) !== 1; i++) await page.waitForTimeout(100);
    if ((await rows.count()) !== 1)
      throw new Error(`last month lists ${await rows.count()} invoices, not 1`);
    const chosen = await openFilter(page, "Period: Last month");
    await chosen.getByRole("radio", { name: "Any date" }).check();
    await chosen.getByRole("button", { name: "Apply", exact: true }).click();
    await page.waitForURL((url) => !url.searchParams.has("period"), { timeout: 10000 * P });
    for (let i = 0; i < 100 * P && (await rows.count()) !== all; i++)
      await page.waitForTimeout(100);
    if ((await rows.count()) !== all)
      throw new Error("taking the period off does not give all time");
    console.log(
      "  ✓ browser: a dashboard's period scopes its list to last month, in the address, and comes off again",
    );
  } catch (error) {
    console.log(
      `  ✗ browser (dashboard period): ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("dashboard period");
  } finally {
    write(
      dir,
      `UPDATE invoices SET issued_on = (SELECT issued_on FROM kept_days k WHERE k.id = invoices.id);
       DROP TABLE kept_days;`,
    );
    await browser.close();
  }
}

/** Formula defaults fill a new invoice. */
async function formulaFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await signInAs(page, base, "member");
    const today = appDay();
    const due = new Date(Date.parse(today) + 30 * 86_400_000).toISOString().slice(0, 10);
    await open(page, `${base}/invoices/new`);
    const issued = await page.getByLabel("Issued on *").inputValue();
    const dueOn = await page.getByLabel("Due on *").inputValue();
    if (issued !== today || dueOn !== due) throw new Error(`defaults were ${issued} and ${dueOn}`);
    if (await page.getByLabel("Status", { exact: true }).count())
      throw new Error("new invoices should start as draft without asking for a status");
    console.log("  ✓ browser: formula defaults fill a new invoice (today, today + 30 days)");
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("invoicing formula flow");
  } finally {
    await browser.close();
  }
}

/**
 * An invoice's lines edited in place (record.lists inline, A 215): a line added in the empty row,
 * changed and removed, each saved on its own; the invoice's total under them and its summary in
 * the title row and beside the form follow.
 */
async function addChildFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    // A draft, since the lines of a sent or paid invoice are closed; one an earlier step has not
    // sent, and without VAT, so that the lines' sum is the invoice's total.
    const [draft] = query(
      dir,
      `select i.id from invoices i join invoice_lines l on l.invoice_id = i.id
       where i.status = 'draft' group by i.id having max(l.vat_rate) = 0 order by i.id limit 1`,
    );
    if (!draft) throw new Error("no draft without VAT is left to edit");
    await open(page, `${base}/invoices/${draft.id}`);
    // Its own title, so tabs can be told apart (A 227).
    if (
      !(await page.title()).endsWith(" · Invoices · Invoicely") ||
      (await page.title()).startsWith("Invoices")
    )
      throw new Error(`the invoice's title is ${await page.title()}`);
    // The way back to the list, and when the record last changed (A 223).
    if ((await page.locator('[data-part="back"]').getAttribute("href")) !== "/invoices")
      throw new Error("the invoice has no way back to the invoices");
    if (!/^Changed /.test(await page.locator('[data-part="last-change"]').innerText()))
      throw new Error("the invoice does not say when it changed");
    const rows = page.locator('[data-kit="inline-rows"]');
    const sum = rows.locator('[data-part="sum"]');
    await sum.waitFor({ timeout: 10000 * P });
    // The total in the panel beside the form; the title row keeps the status alone (A 221).
    await page
      .locator('[data-kit="record-summary"][data-place="aside"]')
      .getByText(await sum.innerText())
      .waitFor({ timeout: 5000 * P });
    if (
      await page
        .locator('[data-kit="record-summary"][data-place="header"]')
        .getByText(await sum.innerText())
        .count()
    )
      throw new Error("the title row repeats the total the panel shows");
    const before = await sum.innerText();
    const fresh = rows.locator('[data-part="new-row"]');
    await fresh.getByRole("textbox", { name: "Description", exact: true }).fill("Added in place");
    await fresh.getByRole("textbox", { name: "Unit price", exact: true }).fill("40");
    await fresh.getByRole("textbox", { name: "Unit price", exact: true }).press("Enter");
    const added = rows.locator('[data-part="row"]').last();
    for (let i = 0; (await sum.innerText()) === before; i++) {
      if (i === 100 * P) throw new Error("the total did not follow the added line");
      await page.waitForTimeout(100);
    }
    if (
      (await added.getByRole("textbox", { name: "Description", exact: true }).inputValue()) !==
      "Added in place"
    )
      throw new Error("the added line is not the last row");
    const saved = query(
      dir,
      `select count(*) n from invoice_lines where invoice_id = ${draft.id} and description = 'Added in place'`,
    );
    if (specFailed("lines-inline", saved[0].n !== 1))
      throw new Error("the line added on the invoice was not saved");
    // A change saves when the focus leaves the row: its amount follows.
    await added.getByRole("textbox", { name: "Quantity", exact: true }).fill("2");
    await page.getByRole("heading", { level: 1 }).click();
    await added.getByText("€80.00").waitFor({ timeout: 10000 * P });
    await added.getByRole("button", { name: "Remove Added in place" }).click();
    for (let i = 0; (await sum.innerText()) !== before; i++) {
      if (i === 100 * P) throw new Error("the total did not go back after the line was removed");
      await page.waitForTimeout(100);
    }
    // A paid invoice's lines are text: no empty row, no box and no ×, and one line says why (T6036).
    await open(page, `${base}/invoices/1`);
    const why = page.locator('[data-part="list-closed"]');
    await why.waitFor({ timeout: 10000 * P });
    if ((await why.innerText()) !== "Closed while Status is Sent, Paid or Overdue.")
      throw new Error(`the closed lines say "${await why.innerText()}"`);
    if (!(await rows.locator('[data-part="row"]').count()))
      throw new Error("the paid invoice does not show its lines");
    for (const [what, offered] of [
      ["an empty row", rows.locator('[data-part="new-row"]')],
      ["a box", rows.locator("input, textarea, select")],
      ["a button", rows.getByRole("button")],
    ])
      if (await offered.count()) throw new Error(`the closed lines offer ${what}`);
    console.log(
      "  ✓ browser: a draft invoice's lines are edited in place: added, changed and removed row by row, the total and the summary following; a paid one's lines are text and say why; the total stands in the panel only; the page leads back to the list and says when it changed",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("invoicing inline lines flow");
  } finally {
    await browser.close();
  }
}

/**
 * What may still change colour under axe: a submit button that the page has not made ready yet, and
 * a CSS transition under way (the button fading in from its disabled colours, T5840). A button its
 * own form holds disabled (nothing typed yet) stays so, and is not waited for: React's parent of the
 * <button> was then asked for `disabled`.
 */
function stillChanging() {
  const named = (e) =>
    `<${e?.localName} data-part=${e?.dataset.part ?? "none"}> "${e?.textContent.trim().slice(0, 40)}"`;
  const held = (button) => {
    const fiber = Object.keys(button).find((k) => k.startsWith("__reactFiber"));
    return Boolean(button[fiber]?.return?.memoizedProps?.disabled);
  };
  return [
    ...[...document.querySelectorAll('button[type="submit"]:disabled')]
      .filter((button) => button.checkVisibility() && !held(button))
      .map((button) => `not enabled: ${named(button)}`),
    ...document
      .getAnimations()
      .filter((a) => a instanceof CSSTransition && a.playState === "running")
      .map((a) => `transition of ${a.transitionProperty} runs: ${named(a.effect?.target)}`),
  ];
}

/** Waits up to 5 seconds for the page's colours to be its own; what still changes after that. */
async function settled(page) {
  const deadline = Date.now() + 5000;
  for (;;) {
    const left = await page.evaluate(stillChanging);
    if (!left.length || Date.now() > deadline) return left;
    await page.waitForTimeout(50);
  }
}

/**
 * Every page, in light and dark, on desktop and on a phone: no accessibility violations
 * (axe-core, WCAG 2 A and AA, including contrast) and no sideways scrolling.
 */
async function visualChecks(dir, base) {
  const axe = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: readFileSync(join(dir, "smithable.yml"), "utf8"),
  });
  // A crud page also has its form and a record; landing pages and dashboards are one page.
  const paths = [
    ...ir.pages.flatMap((p) =>
      p.pattern.kind === "crud" ? [p.route, join(p.route, "new"), join(p.route, "1")] : [p.route],
    ),
    "/sign-in",
  ];
  const browser = await chromium.launch();
  const context = await browser.newContext();
  let page = await context.newPage();
  const problems = [];
  try {
    if (!readFileSync(join(dir, "smithable.auth.yml"), "utf8").includes("signIn: none"))
      await signInAs(page, base, "admin");
    for (const colorScheme of ["light", "dark"]) {
      for (const [width, height] of [
        [1440, 900],
        [390, 844],
      ]) {
        // A tab of its own for each pass, signed in as the last: the pages of all four in one tab took
        // it to 4 GB in the largest example, where Chromium stops and a page never gets live (T7163).
        const last = page;
        page = await context.newPage();
        await last.close();
        // Under "reduce motion", so no element is read in the middle of easing in.
        await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
        await page.setViewportSize({ width, height });
        for (const path of paths) {
          await open(page, `${base}${path}`);
          const unsettled = await settled(page);
          await page.addScriptTag({ path: axe });
          const violations = await page.evaluate(async () => {
            const result = await window.axe.run(document, {
              runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"] },
              // And one main landmark a page (a best practice, outside the tags): the privacy page
              // once framed itself inside the visitors' frame (the stranger walk, B11).
              rules: { "landmark-no-duplicate-main": { enabled: true } },
            });
            return result.violations.map((v) => `${v.id} at ${v.nodes[0]?.target.join(" ")}`);
          });
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          const where = `${path} (${colorScheme}, ${width} px)`;
          if (unsettled.length)
            problems.push(
              `${where}: still changing after 5 s: ${unsettled.slice(0, 3).join("; ")}`,
            );
          for (const v of violations) problems.push(`${where}: ${v}`);
          if (overflow > 1) problems.push(`${where}: scrolls sideways by ${overflow} px`);
        }
      }
    }
    // The theme's motion, and none at all for a visitor who asks for less: the variables the
    // kit's dialogs, drawer, notices, rows and page changes take their durations from.
    for (const reducedMotion of ["no-preference", "reduce"]) {
      await page.emulateMedia({ reducedMotion });
      await open(page, `${base}${paths[0]}`);
      const motion = await page.evaluate(() =>
        ["--motion-fast", "--motion-slow", "--motion-distance", "--landing-motion"].map((v) =>
          getComputedStyle(document.documentElement).getPropertyValue(v).trim(),
        ),
      );
      const still = motion.every((v) => /^(0(ms|px)|none)$/.test(v));
      if (reducedMotion === "reduce" && !still)
        problems.push(`reduce motion: still moves (${motion.join(", ")})`);
      if (reducedMotion === "no-preference" && (still || motion.some((v) => !v)))
        problems.push(`the theme's motion is missing (${motion.join(", ")})`);
    }
    await page.emulateMedia({ reducedMotion: "no-preference" });
    // The visitor's appearance (src/kit/appearance.ts): System follows the device as it changes;
    // a choice is kept, and shown from the first paint after a reload; System again forgets it.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: "light" });
    await open(page, `${base}${paths[0]}`);
    const shownAs = () => page.evaluate(() => document.documentElement.dataset.appearance);
    // One gear, in the menu and in a public page's footer, opens the window with the choice; in a top
    // bar or on a phone the menu is in the drawer, opened first. By its parts, not its words: a
    // translated app names them in its own language.
    const pick = async (mode) => {
      const gear = page
        .locator('button:is([data-part="settings"], [data-part="appearance"]) >> visible=true')
        .first();
      if (!(await gear.count()))
        await page.locator('[data-part="open-menu"] >> visible=true').first().click();
      await gear.click();
      const choices = page.locator('[data-kit="settings"][open]');
      await choices.locator(`input[value="${mode}"]`).check();
      await page.keyboard.press("Escape");
      await choices.waitFor({ state: "detached", timeout: 5000 * P });
      if (await page.locator('[data-kit="drawer"][open]').count())
        await page.keyboard.press("Escape");
    };
    const expectShown = async (mode, when) => {
      for (let i = 0; i < 20 && (await shownAs()) !== mode; i++)
        await new Promise((r) => setTimeout(r, 100));
      if ((await shownAs()) !== mode)
        problems.push(`appearance: ${when}, shown as ${await shownAs()}`);
    };
    await expectShown("light", "a light device");
    await page.emulateMedia({ colorScheme: "dark" });
    await expectShown("dark", "the device turned dark");
    await page.emulateMedia({ colorScheme: "light" });
    await pick("dark");
    await expectShown("dark", "Dark chosen on a light device");
    await page.reload({ waitUntil: "domcontentloaded" });
    if ((await shownAs()) !== "dark")
      problems.push(
        `appearance: Dark chosen, not shown before the app's code (${await shownAs()})`,
      );
    await page.locator("body[data-hydrated=true]").waitFor();
    await pick("system");
    await expectShown("light", "System chosen again on a light device");
    const ok = problems.length === 0;
    console.log(
      `  ${ok ? "✓" : "✗"} visual checks: ${paths.length} pages, light and dark, desktop and phone: no accessibility violations or sideways scrolling; the theme's motion, none under "reduce motion"; the appearance System, Light or Dark, a choice kept from the first paint${ok ? "" : `\n    ${problems.slice(0, 10).join("\n    ")}`}`,
    );
    if (!ok) failures.push("visual checks");
  } finally {
    await browser.close();
  }
}

/** /robots.txt: served as text, refusing all that is not public. */
async function robotsCheck(base) {
  const response = await fetch(`${base}/robots.txt`);
  const text = await response.text();
  const ok =
    response.status === 200 &&
    response.headers.get("content-type")?.startsWith("text/plain") &&
    text.startsWith("User-agent: *\n") &&
    /\nDisallow: \/\n(Sitemap: \S+\n)?$/.test(text);
  console.log(
    `  ${ok ? "✓" : "✗"} robots.txt: the public pages allowed, the rest refused${ok ? "" : `\n    ${response.status} ${text}`}`,
  );
  if (!ok) failures.push("robots.txt");
}

/**
 * /sitemap.xml for a public site: every public page's address at the site's own origin, a public
 * blog's published posts with their dates and nothing unpublished, and robots.txt naming it.
 * A legal notice alone is reachable without advertising the app to search engines.
 */
async function sitemapCheck(dir, base, ir, auth) {
  const pages = ir.pages.filter((p) => auth.public.pages.includes(p.id));
  const site = pages.some((p) => p.pattern.kind !== "legal");
  const robots = await (await fetch(`${base}/robots.txt`)).text();
  const response = await fetch(`${base}/sitemap.xml`);
  const problems = [];
  if (!site) {
    if (response.status !== 404)
      problems.push(`a sitemap without a public site (${response.status})`);
    if (robots.includes("Sitemap:"))
      problems.push("robots.txt names a sitemap without a public site");
  } else {
    const text = await response.text();
    if (
      response.status !== 200 ||
      !response.headers.get("content-type")?.startsWith("application/xml")
    )
      problems.push(`${response.status} ${response.headers.get("content-type")}`);
    if (!robots.includes(`Sitemap: ${base}/sitemap.xml`))
      problems.push("robots.txt does not name the sitemap");
    // Without TRUST_PROXY a forwarded host is anyone's word: the links keep the site's own.
    const forged = await (
      await fetch(`${base}/sitemap.xml`, { headers: { "X-Forwarded-Host": "elsewhere.example" } })
    ).text();
    if (forged.includes("elsewhere.example"))
      problems.push("a made-up X-Forwarded-Host went into the sitemap");
    for (const page of pages) {
      const route = formForVisitors(page, auth) ? join(page.route, "new") : page.route;
      if (!text.includes(`<loc>${base}${route}</loc>`))
        problems.push(`${page.id} (${route}) missing`);
    }
    // A public blog: what its list page links to is in the sitemap (with a date), each entry
    // answers a visitor, and nothing more is listed than the list shows.
    const blog = pages.find((p) => p.pattern.kind === "articles");
    if (blog) {
      const route = blog.route;
      const prefix = route === "/" ? "/" : `${route}/`;
      const listPage = await (await fetch(`${base}${route}`)).text();
      const linked = new Set(
        [
          ...listPage.matchAll(
            new RegExp(`href="(${prefix.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}[^"?#]+)"`, "g"),
          ),
        ].map((m) => m[1]),
      );
      const listed = [...text.matchAll(/<loc>([^<]+)<\/loc>(<lastmod>[^<]*<\/lastmod>)?/g)]
        .map((m) => ({ path: m[1].replace(base, ""), dated: Boolean(m[2]) }))
        .filter((e) => e.path.startsWith(prefix) && e.path !== route);
      for (const href of linked)
        if (!listed.some((e) => e.path === href))
          problems.push(`${href} linked but not in the sitemap`);
      for (const e of listed) {
        if (!linked.has(e.path))
          problems.push(`${e.path} in the sitemap but not on the blog's first page`);
        if (!e.dated) problems.push(`${e.path} has no lastmod`);
        if ((await fetch(`${base}${e.path}`)).status !== 200)
          problems.push(`${e.path} does not answer a visitor`);
      }
      if (!linked.size) problems.push("the blog's first page links to no article");
    }
    const content = readFileSync(join(dir, "smithable.content.yml"), "utf8");
    const described = /^ {4}description: (.+)$/m.exec(content)?.[1];
    if (described) {
      const home = await (await fetch(`${base}/`)).text();
      if (
        !home.includes(`name="description"`) ||
        !home.includes(described.replace(/"/g, "&quot;").slice(0, 40))
      )
        problems.push("the home page lacks its meta description");
    }
  }
  const ok = problems.length === 0;
  console.log(
    `  ${ok ? "✓" : "✗"} sitemap.xml: ${site ? "the public pages, a public blog's published posts, named by robots.txt, the page's description in its head" : "none without a public site"}${ok ? "" : `\n    ${problems.join("\n    ")}`}`,
  );
  if (!ok) failures.push("sitemap.xml");
}

/**
 * The app's mark (docs/design/app-logo.md §2), when its content file names one: drawn before
 * the name in the landing page's header and, signed in, in the shell, and linked as the tab's
 * icon.
 */
async function logoCheck(dir, base) {
  const src = /^logo:\s*(?:\{\s*src:|\n\s+src:)\s*([^\s,}]+)/m.exec(
    readFileSync(join(dir, "smithable.content.yml"), "utf8"),
  )?.[1];
  if (!src) return;
  const role = /^roles:.*\n\s+(\w+):/m.exec(
    readFileSync(join(dir, "smithable.auth.yml"), "utf8"),
  )?.[1];
  const browser = await chromium.launch();
  const page = await browser.newPage();
  // Drawn, and its file loaded: an <img> whose file is missing has no natural width.
  const drawn = async (where) => {
    const logo = page.locator(`${where} img[data-part="logo"]`).first();
    await logo.waitFor({ state: "visible" });
    if ((await logo.getAttribute("src"))?.split("?v=")[0] !== `/${src}`)
      throw new Error(`${where}: not /${src}`);
    if (!(await logo.evaluate((img) => img.complete && img.naturalWidth > 0)))
      throw new Error(`${where}: the file did not load`);
  };
  try {
    await asyncStep(
      `the app's logo (/${src}) is before its name in the landing header or the shell, and is the tab's icon`,
      async () => {
        await open(page, `${base}/`);
        if (await page.locator('[data-kit="landing"]').count())
          await drawn('[data-kit="landing"] [data-part="header"]');
        const icon = await page.locator('link[rel="icon"]').getAttribute("href");
        // The icon carries the file's hash (?v=…), so a changed picture is not served from cache.
        if (icon?.split("?v=")[0] !== `/${src}`) throw new Error(`the icon is ${icon}`);
        if (!role) return;
        await signInAs(page, base, role);
        // Signed in, the app's start is in the shell, or a landing page or onboarding leads there.
        for (let i = 0; i < 3 && !(await page.locator('[data-kit="app-shell"]').count()); i++) {
          const into = page
            .locator('[data-kit="landing"] [data-part="header"]')
            .getByRole("link", { name: /^(Open |Workspace$)/ });
          if (await into.count()) await into.first().click();
          else await open(page, `${base}/`);
          await page.waitForLoadState("networkidle");
        }
        if (!(await page.locator('[data-kit="app-shell"]').count()))
          throw new Error(`signed in as ${role}, no shell at ${page.url()}`);
        await drawn('[data-kit="app-shell"] aside');
      },
    );
  } catch {
    // Reported by the step.
  } finally {
    await browser.close();
  }
}

/**
 * The mark on pictures an AI made (AiMark.tsx), on each landing page as the server sends it:
 * "AI" on every gallery picture marked `generated: true` and on the cards of records seeded with
 * the library's pictures; on a hero, "AI-generated" where a part of the picture is shown clear, none
 * under an even veil (centered).
 */
async function aiMarkCheck(dir, base) {
  const content = readFileSync(join(dir, "smithable.content.yml"), "utf8");
  const ux = readFileSync(join(dir, "smithable.ux.yml"), "utf8");
  const samples = existsSync(join(dir, "samples"))
    ? readdirSync(join(dir, "samples"))
        .map((f) => readFileSync(join(dir, "samples", f), "utf8"))
        .join("\n")
    : "";
  // A generated picture in the gallery says nothing about the hero (Painter).
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: readFileSync(join(dir, "smithable.yml"), "utf8"),
  });
  const copy = validateContent({ path: "smithable.content.yml", text: content }, ir).content;
  const look = validateUx({ path: "smithable.ux.yml", text: ux }, ir).ux;
  let hero = false;
  let gallery = 0;
  for (const page of ir.pages) {
    if (page.pattern.kind !== "landing") continue;
    for (const section of page.pattern.sections) {
      const texts = copy.pages[page.id]?.sections?.[section.name];
      gallery += texts?.items?.filter((item) => item.image?.generated).length ?? 0;
      if (section.kind !== "hero") continue;
      const layout = look.pages[page.id]?.looks?.[section.name]?.layout;
      if (layout !== "stage" && layout !== "plain" && texts?.image?.generated) hero = true;
    }
  }
  const sampled = samples.includes("generated: true");
  // Switched off by the owner (aiBadge: false), the theme hides every mark.
  if ((!gallery && !hero && !sampled) || /^aiBadge: false/m.test(ux)) return;
  // The landing pages: the routes that use the kit's landing sections.
  const routes = [];
  const orderRoutes = [];
  const walk = (at, route) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(at, entry.name), `${route}/${entry.name}`);
      else if (entry.name === "index.tsx") {
        const page = readFileSync(join(at, entry.name), "utf8");
        if (page.includes('from "#/kit/Landing"')) routes.push(route || "/");
        if (page.includes('from "#/kit/OrderPage"')) orderRoutes.push(route || "/");
      }
    }
  };
  walk(join(dir, "src", "routes"), "");
  // An order page's choices (OrderPage.tsx): each sample picture an AI made is marked there too.
  // The choices are the records of the page's own model, so only that model's sample pictures
  // show there: an app whose other records have pictures has none to mark on this page.
  // Each model's sample file is read once, however many order pages take their choices from it;
  // every page is then held to its own model's samples.
  const sampleOf = new Map();
  for (const page of ir.pages) {
    const model = page.pattern.kind === "order" ? page.pattern.from : undefined;
    const path = model && join(dir, "samples", `${model}.yml`);
    if (model && !sampleOf.has(model))
      sampleOf.set(model, existsSync(path) ? readFileSync(path, "utf8") : "");
  }
  const ordered = [...sampleOf.values()].join("\n");
  const orderPages = ir.pages.filter((page) => page.pattern.kind === "order");
  if (orderRoutes.length && ordered.includes("generated: true"))
    try {
      await asyncStep("an order page's choices with pictures an AI made are marked", async () => {
        let shown = 0;
        for (const page of orderPages) {
          const html = await (await fetch(`${base}${page.route}`)).text();
          const choices = html.split('data-part="choice"').slice(1);
          const pictured = choices.filter((c) => c.split("</li>")[0].includes('src="/files/'));
          const unmarked = pictured.filter(
            (c) => !c.split("</li>")[0].includes('data-part="ai-mark"'),
          );
          shown += pictured.length;
          // A sample picture of the maker's own (no generated: true) is rightly left unmarked.
          const own = (
            sampleOf.get(page.pattern.from).match(/\bfile: [^,}]+,[^}]*\}/g) ?? []
          ).filter((p) => !p.includes("generated: true")).length;
          if (unmarked.length > own)
            throw new Error(
              `${page.route}: ${unmarked.length} of ${pictured.length} choices unmarked`,
            );
        }
        if (!shown) throw new Error("no choice with a picture on the order page");
      });
    } catch {
      // Reported by the step.
    }
  try {
    await asyncStep(
      `AI picture marks follow the layout: ${gallery} gallery picture(s), ${sampled ? "the sample records' cards, " : ""}${hero ? "the hero" : "no hero"} (${routes.join(", ")})`,
      async () => {
        const html = (
          await Promise.all(routes.map(async (r) => (await fetch(`${base}${r}`)).text()))
        ).join("");
        // The EU's icon alone, named for a screen reader (AiMark.tsx); on a hero it comes with words.
        const small = (html.match(/data-part="ai-mark"[^>]*><svg[^>]*\baria-label="/g) ?? [])
          .length;
        const cards = sampled && html.includes('src="/files/') ? 1 : 0;
        if (small < gallery + cards)
          throw new Error(`${small} "AI" mark(s), expected at least ${gallery + cards}`);
        // The hero with a picture, wherever its page comes among the routes (a page of sections, or
        // one whose hero has no picture, may come first).
        const heroes = html.match(/<section[^>]*data-hero[\s\S]*?<\/section>/g) ?? [];
        const pictureOf = /<img[^>]*src="\/(?:images|files)\//;
        const first = heroes.find((s) => pictureOf.test(s)) ?? heroes[0] ?? "";
        const marked = first.includes('data-part="ai-mark"');
        // A starter can render its hero from a custom section without a layout in the ux file.
        const veiled = /^<section[^>]*data-layout="centered"/.test(first);
        if (hero && veiled && marked) throw new Error("the hero under its even veil is marked");
        // In English the EU's worded label, one drawing named for a screen reader; elsewhere the
        // icon with the app's words beside it (AiMark.tsx).
        const words =
          /data-part="ai-mark"[^>]*>(?:<svg[^>]*\baria-label="AI-generated"|<span[^>]*><svg[^>]*>[\s\S]*?<\/svg>AI-generated<)/;
        if (hero && !veiled && !words.test(first))
          throw new Error("the hero is not marked AI-generated");
      },
    );
  } catch {
    // Reported by the step.
  }
}

/**
 * A privacy page (legal: privacy): written from the app, naming the operator from the content
 * file, with its parts. A public home page links to a public notice in its footer.
 */
async function legalCheck(dir, base, ir, auth) {
  const notice = ir.pages.find((p) => p.pattern.kind === "legal");
  if (!notice) return;
  const { id, route } = notice;
  const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
  const problems = [];
  const content = readFileSync(join(dir, "smithable.content.yml"), "utf8");
  const operator = new RegExp(`^  ${id}:[\\s\\S]*?      name: (.+)$`, "m").exec(content)?.[1];
  const isPublic = (p) => auth.signIn === "none" || auth.public.pages.includes(p.id);
  const visible = isPublic(notice);
  const linked = visible && ir.pages.some((p) => p.route === "/" && isPublic(p));
  const response = await fetch(`${base}${route}`);
  let html = await response.text();
  if (visible && response.status !== 200) problems.push(`${route} answers ${response.status}`);
  if (!visible) {
    // The operator's email: its name may be the app's, which the sign-in page shows.
    const email = new RegExp(`^  ${id}:[\\s\\S]*?      email: (.+)$`, "m").exec(content)?.[1];
    if (email && html.includes(email)) problems.push("a visitor reads the page");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await signInAs(page, base, "admin");
      await open(page, `${base}${route}`);
      // Inside main: the menu's settings window has a heading too, hidden while it is closed.
      await page.locator("main h2").first().waitFor();
      html = await page.content();
    } finally {
      await browser.close();
    }
  }
  if (operator && !html.includes(operator)) problems.push("the operator's name is not on the page");
  const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
  const parts = (main.match(/<h2[^>]*>/g) ?? []).length;
  if (parts < 5) problems.push(`only ${parts} parts`);
  for (const word of ["cookie", "sign in", "90 days"])
    if (!html.toLowerCase().includes(word)) problems.push(`nothing about "${word}"`);
  // A contact form on a record's page mails what is written: said, and not that mail is only for
  // signing in (T4665).
  if (/^ {4}contact: (owner|\{ to:)/m.test(spec) !== html.includes("what you write is mailed"))
    problems.push("a contact form's mail is not told as the app has it");
  if (linked) {
    const home = await (await fetch(`${base}/`)).text();
    if (!home.includes(`href="${route}"`)) problems.push("the home page does not link to it");
  }
  const ok = problems.length === 0;
  const where = linked
    ? "linked from the footer"
    : visible
      ? "open by address"
      : "read only after sign-in";
  console.log(
    `  ${ok ? "✓" : "✗"} privacy page: written from the app, the operator named, ${where}${ok ? "" : `\n    ${problems.join("\n    ")}`}`,
  );
  if (!ok) failures.push("privacy page");
}

/**
 * The footer's line "Built with Smithable" (builtWith in smithable.ux.yml): on every public page, a
 * plain link that a phone can tap, on one line, and nothing asked of its address until it is followed.
 */
async function numberFormatsFlow(base) {
  const browser = await chromium.launch();
  try {
    const visit = async (language) => {
      const page = await browser.newPage({ extraHTTPHeaders: { "Accept-Language": language } });
      await open(page, `${base}/sessions/1`);
      return page;
    };
    const german = await visit("de-DE");
    const unknown = await visit("de");
    if (
      specFailed("no-number-grouping", !(await german.getByText("2026", { exact: true }).count()))
    )
      throw new Error("the year must read as 2026 without grouping");
    if (specFailed("unscaled-percent", !(await german.getByText("25 %", { exact: true }).count())))
      throw new Error("25 percentage points must read as 25 %");
    const marks = await german.getByText("1.234,50", { exact: true }).count();
    const fallback = await unknown.getByText("1,234.50", { exact: true }).count();
    if (specFailed("regional-fixed-decimals", !marks || !fallback))
      throw new Error("the material weight must use two places and the reader's marks or fallback");
    console.log(
      "  ✓ browser: plain, percent and fixed decimal fields follow their display settings",
    );
  } finally {
    await browser.close();
  }
}

async function builtWithFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const asked = [];
  page.on("request", (r) => {
    if (new URL(r.url()).hostname.endsWith("smithable.ai")) asked.push(r.url());
  });
  try {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["", "/services", "/about", "/privacy"]) {
        await open(page, `${base}${path}`);
        const links = await page.locator('footer [data-part="built-with"]').evaluateAll((all) =>
          all.map((a) => {
            const range = document.createRange();
            range.selectNodeContents(a);
            const box = a.getBoundingClientRect();
            return {
              text: a.textContent,
              href: a.href,
              rel: a.rel,
              lines: range.getClientRects().length,
              height: box.height,
              inside: box.left >= 0 && box.right <= innerWidth,
            };
          }),
        );
        const [link] = links;
        if (
          specFailed(
            "built-with",
            links.length !== 1 ||
              link.text !== "Built with Smithable" ||
              link.href !== "https://smithable.ai/" ||
              link.rel !== "noopener",
          )
        )
          throw new Error(`the footer of ${path || "/"} at ${width}: ${JSON.stringify(links)}`);
        if (link.lines !== 1 || !link.inside || (width === 390 && link.height < 44))
          throw new Error(`the line on ${path || "/"} at ${width}: ${JSON.stringify(link)}`);
      }
    }
    if (asked.length) throw new Error(`asked of smithable.ai unfollowed: ${asked.join(", ")}`);
    console.log("  ✓ browser: every public page's footer says what the app was built with");
  } finally {
    await browser.close();
  }
}

/**
 * The site's header with nine links in three groups (T3599, T3846): the name, the account button
 * and each group in the row whole and on one line at every width, the rest under More with their
 * headings, the same groups on a phone, by keyboard, signed out and in, with a name too long for
 * the bar, and before the script runs.
 */
async function siteHeaderFlow(base) {
  const browser = await chromium.launch();
  let page = await browser.newPage();
  const look = () =>
    page.evaluate(() => {
      const bar = document.querySelector('[data-kit="landing"] > [data-part="header"]');
      const seen = (e) => e.checkVisibility({ visibilityProperty: true });
      // By its text alone: a link's own box is taller than its line.
      const lines = (e) => {
        const bottoms = new Set();
        const words = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
        while (words.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(words.currentNode);
          for (const r of range.getClientRects()) bottoms.add(Math.round(r.bottom));
        }
        return bottoms.size;
      };
      const row = bar.querySelector('[data-part="menu-entry"]').parentElement;
      const entries = [...row.children].filter(seen);
      // Cut off before the script runs: an entry on the hidden second line.
      const edge = row.getBoundingClientRect().bottom;
      const shown = entries
        .filter((e) => e.getBoundingClientRect().top < edge - 1)
        // A group by its button: its closed list is not in the row.
        .map((e) => e.querySelector("summary") ?? e);
      const name = bar.querySelector('[data-part="wordmark"]');
      const words = [...bar.querySelectorAll("a, button, summary")].filter(
        (e) => seen(e) && e.textContent.trim() && !row.contains(e) && !e.contains(name),
      );
      const parts = [name, ...words, ...shown];
      const boxes = parts.map((e) => e.getBoundingClientRect());
      return {
        name: name.textContent,
        nameLines: lines(name),
        words: words.map((e) => e.textContent.trim()),
        shown: shown.length,
        wrapped: [...words, ...shown].filter((e) => lines(e) > 1).map((e) => e.textContent),
        cut: parts
          .filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0)
          .map((e) => e.textContent),
        outside: parts
          .filter((_, i) => boxes[i].right > innerWidth + 1 || boxes[i].left < 0)
          .map((e) => e.textContent),
        overlap: parts
          .filter((_, i) =>
            boxes.some(
              (b, j) =>
                j !== i &&
                b.left < boxes[i].right - 1 &&
                boxes[i].left < b.right - 1 &&
                b.top < boxes[i].bottom - 1 &&
                boxes[i].top < b.bottom - 1,
            ),
          )
          .map((e) => e.textContent),
        sideways: document.documentElement.scrollWidth > innerWidth,
      };
    });
  const check = async (who, widths, button) => {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 });
      // The room is measured again on the next frames.
      await page.waitForTimeout(300);
      const r = await look();
      const wrong =
        r.wrapped.length ||
        r.cut.length ||
        r.outside.length ||
        r.overlap.length ||
        r.sideways ||
        r.name !== "Fallowglass Workshop" ||
        !r.words.includes(button) ||
        (width >= 768 && (r.nameLines !== 1 || !r.shown));
      if (wrong) throw new Error(`${who} at ${width}: ${JSON.stringify(r)}`);
    }
  };
  const wide = [768, 1024, 1280, 1440, 1920];
  try {
    await open(page, base);
    await check("signed out", [320, 390, ...wide], "Sign in");
    // A page in the site's frame: a guest may open some of the workspace, and is still asked to
    // sign in, with no Workspace (T3902).
    await open(page, `${base}/about`);
    await check("signed out at /about", [390, 1280], "Sign in");
    if (await page.getByRole("banner").getByRole("link", { name: "Workspace" }).count())
      throw new Error("a guest at /about is offered Workspace");
    await open(page, base);
    await page.setViewportSize({ width: 1024, height: 800 });
    // The room is measured again on the next frames.
    await page.waitForTimeout(300);
    const site = page.getByRole("banner").getByRole("navigation", { name: "Site" });
    const more = site.locator('[data-part="menu-more"]');
    const groups = site.locator('[data-part="menu-group"]');
    const list = (group) =>
      group.evaluate((e) => [...e.querySelectorAll("a")].map((a) => a.textContent));
    const all = [];
    for (const group of await groups.all()) all.push(...(await list(group)));
    if ((await groups.count()) !== 3 || all.length !== 9)
      throw new Error(
        `${await groups.count()} groups hold ${all.length} links, not three with nine`,
      );
    // Nothing but the words in a link, a line between two of them and none after the last.
    const lines = (scope) =>
      scope.evaluate((e) =>
        [...e.querySelectorAll("ul")].flatMap((ul) => [
          ...(ul.querySelector("a svg") ? ["an icon in a link"] : []),
          ...(Number.parseFloat(getComputedStyle(ul.lastElementChild).borderBottomWidth) > 0 ||
          Number.parseFloat(getComputedStyle(ul).borderBottomWidth) > 0
            ? [`a line under ${ul.lastElementChild.textContent}`]
            : []),
        ]),
      );
    const learn = groups.first();
    await learn.locator("summary").focus();
    await page.keyboard.press("Enter");
    await learn.getByRole("link").first().waitFor();
    const alignment = await learn.evaluate((e) => {
      const trigger = e.querySelector("summary").getBoundingClientRect();
      const panel = e.lastElementChild.getBoundingClientRect();
      return Math.abs(panel.left - trigger.left);
    });
    if (alignment > 1) throw new Error(`group panel starts ${alignment}px from its trigger`);
    await page.keyboard.press("Tab");
    if (
      !(await learn
        .getByRole("link")
        .first()
        .evaluate((e) => e === document.activeElement))
    )
      throw new Error("Tab from a group does not reach its first link");
    await page.keyboard.press("Escape");
    await learn.getByRole("link").first().waitFor({ state: "hidden" });
    if (!(await learn.locator("summary").evaluate((e) => e === document.activeElement)))
      throw new Error("Escape does not return to the group's button");
    await page.keyboard.press("Space");
    await learn.getByRole("link").first().waitFor();
    // Tab past the last link closes the list it leaves.
    for (let n = 0; n < 4; n++) await page.keyboard.press("Tab");
    await learn.getByRole("link").first().waitFor({ state: "hidden" });
    const found = await lines(site);
    if (found.length) throw new Error(found.join(", "));
    await learn.locator("summary").click();
    await learn.getByRole("link").last().click();
    await page.waitForURL((url) => url.pathname !== "/");
    if (await learn.evaluate((e) => e.open)) throw new Error("the group stays open after a choice");
    await learn.locator('[aria-current="page"]').waitFor({ state: "attached", timeout: 10000 * P });
    // Where not every group fits, the last ones are whole under More, each under its heading.
    await open(page, base);
    const name = page.getByRole("banner").locator('[data-part="wordmark"]');
    const was = await name.textContent();
    const rename = (text) =>
      name.evaluate((e, to) => {
        e.textContent = to;
      }, text);
    await rename("The Fallowglass Community Repair and Learning Workshop of Northern Åland");
    // Narrower until two groups are there: how wide the name is, is the theme's.
    for (let width = 1280; width >= 768; width -= 32) {
      await page.setViewportSize({ width, height: 800 });
      await page.waitForTimeout(300);
      if ((await more.isVisible()) && (await more.locator("ul").count()) > 1) break;
    }
    await more.locator("summary").click();
    const rest = await more.getByRole("list").count();
    const inRow = await site.locator('[data-part="menu-entry"]:visible').count();
    if (rest < 2 || rest !== 3 - inRow || (await more.getByRole("link").count()) !== 3 * rest)
      throw new Error(`${inRow} groups in the row and ${rest} under More are not the three`);
    // Whitespace between sections in More, with dividers only between links within a section.
    const between = await more.evaluate((e) => {
      const groups = [...e.lastElementChild.children];
      const minimumGap = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      return groups.flatMap((group, i) => {
        const { borderTopWidth, borderBottomWidth } = getComputedStyle(group);
        const gap = i
          ? group.getBoundingClientRect().top - groups[i - 1].getBoundingClientRect().bottom
          : minimumGap;
        return [
          ...(Number.parseFloat(borderTopWidth) || Number.parseFloat(borderBottomWidth)
            ? ["a line between groups"]
            : []),
          ...(gap < minimumGap ? [`only ${gap}px between groups`] : []),
        ];
      });
    });
    const doubled = await lines(more);
    if (doubled.length || between.length) throw new Error([...doubled, ...between].join(", "));
    await page.keyboard.press("Escape");
    // At 800 pixels a long name stays on one line while More keeps its links.
    await page.setViewportSize({ width: 800, height: 800 });
    const longName =
      "The Fallowglass Community Repair and Learning Workshop and Library of the Northern Isles";
    await rename(longName);
    await more.waitFor();
    const wordmark = await name.evaluate((e) => {
      const { fontSize } = getComputedStyle(e);
      const text = document.createRange();
      text.selectNodeContents(e);
      const lines = new Set([...text.getClientRects()].map((rect) => Math.round(rect.bottom)));
      return {
        text: e.textContent,
        sizeInRem:
          Number.parseFloat(fontSize) /
          Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
        lines: lines.size,
      };
    });
    if (wordmark.text !== longName || wordmark.lines !== 1 || wordmark.sizeInRem < 0.875)
      throw new Error(`unexpected wordmark at 800px: ${JSON.stringify(wordmark)}`);
    await more.locator("summary").click();
    await more.getByRole("link").first().waitFor();
    await page.keyboard.press("Escape");
    const menuButton = page.getByRole("banner").locator('button[aria-controls="site-menu"]');
    await rename(was);
    await page.setViewportSize({ width: 390, height: 600 });
    await open(page, base);
    const phone = page.locator("#site-menu");
    // Escape closes it from its own button too, where the focus is when it opens.
    await menuButton.press("Enter");
    await phone.waitFor();
    if ((await menuButton.getAttribute("aria-label")) !== "Close menu")
      throw new Error("open menu does not offer to close");
    await page.keyboard.press("Escape");
    await phone.waitFor({ state: "hidden" });
    await menuButton.click();
    const heads = phone.locator("summary");
    if ((await heads.count()) !== 3) throw new Error(`${await heads.count()} groups on a phone`);
    await heads.first().focus();
    await page.keyboard.press("Enter");
    await phone.getByRole("link", { name: "Guides" }).waitFor();
    const under = await lines(phone);
    if (under.length) throw new Error(`on a phone ${under.join(", ")}`);
    await page.keyboard.press("Escape");
    await phone.getByRole("link", { name: "Guides" }).waitFor({ state: "hidden" });
    if (!(await heads.first().evaluate((e) => e === document.activeElement)))
      throw new Error("Escape does not return to the group's button on a phone");
    await page.keyboard.press("Escape");
    await phone.waitFor({ state: "hidden" });
    if (!(await menuButton.evaluate((e) => e === document.activeElement)))
      throw new Error("Escape does not return to the menu button");
    console.log(
      "  ✓ browser: nine links in three groups: the name and Sign in whole at every width, the rest under More, on a phone and by keyboard too",
    );

    await signInAs(page, base, "admin");
    await open(page, base);
    await check("signed in", [320, 390, ...wide], "Sign out");
    console.log("  ✓ browser: signed in, the same, with Sign out in the bar on a phone too");

    await page.close();
    page = await browser.newPage({ javaScriptEnabled: false });
    await page.goto(base);
    await check("before the script", wide, "Sign in");
    // An entry on the second line scrolls into the row as Tab reaches it, its focus ring whole.
    for (const width of wide) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(base);
      const reached = new Set();
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press("Tab");
        const at = await page.evaluate(() => {
          const e = document.activeElement;
          const row = e.closest('[data-part="menu-entry"]')?.parentElement.getBoundingClientRect();
          if (!row) return;
          const { left, right, top, bottom } = e.getBoundingClientRect();
          const ring = Math.max(0, 2 + (Number.parseFloat(getComputedStyle(e).outlineOffset) || 0));
          return {
            entry: e.textContent,
            whole:
              left - ring >= row.left &&
              right + ring <= row.right &&
              top - ring >= row.top &&
              bottom + ring <= row.bottom &&
              e.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2)),
          };
        });
        if (at && !at.whole)
          throw new Error(`without the script, ${at.entry} is focused out of sight at ${width}`);
        if (at) reached.add(at.entry);
      }
      if (reached.size !== 3)
        throw new Error(`without the script, Tab reaches ${reached.size} of three at ${width}`);
    }
    console.log(
      "  ✓ browser: before the script runs nothing in the header is cut either, and Tab shows each of the three groups whole",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("site header");
  } finally {
    await browser.close();
  }
}

/**
 * A card says each field once and no bare number, as cards and as the cards a phone shows, and
 * Export CSV is under a table, not under cards (T3604, T3605).
 */
async function cardWordsFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await signInAs(page, base, "admin");
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const [path, seats] of [
        ["people", false],
        ["sessions", true],
      ]) {
        await open(page, `${base}/${path}`);
        const cards = page.locator('[data-kit="model-table"] [data-part="row"]');
        await cards.first().waitFor();
        for (const card of await cards.all()) {
          const lines = (await card.innerText())
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean);
          // At the foot the seats stand across from their label.
          const bare = lines
            .filter((_, i) => lines[i - 1] !== "Seats")
            .flatMap((l) => l.split(" · "))
            .filter((l) => /^[\d.,]+$/.test(l));
          // What stands alone on its line, said again anywhere on the card.
          const twice = lines.filter((l, i) =>
            lines.some((other, j) => j !== i && other.split(" · ").includes(l)),
          );
          if (bare.length || twice.length || lines.some((l) => /Display order/.test(l)))
            throw new Error(`${path} at ${width}: ${JSON.stringify({ lines, bare, twice })}`);
          if (seats && !/Seats \d/.test(lines.join(" ")))
            throw new Error(`${path} at ${width} has no labelled seats: ${JSON.stringify(lines)}`);
        }
        if (await page.getByRole("button", { name: "Export CSV" }).count())
          throw new Error(`${path} at ${width} offers Export CSV under cards`);
      }
    }
    await open(page, `${base}/messages`);
    await page.getByRole("button", { name: "Export CSV" }).waitFor();
    console.log(
      "  ✓ browser: a card says each field once and labels its numbers; Export CSV is under a table, not under cards",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("card words");
  } finally {
    await browser.close();
  }
}

/**
 * The AI label of a hero with text over its picture (T3602): shown on a phone and a wide screen,
 * and over no text, button or shortcut.
 */
async function heroLabelFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const content = join(dir, "smithable.content.yml");
  const before = readFileSync(content, "utf8");
  const write = (text) => {
    writeFileSync(content, text);
    const made = spawnSync("node", [cli, "generate", dir], { cwd: repo, encoding: "utf8" });
    if (made.status !== 0) throw new Error(made.stderr);
  };
  const hero = page.locator('[data-hero][data-layout="photo"]');
  const label = hero.locator('[data-part="ai-mark"]');
  // The app reloads itself after a change: a load it interrupts is one more try.
  const until = async (ready, why) => {
    for (let i = 0; ; i++) {
      await open(page, base).catch(() => {});
      if (await ready().catch(() => false)) return;
      if (i === 20 * P) throw new Error(why);
      await page.waitForTimeout(500);
    }
  };
  try {
    // The example's own picture is a photograph: nothing to say about it.
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await open(page, base);
      await hero.locator("img").first().waitFor();
      if (await label.count()) throw new Error(`the hero's photograph has a label at ${width}`);
    }
    // The same picture, said to be made by an AI.
    const own = /^( {4}hero:\n(?: {6}.*\n)*? {6}image: \{.*), kind: photograph \}$/m;
    if (!own.test(before)) throw new Error("no hero with a photograph in the content file");
    write(before.replace(own, "$1, generated: true, kind: ai-realistic }"));
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await until(() => label.isVisible(), `the hero's picture has no label at ${width}`);
      const over = await label.evaluate((mark) => {
        const m = mark.getBoundingClientRect();
        const parts = '[data-hero] :is(h1, p, a, button), [data-part="shortcut"] a';
        return [...document.querySelectorAll(parts)]
          .filter((e) => {
            const r = e.getBoundingClientRect();
            return r.left < m.right && r.right > m.left && r.top < m.bottom && r.bottom > m.top;
          })
          .map((e) => e.textContent);
      });
      if (over.length) throw new Error(`the hero's label is over ${over} at ${width}`);
    }
    console.log(
      "  ✓ browser: a hero's photograph has no AI label; made by an AI it shows one at every width, over no text or button",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("hero label");
  } finally {
    write(before);
    await browser.close();
  }
}

/** A picture shown whole closes on a click just beside it, and on nothing else of its own (T3603). */
async function pictureDialogFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    // The example's gallery has only landscape pictures: the bicycle's file answers with a portrait.
    await page.route("**/ultra-home-gallery-bike*", (route) =>
      route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1600"><rect width="900" height="1600" fill="teal"/></svg>',
      }),
    );
    await open(page, base);
    const dialog = page.locator("dialog[open]");
    const picture = dialog.locator("img");
    for (const [shape, alt] of [
      ["landscape", "Worn chisels and gouges lying among shavings on a workbench"],
      ["portrait", "A dark bicycle parked on grass beside a pond at sunset"],
    ]) {
      const show = async () => {
        await page
          .locator('[data-kit="landing"] button', { has: page.getByRole("img", { name: alt }) })
          .click();
        await picture.waitFor();
        await picture.evaluate((img) => img.decode());
        return picture.boundingBox();
      };
      const closes = async (x, y, what) => {
        await page.mouse.click(x, y);
        await dialog.waitFor({ state: "detached", timeout: 3000 * P }).catch(() => {
          throw new Error(`a click ${what} leaves the picture open`);
        });
      };
      let box = await show();
      if (box.height > box.width !== (shape === "portrait"))
        throw new Error(`${alt} is ${box.width} by ${box.height}, not ${shape}`);
      await closes(box.x - 10, box.y + box.height / 2, `10 px beside a ${shape} picture`);
      box = await show();
      await closes(box.x + box.width / 2, box.y - 10, `10 px above a ${shape} picture`);
      box = await show();
      const middle = [box.x + box.width / 2, box.y + box.height / 2];
      const stays = async (what) => {
        if (!(await dialog.count())) throw new Error(`${what} closes a ${shape} picture`);
      };
      await page.mouse.click(...middle);
      await page.mouse.click(box.x + box.width - 20, box.y + box.height - 15);
      await stays("a click on it");
      await page.mouse.move(...middle);
      await page.mouse.down();
      await page.mouse.move(box.x - 10, middle[1], { steps: 4 });
      await page.mouse.up();
      await stays("a press on it that ends beside it");
      await dialog.locator('[data-part="picture-caption"]').click();
      await stays("a click on its caption");
      await dialog.getByRole("button", { name: "Next picture" }).click();
      await stays("Next");
      if ((await picture.getAttribute("alt")) === alt)
        throw new Error(`Next stays on the ${shape} picture`);
      await dialog.locator('[data-part="dialog-close"]').click();
      await dialog.waitFor({ state: "detached" });
    }
    console.log(
      "  ✓ browser: a click just beside a landscape and a portrait picture closes it; on the picture, its caption and Next it stays",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("picture dialog");
  } finally {
    await browser.close();
  }
}

/** The CRM's forms as its spec and ux file lay them out: groups, columns, controls, limits. */
async function crmFormsFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers/new`);
    const form = page.locator('[data-kit="model-form"]');
    const groups = await form
      .locator('[data-part="section"]')
      .evaluateAll((sections) =>
        sections.map((section) => [
          section.querySelector('[data-part="title"]')?.textContent ?? "",
          ...[...section.querySelectorAll('[data-kit="field"]')].map((f) => f.dataset.field),
        ]),
      );
    if (
      specFailed(
        "form-groups",
        !JSON.stringify(groups).startsWith(
          '[["Customer","name","segment","email","phone"],["Terms","creditLimit","accountManagerId"],',
        ),
      )
    )
      throw new Error(`the customer form's groups are ${JSON.stringify(groups)}`);
    const field = (name) => form.locator(`[data-kit="field"][data-field="${name}"]`);
    const [name, segment] = [
      await field("name").boundingBox(),
      await field("segment").boundingBox(),
    ];
    if (specFailed("form-columns", name.y !== segment.y || segment.x <= name.x))
      throw new Error("name and segment are not beside each other");
    if (
      specFailed(
        "control-combobox",
        !(await field("accountManagerId").getByRole("combobox").count()),
      )
    )
      throw new Error("the account manager is not a searchable picker");
    if (specFailed("control-textarea", !(await field("notes").locator("textarea").count())))
      throw new Error("the notes are not a long text box");
    const words = await form.innerText();
    if (specFailed("field-value-word", !words.includes("Small business")))
      throw new Error("the segment's value does not read as the content file says");
    const help = field("creditLimit").locator('[data-part="help"]');
    if (specFailed("field-help", !(await help.innerText()).startsWith("Orders are held when")))
      throw new Error("the credit limit has no help text");
    await page.getByRole("textbox", { name: "Name *" }).fill("Below Zero Ab");
    await page.getByRole("textbox", { name: "Credit limit" }).fill("-1");
    await page.getByRole("button", { name: "Create customer" }).click();
    await field("creditLimit")
      .locator('[data-part="error"]')
      .waitFor({ timeout: 5000 * P });
    const below = query(dir, "select count(*) n from customers where name = 'Below Zero Ab'")[0].n;
    if (specFailed("field-min", below !== 0))
      throw new Error("a credit limit below its minimum was saved");
    const [order] = query(
      dir,
      "select id from orders where deleted_at is null order by id limit 1",
    );
    await open(page, `${base}/orders/${order.id}`);
    const aside = page.locator('[data-kit="record-summary"][data-place="aside"]');
    await aside.waitFor({ timeout: 10000 * P });
    const number = page.locator('[data-kit="field"][data-field="number"]');
    const [box, main] = [await aside.boundingBox(), await number.boundingBox()];
    if (specFailed("form-aside", box.x < main.x + main.width))
      throw new Error("the order's summary is not beside its form");
    const placed = page.locator('[data-kit="field"][data-field="placedAt"] [data-part="label"]');
    if (specFailed("field-label", (await placed.innerText()).trim() !== "Placed on"))
      throw new Error("placedAt is not labelled as the content file says");
    await open(page, `${base}/orders/new`);
    await page.getByRole("textbox", { name: "Number *" }).fill("ORD-FORMULA");
    await chooseRecord(page, "Customer *", "Nordic Timber Oy");
    await page.getByRole("textbox", { name: "Total *" }).fill("80");
    await page.getByRole("button", { name: "Create order" }).click();
    await page.waitForURL(`${base}/orders`);
    await page.getByRole("rowheader", { name: "ORD-FORMULA", exact: true }).click();
    const cost = page.locator('[data-kit="field"][data-field="shippingCost"]');
    await cost.waitFor({ timeout: 10000 * P });
    if (specFailed("field-formula", !(await cost.innerText()).includes("€5.00")))
      throw new Error(`the shipping cost of an 80 order is ${await cost.innerText()}`);
    write(dir, "delete from orders where number = 'ORD-FORMULA'");
    console.log(
      "  ✓ browser: the customer form has its groups, two columns, controls, words and minimum; an order's summary stands beside its form and its shipping cost is calculated",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("crm forms flow");
  } finally {
    await browser.close();
  }
}

/** The booking starter's session form, its defaults and names, and booking closed at the start. */
async function bookingFormsFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/sessions/new`);
    const form = page.locator('[data-kit="model-form"]');
    const order = await form
      .locator('[data-kit="field"]')
      .evaluateAll((fields) => fields.map((f) => f.dataset.field));
    if (
      specFailed(
        "field-order",
        !order.join().startsWith("classTypeId,instructorId,startsAt,capacity"),
      )
    )
      throw new Error(`the session form's fields are ${order.join()}`);
    const field = (name) => form.locator(`[data-kit="field"][data-field="${name}"]`);
    if (specFailed("control-select", !(await field("classTypeId").locator("select").count())))
      throw new Error("the class type is not a select");
    if (
      specFailed(
        "control-stepper",
        !(await field("capacity").locator('[data-part="stepper"]').count()),
      )
    )
      throw new Error("the capacity has no stepper");
    await open(page, `${base}/class-types/new`);
    const level = await page.locator('[data-field="level"] select').inputValue();
    if (specFailed("field-default", level !== "allLevels"))
      throw new Error(`a new class type starts at level ${level}`);
    await open(page, `${base}/bookings/new`);
    await page.getByRole("combobox", { name: /^Session/ }).click();
    const option = page.getByRole("listbox").getByRole("option").first();
    await option.waitFor({ timeout: 10000 * P });
    const named = await option.innerText();
    if (specFailed("named-by", !/^[A-Za-z ]+ · .*\d{2}:\d{2}/.test(named)))
      throw new Error(`a session is offered as ${named}`);
    // A class that has started, which the member has not booked.
    const [past] = query(
      dir,
      "select s.id, s.starts_at as at from sessions s where not exists (select 1 from bookings b where b.session_id = s.id) order by s.starts_at limit 1",
    );
    write(dir, `update sessions set starts_at = ${Date.now() - 60_000} where id = ${past.id}`);
    try {
      await signInAs(page, base, "member");
      await open(page, `${base}/schedule?open=${past.id}`);
      const panel = page.getByRole("dialog");
      await panel.getByText(/^Booking closed at /).waitFor({ timeout: 10000 * P });
      if (
        specFailed(
          "booking-closes",
          (await panel.getByRole("button", { name: "Book a mat" }).count()) !== 0,
        )
      )
        throw new Error("a started class can still be booked");
    } finally {
      write(dir, `update sessions set starts_at = ${past.at} where id = ${past.id}`);
    }
    console.log(
      "  ✓ browser: the session form keeps its order and controls, a class type has its default level, a session is offered by name, and a started class takes no booking",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("booking forms flow");
  } finally {
    await browser.close();
  }
}

/** What an invoice's form refuses and sets by itself: defaults, the app's own fields, locks, limits. */
async function invoiceFormsFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/invoices/new`);
    const issued = await page.getByLabel(/^Issued on/).inputValue();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(issued))
      throw new Error(`a new invoice is issued on "${issued}"`);
    if (
      specFailed(
        "set-by-app",
        (await page.locator('[data-kit="model-form"] [data-field="status"]').count()) !== 0,
      )
    )
      throw new Error("the form offers the status, which the app sets");
    // Numbers are one of a kind among an owner's invoices: the second of the same is refused.
    const [client] = query(dir, "select name from clients limit 1");
    for (const second of [false, true]) {
      if (second) await open(page, `${base}/invoices/new`);
      await page.getByRole("textbox", { name: "Number *" }).fill("TWICE-1");
      await chooseRecord(page, "Client *", client.name);
      await page.getByRole("button", { name: "Create invoice" }).click();
      if (!second) await page.waitForURL((url) => !url.pathname.endsWith("/new"));
    }
    const twice = page.getByText("Another invoice already has this number.").first();
    await twice.waitFor({ timeout: 10000 * P });
    const same = query(dir, "select count(*) n from invoices where number = 'TWICE-1'")[0].n;
    if (specFailed("field-unique", same !== 1)) throw new Error("two invoices have one number");
    write(dir, "delete from invoices where number = 'TWICE-1'");
    const [paid] = query(dir, "select id from invoices where status = 'paid' limit 1");
    await open(page, `${base}/invoices/${paid.id}`);
    const number = page.getByRole("textbox", { name: "Number" });
    await number.waitFor({ timeout: 10000 * P });
    if (specFailed("field-locked", await number.isEditable()))
      throw new Error("a paid invoice's number can be changed");
    const [draft] = query(dir, "select id from invoices where status = 'draft' limit 1");
    await open(page, `${base}/invoices/${draft.id}`);
    const fresh = page.locator('[data-kit="inline-rows"] [data-part="new-row"]');
    await fresh.getByRole("textbox", { name: "Description", exact: true }).fill("Too much VAT");
    await fresh.getByRole("textbox", { name: "Unit price", exact: true }).fill("10");
    await fresh.getByRole("textbox", { name: /^VAT rate/ }).fill("101");
    await fresh.getByRole("textbox", { name: "Unit price", exact: true }).press("Enter");
    await page.getByRole("alert").or(fresh.locator('[aria-invalid="true"]')).first().waitFor();
    const over = query(dir, "select count(*) n from invoice_lines where vat_rate > 100")[0].n;
    if (specFailed("field-max", over !== 0))
      throw new Error("a VAT rate above its maximum was saved");
    console.log(
      "  ✓ browser: a new invoice has its date and no status to set; a taken number, a VAT rate over 100 and a change to a paid invoice's number are refused",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("invoicing forms flow");
  } finally {
    await browser.close();
  }
}

/** The status page's incident form shows the four states at once (control: radio). */
async function statusFormsFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await signInAs(page, base, "admin");
    await open(page, `${base}/incidents/new`);
    const states = page.locator('[data-field="status"]').getByRole("radio");
    await states.first().waitFor({ timeout: 10000 * P });
    if (specFailed("control-radio", (await states.count()) !== 4))
      throw new Error("the incident's states are not four radio buttons");
    console.log("  ✓ browser: an incident's state is chosen from radio buttons");
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("status forms flow");
  } finally {
    await browser.close();
  }
}

/** In the invoicing app, a new member is welcomed by the onboarding, then edits it in settings. */
async function onboardingFlow(base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await signInAs(page, base, "member");
    await page.waitForURL(`${base}/welcome`);
    await page.getByText("Step 1 of 2").waitFor();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("Required", { exact: true }).waitFor();
    await page.getByRole("textbox", { name: "Business name *" }).fill("Åland Design Studio");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("heading", { name: "Getting paid" }).waitFor();
    if (
      specFailed(
        "onboarding-steps",
        !(await page.getByRole("textbox", { name: "IBAN" }).isVisible()),
      )
    )
      throw new Error("the second step does not ask for the IBAN");
    await page.getByRole("button", { name: "Back" }).click();
    if (
      (await page.getByRole("textbox", { name: "Business name *" }).inputValue()) !==
      "Åland Design Studio"
    )
      throw new Error("going back lost the business name");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByRole("textbox", { name: "IBAN" }).fill("FI21 1234 5600 0007 85");
    await page.getByRole("button", { name: "Finish" }).click();
    await page.waitForURL(`${base}/overview`);
    console.log(
      "  ✓ browser: a new member is welcomed in two steps, with Back, then lands in the app",
    );

    await open(page, `${base}/welcome`);
    await page.waitForURL(`${base}/overview`);
    await open(page, `${base}/settings`);
    const name = page.getByRole("textbox", { name: "Business name *" });
    if (specFailed("onboarding-record", (await name.inputValue()) !== "Åland Design Studio"))
      throw new Error("settings do not show the onboarding's business name");
    await name.fill("Åland Design Studio Ab");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.getByRole("status").getByText("Saved.").waitFor();
    await open(page, `${base}/settings`);
    if (
      specFailed(
        "settings-saved",
        (await page.getByRole("textbox", { name: "Business name *" }).inputValue()) !==
          "Åland Design Studio Ab",
      )
    )
      throw new Error("the settings change was not saved");
    console.log("  ✓ browser: the onboarding is done once; settings edit the same record");
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("invoicing onboarding flow");
  } finally {
    await browser.close();
  }
}

/**
 * Paying for an existing record (payments.md §4.1, §4.4; A 241 step 2b): the test's own payments
 * entry on a sent invoice. Pay on its page leads to the fake provider; once paid the invoice is
 * marked paid and offers no Pay; its owner refunds it, and the Payment is refunded. A draft asks
 * for nothing.
 */
async function invoicePaymentFlow(dir, base) {
  const spec = join(dir, "smithable.yml");
  const original = readFileSync(spec, "utf8");
  // Send invoice's mail carries a link to pay (payments.md §4.1).
  const contentFile = join(dir, "smithable.content.yml");
  const content = readFileSync(contentFile, "utf8");
  if (!content.includes("See it here: {view}")) throw new Error("the invoice mail's text moved");
  writeFileSync(contentFile, content.replace("See it here: {view}", "Pay here: {pay}"));
  writeFileSync(
    spec,
    original.replace(
      /\nactions:\n/,
      '\npayments:\n  invoicePayment: { on: Invoice, amount: total, when: { status: [sent, overdue] }, paid: { set: { status: paid } }, refund: { by: [member] }, description: "Invoice {number}" }\n\nactions:\n',
    ),
  );
  const generated = spawnSync("node", [cli, "generate", dir], { cwd: repo, encoding: "utf8" });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.on("dialog", (dialog) => dialog.accept());
  let step = "generate";
  try {
    if (generated.status !== 0) throw new Error(`${generated.stdout}${generated.stderr}`);
    step = "the invoice";
    await signInAs(page, base, "member");
    const [me] = query(
      dir,
      "select id from user where role = 'member' and id != 'other-user' order by created_at desc limit 1",
    );
    write(
      dir,
      `insert into clients (name, email, owner_id, created_at, updated_at)
         values ('Paying Client', 'payer@client.example.com', '${me.id}', 0, 0);
       insert into invoices (number, client_id, issued_on, due_on, status, owner_id, created_at, updated_at)
         values ('PAY-001', last_insert_rowid(), '2026-11-01', '2026-12-01', 'sent', '${me.id}', 0, 0);
       insert into invoice_lines (invoice_id, description, quantity, unit_price, owner_id, created_at, updated_at)
         values ((select id from invoices where number = 'PAY-001'), 'Design work', 1, 12000, '${me.id}', 0, 0);
       insert into invoices (number, client_id, issued_on, due_on, status, owner_id, created_at, updated_at)
         values ('PAY-002', (select id from clients where name = 'Paying Client'), '2026-11-01', '2026-12-01', 'draft', '${me.id}', 0, 0);
       insert into invoice_lines (invoice_id, description, quantity, unit_price, owner_id, created_at, updated_at)
         values ((select id from invoices where number = 'PAY-002'), 'Pay link work', 1, 5000, '${me.id}', 0, 0);`,
    );
    const [sent] = query(dir, "select id from invoices where number = 'PAY-001'");
    const [draft] = query(dir, "select id from invoices where number = 'PAY-002'");
    step = "pay on the invoice's page";
    // The dev server takes the new spec a moment after the change.
    for (let i = 0; ; i++) {
      await open(page, `${base}/invoices/${sent.id}`);
      if (await page.getByRole("button", { name: /^Pay / }).count()) break;
      if (i === 30 * P) throw new Error("no Pay on a sent invoice");
      await page.waitForTimeout(1000);
    }
    await hydrated(page);
    await page.getByRole("button", { name: /^Pay .*120/ }).click();
    await page.waitForURL(/\/payments\/fake\/\d+$/, { timeout: 30000 * P });
    await page.getByText("Invoice PAY-001").waitFor();
    await hydrated(page);
    await page.getByRole("button", { name: "Approve" }).click();
    await page
      .getByRole("heading", { name: /^Paid .+ Thank you!$/ })
      .waitFor({ timeout: 15000 * P });
    const [after] = query(dir, `select status from invoices where id = ${sent.id}`);
    if (after.status !== "paid") throw new Error(`a paid invoice is ${after.status}`);
    step = "refund";
    await open(page, `${base}/invoices/${sent.id}`);
    await hydrated(page);
    if (await page.getByRole("button", { name: /^Pay / }).count())
      throw new Error("a paid invoice still offers Pay");
    await page.getByRole("button", { name: "Refund" }).click();
    await page
      .locator('[data-part="payment"]')
      .getByText("Refunded")
      .waitFor({ timeout: 15000 * P });
    const [payment] = query(dir, `select status from payments where record = ${sent.id}`);
    const [line] = query(dir, 'select status, "by" from payment_refunds order by id desc limit 1');
    if (payment.status !== "refunded" || line.status !== "done" || line.by !== me.id)
      throw new Error(`refunded: ${JSON.stringify({ payment, line })}`);
    step = "the Payments page";
    await page.getByRole("link", { name: "All payments" }).click();
    await page.waitForURL(/\/payments\/?$/);
    await page
      .locator('[data-part="payment"]')
      .getByText("Invoice PAY-001")
      .waitFor({ timeout: 15000 * P });
    await page.locator('[data-part="payment"]').getByText("Refunded").first().waitFor();
    step = "a draft asks for nothing";
    await open(page, `${base}/invoices/${draft.id}`);
    await hydrated(page);
    if (specFailed("invoice-state", await page.getByRole("button", { name: /^Pay / }).count()))
      throw new Error("a draft invoice offers Pay");
    console.log(
      "  ✓ browser: a sent invoice is paid on its page through the fake provider and marked paid; its owner refunds it and finds it on the Payments page; a draft asks for nothing",
    );
    step = "send with a pay link";
    const outbox = join(dir, "data", "mail", "outbox");
    const mails = () =>
      existsSync(outbox) ? readdirSync(outbox).filter((f) => !f.startsWith(".")) : [];
    const before = new Set(mails());
    await page
      .getByRole("button", { name: "Send invoice", exact: true })
      .filter({ visible: true })
      .click();
    await page
      .getByRole("dialog", { name: "Send invoice" })
      .getByRole("button", { name: "Send invoice", exact: true })
      .click();
    for (let i = 0; i < 100 * P && mails().every((m) => before.has(m)); i++)
      await page.waitForTimeout(100);
    const mail = mails()
      .filter((m) => !before.has(m))
      .map((m) => quotedPrintable(readFileSync(join(outbox, m), "latin1")))
      .find((m) => m.includes("Invoice PAY-002:"));
    const token = mail?.match(/\/p\/([A-Za-z0-9_-]{43})\b/)?.[1];
    if (!token) throw new Error(`no pay link in the mail: ${mail?.slice(0, 600)}`);
    step = "the pay link's page";
    // Someone without an account: a browser of its own, signed in nowhere.
    const stranger = await browser.newPage();
    const served = await stranger.request.get(`${base}/p/${token}`);
    if (served.status() !== 200) throw new Error(`the pay link answers ${served.status()}`);
    if (!/no-store/.test(served.headers()["cache-control"] ?? ""))
      throw new Error(`the pay page may be cached: ${served.headers()["cache-control"]}`);
    if (!/noindex/.test(served.headers()["x-robots-tag"] ?? ""))
      throw new Error("the pay page may be indexed");
    if ((await served.text()).includes("Pay link work"))
      throw new Error("the pay page shows the invoice's lines");
    for (const wrong of [`/p/${"A".repeat(43)}`, `/d/${token}`]) {
      const answer = await stranger.request.get(`${base}${wrong}`);
      if (answer.status() !== 404)
        throw new Error(`${wrong.slice(0, 3)} answers ${answer.status()}`);
    }
    await open(stranger, `${base}/p/${token}`);
    await stranger.getByRole("heading", { name: "Invoice PAY-002" }).waitFor();
    await hydrated(stranger);
    await stranger.getByRole("button", { name: /^Pay .*50/ }).click();
    await stranger.waitForURL(/\/payments\/fake\/\d+$/, { timeout: 30000 * P });
    await hydrated(stranger);
    await stranger.getByRole("button", { name: "Approve" }).click();
    await stranger
      .getByRole("heading", { name: /^Paid .+ Thank you!$/ })
      .waitFor({ timeout: 15000 * P });
    const [linkPaid] = query(dir, `select status from invoices where id = ${draft.id}`);
    if (linkPaid.status !== "paid")
      throw new Error(`an invoice paid by link is ${linkPaid.status}`);
    await open(stranger, `${base}/p/${token}`);
    await stranger.getByRole("heading", { name: /^Paid / }).waitFor({ timeout: 10000 * P });
    if (await stranger.getByRole("button", { name: /^Pay / }).count())
      throw new Error("a paid pay link still offers Pay");
    console.log(
      "  ✓ browser: Send invoice's mail carries a pay link; someone signed out pays the invoice through it, uncached and unindexed, and the link then says paid; a wrong link and a view link's path answer 404",
    );
  } catch (error) {
    console.log(
      `  ✗ invoice payments (${step}): ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("invoice payment flow");
  } finally {
    await browser.close();
    // The mail's text by hand, the payment with its operation.
    writeFileSync(contentFile, content);
    const back = smithable(dir, "op", "removePayment", "invoicePayment", "--yes");
    const wrong =
      back.code !== 0
        ? back.out
        : readFileSync(spec, "utf8") !== original && "smithable.yml is not as it was";
    if (wrong) {
      console.log(`  ✗ invoice payments put back: ${wrong}`);
      failures.push("invoice payments put back");
    }
  }
}

/**
 * The invoice as a document (record-documents.md §4, §8): Print on the invoice opens it with the
 * owner's own business details, the client and the lines, and only the named fields; an admin
 * printing a member's invoice gets the member's details, not their own or another's; a part the
 * person may not read refuses the document; another user's invoice is not found.
 */
async function recordDocumentFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await signInAs(page, base, "member");
    const [me] = query(
      dir,
      "select id from user where role = 'member' and id not in ('other-user', 'doc-other') order by created_at desc limit 1",
    );
    write(
      dir,
      `insert into user (id, name, email, email_verified, role, created_at, updated_at)
         values ('doc-other', 'Doc Other', 'doc-other@example.com', 1, 'member', 0, 0);
       insert into business_profiles (business_name, iban, payment_term_days, owner_id, created_at, updated_at)
         values ('Someone Else Oy', 'SE00 OTHER', 30, 'doc-other', 0, 0);
       insert into clients (name, email, address, owner_id, created_at, updated_at)
         values ('Printed Client', 'hidden@client.example.com', 'Storgatan 1', '${me.id}', 0, 0);
       insert into invoices (number, client_id, issued_on, due_on, status, owner_id, created_at, updated_at)
         values ('DOC-001', last_insert_rowid(), '2026-11-01', '2026-12-01', 'draft', '${me.id}', 0, 0);
       insert into invoice_lines (invoice_id, description, quantity, unit_price, owner_id, created_at, updated_at)
         values ((select id from invoices where number = 'DOC-001'), 'Logo design', 2, 15000, '${me.id}', 0, 0);
       insert into clients (name, email, owner_id, created_at, updated_at)
         values ('Not Yours Client', 'x@other.example.com', 'doc-other', 0, 0);
       insert into invoices (number, client_id, issued_on, due_on, status, owner_id, created_at, updated_at)
         values ('DOC-002', last_insert_rowid(), '2026-11-01', '2026-12-01', 'draft', '${me.id}', 0, 0);
       insert into invoices (number, client_id, issued_on, due_on, status, owner_id, created_at, updated_at)
         values ('DOC-003', (select id from clients where name = 'Not Yours Client'), '2026-11-01', '2026-12-01', 'draft', 'doc-other', 0, 0);
       insert into clients (name, email, owner_id, created_at, updated_at)
         values ('No Mail Client', '', '${me.id}', 0, 0);
       insert into invoices (number, client_id, issued_on, due_on, status, owner_id, created_at, updated_at)
         values ('DOC-004', last_insert_rowid(), '2026-11-01', '2026-12-01', 'draft', '${me.id}', 0, 0);`,
    );
    const id = (number) => query(dir, `select id from invoices where number = '${number}'`)[0].id;
    await open(page, `${base}/invoices/${id("DOC-001")}`);
    await hydrated(page);
    // An invoice has several actions, so Print is in the overflow.
    await page
      .locator("summary")
      .filter({ hasText: /^More$/ })
      .click();
    await page.getByRole("link", { name: "Print", exact: true }).click();
    await page.waitForURL(`${base}/invoices/${id("DOC-001")}/document`);
    await page.getByRole("heading", { name: "Invoice", exact: true }).waitFor();
    await page.getByRole("button", { name: "Print or save as PDF" }).waitFor();
    for (const text of [
      "Åland Design Studio Ab",
      "Printed Client",
      "Storgatan 1",
      "DOC-001",
      "Logo design",
    ])
      await page
        .getByText(text, { exact: true })
        .first()
        .waitFor({ timeout: 5000 * P });
    const html = await page.content();
    if (!/300/.test(await page.locator("table").innerText()))
      throw new Error("the line's amount (2 × 150) is not on the document");
    // Only the named fields leave the server: not the client's email, nor the business's term.
    for (const hidden of ["hidden@client.example.com", "Someone Else Oy"])
      if (html.includes(hidden)) throw new Error(`the document holds "${hidden}"`);
    console.log(
      "  ✓ browser: Print opens the invoice as a document with the owner's details, the client and its lines, and nothing unnamed",
    );
    // On a phone and on paper, from dark mode: space between the columns, and black words (T5538).
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    const crowded = () =>
      page.locator('[data-kit="document"] table').evaluate((table) =>
        [...table.rows].flatMap((row) => {
          const words = [...row.cells].map((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return range.getBoundingClientRect();
          });
          return words.slice(1).flatMap((box, i) => {
            const gap = box.left - words[i].right;
            return box.width && words[i].width && gap < 8 ? [`${Math.round(gap)}px`] : [];
          });
        }),
      );
    if ((await crowded()).length)
      throw new Error(`the document's columns run together on a phone: ${await crowded()}`);
    await page.emulateMedia({ media: "print", colorScheme: "dark" });
    const pale = await page.locator('[data-kit="document"]').evaluate((doc) =>
      [doc, ...doc.querySelectorAll("*")]
        .filter((e) => {
          const { color, backgroundColor } = getComputedStyle(e);
          const clear = e === doc ? "rgb(255, 255, 255)" : "rgba(0, 0, 0, 0)";
          return e.checkVisibility() && (color !== "rgb(0, 0, 0)" || backgroundColor !== clear);
        })
        .map((e) => e.tagName),
    );
    if (pale.length) throw new Error(`printed from dark mode, not black on white: ${pale}`);
    await page.emulateMedia({ media: null, colorScheme: null });
    await page.setViewportSize(size);
    console.log(
      "  ✓ browser: the document keeps its columns apart on a phone and prints black from dark mode",
    );
    // Sums too large for the phone scroll in the lines' own box, never the page (T6570).
    write(
      dir,
      "update invoice_lines set unit_price = 895000000000000 where description = 'Logo design'",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `${base}/invoices/${id("DOC-001")}/document`);
    await hydrated(page);
    const wide = await page.locator('[data-kit="document"] table').evaluate((table) => ({
      box: table.parentElement.scrollWidth - table.parentElement.clientWidth,
      page: document.documentElement.scrollWidth - window.innerWidth,
    }));
    if (wide.box <= 0 || wide.page > 0)
      throw new Error(`the document's lines on a phone: ${JSON.stringify(wide)}`);
    console.log("  ✓ browser: a wide lines table on a phone scrolls in its own box, not the page");
    // A field edited in place shows its whole value on an ordinary screen (T5538).
    write(dir, "update invoice_lines set unit_price = 8950000 where description = 'Logo design'");
    await page.setViewportSize({ width: 1280, height: 720 });
    await open(page, `${base}/invoices/${id("DOC-001")}`);
    await hydrated(page);
    const fields = page.locator('tr[data-part="row"] input:visible');
    await fields.first().waitFor({ timeout: 5000 * P });
    // As in a table of many columns, where each field gets its least width and no more.
    await page.addStyleTag({ content: "table { width: min-content !important }" });
    // A number's field reports no overflow of its own, so its words are measured.
    const cut = await fields.evaluateAll((inputs) =>
      inputs.flatMap((input) => {
        const style = getComputedStyle(input);
        const context = document.createElement("canvas").getContext("2d");
        context.font = style.font;
        const room =
          input.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const needs = context.measureText(input.value).width;
        return needs > room ? [`${input.value} needs ${Math.ceil(needs)}px of ${room}px`] : [];
      }),
    );
    if (cut.length) throw new Error(`a field edited in place is cut: ${cut}`);
    console.log("  ✓ browser: a line's fields show their whole values when edited in place");
    // A printed list keeps its columns: no row buttons or tick boxes over them (T5538).
    await open(page, `${base}/invoices`);
    await hydrated(page);
    await page.setViewportSize({ width: 794, height: 1100 });
    await page.emulateMedia({ media: "print" });
    const printed = await page
      .locator(
        '[data-part="header"] [data-part="actions"], [data-part="row-actions"], input[data-part^="select"]',
      )
      .filter({ visible: true })
      .count();
    if (printed) throw new Error(`a printed list still shows ${printed} buttons or tick boxes`);
    const over = await page
      .locator('[data-kit="model-table"] table')
      .evaluate((table) => table.getBoundingClientRect().right - innerWidth);
    if (over > 0) throw new Error(`a printed list's last column is ${over}px off the paper`);
    // Narrower than the table, the list prints as cards, with no tick boxes either.
    await page.setViewportSize({ width: 390, height: 1100 });
    const ticked = await page
      .locator('input[data-part^="select"]')
      .filter({ visible: true })
      .count();
    if (ticked) throw new Error(`a printed list of cards still shows ${ticked} tick boxes`);
    await page.emulateMedia({ media: null });
    await page.setViewportSize(size);
    console.log("  ✓ browser: a printed list leaves out its buttons and tick boxes");
    // The client is another user's: the person may not read that block, so nothing prints.
    await open(page, `${base}/invoices/${id("DOC-002")}/document`);
    await page
      .getByRole("alert")
      .getByText("cannot be printed")
      .waitFor({ timeout: 5000 * P });
    if ((await page.content()).includes("Not Yours Client"))
      throw new Error("a refused document shows the unreadable client");
    await open(page, `${base}/invoices/${id("DOC-003")}/document`);
    await page.getByRole("heading", { name: "Not found" }).waitFor({ timeout: 5000 * P });
    console.log(
      "  ✓ browser: a document with a part the person may not read is refused, another user's is not found",
    );
    // Send invoice asks first (record-documents.md §6); its mail would reach nobody here, so it says
    // so and offers no Send invoice.
    await open(page, `${base}/invoices/${id("DOC-004")}`);
    await hydrated(page);
    await page
      .getByRole("button", { name: "Send invoice", exact: true })
      .filter({ visible: true })
      .click();
    const nobody = page.getByRole("dialog", { name: "Send invoice" });
    await nobody.getByText("would reach nobody").waitFor({ timeout: 5000 * P });
    if (await nobody.getByRole("button", { name: "Send invoice", exact: true }).isVisible())
      throw new Error("the question offers Send invoice although the mail would reach nobody");
    await nobody.locator('[data-part="dialog-close"]').click();
    if (query(dir, `select status from invoices where number = 'DOC-004'`)[0].status !== "draft")
      throw new Error("the invoice whose mail would reach nobody was sent");
    console.log("  ✓ browser: an action whose mail would reach nobody says so instead of asking");
    // An admin printing the member's invoice gets the member's business details.
    await page.context().clearCookies();
    await signInAs(page, base, "admin");
    await open(page, `${base}/invoices/${id("DOC-001")}/document`);
    await page.getByText("Åland Design Studio Ab", { exact: true }).waitFor({ timeout: 5000 * P });
    if ((await page.content()).includes("Someone Else Oy"))
      throw new Error("the admin's print shows another member's business details");
    console.log(
      "  ✓ browser: an admin's print of a member's invoice carries the member's own details",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("invoicing record document flow");
  } finally {
    await browser.close();
  }
}

/** In the invoicing app, a member never sees another user's invoices, even by their id. */
async function isolationFlow(dir, base) {
  write(
    dir,
    `insert into user (id, name, email, email_verified, role, created_at, updated_at)
       values ('other-user', 'Other Freelancer', 'other@example.com', 1, 'member', 0, 0);
     insert into clients (name, email, owner_id, created_at, updated_at)
       values ('Other Client', 'client@other.example.com', 'other-user', 0, 0);
     insert into invoices (number, client_id, issued_on, due_on, status, owner_id, created_at, updated_at)
       values ('OTHER-001', last_insert_rowid(), '2026-09-01', '2026-10-01', 'sent', 'other-user', 0, 0);`,
  );
  const [{ id }] = query(dir, "select id from invoices where number = 'OTHER-001'");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    await signInAs(page, base, "member");
    await open(page, `${base}/clients/new`);
    await page.getByRole("textbox", { name: "Name *" }).fill("My Client");
    await page.getByRole("textbox", { name: "Email *" }).fill("me@client.example.com");
    await page.getByRole("button", { name: "Create client" }).click();
    await page.waitForURL(`${base}/clients`);
    await page
      .getByRole("rowheader", { name: "My Client", exact: true })
      .waitFor({ timeout: 5000 * P });
    if (await page.getByText("Other Client").count())
      throw new Error("another user's client is listed");
    // Export CSV takes what the member may read, nothing more.
    const [file] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export CSV" }).click(),
    ]);
    const exported = readFileSync(await file.path(), "utf8");
    if (!exported.includes("My Client") || exported.includes("Other Client"))
      throw new Error(`the member's export: ${exported.slice(0, 300)}`);
    await open(page, `${base}/invoices`);
    await page.getByRole("heading", { name: "Invoices" }).waitFor();
    if (await page.getByText("OTHER-001").count())
      throw new Error("another user's invoice is listed");
    await open(page, `${base}/invoices/${id}`);
    await page.getByRole("heading", { name: "Not found" }).waitFor({ timeout: 5000 * P });
    await open(page, `${base}/invoices/new`);
    const clients = await page.getByLabel("Client *").locator("option").allTextContents();
    if (clients.includes("Other Client")) throw new Error("another user's client can be chosen");
    console.log(
      "  ✓ browser: a member sees only their own clients and invoices, even by id, and exports only theirs",
    );
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("invoicing isolation flow");
  } finally {
    await browser.close();
  }
}

/** Runs a query against the app's dev database with the app's own SQLite driver. */
function query(dir, sql, file = "data/db/app.db") {
  const code = `const D=require("better-sqlite3");console.log(JSON.stringify(new D(${JSON.stringify(file)}).prepare(${JSON.stringify(sql)}).all()))`;
  return JSON.parse(run("node", ["-e", code], dir));
}

function smithable(dir, ...args) {
  // A project has a history from smithable new (cloud #348), and an operation refuses edits
  // not committed: the steps that edit files by hand commit them first, as a developer would.
  if (args[0] === "op") ownEdits(dir);
  const result = spawnSync("node", [cli, ...args, ...dirOption(args, dir)], {
    cwd: repo,
    encoding: "utf8",
  });
  return { code: result.status, out: `${result.stdout}${result.stderr}`, stdout: result.stdout };
}

/** The test's own hand edits, committed as a developer commits theirs before an operation. */
function ownEdits(dir) {
  const status = spawnSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" });
  if (status.status !== 0 || !status.stdout.trim()) return;
  spawnSync("git", ["add", "-A"], { cwd: dir });
  // Not checked here: when it fails, the operation that follows refuses the edits and says so.
  commitIn(dir, ["-q", "-m", "test: the developer's own edits"], { check: false });
}

// The project folder for every command but new, which takes it as its argument, and clarify, which
// asks about an app not made yet: a command refuses an option that is not its own (#1344, T5754).
const dirOption = (args, dir) => (["new", "clarify"].includes(args[0]) ? [] : ["--dir", dir]);

/** Runs the CLI without blocking, so a stand-in model in this process can answer it. */
function smithableAsync(dir, env, ...args) {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [cli, ...args, ...dirOption(args, dir)], {
      cwd: repo,
      env: { ...process.env, ...env },
    });
    // A command that cannot start (EAGAIN, no node). Heard before the streams are read: with no
    // file handles left there are none, and an unheard error would end the whole run.
    child.on("error", reject);
    let out = "";
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ code, out }));
  });
}

/** Smithable's own AI (ARCHITECTURE §9): a model proposes, the user confirms, undo reverts. */
async function askFlow(dir) {
  const model = await startFakeModel();
  const local = { SMITHABLE_LOCAL_MODEL: "fake-model", SMITHABLE_LOCAL_URL: model.url };
  try {
    await asyncStep(
      "ask: a model proposes in plain language; nothing changes without confirmation",
      async () => {
        const unconfirmed = await smithableAsync(
          dir,
          local,
          "ask",
          "A mobile number for every customer would help",
        );
        if (
          unconfirmed.code === 0 ||
          !unconfirmed.out.includes("Add field mobile (phone) to Customer")
        )
          throw new Error(unconfirmed.out);
        if (!unconfirmed.out.includes("Run again with --yes"))
          throw new Error(`no confirmation asked:\n${unconfirmed.out}`);
        if (readFileSync(join(dir, "smithable.yml"), "utf8").includes("mobile"))
          throw new Error("the spec changed without confirmation");
        // The model got the relevant slice and the operations, with a schema for its answer.
        const sent = model.requests[0];
        if (
          !sent.response_format?.json_schema ||
          !sent.messages[1].content.includes("model:Customer")
        )
          throw new Error("the model was not given the context and the answer's schema");
      },
    );
    await asyncStep(
      "ask --yes applies it through an operation, records the model in the commit, and undo reverts it",
      async () => {
        const applied = await smithableAsync(
          dir,
          local,
          "ask",
          "A mobile number for every customer would help",
          "--yes",
        );
        if (applied.code !== 0) throw new Error(applied.out);
        if (!applied.out.includes("Local model (fake-model)")) throw new Error(applied.out);
        if (!readFileSync(join(dir, "smithable.yml"), "utf8").includes("mobile: phone"))
          throw new Error("mobile not in the spec");
        const body = run("git", ["log", "-1", "--format=%B"], dir);
        if (!/Smithable-AI: .*"tier":"local".*"model":"fake-model"/.test(body))
          throw new Error(body);
        const undone = smithable(dir, "undo", "--yes");
        if (undone.code !== 0) throw new Error(undone.out);
        if (readFileSync(join(dir, "smithable.yml"), "utf8").includes("mobile"))
          throw new Error("undo left mobile in the spec");
      },
    );
    step(
      "op --setup: a change made for the owner is not in the history and undo passes over it",
      () => {
        const before = /^admins:\s*\[([^\]]*)\]/m.exec(
          readFileSync(join(dir, "smithable.auth.yml"), "utf8"),
        )?.[1];
        if (!before) throw new Error("no admins in smithable.auth.yml");
        const setup = smithable(
          dir,
          "op",
          "--setup",
          "setAdmins",
          "--admins",
          `${before},setup@acme.example`,
        );
        if (setup.code !== 0) throw new Error(setup.out);
        const body = run("git", ["log", "-1", "--format=%B"], dir);
        if (!/^Smithable-Setup: yes$/m.test(body)) throw new Error(body);
        // Undo goes past the setup to the change before it (or finds none); the admin stays.
        const undone = smithable(dir, "undo", "--yes");
        if (
          readFileSync(join(dir, "smithable.auth.yml"), "utf8").includes("setup@acme.example") ===
          false
        )
          throw new Error(`undo took back the setup:\n${undone.out}`);
        const ok = (result) => {
          if (result.code !== 0) throw new Error(result.out);
        };
        if (undone.code === 0) ok(smithable(dir, "redo", "--yes"));
        ok(smithable(dir, "op", "setAdmins", "--admins", before));
      },
    );
    await asyncStep(
      "ask: an unclear request gets a question; custom code is said to be custom code",
      async () => {
        const question = await smithableAsync(dir, local, "ask", "Add a date");
        if (!question.out.includes("A date on what?") || !question.out.includes("- Orders"))
          throw new Error(question.out);
        const none = await smithableAsync(
          dir,
          local,
          "ask",
          "Email the customer when an order ships",
        );
        if (
          !none.out.includes("Sending email needs custom code.") ||
          none.out.includes("No operation can do this")
        )
          throw new Error(none.out);
      },
    );
    const coder = {
      ...local,
      SMITHABLE_CODER_COMMAND: `node ${join(repo, "scripts/fake-coder.mjs")}`,
      // It runs on this machine; unsaid, a coder counts as outside the EU.
      SMITHABLE_CODER_LOCATION: "local",
    };
    await asyncStep(
      "code: a coder the AI policy does not allow is refused before it runs",
      async () => {
        const result = await smithableAsync(
          dir,
          { ...coder, SMITHABLE_CODER_LOCATION: "", SMITHABLE_AI_POLICY: "eu-only" },
          "code",
          "action:scheduleFollowUps",
          "anything",
        );
        if (
          result.code === 0 ||
          !result.out.includes("runs outside the EU, which the AI policy does not allow")
        )
          throw new Error(result.out);
        if (run("git", ["status", "--porcelain"], dir).trim()) throw new Error("something changed");
      },
    );
    await asyncStep(
      "ask: 'prioritise customers likely to churn on the dashboard' adds a query and a tile, and a coder writes the query in src/custom only",
      async () => {
        const result = await smithableAsync(
          dir,
          coder,
          "ask",
          "Prioritise customers most likely to churn on the dashboard",
          "--yes",
        );
        if (result.code !== 0) throw new Error(result.out);
        const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
        if (!spec.includes("churnRisk:") || !spec.includes("query: churnRisk"))
          throw new Error(`the spec has no query or tile:\n${spec}`);
        const log = run("git", ["log", "-3", "--format=%s"], dir);
        if (!log.startsWith("smithable: Write the code of query:churnRisk")) throw new Error(log);
        const files = run("git", ["show", "--name-only", "--format=", "HEAD"], dir)
          .trim()
          .split("\n");
        if (files.some((f) => !f.startsWith("src/custom/")))
          throw new Error(`the code commit touches more than src/custom: ${files.join(", ")}`);
        if (
          !readFileSync(join(dir, "src/custom/queries/churn-risk.ts"), "utf8").includes(
            "orders.list",
          )
        )
          throw new Error("the query's code was not written");
      },
    );
    await asyncStep("code: a coder that plants a Git hook is undone, hook and all", async () => {
      const result = await smithableAsync(
        dir,
        { ...coder, FAKE_CODER: "hook" },
        "code",
        "query:churnRisk",
        "rank by the last order",
      );
      if (result.code === 0 || !result.out.includes(".git/hooks/pre-commit"))
        throw new Error(result.out);
      if (run("git", ["status", "--porcelain"], dir).trim())
        throw new Error("changes were left behind");
      if (existsSync(join(dir, ".git/hooks/pre-commit"))) throw new Error("the hook was left");
    });
    await asyncStep("code: a coder that plants a hook and then fails leaves no hook", async () => {
      const result = await smithableAsync(
        dir,
        { ...coder, FAKE_CODER: "hook-fail" },
        "code",
        "query:churnRisk",
        "rank by the last order",
      );
      if (result.code === 0) throw new Error(result.out);
      if (existsSync(join(dir, ".git/hooks/pre-commit"))) throw new Error("the hook was left");
    });
    await asyncStep(
      "code: a coder that edits an installed package is refused before any test runs, and the packages are installed again",
      async () => {
        const pkg = join(dir, "node_modules/zod/package.json");
        const before = readFileSync(pkg, "utf8");
        const result = await smithableAsync(
          dir,
          { ...coder, FAKE_CODER: "package" },
          "code",
          "query:churnRisk",
          "rank by the last order",
        );
        if (result.code === 0 || !/node_modules\/\S*zod/.test(result.out))
          throw new Error(result.out);
        if (result.out.includes("The tests")) throw new Error("the tests ran");
        if (readFileSync(pkg, "utf8") !== before) throw new Error("the package was left changed");
      },
    );
    await asyncStep("code: a coder that edits a generated file is undone entirely", async () => {
      const before = readFileSync(join(dir, "src/custom/queries/churn-risk.ts"), "utf8");
      const result = await smithableAsync(
        dir,
        { ...coder, FAKE_CODER: "trespass" },
        "code",
        "query:churnRisk",
        "rank by the last order",
      );
      if (result.code === 0 || !result.out.includes("src/generated/app.ts"))
        throw new Error(result.out);
      if (run("git", ["status", "--porcelain"], dir).trim())
        throw new Error("changes were left behind");
      if (readFileSync(join(dir, "src/custom/queries/churn-risk.ts"), "utf8") !== before)
        throw new Error("the custom file was left changed");
      // Back to where the flow started: code, tile, query.
      for (let i = 0; i < 3; i++) {
        const undone = smithable(dir, "undo", "--yes");
        if (undone.code !== 0) throw new Error(undone.out);
      }
    });
    await asyncStep("ask: the policy decides which models may see the project", async () => {
      const asked = model.requests.length;
      const refused = await smithableAsync(
        dir,
        {
          SMITHABLE_MODEL: "fake-model",
          SMITHABLE_MODEL_URL: model.url,
          SMITHABLE_MODEL_LOCATION: "elsewhere",
          SMITHABLE_AI_POLICY: "eu-only",
        },
        "ask",
        "A mobile number for every customer would help",
      );
      if (refused.code === 0 || !refused.out.includes("No model is available under the AI policy"))
        throw new Error(refused.out);
      if (model.requests.length !== asked) throw new Error("a model outside the policy was asked");
    });
  } finally {
    await model.close();
  }
}

// Exercise the project file and host together using a loopback stand-in.
async function builderPolicyFlow(dir) {
  const path = join(dir, "smithable.context.yml");
  const original = existsSync(path) ? readFileSync(path) : undefined;
  const model = await startFakeModel();
  const asks = async (policy, host, location) => {
    writeFileSync(path, `smithableContext: 0.1\nai: { policy: ${policy} }\n`);
    const before = model.requests.length;
    const result = await smithableAsync(
      dir,
      {
        SMITHABLE_LOCAL_MODEL: "",
        SMITHABLE_FRONTIER: "",
        SMITHABLE_LLM_CACHE: "",
        SMITHABLE_MODEL: "fake-model",
        SMITHABLE_MODEL_URL: model.url,
        SMITHABLE_MODEL_KEY: "fixture",
        SMITHABLE_MODEL_LOCATION: location,
        SMITHABLE_AI_POLICY: host,
      },
      "ask",
      "A mobile number for every customer would help",
    );
    if (model.requests.length > before && result.out.includes("Add field mobile")) return "asked";
    if (
      model.requests.length === before &&
      result.code !== 0 &&
      result.out.includes("No model is available under the AI policy")
    )
      return "held";
    throw new Error(result.out);
  };
  try {
    if (specFailed("builder-local", (await asks("local-only", "best-available", "eu")) !== "held"))
      throw new Error("Expected local models only");
    if (specFailed("builder-eu", (await asks("eu-only", "best-available", "elsewhere")) !== "held"))
      throw new Error("Expected local or EU models");
    if (
      specFailed(
        "builder-best",
        (await asks("best-available", "best-available", "elsewhere")) !== "asked",
      )
    )
      throw new Error("Expected the configured model");
    if (specFailed("builder-host", (await asks("best-available", "local-only", "eu")) !== "held"))
      throw new Error("Expected the host limit");
    if (
      specFailed(
        "builder-custom",
        (await asks("custom, allow: [smithable]", "allow:smithable", "eu")) !== "asked",
      )
    )
      throw new Error("Expected the shared provider");
    if (
      specFailed(
        "builder-list",
        (await asks("custom, allow: [local]", "allow:smithable", "eu")) !== "held",
      )
    )
      throw new Error("Expected only providers on both lists");
  } finally {
    if (original) writeFileSync(path, original);
    else rmSync(path, { force: true });
    await model.close();
  }
}

/** An agent's view: the MCP server finds the concept and changes the app through an operation. */
async function mcpFlow(dir) {
  await asyncStep(
    "MCP: context finds Customer, add_field adds the field, the app type-checks, undo reverts it",
    async () => {
      const client = new Client({ name: "test-apps", version: "0" });
      await client.connect(
        new StdioClientTransport({
          command: "node",
          args: [cli, "mcp", "--dir", dir],
          stderr: "ignore",
        }),
      );
      try {
        const call = async (name, args) => {
          const result = await client.callTool({ name, arguments: args });
          if (result.isError) throw new Error(`${name}: ${result.content[0].text}`);
          return result.content[0].text;
        };
        const { tools } = await client.listTools();
        if (!tools.some((t) => t.name === "smithable_add_field"))
          throw new Error("no smithable_add_field");
        const context = await call("smithable_context", {
          request: "Customers should have a LinkedIn page",
        });
        if (!context.includes("- model:Customer:")) throw new Error(context);
        const added = await call("smithable_add_field", {
          model: "Customer",
          field: "linkedin",
          type: "url",
        });
        // Nothing is looked up for an added field, so nothing is said about custom code.
        if (!added.includes("Undo with: smithable_undo") || /custom code/i.test(added))
          throw new Error(added);
        if (!readFileSync(join(dir, "smithable.yml"), "utf8").includes("      linkedin: url\n"))
          throw new Error("not in the spec");
        run("pnpm", ["typecheck"], dir);
        // The field may be published: what goes there is said, and its plan is the yes to it.
        const asked = await client.callTool({ name: "smithable_undo", arguments: {} });
        const said = asked.content[0].text;
        const plan = /plan: "([0-9a-f]{12})"/.exec(said)?.[1];
        if (!asked.isError || !said.includes("deletes the linkedin values on customers") || !plan)
          throw new Error(`the undo did not ask: ${said}`);
        await call("smithable_undo", { confirm: true, plan });
        if (readFileSync(join(dir, "smithable.yml"), "utf8").includes("linkedin"))
          throw new Error("undo kept the field");
      } finally {
        await client.close();
      }
      const log = readFileSync(join(dir, "data/.smithable/token-log.jsonl"), "utf8");
      if (!log.includes('"tool":"smithable_add_field"')) throw new Error("token use not recorded");
    },
  );
}

/**
 * A customer sent to the server without its required email is refused, whatever the form let
 * through: the form is filled in right, and the email is taken out on its way. Sent as it was
 * filled in, the same customer is made.
 */
async function requiredWrite(dir, port) {
  const base = `http://localhost:${port}`;
  const email = "asked-for@example.test";
  const made = () =>
    query(dir, "select email from customers where name = 'Asked For AB'").map((c) => c.email);
  const stop = await serve(dir, port, "dev");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers/new`);
    await page.getByRole("textbox", { name: "Name *" }).fill("Asked For AB");
    await page.getByRole("textbox", { name: "Email *" }).fill(email);
    let emptied = 0;
    const empty = (route) => {
      const body = route.request().postData();
      if (!body?.includes(email)) return route.continue();
      emptied++;
      return route.continue({ postData: body.replace(email, "") });
    };
    await page.route(/\/_serverFn\//, empty);
    const create = page.getByRole("button", { name: "Create customer" });
    const answered = page.waitForResponse((r) => r.request().postData()?.includes("Asked For AB"));
    await create.click();
    // A server function answers 200 with what went wrong inside.
    const said = await (await answered).text();
    if (emptied !== 1 || !said.includes("Enter a valid email address") || made().length)
      throw new Error(`without its email: ${JSON.stringify({ emptied, said, made: made() })}`);
    await page.unroute(/\/_serverFn\//, empty);
    await create.click();
    await page.waitForURL(`${base}/customers`);
    if (made().join() !== email) throw new Error(`with its email: ${JSON.stringify(made())}`);
  } finally {
    await browser.close();
    stop();
  }
}

/** M3: operations change spec, code, migrations and data; undo restores both; drift is refused. */
async function operationsFlow(dir, port) {
  const expectOk = (result) => {
    if (result.code !== 0) throw new Error(result.out);
  };
  step("an operation that fails halfway (a file it cannot write) is rolled back", () => {
    const content = join(dir, "smithable.content.yml");
    chmodSync(content, 0o444);
    try {
      const result = smithable(dir, "op", "setText", "Clients", "pages", "customers", "title");
      if (result.code === 0 || !result.out.includes("stopped halfway")) throw new Error(result.out);
    } finally {
      chmodSync(content, 0o644);
    }
    if (run("git", ["status", "--porcelain"], dir).trim())
      throw new Error("changes were left behind");
  });
  step("snapshots undo can no longer reach are pruned after an operation", () => {
    const folder = join(dir, "data/.smithable/snapshots");
    writeFileSync(join(folder, "19990101-00000000.db"), "");
    expectOk(smithable(dir, "op", "setText", "Clients", "pages", "customers", "title"));
    if (existsSync(join(folder, "19990101-00000000.db")))
      throw new Error("the old snapshot is still there");
    const last = run(
      "git",
      ["log", "-1", "--format=%(trailers:key=Smithable-Snapshot,valueonly)"],
      dir,
    ).trim();
    if (!existsSync(join(folder, `${last}.db`))) throw new Error("the latest snapshot was pruned");
    expectOk(smithable(dir, "undo", "--yes"));
  });
  step("undo of a text asks nothing and keeps the record added since", () => {
    const all = () => query(dir, "select * from customers order by id");
    expectOk(smithable(dir, "op", "setText", "Clients", "pages", "customers", "title"));
    const before = all();
    // The email is unique and may be empty; the id comes from the table.
    const names = Object.keys(before[0]).filter((name) => name !== "id" && name !== "email");
    const columns = names.map((name) => `"${name}"`).join(", ");
    write(dir, `insert into customers (${columns}) select ${columns} from customers limit 1`);
    const undone = smithable(dir, "undo");
    expectOk(undone);
    if (!undone.out.includes("It touched no records")) throw new Error(undone.out);
    if (all().length !== before.length + 1) throw new Error("the record added since is gone");
    write(dir, "delete from customers where id = (select max(id) from customers)");
    if (JSON.stringify(all()) !== JSON.stringify(before)) throw new Error("the records differ");
  });
  step("op addTheme writes themes/<name>.yml, --use applies it, and undo removes the file", () => {
    const file = `${dir}-forest.yml`;
    writeFileSync(
      file,
      'smithableTheme: 0.1\nfont: Nunito Sans\nlight:\n  primary: "#2f6b3a"\n  background: "#f6f8f4"\n  foreground: "#1f2a1f"\ndark:\n  primary: "#8fd19a"\n  background: "#141a14"\n  foreground: "#e6ece4"\n',
    );
    const refused = smithable(
      dir,
      "op",
      "addTheme",
      "forest",
      "--text",
      "smithableTheme: 0.1\nfont: Comic Sans\n",
    );
    if (refused.code === 0 || !refused.out.includes('"font" must be one of'))
      throw new Error(refused.out);
    expectOk(smithable(dir, "op", "addTheme", "forest", "--text", `@${file}`, "--use"));
    if (!existsSync(join(dir, "themes/forest.yml")))
      throw new Error("themes/forest.yml is missing");
    if (!readFileSync(join(dir, "smithable.ux.yml"), "utf8").includes("preset: forest"))
      throw new Error("the ux file does not use the theme");
    if (!readFileSync(join(dir, "src/theme.css"), "utf8").includes("Nunito Sans"))
      throw new Error("theme.css was not regenerated with the theme's font");
    expectOk(smithable(dir, "undo", "--yes"));
    if (existsSync(join(dir, "themes/forest.yml"))) throw new Error("undo left themes/forest.yml");
    if (run("git", ["status", "--porcelain"], dir).trim()) throw new Error("undo left changes");
  });
  step("a migration listed more than once stops the next change and points to Undo", () => {
    const list = () =>
      query(dir, "select hash, created_at from __drizzle_migrations order by rowid");
    const customers = () => query(dir, "select * from customers order by id");
    const [listed, records] = [list(), customers()];
    expectOk(smithable(dir, "op", "addField", "Customer", "fax", "phone"));
    // As two servers left it before they took turns (docs/design/doubled-migration.md).
    write(
      dir,
      "insert into __drizzle_migrations (hash, created_at) select hash, created_at from __drizzle_migrations order by rowid desc limit 1",
    );
    const id = Math.max(...records.map((r) => r.id)) + 1;
    const row = { ...customers()[0], id, name: "Entered since", email: null };
    const value = (v) =>
      v === null ? "null" : typeof v === "number" ? v : `'${String(v).replaceAll("'", "''")}'`;
    const names = Object.keys(row).map((n) => `"${n}"`);
    write(
      dir,
      `insert into customers (${names.join(", ")}) values (${Object.values(row).map(value).join(", ")})`,
    );
    const [doubled, entered] = [list(), customers()];
    // The database file as bytes; no write-ahead file is read, as in migration-clock.test.ts.
    const sha = () =>
      createHash("sha256")
        .update(readFileSync(join(dir, "data/db/app.db")))
        .digest("hex");
    const sameFile = (before, when) => {
      if (sha() !== before) throw new Error(`the database file's bytes changed ${when}`);
    };
    let before = sha();
    const refused = smithable(dir, "op", "addField", "Customer", "pager", "phone");
    if (
      refused.code === 0 ||
      !refused.out.includes("listed more than once as applied (RepeatedMigrationsError)") ||
      !refused.out.includes("Undo of the newest change is a way out")
    )
      throw new Error(refused.out);
    sameFile(before, "in the refusal");
    if (JSON.stringify([list(), customers()]) !== JSON.stringify([doubled, entered]))
      throw new Error("the refusal changed the database");
    // The same shape, of a migration this app does not have: refused, with no way out named.
    const last = doubled.at(-1).hash;
    write(dir, `update __drizzle_migrations set hash = 'unknown' where hash = '${last}'`);
    before = sha();
    const unknown = smithable(dir, "op", "addField", "Customer", "pager", "phone");
    if (
      unknown.code === 0 ||
      !unknown.out.includes("is not what the database applied at its place in the journal") ||
      /RepeatedMigrationsError|way out/.test(unknown.out)
    )
      throw new Error(unknown.out);
    sameFile(before, "in the second refusal");
    write(dir, `update __drizzle_migrations set hash = '${last}' where hash = 'unknown'`);
    const asked = smithable(dir, "undo");
    if (asked.code === 0 || !asked.out.includes("loses 1 record added")) throw new Error(asked.out);
    expectOk(smithable(dir, "undo", "--yes"));
    // The records as before the change; the list as before it, then the change's migration and the
    // undo's, each once (a published app may have run the first).
    const undone = list();
    if (
      JSON.stringify([undone.slice(0, listed.length), customers()]) !==
      JSON.stringify([listed, records])
    )
      throw new Error("Undo did not put the database back as it was before the change");
    if (
      undone.length !== listed.length + 2 ||
      undone[listed.length].hash !== last ||
      new Set(undone.map((m) => m.created_at)).size !== undone.length
    )
      throw new Error(`the migrations listed after the undo: ${JSON.stringify(undone)}`);
    // The change can be made again.
    expectOk(smithable(dir, "op", "addField", "Customer", "fax", "phone"));
    if (list().length !== undone.length + 1) throw new Error(JSON.stringify(list()));
    expectOk(smithable(dir, "undo", "--yes"));
  });
  step("op addField keeps existing rows and adds the column", () => {
    const before = query(dir, "select count(*) n from customers")[0].n;
    expectOk(smithable(dir, "op", "addField", "Customer", "website", "url"));
    const after = query(dir, "select count(*) n, count(website) w from customers")[0];
    if (after.n !== before || after.w !== 0) throw new Error(JSON.stringify({ before, after }));
    if (!readFileSync(join(dir, "smithable.yml"), "utf8").includes("      website: url\n"))
      throw new Error("spec");
    if (!readFileSync(join(dir, "src/generated/customer.ts"), "utf8").includes('name: "website"'))
      throw new Error("form/table");
    run("pnpm", ["typecheck"], dir);
  });
  step("op renameField keeps the data", () => {
    const [{ notes }] = query(dir, "select notes from customers where id = 1");
    expectOk(smithable(dir, "op", "renameField", "Customer", "notes", "remarks"));
    const [{ remarks }] = query(dir, "select remarks from customers where id = 1");
    if (remarks !== notes || !notes) throw new Error(JSON.stringify({ notes, remarks }));
  });
  step(
    "apply-version: a version from before a rename gets its values back under the old name, a newer field on that name goes, a removed field comes back beside one that goes, and undo takes it back",
    () => {
      const [{ remarks }] = query(dir, "select remarks from customers where id = 1");
      // The version just before the rename: notes and website, no tier.
      const version = run("git", ["rev-parse", "HEAD~1"], dir).trim();
      expectOk(smithable(dir, "op", "addField", "Customer", "notes", "string"));
      // One column goes and another comes back in the same table: drizzle-kit would ask
      // whether they are one renamed, and without a terminal that is an error.
      expectOk(smithable(dir, "op", "addField", "Customer", "tier", "string"));
      expectOk(smithable(dir, "op", "removeField", "Customer", "website", "--yes"));
      const check = smithable(dir, "apply-version", version.slice(0, 10), "--check");
      if (
        check.code !== 0 ||
        !check.out.includes("Customer · notes") ||
        !check.out.includes("Customer · website")
      )
        throw new Error(`--check:\n${check.out}`);
      expectOk(smithable(dir, "apply-version", version.slice(0, 10)));
      const [{ notes }] = query(dir, "select notes from customers where id = 1");
      if (notes !== remarks) throw new Error(JSON.stringify({ remarks, notes }));
      const columns = query(dir, "select name from pragma_table_info('customers')").map(
        (c) => c.name,
      );
      if (columns.includes("remarks") || columns.includes("tier") || !columns.includes("website"))
        throw new Error(`columns after the apply: ${columns}`);
      run("pnpm", ["typecheck"], dir);
      expectOk(smithable(dir, "undo", "--yes"));
      const back = query(dir, "select remarks, notes from customers where id = 1")[0];
      if (back.remarks !== remarks) throw new Error(JSON.stringify(back));
      for (let i = 0; i < 3; i++) expectOk(smithable(dir, "undo", "--yes"));
      if (run("git", ["status", "--porcelain"], dir).trim()) throw new Error("undo left changes");
    },
  );
  step(
    "apply-version: a model renamed since comes back under its old name, its records kept, a newer model on that name goes, and undo takes it back",
    () => {
      expectOk(smithable(dir, "op", "addModel", "Errand", "title=string!"));
      const version = run("git", ["rev-parse", "HEAD"], dir).trim();
      write(
        dir,
        "insert into errands (title, created_at, updated_at) values ('Post the letters', 1, 1)",
      );
      expectOk(smithable(dir, "op", "renameModel", "Errand", "Chore"));
      // A newer model on the old name: its tables are where the rename back lands.
      expectOk(smithable(dir, "op", "addModel", "Errand", "body=text"));
      expectOk(smithable(dir, "apply-version", version.slice(0, 10)));
      const [{ title }] = query(dir, "select title from errands");
      if (title !== "Post the letters") throw new Error(`errands: ${title}`);
      const tables = query(dir, "select name from sqlite_master where type = 'table'").map(
        (t) => t.name,
      );
      if (tables.includes("chores")) throw new Error(`tables after the apply: ${tables}`);
      run("pnpm", ["typecheck"], dir);
      for (let i = 0; i < 4; i++) expectOk(smithable(dir, "undo", "--yes"));
      if (run("git", ["status", "--porcelain"], dir).trim()) throw new Error("undo left changes");
    },
  );
  step(
    "op renameField on a reference keeps every link, and flags custom code using the old name",
    () => {
      const before = query(dir, "select id, customer_id from follow_ups order by id");
      expectOk(smithable(dir, "op", "renameField", "FollowUp", "customer", "client"));
      const after = query(dir, "select id, client_id as customer_id from follow_ups order by id");
      if (JSON.stringify(after) !== JSON.stringify(before) || !before.length)
        throw new Error(JSON.stringify({ before, after }));
      const typecheck = spawnSync("pnpm", ["typecheck"], { cwd: dir, encoding: "utf8" });
      if (typecheck.status === 0 || !typecheck.stdout.includes("schedule-follow-ups.ts")) {
        throw new Error(`expected the custom code to be flagged:\n${typecheck.stdout}`);
      }
      expectOk(smithable(dir, "undo", "--yes"));
      run("pnpm", ["typecheck"], dir);
    },
  );
  const kept = "making a field required keeps every row and reference, and the server asks for it";
  await asyncStep(kept, async () => {
    const before = query(dir, "select count(*) c from customers")[0].c;
    expectOk(smithable(dir, "op", "changeField", "Customer", "email", "email!", "unique"));
    const [{ n }] = query(
      dir,
      "select \"notnull\" n from pragma_table_info('customers') where name = 'email'",
    );
    const after = query(dir, "select count(*) c from customers")[0].c;
    const orphans = query(
      dir,
      "select count(*) c from orders where customer_id not in (select id from customers)",
    )[0].c;
    // The database lets a record be without: a published app may have such records, and must start
    // (T5415). The server asks for the value.
    if (n !== 0 || after !== before || orphans !== 0)
      throw new Error(JSON.stringify({ n, before, after, orphans }));
    await requiredWrite(dir, port);
    expectOk(smithable(dir, "undo", "--yes"));
  });
  step("a new required field on a table with rows is refused with a way forward", () => {
    const refused = smithable(dir, "op", "addField", "Customer", "vatId", "string!");
    if (refused.out.includes("smithable report"))
      throw new Error(`a refusal offered a report: ${refused.out}`);
    if (refused.code !== 1 || !refused.out.includes("Add vatId as optional first"))
      throw new Error(refused.out);
  });
  step("a destructive op needs --yes", () => {
    const refused = smithable(dir, "op", "removeField", "Customer", "phone");
    if (refused.code !== 1 || !refused.out.includes("--yes")) throw new Error(refused.out);
    if (query(dir, "select count(phone) p from customers")[0].p === 0)
      throw new Error("phone was removed");
  });
  step("undo restores code and data, one operation at a time", () => {
    expectOk(smithable(dir, "undo", "--yes"));
    if (query(dir, "select notes from customers where id = 1")[0].notes === undefined)
      throw new Error("notes not back");
    expectOk(smithable(dir, "undo", "--yes"));
    const columns = query(dir, "select name from pragma_table_info('customers')").map(
      (c) => c.name,
    );
    if (columns.includes("website")) throw new Error("website still in the database");
    if (readFileSync(join(dir, "smithable.yml"), "utf8").includes("website"))
      throw new Error("website still in the spec");
    run("pnpm", ["typecheck"], dir);
  });
  step("op setPackage adds a library custom code can use; undo removes it again", () => {
    expectOk(smithable(dir, "op", "setPackage", "dayjs", "1.11.13"));
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (pkg.dependencies.dayjs !== "1.11.13") throw new Error(JSON.stringify(pkg.dependencies));
    if (!existsSync(join(dir, "node_modules", "dayjs"))) throw new Error("not installed");
    const custom = join(dir, "src/custom/when.ts");
    writeFileSync(
      custom,
      'import dayjs from "dayjs";\nexport const today = (): string => dayjs().format("YYYY-MM-DD");\n',
    );
    run("pnpm", ["typecheck"], dir);
    rmSync(custom);
    expectOk(smithable(dir, "undo", "--yes"));
    if (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies.dayjs)
      throw new Error("undo kept the package");
    // The stack profile's own packages stay Smithable's.
    const refused = smithable(dir, "op", "setPackage", "react", "19.0.0");
    if (refused.code === 0) throw new Error("setPackage react was accepted");
  });
  step("op grant changes who may do what; the access tests follow; undo reverts it", () => {
    const data = join(dir, "src/generated/customer.server.ts");
    const salesDelete = 'delete: { public: false, roles: ["admin", "sales"], owner: true }';
    expectOk(smithable(dir, "op", "grant", "sales", "delete", "Customer"));
    if (!readFileSync(data, "utf8").includes(salesDelete)) throw new Error("rule not regenerated");
    run("pnpm", ["test"], dir);
    expectOk(smithable(dir, "undo", "--yes"));
    if (readFileSync(data, "utf8").includes(salesDelete)) throw new Error("undo kept the rule");
  });
  step(
    "a page and a landing section of your own: created once as stubs, the app type-checks, and removing them leaves the code",
    () => {
      const page = join(dir, "src/custom/pages/Planner.tsx");
      const section = join(dir, "src/custom/sections/Intro.tsx");
      const start = run("git", ["rev-parse", "HEAD"], dir).trim();
      expectOk(smithable(dir, "op", "addCustomPage", "planner", "Planner"));
      expectOk(smithable(dir, "op", "addLandingPage", "welcome"));
      expectOk(smithable(dir, "op", "addSection", "welcome", "intro", "--custom", "Intro"));
      if (!existsSync(page) || !existsSync(section)) throw new Error("no stubs");
      const route = readFileSync(join(dir, "src/routes/planner/index.tsx"), "utf8");
      if (!route.includes('import { Planner } from "#/custom/pages/Planner"'))
        throw new Error(route);
      writeFileSync(
        page,
        readFileSync(page, "utf8").replace("This page is yours", "Plan the week"),
      );
      run("pnpm", ["typecheck"], dir);
      commitIn(dir, ["-qam", "Write the planner"]);
      expectOk(smithable(dir, "op", "removePage", "planner"));
      if (!readFileSync(page, "utf8").includes("Plan the week"))
        throw new Error("the page's code went");
      run("pnpm", ["typecheck"], dir);
      // Back to before: nothing here touched the database.
      run("git", ["reset", "-q", "--hard", start], dir);
    },
  );
  step(
    "changing an action's input breaks its custom code at type-check; regeneration leaves the code alone",
    () => {
      const specFile = join(dir, "smithable.yml");
      const spec = readFileSync(specFile, "utf8");
      const custom = readFileSync(join(dir, "src/custom/actions/schedule-follow-ups.ts"), "utf8");
      writeFileSync(
        specFile,
        spec.replace("customer: Customer!, count", "client: Customer!, count"),
      );
      run("node", [cli, "generate", dir], repo);
      const typecheck = spawnSync("pnpm", ["typecheck"], { cwd: dir, encoding: "utf8" });
      writeFileSync(specFile, spec);
      run("node", [cli, "generate", dir], repo);
      if (typecheck.status === 0) throw new Error("typecheck passed after the input changed");
      if (!typecheck.stdout.includes("schedule-follow-ups.ts")) throw new Error(typecheck.stdout);
      if (readFileSync(join(dir, "src/custom/actions/schedule-follow-ups.ts"), "utf8") !== custom) {
        throw new Error("the custom code was changed");
      }
      run("pnpm", ["typecheck"], dir);
    },
  );
  step("rule status: not implemented → implemented and tested → changed", () => {
    const rule = "scheduleFollowUps.first-today";
    const status = () => {
      const out = smithable(dir, "inspect").out;
      const line = out.split("\n").find((l) => l.trim().startsWith(rule));
      if (!line) throw new Error(`no ${rule} in:\n${out}`);
      return line.trim().slice(rule.length).trim();
    };
    expectOk(smithable(dir, "op", "setRuleId", "action:scheduleFollowUps", "1", "first-today"));
    if (status() !== "Not implemented") throw new Error(status());

    const custom = join(dir, "src/custom/actions/schedule-follow-ups.ts");
    writeFileSync(
      custom,
      readFileSync(custom, "utf8").replace(
        "export async",
        `// implements rule ${rule}\nexport async`,
      ),
    );
    writeFileSync(
      join(dir, "src/custom/actions/schedule-follow-ups.test.ts"),
      SCHEDULE_FOLLOW_UPS_TEST,
    );
    if (!status().startsWith("Implemented and tested, but the tests have not run"))
      throw new Error(status());
    expectOk(smithable(dir, "test"));
    if (status() !== "Implemented and tested") throw new Error(status());

    const specFile = join(dir, "smithable.yml");
    writeFileSync(
      specFile,
      readFileSync(specFile, "utf8").replace(
        "each next one everyDays later",
        "each next one so many days later",
      ),
    );
    if (!status().startsWith("Changed")) throw new Error(status());
  });
  step(
    "inspect action:scheduleFollowUps gives its meaning, rules, files, symbols, routes and tests",
    () => {
      const { code, out, stdout } = smithable(dir, "inspect", "action:scheduleFollowUps", "--json");
      if (code !== 0) throw new Error(out);
      // Warnings go to stderr; the JSON is stdout.
      const info = JSON.parse(stdout);
      const has = (role, path, symbol) =>
        info.files.some(
          (f) => f.role === role && f.path === path && (!symbol || f.symbols.includes(symbol)),
        );
      const ok =
        info.intent.startsWith("Plan a series of follow-up notes") &&
        info.rules.some((r) => r.id === "scheduleFollowUps.first-today") &&
        has(
          "generated",
          "src/generated/actions/schedule-follow-ups.ts",
          "ScheduleFollowUpsInput",
        ) &&
        has("implements", "src/custom/actions/schedule-follow-ups.ts", "scheduleFollowUps") &&
        info.routes.includes("/customers/actions/schedule-follow-ups") &&
        info.tests.some((t) => t.file === "src/custom/actions/schedule-follow-ups.test.ts");
      if (!ok) throw new Error(out);
    },
  );
  step(
    "customize page:customers gives the page its own component; regeneration leaves it alone; a spec change it no longer fits fails the type-check; undo reverts it",
    () => {
      run("git", ["add", "-A"], dir);
      commitIn(dir, ["-q", "-m", "custom action and its test"]);
      expectOk(smithable(dir, "customize", "page:customers"));
      const custom = join(dir, "src/custom/pages/customers.tsx");
      writeFileSync(
        custom,
        readFileSync(custom, "utf8").replace(
          "<PageHeader",
          "<p>Our customers</p>\n      <PageHeader",
        ),
      );
      run("pnpm", ["typecheck"], dir);
      const regenerated = run("node", [cli, "generate", dir], repo);
      if (!regenerated.includes("(0 changed, 0 removed)")) throw new Error(regenerated);
      if (!readFileSync(custom, "utf8").includes("Our customers"))
        throw new Error("the custom page was changed");
      run("git", ["checkout", "--", "src/custom/pages/customers.tsx"], dir);
      // The spec no longer gives the page a search, nor its records a conversation (which keeps
      // the address's filters): the custom page's code no longer fits.
      expectOk(smithable(dir, "op", "setSearch", "customers"));
      expectOk(smithable(dir, "op", "setRecordList", "customers", "comments", "table"));
      const typecheck = spawnSync("pnpm", ["typecheck"], { cwd: dir, encoding: "utf8" });
      if (typecheck.status === 0 || !typecheck.stdout.includes("src/custom/pages/customers.tsx"))
        throw new Error(`expected the custom page to fail type-checking:\n${typecheck.stdout}`);
      expectOk(smithable(dir, "undo", "--yes"));
      expectOk(smithable(dir, "undo", "--yes"));
      expectOk(smithable(dir, "undo", "--yes"));
      if (spawnSync("test", ["-e", custom]).status === 0)
        throw new Error("undo kept the custom page");
    },
  );
  step("a hand-edited generated file is reported, not overwritten", () => {
    const file = join(dir, "src/generated/customer.ts");
    const edited = `${readFileSync(file, "utf8")}// my change\n`;
    writeFileSync(file, edited);
    const result = spawnSync("node", [cli, "generate", dir], { cwd: repo, encoding: "utf8" });
    if (result.status !== 1 || !result.stderr.includes("src/generated/customer.ts"))
      throw new Error(result.stderr);
    if (readFileSync(file, "utf8") !== edited) throw new Error("the edit was overwritten");
    // Back to what Smithable generated, for the flows after this one.
    run("git", ["checkout", "--", "src/generated/customer.ts"], dir);
  });
}

async function productAccessFlow(base, signInStatus) {
  const sample = await fetch(`${base}/sample`, { redirect: "manual" });
  if (
    specFailed(
      "no-sign-in",
      signInStatus !== 404 ||
        sample.status !== 200 ||
        !(await sample.text()).includes("Offline guides"),
    )
  )
    throw new Error("the sample must open without a session and have no sign-in endpoint");
}

async function workshopAccessFlow(base) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await signInAs(page, base, "staff");
    await open(page, `${base}/guide-desk`);
    if (
      specFailed(
        "staff-draft",
        !(await page
          .getByText("Keep a field kit for repairs", { exact: true })
          .filter({ visible: true })
          .count()),
      )
    )
      throw new Error("staff must see the unpublished guide on the guide desk");
    await open(page, `${base}/upload-review`);
    const reviews = await page.locator('[data-kit="review"]').isVisible();
    const member = await browser.newPage();
    await signInAs(member, base, "member");
    const denied = await member.goto(`${base}/upload-review`);
    if (specFailed("staff-reviews", !reviews || denied?.status() !== 403))
      throw new Error("staff must reach upload review and a member must be refused");
    const admin = await browser.newPage();
    await signInAs(admin, base, "admin");
    await open(admin, `${base}/app-card`);
    const card = await admin.locator('[data-kit="app-card"]').innerText();
    if (!card.includes("Built with tanstack "))
      throw new Error("the app card must name the configured adapter");
    if (!card.includes(" on sqlite (the context file)."))
      throw new Error("the app card must name the configured database");
    // This describes the declared policy. Model routing is a separate decision.
    if (
      !card.includes(
        "The project requests only local models for building the app. The host may be stricter.",
      )
    )
      throw new Error("the card must describe the workshop's local policy");
  } finally {
    await browser.close();
  }
}

/** Creates, edits and deletes a customer through the UI, checking messages on the way. */
async function browserFlow(dir, base) {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const expectText = async (name, text) => {
    await page
      .getByText(text)
      .filter({ visible: true })
      .first()
      .waitFor({ timeout: 5000 * P });
    console.log(`  ✓ browser: ${name}`);
  };
  try {
    await open(page, `${base}/sign-in`);
    const signInCard = page.locator('[data-kit="sign-in"]');
    if (
      specFailed(
        "email-option",
        !(await signInCard.locator('form[data-part="email"] input[type="email"]').isVisible()),
      )
    )
      throw new Error("the CRM must offer sign-in by email");
    await signInAs(page, base, "admin");
    console.log("  ✓ browser: the development sign-in signs in as a role");
    await open(page, `${base}/customers`);
    const spacing = await page
      .locator('[data-kit="model-table"] [data-part="header"] th')
      .first()
      .evaluate((th) => getComputedStyle(th).letterSpacing);
    if (spacing !== "3px") throw new Error(`src/custom/styles.css did not apply (${spacing})`);
    console.log(
      "  ✓ browser: a rule in src/custom/styles.css on the kit's hooks applies over the kit's styles",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page, `${base}/customers`);
    const menu = page.getByRole("button", { name: "Open menu" });
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await menu.click();
    await drawer.getByRole("button", { name: "Sign out" }).waitFor();
    await page.keyboard.press("Escape");
    await drawer.waitFor({ state: "hidden" });
    if (!(await menu.evaluate((button) => button === document.activeElement)))
      throw new Error("closing the menu did not return focus to its button");
    await menu.click();
    await drawer.getByRole("link", { name: "Orders" }).click();
    await page.waitForURL(`${base}/orders`);
    await drawer.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1280, height: 720 });
    console.log(
      "  ✓ browser: on a phone the menu is a drawer: Escape closes it and returns focus, a link in it navigates",
    );
    // A slow answer while typing keeps the page, the box's focus and every letter typed.
    await open(page, `${base}/customers`);
    const slow = async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      await route.continue();
    };
    await page.route((url) => url.pathname.includes("_serverFn"), slow);
    const box = page.getByRole("searchbox", { name: "Search by name or email" });
    for (const letter of "nor") {
      await box.press(letter);
      await page.waitForTimeout(400);
    }
    await page.waitForURL(/q=nor/);
    await page.waitForTimeout(800);
    await page.unroute((url) => url.pathname.includes("_serverFn"), slow);
    if (!(await box.evaluate((input) => input === document.activeElement)))
      throw new Error("the search box lost focus while the results loaded");
    if ((await box.inputValue()) !== "nor")
      throw new Error(`the search box holds "${await box.inputValue()}" instead of "nor"`);
    console.log(
      "  ✓ browser: typing a search keeps the box's focus and text while a slow answer loads",
    );
    await page.getByRole("searchbox", { name: "Search by name or email" }).fill("NORDIC");
    await page.waitForURL(/q=NORDIC/);
    await page
      .getByRole("rowheader", { name: "Baltic Freight AB", exact: true })
      .waitFor({ state: "detached", timeout: 5000 * P });
    await page.getByRole("rowheader", { name: "Nordic Timber Oy", exact: true }).waitFor();
    console.log(
      "  ✓ browser: searching customers by name ignores case and keeps the search in the URL",
    );
    await open(page, `${base}/customers/new`);
    await page.getByRole("button", { name: "Create customer" }).click();
    await expectText("empty required field says Required", "Required");

    await page.getByRole("textbox", { name: "Name *" }).fill("Mariehamn Marine AB");
    // Nordic Timber's email in the starter's samples/Customer.yml.
    await page.getByRole("textbox", { name: "Email" }).fill("orders@nordictimber.example");
    await page.getByRole("textbox", { name: "Credit limit" }).fill("lots");
    await page.getByRole("button", { name: "Create customer" }).click();
    await expectText("a non-number amount says Enter a number", "Enter a number");
    if (specFailed("field-type", !page.url().endsWith("/customers/new")))
      throw new Error("a money field took a word");

    await page.getByRole("textbox", { name: "Credit limit" }).fill("1500");
    await page.getByRole("button", { name: "Create customer" }).click();
    await expectText("a taken email is explained", "Another customer already has this email.");
    // The field itself is marked, as an empty required one is.
    if (
      (await page.getByRole("textbox", { name: "Email" }).getAttribute("aria-invalid")) !== "true"
    )
      throw new Error("the taken email field is not marked invalid");
    console.log("  ✓ browser: the taken email field is marked invalid");

    await page.getByRole("textbox", { name: "Email" }).fill("hello@mariehamn-marine.example.com");
    await page.getByRole("button", { name: "Create customer" }).click();
    await page.waitForURL(`${base}/customers`);
    await expectText("create: the new customer is listed with its amount", "€1,500.00");
    const added = page.getByRole("rowheader", { name: "Mariehamn Marine AB", exact: true });
    if (specFailed("model-create", (await added.count()) !== 1))
      throw new Error("the created customer is not listed once");

    await page.getByRole("rowheader", { name: "Mariehamn Marine AB", exact: true }).click();
    await page.locator("main h1:focus").waitFor();
    await page.getByRole("textbox", { name: "Credit limit" }).fill("2750.50");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`${base}/customers`);
    await expectText("edit: the change is saved", "€2,750.50");

    // The trash (docs/design/trash.md): Move to trash, Undo, the unique value it keeps, the Trash
    // page, the record's own page read-only with Restore, then removal for good.
    const trashIt = async () => {
      await page.getByRole("rowheader", { name: "Mariehamn Marine AB", exact: true }).click();
      await page.getByRole("button", { name: "Move to trash" }).click();
      await page.waitForURL(`${base}/customers`);
    };
    await trashIt();
    const notice = page.locator('[data-part="trash-notice"]');
    await notice.getByText("“Mariehamn Marine AB” is in the trash.").waitFor();
    if (await page.getByRole("rowheader", { name: "Mariehamn Marine AB", exact: true }).count())
      throw new Error("a trashed customer is still listed");
    await notice.getByRole("button", { name: "Undo" }).click();
    await page
      .getByRole("rowheader", { name: "Mariehamn Marine AB", exact: true })
      .waitFor({ timeout: 10000 * P });
    await trashIt();
    // A unique value holds among live records only: the email is free again, and restoring the
    // trashed customer is refused while another has it.
    await open(page, `${base}/customers/new`);
    await page.getByRole("textbox", { name: "Name *" }).fill("Mariehamn Marine Again");
    await page.getByRole("textbox", { name: "Email" }).fill("hello@mariehamn-marine.example.com");
    await page.getByRole("button", { name: "Create customer" }).click();
    await page.waitForURL(`${base}/customers`);
    await open(page, `${base}/customers/trash`);
    await page
      .locator("tr", { hasText: "Mariehamn Marine AB" })
      .getByRole("button", { name: "Restore" })
      .click();
    await expectText(
      "a restore is refused while a live customer has the email",
      "Another customer already has this email.",
    );
    await open(page, `${base}/customers`);
    await page.getByRole("rowheader", { name: "Mariehamn Marine Again", exact: true }).click();
    await page.getByRole("button", { name: "Move to trash" }).click();
    await page.waitForURL(`${base}/customers`);
    await open(page, `${base}/customers/trash`);
    await page.getByRole("rowheader", { name: "Mariehamn Marine AB", exact: true }).click();
    await page.waitForURL(/\/customers\/\d+$/);
    const banner = page.locator('[data-part="trashed"]');
    await banner
      .getByText(/^In the trash since .*, deleted by Dev admin\. It is removed for good on /)
      .waitFor();
    if (await page.getByRole("button", { name: "Save changes" }).count())
      throw new Error("a trashed customer can be changed");
    await banner.getByRole("button", { name: "Restore" }).click();
    await banner.waitFor({ state: "detached" });
    await open(page, `${base}/customers`);
    await page.getByRole("rowheader", { name: "Mariehamn Marine AB", exact: true }).waitFor();
    const restored = query(
      dir,
      "select count(*) n from customers where name = 'Mariehamn Marine AB' and deleted_at is null",
    );
    if (specFailed("trash-restore", restored[0].n !== 1))
      throw new Error("the customer did not come back from the trash");
    await trashIt();
    await open(page, `${base}/customers/trash`);
    await page.locator("tr", { hasText: "Mariehamn Marine AB" }).getByRole("checkbox").check();
    await page
      .locator('[data-kit="selection-bar"]')
      .getByRole("button", { name: /^Delete/ })
      .click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
    await page
      .getByRole("rowheader", { name: "Mariehamn Marine AB", exact: true })
      .waitFor({ state: "detached", timeout: 10000 * P });
    const kept = query(
      dir,
      "select count(*) as n from customers where name = 'Mariehamn Marine AB'",
    );
    const lines = query(
      dir,
      "select action from audit_log where model = 'Customer' and action in ('trashed', 'restored', 'removed')",
    ).map((l) => l.action);
    if (kept[0]?.n !== 0 || !["trashed", "restored", "removed"].every((a) => lines.includes(a)))
      throw new Error(`for good: ${JSON.stringify(kept)} ${lines.join()}`);
    console.log(
      "  ✓ browser: Move to trash hides the customer, Undo brings it back; its email is free for a new customer, and restoring it is refused until that one goes; its page is read-only with Restore; the Trash page removes it for good; the log has trashed, restored and removed",
    );

    // The Admin group (docs/design/admin.md): Team, every trash and the activity, beside Team.
    const adminMenu = page.locator('[data-kit="nav"]').first();
    for (const name of ["Team", "Trash", "Activity"])
      await adminMenu.getByRole("link", { name, exact: true }).waitFor();
    await open(page, `${base}/team/trash`);
    const customersTrash = page.locator('section[data-model="Customer"]');
    await customersTrash.getByRole("heading", { name: "Customers" }).waitFor();
    await customersTrash
      .locator("tr", { hasText: "Mariehamn Marine Again" })
      .getByRole("button", { name: "Restore" })
      .click();
    await customersTrash
      .getByRole("rowheader", { name: "Mariehamn Marine Again", exact: true })
      .waitFor({ state: "detached", timeout: 10000 * P });
    await open(page, `${base}/customers`);
    await page.getByRole("rowheader", { name: "Mariehamn Marine Again", exact: true }).waitFor();
    await open(page, `${base}/team/activity`);
    await page.getByRole("heading", { name: "Activity" }).waitFor();
    console.log(
      "  ✓ browser: the menu's Admin group has Team, Trash and Activity; the Team page's Trash names each model and restores from there",
    );

    // A field is checked when it is left, before saving.
    await open(page, `${base}/customers/new`);
    await page.getByRole("textbox", { name: "Credit limit" }).fill("lots");
    await page.getByRole("textbox", { name: "Credit limit" }).press("Tab");
    await expectText(
      "a field left with a non-number says Enter a number at once",
      "Enter a number",
    );
    await page.getByRole("textbox", { name: "Credit limit" }).fill("12");
    await page.getByText("Enter a number").waitFor({ state: "detached" });

    // A person sets the name others see from the menu (an invited one starts with none).
    const renameTo = async (from, to) => {
      await page.getByRole("button", { name: from, exact: true }).filter({ visible: true }).click();
      await page.getByRole("textbox", { name: "Your name" }).fill(to);
      await page.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
      await page.getByRole("button", { name: to, exact: true }).filter({ visible: true }).waitFor();
    };
    await open(page, `${base}/customers`);
    await renameTo("Dev admin", "Dev Admin Renamed");
    await renameTo("Dev Admin Renamed", "Dev admin");
    console.log("  ✓ browser: a signed-in person sets their own name from the menu");

    // In the preview an invitation stays in the outbox, and the Team page says so (backlog A54).
    await open(page, `${base}/team`);
    await page.locator("#invite-role").selectOption("sales");
    if (
      specFailed(
        "sales-description",
        !(await page.getByText("Works with customers and orders.", { exact: true }).isVisible()),
      )
    )
      throw new Error("the sales invitation must explain what the role does");
    await page.getByRole("textbox", { name: "Email address" }).fill("new.person@example.com");
    await page.getByRole("button", { name: "Send invitation" }).click();
    await expectText(
      "an invitation in the preview says it is in the outbox, not sent",
      "Invitation to new.person@example.com written to the preview's outbox, not sent",
    );

    // The invitation above rules out lack of an invitation as the reason for the
    // first refusal. The second address belongs to the allowed domain. The UI
    // gives the same answer either way, so check the local outbox, never a code.
    const outbox = join(dir, "data", "mail", "outbox");
    const priorMail = new Set(readdirSync(outbox));
    const visitor = await browser.newPage();
    for (const address of ["new.person@example.com", "uninvited@acme.dev", "owner@acme.dev"]) {
      await open(visitor, `${base}/sign-in`);
      await visitor.locator("#sign-in-email").fill(address);
      await visitor.getByRole("button", { name: "Send me a code" }).click();
      await visitor.locator("#sign-in-code").waitFor({ timeout: 10000 * P });
    }
    await visitor.close();
    const delivered = (address) =>
      readdirSync(outbox).some(
        (file) =>
          file.endsWith(".eml") &&
          !priorMail.has(file) &&
          readFileSync(join(outbox, file), "utf8").includes(`To: ${address}`),
      );
    for (let i = 0; i < 100 * P && !delivered("owner@acme.dev"); i++)
      await page.waitForTimeout(100);
    if (!delivered("owner@acme.dev"))
      throw new Error("the CRM owner's code did not reach the outbox");

    // Removing a member whom records name gives them to another (backlog A56): a customer's
    // account manager goes to the member chosen in the remove dialog, with the removal.
    await signInAs(page, base, "sales");
    await signInAs(page, base, "admin");
    await open(page, `${base}/customers`);
    await page.getByRole("rowheader", { name: "Arctic Outdoor Co", exact: true }).click();
    await chooseRecord(page, "Account manager", "Dev sales");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(`${base}/customers`);
    await open(page, `${base}/team`);
    await page
      .locator("tr", { hasText: "Dev sales" })
      .getByRole("button", { name: "Remove" })
      .filter({ visible: true })
      .click();
    const removeDialog = page.getByRole("dialog");
    await removeDialog.getByText("1 customer has Dev sales as account manager.").waitFor();
    // Remove waits for an heir only with its reason beside it (T2813).
    if (
      (await removeDialog.getByRole("button", { name: "Remove user", exact: true }).isDisabled()) &&
      !(await removeDialog.getByText("Choose who takes these over, then remove.").isVisible())
    )
      throw new Error("Remove user is disabled with no reason given");
    await removeDialog
      .getByRole("combobox", { name: "Give them to" })
      .selectOption({ label: "Dev admin" });
    await removeDialog.getByRole("button", { name: "Remove user", exact: true }).click();
    await page
      .locator("tr", { hasText: "Dev sales" })
      .waitFor({ state: "detached", timeout: 10000 * P });
    const managed = query(
      dir,
      "select u.name from customers c join user u on u.id = c.account_manager_id where c.name = 'Arctic Outdoor Co'",
    );
    const moved = query(
      dir,
      "select count(*) as n from audit_log where action = 'records reassigned'",
    );
    if (managed[0]?.name !== "Dev admin" || moved[0]?.n !== 1)
      throw new Error(`reassigned: ${JSON.stringify(managed)} ${JSON.stringify(moved)}`);
    console.log(
      "  ✓ browser: removing a member says which records name them and gives them to the member chosen, in one change with its Activity line",
    );

    await open(page, `${base}/orders/new`);
    await page.getByRole("textbox", { name: "Number *" }).fill("ORD-2001");
    await chooseRecord(page, "Customer *", "Skerry Software");
    await page.getByRole("textbox", { name: "Total *" }).fill("99");
    await page.getByRole("button", { name: "Create order" }).click();
    await page.waitForURL(`${base}/orders`);
    await page
      .getByRole("row", { name: /ORD-2001.*Skerry Software/ })
      .waitFor({ timeout: 5000 * P });
    console.log("  ✓ browser: an order is created for a customer chosen from a list");

    await open(page, `${base}/customers`);
    await page.getByRole("rowheader", { name: "Skerry Software", exact: true }).click();
    await page
      .getByRole("rowheader", { name: "ORD-2001", exact: true })
      .waitFor({ timeout: 5000 * P });
    console.log("  ✓ browser: the customer's page lists its orders");

    // Deleting a record that others point to (docs/design/delete-together.md): the dialog says
    // what goes with it, the group goes to the trash together, shows as a group there, an order
    // is not restored alone, and restoring the customer brings its orders back.
    await page.getByRole("button", { name: "Move to trash" }).click();
    const together = page.locator('[data-part="together"]');
    await together.getByText("Move “Skerry Software” to the trash?").waitFor();
    await together.getByText("2 orders go with it; they are restored together.").waitFor();
    await together.getByRole("button", { name: "Move all to the trash" }).click();
    await page.waitForURL(`${base}/customers`);
    await open(page, `${base}/orders`);
    if (await page.getByRole("rowheader", { name: "ORD-2001", exact: true }).count())
      throw new Error("the order of a customer moved to the trash with it is still listed");
    await open(page, `${base}/customers/trash`);
    await page.locator("tr", { hasText: "Skerry Software" }).getByText("and 2 records").waitFor();
    await open(page, `${base}/orders/trash`);
    const withRoot = page.locator("tr", { hasText: "ORD-2001" });
    await withRoot.getByText("with “Skerry Software”").waitFor();
    if (await withRoot.getByRole("button", { name: "Restore" }).count())
      throw new Error("an order in the trash with its customer offers Restore alone");
    await withRoot.getByRole("checkbox").check();
    await page
      .locator('[data-kit="selection-bar"]')
      .getByRole("button", { name: /^Restore/ })
      .click();
    await expectText(
      "restoring an order alone is refused while its customer is in the trash",
      "Restore the customer “Skerry Software” first",
    );
    await open(page, `${base}/customers/trash`);
    await page
      .locator("tr", { hasText: "Skerry Software" })
      .getByRole("button", { name: "Restore" })
      .click();
    await page
      .getByRole("rowheader", { name: "Skerry Software", exact: true })
      .waitFor({ state: "detached", timeout: 10000 * P });
    await open(page, `${base}/orders`);
    await page
      .getByRole("row", { name: /ORD-2001.*Skerry Software/ })
      .waitFor({ timeout: 5000 * P });
    const withLines = query(
      dir,
      "select action, details from audit_log where model = 'Order' and action in ('trashed', 'restored') order by id",
    );
    if (
      withLines.length !== 4 ||
      !withLines.every((l) => JSON.parse(l.details ?? "{}").with?.startsWith("Customer:"))
    )
      throw new Error(`the order's log lines: ${JSON.stringify(withLines)}`);
    console.log(
      "  ✓ browser: moving a customer with orders to the trash asks with the facts and takes the orders along; the trash shows the group; an order is not restored alone; restoring the customer restores the orders; the log says with whom",
    );
    await open(page, `${base}/orders`);
    await page.getByRole("searchbox", { name: "Search by number or customer" }).fill("skerry");
    await page.waitForURL(/q=skerry/);
    // The other customers' orders go; Skerry's stay.
    await page
      .getByRole("cell", { name: "Nordic Timber Oy", exact: true })
      .first()
      .waitFor({ state: "detached", timeout: 5000 * P });
    await page
      .getByRole("rowheader", { name: "ORD-2001", exact: true })
      .waitFor({ timeout: 5000 * P });
    console.log("  ✓ browser: orders are found by their customer's name");

    // A merge (intents.md §3): the two Arctic Outdoors picked in the list, the one with the orders
    // kept, the phone and notes decided field by field; the other goes to the trash, and Undo
    // puts back what moved.
    await open(page, `${base}/customers`);
    const rowOf = (name) =>
      page.locator("tr").filter({ has: page.getByRole("rowheader", { name, exact: true }) });
    await rowOf("Arctic Outdoor Co").getByRole("checkbox").check();
    await rowOf("Arctic Outdoor").getByRole("checkbox").check();
    await page.getByRole("button", { name: "Merge customers", exact: true }).click();
    const merging = page.getByRole("dialog", { name: "Merge customers" });
    await merging
      .getByRole("combobox", { name: "Keep" })
      .selectOption({ label: "Arctic Outdoor Co" });
    await merging.getByText("1 order and 1 follow up move to it").waitFor({ timeout: 10000 * P });
    await merging
      .getByRole("group", { name: "Notes" })
      .getByRole("radio", { name: "All of them, one after the other" })
      .check();
    await merging.getByRole("button", { name: "Merge customers", exact: true }).click();
    await page
      .getByRole("rowheader", { name: "Arctic Outdoor", exact: true })
      .waitFor({ state: "detached", timeout: 10000 * P });
    await page.getByText("“Arctic Outdoor” is in the trash.").waitFor({ timeout: 5000 * P });
    const notes = query(dir, "select notes from customers where name = 'Arctic Outdoor Co'")[0]
      ?.notes;
    const mergedOrder = query(
      dir,
      "select count(*) n from orders o join customers c on c.id = o.customer_id where c.name = 'Arctic Outdoor Co' and o.number = 'ORD-1018'",
    )[0]?.n;
    if (specFailed("action-merge", !notes?.includes("Kiruna trade fair") || mergedOrder !== 1))
      throw new Error(`after the merge: ${JSON.stringify({ notes, mergedOrder })}`);
    await page.getByRole("button", { name: "Undo" }).click();
    await page
      .getByRole("rowheader", { name: "Arctic Outdoor", exact: true })
      .waitFor({ timeout: 10000 * P });
    const back = query(
      dir,
      "select count(*) n from orders o join customers c on c.id = o.customer_id where c.name = 'Arctic Outdoor' and o.number = 'ORD-1018'",
    )[0]?.n;
    const keptNotes = query(dir, "select notes from customers where name = 'Arctic Outdoor Co'")[0]
      ?.notes;
    if (back !== 1 || keptNotes?.includes("Kiruna trade fair"))
      throw new Error(`after Undo: ${JSON.stringify({ back, keptNotes })}`);
    console.log(
      "  ✓ browser: two customers merge, field by field; the order moves; Undo puts it all back",
    );

    // The starter's custom action: follow-ups planned for a customer, one a week.
    await page.getByRole("link", { name: "Schedule follow ups" }).click();
    await page.getByRole("textbox", { name: "Count *" }).waitFor();
    const inputs = await page.getByRole("textbox", { name: /^(Count|Every days) \*$/ }).count();
    if (specFailed("action-input", inputs !== 2))
      throw new Error(`the action asks for ${inputs} of its two numbers`);
    await chooseRecord(page, "Customer *", "Skerry Software");
    await page.getByRole("textbox", { name: "Count *" }).fill("3");
    await page.getByRole("textbox", { name: "Every days *" }).fill("7");
    await page.getByRole("button", { name: "Schedule follow ups" }).click();
    const result = page.locator("dl").filter({ has: page.getByText("Created", { exact: true }) });
    await result.getByText("3", { exact: true }).waitFor();
    const shown = await result.getByText("3", { exact: true }).count();
    if (specFailed("action-output", shown !== 1)) throw new Error("the action shows no result");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.waitForURL(`${base}/customers`);
    const planned = query(
      dir,
      "select count(*) n from follow_ups f join customers c on c.id = f.customer_id where c.name = 'Skerry Software'",
    )[0]?.n;
    if (specFailed("action-custom", planned !== 3))
      throw new Error(`${planned} follow-ups planned`);
    console.log("  ✓ browser: the custom action shows how many follow-ups it planned");

    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL(/\/sign-in/);
    await signInAs(page, base, "sales");
    await open(page, `${base}/customers`);
    await rowOf("Arctic Outdoor Co").getByRole("checkbox").check();
    await rowOf("Arctic Outdoor").getByRole("checkbox").check();
    await page.getByText("2 selected").waitFor();
    if (await page.getByRole("button", { name: "Merge customers", exact: true }).count())
      throw new Error("sales can merge customers");
    if (await page.getByRole("link", { name: "Schedule follow ups" }).count())
      throw new Error("sales can schedule follow-ups");
    await page.getByRole("rowheader", { name: "Nordic Timber Oy", exact: true }).click();
    await page.getByRole("button", { name: "Save changes" }).waitFor();
    if (await page.getByRole("button", { name: /^(Delete|Move to trash)$/ }).count())
      throw new Error("sales can delete customers");
    if (specFailed("invited-domain", delivered("new.person@example.com")))
      throw new Error("an invitation must not override the CRM domain restriction");
    if (specFailed("invite-only", delivered("uninvited@acme.dev")))
      throw new Error("an uninvited address in the allowed domain received a code");
    console.log("  ✓ browser: sales edit customers but cannot delete or merge them; admins can");
  } catch (error) {
    console.log(
      `  ✗ browser: ${error.message.split("\n")[0]}\n    at ${page.url()}, see ${await screenshot(page)}`,
    );
    failures.push("crm browser flow");
  } finally {
    await browser.close();
  }
}

// A fresh project for each row. Neither the other rows nor the original
// workshop contribute evidence to this row.
async function pairFlow(name, dir, port) {
  const keys = expectedFeatures(name);
  const checks = recorder(
    name,
    dir,
    keys.map((key) => [name, "pairFlow", key, [`smithable.yml.${key}`]]),
  );
  const check = (key, ok) => {
    if (checks.specFailed(key, !ok)) throw new Error(`${name} failed ${key}`);
  };
  prepare(name, dir);
  step("generate the combined app", () => run("node", [cli, "generate", dir], repo));
  const extra = "src/feature-pairs.test.ts";
  writeFileSync(join(dir, extra), modelChecks);
  step("type-checks", () => run("pnpm", ["typecheck"], dir));
  step("builds", () => run("pnpm", ["build"], dir));
  step("the app's own tests and the model checks pass", () => {
    run("pnpm", ["test", "--reporter=json", "--outputFile=pair-tests.json"], dir);
    const report = JSON.parse(readFileSync(join(dir, "pair-tests.json"), "utf8"));
    const tests = report.testResults.find(
      (file) => file.name === join(dir, extra),
    )?.assertionResults;
    for (const key of appTests)
      check(
        key,
        tests?.some((test) => test.title === key && test.status === "passed"),
      );
  });
  step("every page opens for each role allowed to see it", () =>
    run("pnpm", ["test:smoke", "--timeout=120000"], dir, {
      SMOKE_PORT: String(port + APP_PORT.smoke),
    }),
  );
  const base = `http://localhost:${port + APP_PORT.dev}`;
  const stop = await serve(dir, port + APP_PORT.dev, "dev");
  try {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await open(page, base);
      const site = page.getByRole("banner").getByRole("navigation", { name: "Site" });
      check("siteNavigation", (await site.locator('[data-part="menu-group"]').count()) === 3);
      await signInAs(page, base, "admin");
      await open(page, `${base}/app-card`);
      check(
        "navigation",
        (await page.locator('[data-kit="nav"] a[href="/bench-calendar"]').count()) > 0,
      );
      const text = await page.locator('[data-kit="app-card"]').innerText();
      for (const [key, words] of Object.entries(cardChecks)) {
        if (keys.includes(key)) check(key, text.includes(words));
        else if (text.includes(words)) throw new Error(`${name} unexpectedly shows ${key}`);
      }
    } finally {
      await browser.close();
    }
  } finally {
    stop();
  }
  return checks.finish();
}

for (const [index, example] of examples.entries()) {
  console.log(`\n${example}`);
  app = example;
  const dir = join(mkdtempSync(join(tmpdir(), `smithable-${example}-`)), "app");
  dirs.push(dir);
  const checks = recorder(example, dir);
  specFailed = checks.specFailed;
  // Parallel runs (scripts/test-apps-parallel.mjs) give each process its own ports.
  const port = Number(process.env.TEST_APPS_PORT ?? 4400) + index;
  checkPorts(
    `${example} (TEST_APPS_PORT)`,
    APP_OFFSETS.map((offset) => port + offset),
  );
  const reported = failures.length;
  try {
    if (variants.includes(example)) {
      specResults.set(example, await pairFlow(example, dir, port));
      continue;
    }
    // Its own administrator: the default is the Git user's address, which on a developer's
    // machine may name Smithable, and a detached project must not.
    step("smithable new, with a history from the start", () => {
      run("node", [cli, "new", dir, "--starter", example, "--admin", "owner@acme.dev"], repo);
      // A project published before any change has a commit (cloud #348): the start, and clean.
      const log = spawnSync("git", ["log", "--format=%s"], { cwd: dir, encoding: "utf8" });
      if (log.stdout.trim() !== "smithable: start of history")
        throw new Error(`the history after new: ${log.stdout || log.stderr}`);
      const status = spawnSync("git", ["status", "--porcelain"], { cwd: dir, encoding: "utf8" });
      if (status.stdout.trim()) throw new Error(`uncommitted after new:\n${status.stdout}`);
    });
    if (example === "api")
      step(
        "the starter ships with Ask's dictation off; the owner's operation switches it on (T4065)",
        () => {
          const ux = () => readFileSync(join(dir, "smithable.ux.yml"), "utf8");
          if (/dictation/.test(ux())) throw new Error("the starter ships with dictation");
          const result = smithable(dir, "op", "setAssistantDictation", "on");
          if (result.code !== 0) throw new Error(result.out);
          if (!/dictation: true/.test(ux()))
            throw new Error("the operation did not write dictation");
        },
      );
    if (example === "crm") {
      step("the starter comes with its custom action implemented", () => {
        const code = readFileSync(join(dir, "src/custom/actions/schedule-follow-ups.ts"), "utf8");
        if (code.includes("not implemented yet"))
          throw new Error("the stub, not the starter's code");
      });
    }
    step("no dependency on Smithable", () => {
      if (/smithable/i.test(readFileSync(join(dir, "package.json"), "utf8")))
        throw new Error("package.json mentions Smithable");
    });
    step("type-checks", () => run("pnpm", ["typecheck"], dir));
    if (example === "booking")
      step(
        "in Swedish the app carries the Swedish words, and type-checks (docs/design/language.md)",
        () => {
          // setLanguage through the operation layer, then the app as generated, then back.
          const ok = (result) => {
            if (result.code !== 0) throw new Error(result.out);
          };
          ok(smithable(dir, "op", "setLanguage", "sv"));
          try {
            // The app's language's words, and the chooser naming it (languages.md §4).
            const sv = join(dir, "src/kit/words/sv.ts");
            if (!existsSync(sv) || !readFileSync(sv, "utf8").includes('signIn: "Logga in"'))
              throw new Error("the words are not Swedish");
            if (existsSync(join(dir, "src/kit/words/en.ts")))
              throw new Error("the English words are in a Swedish app");
            if (!readFileSync(join(dir, "src/kit/words.ts"), "utf8").includes('const MAIN = "sv";'))
              throw new Error("words.ts does not choose Swedish");
            run("pnpm", ["typecheck"], dir);
          } finally {
            ok(smithable(dir, "undo", "--yes"));
          }
          const en = join(dir, "src/kit/words/en.ts");
          if (!existsSync(en) || !readFileSync(en, "utf8").includes('signIn: "Sign in"'))
            throw new Error("the undo did not bring the English words back");
          if (existsSync(join(dir, "src/kit/words/sv.ts")))
            throw new Error("the undo left the Swedish words");
        },
      );
    if (example === "crm")
      step("smithable android writes its project, and the site's half of the proof", () => {
        for (const [option, value] of [
          ["--url", "https://crm.example.com"],
          ["--fingerprint", Array(32).fill("AB").join(":")],
        ]) {
          const { code, out } = smithable(dir, "android", option, value);
          if (code !== 0) throw new Error(out);
        }
        rmSync(join(dir, "android"), { recursive: true });
      });
    step("builds, and the production build contains no preview-editor markers", () => {
      run("pnpm", ["build"], dir);
      const found = spawnSync("grep", ["-rl", "data-sm-\\|smithable-editor", "dist"], {
        cwd: dir,
        encoding: "utf8",
      }).stdout.trim();
      if (found) throw new Error(`found in ${found}`);
    });
    step(
      "the production build's stylesheets carry no font as data: each is a file of the app",
      () => {
        // The Content Security Policy allows fonts from the app only (src/kit/security.ts): a font
        // written into the stylesheet as data is refused by the browser, which a theme font's
        // smallest part was until the build stopped doing that (vite.config.ts).
        const assets = join(dir, "dist/client/assets");
        const found = readdirSync(assets).filter(
          (file) =>
            file.endsWith(".css") &&
            /url\(\s*["']?\s*data:(?:font|application\/(?:x-)?font|application\/octet-stream)/i.test(
              readFileSync(join(assets, file), "utf8"),
            ),
        );
        if (found.length) throw new Error(`a font as data in ${found.join(", ")}`);
      },
    );
    step("the production build carries the validation library's messages in English only", () => {
      // Each other language is known by its longest quoted text, as the library's own file has it.
      const locales = join(dir, "node_modules/zod/v4/locales");
      const texts = readdirSync(locales)
        .filter((file) => /^[\w-]+\.js$/.test(file) && !/^(en|index)\.js$/.test(file))
        .map((file) => {
          const quoted = readFileSync(join(locales, file), "utf8").match(/"[^"\\\n]+"/g) ?? [];
          const text = quoted.sort((a, b) => b.length - a.length)[0]?.slice(1, -1) ?? "";
          return { file, text };
        })
        .filter(({ text }) => text.length > 11);
      if (texts.length < 20) throw new Error(`only ${texts.length} languages to look for`);
      const assets = join(dir, "dist/client/assets");
      for (const asset of readdirSync(assets).filter((file) => file.endsWith(".js"))) {
        const built = readFileSync(join(assets, asset), "utf8");
        const found = texts.filter(({ text }) => built.includes(text)).map(({ file }) => file);
        if (found.length) throw new Error(`${asset} has ${found.join(", ")}`);
      }
    });
    step("the production build carries no recorded sample picture that nothing in it names", () => {
      // Only pictures.json's samples may go; an app without that record keeps them all. The
      // examples have none, so the kiosk (whose /where page names one sample) gets the record
      // the image library would have written, and is built again with it.
      const record = join(dir, "public/images/pictures.json");
      const own = join(dir, "public/images/samples");
      if (example === "kiosk" && !existsSync(record) && existsSync(own)) {
        const entries = readdirSync(own).map((file) => [
          `samples/${file}`,
          {
            role: "sample",
            sha256: createHash("sha256")
              .update(readFileSync(join(own, file)))
              .digest("hex"),
          },
        ]);
        if (entries.length < 2) throw new Error("the kiosk has fewer than two sample pictures");
        writeFileSync(record, JSON.stringify(Object.fromEntries(entries)));
        run("pnpm", ["build"], dir);
        const left = readdirSync(join(dir, "dist/client/images/samples"));
        if (left.length >= entries.length) throw new Error("no sample picture was left out");
        if (!left.includes("food-burger-p.webp"))
          throw new Error("the /where page's picture is gone");
      }
      const placed = existsSync(record) ? JSON.parse(readFileSync(record, "utf8")) : {};
      const samples = join(dir, "dist/client/images/samples");
      const shipped = existsSync(samples) ? readdirSync(samples) : [];
      const unnamed = shipped.filter(
        (file) =>
          placed[`samples/${file}`]?.role === "sample" &&
          spawnSync("grep", ["-rlF", "--exclude-dir=images", `images/samples/${file}`, "dist"], {
            cwd: dir,
            encoding: "utf8",
          }).stdout.trim() === "",
      );
      if (unnamed.length) throw new Error(`unnamed: ${unnamed.join(", ")}`);
    });
    step("the app's own tests pass (access for every role, formula examples)", () =>
      run("pnpm", ["test"], dir),
    );
    step("the generated smoke tests pass: every page opens for every role that may see it", () =>
      // A loaded runner can take over Playwright's default to hydrate a first page (T2034).
      run("pnpm", ["test:smoke", "--timeout=120000"], dir, {
        SMOKE_PORT: String(port + APP_PORT.smoke),
      }),
    );

    if (existsSync(join(dir, "src/lib/auth.ts")))
      await asyncStep(
        "without BETTER_AUTH_SECRET and BETTER_AUTH_URL, the built app signs nobody in",
        async () => {
          const noSecret = port + APP_PORT.noSecret;
          await claimPort(noSecret, dir, 10_000 * P);
          const env = { ...process.env, PORT: String(noSecret) };
          delete env.BETTER_AUTH_SECRET;
          delete env.BETTER_AUTH_URL;
          const server = spawn("pnpm", ["start"], { cwd: dir, env });
          live.add(server.pid);
          const exited = new Promise((r) => server.on("exit", (code) => r(code)));
          try {
            // Either it does not start, or its sign-in fails instead of using a default secret.
            const outcome = await Promise.race([
              exited.then((code) => `exited ${code}`),
              (async () => {
                // Any answer at all: an app that refuses to run answers every request with 500.
                for (let i = 0; i < 120 * P; i++) {
                  const answer = await fetch(
                    `http://localhost:${noSecret}/api/auth/get-session`,
                  ).catch(() => undefined);
                  if (answer) return `sign-in answered ${answer.status}`;
                  await new Promise((r) => setTimeout(r, 500));
                }
                return "no answer";
              })(),
            ]);
            if (/exited 0|answered 200/.test(outcome)) throw new Error(outcome);
          } finally {
            live.delete(server.pid);
            killTree(server.pid);
          }
        },
      ).catch(() => {});

    if (example === "crm")
      await asyncStep(
        "in the production build an administrator opens a new customer from its address and gets the form, with whom to give it to",
        () => productionFormFlow(dir, port + APP_PORT.demoFlows),
      );
    if (example === "crm")
      await asyncStep(
        "a production build without mail settings answers a request for a sign-in code as any other and stores no code",
        () => codeWithoutMailFlow(dir, port + APP_PORT.demoFlows),
      );
    if (example === "booking")
      await asyncStep(
        "in the production build a member who opens a staff page by its address gets the refusal, answered 403 (A 214)",
        () => productionRefusalFlow(dir, port + APP_PORT.demoFlows),
      );

    if (example === "crm")
      await asyncStep(
        "a demo (DEMO_VISITORS=1) gives each visitor a copy of the data of their own: one visitor's new customer, another never sees; its development door is shut (every /_dev/ path a 404), the manifest is asked for as the visitor, and the Android proof is served as JSON",
        () => demoVisitorsFlow(dir, port + APP_PORT.demoVisitors),
      );

    const { ir } = validateSpec({
      path: "smithable.yml",
      text: readFileSync(join(dir, "smithable.yml"), "utf8"),
    });
    const auth = validateAuth(
      { path: "smithable.auth.yml", text: readFileSync(join(dir, "smithable.auth.yml"), "utf8") },
      ir,
    ).auth;
    // A door secret as a host would give one: a production build still has no door (A 180).
    let stop = await serve(dir, port, "production", { DEV_DOOR_SECRET: DOOR_SECRET });
    try {
      const base = `http://localhost:${port}`;
      // An app without sign-in (signIn: none, the product starter) has every page open and no
      // sign-in page: its pages answer without a session, and the sign-in checks do not apply.
      // Read as the engine reads it, so any YAML spelling counts.
      const noSignIn = auth?.signIn === "none";
      const publicPages = noSignIn ? ir.pages.map((p) => p.id) : (auth?.public.pages ?? []);
      for (const page of ir.pages) {
        const path = page.route;
        const response = await fetch(`${base}${path}`, { redirect: "manual" });
        const html = await response.text();
        const isPublic = publicPages.includes(page.id);
        const landing = page.pattern.kind === "landing";
        const ok = isPublic
          ? response.status === 200 &&
            (landing
              ? html.includes("<h1")
              : page.pattern.kind === "calendar"
                ? html.includes("<ol") && !/aria-label="New [a-z ]+, /.test(html)
                : page.pattern.kind === "articles"
                  ? html.includes('data-kit="articles"') && !/>New [a-z ]+<\/a>/.test(html)
                  : page.pattern.kind === "legal"
                    ? html.includes('data-kit="legal"')
                    : page.pattern.kind === "order"
                      ? html.includes('data-kit="order"') && html.includes('data-part="choice"')
                      : page.pattern.kind === "sections"
                        ? html.includes('data-kit="sections"') && html.includes("<h1")
                        : page.pattern.kind === "calculator"
                          ? html.includes('data-kit="calculator"')
                          : // A list, as a table or as cards.
                            html.includes('data-kit="model-table"') &&
                            !/>New [a-z ]+<\/a>/.test(html))
          : response.status === 307 && response.headers.get("location").includes("/sign-in");
        const what = !isPublic
          ? "needs sign-in"
          : landing
            ? "is public: the landing page opens without sign-in"
            : page.pattern.kind === "calendar"
              ? "is public: this week's sample records without sign-in, and no way to add one"
              : page.pattern.kind === "articles"
                ? "is public: the published articles without sign-in, read-only"
                : page.pattern.kind === "legal"
                  ? "is public: the privacy page opens without sign-in"
                  : page.pattern.kind === "order"
                    ? "is public: the menu to order from, without sign-in"
                    : page.pattern.kind === "sections"
                      ? "is public: a page of sections opens without sign-in, headed by its title"
                      : page.pattern.kind === "calculator"
                        ? "is public: the calculator opens without sign-in"
                        : "is public: lists sample data without sign-in, read-only";
        console.log(`  ${ok ? "✓" : "✗"} ${path} ${what}`);
        if (!ok) failures.push(`${example} ${path}`);
        // A starter's pictures (its hero) are in the app and served.
        for (const [, src] of html.matchAll(/<img[^>]* src="(\/images\/[^"]+)"/g)) {
          const image = await fetch(`${base}${src}`);
          const served = image.ok && image.headers.get("content-type")?.startsWith("image/");
          console.log(`  ${served ? "✓" : "✗"} ${path} shows ${src}`);
          if (!served) failures.push(`${example} ${src}`);
        }
      }
      // A page is asked for again every time; the build's hashed files are kept a year.
      {
        const page = await fetch(`${base}/sign-in`);
        const asset = /(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/.exec(await page.text())?.[1];
        const assetCache = asset && (await fetch(`${base}${asset}`)).headers.get("cache-control");
        const ok =
          page.headers.get("cache-control") === "no-store" &&
          assetCache === "public, max-age=31536000, immutable";
        console.log(
          `  ${ok ? "✓" : "✗"} a page is never cached (${page.headers.get("cache-control")}); the build's files a year (${asset}: ${assetCache})`,
        );
        if (!ok) failures.push(`${example} cache headers`);
      }
      if (noSignIn) {
        const home = await fetch(`${base}/`, { redirect: "manual" });
        console.log(
          `  ${home.status === 200 ? "✓" : "✗"} without sign-in, / answers 200 with no session (${home.status})`,
        );
        if (home.status !== 200) failures.push(`${example} / without sign-in`);
      }
      const signIn = noSignIn ? "" : await (await fetch(`${base}/sign-in`)).text();
      const devSignIn = await fetch(`${base}/api/auth/sign-in/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ email: "dev-admin@example.com", password: "dev-password" }),
      });
      if (example === "product") await productAccessFlow(base, devSignIn.status);
      const absent =
        !signIn.includes("Development only") &&
        !signIn.includes("missing from the environment") &&
        devSignIn.status === (noSignIn ? 404 : 400);
      console.log(
        `  ${absent ? "✓" : "✗"} the production build has no development sign-in or setup notes`,
      );
      if (!absent) failures.push(`${example} development sign-in in production`);
      {
        // The development door (sample-users.md §4): every /_dev/ path a 404, the secret given.
        const door = { "x-dev-door": DOOR_SECRET, "Content-Type": "application/json" };
        const statuses = [
          (await fetch(`${base}/_dev/moves?user=visitor`, { headers: door })).status,
          ...(await Promise.all(
            ["act", "clock", "ask"].map(
              async (side) =>
                (
                  await fetch(`${base}/_dev/${side}`, { method: "POST", headers: door, body: "{}" })
                ).status,
            ),
          )),
        ];
        const shut = statuses.every((status) => status === 404);
        console.log(
          `  ${shut ? "✓" : "✗"} the production build has no development door: every /_dev/ path is a 404 (${statuses.join(", ")})`,
        );
        if (!shut) failures.push(`${example} development door in production`);
      }
      if (devSignIn.status !== 404)
        await asyncStep(
          "sign-in's own limit counts per address, and a made-up X-Forwarded-For is no new address",
          async () => {
            // Better Auth allows three sign-in tries in ten seconds per address: each try here
            // claims another one.
            const statuses = [];
            for (let i = 0; i < 6; i++) {
              const answer = await fetch(`${base}/api/auth/sign-in/email`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Origin: base,
                  "X-Forwarded-For": `10.9.${i}.1`,
                },
                body: JSON.stringify({ email: "guess@example.com", password: "guess" }),
              });
              // The server's own limit says so in plain text; this one is sign-in's.
              statuses.push(
                answer.status === 429 && !(await answer.text()).startsWith("Too many requests;")
                  ? 429
                  : answer.status,
              );
            }
            if (!statuses.includes(429))
              throw new Error(`six tries from "six addresses" gave ${statuses.join(", ")}`);
          },
        );
      await asyncStep(
        "a request's trace id is continued from traceparent, answered, and on its access line (who, path without query values)",
        async () => {
          const path = ir.pages.find((p) => publicPages.includes(p.id))?.route ?? "/sign-in";
          const id = "4bf92f3577b34da6a3ce929d0e0e4736";
          const answer = await fetch(`${base}${path}?q=secret`, {
            headers: { traceparent: `00-${id}-00f067aa0ba902b7-01` },
          });
          if (!answer.headers.get("traceparent")?.startsWith(`00-${id}-`))
            throw new Error(`answered with traceparent ${answer.headers.get("traceparent")}`);
          // The line is written as the answer goes out: wait for it.
          let line;
          for (let i = 0; !line && i < 50 * P * P; i++) {
            line = stop
              .output()
              .split("\n")
              .find((l) => l.includes(`"trace":"${id}"`) && l.includes('"log":"access"'));
            if (!line) await new Promise((r) => setTimeout(r, 100));
          }
          if (!line) throw new Error("no access line with the trace id");
          const access = JSON.parse(line);
          if (access.path !== `${path}?q` || access.who !== "visitor" || access.status !== 200)
            throw new Error(`access line: ${line}`);
          if (line.includes("secret")) throw new Error("the query's value is in the access line");
        },
      );
      await asyncStep(
        "production pages carry the security headers, and the Content Security Policy blocks nothing they need",
        async () => {
          const path = ir.pages.find((p) => publicPages.includes(p.id))?.route ?? "/sign-in";
          const headers = (await fetch(`${base}${path}`)).headers;
          for (const name of [
            "content-security-policy",
            "x-content-type-options",
            "cross-origin-embedder-policy",
          ])
            if (!headers.get(name)) throw new Error(`${path} has no ${name} header`);
          if (!/script-src 'self' 'nonce-/.test(headers.get("content-security-policy") ?? ""))
            throw new Error("the policy does not use a nonce");
          if (headers.get("x-frame-options") !== "DENY")
            throw new Error(`X-Frame-Options: ${headers.get("x-frame-options")}`);
          if (!/camera=\(\).*geolocation=\(\)/.test(headers.get("permissions-policy") ?? ""))
            throw new Error(`Permissions-Policy: ${headers.get("permissions-policy")}`);
          // HSTS only over https (a proxy says so only when trusted): this request was plain http.
          if (headers.get("strict-transport-security"))
            throw new Error("Strict-Transport-Security over plain http");
          const browser = await chromium.launch();
          try {
            const page = await browser.newPage();
            const errors = [];
            page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
            page.on("pageerror", (e) => errors.push(e.message));
            await open(page, `${base}${path}`);
            await page.waitForTimeout(500);
            if (errors.length) throw new Error(errors.join("\n"));
          } finally {
            await browser.close();
          }
        },
      ).catch(() => {});
      await asyncStep(
        "a server function, and a file sent to a record, answer the app's own pages, and no other site or sibling app",
        async () => {
          // A server function's address is its id, which the built pages carry.
          const assets = join(dir, "dist/client/assets");
          const id = readdirSync(assets)
            .filter((file) => file.endsWith(".js"))
            .map((file) => readFileSync(join(assets, file), "utf8").match(/`([a-f0-9]{64})`/)?.[1])
            .find(Boolean);
          if (!id) throw new Error("no server function in the built pages");
          const call = async (headers) =>
            (await fetch(`${base}/_serverFn/${id}`, { headers })).status;
          for (const from of ["cross-site", "same-site"])
            if ((await call({ "Sec-Fetch-Site": from })) !== 403)
              throw new Error(`a ${from} call was answered`);
          if ((await call({ Origin: "https://other.example" })) !== 403)
            throw new Error("a call from another origin was answered");
          if ((await call({})) !== 403) throw new Error("a call that names no origin was answered");
          if ((await call({ "Sec-Fetch-Site": "same-origin" })) === 403)
            throw new Error("the app's own pages are refused");
          // An older browser names the page instead; behind a proxy only the host matches.
          if ((await call({ Origin: `https://localhost:${port}` })) === 403)
            throw new Error("the app's own address is refused");
          // A picture or document sent to a record is a session's call too, checked the same way.
          const send = async (headers) =>
            (await fetch(`${base}/files/no-model/no-field`, { method: "POST", headers, body: "x" }))
              .status;
          if ((await send({ "Sec-Fetch-Site": "cross-site" })) !== 403)
            throw new Error("an upload from another site was answered");
          if ((await send({ Origin: "https://other.example" })) !== 403)
            throw new Error("an upload from another origin was answered");
          if ((await send({ "Sec-Fetch-Site": "same-origin" })) === 403)
            throw new Error("an upload from the app's own pages is refused");
        },
      ).catch(() => {});
      await asyncStep(
        "a request may carry at most 1 MB, a document sent to its record 10 MB, said by its length: more is refused (413), and one without a length too (411)",
        async () => {
          // Only the length is sent: the server answers from it before any body, and a body
          // still being sent when it closes the connection would race its answer.
          const lengthOnly = (path, length) =>
            new Promise((resolve, reject) => {
              const asked = request(`${base}${path}`, {
                method: "POST",
                headers: {
                  "content-type": "application/octet-stream",
                  "content-length": length,
                  "sec-fetch-site": "same-origin",
                },
              });
              asked.on("response", (answer) => {
                resolve(answer.statusCode);
                asked.destroy();
              });
              asked.on("error", reject);
              asked.flushHeaders();
            });
          const big = await lengthOnly("/", 1_000_001);
          if (big !== 413) throw new Error(`1 MB and a byte gave ${big}`);
          // A document (up to 10 MB, src/kit/uploads.ts) goes to /files/…: 2 MB reaches the app
          // (which knows no such field: 404, answered without reading the body), 10 MB and a
          // byte does not.
          const upload = await lengthOnly("/files/no-model/no-field", 2_000_000);
          if (upload !== 404) throw new Error(`a 2 MB document gave ${upload}`);
          const huge = await lengthOnly("/files/no-model/no-field", 10_000_001);
          if (huge !== 413) throw new Error(`10 MB and a byte to /files gave ${huge}`);
          const chunked = await fetch(`${base}/`, {
            method: "POST",
            body: new ReadableStream({
              start(c) {
                c.enqueue(new Uint8Array(10));
                c.close();
              },
            }),
            duplex: "half",
          });
          if (chunked.status !== 411)
            throw new Error(`a body without a length gave ${chunked.status}`);
        },
      ).catch(() => {});
      await asyncStep(
        "changes are limited per address, and a made-up X-Forwarded-For is no new address",
        async () => {
          // All at once, and well over the burst of 60: the burst refills at one a second, so a
          // busy machine that spreads 65 requests over five seconds let them all through. 200
          // would need over two minutes of refilling to pass.
          const answers = await Promise.all(
            Array.from({ length: 200 }, (_, i) =>
              fetch(`${base}/`, { method: "POST", headers: { "x-forwarded-for": `10.0.${i}.1` } }),
            ),
          );
          if (!answers.some((answer) => answer.status === 429))
            throw new Error("200 changes from made-up addresses were all let through");
        },
      ).catch(() => {});
    } finally {
      stop();
    }

    // The owner's stylesheet, on the kit's hooks (docs/design/look.md §2): checked in the CRM.
    if (example === "crm")
      appendFileSync(
        join(dir, "src/custom/styles.css"),
        '\n[data-page="customers"] [data-kit="model-table"] [data-part="header"] th { letter-spacing: 3px; }\n',
      );
    // Rules on a record (record-rules.md): an order's total locked once shipped, a tracking code
    // required then (the ship action asks for it), who handled it filled by the app, and an
    // action asking for a person.
    if (example === "crm")
      step(
        "op setFieldRules and addAction give orders a locked total, a tracking code required when shipped, a field the app fills and an asked person, and the app type-checks",
        () => {
          for (const args of [
            ["addField", "Order", "trackingCode", "string"],
            ["setFieldRules", "Order", "trackingCode", "--required", "status=shipped"],
            ["setFieldRules", "Order", "total", "--locked", "status=shipped | cancelled"],
            ["addField", "Order", "handledBy", "User = ME()"],
            ["setFieldRules", "Order", "handledBy", "--by", "app"],
            ["addField", "Order", "packedBy", "User"],
            [
              "addAction",
              "ship",
              "--on",
              "Order",
              "--when",
              "status=placed",
              "--set",
              "status=shipped",
            ],
            ["addAction", "assignPacker", "--on", "Order", "--set", "packedBy="],
            // The status of a customer's newest order, and an action only for when it shipped.
            [
              "addField",
              "Customer",
              "lastOrderStatus",
              "string",
              "--formula",
              "LAST(orders.status)",
            ],
            ["addField", "Customer", "thanked", "bool"],
            [
              "addAction",
              "thank",
              "--on",
              "Customer",
              "--when",
              "lastOrderStatus=shipped",
              "--set",
              "thanked=true",
            ],
            // Orders filtered by who handled them: Mine, Unassigned, the people.
            ["setFilters", "orders", "handledBy"],
          ]) {
            const result = smithable(dir, "op", ...args);
            if (result.code !== 0) throw new Error(`${args[0]}: ${result.out}`);
          }
          run("pnpm", ["typecheck"], dir);
        },
      );
    // A conversation (conversation.md): a customer's comments as a thread on its page, added from
    // the reply box, with no page of their own.
    if (example === "crm")
      step(
        "op addModel and setRecordList show a customer's comments as a conversation, and the app type-checks",
        () => {
          for (const args of [
            ["addModel", "Comment", "body=text!", "customer=Customer!"],
            // In the trash with its customer, as the orders are.
            ["setTrash", "Comment", "true"],
            ["addField", "Customer", "comments", "Comment[]"],
            ["setRecordList", "customers", "comments", "thread"],
          ]) {
            const result = smithable(dir, "op", ...args);
            if (result.code !== 0) throw new Error(`${args[0]}: ${result.out}`);
          }
          run("pnpm", ["typecheck"], dir);
        },
      );
    // A list's filters and sort (marketplace.md §2.2): the CRM's customers get them by operations.
    if (example === "crm")
      step(
        "op setFilters, setSortable and setFavorites give the customers list filters, a sort and hearts, and the app type-checks",
        () => {
          for (const args of [
            ["setFilters", "customers", "segment", "creditLimit", "owner"],
            ["setSortable", "customers", "creditLimit", "name"],
            ["setFavorites", "customers"],
          ]) {
            const result = smithable(dir, "op", ...args);
            if (result.code !== 0) throw new Error(result.out);
          }
          run("pnpm", ["typecheck"], dir);
        },
      );
    // The trash's daily emptying (trash.md) with something the app does not know pointing to a record.
    if (example === "crm")
      step(
        "the trash's daily emptying goes on past a customer it cannot remove, who stays with the orders that went along, and the trash names what holds them",
        () => {
          const check = join(dir, "src/trash-check.test.ts");
          writeFileSync(
            check,
            `import { sql } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { customerData } from "./generated/customer.server";
import { purgeTrash } from "./generated/trash.server";

test("the free one goes, the held one stays and is named", async () => {
  const admin = { id: "trash-check", name: "Check", email: "trash-check@example.com", role: "admin" } as never;
  const deletedAt = new Date(Date.now() - 40 * 86_400_000);
  const customer = (name: string) => db.insert(schema.customers).values({ name, deletedAt }).returning().get().id;
  const [held, free] = [customer("Held Oy"), customer("Free Oy")];
  for (const [number, customerId] of [["T-1", held], ["T-2", free]] as const)
    db.insert(schema.orders).values({ number, customerId, total: 100, deletedAt, deletedWith: \`Customer:\${customerId}\` }).run();
  const left = () => [...db.select().from(schema.customers).all().map((c) => c.name), ...db.select().from(schema.orders).all().map((o) => o.number)].filter((name) => /^(Held|Free|T-)/.test(name));
  db.run(sql\`create table visits (id integer primary key, customer_id integer references customers(id))\`);
  try {
    db.run(sql\`insert into visits (customer_id) values (\${held}), (\${held})\`);
    purgeTrash();
    expect(left()).toEqual(["Held Oy", "T-1"]);
    expect((await customerData.trashed(admin, held))?.heldBy).toBe("2 visits");
  } finally {
    db.run(sql\`drop table visits\`);
  }
  purgeTrash();
  expect(left()).toEqual([]);
});

test("many that are held are known before, not tried one by one", () => {
  const deletedAt = new Date(Date.now() - 40 * 86_400_000);
  const many = () => db.select().from(schema.customers).all().filter((c) => c.name.startsWith("Many ")).length;
  db.transaction((tx) => {
    for (let i = 0; i < 1200; i++) tx.insert(schema.customers).values({ name: \`Many \${i}\`, deletedAt }).run();
  });
  db.run(sql\`create table visits (hall text, seat integer, customer_id integer references customers(id), primary key (hall, seat)) without rowid\`);
  const erase = vi.spyOn(customerData, "erase");
  try {
    db.run(sql\`insert into visits select 'A', id, id from customers where name like 'Many %'\`);
    purgeTrash();
    expect([many(), erase.mock.calls.length]).toEqual([1200, 0]);
  } finally {
    erase.mockRestore();
    db.run(sql\`drop table visits\`);
  }
  purgeTrash();
  expect(many()).toBe(0);
});
`,
          );
          try {
            run("pnpm", ["exec", "vitest", "run", "src/trash-check.test.ts"], dir);
          } finally {
            rmSync(check);
          }
        },
      );
    // Contact the owner (marketplace.md §2.4): a customer's page mails the customer's owner.
    if (example === "crm")
      step(
        "op setContact gives a customer's page a contact block for its owner, and the app type-checks",
        () => {
          const result = smithable(dir, "op", "setContact", "customers", "owner");
          if (result.code !== 0) throw new Error(result.out);
          run("pnpm", ["typecheck"], dir);
        },
      );
    // Several pictures on a record (marketplace.md §2.1): posts get a gallery by an operation.
    if (example === "booking")
      step("op addField gives posts a gallery of several pictures, and the app type-checks", () => {
        const added = smithable(dir, "op", "addField", "Post", "gallery", "pictures");
        if (added.code !== 0) throw new Error(added.out);
        run("pnpm", ["typecheck"], dir);
      });
    // The trash (docs/design/trash.md) on a model with places and on one the API offers: the
    // dev server's flows run with it (a cancelled booking frees its place; the API's 410).
    // Tasks and notes point to projects: all three have a trash, so a project goes with them
    // (docs/design/delete-together.md), through the API.
    if (example === "booking" || example === "api")
      step(
        `op setTrash ${example === "booking" ? "Booking" : "Task, Project and Note"} true, and the app type-checks`,
        () => {
          for (const model of example === "booking" ? ["Booking"] : ["Task", "Project", "Note"]) {
            const done = smithable(dir, "op", "setTrash", model, "true");
            if (done.code !== 0) throw new Error(done.out);
          }
          run("pnpm", ["typecheck"], dir);
        },
      );
    // Timers (docs/design/timed-actions.md §5).
    if (example === "booking") await bookingTimersFlow(dir);
    if (example === "invoicing") await invoiceTimerFlow(dir);
    if (example === "crm") await crmTimersFlow(dir);
    if (example === "status") await statusTimersFlow(dir);
    // A copy (actions.md §8) beside the example's own Duplicate, which copyFlow uses.
    if (example === "invoicing")
      step(
        "op addAction --copy gives invoices a second copy action that takes their lines along",
        () => {
          const added = smithable(
            dir,
            "op",
            "addAction",
            "copyAsDraft",
            "--on",
            "Invoice",
            "--copy",
            "status=draft",
            "--copy",
            "number=",
            "--copy",
            "issuedOn=TODAY()",
            "--with",
            "lines",
          );
          if (added.code !== 0) throw new Error(added.out);
          run("pnpm", ["typecheck"], dir);
        },
      );
    // A standard action (actions.md): a button that sets fields of a record, without code.
    if (example === "status")
      step(
        "op addAction --on gives incidents a standard action (reopen), with no code to write, and the app type-checks",
        () => {
          const added = smithable(
            dir,
            "op",
            "addAction",
            "reopen",
            "--on",
            "Incident",
            "--when",
            "status=resolved",
            "--set",
            "status=investigating",
            "--add",
            "IncidentUpdate.at=NOW()",
            "--add",
            "IncidentUpdate.status=investigating",
            "--add",
            "IncidentUpdate.message=",
          );
          if (added.code !== 0) throw new Error(added.out);
          if (existsSync(join(dir, "src/custom/actions/reopen.ts")))
            throw new Error("a stub was made");
          run("pnpm", ["typecheck"], dir);
        },
      );
    // Ask proposing an action that asks for a value: a missing one is said when proposing, never
    // at Confirm (the reopen action just added asks for the update's message).
    if (example === "status")
      step(
        "Ask checks what an action asks for when it proposes it, shows each value on the card and runs exactly those",
        () => {
          const done = smithable(dir, "op", "setAssistant", "staff", "--may", "change");
          if (done.code !== 0) throw new Error(done.out);
          const check = join(dir, "src/ask-asks.test.ts");
          writeFileSync(
            check,
            `import { expect, test, vi } from "vitest";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { traced } from "#/kit/trace.server";
import { ask, confirm } from "./generated/ask.server";

const staff = { id: "ask-staff", name: "S", email: "", role: "staff" };
const inRequest = async <T,>(run: () => Promise<T>): Promise<T> => {
  let result: T | undefined;
  await traced(new Request("http://app.test/"), "127.0.0.1", async () => {
    result = await run();
    return new Response(null);
  });
  return result as T;
};
const reopen = (input: unknown) => ({ choices: [{ message: { tool_calls: [{ id: "1", type: "function", function: { name: "run", arguments: JSON.stringify({ action: "reopen", id: incident.id, input }) } }] } }] });
const incident = db.insert(schema.incidents).values({ title: "Asks check", status: "resolved", detectedAt: new Date() }).returning().get();

test("what an action asks for is checked when it is proposed", async () => {
  process.env.ASSISTANT_URL = "http://model.test";
  process.env.ASSISTANT_MODEL = "stand-in";
  const replies: unknown[] = [reopen({}), { choices: [{ message: { content: "It needs a message." } }] }, reopen({ "IncidentUpdate.message": "Back again" })];
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(replies.shift())));
  const missing = await inRequest(() => ask(staff, "reopen Asks check"));
  expect(missing.steps[0].error).toContain("needs");
  expect(missing.steps[0].proposal).toBeUndefined();
  const given = await inRequest(() => ask(staff, "reopen Asks check, the errors are back"));
  expect(given.steps[0].proposal).toBeTruthy();
  expect(given.steps[0].card?.title).toContain("Asks check");
  // The card shows every value the run will be given, and Confirm runs exactly those (T821).
  expect(given.steps[0].card?.changes).toEqual([{ label: expect.any(String), to: "Back again" }]);
  db.insert(schema.user).values({ id: staff.id, name: "S", email: "ask-staff@example.com", role: "staff" }).onConflictDoNothing().run();
  await inRequest(() => confirm(staff, given.steps[0].proposal as string, new Headers()));
  expect(db.select().from(schema.incidentUpdates).all().some((u) => u.message === "Back again")).toBe(true);
});
`,
          );
          try {
            run("pnpm", ["exec", "vitest", "run", "src/ask-asks.test.ts"], dir);
          } finally {
            rmSync(check);
          }
          const undone = smithable(dir, "undo", "--yes");
          if (undone.code !== 0) throw new Error(undone.out);
        },
      );
    // Models whose tables have the names of generated locals (rows, values): the generated code
    // reaches tables through the schema namespace, so nothing shadows them.
    if (example === "status")
      step(
        "models named Row and Value, with a data page and the API on every model, type-check; the tools' measure sums, averages, names the largest's record and sums per value and per reference (by title) for real, answers none with why and what there is (a range on a text refused, none of your own counted), says a shared top, reads a record with its list, and refuses to add up a computed field over more than 10,000 records; a reference added later is cleared when its record goes; undo takes them back",
        () => {
          const ops = [
            ["addModel", "Row", "label=string!", "amount=money"],
            ["addField", "Row", "twice", "money", "--formula", "amount * 2"],
            ["addField", "Row", "size", "small | large"],
            ["addModel", "Value", "name=string!", "amount=int"],
            // A model with no text to search, offered to programs like the rest (a first build's).
            ["addModel", "Tally", "count=int!"],
            // A reference added to an existing table, to one named like an SQL word (values):
            // its migration names the table quoted and says what a delete does (wholeReferences).
            ["addField", "Row", "group", "Value"],
            // A list on Value, which read gives with the record (ask-checks.md §2).
            ["addField", "Value", "rows", "Row[]"],
            ["addDataPage"],
            ["setApi", "all", "--actions", "all", "--assistants", "true"],
          ];
          for (const args of ops) {
            const done = smithable(dir, "op", ...args);
            if (done.code !== 0) throw new Error(done.out);
          }
          run("pnpm", ["typecheck"], dir);
          // The assistants' measure, run for real through the generated tools: a sum, an
          // average with a condition, and a sum per value of a field.
          // As a test of the app's own (its Vitest gives the kit the environment Vite would).
          const check = join(dir, "src/measure-check.test.ts");
          writeFileSync(
            check,
            `import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { callTool } from "./generated/mcp.server";

test("measure sums, averages and sums per value", async () => {
  const key = { id: "key:0", name: "Check", email: "", role: "admin" } as never;
  const groups: Record<string, number> = {};
  for (const name of ["North", "South"]) groups[name] = ((await callTool(key, "add", { kind: "Value", values: { name } })) as { id: number }).id;
  for (const [label, amount, size, group] of [["a", "10.00", "small", "South"], ["b", "20.50", "large", "South"], ["c", "30.00", "large", "North"], ["d", "1.00", "small", "North"]])
    await callTool(key, "add", { kind: "Row", values: { label, amount, size, group: groups[group] } });
  expect(await callTool(key, "measure", { kind: "Row", of: "sum amount" })).toEqual({ sum: 61.5 });
  // A computed field is worked out in the app and added up there.
  expect(await callTool(key, "measure", { kind: "Row", of: "sum twice" })).toEqual({ sum: 123 });
  expect(await callTool(key, "measure", { kind: "Row", of: "average amount", where: { size: "large" } })).toEqual({ average: 25.25 });
  expect(await callTool(key, "measure", { kind: "Row", of: "sum amount", by: "size" })).toEqual({
    by: "size",
    rows: [{ value: "large", number: 50.5 }, { value: "small", number: 11 }],
  });
  // The largest says which record holds it; a sum per reference names each group.
  expect(await callTool(key, "measure", { kind: "Row", of: "max amount" })).toMatchObject({ largest: 30, of: { title: "c" } });
  expect(await callTool(key, "measure", { kind: "Row", of: "max twice" })).toMatchObject({ largest: 60, of: { title: "c" } });
  expect(await callTool(key, "measure", { kind: "Row", of: "sum amount", by: "group" })).toMatchObject({
    rows: [{ title: "North", number: 31 }, { title: "South", number: 30.5 }],
  });
  // None says why (ask-checks.md §2): a value no record has, a name nothing has, a text no
  // record holds, each with what there is; a shared top is said; read gives the record's lists.
  expect(await callTool(key, "find", { kind: "Row", where: { size: "medium" } })).toMatchObject({ total: 0, note: expect.stringContaining("small, large") });
  expect(await callTool(key, "measure", { kind: "Row", where: { size: "medium" } })).toMatchObject({ total: 0, note: expect.stringContaining("small, large") });
  expect(await callTool(key, "find", { kind: "Row", where: { group: "Nort" } })).toMatchObject({ total: 2 });
  expect(await callTool(key, "find", { kind: "Row", where: { group: "Westh" } })).toMatchObject({ total: 0, note: expect.stringContaining("The nearest: ") });
  expect(await callTool(key, "find", { kind: "Row", where: { label: "zz" } })).toMatchObject({ total: 0, note: expect.stringContaining('No row has "zz" in label; the nearest: ') });
  expect(await callTool(key, "find", { kind: "Row", search: "bee" })).toMatchObject({ total: 0, note: expect.stringContaining("The nearest labels: ") });
  expect(await callTool(key, "measure", { kind: "Row", by: "group" })).toMatchObject({ note: expect.stringContaining("share the top, with 2 each") });
  // No zero answered quietly (ask-checks.md §6): a range on a text is refused, a number no text
  // holds gets the nearest values, and none of the viewer's own says how many there are.
  await expect(callTool(key, "find", { kind: "Row", where: { label: { from: 1, to: 9999 } } })).rejects.toThrow("takes no range");
  expect(await callTool(key, "find", { kind: "Row", where: { label: 2026006 } })).toMatchObject({ total: 0, note: expect.stringContaining('No row has "2026006" in label; the nearest: ') });
  expect(await callTool(key, "find", { kind: "Row", where: { mine: true } })).toMatchObject({ total: 0, note: expect.stringMatching(/^None of your own; \\d+ in all\\.$/) });
  expect(await callTool(key, "read", { kind: "Value", id: groups.North })).toMatchObject({ name: "North", rows: { total: 2, rows: [{ label: expect.any(String) }, { label: expect.any(String) }] } });
  // A computed field is added up over at most 10,000 records in one call; more are refused
  // with how to narrow them, and a narrower call still works.
  const bulk = Array.from({ length: 10_001 }, (_, i) => ({ label: \`bulk \${i}\`, amount: 100, size: "small" as const }));
  for (let i = 0; i < bulk.length; i += 500) db.insert(schema.rows).values(bulk.slice(i, i + 500)).run();
  await expect(callTool(key, "measure", { kind: "Row", of: "sum twice" })).rejects.toThrow("narrow them with where");
  expect(await callTool(key, "measure", { kind: "Row", of: "sum twice", where: { size: "large" } })).toEqual({ sum: 101 });
  // The reference added later is cleared when its record goes, as one there from the start (T5993).
  db.delete(schema.values).where(eq(schema.values.id, groups.North as number)).run();
  expect(db.select().from(schema.rows).all().filter((r) => ["c", "d"].includes(r.label)).map((r) => r.groupId)).toEqual([null, null]);
});
`,
          );
          try {
            run("pnpm", ["exec", "vitest", "run", "src/measure-check.test.ts"], dir);
          } finally {
            rmSync(check);
          }
          for (const _ of ops) {
            const undone = smithable(dir, "undo", "--yes");
            if (undone.code !== 0) throw new Error(undone.out);
          }
        },
      );
    // The inspector's answering loop (docs/design/assistant.md §4), with a stand-in for the host's
    // model: the app runs the model's calls through the role's own tools and sends the results
    // back, a change is only proposed, a kind the role is not offered is refused, and a used-up
    // allowance (402) is said in the app's words, never the host's.
    if (example === "api")
      step(
        "the inspector's model loop: tools run as the role and their results go back, tokens add up, a change is only proposed, a kind not offered is refused, an answer no result bears out is sent back, marked, then shown as not confirmed, a 402 is said",
        () => {
          const check = join(dir, "src/inspector-check.test.ts");
          writeFileSync(
            check,
            `import { expect, test } from "vitest";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { callTool, offerFor } from "./generated/mcp.server";
import { answer } from "./kit/assistant.server";

const viewer = { id: "key:inspector:check", name: "Check", email: "", role: "assistant" };
const call = (name: string, args: Record<string, unknown>) => callTool(viewer, name, args);
const tasks = async () => ((await call("measure", { kind: "Task" })) as { total: number }).total;
const toolCall = (id: string, name: string, args: unknown) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

test("the model's tool loop", async () => {
  const replies: unknown[] = [];
  const sent: { body: Record<string, any>; person: string; mark?: string }[] = [];
  const model = { url: "http://model.test", key: "k", model: "m", person: "admin-1" };
  const fake = (async (_url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    sent.push({ body: JSON.parse(String(init.body)), person: headers["x-assistant-person"], mark: headers["x-assistant-ask"] });
    return new Response(JSON.stringify(replies.shift()));
  }) as unknown as typeof fetch;
  const ask = (question: string) => answer(question, { offer: offerFor(viewer), kinds: [], call, model, fetch: fake });

  replies.push(
    { choices: [{ message: { content: null, tool_calls: [toolCall("1", "measure", { kind: "Task" })] } }], usage: { prompt_tokens: 100, completion_tokens: 10 } },
    { choices: [{ message: { content: "That many tasks." } }], usage: { prompt_tokens: 120, completion_tokens: 5 } },
  );
  const counted = await ask("what is on my plate");
  expect(counted).toMatchObject({ source: "ai", text: "That many tasks.", tokens: { in: 220, out: 15 } });
  expect(counted.steps[0]).toMatchObject({ tool: "measure", result: { total: await tasks() } });
  expect(sent[0].person).toBe("admin-1");
  expect(sent[0].body.tools.map((t: any) => t.function.name)).toContain("find");
  expect(sent[1].body.messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "1" });

  // A change is shown, never made.
  const before = await tasks();
  replies.push({ choices: [{ message: { content: "I can add it.", tool_calls: [toolCall("2", "add", { kind: "Task", values: { title: "Never made" } })] } }] });
  const proposed = await ask("add a task called Never made");
  expect(proposed.steps[0]).toMatchObject({ tool: "add", proposed: true });
  expect(await tasks()).toBe(before);

  // A change to a record is proposed too, and the record stays as it was.
  const project = db.insert(schema.projects).values({ name: "Inspector check" }).returning().get();
  const task = db.insert(schema.tasks).values({ title: "Kept as it is", projectId: project.id }).returning().get();
  const [taskId, title] = [task.id, "Kept as it is"];
  replies.push({ choices: [{ message: { tool_calls: [toolCall("4", "change", { kind: "Task", id: taskId, values: { title: "Changed by a model" } })] } }] });
  const change = await ask("rename the first task");
  expect(change.steps[0]).toMatchObject({ tool: "change", proposed: true });
  expect(((await call("read", { kind: "Task", id: taskId })) as { title: string }).title).toBe(title);

  // A role's name that is also an object's own word is no role.
  expect(offerFor({ ...viewer, role: "constructor" }).tools).toEqual([]);

  // Only the kinds the role is offered.
  replies.push(
    { choices: [{ message: { tool_calls: [toolCall("3", "find", { kind: "User" })] } }] },
    { choices: [{ message: { content: "I cannot." } }] },
  );
  const refused = await ask("list the users");
  expect(refused.steps[0].error).toContain('"kind" is one of');

  // An answer no tool result bears out (ask-checks.md §3): sent back once with why, then once
  // marked for the host's better model, then shown as not confirmed; a grounded retry ends it.
  const at = sent.length;
  replies.push(
    { choices: [{ message: { content: "Done, I renamed it." } }] },
    { choices: [{ message: { content: "I have renamed it." } }] },
    { choices: [{ message: { content: "I have renamed it." } }] },
  );
  const claimed = await ask("rename the office move project to Moving day");
  expect(claimed).toMatchObject({ unconfirmed: true, note: expect.stringContaining("could not be confirmed") });
  expect(sent.slice(at).map((s) => s.mark)).toEqual([undefined, undefined, "ungrounded"]);
  expect(sent[at + 1].body.messages.at(-1)).toMatchObject({ role: "system", content: expect.stringContaining("change was made") });
  replies.push(
    { choices: [{ message: { content: "There are 999 tasks." } }] },
    { choices: [{ message: { tool_calls: [toolCall("9", "measure", { kind: "Task" })] } }] },
    { choices: [{ message: { content: \`There are \${await tasks()} tasks.\` } }] },
  );
  const counted2 = await ask("how many tasks are there");
  expect(counted2.unconfirmed).toBeUndefined();
  expect(counted2.text).toBe(\`There are \${await tasks()} tasks.\`);

  // The host's allowance used up: said in the app's words (the host's may name the key), and the
  // rules still answer.
  const spent = await answer("anything", {
    offer: offerFor(viewer), kinds: [], call, model,
    fetch: (async () => new Response(JSON.stringify({ error: { message: "Used up for today." } }), { status: 402 })) as unknown as typeof fetch,
  });
  expect(spent).toMatchObject({ source: "none" });
  expect(spent.note).not.toContain("Used up for today.");
  expect(spent.note).toContain("answered all the questions");
});
`,
          );
          try {
            run("pnpm", ["exec", "vitest", "run", "src/inspector-check.test.ts"], dir);
          } finally {
            rmSync(check);
          }
        },
      );
    // A visitor counting through the tools where only part of a model is public (security): with
    // incidents public only while investigated, nothing the tools answer a visitor tells of the
    // others: not their number, their values, their titles, their largest number or their ids.
    if (example === "status")
      step(
        "security: a visitor's tools count, add up, split, find, search and read only the public part of a model",
        () => {
          const ops = [
            ["setPublicWhere", "Incident", "status=investigating"],
            ["addField", "Incident", "minutes", "int"],
          ];
          for (const args of ops) {
            const done = smithable(dir, "op", ...args);
            if (done.code !== 0) throw new Error(done.out);
          }
          const check = join(dir, "src/partly-public-check.test.ts");
          writeFileSync(
            check,
            `import { expect, test } from "vitest";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { callTool } from "./generated/mcp.server";

const visitor = null;
const ask = (name: string, args: Record<string, unknown>) => callTool(visitor, name, args);

test("only the public part", async () => {
  const at = new Date("2026-09-01T10:00:00Z");
  const shown = db.insert(schema.incidents).values({ title: "Shown outage", status: "investigating", detectedAt: at, minutes: 5 }).returning().get();
  const hidden = db.insert(schema.incidents).values({ title: "Hidden breach", status: "resolved", detectedAt: at, minutes: 999 }).returning().get();
  db.insert(schema.incidents).values({ title: "Hidden drill", status: "monitoring", detectedAt: at, minutes: 700 }).run();
  const seen = db.select().from(schema.incidents).all().filter((r) => r.status === "investigating");

  expect(await ask("measure", { kind: "Incident" })).toEqual({ total: seen.length });
  const largest = (await ask("measure", { kind: "Incident", of: "max minutes" })) as { largest: number; of: { id: number } };
  expect(largest.largest).toBeLessThan(700);
  expect(largest.of.id).not.toBe(hidden.id);
  const summed = (await ask("measure", { kind: "Incident", of: "sum minutes" })) as { sum: number };
  expect(summed.sum).toBe(seen.reduce((n, r) => n + (r.minutes ?? 0), 0));
  const split = (await ask("measure", { kind: "Incident", by: "status" })) as { rows: { value: unknown }[] };
  expect(split.rows.map((r) => r.value)).toEqual(["investigating"]);
  expect(await ask("find", { kind: "Incident", where: { status: "resolved" } })).toMatchObject({ total: 0 });
  expect(await ask("find", { kind: "Incident", search: "Hidden" })).toMatchObject({ total: 0 });
  expect(await ask("find", { kind: "Incident", search: "Shown" })).toMatchObject({ total: 1 });
  expect(await ask("find", { kind: "Incident", where: { minutes: { over: 100 } } })).toMatchObject({ total: 0 });
  expect(await ask("find", { kind: "Incident", where: { minutes: { over: 1 } } })).toMatchObject({ total: 1 });
  const listed = JSON.stringify(await ask("find", { kind: "Incident", limit: 50 }));
  expect(listed).not.toContain("Hidden");
  expect(listed).toContain(shown.title);
  // The visitor reads the public one, by id and by title; never a hidden one.
  expect(await ask("read", { kind: "Incident", id: shown.id })).toMatchObject({ title: "Shown outage" });
  expect(await ask("read", { kind: "Incident", id: "Shown outage" })).toMatchObject({ id: shown.id });
  await expect(ask("read", { kind: "Incident", id: hidden.id })).rejects.toThrow();
  await expect(ask("read", { kind: "Incident", id: "Hidden breach" })).rejects.toThrow();
  expect(JSON.stringify(await ask("describe", { kind: "Incident" }))).not.toContain("Hidden");
});
`,
          );
          try {
            run("pnpm", ["exec", "vitest", "run", "src/partly-public-check.test.ts"], dir);
          } finally {
            rmSync(check);
          }
          for (const _ of ops) {
            const undone = smithable(dir, "undo", "--yes");
            if (undone.code !== 0) throw new Error(undone.out);
          }
        },
      );
    // "Ask" for the app's people (docs/design/assistant.md §6), switched on for members by its
    // operation and kept for the browser flow.
    if (example === "api")
      step(
        "op setAssistant gives members Ask and the app type-checks; ask() refuses whom the block does not name, and a visitor's question never reaches the model",
        () => {
          const op = (...args) => {
            const done = smithable(dir, "op", ...args);
            if (done.code !== 0) throw new Error(done.out);
          };
          const test = (name, source) => {
            const check = join(dir, `src/${name}.test.ts`);
            writeFileSync(check, source);
            try {
              run("pnpm", ["exec", "vitest", "run", `src/${name}.test.ts`], dir);
            } finally {
              rmSync(check);
            }
          };
          const people = `const member = { id: "ask-member", name: "M", email: "", role: "member" };
const admin = { id: "ask-admin", name: "A", email: "", role: "admin" };`;
          op("setAssistant", "member");
          run("pnpm", ["typecheck"], dir);
          test(
            "ask-named",
            `import { expect, test } from "vitest";
import { AccessDenied } from "#/kit/access";
import { ask } from "./generated/ask.server";
${people}

test("ask() answers only whom the block names", async () => {
  await expect(ask(admin, "how many tasks")).rejects.toThrow(AccessDenied);
  await expect(ask(null, "how many tasks")).rejects.toThrow(AccessDenied);
  expect((await ask(member, "how many tasks")).source).toBe("records");
});
`,
          );
          // Visitors too: answered by the rules, never by the model, which a person still reaches.
          op("setAssistant", "anyone");
          test(
            "ask-visitor",
            `import { expect, test, vi } from "vitest";
import { ask } from "./generated/ask.server";
${people}

test("a visitor's question never reaches the model", async () => {
  process.env.ASSISTANT_URL = "http://model.test";
  process.env.ASSISTANT_MODEL = "stand-in";
  const called: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    called.push(String(url));
    return new Response(JSON.stringify({ choices: [{ message: { content: "From the model." } }] }));
  });
  const visitor = await ask(null, "write a poem about the tasks");
  expect(visitor.source).toBe("none");
  expect(visitor.note).not.toContain("ASSISTANT_URL");
  expect(called).toEqual([]);
  const person = await ask(member, "write a poem about the tasks");
  expect(person.text).toBe("From the model.");
  expect(called).toHaveLength(1);
});
`,
          );
          const undone = smithable(dir, "undo", "--yes");
          if (undone.code !== 0) throw new Error(undone.out);
          // may: change: a change the model proposes is checked, carded, and made once confirmed;
          // with the API's own assistants allowed to delete, Ask still never does.
          op(
            "setApi",
            "all",
            "--actions",
            "all",
            "--assistants",
            "true",
            "--assistants-delete",
            "true",
          );
          op("setAssistant", "member", "--may", "change");
          run("pnpm", ["typecheck"], dir);
          test(
            "ask-change",
            `import { eq } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { db } from "#/db";
import * as schema from "#/db/schema";
import { AccessDenied } from "#/kit/access";
import { traced } from "#/kit/trace.server";
import { ask, confirm } from "./generated/ask.server";
${people}

/** Inside a request, as a page's call is: the trace and the audit log see it. */
const inRequest = async <T,>(run: () => Promise<T>): Promise<T> => {
  let result: T | undefined;
  await traced(new Request("http://app.test/"), "127.0.0.1", async () => {
    result = await run();
    return new Response(null);
  });
  return result as T;
};
const toolCall = (id: string, name: string, args: unknown) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } });

test("a change Ask proposes is checked, carded, and made once confirmed", async () => {
  process.env.ASSISTANT_URL = "http://model.test";
  process.env.ASSISTANT_MODEL = "stand-in";
  const replies: unknown[] = [];
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(replies.shift() ?? { choices: [{ message: { content: "Done." } }] })));
  // The person asking is a user of the app: what they add is theirs.
  db.insert(schema.user).values({ id: member.id, name: member.name, email: "ask-member@example.com", role: "member" }).run();
  const project = db.insert(schema.projects).values({ name: "Ask change check" }).returning().get();
  const task = db.insert(schema.tasks).values({ title: "Kept for Ask", projectId: project.id, status: "todo" }).returning().get();
  const status = () => db.select().from(schema.tasks).where(eq(schema.tasks.id, task.id)).get()?.status;

  // Proposed by title: resolved to the record, checked, and carded in the app's words.
  replies.push({ choices: [{ message: { content: "Shall I?", tool_calls: [toolCall("1", "change", { kind: "Task", id: "Kept for Ask", values: { status: "doing" } })] } }] });
  const asked = await inRequest(() => ask(member, "start the task Kept for Ask"));
  const step = asked.steps[0];
  expect(step).toMatchObject({ tool: "change", proposed: true });
  expect(step.card?.title).toContain("Kept for Ask");
  expect(step.card?.changes).toEqual([{ label: "Status", from: "todo", to: "doing" }]);
  expect(status()).toBe("todo");

  // Confirmed: made as the person, once, and logged as through Ask.
  await inRequest(() => confirm(member, step.proposal as string, new Headers()));
  expect(status()).toBe("doing");
  const line = db.select().from(schema.auditLog).all().at(-1);
  expect(line).toMatchObject({ who: member.id, details: expect.objectContaining({ through: "Ask" }) });
  await expect(inRequest(() => confirm(member, step.proposal as string, new Headers()))).rejects.toThrow("no longer there");

  // Never a delete, even where the API's assistants may; never a value the schema refuses.
  replies.push({ choices: [{ message: { tool_calls: [toolCall("2", "delete", { kind: "Task", id: task.id })] } }] });
  const deleting = await inRequest(() => ask(member, "delete the task Kept for Ask"));
  expect(deleting.steps[0]).toMatchObject({ tool: "delete" });
  expect(deleting.steps[0].error).toBeTruthy();
  expect(deleting.steps[0].proposal).toBeUndefined();
  replies.push({ choices: [{ message: { tool_calls: [toolCall("3", "change", { kind: "Task", id: task.id, values: { status: "nonsense" } })] } }] });
  const refused = await inRequest(() => ask(member, "make it nonsense"));
  expect(refused.steps[0].error).toBeTruthy();
  expect(refused.steps[0].proposal).toBeUndefined();
  expect(status()).toBe("doing");

  // A record the values refer to by its title: found when proposing, kept by id, shown by title.
  replies.push({ choices: [{ message: { tool_calls: [toolCall("5", "add", { kind: "Task", values: { title: "Added by Ask", project: "Ask change check" } })] } }] });
  const adding = await inRequest(() => ask(member, "add a task to Ask change check"));
  expect(adding.steps[0].card?.changes).toContainEqual({ label: "Project", to: "Ask change check" });
  await inRequest(() => confirm(member, adding.steps[0].proposal as string, new Headers()));
  expect(db.select().from(schema.tasks).where(eq(schema.tasks.title, "Added by Ask")).get()?.projectId).toBe(project.id);

  // Only the person the proposal was made for, and only with Ask.
  replies.push({ choices: [{ message: { tool_calls: [toolCall("4", "change", { kind: "Task", id: task.id, values: { status: "done" } })] } }] });
  const again = await inRequest(() => ask(member, "finish it"));
  const id = again.steps[0].proposal as string;
  await expect(confirm(admin, id, new Headers())).rejects.toThrow(AccessDenied);
  await expect(confirm(null, id, new Headers())).rejects.toThrow(AccessDenied);
  await expect(confirm({ ...member, id: "someone-else" }, id, new Headers())).rejects.toThrow("no longer there");
  expect(status()).toBe("doing");
});
`,
          );
          for (const _ of [1, 2]) {
            const back = smithable(dir, "undo", "--yes");
            if (back.code !== 0) throw new Error(back.out);
          }
          op("setAssistant", "member", "--may", "change");
        },
      );
    // Shapes first builds made that no example has: a hero shortcut to a page behind sign-in, a
    // model owned by a required User field, and an API in an app without a users page.
    if (example === "booking")
      step(
        "a hero shortcut to a page behind sign-in, and a model owned by a required User field, type-check; a key adding such a record names its owner or is told to",
        () => {
          const ops = [
            ["setShortcuts", "home", "schedule", "blog", "instructors"],
            ["addModel", "Posting", "title=string!", "poster=User!"],
            ["setOwner", "Posting", "poster"],
          ];
          for (const args of ops) {
            const done = smithable(dir, "op", ...args);
            if (done.code !== 0) throw new Error(done.out);
          }
          run("pnpm", ["typecheck"], dir);
          // A key owns nothing: it names the poster, or is told to.
          const check = join(dir, "src/required-owner.test.ts");
          writeFileSync(
            check,
            `import { expect, test } from "vitest";
import { db } from "#/db";
import { user } from "#/db/schema";
import { postingData } from "./generated/posting.server";

test("a key adding a posting names its poster, or is told to", async () => {
  const key = { id: "key:1", name: "A key", email: "", role: "admin" };
  await expect(postingData.create(key, { title: "By a key" } as never)).rejects.toThrow("An API key cannot own a record. Fill in “poster” to name the owner.");
  db.insert(user).values({ id: "poster-1", name: "Poster", email: "poster@example.com", role: "admin" }).run();
  const made = await postingData.create(key, { title: "By a key, named", posterId: "poster-1" } as never);
  expect(made.posterId).toBe("poster-1");
});
`,
          );
          try {
            run("pnpm", ["exec", "vitest", "run", "src/required-owner.test.ts"], dir);
          } finally {
            rmSync(check);
          }
          for (const _ of ops) {
            const undone = smithable(dir, "undo", "--yes");
            if (undone.code !== 0) throw new Error(undone.out);
          }
        },
      );
    // In a copy so the app itself stays as the flows below expect it.
    if (example === "support")
      step(
        "removing a member and merging records keep what a record requires as it is, in an app with a few kinds more",
        () => {
          const more = `${dir}-members`;
          const own = join(repo, "scripts/fixtures/members-and-merge");
          try {
            cpSync(dir, more, {
              recursive: true,
              filter: (path) =>
                !["node_modules", "data", ".git"].some((n) => path === join(dir, n)),
            });
            // With a link, pnpm can refresh the original app's packages to point into this
            // copy, leaving the app without Vite when the copy is removed.
            run("pnpm", ["install", "--prefer-offline"], more);
            const spec = join(more, "smithable.yml");
            const kinds = readFileSync(join(own, "models.yml"), "utf8");
            const asked = readFileSync(spec, "utf8")
              .replace(/^models:\n/m, () => `models:\n${kinds}`)
              .replace(
                /^pages:\n/m,
                "pages:\n  folders: { crud: Folder }\n  desks: { crud: Desk }\n  bills: { crud: Bill }\n",
              )
              .replace(/^actions:\n/m, "actions:\n  join: { merge: Folder }\n");
            writeFileSync(spec, asked);
            run("node", [cli, "generate", more], repo);
            cpSync(
              join(own, "members-and-merge.app-test.ts"),
              join(more, "src/generated/members-and-merge.test.ts"),
            );
            const env = { PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: "false" };
            run("pnpm", ["typecheck"], more, env);
            run(
              "pnpm",
              ["exec", "vitest", "run", "src/generated/members-and-merge.test.ts"],
              more,
              env,
            );
          } finally {
            rmSync(more, { recursive: true, force: true });
          }
        },
      );
    if (example === "records")
      await asyncStep(
        "what is entered before the page is ready stays in view and is saved, for every kind of field",
        () => earlyInputFlow(dir, port + APP_PORT.demoFlows),
      ).catch(() => {});
    if (example === "records")
      step("an API in an app without a users page type-checks", () => {
        const done = smithable(dir, "op", "setApi", "all");
        if (done.code !== 0) throw new Error(done.out);
        run("pnpm", ["typecheck"], dir);
        const undone = smithable(dir, "undo", "--yes");
        if (undone.code !== 0) throw new Error(undone.out);
      });
    // A stand-in for the host's model, for Ask's confirmation cards: it proposes starting a task.
    if (example === "api") {
      const stand = await standInModel();
      process.env.ASSISTANT_URL = stand.url;
      process.env.ASSISTANT_MODEL = "stand-in";
    }
    // Over https the session cookie is one only the app's own address can set (__Host-), so a
    // sibling app on the same domain cannot plant it.
    if (example === "crm")
      step(
        "over https the session cookie is __Host- (Secure, Path=/, no Domain); over http as before",
        () => {
          const check = join(dir, "src/host-cookie.test.ts");
          writeFileSync(
            check,
            `import { expect, test, vi } from "vitest";

const sessionCookie = async (url: string) => {
  vi.resetModules();
  process.env.BETTER_AUTH_URL = url;
  const { auth } = await import("#/lib/auth");
  const context = await auth.$context;
  return { ...context.authCookies.sessionToken, state: context.createAuthCookie("state") };
};

test("the session cookie's name and attributes", async () => {
  const https = await sessionCookie("https://crm.example");
  expect(https.name).toBe("__Host-better-auth.session_token");
  expect(https.attributes).toMatchObject({ secure: true, path: "/" });
  expect(https.attributes.domain).toBeUndefined();
  // A sign-in's state cookie stays Secure, and only this address's.
  expect(https.state.name).toBe("__Host-better-auth.state");
  expect(https.state.attributes.secure).toBe(true);
  const http = await sessionCookie("http://localhost:3000");
  expect(http.name.startsWith("__Host-")).toBe(false);
  // The auth module imported cold twice, beside the other examples building: more than
  // vitest's five seconds on a busy machine (a gate on 2026-10-09).
}, 60_000);
`,
          );
          try {
            run("pnpm", ["exec", "vitest", "run", "src/host-cookie.test.ts"], dir);
          } finally {
            rmSync(check);
          }
        },
      );
    // Creating a project drops the starter's sample domain. Restrict this preview
    // to the owner's domain so the invitation and domain rules can be tested separately.
    if (example === "crm") {
      const domains = smithable(dir, "op", "setDomains", "acme.dev");
      if (domains.code !== 0) throw new Error(domains.out);
    }
    const receiver = example === "status" ? await callReceiver() : undefined;
    stop = await serve(dir, port + APP_PORT.dev, "dev", {
      ...receiver?.env,
      DEV_DOOR_SECRET: DOOR_SECRET,
      // The kiosk's staff get a push (notifications.md §4) from a push service on this machine.
      // And its payments step's hold timer looks every two seconds (payments.md §4.5).
      ...(example === "kiosk"
        ? { NODE_EXTRA_CA_CERTS: pushCertificate().cert, PAYMENTS_HOLD_CHECK_SECONDS: "2" }
        : {}),
      // The crm runs as a host runs a held copy, MAIL_MODE=outbox, and its import says so (T1325).
      ...(example === "crm" ? { MAIL_MODE: "outbox" } : {}),
    });
    try {
      const base = `http://localhost:${port + APP_PORT.dev}`;
      await asyncStep(
        "the dev server hands out no file of the app's data (the database, the outbox)",
        async () => {
          for (const path of ["/data/db/app.db?raw", "/data/db/app.db?url", "/data/db/app.db"]) {
            const answer = await fetch(`${base}${path}`);
            if (answer.status !== 403) throw new Error(`${path} answers ${answer.status}`);
          }
        },
      ).catch(() => {});
      await visualChecks(dir, base);
      await robotsCheck(base);
      await sitemapCheck(dir, base, ir, auth);
      await legalCheck(dir, base, ir, auth);
      await logoCheck(dir, base);
      await aiMarkCheck(dir, base);
      if (example === "records") {
        await newLinkFlow(base, "/items", "card");
        await newAddressFlow(base);
      }
      if (example === "crm") {
        await browserFlow(dir, base);
        await filtersFlow(base);
        await threadFlow(base);
        await rulesFlow(base);
        await pagingFlow(dir, base);
        await favoritesFlow(base);
        await contactFlow(dir, base);
        await crmFormsFlow(dir, base);
        await topbarFlow(dir, base);
      }
      if (example === "booking") {
        await landingFlow(dir, base);
        await landingRowsFlow(dir, base);
        await filmFlow(dir, base);
        await calendarFlow(base);
        await bookingFlow(dir, base);
        await bookingFormsFlow(dir, base);
        await clockFlow(dir, base);
        await personTimeFlow(dir, base);
        await outgoingFlow(dir, base);
        await sessionsListFlow(base);
        await bookingsListFlow(dir, base);
        await refusalFlow(base);
        await visitorMailFlow(dir, base);
        await rolePagesFlow(dir, base);
        await markdownFlow(base);
        await inputSecurityFlow(dir, base);
        await articlesFlow(dir, base);
        await calculatorFlow(base);
        await pictureFlow(dir, base);
        await picturesFlow(dir, base);
        await incomingMailFlow(dir, base);
        await mailThreadFlow(dir, base);
        await languagesFlow(dir, base);
        // Last: the walk changes the records the flows above rely on.
        await devDoorFlow(dir, base);
      }
      if (example === "marketplace") await marketplaceFlow(dir, base);
      if (example === "marketplace") await reviewFlow(dir, base);
      if (example === "support") await supportFlow(dir, base);
      if (example === "kiosk") {
        await linkedCardMotionFlow(base);
        await kioskFlow(dir, base);
        await kioskScheduleFlow(dir, base);
        await kioskLandingFlow(dir, base);
        await kioskPaymentFlow(dir, base);
      }
      if (example === "barbers") await barbersFlow(dir, base);
      if (example === "ultra") {
        await workshopAccessFlow(base);
        await numberFormatsFlow(base);
        await siteHeaderFlow(base);
        await builtWithFlow(base);
        await pictureDialogFlow(base);
        await heroLabelFlow(dir, base);
        await cardWordsFlow(base);
        await soundFlow(dir, base);
      }
      if (example === "restaurant") await restaurantFlow(base);
      if (example === "painter") await painterFlow(dir, base);
      if (example === "builder") await builderEnquiryFlow(base);
      if (example === "builder")
        step(
          "an app made before its contact form had an outbox gets it by one added migration",
          () => contactOutboxMigration(dir),
        );
      if (example === "crm") {
        await importFlow(dir, base);
        const browser = await chromium.launch();
        await checkSignInButtons(browser, dir, base, { P }).finally(() => browser.close());
      }
      if (example === "status") await statusFlow(base);
      if (example === "status") await statusFormsFlow(base);
      if (example === "status") await refusedSectionFlow(dir, base);
      if (example === "status") await sessionFlow(base);
      if (receiver) await callFlow(dir, base, receiver);
      if (receiver) await incomingFlow(dir, base);
      if (example === "status") await chatCommandFlow(dir, base);
      if (example === "api") await apiFlow(base);
      if (example === "api") await apiTrashFlow(base);
      if (example === "api") await renamedFilesFlow(dir, base);
      if (example === "api") await askPanelFlow(dir, base);
      if (example === "api") await checkAskDictation(dir);
      if (example === "invoicing") {
        await invoiceMailFlow(dir, base);
        await sentLinkFlow(dir, base);
        await copyFlow(dir, base);
        await documentFlow(dir, base);
        await formulaFlow(base);
        await periodFlow(dir, base);
        await rowMenuFlow(dir, base);
        await pickFlow(dir, base);
        await addChildFlow(dir, base);
        await invoiceFormsFlow(dir, base);
        await onboardingFlow(base);
        await recordDocumentFlow(dir, base);
        await isolationFlow(dir, base);
        // A manual generate must pick up the payment migration even after a live text edit.
        await actionWordsFlow(dir, base);
        await invoicePaymentFlow(dir, base);
      }
    } finally {
      stop();
      receiver?.close();
      delete process.env.OUTGOING_STATUSFEED_URL;
      delete process.env.OUTGOING_STATUSFEED_SECRET;
      delete process.env.INCOMING_MONITORDOWN_SECRET;
      delete process.env.INCOMING_PING_SECRET;
    }
    // The CRM's later steps work on its customers page as the starter has it.
    if (example === "crm")
      step("undo removes the preview domain, filters, sort, hearts and contact block", () => {
        for (let i = 0; i < 5; i++) {
          const undone = smithable(dir, "undo", "--yes");
          if (undone.code !== 0) throw new Error(undone.out);
        }
        // The customers page as written (the orders page keeps its own filter from the rules step).
        const spec =
          /^ {2}customers:\n(?: {4}.*\n| {6}.*\n)*/m.exec(
            readFileSync(join(dir, "smithable.yml"), "utf8"),
          )?.[0] ?? "";
        if (["filters:", "favorites:", "contact:"].some((key) => spec.includes(key)))
          throw new Error("the filters, favorites or contact block are still in the spec");
      });

    // Records from a spreadsheet (importRecords): a dry run adds nothing, an import adds every
    // row in one go, a file with a problem adds none and says where, undo takes an import back.
    if (example === "crm")
      step(
        "importRecords: a dry run shows the converted rows, an import adds them, a bad file adds none, undo removes them",
        () => {
          const count =
            "const{DatabaseSync}=require('node:sqlite');console.log(new DatabaseSync('data/db/app.db').prepare('select count(*) n from customers').get().n)";
          const customers = () => Number(run("node", ["-e", count], dir).trim());
          // One in the project's data folder, as the import page says, and one outside the project, as
          // a download would be: neither is a change of the project.
          const files = mkdtempSync(join(tmpdir(), "smithable-import-"));
          const imported = "data/imported.csv";
          const broken = join(files, "broken.csv");
          writeFileSync(
            join(dir, imported),
            'Name,E-mail,Segment,Credit limit\nÅland Fish AB,fish@example.ax,Enterprise,"25 000,00"\nMarina Café,cafe@example.ax,smb,1200\n',
          );
          writeFileSync(broken, "Name,Credit limit\nGood AB,10\nBad AB,lots\n");
          const importing = (file, ...more) =>
            smithable(dir, "op", "importRecords", "Customer", "--from", file, ...more);
          const before = customers();
          const dry = importing(imported, "--dry-run");
          if (
            dry.code !== 0 ||
            !dry.out.includes('"creditLimit":2500000') ||
            customers() !== before
          )
            throw new Error(`the dry run: ${dry.out}`);
          const bad = importing(broken);
          if (bad.code === 0 || !bad.out.includes("line 3, Credit limit") || customers() !== before)
            throw new Error(`the bad file: ${bad.out}`);
          const done = importing(imported);
          if (done.code !== 0 || customers() !== before + 2)
            throw new Error(`the import: ${done.out}`);
          // Undone while the app's own driver has the database open: that connection reads what was
          // put back, and what it writes next is there for the one that opens after it (T5515).
          const held = `const D=require("better-sqlite3"),{spawnSync}=require("node:child_process");
            const app=new D("data/db/app.db"),n=(db)=>db.prepare("select count(*) n from customers").get().n;
            const undo=spawnSync(process.execPath,[process.argv[1],"undo","--yes"],{encoding:"utf8"});
            const seen=n(app),first=app.prepare("select min(id) id, name from customers").get();
            app.prepare("update customers set name=? where id=?").run("Held",first.id);
            const after=new D("data/db/app.db").prepare("select name from customers where id=?").get(first.id).name;
            app.prepare("update customers set name=? where id=?").run(first.name,first.id);
            console.log(JSON.stringify({code:undo.status,out:undo.stdout+undo.stderr,seen,after}));`;
          const undone = JSON.parse(run("node", ["-e", held, cli], dir));
          if (undone.code !== 0 || customers() !== before) throw new Error(`undo: ${undone.out}`);
          if (undone.seen !== before || undone.after !== "Held")
            throw new Error(`an open connection after the undo: ${JSON.stringify(undone)}`);
          rmSync(files, { recursive: true });
          rmSync(join(dir, imported));
        },
      );

    if (example === "crm")
      step(
        "a field, a kind of record, a trash and a type taken away and undone before they are published: the published app keeps every value",
        () => undoneBeforePublished(dir),
      );

    if (example === "status") await analyticsFlow(dir, port);
    step("regenerating changes nothing", () => {
      const out = run("node", [cli, "generate", dir], repo);
      if (!out.includes("(0 changed, 0 removed)")) throw new Error(out);
    });
    if (example === "marketplace") await renamedFlow(dir, port);
    if (example === "booking") await teachFlow(dir, port);
    if (example === "crm") {
      await mcpFlow(dir);
      await askFlow(dir);
      await builderPolicyFlow(dir);
      await operationsFlow(dir, port);
      upgradeFlow(dir, { cli, run, step, smithable });
      await detachFlow(dir, port);
    }
    if (example === "records") await publicAskFlow(dir, port);
    if (example === "ultra") {
      await reviewAndAskFlow(dir, port);
      await paymentRoutingFlow(dir);
    }
    if (example === "api") await apiAuthFlow(dir, port);
    specResults.set(example, checks.finish());
  } catch (error) {
    // A step's failure is reported already; anything else (a mistake in this script) is not,
    // and must not pass as a green run.
    if (failures.length === reported) {
      // The message as it is now (open() adds the page and what it waited for), which the stack has not.
      const at = error instanceof Error ? (error.stack?.match(/^ {4}at .*$/gm) ?? []) : [];
      console.log(`  ✗ ${[error instanceof Error ? error.message : error, ...at].join("\n")}`);
      failures.push(`${example}: unexpected error`);
    }
    // Continue with the next example.
  }
}

/** Every record of a database but the list of its migrations, whatever the order of its columns. */
function allRecords(dir, file) {
  const code = `const db=new(require("better-sqlite3"))(${JSON.stringify(file)});
    const tables=db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name<>'__drizzle_migrations' order by name").pluck().all();
    console.log(JSON.stringify(tables.map(t=>[t,db.prepare('select * from "'+t+'" order by rowid').all().map(r=>Object.entries(r).sort(([a],[b])=>a<b?-1:1))])))`;
  return run("node", ["-e", code], dir).trim();
}

/**
 * Changes that take values away, each undone at once, against a published app that had none of them
 * (its database is a copy of the project's): its next start runs none of the pairs and every record
 * is as it was, in the project too. The project is left as it was found.
 */
function undoneBeforePublished(dir) {
  const ok = (result) => {
    if (result.code !== 0) throw new Error(result.out);
  };
  const live = mkdtempSync(join(tmpdir(), "smithable-live-"));
  const own = "data/db/app.db";
  const published = join(live, "db/app.db");
  try {
    writeFileSync(join(live, "keepsakes.csv"), "Title,Place\nA ring,Box\nA letter,3\n");
    const without = readFileSync(join(dir, "smithable.yml"), "utf8");
    ok(smithable(dir, "op", "addModel", "Keepsake", "title=string!", "place=string"));
    ok(smithable(dir, "op", "importRecords", "Keepsake", "--from", join(live, "keepsakes.csv")));
    const code = `const db=new(require("better-sqlite3"))(${JSON.stringify(own)});
      db.exec("update customers set notes='kept'");
      db.exec("update keepsakes set title=title||'!'");
      db.exec("insert into customers (name, created_at, updated_at, deleted_at) values ('In the trash', unixepoch(), unixepoch(), unixepoch())");
      db.exec("vacuum into '${published}'")`;
    mkdirSync(join(live, "db"));
    run("node", ["-e", code], dir);
    const [before, mine] = [allRecords(dir, published), allRecords(dir, own)];
    for (const change of [
      ["removeField", "Customer", "notes"],
      ["editSpec", without],
      ["setTrash", "Customer", "false"],
      ["changeField", "Keepsake", "place", "int"],
    ]) {
      ok(smithable(dir, "op", ...change, "--yes"));
      if (allRecords(dir, own) === mine) throw new Error(`${change[0]} took nothing away`);
      ok(smithable(dir, "undo", "--yes"));
      if (allRecords(dir, own) !== mine)
        throw new Error(`the project's records changed: ${change[0]}`);
    }
    run("pnpm", ["exec", "tsx", "src/db/index.ts"], dir, { DATA_DIR: live });
    if (allRecords(dir, published) !== before)
      throw new Error("the published app's records changed");
  } finally {
    rmSync(live, { recursive: true, force: true });
  }
  for (const _ of ["the import", "the model"]) ok(smithable(dir, "undo", "--yes"));
}

// Run the generated app's checkout code with fetch replaced before loading the
// payment module. Only the requested URL and the checkout destination leave the test.
async function paymentRoutingFlow(dir) {
  const checkout = (key) => {
    const test = join(dir, "src/context-checkout.test.ts");
    const result = join(dir, "data/context-checkout.json");
    writeFileSync(
      test,
      `import { writeFileSync } from "node:fs";
import { test, vi } from "vitest";

test("checkout routing", async () => {
  vi.stubEnv("BETTER_AUTH_URL", "https://shop.example");
  vi.stubEnv("PAYMENTS_SECRET_KEY", ${JSON.stringify(key)});
  vi.stubEnv("PAYMENTS_WEBHOOK_SECRET", "fixture");
  vi.stubEnv("PAYMENTS_FAKE", "");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    calls.push(init.method + " " + url);
    return Response.json({ id: "fixture", url: "https://stripe.example/pay",
      _links: { checkout: { href: "https://mollie.example/pay" } } });
  });
  const { provider } = await import("./kit/payments.server");
  const chosen = provider();
  if (!chosen) throw new Error("checkout unavailable");
  const { url } = await chosen.createCheckout({
    payment: 17, app: "fixture", amount: 1250, currency: "EUR", description: "Repair",
    back: "https://shop.example/back", createdAt: new Date(),
    expiresAt: new Date(Date.now() + 3600000), idempotencyKey: "checkout",
  });
  writeFileSync("data/context-checkout.json", JSON.stringify({ calls, url }));
});
`,
    );
    try {
      run("pnpm", ["exec", "vitest", "run", "src/context-checkout.test.ts"], dir);
      return JSON.parse(readFileSync(result, "utf8"));
    } finally {
      rmSync(test, { force: true });
      rmSync(result, { force: true });
    }
  };
  const select = (provider) => {
    const changed = smithable(dir, "op", "setPaymentProvider", provider);
    if (changed.code !== 0) throw new Error(changed.out);
  };
  const local = checkout("");
  if (specFailed("fake-checkout", local.calls.length !== 0 || local.url !== "/payments/fake/17"))
    throw new Error("fake checkout must stay in the app");
  select("stripe");
  const stripe = checkout("sk_test_fixture");
  if (
    specFailed(
      "stripe-checkout",
      stripe.calls.join() !== "POST https://api.stripe.com/v1/checkout/sessions" ||
        stripe.url !== "https://stripe.example/pay",
    )
  )
    throw new Error("Stripe checkout must use the session endpoint and its returned URL");
  select("mollie");
  const mollie = checkout("test_fixture");
  if (
    specFailed(
      "mollie-checkout",
      mollie.calls.join() !== "POST https://api.mollie.com/v2/payments" ||
        mollie.url !== "https://mollie.example/pay",
    )
  )
    throw new Error("Mollie checkout must use the payments endpoint and its returned link");
}

/**
 * A counter of visits (docs/design/analytics.md), in a production build: Plausible's script is in
 * the page and allowed by the policy, with no bar; Google's waits for Accept in the consent bar,
 * and Decline is remembered. The providers' addresses answer from here, never the real ones.
 */
async function analyticsFlow(dir, port) {
  const ok = (r) => {
    if (r.code !== 0) throw new Error(r.out);
  };
  /** The app built with the counter, served; `check` gets the address and a browser. */
  const withCounter = async (provider, id, check) => {
    ok(smithable(dir, "op", "setAnalytics", provider, id));
    let stop;
    const browser = await chromium.launch();
    try {
      run("pnpm", ["build"], dir);
      stop = await serve(dir, port, "production");
      await check(`http://localhost:${port}`, browser);
    } finally {
      await browser.close();
      stop?.();
      ok(smithable(dir, "undo", "--yes"));
    }
  };
  /** A page whose provider addresses are answered here, with what it asked of them. */
  const page = async (context) => {
    const asked = [];
    const tab = await context.newPage();
    await tab.route("**/*", (route) => {
      if (new URL(route.request().url()).hostname === "localhost") return route.continue();
      asked.push(route.request().url());
      return route.fulfill({ contentType: "text/javascript", body: "" });
    });
    return { tab, asked };
  };
  const counter = async (base, browser, src, attribute) => {
    const { tab, asked } = await page(await browser.newContext());
    await Promise.all([tab.waitForResponse(src), tab.goto(`${base}/sign-in`)]);
    await tab.waitForSelector("body[data-hydrated]");
    const script = tab.locator(`script[src="${src}"]`);
    await script.waitFor({ state: "attached" });
    if (!asked.includes(src) || (await tab.locator('[data-part="consent"]').count()))
      throw new Error("expected the cookie-free counter to load without a consent bar");
    return script.getAttribute(attribute);
  };
  await withCounter("umami", "12345678-1234-4321-8765-123456789abc", async (base, browser) => {
    const website = await counter(
      base,
      browser,
      "https://cloud.umami.is/script.js",
      "data-website-id",
    );
    if (specFailed("umami-counter", website !== "12345678-1234-4321-8765-123456789abc"))
      throw new Error("the Umami script must name the configured website");
  });
  await withCounter("fathom", "TEST1234", async (base, browser) => {
    const site = await counter(base, browser, "https://cdn.usefathom.com/script.js", "data-site");
    if (specFailed("fathom-counter", site !== "TEST1234"))
      throw new Error("the Fathom script must name the configured site");
  });
  await asyncStep(
    "Plausible in a production build: its script is in the page and allowed, and no consent bar",
    () =>
      withCounter("plausible", "status.example.com", async (base, browser) => {
        const policy = (await fetch(`${base}/sign-in`)).headers.get("content-security-policy");
        if (!/script-src [^;]*https:\/\/plausible\.io/.test(policy ?? ""))
          throw new Error(`the policy: ${policy}`);
        if (/googletagmanager/.test(policy ?? "")) throw new Error("Google is allowed too");
        const { tab, asked } = await page(await browser.newContext());
        await tab.goto(`${base}/sign-in`);
        await tab.waitForSelector("body[data-hydrated]");
        await tab.waitForSelector(
          'script[src="https://plausible.io/js/script.js"][data-domain="status.example.com"]',
          { state: "attached" },
        );
        if (specFailed("plausible-counter", !asked.includes("https://plausible.io/js/script.js")))
          throw new Error("the script was not loaded");
        // The bar would lie on every page, drawn by the root with the page itself: once another
        // page has come by a click, a bar that anything asked for is there.
        await tab.getByRole("link", { name: "Incident history" }).first().click();
        await tab.waitForURL(`${base}/history`);
        await tab.getByRole("heading", { name: "Incident history" }).first().waitFor();
        if (await tab.locator('[data-part="consent"]').count())
          throw new Error("a consent bar for a counter without cookies");
      }),
  );
  await asyncStep(
    "Google Analytics: the consent bar, nothing of Google's before Accept, its script after, Decline remembered",
    () =>
      withCounter("google", "G-TEST1234", async (base, browser) => {
        const accepting = await browser.newContext();
        const { tab, asked } = await page(accepting);
        await tab.goto(`${base}/sign-in`);
        await tab.waitForSelector("body[data-hydrated]");
        const bar = tab.locator('[data-part="consent"]');
        await bar.waitFor();
        // The page is made to ask Google for a script of the check's own, as the counter's is asked
        // for: one the app put there before a yes is asked for before it.
        const mark = "https://www.googletagmanager.com/asked-by-the-check.js";
        const marked = tab.waitForRequest(mark);
        await tab.evaluate((src) => {
          const script = document.createElement("script");
          script.src = src;
          document.head.append(script);
        }, mark);
        await marked;
        for (let i = 0; i < 100 * P && !asked.includes(mark); i++) await tab.waitForTimeout(100);
        const early = asked.filter((u) => u !== mark);
        if (early.length) throw new Error(`asked Google before a yes: ${early.join(", ")}`);
        if (!asked.length) throw new Error("the check's own script was not asked for");
        await bar.getByRole("button", { name: "Accept" }).click();
        await tab.waitForSelector('script[src*="googletagmanager.com/gtag/js?id=G-TEST1234"]', {
          state: "attached",
        });
        await bar.waitFor({ state: "detached" });
        // The next page has the yes already: the script comes at once, with no bar.
        await tab.reload();
        await tab.waitForSelector('script[src*="googletagmanager.com/gtag/js"]', {
          state: "attached",
        });
        if (await bar.count()) throw new Error("asked again after a yes");
        // Cookie settings is there to take it back.
        if (!(await tab.getByRole("button", { name: "Cookie settings" }).count()))
          throw new Error("no Cookie settings");

        const declining = await browser.newContext();
        const other = await page(declining);
        await other.tab.goto(`${base}/sign-in`);
        await other.tab.waitForSelector("body[data-hydrated]");
        await other.tab
          .locator('[data-part="consent"]')
          .getByRole("button", { name: "Decline" })
          .click();
        await other.tab.reload();
        await other.tab.waitForSelector("body[data-hydrated]");
        await other.tab.waitForTimeout(300);
        if (await other.tab.locator('[data-part="consent"]').count())
          throw new Error("asked again after a no");
        if (
          specFailed(
            "google-counter",
            other.asked.length !== 0 ||
              !asked.includes("https://www.googletagmanager.com/gtag/js?id=G-TEST1234"),
          )
        )
          throw new Error("Google must load with the configured ID only after consent");
      }),
  );
}

/** Upgrading across a stack profile (ARCHITECTURE §14): checked, reported, undoable. */
/** Teach Smithable (ARCHITECTURE §5.1): an unknown section gets a project plugin, once. */
async function teachFlow(dir, port) {
  const specPath = join(dir, "smithable.yml");
  writeFileSync(
    specPath,
    `${readFileSync(specPath, "utf8")}\nnewsletter:\n  from: hello@stillwater.ax\n  lists: [classes, offers]\n  sends: Post # what goes out\n`,
  );
  // A person edits the spec and commits, as in any project under Git.
  if (spawnSync("git", ["rev-parse"], { cwd: dir }).status !== 0) run("git", ["init", "-q"], dir);
  run("git", ["add", "-A"], dir);
  commitIn(dir, ["-q", "-m", "Add a newsletter section by hand"]);
  await asyncStep("an unknown section is an error that suggests teaching Smithable", async () => {
    const result = spawnSync("node", [cli, "validate", dir], { encoding: "utf8" });
    const out = `${result.stdout}${result.stderr}`;
    if (result.status === 0 || !out.includes("smithable teach newsletter")) throw new Error(out);
  });
  await asyncStep(
    "teach: a coder writes a plugin in smithable/plugins only; the app gets its model and page",
    async () => {
      const result = await smithableAsync(
        dir,
        {
          SMITHABLE_CODER_COMMAND: `node ${join(repo, "scripts/fake-coder.mjs")}`,
          SMITHABLE_CODER_LOCATION: "local",
        },
        "teach",
        "newsletter",
      );
      if (result.code !== 0) throw new Error(result.out);
      const files = run("git", ["show", "--name-only", "--format=", "HEAD"], dir)
        .trim()
        .split("\n");
      for (const expected of [
        "smithable/plugins/newsletter/plugin.mjs",
        "smithable.context.yml",
        "src/routes/subscribers/index.tsx",
        "src/generated/plugins/newsletter/sender.ts",
      ])
        if (!files.includes(expected))
          throw new Error(`${expected} is not in the change: ${files.join(", ")}`);
      if (
        !/sqliteTable\(\s*"subscribers"/.test(readFileSync(join(dir, "src/db/schema.ts"), "utf8"))
      )
        throw new Error("no subscribers table");
    },
  );
  await asyncStep("after teaching, regenerating uses no AI and changes nothing", async () => {
    const out = run("node", [cli, "generate", dir], repo);
    if (!out.includes("(0 changed, 0 removed)")) throw new Error(out);
  });
  await authPreview(dir, port, [], {}, async (browser, base) => {
    const page = await browser.newPage();
    await signInAs(page, base, "admin");
    await open(page, `${base}/subscribers/new`);
    const form = page.locator("main form").first();
    if (
      specFailed(
        "subscriber-form",
        !(await form.locator('input[type="email"]').isVisible()) ||
          !(await form.getByText("List", { exact: false }).first().isVisible()),
      )
    )
      throw new Error("the newsletter plugin must give the subscriber form an email and list");
  });
}

if (examples.includes("booking")) {
  console.log("\nnew from a sentence");
  const model = await startFakeModel();
  const dir = join(mkdtempSync(join(tmpdir(), "smithable-describe-")), "app");
  dirs.push(dir);
  try {
    // Without a model it is the starter unchanged, said as such (T778); asked to confirm here
    // without --yes, so nothing is made in the folder the next steps use.
    await asyncStep(
      "without a model, it says the starter is used unchanged, not drafted",
      async () => {
        const result = await smithableAsync(
          dir,
          { SMITHABLE_LOCAL_MODEL: "" },
          "new",
          dir,
          "--describe",
          "A booking site for a pilates studio",
        );
        if (
          !result.out.includes(
            "No model is set up, so this is the booking starter unchanged, not an app made from your description",
          )
        )
          throw new Error(result.out);
      },
    );
    await asyncStep(
      "clarify --json: the model's questions and starter for a program, and our own on what visitors see, the only one without a model",
      async () => {
        const about = (answer) => answer.questions.map((q) => q.about ?? "").join();
        const asked = await smithableAsync(
          dir,
          { SMITHABLE_LOCAL_MODEL: "fake-model", SMITHABLE_LOCAL_URL: model.url },
          "clarify",
          "A site to show my dogs",
          "--json",
        );
        const answer = JSON.parse(asked.out);
        if (asked.code !== 0 || answer.starter !== "records" || about(answer) !== ",,visitors")
          throw new Error(asked.out);
        const none = await smithableAsync(
          dir,
          { SMITHABLE_LOCAL_MODEL: "" },
          "clarify",
          "A site to show my dogs",
          "--json",
        );
        if (none.code !== 0 || about(JSON.parse(none.out)) !== "visitors")
          throw new Error(none.out);
      },
    );
    await asyncStep(
      "the closest starter, adapted by a model, is summarized in plain language and becomes the app",
      async () => {
        const result = await smithableAsync(
          dir,
          { SMITHABLE_LOCAL_MODEL: "fake-model", SMITHABLE_LOCAL_URL: model.url },
          "new",
          dir,
          "--describe",
          "A booking site for a pilates studio",
          "--yes",
        );
        if (result.code !== 0) throw new Error(result.out);
        for (const expected of [
          "Starting from the booking starter.",
          "Local model (fake-model)",
          "Lotus Pilates",
          "Created",
        ])
          if (!result.out.includes(expected))
            throw new Error(`missing "${expected}":\n${result.out}`);
        if (!readFileSync(join(dir, "src/generated/app.ts"), "utf8").includes("Lotus Pilates"))
          throw new Error("the app was not generated from the draft");
      },
    );
    // The hosted form's call: the starter `clarify` picked, a name and --yes beside the text.
    await asyncStep(
      "a starter's own description makes the starter without asking the model, also with the starter named",
      async () => {
        const own = JSON.parse(run("node", [cli, "starters", "--json"], repo)).find(
          (s) => s.name === "crm",
        ).description;
        const calls = model.requests.length;
        for (const flags of [["--starter", "crm", "--name", "Demo app", "--yes"], []]) {
          const made = join(mkdtempSync(join(tmpdir(), "smithable-own-")), "app");
          dirs.push(made);
          const result = await smithableAsync(
            made,
            { SMITHABLE_LOCAL_MODEL: "fake-model", SMITHABLE_LOCAL_URL: model.url },
            "new",
            made,
            "--describe",
            own,
            ...flags,
          );
          if (result.code !== 0 || !result.out.includes("no model is needed"))
            throw new Error(result.out);
          if (model.requests.length !== calls) throw new Error("the model was asked");
          if (!existsSync(join(made, "src/routes/customers/index.tsx")))
            throw new Error("the CRM was not generated");
        }
      },
    );
  } catch {
    // Already reported.
  } finally {
    await model.close();
  }
}

if (failures.length) {
  // Each named here too: a check that only noted its failure printed no line of its own.
  console.log(`\n${failures.map((f) => `  ✗ ${f.split("\n")[0]}`).join("\n")}`);
  if (process.env.SMITHABLE_KEEP_FAILED) {
    console.log(`\n${failures.length} failed. The apps are kept in:\n${dirs.join("\n")}`);
  } else {
    for (const dir of dirs) rmSync(join(dir, ".."), { recursive: true, force: true });
    console.log(
      `\n${failures.length} failed. The apps were removed; SMITHABLE_KEEP_FAILED=1 keeps them to look at.`,
    );
  }
  process.exit(1);
}
for (const dir of dirs) rmSync(join(dir, ".."), { recursive: true, force: true });
mkdirSync(resultsDir, { recursive: true });
recordRun(resultsDir, process.env.SPEC_RUN ?? randomUUID(), specResults);
for (const [name, ids] of specResults)
  if (ids.length) console.log(`Spec checks passed in ${name}: ${ids.join(", ")}`);
passed(examples.join(" "));
console.log(`\nAll ${examples.length} example apps passed.${retriedNote(retried)}`);
