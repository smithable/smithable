import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { P } from "./patience.mjs";
import { receipt } from "./receipt.mjs";
import { op, seenPage, startStudio, stop, studioEnv } from "./studio-fixture.mjs";
import { walkGuard } from "./walk-guard.mjs";

// One heavy job at a time on this machine (T2027).
walkGuard();

const repo = resolve(import.meta.dirname, "..");
const { chromium } = createRequire(resolve(repo, "package.json"))("playwright");
const root = mkdtempSync(join(tmpdir(), "smithable-look-placement-"));
const dir = join(root, "crm");
const cli = join(repo, "packages/cli/dist/bin.js");
const port = 5800;
const base = `http://localhost:${port}`;
const env = studioEnv(root);
let studio, browser, page;
try {
  execFileSync(
    process.execPath,
    [cli, "new", dir, "--starter", "crm", "--admin", "studio-test@example.invalid"],
    { cwd: repo, env, stdio: "pipe", timeout: 120000 * P },
  );
  studio = await startStudio({ dir, port, env });
  const { project } = studio;
  const candidate = project.themes.find((theme) => theme.name !== "modern").name;
  await op(base, "addLandingPage", { page: "welcome", route: "/welcome" });
  await op(base, "addLandingPage", { page: "offer", route: "/offer" });
  await op(base, "setTheme", { page: "welcome", preset: "modern" });
  await op(base, "setTheme", { page: "offer", preset: candidate });
  await op(base, "setTheme", { density: "compact" });
  const { parse } = createRequire(resolve(repo, "packages/core/package.json"))("yaml");
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => console.error("Page error:", String(error)));
  await seenPage(page, project.name);
  await page.addInitScript(() => {
    localStorage.setItem(
      "smithable:windows",
      JSON.stringify({
        layout: "three",
        slots: ["manual", "preview", "smith+changes"],
        manual: "nocode",
      }),
    );
    localStorage.setItem("smithable:smith", "docked");
  });
  const operations = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/op") operations.push(request.postDataJSON());
  });
  const current = async () => (await fetch(`${base}/api/project`)).json();
  const changed = async (name, action, ok = true) => {
    const { body: value } = await receipt(page, "/api/op", action, (sent) => sent?.name === name);
    assert.equal(value.ok, ok, value.output);
    return value;
  };
  const open = (path) =>
    page.evaluate(
      (path) =>
        window.dispatchEvent(
          new CustomEvent("smithable:open-part", { detail: { file: "smithable.yml", path } }),
        ),
      path,
    );
  await page.goto(`${base}?guide=off`);
  const noCode = page.locator("[data-no-code]");
  await noCode.getByRole("tab", { name: "Layout", exact: true }).waitFor();
  assert.equal(await noCode.getByRole("tab", { name: "Look", exact: true }).count(), 0);
  await noCode.getByRole("tab", { name: "Layout", exact: true }).click();
  await noCode.getByLabel("Page to style", { exact: true }).selectOption("customers");
  await noCode.getByRole("button", { name: "Page behavior", exact: true }).click();
  assert.ok(
    (await noCode
      .getByRole("tab", { name: "Behavior", exact: true })
      .getAttribute("aria-selected")) === "true",
  );
  await noCode
    .locator('details[data-path=\'["pages","customers"]\']')
    .getByRole("button", { name: "Page layout", exact: true })
    .click();
  assert.equal(await noCode.getByLabel("Page to style", { exact: true }).inputValue(), "customers");
  console.log("PASS Behavior/Layout cross-links retain the selected page; old Look tab removed");

  await noCode.getByRole("tab", { name: "Content", exact: true }).click();
  const identity = noCode.getByRole("region", { name: "App identity", exact: true });
  assert.equal(await identity.count(), 1);
  await changed("setLogo", () =>
    identity.locator("input[type=file]").setInputFiles({
      name: "mark.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="#2563eb"/></svg>',
      ),
    }),
  );
  await identity.locator("img").waitFor();
  await changed("setLanguage", () =>
    noCode.getByLabel("The app's language", { exact: true }).selectOption("sv"),
  );
  await changed("setLanguage", () =>
    noCode.getByLabel("The app's language", { exact: true }).selectOption("en"),
  );
  await open(["models", "Order", "fields", "status"]);
  const field = noCode.locator('details[data-path=\'["models","Order","fields","status"]\']');
  await changed("setTone", () =>
    field.getByLabel("Color of Draft", { exact: true }).selectOption("warning"),
  );
  assert.equal(operations.at(-1).args.model, "Order");
  assert.equal(operations.at(-1).args.field, "status");
  console.log(
    "PASS Content owns logo/language; Behavior field owns choice colors through existing operations",
  );

  // Look holds the theme gallery and the app-wide settings, once; the look editor has no tabs.
  await page.getByRole("button", { name: "Look", exact: true }).click();
  const panel = page.locator("[data-look-panel]");
  assert.equal(await panel.getByRole("list", { name: "Themes", exact: true }).count(), 1);
  for (const label of ["Base color", "Motion", "Menu layout", "Menu surface", "Active menu item"])
    await panel.getByLabel(label, { exact: true }).waitFor();
  await panel.getByText("Add a theme", { exact: true }).waitFor();
  // Motion is app-wide and written at once; the theme's own comes back by its reset.
  await changed("setTheme", () => panel.getByLabel("Motion", { exact: true }).selectOption("none"));
  assert.equal(operations.at(-1).args.page, undefined, "app-wide motion was given a page");
  await changed("resetThemeOverride", () =>
    panel.getByLabel("Motion", { exact: true }).selectOption(""),
  );
  assert.equal(operations.at(-1).args.key, "motion");
  const ux = parse((await current()).files.ux);
  assert.equal(ux.theme.motion, undefined);
  // Customize is one level deeper: no tabs, no second gallery, and Back keeps Look as it was.
  await panel.getByRole("button", { name: "Customize", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Look", exact: true });
  await dialog.getByLabel("Apply theme to", { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("tab").count(), 0);
  assert.equal(await dialog.getByRole("list", { name: "Themes", exact: true }).count(), 0);
  assert.equal(await dialog.getByRole("button", { name: "Look gallery", exact: true }).count(), 0);
  await dialog.getByRole("button", { name: "Back to Look", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  assert.equal(await panel.isVisible(), true, "Back did not return to Look");
  await page.screenshot({ path: join(root, "look-placement.png"), fullPage: true });
  console.log(
    "PASS one gallery and the app-wide settings in Look; Customize has no tabs and Back returns to Look",
  );
} catch (error) {
  if (page)
    await page
      .screenshot({ path: join(root, "reproduction-failure.png"), fullPage: true })
      .catch(() => {});
  console.error(root, studio?.log ?? "");
  throw error;
} finally {
  try {
    await browser?.close();
  } finally {
    await stop(studio);
  }
}
