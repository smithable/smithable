import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  type LookSheet,
  lookSheetPath,
  measureAppAgain,
  measureFromWebsite,
  pagesToRead,
} from "./look-sheet.js";
import type { SiteReadPage } from "./site-bundle.js";
import type { Look, LookBrowser } from "./site-look.js";

let dir: string;
let cache: string;
const before = process.env.XDG_CACHE_HOME;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "look-sheet-"));
  cache = mkdtempSync(join(tmpdir(), "look-cache-"));
  process.env.XDG_CACHE_HOME = cache;
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Joinery }
pages:
  home: { route: /, landing: { hero: {}, features: {} } }
  services: { route: /services, landing: { hero: {} } }
`,
  );
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(cache, { recursive: true, force: true });
  if (before === undefined) delete process.env.XDG_CACHE_HOME;
  else process.env.XDG_CACHE_HOME = before;
});

const page = (url: string, html: string): SiteReadPage => ({
  id: url,
  url,
  html,
  depth: 0,
  fetchedAt: "2026-01-01T00:00:00.000Z",
  bytes: 1,
});
const site = {
  url: "https://joinery.example/",
  pages: [
    page("https://joinery.example/", "<main><h1>Home</h1><p>x</p></main>"),
    page("https://joinery.example/services/", "<main><h1>Services</h1></main>"),
    page("https://joinery.example/careers", "<main><h1>Careers</h1><form></form></main>"),
    page("https://joinery.example/private", "<main><h1>Private</h1></main>"),
  ],
};
const io = () => {
  const said: string[] = [];
  return { said, io: { out: (s: string) => said.push(s), err: (s: string) => said.push(s) } };
};
const look = (background: string): Look => ({
  background,
  foreground: "#111111",
  primary: "#0055aa",
  link: null,
  card: null,
  border: null,
  shadowShare: 0,
  radius: 4,
  bodyFont: "Inter",
  headingFont: "Inter",
});

test("the sheet is kept in the user's cache, never in the project", () => {
  const path = lookSheetPath(dir);
  expect(path.startsWith(cache)).toBe(true);
  expect(path.startsWith(dir)).toBe(false);
});

test("a cache folder set inside the project is not used", () => {
  process.env.XDG_CACHE_HOME = join(dir, "cache");
  expect(lookSheetPath(dir).startsWith(dir)).toBe(false);
});

test("the home first, then pages the app has, three at most", () => {
  const map = [
    { source: "/careers", app: null },
    { source: "/", app: "/" },
    { source: "/a", app: "/a" },
    { source: "/b", app: "/b" },
    { source: "/c", app: "/c" },
  ];
  expect(pagesToRead(map, "/").map((entry) => entry.source)).toEqual(["/", "/a", "/b"]);
});

test("without a browser: the structure is written, the look is said to be unmeasured in one line", async () => {
  const { said, io: out } = io();
  const sheet = await measureFromWebsite(dir, out, site, { browser: async () => undefined });
  expect(said).toEqual([
    "The look was not measured: it needs a browser (npm install -g playwright && npx playwright install chromium).\n",
  ]);
  expect(sheet?.notMeasured).toBe("no browser");
  expect(sheet?.map).toEqual([
    { source: "/", app: "/", page: "home" },
    { source: "/services", app: "/services", page: "services" },
    { source: "/careers", app: null },
    { source: "/private", app: null },
  ]);
  // A page left out of a sample says so; one that is there, or is missing, does not (T3720).
  const why = await measureFromWebsite(
    dir,
    out,
    { ...site, leftOut: ["https://joinery.example/careers", "https://joinery.example/services"] },
    { browser: async () => undefined },
  );
  expect(why?.map.filter((entry) => entry.why).map((entry) => entry.source)).toEqual(["/careers"]);
  const written = JSON.parse(readFileSync(lookSheetPath(dir), "utf8")) as LookSheet;
  expect(written.source.structure.map((p) => p.path)).toEqual([
    "/",
    "/services",
    "/careers",
    "/private",
  ]);
  expect(existsSync(join(dir, "sheet.json"))).toBe(false);
});

test("with a browser: the site read as a visitor, robots.txt obeyed, the made app read where it runs", async () => {
  const visits: { href: string; agent?: string; guarded: boolean }[] = [];
  const browser: LookBrowser = {
    async newContext(options: { userAgent?: string }) {
      let guarded = false;
      return {
        async routeWebSocket() {},
        async route() {
          guarded = true;
        },
        async newPage() {
          let at = "";
          let scheme = "light";
          return {
            async emulateMedia(o: { colorScheme: string }) {
              scheme = o.colorScheme;
            },
            async goto(href: string) {
              at = href;
              visits.push({
                href,
                guarded,
                ...(options.userAgent ? { agent: options.userAgent } : {}),
              });
            },
            async waitForLoadState() {},
            async evaluate(script: string) {
              if (script.includes("const roles"))
                return { body: { size: 16, leading: 1.5, weight: 400, sizes: [16] } };
              if (script.includes('classList.add("dark")')) return undefined;
              return look(scheme === "dark" && at.includes("localhost") ? "#000000" : "#ffffff");
            },
            url: () => at,
            async close() {},
          };
        },
      } as never;
    },
    async close() {},
  };
  let stopped = false;
  const { said, io: out } = io();
  const sheet = await measureFromWebsite(dir, out, site, {
    browser: async () => ({ launch: async () => browser }),
    robots: async (url) => !url.pathname.startsWith("/services"),
    resolve: async (url) => url,
    start: async () => ({
      base: "http://localhost:5999",
      stop: () => {
        stopped = true;
      },
    }),
  });
  expect(stopped).toBe(true);
  expect(sheet?.source.skipped).toEqual([{ path: "/services", reason: "robots.txt" }]);
  expect(sheet?.source.looks.map((l) => l.path)).toEqual(["/"]);
  expect(sheet?.source.looks[0]?.dark).toBeUndefined();
  expect(sheet?.app.looks.map((l) => l.path)).toEqual(["/"]);
  expect(sheet?.app.looks[0]?.dark?.background).toBe("#000000");
  expect(sheet?.app.looks[0]?.type.body?.size).toBe(16);
  const site0 = visits.filter((v) => new URL(v.href).origin === "https://joinery.example");
  expect(site0.length).toBeGreaterThan(0);
  expect(site0.every((v) => v.guarded && v.agent?.includes("Smithable"))).toBe(true);
  const app0 = visits.filter((v) => v.href.startsWith("http://localhost:5999/"));
  expect(app0.every((v) => v.guarded && !v.agent)).toBe(true);
  expect(said).toEqual([
    `Measured the look of 1 of the site's pages and 1 of the new app's; the sheet is outside the project: ${lookSheetPath(dir)}\n`,
  ]);
});

test("a browser that cannot start: the structure is kept, the look is said to be unmeasured", async () => {
  const { said, io: out } = io();
  const sheet = await measureFromWebsite(dir, out, site, {
    browser: async () => ({
      launch: async () => {
        throw new Error("Executable doesn't exist");
      },
    }),
    robots: async () => true,
  });
  expect(sheet?.notMeasured).toMatch(/^the browser could not start/);
  expect(said[0]).toMatch(/^The look was not measured/);
  const written = JSON.parse(readFileSync(lookSheetPath(dir), "utf8")) as LookSheet;
  expect(written.map).toHaveLength(4);
});

test("a Playwright that cannot close WebSockets: the sheet is kept and the reason said", async () => {
  const browser = {
    newContext: async () => ({
      route: async () => {},
      newPage: async () => {
        throw new Error("not reached");
      },
    }),
    close: async () => {},
  } as unknown as LookBrowser;
  const { said, io: out } = io();
  const sheet = await measureFromWebsite(dir, out, site, {
    browser: async () => ({ launch: async () => browser }),
    robots: async () => true,
    resolve: async (url) => url,
  });
  expect(sheet?.notMeasured).toMatch(/Playwright 1.48/);
  expect(said[0]).toMatch(
    /^The look was not fully measured \(reading a look needs Playwright 1.48/,
  );
  const written = JSON.parse(readFileSync(lookSheetPath(dir), "utf8")) as LookSheet;
  expect(written.notMeasured).toMatch(/Playwright 1.48/);
  expect(written.map).toHaveLength(4);
});

test("no page of the site read: said to be unmeasured, never a success", async () => {
  const browser = {
    newContext: async () => ({
      route: async () => {},
      routeWebSocket: async () => {},
      newPage: async () => ({
        emulateMedia: async () => {},
        goto: async () => ({ status: () => 404 }),
        close: async () => {},
      }),
    }),
    close: async () => {},
  } as unknown as LookBrowser;
  const { said, io: out } = io();
  const sheet = await measureFromWebsite(dir, out, site, {
    browser: async () => ({ launch: async () => browser }),
    robots: async () => true,
    resolve: async (url) => url,
    start: async () => ({ base: "http://localhost:5999", stop: () => {} }),
  });
  expect(sheet?.source.skipped[0]?.reason).toBe("the page answered 404");
  expect(sheet?.notMeasured).toBe("none of the site's pages could be read");
  expect(said[0]).toMatch(/^The look was not fully measured/);
});

test("the app has no page made from those read: said, not counted as a measurement", async () => {
  const browser = {
    newContext: async () => ({
      route: async () => {},
      routeWebSocket: async () => {},
      newPage: async () => ({
        emulateMedia: async () => {},
        goto: async () => ({ status: () => 200 }),
        waitForLoadState: async () => {},
        evaluate: async () => look("#ffffff"),
        url: () => "https://joinery.example/careers",
        close: async () => {},
      }),
    }),
    close: async () => {},
  } as unknown as LookBrowser;
  const { said, io: out } = io();
  const careers = {
    url: "https://joinery.example/careers",
    pages: site.pages.filter((p) => p.url.endsWith("/careers")),
  };
  const sheet = await measureFromWebsite(dir, out, careers, {
    browser: async () => ({ launch: async () => browser }),
    robots: async () => true,
    resolve: async (url) => url,
  });
  expect(sheet?.source.looks).toHaveLength(1);
  expect(sheet?.notMeasured).toBe("the new app has no page made from those read");
  expect(said[0]).toMatch(/^The look was not fully measured/);
});

test("the app's pages are read only for the site's pages that were", async () => {
  const opened: string[] = [];
  const browser = {
    newContext: async () => ({
      route: async () => {},
      routeWebSocket: async () => {},
      newPage: async () => {
        let at = "";
        return {
          emulateMedia: async () => {},
          goto: async (href: string) => {
            at = href;
            opened.push(href);
            return {
              status: () => (href.startsWith("https://joinery.example/services") ? 500 : 200),
            };
          },
          waitForLoadState: async () => {},
          evaluate: async () => look("#ffffff"),
          url: () => at,
          close: async () => {},
        };
      },
    }),
    close: async () => {},
  } as unknown as LookBrowser;
  const sheet = await measureFromWebsite(dir, io().io, site, {
    browser: async () => ({ launch: async () => browser }),
    robots: async () => true,
    resolve: async (url) => url,
    start: async () => ({ base: "http://localhost:5999", stop: () => {} }),
  });
  expect(sheet?.source.skipped.map((s) => s.path)).toEqual(["/services"]);
  expect(sheet?.app.looks.map((l) => l.path)).toEqual(["/"]);
  expect(opened.some((href) => href === "http://localhost:5999/services")).toBe(false);
});

test("a page the build gave another address is matched as the build made it", async () => {
  const sheet = await measureFromWebsite(
    dir,
    io().io,
    {
      ...site,
      made: [
        { url: "https://joinery.example/careers", page: "services" },
        { url: "https://joinery.example/private", page: "gone" },
      ],
    },
    { browser: async () => undefined },
  );
  // /services is the careers page's here, so the site's own /services has none.
  expect(sheet?.map).toEqual([
    { source: "/", app: "/", page: "home" },
    { source: "/services", app: null },
    { source: "/careers", app: "/services", page: "services" },
    { source: "/private", app: null },
  ]);
});

test("after a change the app alone is read again, and a page it lost has none", async () => {
  const opened: string[] = [];
  let status = 200;
  const browser = {
    newContext: async () => ({
      route: async () => {},
      routeWebSocket: async () => {},
      newPage: async () => {
        let at = "";
        return {
          emulateMedia: async () => {},
          goto: async (href: string) => {
            at = href;
            opened.push(href);
            return { status: () => status };
          },
          waitForLoadState: async () => {},
          evaluate: async () => look("#ffffff"),
          url: () => at,
          close: async () => {},
        };
      },
    }),
    close: async () => {},
  } as unknown as LookBrowser;
  const deps = {
    browser: async () => ({ launch: async () => browser }),
    robots: async () => true,
    resolve: async (url: URL) => url,
    start: async () => ({ base: "http://localhost:5999", stop: () => {} }),
  };
  const first = await measureFromWebsite(dir, io().io, site, deps);
  if (!first) throw new Error("not measured");
  expect(first.app.looks.map((l) => l.path)).toEqual(["/", "/services"]);
  const kept = readFileSync(lookSheetPath(dir), "utf8");
  const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
  // The page has a new address and another page its old one: it is still the page made from it.
  writeFileSync(
    join(dir, "smithable.yml"),
    `${spec.replace("route: /services", "route: /work")}  other: { route: /services, landing: { hero: {} } }\n`,
  );
  const moved = await measureAppAgain(dir, io().io, first, deps);
  expect(moved.map.find((entry) => entry.source === "/services")).toEqual({
    source: "/services",
    app: "/work",
    page: "services",
  });
  expect(moved.app.looks.map((l) => l.path)).toEqual(["/", "/work"]);
  // That page gone, the other at its first address is not the page made from it; a new one may be.
  const gone = (id: string) =>
    writeFileSync(
      join(dir, "smithable.yml"),
      spec.replace(/ {2}services: .*\n/u, `  ${id}: { route: /services, landing: { hero: {} } }\n`),
    );
  gone("other");
  const lost = await measureAppAgain(dir, io().io, moved, deps);
  expect(lost.map.find((entry) => entry.source === "/services")?.app).toBeNull();
  gone("renamed");
  const renamed = await measureAppAgain(dir, io().io, moved, deps);
  expect(renamed.map.find((entry) => entry.source === "/services")?.page).toBe("renamed");
  writeFileSync(join(dir, "smithable.yml"), spec.replace(/ {2}services: .*\n/u, ""));
  opened.length = 0;
  const again = await measureAppAgain(dir, io().io, first, deps);
  expect(opened.length).toBeGreaterThan(0);
  expect(opened.every((href) => href.startsWith("http://localhost:5999/"))).toBe(true);
  expect(again.source).toEqual(first.source);
  expect(again.map.find((entry) => entry.source === "/services")?.app).toBeNull();
  expect(again.app.looks.map((l) => l.path)).toEqual(["/"]);
  expect(again.notMeasured).toBeUndefined();
  // Not written: the caller decides whether the change stays.
  expect(readFileSync(lookSheetPath(dir), "utf8")).toBe(kept);
  // A page that cannot be read now is no measurement to compare.
  status = 500;
  expect((await measureAppAgain(dir, io().io, first, deps)).notMeasured).toBe(
    "/: the page answered 500",
  );
});
