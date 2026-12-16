// Step 1 of docs/design/from-website-looks.md §5: after `new --from` has made the app, both
// readers run on the source and on the made app, and the sheet is written outside the project.
// Nothing in the made app changes, and nothing here fails the build: what cannot be measured is
// said in one line.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { SpecIR } from "@smithable/core";
import type { Io } from "./io.js";
import type { SiteReadPage } from "./site-bundle.js";
import { type LookBrowser, type PageLook, readLooks, robotsAllow } from "./site-look.js";
import {
  appStructure,
  normalPath,
  pageKey,
  pageMap,
  type StructurePage,
  sourceStructure,
} from "./site-structure.js";
import { browserOf, startApp } from "./static.js";
import { loadSpec } from "./validate.js";

export interface LookSheet {
  version: 1;
  source: {
    url: string;
    /** The app was made with sample content: the site's logo and words are not in it. */
    sample?: true;
    structure: StructurePage[];
    looks: PageLook[];
    /** Pages not read, each with why (robots.txt, an error). */
    skipped: { path: string; reason: string }[];
  };
  app: {
    /** Every page's id. */
    pages?: string[];
    structure: StructurePage[];
    looks: PageLook[];
    skipped: { path: string; reason: string }[];
  };
  /** Each source page and the app page made from it (its path, and its id, which a new address keeps), or none. */
  map: { source: string; app: string | null; page?: string; why?: string }[];
  /** Why the looks are missing, when they are. */
  notMeasured?: string;
}

/** Where a project's sheet is kept: the user's cache, never the project (it holds the site's figures). */
export function lookSheetPath(dir: string): string {
  const project = resolve(dir);
  const id = createHash("sha256").update(project).digest("hex").slice(0, 8);
  // A cache folder set inside the project would put the site's figures in it: the home's then.
  const set = process.env.XDG_CACHE_HOME ? resolve(process.env.XDG_CACHE_HOME) : undefined;
  const inside = (folder: string) => folder === project || folder.startsWith(`${project}${sep}`);
  const cache = set && !inside(set) ? set : join(homedir(), ".cache");
  return join(cache, "smithable", "look-sheets", `${basename(project)}-${id}`, "sheet.json");
}

/** Keeps a project's sheet, in the user's cache. */
export function writeSheet(dir: string, sheet: LookSheet): void {
  const path = lookSheetPath(dir);
  // Checked on the real folders: a link on the way must not lead into the project, before any
  // folder is made (the nearest that exists) and after.
  const project = realpathSync(resolve(dir));
  const into = (folder: string) => {
    const real = realpathSync(folder);
    if (real === project || real.startsWith(`${project}${sep}`))
      throw new Error("the cache folder leads into the project");
  };
  let existing = dirname(path);
  while (!existsSync(existing) && dirname(existing) !== existing) existing = dirname(existing);
  into(existing);
  mkdirSync(dirname(path), { recursive: true });
  into(dirname(path));
  // A new file renamed into place: a link left at the sheet's name is replaced, never followed.
  const temporary = `${path}.${process.pid}.${Date.now()}`;
  writeFileSync(temporary, `${JSON.stringify(sheet, null, 2)}\n`, { flag: "wx" });
  renameSync(temporary, path);
}

/** The pages whose look is read: the home, then up to two more the app has a page for. */
export function pagesToRead(map: LookSheet["map"], startPath: string, count = 3) {
  const home = map.find((entry) => entry.source === startPath) ?? map[0];
  const rest = map.filter((entry) => entry !== home && entry.app);
  return [...(home ? [home] : []), ...rest].slice(0, count);
}

const chromiumOf = (dir: string) =>
  browserOf(dir) as Promise<{ launch(): Promise<LookBrowser> } | undefined>;

const NO_BROWSER =
  "The look was not measured: it needs a browser (npm install -g playwright && npx playwright install chromium).";

interface Deps {
  browser?: () => Promise<{ launch(): Promise<LookBrowser> } | undefined>;
  start?: typeof startApp;
  robots?: (url: URL) => Promise<boolean>;
  resolve?: (url: URL) => Promise<URL | undefined>;
}
interface Site {
  url: string;
  pages: SiteReadPage[];
  /** The addresses of the pages a sample had nothing to show for: not lost, left out. */
  leftOut?: string[];
  /** The app's page (its id) the build made from each address, where it knows. */
  made?: { url: string; page: string }[];
  /** Made with sample content. */
  sample?: true;
}
/** The source's side: the pages chosen for this app that were read, and those left out. */
export type SourceRead = Pick<LookSheet["source"], "looks" | "skipped"> & {
  /** The look of its home page, when that was read. */
  home?: PageLook;
};

const routesOf = (ir: SpecIR) => new Map(ir.pages.map((page) => [page.id, normalPath(page.route)]));

/** Each of the site's pages and the app's made from it, those `made` names first, else by their paths. */
function matched(
  structure: StructurePage[],
  ir: SpecIR,
  made: [string, string][],
  /** The app's pages when it was last measured: one that was there is no lost page's new one. */
  were: string[] = [],
) {
  const ids = new Map([...routesOf(ir)].map(([id, route]) => [route, id]));
  const known = new Set(made.map(([, route]) => route));
  const app = appStructure(ir).filter(
    ({ path }) => known.has(path) || !were.includes(ids.get(path) ?? ""),
  );
  return pageMap(structure, app, new Map(made)).map((entry) => {
    const page = entry.app ? ids.get(entry.app) : undefined;
    return page ? { ...entry, page } : entry;
  });
}

/** The same, as the build made them. */
function mapOf(site: Site, structure: StructurePage[], ir: SpecIR): LookSheet["map"] {
  const routes = routesOf(ir);
  const made = (site.made ?? []).flatMap(({ url, page }): [string, string][] => {
    const route = routes.get(page);
    return route ? [[pageKey(url), route]] : [];
  });
  return matched(structure, ir, made);
}

/** The app's pages made from those of the site that were read, opened on its own dev server. */
async function readAppSide(
  browser: LookBrowser,
  dir: string,
  io: Io,
  sheet: LookSheet,
  start: typeof startApp = startApp,
): Promise<void> {
  // Each app page measured has its pair.
  const paths = sheet.map.flatMap(({ source, app }) =>
    app && sheet.source.looks.some((look) => look.path === source) ? [app] : [],
  );
  const running = paths.length ? await start(dir, io) : undefined;
  if (running) {
    try {
      const made = await readLooks(
        browser,
        running.base,
        paths.map((path) => ({ path, address: path })),
        false,
      );
      sheet.app.looks = made.looks;
      sheet.app.skipped.push(...made.failed);
    } finally {
      running.stop();
    }
  } else if (paths.length) sheet.notMeasured = "the app did not start";
  // A side with no page read has nothing to compare: not a measurement, whatever each page said.
  if (!sheet.source.looks.length) sheet.notMeasured ??= "none of the site's pages could be read";
  else if (!sheet.app.looks.length)
    sheet.notMeasured ??= paths.length
      ? "none of the new app's pages could be read"
      : "the new app has no page made from those read";
}

/**
 * The sheet with the app's side read again, after a change to the app; the site's side is the one
 * kept, so the site is not visited. Not written: the caller decides whether the change stays.
 */
export async function measureAppAgain(
  dir: string,
  io: Io,
  sheet: LookSheet,
  deps: Pick<Deps, "browser" | "start"> = {},
): Promise<LookSheet> {
  const { ir } = loadSpec(dir, io);
  if (!ir) throw new Error("the app's spec does not validate");
  const structure = appStructure(ir);
  const routes = routesOf(ir);
  // By its id where the sheet has one: the address may be another page's now.
  const kept = sheet.map.flatMap(({ source, app, page }): [string, string][] => {
    const route = page ? routes.get(page) : app;
    return route && structure.some(({ path }) => path === route) ? [[source, route]] : [];
  });
  const why = new Map(sheet.map.map((entry) => [entry.source, entry.why]));
  const { notMeasured: _, ...rest } = sheet;
  const again: LookSheet = {
    ...rest,
    app: { pages: [...routes.keys()], structure, looks: [], skipped: [] },
    map: matched(sheet.source.structure, ir, kept, sheet.app.pages).map((entry) => {
      const reason = entry.app ? undefined : why.get(entry.source);
      return reason ? { ...entry, why: reason } : entry;
    }),
  };
  const browser = await (await (deps.browser ?? (() => chromiumOf(dir)))())?.launch();
  if (!browser) throw new Error("no browser: install Playwright in the app or globally");
  try {
    await readAppSide(browser, dir, io, again, deps.start);
  } finally {
    await browser.close().catch(() => {});
  }
  // A page that cannot be read takes its figures out of both sides: no comparison with the last.
  const [failed] = again.app.skipped;
  if (failed) again.notMeasured = `${failed.path}: ${failed.reason}`;
  return again;
}

/** The site's pages the app has a page for, read as a visitor. */
async function readSourceSide(
  browser: LookBrowser,
  site: Site,
  map: LookSheet["map"],
  deps: Deps,
): Promise<SourceRead> {
  // Each page is opened at the address the crawl read (its query, slash and file kept).
  const crawled = new Map<string, string>();
  for (const page of site.pages) {
    const key = pageKey(page.url);
    if (!crawled.has(key)) crawled.set(key, page.url);
  }
  const skipped: SourceRead["skipped"] = [];
  const allowed: { path: string; address: string }[] = [];
  const chosen = pagesToRead(map, pageKey(site.url));
  for (const { source } of chosen) {
    const address = crawled.get(source) ?? source;
    if (await (deps.robots ?? robotsAllow)(new URL(address, site.url)))
      allowed.push({ path: source, address });
    else skipped.push({ path: source, reason: "robots.txt" });
  }
  const read = await readLooks(
    browser,
    new URL(site.url).href,
    allowed,
    true,
    ...(deps.resolve ? [deps.resolve] : []),
  );
  const home = read.looks.find((look) => look.path === chosen[0]?.source);
  return { looks: read.looks, skipped: [...skipped, ...read.failed], ...(home ? { home } : {}) };
}

/**
 * The source's look for the rules that make the app's theme (look-rules.ts), read once the app's
 * packages are in: for most people its Playwright is the only one. Undefined without a browser or
 * on any failure: the draft's theme stays, and measureFromWebsite says what was not measured.
 */
export async function readSourceLook(
  dir: string,
  site: Site,
  deps: Deps = {},
): Promise<SourceRead | undefined> {
  // What the files warn of is said by the build.
  const { ir } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ir) return undefined;
  let browser: LookBrowser | undefined;
  try {
    const chromium = await (deps.browser ?? (() => chromiumOf(dir)))();
    browser = await chromium?.launch();
    if (!browser) return undefined;
    const map = mapOf(site, sourceStructure(site.pages, site.url), ir);
    return await readSourceSide(browser, site, map, deps);
  } catch {
    return undefined;
  } finally {
    await browser?.close().catch(() => {});
  }
}

/**
 * Reads both, writes the sheet, and says in one line what was measured and where it is. `source`:
 * the site's side when it was read before the build, not read again.
 */
export async function measureFromWebsite(
  dir: string,
  io: Io,
  site: Site,
  deps: Deps = {},
  source?: SourceRead,
): Promise<LookSheet | undefined> {
  const quiet: Io = { ...io, out: () => {}, err: () => {} };
  const { ir } = loadSpec(dir, quiet);
  if (!ir) return undefined;
  const structure = sourceStructure(site.pages, site.url);
  const app = appStructure(ir);
  const leftOut = new Set(site.leftOut?.map(pageKey));
  const map = mapOf(site, structure, ir).map((entry) =>
    !entry.app && leftOut.has(entry.source)
      ? { ...entry, why: "only filler as a sample, so no page was made" }
      : entry,
  );
  const sheet: LookSheet = {
    version: 1,
    source: {
      url: site.url,
      ...(site.sample ? { sample: true as const } : {}),
      structure,
      looks: [],
      skipped: [],
    },
    app: { pages: ir.pages.map((page) => page.id), structure: app, looks: [], skipped: [] },
    map,
  };
  const path = lookSheetPath(dir);
  const write = () => writeSheet(dir, sheet);
  // The app's Playwright or a global one; its page and context are the ones the reader names.
  const chromium = await (deps.browser ?? (() => chromiumOf(dir)))();
  if (!chromium) {
    sheet.notMeasured = "no browser";
    write();
    io.out(`${NO_BROWSER}\n`);
    return sheet;
  }
  // The structure is kept whatever happens to the browser after this.
  write();
  // A browser that is installed but cannot start (its Chromium missing) is the no-browser case.
  let browser: LookBrowser;
  try {
    browser = await chromium.launch();
  } catch (error) {
    sheet.notMeasured = `the browser could not start (${(error as Error).message.split("\n")[0]})`;
    write();
    io.out(`${NO_BROWSER}\n`);
    return sheet;
  }
  try {
    const read = source ?? (await readSourceSide(browser, site, map, deps));
    sheet.source.looks = read.looks;
    sheet.source.skipped.push(...read.skipped);
    await readAppSide(browser, dir, quiet, sheet, deps.start);
  } catch (error) {
    // An older Playwright (no WebSocket routes) or any failure on the way: said, the sheet kept.
    sheet.notMeasured = (error as Error).message.split("\n")[0] ?? "an error";
  } finally {
    await browser.close().catch(() => {});
  }
  write();
  io.out(
    sheet.notMeasured
      ? `The look was not fully measured (${sheet.notMeasured}); the sheet is in ${path}.\n`
      : `Measured the look of ${sheet.source.looks.length} of the site's pages and ${sheet.app.looks.length} of the new app's; the sheet is outside the project: ${path}\n`,
  );
  return sheet;
}
