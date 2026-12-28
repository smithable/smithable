// One generated app, one route per choice. All routes have the same section names,
// so a rule that forgets the page scope changes the untreated comparison page too.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { chromium } from "playwright";
import { FONT_ASSETS } from "../packages/adapter-tanstack/dist/index.js";
import { generate } from "../packages/cli/dist/generate.js";
import { projectFiles } from "../packages/cli/dist/op-files.js";
import { applyOperations, FONTS, LOOK_PLUGINS, YamlEditor } from "../packages/core/dist/index.js";
import { THEME_LIBRARY } from "../packages/core/dist/theme-library.js";
import { open as openUrl, repo, serveDev } from "./dev-app.mjs";
import { walkGuard } from "./walk-guard.mjs";

const targets = { field: "hero", cards: "features", header: "header" };
const registered = LOOK_PLUGINS.flatMap(({ slot, looks }) =>
  Object.keys(looks).map((name) => ({ slot, name })),
);
export const cases = [
  ...registered.filter(({ slot }) => Object.hasOwn(targets, slot)),
  ...FONT_ASSETS.map(({ font: name, family }) => ({ slot: "font", name, family })),
];
export function checkCases(samples) {
  const key = ({ slot, name }) => `${slot}-${name}`;
  const wanted = [...registered.map(key), ...FONTS.map((name) => `font-${name}`)];
  const found = samples.map(key);
  for (const id of wanted) assert(found.includes(id), `No option sheet case for ${id}`);
  assert.deepEqual(found.sort(), wanted.sort(), "Extra or repeated option sheet case");
}

const id = ({ slot, name }) => `${slot}-${name.toLowerCase().replaceAll(" ", "-")}`;
const control = { slot: "control", name: "plain" };
const route = (sample) => id(sample).replaceAll("-", "");

async function makeApp(samples, modules) {
  const source = join(repo, "examples/product");
  const dir = mkdtempSync(join(tmpdir(), "smithable-options-"));
  console.log("Sheet app", dir);
  const files = projectFiles(source, []);
  const copy = new YamlEditor(files.content).get(["pages", "home"]);
  const steps = [];
  for (const sample of [control, ...samples]) {
    const { slot, name } = sample;
    const page = route(sample);
    const add = (op, args) => steps.push({ op, args: { page, ...args } });
    add("addLandingPage", {});
    add("addSection", { section: "features" });
    add("setHeroButtons", { button: "sample" });
    add("setSectionLook", { section: "hero", key: "layout", value: "plain" });
    // The editorial theme has a field by default. Give the control no treatment.
    add("setSectionLook", {
      section: targets.field,
      key: "field",
      value: slot === "field" ? name : "none",
    });
    if (slot === "font") {
      const preset = id(sample);
      const theme = new YamlEditor(THEME_LIBRARY.editorial);
      theme.set(["name"], preset);
      theme.remove(["font"]);
      theme.add([], "fonts", { body: "Inter", heading: name });
      steps.push({ op: "addTheme", args: { name: preset, text: theme.text } });
      add("setTheme", { preset });
    } else if (slot === "cards" || slot === "header") {
      const section = targets[slot];
      const key = slot === "header" ? "look" : "cards";
      add("setSectionLook", { section, key, value: name });
    }
  }
  const result = applyOperations(files, steps);
  if (!result.ok) throw new Error(result.message);
  const content = new YamlEditor(result.files.content);
  for (const sample of [control, ...samples]) {
    content.add(["pages"], route(sample), {
      title: copy.title,
      hero: { ...copy.hero, button: "Explore the sample release plan" },
      features: copy.features,
    });
  }
  for (const [path, text] of Object.entries({
    "smithable.yml": result.files.spec,
    "smithable.auth.yml": result.files.auth,
    "smithable.content.yml": content.text,
    "smithable.ux.yml": result.files.ux,
  }))
    writeFileSync(join(dir, path), text);
  mkdirSync(join(dir, "themes"));
  for (const { path, text } of result.added) writeFileSync(join(dir, path), text);
  for (const path of ["public", "src"])
    cpSync(join(source, path), join(dir, path), { recursive: true });
  cpSync(modules, join(dir, "node_modules"), { recursive: true, verbatimSymlinks: true });
  assert.equal(
    await generate(
      dir,
      { out: console.log, err: console.error },
      { force: false, tools: true, installed: true },
    ),
    0,
  );
  return dir;
}

// Runs in the generated page. Check the treatment, including what was actually painted,
// and return independent signatures for the places that should not have changed.
async function inspect({ slot, name, family, mode }) {
  const check = (ok, why) => {
    if (!ok) throw new Error(why);
  };
  const root = document.documentElement;
  const one = (sel) => {
    const el = document.querySelector(sel);
    check(el, `Missing ${sel}`);
    return el;
  };
  await document.fonts.ready;
  check(root.dataset.appearance === mode, `Wrong appearance ${root.dataset.appearance}`);
  check(matchMedia("(prefers-reduced-motion: reduce)").matches, "Motion was not reduced");
  check(root.scrollWidth <= innerWidth, "Horizontal overflow");
  const hero = one("[data-hero]");
  const header = one('[data-part="header"]');
  const features = one('[data-section="features"]');
  const title = one("[data-hero] h1");
  check(
    title.textContent.trim() && !hero.querySelector("img,video"),
    "Expected heading without media",
  );
  check(
    hero.querySelector("a")?.textContent.includes("Explore the sample release plan"),
    "Missing long action",
  );
  for (const el of document.querySelectorAll("a,button,input,select,textarea,[role=button]")) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || getComputedStyle(el).visibility === "hidden") continue;
    const why = `Clipped control ${el.outerHTML.slice(0, 125)}`;
    check(
      box.left >= -1 &&
        box.right <= innerWidth + 1 &&
        box.top >= -1 &&
        box.bottom <= root.scrollHeight + 1,
      why,
    );
    check(
      !el.clientWidth ||
        (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1),
      why,
    );
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      const rect = p.getBoundingClientRect(),
        style = getComputedStyle(p);
      if (style.overflowX !== "visible")
        check(box.left >= rect.left - 1 && box.right <= rect.right + 1, why);
      if (style.overflowY !== "visible")
        check(box.top >= rect.top - 1 && box.bottom <= rect.bottom + 1, why);
    }
  }
  const field = hero.querySelector("[data-field-layer]");
  const card = one('[data-section="features"] [class~="bg-(--card-surface)"]');
  const inner = one('[data-part="header"] > div:not([aria-hidden])');
  const bar = name === "floating-glass" ? inner : header;
  for (const [kind, sel, el, attr] of [
    ["field", "[data-field-layer]", field, "fieldLayer"],
    ["cards", "[data-cards]", features, "cards"],
    ["header", "[data-look]", header, "look"],
  ]) {
    const active = [...document.querySelectorAll(sel)].filter((n) => n.dataset[attr] !== "none");
    check(
      slot === kind
        ? active.length === 1 && active[0] === el && el.dataset[attr] === name
        : !active.length,
      `${kind} missing or outside target`,
    );
  }
  if (field)
    check(getComputedStyle(field, "::before").backgroundImage !== "none", "Unpainted field");
  if (slot === "header")
    check(getComputedStyle(bar).backdropFilter.includes("blur"), "Missing header glass");
  if (slot === "cards")
    check(getComputedStyle(card).backdropFilter.includes("blur"), "Missing card glass");
  if (slot === "control") {
    check(
      getComputedStyle(title).fontFamily.startsWith('"Inter Variable"'),
      "Heading face leaked into control",
    );
    check(
      [header, inner, card].every((el) => getComputedStyle(el).backdropFilter === "none"),
      "Glass leaked into control",
    );
  }
  if (family) {
    const style = getComputedStyle(title);
    check(
      style.fontFamily.split(",")[0].replaceAll('"', "") === family,
      `Wrong heading face ${style.fontFamily}`,
    );
    check(
      (await document.fonts.load(`${style.fontWeight} 32px "${family}"`, title.textContent)).length,
      `Unloaded ${family}`,
    );
  }
  const paint = (el) => {
    const s = getComputedStyle(el);
    return [s.backgroundColor, s.backgroundImage, s.boxShadow, s.backdropFilter, s.color];
  };
  return {
    header: [paint(header), paint(inner)],
    cards: paint(card),
    field: paint(hero),
    font: getComputedStyle(title).fontFamily,
    body: getComputedStyle(one("[data-hero] p")).fontFamily,
  };
}

async function shoot(dir, out, port) {
  walkGuard();
  const stop = await serveDev(dir, port);
  try {
    const browser = await chromium.launch();
    try {
      // Load each route once. The kit follows the device when its appearance changes.
      const page = await browser.newPage({ reducedMotion: "reduce" });
      const baseline = new Map();
      for (const sample of [control, ...cases]) {
        await openUrl(page, `http://localhost:${port}/${route(sample)}`);
        for (const width of [1440, 390]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          for (const mode of ["light", "dark"]) {
            const key = `${width}-${mode}`;
            const file = join(out, `${id(sample)}-${key}.png`);
            console.log(sample === control ? `Checking untreated page ${key}` : file);
            await page.emulateMedia({ colorScheme: mode });
            await page.waitForFunction(
              (mode) => document.documentElement.dataset.appearance === mode,
              mode,
            );
            const actual = await page.evaluate(inspect, { ...sample, mode });
            if (sample === control) {
              baseline.set(key, actual);
              continue;
            }
            for (const [slot, value] of Object.entries(actual)) {
              if (slot !== sample.slot)
                assert.deepEqual(value, baseline.get(key)[slot], `${file} changed ${slot}`);
            }
            await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
          }
        }
      }
    } finally {
      await browser.close();
    }
  } finally {
    stop();
  }
}

export async function optionSheet({ out, port }) {
  checkCases(cases);
  assert(process.env.GATE_OWN === "1", "Run through heavy-job.sh");
  walkGuard();
  mkdirSync(out, { recursive: true });
  assert(
    relative(realpathSync(repo), realpathSync(out)).startsWith("../"),
    "Choose an output folder outside the repository",
  );
  assert.equal(readdirSync(out).length, 0, "Choose a new folder for the option sheets");
  const modules = process.env.OPTION_SHEET_MODULES;
  assert(modules, "Set OPTION_SHEET_MODULES to the node_modules of a prepared app");
  const dir = await makeApp(cases, modules);
  await shoot(dir, out, port);
}
