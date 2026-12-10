import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { op, seenPage, startStudio, stop, studioEnv } from "./studio-fixture.mjs";
import { openPreviewAddress } from "./studio-form-checks.mjs";
import { walkGuard } from "./walk-guard.mjs";

// One heavy job at a time on this machine (T2027).
walkGuard();

const repo = resolve(import.meta.dirname, "..");
const { chromium } = createRequire(resolve(repo, "package.json"))("playwright");
const root = mkdtempSync(join(tmpdir(), "smithable-look-recovery-"));
const dir = join(root, "crm");
const cli = join(repo, "packages/cli/dist/bin.js");
const port = 5780;
const base = `http://localhost:${port}`;
const env = studioEnv(root);
let studio, browser, page;
try {
  execFileSync(
    process.execPath,
    [cli, "new", dir, "--starter", "crm", "--admin", "studio-test@example.invalid"],
    { cwd: repo, env, stdio: "pipe", timeout: 120000 },
  );
  studio = await startStudio({ dir, port, env });
  const original = studio.project;
  await op(base, "addLandingPage", { page: "welcome", route: "/welcome" });
  await op(base, "setTheme", { page: "welcome", preset: "modern" });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on("pageerror", (error) => console.error("Page error:", String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") console.error("Browser error:", message.text());
  });
  await seenPage(page, original.name);
  const operations = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/op") operations.push(request.postDataJSON());
  });
  await page.goto(`${base}?guide=off`);
  await page.getByRole("button", { name: "Look", exact: true }).waitFor();
  let release, arrived;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  const started = new Promise((resolve) => {
    arrived = resolve;
  });
  await page.route("**/api/look?*", async (route) => {
    arrived();
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Look", exact: true }).click();
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Look", exact: true })
    .getByLabel("Theme selection target", { exact: true })
    .selectOption("welcome");
  await page
    .getByRole("dialog", { name: "Look", exact: true })
    .getByRole("tab", { name: "Customize", exact: true })
    .click();
  await started;
  await stop(studio);
  // A failed restart must not leave finally signalling the old, perhaps reused, group.
  studio = undefined;
  studio = await startStudio({ dir, port, env });
  const restarted = studio.project;
  assert.notEqual(
    restarted.lookProject,
    original.lookProject,
    "restart did not replace project identity",
  );
  release();
  const dialog = page.getByRole("dialog", { name: "Look", exact: true });
  await dialog
    .getByText("The project changed. Keep this draft or reopen the current project.", {
      exact: false,
    })
    .waitFor();
  await dialog.getByRole("heading", { name: "Preview unavailable", exact: true }).waitFor();
  assert.ok(await dialog.getByRole("button", { name: "Save theme", exact: true }).isDisabled());
  await dialog.getByLabel("Name", { exact: true }).fill("kept-draft");
  await dialog.getByLabel("Name", { exact: true }).press("Tab");
  assert.equal(
    await dialog.getByLabel("Name", { exact: true }).inputValue(),
    "kept-draft",
    "draft edit was not accepted",
  );
  await dialog.getByRole("button", { name: "Keep this draft", exact: true }).click();
  assert.equal(await dialog.getByLabel("Name", { exact: true }).inputValue(), "kept-draft");
  await dialog.getByText("This draft is kept.", { exact: false }).waitFor();
  page.once("dialog", (prompt) => prompt.dismiss());
  await dialog.getByRole("button", { name: "Reopen current project", exact: true }).click();
  assert.equal(await dialog.getByLabel("Name", { exact: true }).inputValue(), "kept-draft");
  let releaseReopen, arrivedReopen;
  const reopenGate = new Promise((resolve) => {
    releaseReopen = resolve;
  });
  const reopenStarted = new Promise((resolve) => {
    arrivedReopen = resolve;
  });
  await page.route("**/api/project", async (route) => {
    arrivedReopen();
    await reopenGate;
    await route.continue();
  });
  page.once("dialog", (prompt) => prompt.accept());
  await dialog.getByRole("button", { name: "Reopen current project", exact: true }).click();
  await reopenStarted;
  assert.ok(
    await dialog.getByRole("tab", { name: "Theme and settings", exact: true }).isDisabled(),
    "Reopen allowed switching to settings while its request was pending",
  );
  assert.ok(
    await dialog.getByRole("button", { name: "Close look editor", exact: true }).isDisabled(),
    "Reopen allowed closing during its request",
  );
  releaseReopen();
  await dialog
    .getByRole("heading", { name: "Preview unavailable", exact: true })
    .waitFor({ state: "detached" });
  await dialog.locator("iframe[data-frame]").first().waitFor();
  await dialog
    .getByRole("status")
    .filter({ hasText: /Draft preview ready|Saved preview ready/ })
    .waitFor({ timeout: 45000 });
  assert.equal(
    await dialog.getByLabel("Apply theme to", { exact: true }).inputValue(),
    "welcome",
    "reopen silently broadened the draft target",
  );
  await page.unroute("**/api/project");
  assert.equal(operations.length, 0, "recovery wrote an operation");
  await page.screenshot({
    path: join(root, "recovered-after-workspace-restart.png"),
    fullPage: true,
  });
  console.log(JSON.stringify({ root, frames: await dialog.locator("iframe").count() }));
  console.log(
    "PASS actual restart shows recovery; Keep and cancelled Reopen preserve edited draft; confirmed Reopen loads current project frames.",
  );
  await dialog.getByRole("button", { name: "Close look editor", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await page.unroute("**/api/look?*");
  await page.reload();
  await openPreviewAddress(page);
  await page.getByLabel("Preview address", { exact: true }).fill("/welcome");
  await page.getByLabel("Preview address", { exact: true }).press("Enter");
  await page.route("**/api/look?*", (route) =>
    route.fulfill({ status: 503, json: { error: "The connection is temporarily unavailable." } }),
  );
  await page.getByRole("button", { name: "Look", exact: true }).click();
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Look", exact: true })
    .getByLabel("Theme selection target", { exact: true })
    .selectOption("welcome");
  await page
    .getByRole("dialog", { name: "Look", exact: true })
    .getByRole("tab", { name: "Customize", exact: true })
    .click();
  await dialog.getByRole("heading", { name: "Preview unavailable", exact: true }).waitFor();
  await dialog.getByLabel("Name", { exact: true }).fill("offline-retry");
  await dialog.getByLabel("Name", { exact: true }).press("Tab");
  assert.equal(await dialog.getByLabel("Name", { exact: true }).inputValue(), "offline-retry");
  await page.unroute("**/api/look?*");
  await dialog.getByRole("button", { name: "Retry opening project", exact: true }).click();
  await dialog
    .getByRole("status")
    .filter({ hasText: /Draft preview ready|Saved preview ready/ })
    .waitFor({ timeout: 45000 });
  assert.equal(
    await dialog.getByLabel("Name", { exact: true }).inputValue(),
    "offline-retry",
    "retry overwrote offline edits",
  );
  assert.equal(operations.length, 0, "retry wrote an operation");
  assert.equal(
    await dialog.getByLabel("Apply theme to", { exact: true }).inputValue(),
    "welcome",
    "retry used a placeholder Apply target",
  );
  assert.ok(
    await dialog.getByRole("button", { name: "Save as new theme", exact: true }).isEnabled(),
  );
  console.log(
    "PASS transient-error Retry connects without replacing offline edits or writing operations.",
  );
  page.once("dialog", (prompt) => prompt.accept());
  await dialog.getByRole("button", { name: "Close look editor", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  await page.route("**/api/look?*", (route) =>
    route.fulfill({ status: 503, json: { error: "The connection is temporarily unavailable." } }),
  );
  await page.getByRole("button", { name: "Look", exact: true }).click();
  await page.getByRole("button", { name: "Customize", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Look", exact: true })
    .getByLabel("Theme selection target", { exact: true })
    .selectOption("welcome");
  await page
    .getByRole("dialog", { name: "Look", exact: true })
    .getByRole("tab", { name: "Customize", exact: true })
    .click();
  await dialog.getByRole("heading", { name: "Preview unavailable", exact: true }).waitFor();
  await page.unroute("**/api/look?*");
  await dialog.getByRole("button", { name: "Retry opening project", exact: true }).click();
  await dialog
    .getByRole("status")
    .filter({ hasText: /Draft preview ready|Saved preview ready/ })
    .waitFor({ timeout: 45000 });
  assert.equal(await dialog.getByLabel("Name", { exact: true }).inputValue(), "modern");
  assert.equal(await dialog.getByLabel("Apply theme to", { exact: true }).inputValue(), "welcome");
  assert.ok(await dialog.getByRole("button", { name: "Apply look", exact: true }).isDisabled());
  assert.equal(operations.length, 0);
  console.log("PASS unedited Retry opens the saved page look and its target with no dirty draft.");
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
