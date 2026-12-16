// A starter app made, served and signed into for the scripts that photograph apps (theme-sheet,
// starter-shots, howto-shots): `smithable new` from this checkout's build, Vite's dev server on a fixed port,
// and the development sign-in. Not part of `check`.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devServerArgs } from "./ports.mjs";

// How long the waits are, times TEST_PATIENCE (the gate sets it from the machine's load, 1 to 3):
// a check that waits a minute on a quiet machine waits three under load, so a slow answer is
// not read as a failure.
const P = Math.max(1, Number(process.env.TEST_PATIENCE) || 1);

export const repo = new URL("..", import.meta.url).pathname;
export const cli = join(repo, "packages/cli/dist/bin.js");

export function run(args, cwd = repo) {
  const result = spawnSync(args[0], args.slice(1), { cwd, encoding: "utf8" });
  if (result.status !== 0)
    throw new Error(`${args.join(" ")} failed:\n${result.stdout}\n${result.stderr}`);
  return result.stdout;
}

/** An operation on the app, confirmed. */
export const op = (dir, ...args) => run(["node", cli, "op", ...args, "--dir", dir, "--yes"]);

/** A new app from a starter, in a temporary directory that stays for a look afterwards. */
export function newApp(starter, label = starter) {
  const dir = join(mkdtempSync(join(tmpdir(), `smithable-${label}-`)), "app");
  run(["node", cli, "new", dir, "--starter", starter]);
  return dir;
}

/** Kills a process and everything it started (pnpm, then node, then Vite), children first. */
export function killTree(pid, signal = "SIGTERM") {
  const children = spawnSync("ps", ["-o", "pid=", "--ppid", String(pid)], { encoding: "utf8" })
    .stdout.split("\n")
    .map((s) => Number(s.trim()))
    .filter(Boolean);
  for (const child of children) killTree(child, signal);
  try {
    process.kill(pid, signal);
  } catch {}
}

/** Starts the app's dev server on the port and waits for it; returns a stop function. */
export async function serveDev(dir, port, env = {}) {
  const server = spawn("pnpm", ["exec", "vite", ...devServerArgs(port)], {
    cwd: dir,
    env: { ...process.env, ...env, PORT: String(port) },
  });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  const stop = () => killTree(server.pid);
  process.on("exit", stop);
  for (let i = 0; i < 240 * P; i++) {
    try {
      if (
        (await fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(2000) })).ok
      )
        return stop;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  stop();
  throw new Error(`the app did not start:\n${log.slice(-2000)}`);
}

/** Opens a page and waits until it is idle: the dev server loads code on demand. */
export async function open(page, url) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
}

/** A person's name for each role's development user in a picture, never "Dev admin" (T398). */
const PEOPLE = { admin: "Maria Lind", member: "Jonas Berg", staff: "Aino Virtanen" };

/**
 * Signs in through the development sign-in; a first click on a cold server can be lost. Given the
 * app's directory, the user then has a person's name, and the page is loaded again to show it.
 */
export async function signIn(page, base, role, dir) {
  for (let attempt = 1; ; attempt++) {
    await open(page, `${base}/sign-in`);
    // The app's own words: English, or Swedish once the app is.
    await page
      .getByRole("button", { name: new RegExp(`^(Sign in as|Logga in som) ${role}$`) })
      .click();
    try {
      await page.waitForURL((url) => url.pathname !== "/sign-in", { timeout: 5000 * P });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
  if (!dir) return;
  const db = appDb(dir);
  db.prepare("update user set name = ? where email like ?").run(
    PEOPLE[role] ?? PEOPLE.admin,
    `dev-${role}@%`,
  );
  db.close();
  await page.reload();
  await page.waitForLoadState("networkidle");
}

/** The app's own database, opened with the app's own better-sqlite3. */
export function appDb(dir) {
  const Database = createRequire(join(dir, "package.json"))("better-sqlite3");
  return new Database(join(dir, "data/db/app.db"));
}

/** The browser's own WebP encoder, at a quality that keeps a desktop screenshot near 100 KB. */
export async function webp(browser, png) {
  const page = await browser.newPage();
  const data = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = Object.assign(document.createElement("canvas"), {
      width: img.width,
      height: img.height,
    });
    canvas.getContext("2d").drawImage(img, 0, 0);
    return canvas.toDataURL("image/webp", 0.8).split(",")[1];
  }, png.toString("base64"));
  await page.close();
  return Buffer.from(data, "base64");
}

/** A browser context for pictures: Ask's first-visit hint counts as seen, so it covers nothing. */
export async function pictureContext(browser, options) {
  const context = await browser.newContext(options);
  await context.addInitScript(() => localStorage.setItem("ask:hint-seen", "1"));
  return context;
}

/**
 * A viewport as tall as the page, so a whole-page picture's sidebar (a screen high) reaches its foot
 * (T398). Only on a page with the app's sidebar: a landing's sections a screen high would grow with it.
 */
export async function tallViewport(page) {
  if (!(await page.locator('[data-kit="app-shell"] > aside').isVisible())) return;
  const { width } = page.viewportSize();
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(300); // the layout follows
}

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => process.exit(130));
