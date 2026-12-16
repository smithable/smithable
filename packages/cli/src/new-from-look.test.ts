import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { create } from "./new.js";
import { type SiteReadBundle, siteBundleResult } from "./site-bundle.js";
import { tempDir } from "./test-dir.js";

// The order of `new --from` with a browser: packages in, the site read, its theme applied and
// generated again, then the app measured with the same reading. Nothing here opens a browser.
const state = vi.hoisted(() => ({
  steps: [] as string[],
  failSecond: false,
  read: true,
  bad: false,
  better: false,
}));
const URL_ = "https://business.example/";

vi.mock("@smithable/ai", async (original) => ({
  ...(await original<object>()),
  draftSamples: async () => ({ samples: {}, usage: [] }),
  clarifyProject: async () => ({ starter: "barbers", questions: [], usage: [] }),
  draftProject: async (options: { starter: Record<string, string> }) => ({
    kind: "draft",
    files: { ...options.starter },
    assumptions: [],
    usage: [],
  }),
}));
vi.mock("./ask.js", async (original) => ({
  ...(await original<object>()),
  providersFor: () => [],
}));
vi.mock("./site-fetch.js", async (original) => ({
  ...(await original<object>()),
  readSite: async () => {
    const html =
      '<meta property="og:site_name" content="Harbour"><h1>Harbour</h1><a href="tel:+3581812345">Call</a><a href="mailto:hello@example.test">Email</a><p>A made-up barber by the harbour, open all week for cuts and shaves.</p>';
    const page = { id: "home", url: URL_, html, fetchedAt: "2026-12-15T00:00:00.000Z" };
    const bundle: SiteReadBundle = {
      version: 1,
      startUrl: URL_,
      pages: [{ ...page, bytes: html.length, depth: 0 }],
      crawl: { pages: 1, bytes: html.length, elapsedMs: 1, diagnostics: [] },
    };
    return { bundle, reading: siteBundleResult(bundle), originals: [] };
  },
}));
vi.mock("./generate.js", async (original) => ({
  ...(await original<object>()),
  generate: async (dir: string, _io: unknown, flags: { onlyChanged?: boolean }) => {
    const theme = join(dir, "themes/website-type.yml");
    const ruled = existsSync(theme) && readFileSync(theme, "utf8").includes("#006961");
    state.steps.push(`generate${flags.onlyChanged ? " changed" : ""}${ruled ? " ruled" : ""}`);
    writeFileSync(join(dir, "package.json"), '{"name":"fixture"}');
    mkdirSync(join(dir, "src"), { recursive: true });
    return state.failSecond && ruled ? 1 : 0;
  },
}));
vi.mock("./look-sheet.js", async (original) => {
  const color = { themeColor: "#006961", logo: null, button: null, saturated: null };
  const look = {
    path: "/",
    light: {
      background: "#ffffff",
      foreground: "#222222",
      primary: "#0044cc",
      link: null,
      card: null,
      border: null,
      shadowShare: 0,
      radius: 8,
      bodyFont: "Inter",
      headingFont: "Inter",
    },
    type: {},
    colors: {
      ...color,
      heading: "#222222",
      text: "#222222",
      generic: { body: "sans-serif", heading: "sans-serif" },
      contrast: { checked: 1, failing: 0, lowest: 9 },
    },
  };
  return {
    ...(await original<object>()),
    readSourceLook: async () => {
      state.steps.push("read the site");
      if (!state.read) return undefined;
      const home = state.bad ? { ...look, light: undefined } : look;
      return { looks: [home], skipped: [], home };
    },
    measureFromWebsite: async (...args: unknown[]) => {
      state.steps.push(`measure ${args[4] ? "with that reading" : "afresh"}`);
      if (state.better) {
        const contrast = { checked: 9, failing: 4, lowest: 2 };
        const site = { ...look, colors: { ...look.colors, contrast } };
        return {
          map: [{ source: "/", app: "/" }],
          source: { url: URL_, looks: [site], structure: [] },
          app: { looks: [look], structure: [] },
        };
      }
      return state.read
        ? {
            map: [],
            source: { url: URL_, looks: [look], structure: [] },
            app: { looks: [look], structure: [] },
          }
        : undefined;
    },
  };
});

const make = async () => {
  const dir = join(tempDir("new-from-look-"), "app");
  const said: string[] = [];
  const io = { out: (s: string) => said.push(s), err: (s: string) => said.push(s) };
  vi.stubEnv("SMITHABLE_DRAFT", "files");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const code = await create(dir, io, "barbers", {
    from: URL_,
    yes: true,
    unattended: true,
    admin: "owner@example.test",
    sampleData: false,
    pictureData: false,
    measureLook: true,
  });
  expect(code, said.join("")).toBe(0);
  return { dir, said: said.join("") };
};
beforeEach(() => {
  state.steps = [];
  state.failSecond = false;
  state.read = true;
  state.bad = false;
  state.better = false;
});

test("the site is read once the packages are in, its theme generated, and the app measured last", async () => {
  const { dir, said } = await make();
  expect(state.steps).toEqual([
    "generate",
    "read the site",
    "generate changed ruled",
    "measure with that reading",
  ]);
  // Nothing measured got better: no list.
  expect(said).not.toContain("Better on the pages compared");
  expect(readFileSync(join(dir, "smithable.ux.yml"), "utf8")).toContain("website-type");
  expect(existsSync(join(dir, "data/.smithable/from-website.json"))).toBe(true);
});

test("a theme the app cannot be generated with is taken back, and the app is still made", async () => {
  state.failSecond = true;
  const { dir, said } = await make();
  expect(state.steps).toEqual([
    "generate",
    "read the site",
    "generate changed ruled",
    "generate changed",
    "measure with that reading",
  ]);
  expect(said).toContain("Kept the draft theme");
  expect(existsSync(join(dir, "themes/website-type.yml"))).toBe(false);
});

test("a look no theme can be made of never stops the app", async () => {
  state.bad = true;
  const { said } = await make();
  expect(state.steps).toEqual(["generate", "read the site", "measure with that reading"]);
  expect(said).toContain("Kept the draft theme");
});

test("without a reading the draft's theme stays and nothing is generated twice", async () => {
  state.read = false;
  const { dir } = await make();
  expect(state.steps).toEqual(["generate", "read the site", "measure afresh"]);
  expect(existsSync(join(dir, "data/.smithable/from-website.json"))).toBe(false);
});

test("what got better than the site is the last thing said", async () => {
  state.better = true;
  const { said } = await make();
  expect(said.slice(said.indexOf("Better on the pages compared"))).toMatch(
    /^Better on the pages compared, though not seen at once:\n {2}- .*: 4 texts were hard to read on your site, none now\.\nWhat your new site can do:\n( {2}- .*\n)+$/,
  );
});
