// End-to-end test of Smithable Studio (M9): on a new CRM, `smithable studio` runs the app's
// preview and the Studio app; a real browser makes the M3-M5 changes in both modes.
// Run after `pnpm build`: `pnpm test:studio`.
import { spawn as spawnChild, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { chromium } from "playwright";
// The MCP SDK is the CLI's dependency.
import { Client } from "../packages/cli/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { StreamableHTTPClientTransport } from "../packages/cli/node_modules/@modelcontextprotocol/sdk/dist/esm/client/streamableHttp.js";
import { failedStep, failureNotes, shownAlerts } from "./failure-notes.mjs";
import { startFakeModel } from "./fake-model.mjs";
import { asNewApp, checkFirstLook } from "./first-look-checks.mjs";
import { listening } from "./gate-ports.mjs";
import { heldRoute } from "./held-route.mjs";
import { saveNotFoundTrace } from "./not-found-trace.mjs";
import { answers, P } from "./patience.mjs";
import { checkPicturePicker } from "./picture-picker-browser.mjs";
import { checkPorts, claimPort } from "./ports.mjs";
import { checkPreviewPages } from "./preview-pages-checks.mjs";
import { checkProjectLookApply } from "./project-look-checks.mjs";
import { receipt } from "./receipt.mjs";
import { checkSmithWalk } from "./smith-walk-checks.mjs";
import { checkStaticStates } from "./static-state-checks.mjs";
import { stopProcessesIn } from "./stop-leftovers.mjs";
import { checkStudioDraft } from "./studio-draft-checks.mjs";
import { write } from "./studio-fixture.mjs";
import {
  checkAppOwnsPhoneSwipe,
  codeModeOn as codeModeOnIn,
  focusReturned,
  livePreview,
  openFormEntry,
  openPreviewAddress,
  openSettings,
  openSmith,
  openStudioGuide,
  toolbarAction,
} from "./studio-form-checks.mjs";
import { checkStudioGuideSpeech } from "./studio-guide-speech-checks.mjs";
import { checkStudioIdea } from "./studio-idea-checks.mjs";
import {
  checkCompactLook,
  checkSelectAndPages,
  checkStudioLayout,
} from "./studio-layout-checks.mjs";
import {
  checkLookToolbarCloseRefusal,
  checkStudioLook,
  checkStudioLookGallery,
  checkStudioLookTimeout,
  closeLookPanel,
} from "./studio-look-checks.mjs";
import { checkStudioLookNavigation } from "./studio-look-navigation-checks.mjs";
import { checkStudioOverlays } from "./studio-overlay-checks.mjs";
import { checkStudioQuestions } from "./studio-question-checks.mjs";
import { checkStudioReading } from "./studio-reading-checks.mjs";
import { checkStudioSpeech } from "./studio-speech-checks.mjs";
import { checkStudioTimers } from "./studio-timer-checks.mjs";
import { checkStudioUsage } from "./studio-usage-checks.mjs";
import { checkStudioValidation } from "./studio-validation-checks.mjs";
import { checkMakingVoiceWelcome } from "./studio-voice-welcome-checks.mjs";
import { checkPublicLook } from "./test-public-look.mjs";
import { checkThemeLab } from "./theme-lab-checks.mjs";
import { siteMissing } from "./walk-guard.mjs";
import { walkRecord } from "./walk-record.mjs";
import { focusOn, wholeInWindow } from "./whole-in-window.mjs";

// A request on a kept-alive connection the server closed as idle at the same moment is reset
// (ECONNRESET) before it is read: under load the client's own idle timer fires late, so it
// reuses a connection the server has just let go. A GET is sent again once; a write goes on a
// connection of its own (write), so it never meets one, and is never sent twice.
const fetch = (url, init) =>
  init?.method && init.method !== "GET"
    ? write(url, { headers: {}, ...init })
    : globalThis.fetch(url, init).catch((error) => {
        const { code } = error?.cause ?? {};
        if (code !== "ECONNRESET" && code !== "UND_ERR_SOCKET") throw error;
        return globalThis.fetch(url, init);
      });

const repo = new URL("..", import.meta.url).pathname;
// A walk on a Studio built before its source changed tests the old Studio (T1777): stop and say so.
{
  // Directories count too: a deleted source file changes its directory's time.
  const src = join(repo, "apps/studio/src");
  const newest = [
    src,
    join(repo, "apps/studio/index.html"),
    ...readdirSync(src, { recursive: true, withFileTypes: true }).map((e) =>
      join(e.parentPath, e.name),
    ),
  ].reduce((t, f) => Math.max(t, statSync(f).mtimeMs), 0);
  const built = join(repo, "apps/studio/dist/index.html");
  if (!existsSync(built) || newest > statSync(built).mtimeMs) {
    console.error(
      "apps/studio/src (or its index.html) is newer than apps/studio/dist: run pnpm build first.",
    );
    process.exit(1);
  }
}
{
  const why = siteMissing(repo);
  if (why) {
    console.error(why);
    process.exit(1);
  }
}
const cli = join(repo, "packages/cli/dist/bin.js");
const root = mkdtempSync(join(tmpdir(), "smithable-studio-"));
const dir = join(root, "crm");
// Another checkout testing at the same time sets its own (TEST_APPS_PORT does the same for test-apps).
const port = Number(process.env.TEST_STUDIO_PORT ?? 4900);
// Studio, its preview, the fake model and the MCP check; +4 is the visual matrix's own app
// (scripts/test-visual.mjs), which the gate runs after this check.
checkPorts("Studio's test (TEST_STUDIO_PORT)", [port, port + 1, port + 2, port + 3, port + 4]);
const base = `http://localhost:${port}`;
const passed = walkRecord("scripts/test-studio.mjs");
let failed = false;

/** A grey PNG of the size given, for the logo. */
function png(width, height) {
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([length, Buffer.from(type), data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8); // 8-bit greyscale
  const rows = Buffer.alloc((width + 1) * height, 0x80);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0; // each row: no filter
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

async function step(name, fn, shotPage = page) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (error) {
    const shot = join(root, "failure.png");
    if (!existsSync(shot)) await shotPage.screenshot({ path: shot }).catch(() => {});
    // Read at once, as an alert may go: what Studio refused is said before the step's own words.
    const alerts = await shownAlerts(shotPage);
    // What Code mode's Problems list said, for a failure the picture alone cannot explain (CI).
    const problems = await shotPage
      .getByRole("list", { name: "Problems" })
      .innerText({ timeout: 1000 * P })
      .catch(() => "");
    // A preview answering Not found: Studio's log, the dev server's answer, the route tree and
    // the load are saved beside the picture (T2928).
    const traced = await saveNotFoundTrace({
      page: shotPage,
      studio: base,
      appDir: dir,
      into: root,
    }).catch(() => []);
    // A notice's folded text, and a preview that is not up: what its server and its log say.
    const notes = await failureNotes(shotPage, base);
    const after = [`see ${shot}`];
    if (traced.length) after.push(`Not found trace: ${traced.join(", ")}`);
    if (problems) after.push(`Problems: ${problems.replace(/\n+/g, " | ")}`);
    console.log(failedStep(name, error, { alerts, after, notes }));
    failed = true;
    throw error;
  }
}

// The administrator is given, not taken from the machine's Git user: CI's is ci@example.com, and
// an administrator nobody can mail is a problem the auth file's check reports (as it should).
const created = spawnSync("node", [cli, "new", dir, "--admin", "studio-test@smithable.ai"], {
  encoding: "utf8",
});
if (created.status !== 0) throw new Error(created.stdout + created.stderr);
// A project plugin with a section of its own: the engine in the tab must load it, or it
// reports the section as unknown and the app cannot be described.
mkdirSync(join(dir, "smithable/plugins/greeting"), { recursive: true });
writeFileSync(
  join(dir, "smithable/plugins/greeting/plugin.mjs"),
  `export default {
  key: "greeting",
  description: "A greeting.",
  schema: { type: "string" },
  expand() { return {}; },
};
`,
);
writeFileSync(join(dir, "smithable.context.yml"), "smithableContext: 0.1\nplugins: [greeting]\n");
appendFileSync(join(dir, "smithable.yml"), "\ngreeting: Hello\n");
// A project's own theme, which the Look tab shows as a card beside the built-in ones.
mkdirSync(join(dir, "themes"), { recursive: true });
writeFileSync(
  join(dir, "themes/forest.yml"),
  'smithableTheme: 0.1\nname: forest\nfont: Nunito Sans\nradius: 12px\nshadow: soft\nlight:\n  primary: "#2f6b3a"\n  background: "#f6f8f4"\n  foreground: "#1f2a1f"\ndark:\n  primary: "#8fd19a"\n  background: "#141a14"\n  foreground: "#e6ece4"\n',
);
// Left by a hosted workspace whose description could not be used: shown once.
mkdirSync(join(dir, "data/.smithable"), { recursive: true });
writeFileSync(
  join(dir, "data/.smithable/notice.txt"),
  "The description could not be used this time.\n",
);
// The project has a history from smithable new (cloud #348): the setup's own edits are committed,
// as a developer commits theirs, so Studio's first change is not refused for them.
spawnSync("git", ["add", "-A"], { cwd: dir });
spawnSync(
  "git",
  [
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@smithable.invalid",
    "commit",
    "-q",
    "-m",
    "test: the project's setup",
  ],
  { cwd: dir },
);
/**
 * Every detached child's process group (Studio, the waiting runs, the theme lab), stopped when
 * this check ends however it ends: an uncaught error left Studio and its preview on the gate's
 * ports, and the next gate failed on them (T1317). Groups already stopped are passed over.
 */
const groups = new Set();
const spawn = (...args) => {
  const child = spawnChild(...args);
  if (args.at(-1)?.detached && child.pid) groups.add(child.pid);
  return child;
};
process.on("exit", () => {
  for (const pid of groups)
    try {
      process.kill(-pid);
    } catch {}
  // Studio's preview runs in a group of its own: whatever still works in this walk's folder is
  // stopped too, so a failed walk never leaves it on the gate's port (T2002).
  stopProcessesIn(root);
});
for (const [signal, code] of [
  ["SIGHUP", 129],
  ["SIGINT", 130],
  ["SIGTERM", 143],
])
  process.on(signal, () => process.exit(code));
// A stand-in model, so describing a change works without a real one.
const model = await startFakeModel();
// A server left on Studio's port or its preview's (an app from another run) would be walked in
// Studio's place, after half an hour of waits (T4417): said at once instead.
for (const [at, what] of [
  [port, "Studio"],
  [port + 1, "Studio's preview"],
])
  await claimPort(at, what, 0);
const server = spawn("node", [cli, "studio", dir, "--port", String(port)], {
  detached: true,
  env: {
    ...process.env,
    SMITHABLE_LOCAL_MODEL: "fake-model",
    SMITHABLE_LOCAL_URL: model.url,
    // The person's own report choice stays out of the test: Studio offers a report.
    XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), "smithable-studio-config-")),
  },
});
const browser = await chromium.launch();
// Wide enough that the preview, beside No code and Smith, shows lists as tables.
const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
/**
 * The browser for checks of what comes after the first-look picker: their pages count it as seen
 * (it shows once per browser, kept in localStorage, first-look.ts), as a returning person's do.
 * The picker's own checks (checkFirstLook, the guide's first visit) use `browser` itself.
 */
const seenContext = async (options, source = browser) => {
  const context = await source.newContext(options);
  await context.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return String(key).startsWith("lookPickerSeen:") ? "1" : get.call(this, key);
    };
  });
  return context;
};
const lookSeen = new Proxy(browser, {
  get(target, key) {
    if (key === "newContext") return seenContext;
    if (key === "newPage")
      return async (options) => {
        const context = await seenContext(options);
        const opened = await context.newPage();
        opened.on("close", () => context.close().catch(() => {}));
        return opened;
      };
    const value = Reflect.get(target, key);
    return typeof value === "function" ? value.bind(target) : value;
  },
});
// The test's layout keeps Changes under Smith (closed by default since ask-flows.md §8): an
// arrangement kept in the browser, as a person's would be. Only when none is kept yet.
await page.addInitScript(() => {
  try {
    if (!localStorage.getItem("smithable:windows"))
      localStorage.setItem(
        "smithable:windows",
        JSON.stringify({
          layout: "two",
          slots: ["smith+changes", "preview", "manual"],
          manual: "nocode",
        }),
      );
    if (!localStorage.getItem("smithable:phone"))
      localStorage.setItem(
        "smithable:phone",
        JSON.stringify({ code: true, changesUnderSmith: true }),
      );
  } catch {}
});
try {
  await checkStaticStates(browser);
  await checkPublicLook(browser);
  for (let i = 0; i < 120 * P; i++) {
    try {
      if ((await fetch(`http://localhost:${port + 1}/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  const preview = page.frameLocator('iframe[title="App preview"]');
  const status = page.getByRole("status");
  // The Changes window, with Smith above it in the third place (the test's layout).
  const trace = page.getByRole("list", { name: "Change trace" });
  const last = trace;
  const changeCount = async () => (await (await fetch(`${base}/api/project`)).json()).trace.length;
  // A change made through Studio's own operation route, as MCP and Smith make theirs: Studio
  // shows it at once.
  const op = async (name, args) => {
    const answer = await (
      await fetch(`${base}/api/op`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-smithable": "1" },
        body: JSON.stringify({ name, args }),
      })
    ).json();
    if (!answer.ok) throw new Error(`${name}: ${answer.output}`);
  };
  /**
   * The mark for "the preview was not started again" (T5235): Studio is asked to start it once, by
   * the road its page takes for a page without its stylesheet, and the log's lines about starts come
   * back once that start is done. Each start says itself that the preview answers, also one that
   * another overtook, and the warm-up ends seconds after that: a start that should not have been,
   * a late one too, is a line more. `since` cuts the log to what the check is about.
   */
  const UNSTYLED = "The preview's page came without its stylesheet";
  const startsWithOneMore = async (studio, since = (lines) => lines) => {
    const asked = await fetch(`${studio}/api/preview/restart`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: JSON.stringify({ why: "unstyled" }),
    });
    if (!asked.ok) throw new Error(`starting the preview again answered ${asked.status}`);
    for (const deadline = Date.now() + 120000 * P; ; ) {
      const lines = since(await (await fetch(`${studio}/api/logs`)).json());
      const own = lines.slice(lines.findLastIndex((l) => l.startsWith(UNSTYLED)));
      const up = own.findIndex((l) => l.startsWith("The preview answers"));
      if (up > 0 && own.slice(up).some((l) => l.startsWith("The preview is warmed up")))
        return lines.filter((l) => /The preview (answers|stopped|has not answered)/.test(l));
      if (Date.now() > deadline)
        throw new Error(`the preview started for the check did not come up: ${own.join(" | ")}`);
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  // Undoes the newest change. A refusal answers 200 with ok false and why: said here, not lost.
  const undoNewest = async (undoConfirmation) => {
    const res = await fetch(`${base}/api/undo`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: JSON.stringify({ undoConfirmation }),
    });
    const answer = await res.json().catch(() => ({}));
    // A field that may be published asks first: its values there go at the next publish.
    if (answer.needsConfirm && !undoConfirmation && answer.undoPreview)
      return undoNewest(answer.undoPreview.confirmation);
    if (!res.ok || !answer.ok)
      throw new Error(`undo answered ${res.status}: ${answer.output ?? JSON.stringify(answer)}`);
  };
  // A change made through the API does not tell the preview to expect a reload, as one made in
  // Studio does: the walk listens to the daemon's "changed" events from before its changes, and
  // opens the preview only once one names the commit the project is at now (on a slower runner
  // the rebuild ends later; an earlier change's late event or merged events count for nothing; T2650).
  const watchChanges = () =>
    page.evaluate(
      (wait) =>
        new Promise((resolve, reject) => {
          const source = new EventSource("/api/events");
          window.__walkChanges = { source, changes: [] };
          source.addEventListener("changed", (event) =>
            window.__walkChanges.changes.push(JSON.parse(event.data).change),
          );
          const late = setTimeout(() => {
            source.close();
            reject(new Error("the events stream did not open"));
          }, wait);
          source.addEventListener(
            "open",
            () => {
              clearTimeout(late);
              resolve(undefined);
            },
            { once: true },
          );
        }),
      30000 * P,
    );
  const changesReached = async () => {
    const at = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
    }).stdout.trim();
    try {
      await page.waitForFunction((head) => window.__walkChanges.changes.includes(head), at, {
        timeout: 60000 * P,
      });
    } finally {
      const seen = await page.evaluate(() => {
        window.__walkChanges.source.close();
        return window.__walkChanges.changes;
      });
      if (!seen.includes(at))
        console.error(`changed events named ${JSON.stringify(seen)}, not ${at}`);
    }
  };
  const openSuggestedTopics = async (scope) => {
    const summary = scope.getByText("Suggested topics", { exact: true });
    await summary.waitFor();
    if (!(await summary.evaluate((element) => element.parentElement.open))) await summary.click();
    return scope.getByRole("group", { name: "Ready prompts" });
  };
  // No code's sub views.
  const sub = (name) => page.getByRole("tab", { name, exact: true }).click();
  // Behavior's form: an area of the spec (models, pages…) and an entry in it, opened.
  const area = async (key) => {
    const found = page
      .getByRole("region", { name: "What the app does" })
      .locator(`details[data-key="${key}"]`)
      .first();
    if (!(await found.evaluate((d) => d.open))) await found.locator("summary").first().click();
    return found;
  };
  const entry = (scope, name) => openFormEntry(scope, name);
  // Code mode is a switch in All settings, off at first (T2072); the steps that use Code turn it on.
  const codeModeOn = () => codeModeOnIn(page);
  // No code and Code are the two views in All settings once Code mode is on.
  const firstWindow = async (value) => {
    await codeModeOn();
    await page
      .getByRole("tab", { name: value === "code" ? "Code" : "No code", exact: true })
      .click();
  };
  const openPreview = async (path) => {
    // A change from the step before reloads the preview a few seconds after it went through:
    // until the new frame is up it is updating (aria-busy), and a page opened now would be
    // replaced under us.
    await page
      .locator('section[aria-busy="true"]', { has: page.getByRole("heading", { name: "Preview" }) })
      .waitFor({ state: "detached", timeout: 60000 * P });
    const address = await openPreviewAddress(page);
    await address.fill(path);
    await address.press("Enter");
    // Enter makes a new frame; until it has loaded the page, select mode sent would reach the old
    // one (marking it, so a test sees the mark) and a click would land on the new one, unmarked.
    // The old frame, on the same page, may be found in the moment before it is removed: then the
    // next one is waited for.
    const deadline = Date.now() + 60000 * P;
    for (;;) {
      const frame = page.frames().find((f) => {
        if (f === page.mainFrame() || f.isDetached()) return false;
        const url = new URL(f.url(), base);
        return url.pathname + url.search === path;
      });
      if (
        frame &&
        (await frame.waitForLoadState("load").then(
          () => true,
          () => false,
        ))
      )
        break;
      if (Date.now() > deadline) throw new Error(`the preview did not open ${path}`);
      await page.waitForTimeout(100);
    }
  };

  // A click in select mode that a reload of the preview cannot lose.
  const pick = async (target, position, timeout) => {
    const select = page.getByRole("button", { name: "Select", exact: true });
    if ((await select.getAttribute("aria-pressed")) !== "true") await select.click();
    await livePreview(page)
      .locator("html[data-sm-selecting]")
      .waitFor({ state: "attached", timeout });
    // After a change the preview reloads, and a click on the outgoing page selects nothing
    // (T1767): the clicked page is marked, and only a new page gets a second click.
    await livePreview(page)
      .locator("html")
      .evaluate((html) => html.setAttribute("data-sm-clicked", ""));
    await target.click({ position, timeout });
    // The selection mark sits on the target, on a box around it, or on a part inside it (a
    // menu link's item).
    const picked = () =>
      target
        .evaluate(
          (el) => !!(el.closest("[data-sm-selected]") ?? el.querySelector("[data-sm-selected]")),
          undefined,
          { timeout: 2000 },
        )
        .catch(() => false);
    const fresh = livePreview(page).locator("html[data-sm-selecting]:not([data-sm-clicked])");
    const until = async (ms, orReloaded) => {
      for (const end = Date.now() + ms; Date.now() < end; ) {
        if (await picked()) return "picked";
        if (orReloaded && (await fresh.count())) return "reloaded";
        await new Promise((r) => setTimeout(r, 250));
      }
      return "nothing";
    };
    if ((await until(5000, false)) === "picked") return;
    const next = await until(60000 * P, true);
    if (next === "nothing")
      throw new Error("a click selected nothing, and the preview did not reload");
    if (next === "picked" || (await picked())) return;
    await target.click({ position, timeout });
    if ((await until(60000 * P, false)) !== "picked")
      throw new Error("a click on the reloaded preview selected nothing either");
  };

  console.log("No code");
  await step(
    "Studio docks Smith by default and preserves his thread, hint timing and the settings toggle",
    async () => {
      await page.goto(`${base}/?guide=off`);
      const docked = page.getByRole("heading", { name: "Ask Smith", exact: true });
      const panel = page.getByRole("complementary", { name: "Smith", exact: true });
      await docked.waitFor();
      await page.locator("iframe[title='App preview']").waitFor();
      const face = await openSmith(page);
      if (await face.isVisible()) throw new Error("Smith's badge remains visible while open");
      const hint = page.getByRole("button", {
        name: "Tap or click Smith to bring him back.",
        exact: true,
      });
      await openSuggestedTopics(page);
      await page.getByRole("button", { name: "Close Smith", exact: true }).click();
      await docked.waitFor({ state: "hidden" });
      await hint.waitFor();
      await hint.hover();
      await page.waitForTimeout(6200);
      if (!(await hint.isVisible())) throw new Error("the hint faded while hovered");
      await hint.click();
      await hint.waitFor({ state: "detached" });
      await focusReturned(face, "dismissing the hint lost focus");
      await face.click();
      await docked.waitFor();
      if (!(await page.getByRole("group", { name: "Ready prompts" }).isVisible()))
        throw new Error("hiding docked Smith reset his thread controls");
      await page.getByRole("button", { name: "Close Smith", exact: true }).click();
      await docked.waitFor({ state: "hidden" });
      if (await hint.isVisible()) throw new Error("the first-hide hint was shown twice");

      await (await toolbarAction(page, "Help")).click();
      await page.getByRole("button", { name: "Show hints again", exact: true }).click();
      await face.click();
      await docked.waitFor();
      await page.getByRole("button", { name: "Close Smith", exact: true }).click();
      await hint.waitFor();
      await hint.waitFor({ state: "detached", timeout: 12000 });
      await face.click();
      await docked.waitFor();
      await page.getByText("Suggested topics", { exact: true }).click();
      const undock = page.getByRole("button", { name: "Undock Smith", exact: true });
      await undock.click();
      await panel.waitFor();
      await panel.getByRole("button", { name: "Dock", exact: true }).click();
      await docked.waitFor();
      if (await page.locator("[data-workspace-controls]").count())
        throw new Error("the removed second toolbar row is present");
      if (await page.getByRole("tab", { name: "Behavior", exact: true }).count())
        throw new Error("No code shows before All settings opens it");
      await openSettings(page);
      await page.getByRole("tab", { name: "Behavior", selected: true }).waitFor();
      // Without Code mode: no No code/Code picker and no file names (T2072).
      if (await page.getByRole("tab", { name: "Code", exact: true }).count())
        throw new Error("the Code tab shows with Code mode off");
      if (await page.getByText("smithable.yml").count())
        throw new Error("a file name shows with Code mode off");
      await codeModeOn();
      await page.getByRole("tab", { name: "No code", exact: true, selected: true }).waitFor();
      // The areas of the spec are closed at first.
      const models = page.locator('details[data-key="models"]');
      if ((await models.getAttribute("open")) !== null) throw new Error("the models area is open");
      // A new app has no repository until its first change: its changes are none, not Git's
      // refusal.
      const { trace: made } = await (await fetch(`${base}/api/project`)).json();
      if (made.length) throw new Error(`a new app has changes: ${JSON.stringify(made[0])}`);
    },
  );
  await step("The toolbar names its three icons and opens the Outbox", async () => {
    const header = page.locator("header");
    for (const name of ["Undo", "Redo", "Outbox"]) {
      const button = header.getByRole("button", { name, exact: true });
      if (
        (await button.getAttribute("title")) !== name ||
        (await button.locator("svg").count()) !== 1
      )
        throw new Error(`${name} is not a named icon with a tooltip`);
    }
    await header.getByRole("button", { name: "Outbox", exact: true }).click();
    const outbox = page.getByRole("dialog", { name: "Outbox" });
    await outbox.getByRole("button", { name: "Close", exact: true }).click();
    await outbox.waitFor({ state: "hidden" });
  });
  await step("Edit look shares the current preview and keeps drafts read-only", async () => {
    // Start on the signed-in overview, then navigate the app while a different address is typed.
    await preview
      .locator('body[data-page="start"][data-hydrated=true]')
      .waitFor({ timeout: 90000 * P });
    const address = await openPreviewAddress(page);
    await address.fill("/customers");
    const iframe = await page.locator('iframe[title="App preview"]').elementHandle();
    const frame = await iframe.contentFrame();
    await frame.goto(new URL("/orders", frame.url()).href);
    await page.locator('[data-preview-page][data-preview-current="/orders"]').waitFor();
    if ((await address.inputValue()) !== "/customers")
      throw new Error("the preview's navigation replaced the typed address");
    await address.press("Enter");
    await preview
      .locator('body[data-page="customers"][data-hydrated=true]')
      .waitFor({ timeout: 90000 * P });
    await checkStudioLook(page, dir);
    await checkStudioLookTimeout(page, dir);
    await checkStudioLookGallery(page, dir);
  });
  await step(
    "Preview-first toolbar keeps the page and its draft while opening Help and Smith",
    async () => {
      await openPreview("/customers/new");
      const pageName = page.locator("[data-preview-page]");
      const address = page.getByRole("combobox", { name: "Preview address", exact: true });
      if (await address.isVisible()) throw new Error("the path should be hidden");
      await pageName.press("Enter");
      await address.fill("https://example.invalid/");
      await address.press("Enter");
      await page
        .getByText("Write an address in this app, such as /orders.", { exact: true })
        .waitFor();
      if ((await pageName.getAttribute("data-preview-current")) !== "/customers/new")
        throw new Error("the invalid address replaced the draft's page");
      await address.press("Escape");
      await focusReturned(pageName, "Escape did not return focus to the page name");
      const draft = preview.locator('[data-sm-concept="field:Customer.name"]').getByRole("textbox");
      await draft.fill("Unsubmitted customer");
      const help = page.getByRole("button", { name: "Help", exact: true });
      await help.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Help", exact: true });
      await dialog.getByRole("button", { name: "Close", exact: true }).press("Enter");
      await focusReturned(help, "Help did not return focus");
      const smith = page.getByRole("button", { name: "Smith", exact: true });
      await page.getByRole("button", { name: "Close Smith", exact: true }).press("Enter");
      await focusReturned(smith, "Smith did not return focus");
      await smith.press("Enter");
      await page.getByRole("button", { name: "Close Smith", exact: true }).waitFor();
      if ((await draft.inputValue()) !== "Unsubmitted customer")
        throw new Error("the preview lost the unsubmitted form");
      const encodedPath = "/customers?label=two%20words&kind=member#results";
      const encodedAddress = await openPreviewAddress(page);
      await encodedAddress.fill(encodedPath);
      await encodedAddress.press("Enter");
      await page.locator(`iframe[title="App preview"][src$="${encodedPath}"]`).waitFor();
      await openPreview("/customers");
    },
  );
  await step("a notice left for Studio is shown once, then gone", async () => {
    const alert = page.getByRole("alert").filter({ hasText: "The description could not be used" });
    await alert.waitFor();
    await alert.getByRole("button", { name: "Dismiss" }).click();
    if (existsSync(join(dir, "data/.smithable/notice.txt")))
      throw new Error("the notice file is still there");
    await page.reload();
    await page.getByRole("tab", { name: "Behavior" }).waitFor();
    if (await alert.count()) throw new Error("the notice came back");
  });
  await step(
    "the three windows (Smith with Changes under him, the preview, No code) are kept after a reload",
    async () => {
      await page.reload();
      await page.getByRole("heading", { name: "Ask Smith", exact: true }).waitFor();
      await page.getByRole("tab", { name: "Behavior" }).waitFor();
      await page.getByText("No changes yet.").waitFor();
    },
  );
  // Start the guide only after dismissing the fixture's error. Its demonstration makes real
  // changes and undoes them, so the initial empty-history assertion must also come first.
  await checkStudioOverlays(lookSeen, base);
  await checkStudioLayout(lookSeen, base);
  await checkSelectAndPages(lookSeen, base);
  await checkCompactLook(lookSeen, base);
  await checkStudioLookNavigation(lookSeen, base);
  await checkStudioSpeech(lookSeen, base);
  // It passes the first-look picker itself, as a new browser meets it.
  await checkStudioGuideSpeech(browser, base);
  await checkStudioDraft(lookSeen, base);
  await checkStudioTimers(lookSeen, base, root);
  await checkStudioValidation(lookSeen, base);
  await checkStudioQuestions(lookSeen, base);
  await checkStudioUsage(lookSeen, base);
  await step(
    "the preview shows the app as a phone or a tablet would, and keeps that choice after a reload",
    async () => {
      const frame = page.locator('iframe[title="App preview"]');
      const width = async () => (await frame.boundingBox())?.width ?? 0;
      const pick = async (name) => {
        await openPreviewAddress(page);
        await page
          .getByRole("group", { name: "Preview width" })
          .getByRole("button", { name })
          .click();
        await page.getByRole("combobox", { name: "Preview address", exact: true }).press("Escape");
      };
      const full = await width();
      await pick("Phone");
      if ((await width()) > 392) throw new Error(`the phone width is ${await width()} px`);
      await page.reload();
      await frame.waitFor();
      if ((await width()) > 392) throw new Error("the phone width was not kept after a reload");
      await pick("Desktop");
      if (Math.abs((await width()) - full) > 2)
        throw new Error("Desktop did not give the pane back");
    },
  );
  const reviewDialog = page.getByRole("dialog", { name: "Review", exact: true });
  const openReview = async (tab = "Items") => {
    await page.locator("[data-review-launch]").click();
    if (tab !== "Items") await reviewDialog.getByRole("tab", { name: tab, exact: true }).click();
    return reviewDialog;
  };
  await step(
    "the toolbar separates Review and Publish, and Help links to the documentation",
    async () => {
      const header = page.locator("[data-studio-header]");
      await header.getByRole("button", { name: "Help", exact: true }).click();
      const help = page.getByRole("dialog", { name: "Help", exact: true });
      const docs = help.getByRole("link", { name: "Studio documentation", exact: true });
      if ((await docs.getAttribute("href")) !== "https://docs.smithable.ai/start.html")
        throw new Error("Help does not lead to the start page");
      await help.getByRole("button", { name: "Close", exact: true }).click();
      await help.waitFor({ state: "detached" });
      const review = await openReview();
      await review.getByRole("heading", { name: "Review", exact: true }).waitFor();
      await review.getByRole("button", { name: "Close Review", exact: true }).click();
      await review.waitFor({ state: "detached" });
    },
  );
  await step(
    "Leave feedback opens from the header and from Smith, each part shown before it is ticked (A 242)",
    async () => {
      await (await toolbarAction(page, "Leave feedback")).click();
      let dialog = page.getByRole("dialog", { name: "Leave feedback" });
      await dialog.getByRole("checkbox", { name: "My app's description" }).waitFor();
      if (await dialog.getByRole("checkbox", { name: "My app's description" }).isChecked())
        throw new Error("a part was ticked before the person ticked it");
      await dialog.getByText("anyone can read").waitFor();
      await dialog.getByRole("textbox", { name: "Your feedback", exact: true }).fill("   ");
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "detached" });
      const box = page.getByLabel("Describe a change, or ask a question");
      await box.fill("feedback: the list is slow");
      await box.press("Enter");
      dialog = page.getByRole("dialog", { name: "Leave feedback" });
      if (
        (await dialog.getByRole("textbox", { name: "Your feedback" }).inputValue()) !==
        "the list is slow"
      )
        throw new Error("Smith did not start the feedback with the words said");
      const draft = dialog.getByRole("textbox", { name: "Your feedback", exact: true });
      const close = dialog.getByRole("button", { name: "Close feedback", exact: true });
      const discard = page.getByRole("dialog", { name: "Discard feedback?", exact: true });
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await box.fill("feedback: the list is slow");
      await box.press("Enter");
      await draft.fill("the list is very slow");
      const response = Promise.withResolvers();
      let sends = 0;
      const mockFeedback = heldRoute(async (route) => {
        if (route.request().method() === "GET") return route.fallback();
        sends++;
        await response.promise;
        return route.fulfill({ json: { ok: false, message: "Synthetic feedback send failure" } });
      });
      await page.route("**/api/feedback", mockFeedback);
      try {
        await dialog.getByRole("button", { name: "Open the issue", exact: true }).click();
        await dialog.getByText("Finishing the feedback request…", { exact: true }).waitFor();
        for (let attempt = 0; attempt < 4; attempt++) {
          await page.keyboard.press("Escape");
          if (!(await dialog.isVisible()) || (await discard.isVisible()))
            throw new Error("Escape dismissed a pending feedback request");
        }
        response.resolve();
        await dialog.getByText("Synthetic feedback send failure", { exact: true }).waitFor();
        if (sends !== 1) throw new Error("Feedback dispatched more than once");
      } finally {
        response.resolve();
        await mockFeedback.remove(page, "**/api/feedback");
      }
      await close.click();
      for (let attempt = 0; attempt < 3; attempt++) {
        await discard.waitFor();
        await page.keyboard.press("Escape");
        await discard.waitFor({ state: "hidden" });
        if (attempt < 2) await page.keyboard.press("Escape");
      }
      if ((await draft.inputValue()) !== "the list is very slow")
        throw new Error("escaping the discard prompt lost the feedback draft");
      await page.keyboard.press("Escape");
      await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
    },
  );
  await step(
    "Smith's plan has Report this: with nothing ticked it holds Smithable's words alone, and unused it sends nothing (honest-plan.md §5)",
    async () => {
      const sent = [];
      const watch = heldRoute(async (route) => {
        if (route.request().method() === "GET") return route.fallback();
        // The host's own answer is read, and kept from opening an issue.
        const answer = await (await route.fetch()).json();
        sent.push(answer);
        return route.fulfill({ json: { ok: false, message: "Held by the walk" } });
      });
      await page.route("**/api/smith-report**", watch);
      try {
        const box = page.getByLabel("Describe a change, or ask a question");
        await box.fill("add a nestbox to customers and a route between the zebrafinches");
        await box.press("Enter");
        const proposal = page.getByRole("region", { name: "Proposal", exact: true });
        await proposal.getByText("I can't do this part").waitFor();
        const open = proposal.getByRole("button", { name: "Report this", exact: true });
        const dialog = page.getByRole("dialog", { name: "Report this", exact: true });
        await open.click();
        await dialog.locator("[data-always]").waitFor();
        for (const one of await dialog.getByRole("checkbox").all())
          if (await one.isChecked()) throw new Error("a part was ticked before the person did");
        if (!(await dialog.getByRole("radio", { name: "Something is missing" }).isChecked()))
          throw new Error("a plan's report does not start as something missing");
        await dialog.getByText("anyone can read").waitFor();
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await dialog.waitFor({ state: "detached" });
        if (sent.length) throw new Error("a report left without Send");
        await open.click();
        const always = await dialog.locator("[data-always]").innerText();
        await dialog.getByRole("button", { name: "Open the issue", exact: true }).click();
        await dialog.getByText("Held by the walk", { exact: true }).waitFor();
        const url = new URL(sent[0]?.url ?? "about:blank");
        const text = `${url.searchParams.get("title")}\n${url.searchParams.get("body")}`;
        if (sent.length !== 1 || !text.includes(always))
          throw new Error(`what was sent is not what was shown: ${text}`);
        if (/zebrafinch|nestbox|customer/i.test(text))
          throw new Error(`a report with nothing ticked holds the person's words: ${text}`);
        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
        await dialog.waitFor({ state: "detached" });
        await proposal.getByRole("button", { name: "Leave it", exact: true }).click();
        await proposal.waitFor({ state: "detached" });
      } finally {
        await watch.remove(page, "**/api/smith-report**");
      }
    },
  );
  await step(
    "the app in words is its own tab: sections folded with icons, the first open; a line opens its part in No code, or in Code when chosen; Behavior no longer shows it",
    async () => {
      if (await page.getByRole("region", { name: "The app in words" }).count())
        throw new Error("Behavior still shows the summary");
      await codeModeOn();
      const tabs = page.locator("[data-subtabs]");
      await openReview("Summary");
      const summary = page.getByRole("region", { name: "Summary", exact: true });
      const toggles = summary.locator("button[aria-expanded]");
      if ((await toggles.first().getAttribute("aria-expanded")) !== "true")
        throw new Error("the first section is not open");
      if ((await toggles.nth(1).getAttribute("aria-expanded")) !== "false")
        throw new Error("the other sections are not folded");
      if ((await summary.locator("svg").count()) < (await toggles.count()))
        throw new Error("a section has no icon");
      // The customers' email (the first kind of record that has one), in No code.
      const unfold = summary.getByRole("button", { name: /^Unfold Customer/ }).first();
      await unfold.press("Enter");
      const email = summary
        .getByRole("button", { name: "an email (no two the same)", exact: true })
        .first();
      await email.click();
      await page
        .getByRole("region", { name: "What the app does" })
        .locator(`details[open][data-path$='"email"]']`)
        .first()
        .waitFor();
      // Kept while Studio is open: the section unfolded before is unfolded again.
      await openReview("Summary");
      await summary
        .getByRole("button", { name: /^Fold Customer/ })
        .first()
        .waitFor();
      // The same line in Code.
      await summary.getByRole("button", { name: "Open links in Code" }).click();
      await email.click();
      await page.getByRole("region", { name: "Code", exact: true }).waitFor();
      await tabs.getByRole("tab", { name: "Code", selected: true }).waitFor();
      // Back to No code for the steps after, its setting too.
      await openReview("Summary");
      await summary.getByRole("button", { name: "Open links in No code" }).click();
      await reviewDialog.getByRole("button", { name: "Close Review", exact: true }).click();
      await tabs.getByRole("tab", { name: "No code", exact: true }).click();
      await page.getByRole("tab", { name: "Behavior" }).waitFor();
    },
  );
  await step(
    "All settings opens and closes the right pane, with Code and No code inside",
    async () => {
      await openSettings(page);
      await firstWindow("code");
      const code = page.getByRole("region", { name: "Code", exact: true });
      await code.getByLabel("File", { exact: true }).waitFor();
      await (await toolbarAction(page, "All settings")).click();
      await code.waitFor({ state: "detached" });
      await openSettings(page);
      await page.getByRole("tab", { name: "Behavior", exact: true }).waitFor();
    },
  );
  await step(
    "the preview's arrow hides the window beside it for a while, and brings it back",
    async () => {
      await page.getByRole("button", { name: "Hide the window on the left" }).click();
      await page
        .getByRole("heading", { name: "Ask Smith", exact: true })
        .waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Show the window on the left" }).click();
      await page.getByRole("heading", { name: "Ask Smith", exact: true }).waitFor();
    },
  );
  await step("a note in Code applies its advice with Apply, and undo takes it back", async () => {
    // The CRM took its own advice (filters on its orders): take them away for the note to show.
    await op("setFilters", { page: "orders", fields: [] });
    await firstWindow("code");
    const notes = page.getByRole("list", { name: "Worth considering" });
    const orders = notes.getByRole("listitem").filter({ hasText: "orders lists orders" });
    await orders.getByRole("button", { name: "Apply" }).click({ timeout: 60000 * P });
    await orders.waitFor({ state: "detached", timeout: 30000 * P });
    const spec = () => readFileSync(join(dir, "smithable.yml"), "utf8");
    if (!/ {2}orders:\n(?: {4}.*\n)*? {4}filters: \[status, shippingMethod\]/.test(spec()))
      throw new Error("the orders page has no filters after Apply");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await orders.waitFor({ timeout: 30000 * P });
    if (/ {4}filters: \[status, shippingMethod\]/.test(spec()))
      throw new Error("undo left the filters");
    await op("setFilters", { page: "orders", fields: ["status"] });
    await firstWindow("nocode");
  });
  const noticePage = await lookSeen.newPage();
  try {
    await step(
      "the preview says its records are samples, until dismissed",
      async () => {
        // The notice expires by itself. Check dismissal on a fresh visit, before its timer ends.
        await noticePage.goto(`${base}/?guide=off`);
        const note = noticePage
          .getByRole("note")
          .filter({ hasText: "Your published app starts empty" });
        await note.waitFor();
        await note.getByRole("button", { name: "Dismiss", exact: true }).click();
        await note.waitFor({ state: "detached" });
        await noticePage.reload();
        // After a reload the preview may still be starting, on a busy machine for over half a minute (T2534).
        await noticePage.locator('iframe[title="App preview"]').waitFor({ timeout: 90000 * P });
        if (await note.count()) throw new Error("the samples notice came back");
      },
      noticePage,
    );
  } finally {
    await noticePage.close();
  }
  await step(
    "the preview's address is no form a password manager fills, opens on Enter with no Go button, and its link button is kept",
    async () => {
      const address = await openPreviewAddress(page);
      const field = await address.evaluate((el) => ({
        form: Boolean(el.closest("form")),
        complete: el.getAttribute("autocomplete"),
        ignored: el.hasAttribute("data-1p-ignore") && el.getAttribute("data-lpignore") === "true",
        name: el.getAttribute("name"),
      }));
      if (field.form || field.complete !== "off" || !field.ignored || field.name !== "preview-path")
        throw new Error(JSON.stringify(field));
      if (await page.getByRole("button", { name: "Go", exact: true }).count())
        throw new Error("the Go button is still there");
      const link = page.getByRole("button", { name: "Link the editors to the preview" });
      if ((await link.getAttribute("aria-pressed")) !== "true")
        throw new Error("not linked at first");
      if (!(await link.getAttribute("title"))?.includes("open the page the preview shows"))
        throw new Error(await link.getAttribute("title"));
      if (await page.getByText("Follows preview", { exact: true }).count())
        throw new Error("the words are still there");
      await link.click();
      await page.reload();
      await page.getByRole("heading", { name: "Ask Smith", exact: true }).waitFor();
      await openPreviewAddress(page);
      if ((await link.getAttribute("aria-pressed")) !== "false")
        throw new Error("unlinking was not kept");
      await link.click();
      if ((await link.getAttribute("aria-pressed")) !== "true") throw new Error("not linked again");
      // Who can has no page to follow, so the link is not offered there (T907).
      await page.getByRole("tab", { name: "Who can", exact: true }).click();
      await link.waitFor({ state: "detached", timeout: 5000 * P });
      await page.getByRole("tab", { name: "Behavior", exact: true }).click();
      await openPreviewAddress(page);
      await link.waitFor({ timeout: 5000 * P });
    },
  );
  await step(
    "the sample users' panel opens beside the preview, sensible or trying everything, and says when there are none",
    async () => {
      await (await toolbarAction(page, "Sample users")).click();
      const panel = page.getByRole("dialog", { name: "Sample users" });
      await panel.getByText("No sample users yet").waitFor();
      // Sensible unless said; trying everything is the other way they act (sample-users.md §3a).
      const how = panel.getByRole("combobox", { name: "How they act" });
      if ((await how.inputValue()) !== "sensible") throw new Error(await how.inputValue());
      await how.selectOption("everything");
      await panel.getByRole("button", { name: "Let them run" }).click();
      await panel.getByRole("status").filter({ hasText: "No sample users" }).waitFor();
      // Not modal: the preview's address bar takes a click with the panel open.
      await (await openPreviewAddress(page)).click({ timeout: 5000 });
      await panel.getByRole("button", { name: "Close sample users", exact: true }).click();
      await panel.waitFor({ state: "detached" });
    },
  );
  await step(
    "Sample users protects its draft and pending write through Close and Escape",
    async () => {
      await (await toolbarAction(page, "Sample users")).click();
      const panel = page.getByRole("dialog", { name: "Sample users", exact: true });
      const close = panel.getByRole("button", { name: "Close sample users", exact: true });
      const discard = page.getByRole("dialog", { name: "Discard sample user draft?", exact: true });
      await panel.getByRole("button", { name: "Add a sample user" }).click();
      const name = panel.getByRole("textbox", { name: "Name", exact: true });
      const persona = panel.getByRole("textbox", { name: "Persona", exact: true });
      await name.fill("Draft sample");
      await persona.fill("Checks the welcome page");
      await persona.press("Escape");
      await discard.waitFor();
      await page.keyboard.press("Escape");
      await discard.waitFor({ state: "hidden" });
      if ((await persona.inputValue()) !== "Checks the welcome page")
        throw new Error("Escape from confirmation lost the sample user draft");
      if (!(await persona.evaluate((input) => input === document.activeElement)))
        throw new Error("Escape from confirmation did not restore draft focus");

      const failure = Promise.withResolvers();
      let requests = 0;
      const failAdd = heldRoute(async (route) => {
        if (route.request().postDataJSON().name !== "addSampleUser") return route.continue();
        requests++;
        await failure.promise;
        await route.fulfill({ json: { ok: false, output: "Synthetic refusal" } });
      });
      await page.route("**/api/op", failAdd);
      try {
        await panel.getByRole("button", { name: "Add", exact: true }).click();
        await panel.getByRole("status").filter({ hasText: "Saving sample users" }).waitFor();
        if (!(await close.isDisabled())) throw new Error("Sample users can close during a write");
        await panel.press("Escape");
        if (!(await panel.isVisible()) || (await discard.isVisible()))
          throw new Error("Escape dismissed or interrupted a pending write");
        failure.resolve();
        await panel.getByRole("alert").filter({ hasText: "Synthetic refusal" }).waitFor();
        if (requests !== 1 || (await name.inputValue()) !== "Draft sample")
          throw new Error("A refused write was duplicated or lost the draft");
        await close.click();
        await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
        await panel.waitFor({ state: "detached" });
      } finally {
        failure.resolve();
        await failAdd.remove(page, "**/api/op");
      }
    },
  );
  await step(
    "Follow signs the preview in as a sample user, shows it is on, and the preview says whom it is signed in as",
    async () => {
      await op("addSampleUser", { name: "Maja", role: "sales" });
      await (await toolbarAction(page, "Sample users")).click();
      const panel = page.getByRole("dialog", { name: "Sample users" });
      const follow = panel.getByRole("button", { name: "Follow", exact: true });
      await follow.waitFor({ timeout: 10000 * P });
      await follow.click();
      const following = panel.getByRole("button", { name: "Following", exact: true });
      if ((await following.getAttribute("aria-pressed")) !== "true")
        throw new Error("Following is not pressed");
      await page
        .getByRole("status")
        .filter({ hasText: "Previewing as Maja, sales" })
        .waitFor({ timeout: 10000 * P });
      await panel.getByRole("button", { name: "Close sample users", exact: true }).click();
      await panel.waitFor({ state: "detached" });
      // Studio says so on the click; the preview itself is signed in as her: her name and role
      // beside its Sign out (T1752), in the menu a narrow preview folds away.
      // Opened again until it shows her: a click during the sign-in's redirect is lost with its page.
      const drawer = preview.getByRole("dialog", { name: "Menu", exact: true });
      const her = drawer
        .locator("div", { has: preview.locator('[data-part="sign-out"]') })
        .filter({ hasText: "Maja" })
        .filter({ hasText: "sales" })
        .last();
      for (let tries = 0; ; tries++) {
        try {
          if (!(await drawer.isVisible()))
            await preview
              .getByRole("button", { name: "Open menu", exact: true })
              .first()
              .click({ timeout: 5000 * P });
          await her.waitFor({ timeout: 5000 * P });
          break;
        } catch (error) {
          if (tries >= 5) throw error;
        }
      }
      await drawer.press("Escape");
      await drawer.waitFor({ state: "hidden" });
      // Studio loaded again still knows whom the preview is signed in as (T3805).
      await page.reload();
      await page
        .getByRole("status")
        .filter({ hasText: "Previewing as Maja, sales" })
        .waitFor({ timeout: 60000 * P });
      // The first read after the removal fails; Studio reads again, and the badge still goes (T1752).
      let failed = 0;
      const readAgain = Promise.withResolvers();
      await page.route("**/api/people", (route) => {
        if (!failed++) return route.fulfill({ status: 503, body: "" });
        readAgain.resolve();
        return route.continue();
      });
      // Her session ends with the removal, and a preview that has come to its sign-in page clears the
      // badge before Studio reads again (T5056): the app's answers wait for that second read.
      const ofTheApp = (url) =>
        url.protocol.startsWith("http") && url.origin !== new URL(base).origin;
      await page.route(ofTheApp, async (route) => {
        await readAgain.promise;
        await route.continue().catch(() => {});
      });
      try {
        await op("removeSampleUser", { name: "Maja" });
        // Gone from the sample users, the preview no longer says it is signed in as them.
        await page
          .getByRole("status")
          .filter({ hasText: "Previewing as" })
          .waitFor({ state: "detached", timeout: 15000 * P });
        // The failed read and at least one read after it: the badge went by Studio reading again.
        if (failed < 2)
          throw new Error(`${failed} people reads after the removal; the retry was not seen`);
      } finally {
        readAgain.resolve();
        await page.unroute(ofTheApp);
        await page.unroute("**/api/people");
      }
      // The preview is the owner's again by itself, nobody signed out: an administrator's session,
      // on a page of theirs alone, and nothing says it is anyone else's (T3786).
      let who;
      for (const late = Date.now() + 60000 * P; who?.role !== "admin"; ) {
        if (Date.now() > late)
          throw new Error(`the preview is still signed in as ${JSON.stringify(who)}`);
        await new Promise((r) => setTimeout(r, 500));
        // The page may be leaving as it is asked: asked again.
        who = await preview
          .locator("body")
          .evaluate(
            async () => {
              const user = (await (await fetch("/api/auth/get-session")).json())?.user;
              return user && { name: user.name, role: user.role };
            },
            undefined,
            { timeout: 5000 * P },
          )
          .catch(() => undefined);
      }
      if (who.name === "Maja") throw new Error("the administrator's session is Maja's");
      await openPreview("/team");
      await preview
        .getByRole("heading", { name: "Team", exact: true })
        .waitFor({ timeout: 60000 * P });
      if (await page.getByRole("status").filter({ hasText: "Previewing as" }).count())
        throw new Error("Studio still says Previewing as");
      await openPreview("/");
    },
  );
  await step(
    "the guide is Smith's: each stop a line in his thread with its place lit, once; Guide says it again; Code's tour with Code open; a reload shows nothing",
    async () => {
      // On a page of its own: every other step runs with ?guide=off.
      const fresh = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      try {
        await fresh.addInitScript(() => localStorage.setItem("smithable:smith", "floating"));
        await asNewApp(fresh);
        await fresh.goto(base);
        // A new project: Smith presents it on the overlay, Studio behind it (smith-first.md
        // §12.1), very shortly, in one part (T2347); Skip closes it into his floating panel, then
        // the guide.
        const overlay = fresh.getByRole("dialog", { name: /^Smith presents / });
        await overlay.locator('[data-part="app"]').waitFor({ timeout: 30000 * P });
        if (await overlay.getByRole("group", { name: "Ready prompts" }).count())
          throw new Error("the ready prompts show on the overlay");
        if (await overlay.locator('[data-part="pages"], [data-part="roles"]').count())
          throw new Error("the presentation is not the short one");
        // Nothing to type or say until the app shows: no box, mic or call (T2347).
        if (await overlay.getByRole("textbox").count())
          throw new Error("the box shows on the overlay");
        if (await overlay.getByRole("button", { name: /^(Start call|Mic: )/ }).count())
          throw new Error("the mic or the call shows on the overlay");
        // Nothing behind it takes a click.
        if (!(await fresh.locator("main").evaluate((m) => Boolean(m.closest("[inert]")))))
          throw new Error("Studio behind the overlay is not inert");
        await overlay.getByRole("button", { name: "Skip", exact: true }).click();
        await overlay.waitFor({ state: "detached" });
        // The look picker comes after Smith's overlay (T2465), the guide after it.
        await fresh
          .getByRole("dialog", { name: "Choose a look", exact: true })
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
        await fresh
          .getByRole("complementary", { name: "Smith" })
          .locator('[data-part="app"]')
          .waitFor();
        // Smith's line for the stop, in his thread (smith-first.md §7).
        const card = fresh.locator("[data-guide-card]");
        const highlighted = (stop) =>
          fresh
            .waitForFunction(
              (anchor) => {
                const target = document.querySelector(`[data-guide="${anchor}"]`);
                const ring = document.querySelector(`[data-guide-lit="${anchor}"]`);
                if (!target || !ring) return false;
                const box = target.getBoundingClientRect();
                const lit = ring.getBoundingClientRect();
                return (
                  box.width > 0 &&
                  Math.abs(lit.left - Math.max(box.left - 4, 0)) < 2 &&
                  Math.abs(lit.top - Math.max(box.top - 4, 0)) < 2 &&
                  // All four sides are on top: nothing, Smith's panel included, covers them
                  // (T3974). The frame takes no clicks, so it is let to for the look.
                  [
                    [lit.left + lit.width / 2, lit.top + 1],
                    [lit.left + lit.width / 2, lit.bottom - 1],
                    [lit.left + 1, lit.top + lit.height / 2],
                    [lit.right - 1, lit.top + lit.height / 2],
                  ].every(([x, y]) => {
                    ring.style.pointerEvents = "auto";
                    const top = document.elementFromPoint(x, y);
                    ring.style.pointerEvents = "";
                    // The guide's own card may lie over a side of a place as large as the window.
                    return top === ring || Boolean(top?.closest("[data-guide-card]"));
                  })
                );
              },
              stop,
              { timeout: 5000 * P },
            )
            .catch((error) => {
              throw new Error(`The guide highlight is out of place at "${stop}"`, { cause: error });
            });
        const seen = [];
        for (let i = 0; i < 4; i++) {
          await card.waitFor({ timeout: 20000 * P });
          const at = await card.getAttribute("data-guide-card");
          seen.push(at);
          // Its place is on the screen, and lit.
          if (!(await fresh.locator(`[data-guide="${at}"]`).first().isVisible()))
            throw new Error(`the line for ${at} points at nothing`);
          await fresh.locator(`[data-guide-lit="${at}"]`).waitFor({ state: "attached" });
          const waitForHighlight = () => highlighted(at);
          await waitForHighlight();
          if (at === "changes") {
            // A notice can move the window after it has settled, without a viewport resize.
            const header = fresh.locator("[data-studio-header]");
            await header.evaluate(async (element) => {
              await new Promise((resolve) => setTimeout(resolve, 1100));
              element.style.paddingBottom = "72px";
            });
            try {
              await waitForHighlight();
            } finally {
              await header.evaluate((element) => element.style.removeProperty("padding-bottom"));
            }
            await waitForHighlight();
          }
          if ((await fresh.locator("[data-guide-card]:visible").count()) !== 1)
            throw new Error(`the guide for ${at} is shown more than once`);
          await card.getByRole("button", { name: i === 3 ? "Done" : "Next", exact: true }).click();
          if (at === "change") {
            // One change shown three ways (§12.5): Smith adds a notes field, then it is shown by
            // hand and in the text, and undone at the end.
            const spec = () => readFileSync(join(dir, "smithable.yml"), "utf8");
            const before = spec();
            await card.getByRole("button", { name: "Yes", exact: true }).click();
            // Code mode is off here (the default), so there is no Code step (T2407).
            for (const place of ["shown-smith", "shown-byHand"]) {
              await fresh
                .locator(`[data-guide-lit="${place}"]`)
                .waitFor({ state: "attached", timeout: 30000 * P });
              // Smith says what he did once it is done: the field is there.
              if (place === "shown-smith" && spec() === before)
                throw new Error("Smith said his change before it was made");
              // "Here it is, in the form": the new field is in the preview's view, not below its
              // fold (T1668).
              // The preview may load again after the change, so the frame is looked up on each try.
              if (place === "shown-smith") {
                const body = fresh.frameLocator('iframe[title="App preview"]').locator("body");
                const until = Date.now() + 20000 * P;
                const inView = () =>
                  body
                    .evaluate(
                      () =>
                        [...document.querySelectorAll('[data-sm-concept$=".notes"]')].some((e) => {
                          const r = e.getBoundingClientRect();
                          return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight;
                        }),
                      undefined,
                      { timeout: 2000 },
                    )
                    .catch(() => false);
                while (!(await inView())) {
                  if (Date.now() > until)
                    throw new Error("Smith's new field is not in the preview's view (T1668)");
                  await fresh.waitForTimeout(200);
                }
              }
              await card.getByRole("button", { name: "Next", exact: true }).click();
            }
            await card.getByRole("button", { name: "Undo", exact: true }).waitFor();
            if (await fresh.locator('[data-guide-lit="shown-code"]').count())
              throw new Error("the tour showed the Code step with Code mode off");
            const undoBy = async (button) => {
              const [undo] = await Promise.all([
                fresh.waitForResponse(
                  (response) =>
                    response.url() === `${base}/api/undo` && response.request().method() === "POST",
                  { timeout: 30000 * P },
                ),
                button.click(),
              ]);
              return { undo, result: await undo.json() };
            };
            // The shown field may be published, as any may: its undo says what that would delete.
            const asked = await undoBy(card.getByRole("button", { name: "Undo", exact: true }));
            if (!/the next publish deletes the .* values on /.test(asked.result.summary))
              throw new Error(`Guide Undo did not ask: ${asked.result.output}`);
            if (spec() === before) throw new Error("Undo took the field away before its yes");
            const { undo, result } = await undoBy(
              fresh.getByRole("alert").getByRole("button", { name: "Undo anyway", exact: true }),
            );
            if (!undo.ok() || !result.ok) throw new Error(`Guide Undo failed: ${result.output}`);
            if (spec() !== before) throw new Error("Undo left the shown change's field");
          }
          if (i < 3)
            await fresh.waitForFunction(
              (seen) =>
                document.querySelector("[data-guide-card]")?.getAttribute("data-guide-card") !==
                seen,
              at,
              { timeout: 20000 * P },
            );
        }
        if (seen.join() !== "preview,behavior,change,changes") throw new Error(seen.join());
        await card.waitFor({ state: "detached" });
        // Floating, the tour gives back the screen it found: the preview alone (§12.3).
        await fresh.getByRole("tab", { name: "Code", exact: true }).waitFor({ state: "detached" });
        // With Code open, Guide is Code's own tour (Code mode is a developer's setting).
        await codeModeOnIn(fresh);
        await fresh.getByRole("tab", { name: "Code", exact: true }).click();
        await fresh.getByRole("region", { name: "Code" }).waitFor();
        const tour = () => openStudioGuide(fresh);
        await tour();
        const code = [];
        for (let i = 0; i < 2; i++) {
          await fresh.waitForFunction(
            (seen) => {
              const at = document
                .querySelector("[data-guide-card]")
                ?.getAttribute("data-guide-card");
              return at && at !== seen;
            },
            code.at(-1) ?? "",
            { timeout: 20000 * P },
          );
          const at = await card.getAttribute("data-guide-card");
          code.push(at);
          if (!(await fresh.locator(`[data-guide="${at}"]`).first().isVisible()))
            throw new Error(`the Code line for ${at} points at nothing`);
          await card.getByRole("button", { name: i === 1 ? "Done" : "Next", exact: true }).click();
        }
        if (code.join() !== "files,problems") throw new Error(`Code's tour: ${code.join()}`);
        await card.waitFor({ state: "detached" });
        await tour();
        await card.waitFor();
        if ((await card.getAttribute("data-guide-card")) !== "files")
          throw new Error("Guide with Code open did not start Code's tour");
        // Esc ends it when focus is outside a control. Help returns focus to its button.
        await fresh.evaluate(() => document.activeElement?.blur());
        await fresh.keyboard.press("Escape");
        await card.waitFor({ state: "detached" });
        // Smith's question for the browser, on screen: his panel is opened when it is closed.
        const asked = async (question) => {
          const waiting = fresh
            .locator("[data-studio-header]")
            .getByRole("button", { name: "Smith, a question is waiting", exact: true });
          await question
            .or(waiting)
            .first()
            .waitFor({ timeout: 60000 * P });
          if (!(await question.isVisible())) await waiting.click();
          await question.waitFor();
        };
        await fresh.reload();
        await fresh.getByRole("region", { name: "Code" }).waitFor();
        // After the guide the app's time zone is asked about once in this browser, and the
        // answer is remembered. The question comes when neither the overlay nor the guide is due,
        // and the guide starts once the preview's page is up: with both there, they have not come.
        const zone = fresh.locator('[data-part="time-zone-check"]');
        await fresh
          .frameLocator('iframe[title="App preview"]')
          .locator("body[data-hydrated=true]")
          .waitFor({ timeout: 120000 * P });
        await asked(zone);
        if (await card.count()) throw new Error("the guide came back after a reload");
        if (await fresh.getByRole("dialog", { name: /^Smith presents / }).count())
          throw new Error("the overlay came back after a reload");
        await zone.getByRole("button", { name: /^(Keep|Not now)/ }).click();
        await zone.waitFor({ state: "detached", timeout: 5000 * P });
        // Then who runs the app: the owner's address goes to the administrators.
        const owner = fresh.locator('[data-part="owner-check"]');
        await owner.getByRole("button", { name: "Someone else" }).click();
        await owner.getByLabel("The owner's email address").fill("owner@shop.se");
        await owner.getByRole("button", { name: "Make them the administrator" }).click();
        await owner.waitFor({ state: "detached", timeout: 15000 * P });
        // One question at a time, in order: the starter's made-up firm is asked about only when
        // the two before it are not. The page gets such a firm, so that question must come.
        const withFirm = async (route) => {
          const response = await route.fetch({ maxRetries: 1 });
          const body = await response.json();
          body.files.content = `${body.files.content ?? "smithableContent: 0.1"}\nbusiness: { name: Made-up Firm, email: hello@firm.example }\n`;
          await route.fulfill({ response, json: body });
        };
        await fresh.route("**/api/project", withFirm);
        await fresh.reload();
        const firm = fresh.locator('[data-part="firm-check"]');
        await asked(firm);
        if (await zone.count()) throw new Error("the time zone was asked about again");
        if (await owner.count()) throw new Error("who runs the app was asked about again");
        await firm.getByRole("button", { name: "Not now", exact: true }).click();
        await firm.waitFor({ state: "detached" });
        await fresh.unroute("**/api/project", withFirm);
        await fresh.reload();
        await (await toolbarAction(fresh, "Help")).waitFor();
        // Present the app again: in Smith's thread, without the overlay (smith-first.md §12.6).
        await (await toolbarAction(fresh, "Help")).click();
        await fresh.getByRole("button", { name: "Present the app again", exact: true }).click();
        await fresh.locator('[data-part="app"]:visible').waitFor();
        if (await fresh.getByRole("dialog", { name: /^Smith presents / }).count())
          throw new Error("Present the app again opened the overlay");
        // Smith docked beside the preview covers no side of the frame at any stop (T3974).
        await fresh.reload();
        await (await toolbarAction(fresh, "Help")).waitFor();
        const noCode = fresh.getByRole("tab", { name: "No code", exact: true });
        if (await noCode.isVisible()) await noCode.click();
        const undock = fresh.getByRole("button", { name: "Undock Smith", exact: true });
        if (!(await undock.isVisible())) {
          const dock = fresh.getByRole("button", { name: "Dock", exact: true });
          if (!(await dock.isVisible()))
            await fresh
              .locator("[data-studio-header]")
              .getByRole("button", { name: /^Smith(?:, a question is waiting)?$/ })
              .click();
          await dock.click();
          await undock.waitFor();
        }
        await openStudioGuide(fresh);
        await card.waitFor({ timeout: 20000 * P });
        const docked = [];
        for (let i = 0, last; i < 8; i++) {
          // Each line said is new text: a new stop, or the offer of a shown change on the same one.
          await fresh.waitForFunction(
            (seen) => document.querySelector("[data-guide-card]")?.textContent !== seen,
            last ?? "",
            { timeout: 20000 * P },
          );
          if (!(await card.count())) break;
          last = await card.textContent();
          const at = await card.getAttribute("data-guide-card");
          if (docked.at(-1) !== at) docked.push(at);
          await highlighted(at);
          if (i === 0 && process.env.GUIDE_SHOT)
            await fresh.screenshot({ path: process.env.GUIDE_SHOT });
          // The offer is skipped ("Skip guide" is another chip).
          const skip = card.getByRole("button", { name: "Skip", exact: true });
          if (await skip.count()) await skip.click();
          else await card.getByRole("button", { name: /^(Next|Done)$/ }).click();
        }
        await card.waitFor({ state: "detached" });
        // Changes is closed here, so its stop is left out: three stops.
        if (docked.join() !== "preview,behavior,change")
          throw new Error(`docked tour: ${docked.join()}`);
        // With Code mode on the shown change has its Code step too (T2418). The change is the
        // tour's own notes field, made and undone once more.
        await fresh.reload();
        await codeModeOnIn(fresh);
        const kept = readFileSync(join(dir, "smithable.yml"), "utf8");
        await openStudioGuide(fresh);
        const press = (name) => card.getByRole("button", { name, exact: true }).click();
        for (const stop of ["preview", "behavior", "change"]) {
          await fresh
            .locator(`[data-guide-card="${stop}"]`)
            .waitFor({ state: "attached", timeout: 20000 * P });
          await press("Next");
        }
        await press("Yes");
        for (const place of ["shown-smith", "shown-byHand", "shown-code"]) {
          await fresh
            .locator(`[data-guide-lit="${place}"]`)
            .waitFor({ state: "attached", timeout: 30000 * P });
          await press("Next");
        }
        // As above: the undo of a shown field asks first.
        await press("Undo");
        await fresh
          .getByRole("alert")
          .getByRole("button", { name: "Undo anyway", exact: true })
          .click({ timeout: 30000 * P });
        for (
          let i = 0;
          i < 300 * P && readFileSync(join(dir, "smithable.yml"), "utf8") !== kept;
          i++
        )
          await new Promise((r) => setTimeout(r, 100));
        if (readFileSync(join(dir, "smithable.yml"), "utf8") !== kept)
          throw new Error("Undo left the Code step's field");
        // Code mode off again, as this browser had it.
        await openSettings(fresh);
        await fresh.locator("[data-part=code-mode]").uncheck();
      } catch (error) {
        await fresh.screenshot({ path: join(root, "failure.png") }).catch(() => {});
        throw error;
      } finally {
        await fresh.close();
      }
    },
  );
  await step(
    "after Show me the app Smith walks the preview through a few pages, a line at each; an act, his last chip or its own end stops it, then the look picker, and the guide in Behavior (T3184)",
    () =>
      checkSmithWalk(browser, base, {
        P,
        failed: (shown) => shown.screenshot({ path: join(root, "failure.png") }),
      }),
  );
  await step(
    "the hosted beta in Smith's words: a sandbox's minutes in his header from fifteen left, with the invite; Smith's AI notice",
    async () => {
      const file = join(dir, "data/.smithable/beta.json");
      writeFileSync(
        file,
        JSON.stringify({
          until: new Date(Date.now() + 10 * 60_000).toISOString(),
          invite: "https://smithable.ai/invite",
          guide: "https://docs.smithable.ai/beta.html",
          data: "test",
          aup: "https://smithable.ai/legal/acceptable-use",
        }),
      );
      try {
        await page.locator('[data-beta="intro"]').waitFor({ timeout: 30000 * P });
        // Smith says he is AI, and under "?" the whole notice with where a question may go
        // (legal-1.0 U6; the shared chat's notice, T2775).
        const notice = page
          .locator('[data-part="ai-notice"]', { hasText: "AI assistant — answers may be wrong." })
          .first();
        await notice.waitFor();
        const whichAi = notice.locator('[data-part="which-ai"]');
        const box = notice.locator('[data-part="which-ai-overlay"]');
        // Closed by Escape, by a click beside it and by its button; "?" has the focus after each.
        for (const close of [
          () => page.keyboard.press("Escape"),
          () => page.mouse.click(5, 5),
          () => box.getByRole("button", { name: "Close" }).click(),
        ]) {
          await whichAi.click();
          await box.getByText("may be sent to an AI service").waitFor();
          await wholeInWindow(box, "the Which AI? box");
          await close();
          await box.waitFor({ state: "detached" });
          await focusOn(whichAi, 'the notice\'s "?" after its box closed');
        }
        await page.getByText(/^Sandbox: (9|10) min left$/).waitFor({ timeout: 10000 * P });
        await page.locator('[data-beta="soon"]').waitFor();
        const invite = page.getByRole("link", { name: "Ask for an invite" }).first();
        if ((await invite.getAttribute("href")) !== "https://smithable.ai/invite")
          throw new Error("the invite chip does not lead to the invite page");
      } finally {
        rmSync(file, { force: true });
      }
      // No file, no beta.
      await page.locator('[data-beta="intro"]').waitFor({ state: "detached", timeout: 30000 * P });
    },
  );
  await step(
    "the preview opens with the owner signed in as an administrator (finding 15)",
    async () => {
      // Signed in by Studio, without a click: the customers page, which needs sign-in, opens.
      await openPreview("/customers");
      await preview.getByRole("heading", { name: "Customers" }).waitFor({ timeout: 120000 * P });
      // As an administrator, not only as someone who may open the page (T3768).
      const role = await preview
        .locator("body")
        .evaluate(async () => (await (await fetch("/api/auth/get-session")).json())?.user?.role);
      if (role !== "admin") throw new Error(`the preview is signed in as ${role}, not admin`);
    },
  );
  await step(
    "a click in the preview opens the page in the same document, never a new load (the white flash)",
    async () => {
      // The CRM starts on its overview (look-gap §4): the customers first, ready for a click.
      await openPreview("/customers");
      await preview
        .locator('body[data-hydrated="true"]')
        .waitFor({ state: "attached", timeout: 30000 * P });
      const frame = await (
        await page.locator('iframe[title="App preview"]').elementHandle()
      )?.contentFrame();
      if (!frame) throw new Error("no preview frame");
      await frame.evaluate(() => {
        window.__sameDocument = true;
      });
      // The table's row or a card's title: whichever the preview's width shows.
      await preview
        .getByRole("button", { name: "Arctic Outdoor Co" })
        .filter({ visible: true })
        .first()
        .click();
      await frame.waitForURL(/\/customers\/\d+$/, { timeout: 30000 * P });
      // Studio's address follows the page; the frame must not be loaded again for it.
      await page.waitForFunction(() =>
        document
          .querySelector('input[aria-label="Preview address"]')
          ?.value.includes("/customers/"),
      );
      await page.waitForTimeout(500);
      if (!(await frame.evaluate(() => window.__sameDocument === true)))
        throw new Error("the preview loaded a new document");
      await frame.evaluate(() => history.back());
      await preview.getByRole("heading", { name: "Customers" }).waitFor({ timeout: 30000 * P });
    },
  );
  await step(
    "adding a field in Behavior: Changes says so, the preview follows, and a rename there flashes what changed",
    async () => {
      const customer = await entry(await area("models"), "Customer");
      await customer.getByLabel("New entry in fields").fill("website");
      await customer
        .getByLabel("New entry in fields")
        .locator("..")
        .getByRole("button", { name: "Add" })
        .click();
      await last
        .getByText("Customers: added a website")
        .first()
        .waitFor({ timeout: 60000 * P });
      await openPreview("/customers/new");
      await preview.getByLabel("Website").waitFor({ timeout: 60000 * P });
      // Friendly names become spec names.
      const website = await entry(customer, "website");
      await website.getByLabel("New name for website").fill("webPage");
      await website
        .getByLabel("New name for website")
        .locator("..")
        .getByRole("button", { name: "Rename", exact: true })
        .click();
      await status
        .getByText("Customers: the website is now called web page")
        .waitFor({ timeout: 60000 * P });
      // The preview flashes what the change touched once it shows it (motion 9a), and says so:
      // the flash is over in 1.6 s, so the test reads what Studio heard, which stays on the
      // frame. The page shows the field under its new name.
      await page
        .locator('iframe[title="App preview"][data-flashed~="field:Customer.webPage"]')
        .waitFor({ state: "attached", timeout: 90000 * P });
      await preview.locator('[data-sm-concept="field:Customer.webPage"]').first().waitFor();
    },
  );
  await step(
    "a choice field's values are changed in ordinary words, and the records holding one that goes get the one chosen",
    async () => {
      const segment = await entry(await entry(await area("models"), "Customer"), "segment");
      await segment.getByLabel("Values").fill("smb, enterprise, public sector");
      await segment.getByLabel("Records with government get").selectOption("publicSector");
      await segment.getByRole("button", { name: "Change field" }).click();
      const apply = page.getByRole("button", { name: "Apply anyway" });
      if (await apply.isVisible({ timeout: 5000 * P }).catch(() => false)) await apply.click();
      await last
        .getByText(/public sector/i)
        .first()
        .waitFor({ timeout: 90000 * P });
      await openPreview("/customers");
      // A migration restarts the preview, which takes longer than a plain change.
      await preview
        .getByText("Public sector")
        .filter({ visible: true })
        .first()
        .waitFor({ timeout: 120000 * P });
      if (await preview.getByText("Government", { exact: true }).filter({ visible: true }).count())
        throw new Error("a customer still shows Government");
    },
  );
  await step(
    "an action that changes a record is a button on the records it fits, and does what it says",
    async () => {
      await op("addAction", {
        action: "cancelOrder",
        on: "Order",
        set: { status: "cancelled" },
        when: { status: "placed" },
      });
      await last
        .getByText(/cancel ?order/i)
        .first()
        .waitFor({ timeout: 90000 * P });
      await openPreview("/orders");
      // The button is on the placed orders only, and does what it says.
      const row = preview.locator("tr", { hasText: "ORD-1007" }).filter({ visible: true });
      // The page answers clicks once React has taken it over; a press made earlier is lost.
      await preview.locator("body[data-hydrated]").waitFor({ timeout: 60000 * P });
      for (let attempt = 1; ; attempt++) {
        await row.getByRole("button", { name: "Cancel order" }).click({ timeout: 60000 * P });
        try {
          await row.getByText("Cancelled").waitFor({ timeout: 10000 * P });
          break;
        } catch (error) {
          if (attempt === 3) throw error;
        }
      }
      if (
        await preview
          .locator("tr", { hasText: "Draft" })
          .getByRole("button", { name: "Cancel order" })
          .count()
      )
        throw new Error("a draft order has the button");
    },
  );
  await step(
    "a standard action's condition and values are rows of controls in Behavior, each sent as the action's change (A 203)",
    async () => {
      const cancel = await entry(await area("actions"), "cancelOrder");
      const spec = () => readFileSync(join(dir, "smithable.yml"), "utf8");
      const action = () => spec().match(/\n {2}cancelOrder:\n((?: {4}.*\n)*)/)?.[1] ?? "";
      const until = async (test, what) => {
        const deadline = Date.now() + 60000 * P;
        while (!test(action())) {
          if (Date.now() > deadline) throw new Error(`${what}: ${action()}`);
          await page.waitForTimeout(200);
        }
      };
      // A choice's values as checkboxes: draft orders too.
      const when = cancel.getByRole("group", { name: "For records with" });
      await when.getByRole("checkbox", { name: "Draft", exact: true }).check();
      await cancel.getByRole("button", { name: "Change the condition" }).click();
      await until((a) => /draft/.test(a) && /placed/.test(a), "the condition has no draft");
      // Studio has it: the rows show it as the file does, with nothing left to change.
      await cancel
        .getByRole("button", { name: "Change the condition" })
        .waitFor({ state: "detached", timeout: 30000 * P });
      // The value from the field's own pick list.
      const set = cancel.getByRole("group", { name: "It sets" });
      await set.getByLabel("Status becomes").selectOption("shipped");
      await cancel.getByRole("button", { name: "Change the values" }).click();
      await until((a) => /status: shipped/.test(a), "the values do not set shipped");
      // Studio redraws the values editor once its refresh sees the file; the radio chosen before that
      // would be dropped, so wait for the button to go first, as the condition half does.
      await cancel
        .getByRole("button", { name: "Change the values" })
        .waitFor({ state: "detached", timeout: 30000 * P });
      // The formula has its question mark, a card with the docs (A 204).
      await set.getByRole("radio", { name: "a formula" }).check();
      await set.getByRole("button", { name: "A formula" }).click();
      await page.getByRole("dialog", { name: "A formula" }).getByRole("link").first().waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog", { name: "A formula" }).waitFor({ state: "detached" });
    },
  );
  await step(
    "a merge's rules and a copy's values are pickers in Behavior, written to the spec (A 206)",
    async () => {
      const spec = () => readFileSync(join(dir, "smithable.yml"), "utf8");
      const block = (name) =>
        spec().match(new RegExp(`\n {2}${name}:\n((?: {4}.*\n)*)`))?.[1] ?? "";
      const until = async (name, test, what) => {
        const deadline = Date.now() + 60000 * P;
        while (!test(block(name))) {
          if (Date.now() > deadline) throw new Error(`${what}: ${block(name)}`);
          await page.waitForTimeout(200);
        }
      };
      // The CRM's merge: a field's rule from its pick list.
      const merge = await entry(await area("actions"), "mergeCustomers");
      await merge.getByLabel("Segment takes").selectOption("keep");
      const before = await changeCount();
      await merge.getByRole("button", { name: "Change the rules" }).click();
      await until(
        "mergeCustomers",
        (b) => /segment: keep/.test(b),
        "the merge has no rule for segment",
      );
      // The change is made (committed) before the next one starts.
      for (const deadline = Date.now() + 60000 * P; (await changeCount()) <= before; ) {
        if (Date.now() > deadline) throw new Error("the merge's rule is not a change yet");
        await page.waitForTimeout(200);
      }
      // A copy: what differs, as a standard action's values.
      await op("addAction", {
        action: "copyOrder",
        on: "Order",
        copy: { status: "draft", number: "" },
      });
      const copy = await entry(await area("actions"), "copyOrder");
      await copy.getByLabel("Status becomes").selectOption("placed");
      await copy.getByRole("button", { name: "Change what differs" }).click();
      await until("copyOrder", (b) => /status: placed/.test(b), "the copy does not set placed");
    },
  );
  await step(
    "removing a field in Behavior asks first, with what data it loses; its notice's Undo brings it back",
    async () => {
      const customer = await entry(await area("models"), "Customer");
      const phone = await entry(customer, "phone");
      await phone.getByRole("button", { name: "Remove Phone", exact: true }).click();
      await page
        .getByRole("alert")
        .getByText("this deletes the phone column")
        .waitFor({ timeout: 60000 * P });
      await page.getByRole("button", { name: "Apply anyway" }).click();
      await last
        .getByText("Customers: removed the phone")
        .first()
        .waitFor({ timeout: 60000 * P });
      await status.getByRole("button", { name: "Undo this change" }).click();
      await status.getByText("Undid: Customers: removed the phone").waitFor({ timeout: 60000 * P });
      await last.getByText("Undid: Customers: removed the phone").first().waitFor();
    },
  );
  await step("access: sales may add orders, and nothing else", async () => {
    await sub("Who can");
    // Simple first: a sentence for each role; the grid is Advanced, kept open once opened (A 166).
    await page
      .getByRole("list", { name: "What each can do" })
      .getByText("May do everything.")
      .waitFor();
    await page.getByRole("button", { name: /^Advanced: every grant/ }).click();
    const grid = page.getByRole("region", { name: "Who can" });
    // Sales may add every kind of record (create: all): taking customers away leaves the others,
    // and taking follow-ups away leaves orders.
    await grid.getByRole("checkbox", { name: "sales may add customers", exact: true }).click();
    await status
      .getByText("sales may add orders, follow ups", { exact: true })
      .waitFor({ timeout: 60000 * P });
    await grid.getByRole("checkbox", { name: "sales may add follow ups", exact: true }).click();
    await status.getByText("sales may add orders", { exact: true }).waitFor({ timeout: 60000 * P });
    await sub("Behavior");
  });
  await step(
    "Who can's Why?: the answer from the rules, and a reason's setting shown in Code",
    async () => {
      await sub("Who can");
      const why = page.getByRole("region", { name: "Why?" });
      await why.getByLabel("Who", { exact: true }).selectOption("sales");
      await why.getByLabel("What", { exact: true }).selectOption("model:Customer");
      await why.getByLabel("Do what", { exact: true }).selectOption("create");
      // Sales may add orders only (the step before): adding a customer is no, and says why.
      await why.locator('[data-verdict="denied"]').waitFor({ timeout: 10000 * P });
      await why
        .getByRole("button", { name: /^smithable\.auth\.yml: roles\.sales/ })
        .first()
        .click();
      const file = page.getByRole("region", { name: "Code" }).getByLabel("File", { exact: true });
      await file.waitFor({ timeout: 30000 * P });
      for (let i = 0; i < 40 && (await file.inputValue()) !== "smithable.auth.yml"; i++)
        await new Promise((r) => setTimeout(r, 250));
      if ((await file.inputValue()) !== "smithable.auth.yml")
        throw new Error(`Code shows ${await file.inputValue()}, not the auth file`);
      // Code was shown in the view for the reason: back to No code.
      await firstWindow("nocode");
      await sub("Behavior");
    },
  );
  await step(
    "the Data map: a box per kind of record, arrows between them, a name opens Behavior",
    async () => {
      await openReview("Map");
      await sub("Data map");
      const map = page.getByRole("region", { name: "Data map" });
      for (const box of ["Customer", "Order", "User"])
        await map.locator(`[data-map-box="${box}"]`).waitFor({ timeout: 30000 * P });
      // An order refers to its customer; the account manager owns a customer; an order is its
      // maker's, said in its box.
      if ((await map.locator(".react-flow__edge").count()) < 2)
        throw new Error(`${await map.locator(".react-flow__edge").count()} arrows on the map`);
      // The line says how the two relate: UML's marks at its ends, the words as its title (A 165).
      await map
        .getByText("customer · Customer.orders", { exact: true })
        .waitFor({ timeout: 10000 * P });
      await map
        .getByTitle(/^many to one: /)
        .filter({ hasText: /^\*$/ })
        .first()
        .waitFor({ timeout: 10000 * P });
      await map
        .locator('[data-map-box="Order"]')
        .getByText("Each is its maker's own.")
        .waitFor({ timeout: 10000 * P });
      await map
        .locator('[data-map-box="Customer"]')
        .getByRole("button", { name: "Customer" })
        .click();
      await page
        .getByRole("tab", { name: "Behavior", selected: true })
        .waitFor({ timeout: 10000 * P });
    },
  );
  await step(
    "the Navigation map: the menu's pages, what opens as a role and as a visitor, a name opens Behavior",
    async () => {
      await openReview("Map");
      await sub("Navigation");
      const map = page.getByRole("region", { name: "Navigation map" });
      for (const box of ["customers", "orders", "team"])
        await map.locator(`[data-nav-box="${box}"]`).waitFor({ timeout: 30000 * P });
      // The team page is the administrators': closed to sales, open to an admin.
      await map.getByLabel("As").selectOption("sales");
      await map
        .locator('[data-nav-box="team"]')
        .getByText("Opens: no")
        .waitFor({ timeout: 10000 * P });
      await map.getByLabel("As").selectOption("admin");
      await map
        .locator('[data-nav-box="team"]')
        .getByText("Opens: yes")
        .waitFor({ timeout: 10000 * P });
      // The whole tree in view, as the map's own fit button shows it, before a name is clicked.
      await map.locator(".react-flow__controls-fitview").click();
      await map
        .locator('[data-nav-box="customers"]')
        .getByRole("button", { name: "customers" })
        .click();
      await page
        .getByRole("tab", { name: "Behavior", selected: true })
        .waitFor({ timeout: 10000 * P });
    },
  );

  await step(
    "What happens: the CRM's custom action as code Studio does not read, with what it is for; a name opens Behavior",
    async () => {
      await openReview("Map");
      await sub("What happens");
      const map = page.getByRole("region", { name: "What happens" });
      const custom = map.locator('[data-behaviour-box="action:scheduleFollowUps"]');
      await custom.getByText("made for this app", { exact: true }).waitFor({ timeout: 30000 * P });
      await custom.getByText(/^Plan a series of follow-up notes/).waitFor({ timeout: 10000 * P });
      await map.locator(".react-flow__controls-fitview").click();
      await custom.getByRole("button", { name: "scheduleFollowUps" }).click();
      await page
        .getByRole("tab", { name: "Behavior", selected: true })
        .waitFor({ timeout: 10000 * P });
    },
  );
  await step(
    "Card: the app card as the command writes it, downloaded as HTML (A 233)",
    async () => {
      await openReview("Map");
      await sub("Card");
      const card = page.frameLocator('iframe[title="App card"]');
      await card.getByRole("heading", { level: 1 }).waitFor({ timeout: 30000 * P });
      await card.getByText("It is not a security review or legal advice.").waitFor();
      const [file] = await Promise.all([
        page.waitForEvent("download", { timeout: 10000 * P }),
        page.getByRole("button", { name: "Download as HTML" }).click(),
      ]);
      if (file.suggestedFilename() !== "app-card.html")
        throw new Error(`downloaded ${file.suggestedFilename()}`);
      const text = readFileSync(await file.path(), "utf8");
      if (!text.startsWith("<!doctype html>"))
        throw new Error(`not the card: ${text.slice(0, 80)}`);
      await reviewDialog.getByRole("button", { name: "Close Review", exact: true }).click();
    },
  );
  await step(
    "Your own code: each file under src/custom/ with what it is, on a phone's width too",
    async () => {
      await openReview("Map");
      await sub("Your code");
      const list = reviewDialog.locator('[data-part="your-code"]');
      const action = "src/custom/actions/schedule-follow-ups.ts";
      await list.getByText(action, { exact: true }).waitFor({ timeout: 30000 * P });
      await list.getByRole("heading").first().waitFor();
      const before = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 844 });
      await list.getByText(action, { exact: true }).waitFor();
      const wide = await list.evaluate((e) => e.scrollWidth - e.clientWidth);
      if (wide > 1) throw new Error(`the list is ${wide} px wider than a phone`);
      const clipped = await reviewDialog
        .getByRole("tab")
        .evaluateAll((tabs) =>
          tabs
            .filter((e) => e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1)
            .map((e) => e.textContent),
        );
      if (clipped.length) throw new Error(`cut tab labels on a phone: ${clipped.join(", ")}`);
      await page.setViewportSize(before);
      await reviewDialog.getByRole("button", { name: "Close Review", exact: true }).click();
    },
  );
  await step(
    "Review says where a record can get stuck: an item that holds up nothing, and Mend puts words in Smith's box without sending them",
    async () => {
      const specFile = join(dir, "smithable.yml");
      const before = readFileSync(specFile, "utf8");
      // A field the app alone fills in, required in a status a new record may be given.
      const stuck = before.replace(
        /^( +)status: draft \| placed \| shipped \| cancelled.*$/m,
        "$&\n$1packingCode: { type: string, by: app, required: { status: shipped } }",
      );
      if (stuck === before) throw new Error("the walk's app has no order status to add a rule to");
      const sentence =
        "Order: a record can get stuck on the way to “Shipped”. Packing code must be filled in by then, and on this way nobody can fill it in.";
      const item = reviewDialog.locator('[data-review-part="rules"]');
      // Studio reads a change made outside it once it is committed; the commit is taken back after.
      const git = (...args) => {
        const done = spawnSync(
          "git",
          ["-c", "user.name=Test", "-c", "user.email=test@smithable.invalid", ...args],
          { cwd: dir, encoding: "utf8" },
        );
        if (done.status !== 0) throw new Error(`git ${args[0]}: ${done.stderr}`);
        return done.stdout.trim();
      };
      const head = git("rev-parse", "HEAD");
      // Words left in the box by an earlier step would keep the offered ones out.
      const box = page.getByLabel("Describe a change, or ask a question").first();
      await box.fill("");
      try {
        writeFileSync(specFile, stuck);
        git("commit", "-q", "-m", "test: a rule no one can meet", "smithable.yml");
        await openReview();
        await reviewDialog
          .getByRole("heading", { name: "What was checked", exact: true })
          .waitFor();
        await item.getByText(sentence, { exact: true }).waitFor({ timeout: 60000 * P });
        await reviewDialog
          .getByRole("heading", { name: "Can a record get stuck?", exact: true })
          .waitFor();
        const each = reviewDialog.getByRole("button", { name: "Show each check", exact: true });
        if (await each.count()) {
          await each.click();
          await reviewDialog
            .getByRole("button", { name: "Hide the checks", exact: true })
            .waitFor();
        }
        // With words of the person's own in the box, Review says so and stays.
        const mend = item.getByRole("button", { name: "Mend it with Smith", exact: true });
        await reviewDialog.getByRole("button", { name: "Close Review", exact: true }).click();
        await box.fill("words of my own");
        await openReview();
        await mend.click();
        await item
          .getByText("Smith's box has words of yours. Send or clear them first.", { exact: true })
          .waitFor();
        await reviewDialog.getByRole("button", { name: "Close Review", exact: true }).click();
        await box.fill("");
        await openReview();
        await mend.click();
        await reviewDialog.waitFor({ state: "detached" });
        // With the tour open, Mend it ends it, so the words can be sent at once.
        const touring = await lookSeen.newPage({ viewport: { width: 1440, height: 900 } });
        try {
          await touring.goto(base);
          // A new browser gets Smith's presentation first, over the whole of Studio.
          await touring
            .getByRole("button", { name: "Skip", exact: true })
            .click({ timeout: 60000 * P });
          await touring
            .getByRole("button", { name: "Close presentation" })
            .waitFor({ state: "detached" });
          await touring.getByRole("button", { name: "Help", exact: true }).click();
          await touring
            .getByRole("dialog", { name: "Help", exact: true })
            .getByRole("button", { name: /^Tour Studio/ })
            .click();
          const waits = touring.getByText("Finish the guide to write to Smith.").first();
          await waits.waitFor({ timeout: 60000 * P });
          await touring.locator("[data-review-launch]:not([title*='reading'])").click();
          await touring
            .getByRole("dialog", { name: "Review", exact: true })
            .getByRole("button", { name: "Mend it with Smith", exact: true })
            .click();
          await waits.waitFor({ state: "detached" });
          const send = touring.getByRole("button", { name: "Send", exact: true }).first();
          for (let i = 0; i < 50 * P && !(await send.isEnabled()); i++)
            await touring.waitForTimeout(200);
          if (!(await send.isEnabled()))
            throw new Error("Send stays grey after Mend it with Smith");
        } finally {
          await touring.close();
        }
        await box.waitFor();
        for (let i = 0; i < 50 * P && !(await box.inputValue()).startsWith(sentence); i++)
          await page.waitForTimeout(200);
        const words = await box.inputValue();
        if (!words.startsWith(sentence))
          throw new Error(`Smith's box does not hold the request: ${words}`);
        await box.fill("");
      } finally {
        writeFileSync(specFile, before);
        git("reset", "-q", "--soft", head);
        git("reset", "-q", head, "--", "smithable.yml");
      }
      await openReview();
      await item.waitFor({ state: "detached", timeout: 60000 * P });
      await reviewDialog.getByRole("button", { name: "Close Review", exact: true }).click();
    },
  );
  await step(
    "Who can: each tick one grant, the all headers, the record rule's warning, anyone, a new role",
    async () => {
      const authFile = join(dir, "smithable.auth.yml");
      const before = readFileSync(authFile, "utf8");
      const waitAuth = async (fits, what) => {
        for (let i = 0; i < 60 * P && !fits(readFileSync(authFile, "utf8")); i++)
          await new Promise((r) => setTimeout(r, 1000));
        if (!fits(readFileSync(authFile, "utf8")))
          throw new Error(`no ${what} in smithable.auth.yml:\n${readFileSync(authFile, "utf8")}`);
        // A change made while another runs is dropped: the next waits for Studio to be done.
        await page.getByText("Working…").waitFor({ state: "detached", timeout: 60000 * P });
      };
      await page.getByRole("tab", { name: "Who can" }).click();
      const grid = page.getByRole("region", { name: "Who can" });
      const box = (name) => grid.getByRole("checkbox", { name, exact: true });
      let changes = 0;
      // A tick, its file, and the box showing it: "Working…" goes before Studio has read the
      // project again, and a box clicked on the old state would write the old grant (an "every
      // page" header still showing all writes none).
      const tick = async (name, fits, what) => {
        const was = await box(name).isChecked();
        await box(name).click();
        changes++;
        await waitAuth(fits, what);
        for (let i = 0; i < 60 * P && (await box(name).isChecked()) === was; i++)
          await new Promise((r) => setTimeout(r, 500));
        if ((await box(name).isChecked()) === was)
          throw new Error(`${name} did not follow the file`);
      };
      // One tick is the role's grant written whole (the access step left create: [Order]).
      if (!(await box("sales may add orders").isChecked())) throw new Error("orders not ticked");
      await tick(
        "sales may add customers",
        (t) => /create: \[Customer, Order\]/.test(t),
        "create: [Customer, Order]",
      );
      await status.getByText("sales may add customers, orders").waitFor({ timeout: 60000 * P });
      // Under "pages: all" an untick writes the rest; the header writes all again.
      await tick("sales may open the customers page", (t) => !/pages: all/.test(t), "a page list");
      await tick(
        "sales: Every page (also pages added later)",
        (t) => /pages: all/.test(t),
        "pages: all",
      );
      // A tick shows before the server has answered, and a refused one is put back (T3272).
      const drops = box("sales may delete everyone's customers");
      let answer;
      const held = new Promise((resolve) => {
        answer = resolve;
      });
      await page.route("**/api/op", async (route) => {
        await held;
        await route.fulfill({ json: { ok: false, output: "Refused by the test." } });
      });
      await drops.click();
      if (!(await drops.isChecked())) throw new Error("the tick waited for the server");
      answer();
      for (let i = 0; i < 20 * P && (await drops.isChecked()); i++)
        await new Promise((r) => setTimeout(r, 250));
      if (await drops.isChecked()) throw new Error("a refused tick was not put back");
      await page.unroute("**/api/op");
      // The grid scrolls in its own box: the panel around it is never wider than it looks.
      const wide = await grid.evaluate((el) => {
        for (let at = el; at && !at.matches("[data-no-code]"); at = at.parentElement)
          if (at.scrollWidth > at.clientWidth + 1 && at.clientWidth > 0)
            return `${at.tagName} ${at.className}: ${at.scrollWidth} in ${at.clientWidth}`;
      });
      if (wide) throw new Error(`the grid is wider than its panel: ${wide}`);
      // Private records: what each role loses is said first, and nothing is written until then.
      const own = page.getByLabel("Everyone sees, changes and deletes only their own records");
      await own.click();
      await page
        .getByText("Sales will no longer see everyone's records of any kind, only their own.")
        .waitFor();
      if (/defaultAccess: private/.test(readFileSync(authFile, "utf8")))
        throw new Error("the record rule changed before it was confirmed");
      await page.getByRole("button", { name: "Keep it as it is" }).click();
      if (await own.isChecked()) throw new Error("the rule kept is not the one shown");
      await own.click();
      await page.getByRole("button", { name: "Change the rule" }).click();
      changes++;
      await waitAuth((t) => /defaultAccess: private/.test(t), "defaultAccess: private");
      const unseen = grid.getByText(
        "Tick See too, or sales cannot open the customers they may change.",
      );
      await unseen.waitFor({ state: "attached", timeout: 60000 * P });
      // Said in words beside the role's sentence too, not only in the grid or Code mode.
      await page
        .getByRole("list", { name: "What each can do" })
        .getByText(/^Sales may change every kind of record, also ones added later, but not see/)
        .waitFor({ timeout: 10000 * P });
      await tick(
        "sales may see everyone's customers",
        (t) => /read: \[Customer\]/.test(t),
        "read: [Customer]",
      );
      await unseen.waitFor({ state: "detached", timeout: 60000 * P });
      // Anyone reading customers is told they hold personal data.
      await tick(
        "Anyone may read customers",
        (t) => /read: \[Customer\]\n/.test(t.split("public:")[1] ?? ""),
        "public read",
      );
      await grid
        .getByText(/Anyone on the internet can read .*email/)
        .waitFor({ state: "attached", timeout: 60000 * P });
      // A new role starts empty, with the note to tick its pages; new users may get it.
      const roles = page.getByRole("region", { name: "Roles" });
      await roles.getByLabel("New role's name").fill("teacher");
      await roles.getByLabel("New role's description").fill("Teaches the classes.");
      await roles.getByRole("button", { name: "Add a role" }).click();
      changes++;
      await waitAuth(
        (t) => /teacher:\n\s+description: Teaches the classes\./.test(t),
        "the teacher role",
      );
      await grid
        .getByText("teacher opens no page yet: tick the pages they use.")
        .waitFor({ timeout: 60000 * P });
      await roles.getByLabel("New users get").selectOption("teacher");
      changes++;
      await waitAuth((t) => /defaultRole: teacher/.test(t), "defaultRole: teacher");
      // An action a role runs only as the owner of its records is said at the role, and stopping
      // the role's actions asks first: refused, nothing is written (T3527).
      await op("addAction", { action: "shipNow", on: "Order", set: { status: "shipped" } });
      changes++;
      await tick("teacher may add orders", (t) => /create: \[Order\]/.test(t), "create: [Order]");
      const can = page.getByRole("list", { name: "What each can do" });
      await can
        // Beside the order actions earlier steps added.
        .getByText(/^On any records of their own they may also run: .*\bship now\b.* \(orders\)/)
        .waitFor({ timeout: 60000 * P });
      const stopAll = can.getByRole("button", { name: "Stop all actions for teachers…" });
      // Asked in the grid's turn, so after the tick before it is answered: waited for.
      const question = page.waitForEvent("dialog", { timeout: 60000 * P }).then(async (d) => {
        await d.dismiss();
        return d.message();
      });
      await stopAll.click();
      const asked = await question;
      if (
        !/^Teachers will run no action at all: no longer .*\bship now\b.* on their own records/.test(
          asked,
        )
      )
        throw new Error(`stopping a role's actions asked: ${asked}`);
      if (/actions: none/.test(readFileSync(authFile, "utf8")))
        throw new Error("the role's actions were stopped before it was confirmed");
      page.once("dialog", (d) => void d.accept());
      await stopAll.click();
      changes++;
      await waitAuth((t) => /actions: none/.test(t), "actions: none");
      await can
        .getByText("Run no action, not on their own records either.")
        .waitFor({ timeout: 60000 * P });
      // One action ticked after that gives the others back too: asked, and refused it stays none.
      const plans = box("teacher may run schedule follow ups");
      const back = page.waitForEvent("dialog").then(async (d) => {
        await d.dismiss();
        return d.message();
      });
      await plans.click();
      const said = await back;
      if (!/they may also run .*\bship now\b.* on their own records\b.* again\. Undo/.test(said))
        throw new Error(`a tick after the role's actions were stopped asked: ${said}`);
      for (let i = 0; i < 20 * P && (await plans.isChecked()); i++)
        await new Promise((r) => setTimeout(r, 250));
      if ((await plans.isChecked()) || !/actions: none/.test(readFileSync(authFile, "utf8")))
        throw new Error("a refused tick gave the role its actions back");
      page.once("dialog", (d) => void d.accept());
      await tick(
        "teacher may run schedule follow ups",
        (t) => /actions: \[scheduleFollowUps\]/.test(t),
        "actions: [scheduleFollowUps]",
      );
      // Ask, the assistant in the app: on for everyone who signs in, its button in the preview,
      // then off again.
      const asking = page.getByRole("region", { name: "Ask, the assistant in the app" });
      await asking.getByLabel("Who gets Ask").selectOption("signed-in");
      changes++;
      await waitAuth((t) => /assistant:\n {2}for: signed-in/.test(t), "assistant for signed-in");
      await preview
        .getByRole("button", { name: "Ask", exact: true })
        .waitFor({ timeout: 90000 * P });
      // Its name from the content file, shown on its button; its voice in the ux file.
      await asking.getByLabel("Ask's name").fill("Nova");
      await asking.getByLabel("Ask's name").blur();
      changes++;
      const contentFile = join(dir, "smithable.content.yml");
      for (let i = 0; i < 60 * P && !/name: Nova/.test(readFileSync(contentFile, "utf8")); i++)
        await new Promise((r) => setTimeout(r, 1000));
      await page.getByText("Working…").waitFor({ state: "detached", timeout: 60000 * P });
      await preview
        .getByRole("button", { name: "Nova", exact: true })
        .waitFor({ timeout: 90000 * P });
      await asking.getByLabel("Ask's voice").selectOption("friendly");
      changes++;
      const uxFile = join(dir, "smithable.ux.yml");
      for (let i = 0; i < 60 * P && !/voice: friendly/.test(readFileSync(uxFile, "utf8")); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (!/voice: friendly/.test(readFileSync(uxFile, "utf8")))
        throw new Error("no voice in the ux file");
      await page.getByText("Working…").waitFor({ state: "detached", timeout: 60000 * P });
      await asking.getByLabel("Who gets Ask").selectOption("off");
      changes++;
      await waitAuth((t) => !/^assistant:/m.test(t), "no assistant");
      // Everything undone, as later steps expect the file as it was.
      await watchChanges();
      for (let i = 0; i < changes; i++) {
        await undoNewest();
      }
      await waitAuth((t) => t === before, "the file as it was");
      await changesReached();
      await sub("Behavior");
    },
  );

  const project = async () => (await fetch(`${base}/api/project`)).json();
  await step(
    "click the email field in the preview, make it required: spec, validation and form follow",
    async () => {
      // After the step before undid eight changes in a row, the app may still be regenerating
      // when the preview opens the page, and shows Not found: the page is opened again.
      for (let tries = 1; ; tries++) {
        await openPreview("/customers/new");
        try {
          await preview
            .locator('[data-sm-concept="field:Customer.email"]')
            .waitFor({ timeout: 30000 * P });
          break;
        } catch (error) {
          if (tries === 3) throw error;
        }
      }
      // The undos of the step before may still reload the preview under the click.
      await pick(preview.locator('[data-sm-concept="field:Customer.email"]'), undefined, 60000 * P);
      // Behavior opens at the field picked.
      const email = page
        .getByRole("region", { name: "What the app does" })
        .locator("details[open] > summary")
        .filter({ hasText: /^Email$/ })
        .locator("xpath=..")
        .first();
      // The pick opened the field: said, not assumed (T2650).
      await email.waitFor({ timeout: 60000 * P }).catch(async () => {
        const open = await page
          .getByRole("region", { name: "What the app does" })
          .locator("details[open] > summary")
          .allTextContents();
        throw new Error(`the email pick opened ${JSON.stringify(open)}`);
      });
      await email.getByRole("checkbox", { name: "Required" }).check();
      await email.getByRole("button", { name: "Change field" }).click();
      await status
        .getByText("Customers: now an email (required, unique)")
        .waitFor({ timeout: 60000 * P });
      if (!(await project()).files.spec.includes("      email: email! unique\n"))
        throw new Error("spec not changed");
      await preview
        .locator('[data-sm-concept="field:Customer.email"]')
        .getByText("*")
        .waitFor({ timeout: 60000 * P });
    },
  );
  await step(
    "drag a column in the preview: smithable.ux.yml changes, smithable.yml does not",
    async () => {
      const before = (await project()).files.spec;
      await openPreview("/customers");
      await livePreview(page)
        .locator("html[data-sm-selecting]")
        .waitFor({ state: "attached", timeout: 60000 * P });
      // The column's heading: a row is headed too, by the cell with the record's name.
      const header = (field) =>
        preview.locator(`th[data-sm-part="column"][data-sm-concept="field:Customer.${field}"]`);
      // A drag that lands while the preview is still reloading after the step before, or one
      // Playwright's HTML5 drag drops, makes no change: tried once more before failing.
      const moved = last.getByText("in the customers table").first();
      await header("email").dragTo(header("name"), { timeout: 60000 * P });
      if (
        !(await moved.waitFor({ timeout: 20000 }).then(
          () => true,
          () => false,
        ))
      )
        await header("email").dragTo(header("name"), { timeout: 60000 * P });
      await moved.waitFor({ timeout: 60000 * P });
      const after = await project();
      if (after.files.spec !== before) throw new Error("smithable.yml changed");
      const ux = readFileSync(join(dir, "smithable.ux.yml"), "utf8");
      if (!/columns: \[email, name/.test(ux)) throw new Error(ux);
      await page.getByRole("button", { name: "Select", exact: true }).click();
    },
  );
  await step(
    "a column moves with Alt and an arrow; a record's value says where it comes from (A 231)",
    async () => {
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await livePreview(page)
        .locator("html[data-sm-selecting]")
        .waitFor({ state: "attached", timeout: 60000 * P });
      // The keyboard's way of the drag before: the selected column one place to the right.
      // The preview shows the order the drag before made first: a move counts from what it shows.
      await preview
        .locator('th[data-sm-part="column"]')
        .first()
        .and(preview.locator('[data-sm-concept="field:Customer.email"]'))
        .waitFor({ timeout: 60000 * P });
      // A click in a preview that reloads under it (the change before) selects nothing: once more.
      const choose = async (target, click) => {
        for (let i = 0; ; i++) {
          await click();
          const held = await target
            .and(preview.locator("[data-sm-selected]"))
            .waitFor({ timeout: 5000 })
            .then(
              () => true,
              () => false,
            );
          if (held) return;
          if (i > 12 * P) throw new Error("the click selected nothing");
        }
      };
      const email = preview.locator(
        'th[data-sm-part="column"][data-sm-concept="field:Customer.email"]',
      );
      await choose(email, () => email.click({ timeout: 60000 * P }));
      // Selected, it takes the keys (focused, as a click leaves it).
      await email.press("Alt+ArrowRight");
      const ux = () => readFileSync(join(dir, "smithable.ux.yml"), "utf8");
      for (let i = 0; !/columns: \[name, email/.test(ux()); i++) {
        if (i > 60 * P) throw new Error(ux());
        await page.waitForTimeout(1000);
      }
      // The preview has reloaded with the change, in select mode again, before the next click.
      await preview
        .locator('th[data-sm-part="column"]')
        .nth(1)
        .and(preview.locator('[data-sm-concept="field:Customer.email"]'))
        .waitFor({ timeout: 60000 * P });
      await livePreview(page)
        .locator("html[data-sm-selecting]")
        .waitFor({ state: "attached", timeout: 60000 * P });
      // A value in the table is selected as its field, never changed in place as text; Studio
      // says where it comes from.
      const value = preview
        .locator('td[data-sm-part="value"][data-sm-concept="field:Customer.email"]')
        .nth(3);
      await value.waitFor({ timeout: 60000 * P });
      await choose(value, () => value.dispatchEvent("click"));
      if (await value.evaluate((e) => e.isContentEditable))
        throw new Error("the value is editable");
      await page
        .locator("[data-value-origin]")
        .getByText("each customer's email", { exact: false })
        .waitFor({ timeout: 60000 * P });
      await page.getByRole("button", { name: "Select", exact: true }).click();
      // Undone, so the steps after find the drag's change last, as before.
      await undoNewest();
      for (let i = 0; !/columns: \[email, name/.test(ux()); i++) {
        if (i > 60 * P) throw new Error(ux());
        await page.waitForTimeout(1000);
      }
    },
  );
  await step(
    "a page title is changed in place in the preview: smithable.content.yml follows",
    async () => {
      // The preview reloads a few seconds after the column change before: a click that lands in
      // the frame being replaced edits nothing, so the title must be editable before typing.
      const title = preview.locator('[data-sm-text="pages.customers.title"]');
      const changed = last.getByText("Changed the Customers page's title to “Clients”").first();
      await page.getByRole("button", { name: "Select", exact: true }).click();
      // A reload that lands between the title becoming editable and the typing takes the typing
      // with it: the whole edit is made again then (the same title again changes nothing).
      for (let attempt = 1; ; attempt++) {
        await openPreview("/customers");
        await livePreview(page)
          .locator("html[data-sm-selecting]")
          .waitFor({ state: "attached", timeout: 60000 * P });
        await title.click({ timeout: 60000 * P });
        try {
          await title.and(preview.locator("[contenteditable=true]")).waitFor({ timeout: 5000 * P });
          await page.keyboard.type("Clients");
          await page.keyboard.press("Enter");
          await changed.waitFor({ timeout: (attempt === 3 ? 60000 : 20000) * P });
          break;
        } catch (error) {
          if (attempt === 3) throw error;
        }
      }
      if (!(await project()).files.content.includes("title: Clients"))
        throw new Error("content not changed");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await preview.getByRole("heading", { name: "Clients" }).waitFor({ timeout: 60000 * P });
    },
  );
  await step("choice colors in Behavior and page icons in Layout", async () => {
    await sub("Behavior");
    await page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent("smithable:open-part", {
          detail: { file: "smithable.yml", path: ["models", "Order", "fields", "status"] },
        }),
      ),
    );
    const choices = page.getByRole("region", { name: "Colors of choices" });
    await choices
      .getByRole("group", { name: "Status of Order" })
      .getByLabel("Color of Shipped")
      .selectOption("success");
    await last
      .getByText("Show Order.status shipped as success")
      .first()
      .waitFor({ timeout: 60000 * P });
    await sub("Layout");
    await page.getByLabel("Page to style").selectOption("orders");
    await page
      .getByRole("region", { name: "Pages" })
      .getByLabel("Icon of Orders")
      .selectOption("truck");
    await last
      .getByText(/truck/i)
      .first()
      .waitFor({ timeout: 60000 * P });
    const ux = readFileSync(join(dir, "smithable.ux.yml"), "utf8");
    if (!ux.includes("shipped: success") || !ux.includes("truck")) throw new Error(ux);
  });
  await step(
    "look and feel: a theme, density and motion are chosen without touching code",
    async () => {
      await page.getByRole("button", { name: "Look", exact: true }).click();
      const panel = page.locator("[data-look-panel]");
      // Density is tried on in the preview and kept with the theme by Apply; motion is written at once.
      await panel.getByLabel("Density", { exact: true }).selectOption("compact");
      await panel.getByLabel("Motion", { exact: true }).selectOption("lively");
      await last
        .getByText("Set the look: lively motion")
        .first()
        .waitFor({ timeout: 60000 * P });
      const themes = panel.getByRole("list", { name: "Themes" });
      // The project's own theme has its card, named with its file.
      await themes
        .getByRole("button", { name: "Use Forest theme", exact: true })
        .getByText("themes/forest.yml", { exact: false })
        .waitFor();
      // The theme swaps a font package, so the app's server restarts: the preview keeps the last
      // page on screen meanwhile (never an empty panel) and says Updating… from the start.
      await page.locator('iframe[title="App preview"]').waitFor();
      await page.evaluate(() => {
        const watch = { gaps: 0, updating: false };
        window.__previewWatch = watch;
        window.__previewTimer = setInterval(() => {
          // The new page, or the last ready one kept on screen while it loads.
          if (
            !document.querySelector('iframe[title="App preview"], iframe[title="Previous preview"]')
          )
            watch.gaps++;
          for (const el of document.querySelectorAll("span"))
            if (el.textContent === "Updating…") watch.updating = true;
        }, 50);
      });
      await themes.getByRole("button", { name: "Use Playful theme", exact: true }).click();
      await panel.getByRole("button", { name: "Apply", exact: true }).click();
      await last
        .getByText("Use the Playful theme")
        .first()
        .waitFor({ timeout: 60000 * P });
      await themes
        .getByRole("button", { name: "Use Playful theme", exact: true, pressed: true })
        .waitFor({ timeout: 60000 * P });
      await page.getByText("Updating…").waitFor({ state: "hidden", timeout: 120000 * P });
      const watch = await page.evaluate(() => {
        clearInterval(window.__previewTimer);
        return window.__previewWatch;
      });
      if (watch.gaps)
        throw new Error(`the preview was empty in ${watch.gaps} checks during the restart`);
      if (!watch.updating) throw new Error("the preview never said Updating…");
      await closeLookPanel(page);
    },
  );
  // Every app has every theme's font, so a theme never needs an install (a hosted workspace
  // could not fetch one).
  await step("a theme and its undo change no package: its font was installed already", async () => {
    const before = readFileSync(join(dir, "package.json"), "utf8");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await status.getByText(/Undid: Use the Playful theme/).waitFor({ timeout: 60000 * P });
    if (readFileSync(join(dir, "package.json"), "utf8") !== before)
      throw new Error("the theme changed package.json");
    const after = JSON.parse(before).dependencies;
    if (Object.keys(after).filter((name) => name.startsWith("@fontsource-variable/")).length < 3)
      throw new Error("package.json does not list every theme's font");
    for (const name of Object.keys(after))
      if (!existsSync(join(dir, "node_modules", name))) throw new Error(`${name} is not installed`);
  });
  await step(
    "a page that comes without its stylesheet is loaded again, then starts the preview again, once for each change (finding 3, T1164)",
    async () => {
      const unstyled = async () =>
        (await (await fetch(`${base}/api/logs`)).json()).filter((l) => l.startsWith(UNSTYLED))
          .length;
      const before = await unstyled();
      // A page that had its stylesheet never said otherwise before this step.
      if (before) throw new Error(`the preview was started again ${before} times for no reason`);
      // As the preview editor says it when the theme's variables are missing once the page loaded.
      // Run in the page, waiting out a frame that is between two pages; any other error is
      // the step's own and fails it at once.
      const between = /Timeout|context was destroyed|detached|Target closed|navigat/i;
      const inPage = async (fn, what) => {
        for (const deadline = Date.now() + 120000 * P; ; ) {
          if (Date.now() > deadline) throw new Error(what);
          const done = await preview
            .locator("body")
            .evaluate(fn, undefined, { timeout: 2000 })
            .then(() => true)
            .catch((e) => {
              if (!between.test(String(e?.message ?? e))) throw e;
              return false;
            });
          if (done) return;
          await new Promise((r) => setTimeout(r, 500));
        }
      };
      const say = () =>
        inPage(
          () => window.parent.postMessage({ source: "smithable-preview", type: "unstyled" }, "*"),
          "the preview could not say it is unstyled",
        );
      // Marks the page and says it in one evaluation, so the page waited away is the one that spoke.
      const markAndSay = () =>
        inPage(() => {
          window.smOldPage = true;
          window.parent.postMessage({ source: "smithable-preview", type: "unstyled" }, "*");
        }, "the preview could not say it is unstyled");
      // The undo before reloads the preview (without a restart, a second later): until Studio
      // has had its "changed" the undo is the change under way, and a frame still loading is
      // about:blank, whose messages carry Studio's own origin and are rightly not the preview's.
      await page.getByText("Updating…").waitFor({ state: "hidden", timeout: 120000 * P });
      await preview.locator("body[data-hydrated]").waitFor({ timeout: 120000 * P });
      // The first time the page is only loaded again: the server may have been rebuilding.
      // A page that is not the one marked before: the old page still says it is hydrated while
      // its replacement loads, and a frame between the two has no body for a while.
      const freshPage = async (what) => {
        for (const deadline = Date.now() + 120000 * P; ; ) {
          if (Date.now() > deadline) throw new Error(what);
          const fresh = await preview
            .locator("body")
            .evaluate((body) => !window.smOldPage && body.dataset.hydrated === "true", undefined, {
              timeout: 2000,
            })
            .catch((e) => {
              if (!between.test(String(e?.message ?? e))) throw e;
              return false;
            });
          if (fresh) return;
          await new Promise((r) => setTimeout(r, 500));
        }
      };
      await markAndSay();
      await freshPage("the unstyled page was not loaded again");
      if ((await unstyled()) !== before) throw new Error("the first unstyled page restarted");
      await markAndSay();
      for (const deadline = Date.now() + 30000 * P; (await unstyled()) === before; ) {
        if (Date.now() > deadline) throw new Error("the preview was not started again");
        await new Promise((r) => setTimeout(r, 500));
      }
      // It comes back as a new page; said again without a change in between, it is not started
      // again.
      await freshPage("the restarted preview did not come back");
      // Studio asks for a start as it hears a page say it: once it has heard both, the check's own
      // start is asked for after any of theirs.
      await page.evaluate(() => {
        window.smHeard = 0;
        window.addEventListener("message", (e) => {
          if (e.data?.source === "smithable-preview" && e.data.type === "unstyled")
            window.smHeard++;
        });
      });
      await say();
      await say();
      await page.waitForFunction(() => window.smHeard === 2, undefined, { timeout: 30000 * P });
      await inPage(() => {
        window.smOldPage = true;
      }, "the preview could not be marked");
      await startsWithOneMore(base);
      if ((await unstyled()) !== before + 2)
        throw new Error("the preview was started again twice for one change");
      await freshPage("the preview started for the check did not come back");
    },
  );
  await step(
    "a theme pasted in the Look tab is checked, added as a file and used; undo removes it",
    async () => {
      await page.getByRole("button", { name: "Look", exact: true }).click();
      const look = page.locator("[data-look-panel]");
      await look.getByText("Add a theme").click();
      await look
        .getByRole("textbox", { name: "Theme", exact: true })
        .fill("smithableTheme: 0.1\nname: moss\nlight:\n  primary: nope\n");
      await look
        .getByRole("button", { name: "Add and use for the whole app", exact: true })
        .click();
      await page
        .getByText(/The theme is refused/)
        .first()
        .waitFor({ timeout: 60000 * P });
      const forest = readFileSync(join(dir, "themes/forest.yml"), "utf8");
      await look
        .getByRole("textbox", { name: "Theme", exact: true })
        .fill(forest.replace("name: forest", "name: moss"));
      await look
        .getByRole("button", { name: "Add and use for the whole app", exact: true })
        .click();
      await last
        .getByText("Add theme moss and use it")
        .first()
        .waitFor({ timeout: 60000 * P });
      if (!existsSync(join(dir, "themes/moss.yml"))) throw new Error("no themes/moss.yml");
      await page
        .getByRole("list", { name: "Themes" })
        .getByRole("button", { name: "Use Moss theme", exact: true, pressed: true })
        .waitFor({ timeout: 60000 * P });
      await closeLookPanel(page);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await status.getByText(/Undid: Add theme moss/).waitFor({ timeout: 60000 * P });
      if (existsSync(join(dir, "themes/moss.yml"))) throw new Error("undo left themes/moss.yml");
    },
  );

  await step(
    "a greeting to Smith is answered like a chat, with something to try, changes nothing, and is kept by Studio",
    async () => {
      const before = (await project()).files.spec;
      // Speech checks already left a greeting in the thread. Wait for this request's save,
      // so its late answer cannot clear the next question after these assertions see the old one.
      await page.getByLabel("Describe a change").fill("Hi");
      const { body: kept } = await receipt(
        page,
        "/api/said",
        () => page.getByRole("button", { name: "Send", exact: true }).click(),
        (sent) => sent?.request === "Hi",
      );
      await page
        .getByRole("button", { name: "Working…", exact: true })
        .waitFor({ state: "hidden", timeout: 30000 * P });
      await page
        .getByRole("list", { name: "Thread" })
        .getByText(/Hello! I'm Smith\. Tell me what to change in Acme CRM/)
        .last()
        .waitFor({ timeout: 30000 * P });
      if ((await project()).files.spec !== before) throw new Error("the spec changed");
      // Studio keeps the thread while it runs, for a reload or another tab (A 152).
      if (!kept.said.some((line) => line.request === "Hi" && /^Hello! I'm Smith/.test(line.reply)))
        throw new Error(`Studio kept ${JSON.stringify(kept)}`);
    },
  );
  await step("a question about the app is answered from the spec, not applied", async () => {
    const before = (await project()).files.spec;
    await page.getByLabel("Describe a change").fill("Who can add orders?");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText("Admins can add orders.").waitFor({ timeout: 30000 * P });
    // A question is looked up in the docs too: what they say, or that they cannot be reached.
    await page.getByRole("region", { name: "From the docs" }).waitFor({ timeout: 30000 * P });
    if ((await project()).files.spec !== before) throw new Error("the spec changed");
  });
  await step(
    "a change that deletes data is proposed first, and Discard leaves it in Smith's thread",
    async () => {
      await page.getByLabel("Describe a change").fill("Customers without notes");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      const proposal = page.getByRole("region", { name: "Proposal" });
      await proposal.getByText("(loses data)").waitFor({ timeout: 30000 * P });
      // What it will do to the records there now, above Apply (change-verified.md §5.2, A 236).
      await proposal
        .getByRole("region", { name: "What else it touches" })
        .getByText(/notes/)
        .first()
        .waitFor({ timeout: 30000 * P });
      // The app moves before Apply: the plan is not applied as shown, but asked again (§4.1).
      await op("setFilters", { page: "orders", fields: ["status", "shippingMethod"] });
      const notes = () => readFileSync(join(dir, "smithable.yml"), "utf8").includes("notes:");
      if (!notes()) throw new Error("the CRM has no notes field to start with");
      await proposal.getByRole("button", { name: "Apply" }).click();
      await page
        .getByText("The app changed since this was proposed.", { exact: false })
        .waitFor({ timeout: 30000 * P });
      if (!notes()) throw new Error("a stale plan was applied");
      await op("setFilters", { page: "orders", fields: ["status"] });
      await proposal.getByRole("button", { name: "Discard" }).click();
      await page
        .getByRole("list", { name: "Thread" })
        .getByText("Discarded.")
        .last()
        .waitFor({ timeout: 30000 * P });
    },
  );
  await step(
    "a look no setting gives: where is asked each time, the bar shows it, Discard leaves no trace, Apply and undo (T3060)",
    async () => {
      const styles = join(dir, "src", "custom", "styles.css");
      const read = () => (existsSync(styles) ? readFileSync(styles, "utf8") : "");
      const before = read();
      const sheet = page.frameLocator('iframe[title="App preview"]').locator("#sm-style-rule");
      const ask = async () => {
        await page.getByLabel("Describe a change").fill("Make the card text darker");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        const proposal = page.getByRole("region", { name: "Proposal" });
        await proposal.getByText("Where should this look apply?").waitFor({ timeout: 30000 * P });
        await proposal.getByRole("button", { name: "Everywhere", exact: true }).click();
        const bar = page.getByTestId("style-bar");
        await bar.getByText("Darker card text.", { exact: false }).waitFor({ timeout: 30000 * P });
        await bar
          .getByRole("list", { name: "Warnings" })
          .getByText(/^Shown at: /)
          .waitFor();
        await sheet.waitFor({ state: "attached", timeout: 30000 * P });
        return bar;
      };
      const first = await ask();
      await first.getByRole("button", { name: "Discard", exact: true }).click();
      await first.waitFor({ state: "detached" });
      await sheet.waitFor({ state: "detached", timeout: 30000 * P });
      if (read() !== before) throw new Error("Discard wrote styles.css");
      // Asked again: the question comes each time, never remembered.
      const second = await ask();
      await second.getByRole("button", { name: "Apply", exact: true }).click();
      await second.waitFor({ state: "detached", timeout: 60000 * P });
      if (!read().includes("color: #555555;")) throw new Error("Apply did not write the rule");
      await undoNewest();
      if (read() !== before) throw new Error("undo left the rule in styles.css");
    },
  );
  await step(
    "describe a change: one that loses no data is made at once, and traced with its model",
    async () => {
      await page
        .getByLabel("Describe a change")
        .fill("A mobile number for every customer would help");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      // Every proposal is shown first and waits for Apply, losing data or not.
      const shown = page.getByRole("region", { name: "Proposal" });
      await shown
        .getByText("Customers: add a mobile (a phone number)")
        .waitFor({ timeout: 60000 * P });
      await shown.getByRole("button", { name: "Discard" }).waitFor();
      await shown.getByLabel("Refine the proposal").waitFor();
      await shown.getByRole("button", { name: "Apply" }).click();
      // The email pick made Customer.email required. All five CRM tests create a customer
      // without it. Smith reports that failure beside the saved change, never a premature Done.
      const reply = page
        .getByText(/^Answered by fake-model, cost .*The change was saved\. 5 of 5 tests failed\./)
        .first();
      await reply.waitFor({ timeout: 60000 * P });
      const id = (await project()).trace[0].id;
      const results = await (
        await fetch(`${base}/api/verified`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-smithable": "1" },
          body: JSON.stringify({ ids: [id] }),
        })
      ).json();
      const tests = results[id]?.checks.find((c) => c.id === "tests");
      const failed = tests?.evidence?.failures ?? [];
      const names = [
        "the first is due today, each next one so many days later",
        "at least one, at most a year of weeks",
        "a visitor plans none",
        "a customer is quiet until they order, and a cancelled order does not count",
        "an order counts for 90 days from when it was placed",
      ];
      if (
        failed.length !== names.length ||
        !names.every((name) => failed.some((f) => f.startsWith(`${name} (src/custom/`)))
      )
        throw new Error(`expected the five CRM tests, got ${JSON.stringify(failed)}`);
      const summary = `5 of 5 tests failed. ${failed.slice(0, 3).join(", ")} and 2 more.`;
      if (!(await reply.innerText()).includes(summary))
        throw new Error("Smith did not name the first three failed tests and count the rest");
      // The change itself is told once, by the thread's line from the change log (T1603).
      if (
        await page.getByText(/^Done: Customers: added a mobile.*\. (Done by|By) fake-model/).count()
      )
        throw new Error("Smith's reply tells the change again beside the thread's line");
      // Told once in the thread, by its line from the change log (the thread can be on screen
      // twice, in his window and his floating panel: the first).
      const told = page
        .getByRole("list", { name: "Thread" })
        .first()
        .getByText(/Customers: added a mobile \(a phone number\)/);
      await told.first().waitFor({ timeout: 60000 * P });
      if ((await told.count()) !== 1) throw new Error("The thread tells the change more than once");
      await trace
        .getByText("Customers: added a mobile (a phone number)")
        .waitFor({ timeout: 60000 * P });
      // Free building paused on the hosted service (T746): said in Smith's place, with when it
      // continues and an invite link, not as an error; and a change by rule still works after.
      await page.getByLabel("Describe a change").fill("Make the paused gateway answer this");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await page
        .getByText(/You have used this day's free building with a model\. It continues /)
        .first()
        .waitFor({ timeout: 60000 * P });
      // The history records who made the saved change and what it cost (T721).
      await trace
        .locator("[data-receipt]")
        .filter({ hasText: /^Done by fake-model, cost / })
        .first()
        .waitFor({ timeout: 30000 * P });
      // Without the model's use or cost under it (Johan, 2026-10-23).
      if (await trace.getByText(/ tokens/).count())
        throw new Error("Changes shows a model's tokens");
      // What it verified under Smith's line: the change, its data and the failed tests.
      // Smith's thread can be on screen twice (his window and his floating panel): the first.
      const verified = page
        .getByRole("list", { name: "Thread" })
        .locator("[data-verified]")
        .first();
      await verified
        .getByText(/^Change applied\. Data preserved\. /)
        .waitFor({ timeout: 30000 * P });
      await verified.getByRole("button").first().click();
      await verified.getByRole("list", { name: "What was checked" }).waitFor();
      await verified.getByRole("button", { name: "Test it" }).waitFor();
      // And under its line in Changes.
      await trace
        .locator("[data-verified]")
        .first()
        .getByText(/^Change applied\. /)
        .waitFor({ timeout: 30000 * P });
      // Without Code mode the same is said to an owner (T5762); then the mode and the windows as before.
      const settings = await toolbarAction(page, "All settings");
      const wasOpen = (await settings.getAttribute("aria-pressed")) === "true";
      await openSettings(page);
      await page.locator("[data-part=code-mode]").uncheck();
      if (!wasOpen) await (await toolbarAction(page, "All settings")).click();
      await verified
        .getByText(/^Saved\. Your records were kept\. /)
        .waitFor({ timeout: 10000 * P });
      await verified
        .getByRole("list", { name: "What was checked" })
        .getByText(summary, { exact: true })
        .waitFor({ timeout: 10000 * P });
      await codeModeOn();
      if (!wasOpen) await (await toolbarAction(page, "All settings")).click();
      // Opened, it says what changed in words.
      await trace.getByRole("button", { name: /^(?:#\d+ )?Customers: added a mobile/ }).click();
      await trace
        .getByRole("region", { name: "What changed" })
        .getByText(/a mobile \(a phone number\)/)
        .waitFor({ timeout: 60000 * P });
    },
  );
  await step(
    "Smith's ready prompts are answered by Studio: what to do next, help to add, how to publish",
    async () => {
      // Smith greets as an assistant does, by rule, with the app's name.
      await page
        .getByText(/^Hi! How can I help you with your .+ app\?$/)
        .waitFor({ timeout: 10000 * P });
      await page.getByText("Suggested topics", { exact: true }).waitFor();
      if (await page.getByRole("button", { name: "How do I publish?" }).isVisible())
        throw new Error("suggested topics are open by default");
      const prompts = await openSuggestedTopics(page);
      await prompts.getByRole("button", { name: "How do I publish?" }).click();
      const how = page.getByRole("region", { name: "How to publish" });
      if (
        (await how.getByRole("link", { name: "Self-hosting" }).getAttribute("href")) !==
        "https://docs.smithable.ai/self-host.html"
      )
        throw new Error("How do I publish? does not lead to the self-hosting page");
      // The answer is the thread's last line, in view (A 200).
      if (!(await how.evaluate((el) => el.parentElement?.lastElementChild === el)))
        throw new Error("the ready prompt's answer is not the thread's last line");
      await prompts.getByRole("button", { name: "Help me add…" }).click();
      const box = page.getByLabel("Describe a change");
      if ((await box.inputValue()) !== "Help me add ")
        throw new Error("Help me add did not start the request");
      // The cursor follows a moment later, once the words are in.
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label")?.startsWith("Describe a change"),
        null,
        { timeout: 5000 * P },
      );
      // Words in the box rest the prompts until they are sent or cleared (Johan, 2026-10-27),
      // and the prompts say so.
      if (!(await prompts.getByRole("button", { name: "How do I publish?" }).isDisabled()))
        throw new Error("the ready prompts stay active while words are in the box");
      await prompts.getByText("Send or clear the box to use these.").waitFor();
      await page.getByLabel("Describe a change").fill("");
    },
  );
  await step(
    "phone edge arrows and Studio swipes move between Smith, the app and settings",
    async () => {
      await page.setViewportSize({ width: 800, height: 900 });
      const edge = (name) => page.getByRole("button", { name, exact: true });
      if (await edge("Show the app").isVisible()) await edge("Show the app").click();
      await page.waitForFunction(() => {
        const frame = document
          .querySelector('iframe[title="App preview"]')
          ?.getBoundingClientRect();
        return frame && Math.abs(frame.left) < 2 && frame.width > 700;
      });
      await edge("Show settings").click();
      await codeModeOn();
      await page.getByRole("tab", { name: "Code", exact: true }).click();
      await page.waitForFunction(() => {
        const code = document.querySelector('section[aria-label="Code"]')?.getBoundingClientRect();
        return code && code.left >= 0 && code.right <= innerWidth + 1 && code.width > 760;
      });
      await edge("Show Smith").click();
      await page.getByRole("tab", { name: "Smith", exact: true }).click();
      await page.getByLabel("Describe a change").waitFor();
      const swipe = async (selector, by) =>
        page.evaluate(
          ({ selector, by }) => {
            const element = document.querySelector(selector);
            const box = element.getBoundingClientRect();
            const y = box.top + box.height / 2;
            const x = box.left + box.width / 2;
            const at = (type, dx) =>
              element.dispatchEvent(
                new PointerEvent(type, {
                  bubbles: true,
                  pointerType: "touch",
                  isPrimary: true,
                  clientX: x + dx,
                  clientY: y,
                }),
              );
            at("pointerdown", 0);
            for (let i = 1; i <= 10; i++) at("pointermove", (by * i) / 10);
            at("pointerup", by);
          },
          { selector, by },
        );
      await swipe('[data-guide="change"]', -400);
      await edge("Show Smith").waitFor();
      await checkAppOwnsPhoneSwipe(page);
      await swipe("[data-preview-page]", 400);
      await edge("Show the app").waitFor();
      await page.getByRole("tab", { name: "Changes", exact: true }).click();
      await page.getByRole("list", { name: "Change trace" }).waitFor();
      await page.getByRole("tab", { name: "Smith", exact: true }).click();
      await edge("Show settings").click();
      await page.getByRole("tab", { name: "No code", exact: true }).click();
      await page.getByRole("tab", { name: "Behavior", exact: true }).waitFor();
      await page.setViewportSize({ width: 1920, height: 1000 });
    },
  );
  await step(
    "Phone toolbar keeps primary controls within the screen and More is keyboard accessible",
    async () => {
      // The preview's page survives the breakpoint both ways, not loaded again (white meanwhile).
      const previewPage = () =>
        page
          .locator('iframe[title="App preview"]')
          .elementHandle()
          .then((e) => e?.contentFrame());
      await (await previewPage())?.evaluate(() => {
        window.smithableKept = true;
      });
      // The top bar in three groups (T1693): what acts on the app, Review and Publish, Help and More.
      const order = await page
        .locator("[data-studio-header]")
        .evaluate((bar) =>
          [...bar.querySelectorAll("button[aria-label], [data-toolbar-divider]")].map((e) =>
            e.hasAttribute("data-toolbar-divider") ? "|" : e.getAttribute("aria-label"),
          ),
        );
      const groups = order
        .join(",")
        .split("|")
        .map((g) => g.split(",").filter(Boolean));
      if (
        groups.length !== 3 ||
        !["Select", "Outbox", "All settings"].every((n) => groups[0].includes(n)) ||
        !groups[1].includes("Publish") ||
        !(groups[2].includes("Help") && groups[2].includes("More"))
      )
        throw new Error(`the top bar is not in three groups: ${order.join(" ")}`);
      if ((await page.locator("[data-studio-header] button[aria-label=More]").innerText()).trim())
        throw new Error("More shows a word, not its three dots");
      await page.setViewportSize({ width: 390, height: 844 });
      const header = page.locator("[data-studio-header]");
      const more = header.getByRole("button", { name: "More", exact: true });
      await more.press("Enter");
      const extras = header.getByRole("group", { name: "More Studio controls", exact: true });
      await extras.getByRole("button", { name: "Outbox", exact: true }).waitFor();
      const fits = await header.evaluate((element) => element.scrollWidth <= window.innerWidth);
      if (!fits) throw new Error("toolbar overflows a phone");
      await extras.getByRole("button", { name: "Help", exact: true }).press("Enter");
      const help = page.getByRole("dialog", { name: "Help", exact: true });
      await help.getByRole("button", { name: "Close", exact: true }).press("Enter");
      await focusReturned(more, "Help did not return focus to More");
      await page.setViewportSize({ width: 1920, height: 1000 });
      await page.waitForFunction(() =>
        document.querySelector('iframe[title="App preview"]')?.closest(".contents"),
      );
      if (!(await (await previewPage())?.evaluate(() => window.smithableKept === true)))
        throw new Error("the preview was loaded again when the screen changed width");
    },
  );
  await step("the preview keeps its address when settings open or close", async () => {
    await openPreview("/orders");
    await preview.getByRole("heading", { name: "Orders" }).waitFor({ timeout: 60000 * P });
    // Navigating inside the app (opening an order) shows in the address.
    // A click before the reloaded page is ready does nothing: try again, a few times.
    for (let attempt = 1; ; attempt++) {
      // The table's title or a card's: whichever is visible (both exist; one is hidden by width).
      await preview
        .getByRole("button", { name: "ORD-1008" })
        .filter({ visible: true })
        .first()
        .click();
      try {
        await page.waitForFunction(
          () =>
            /^\/orders\/\d+$/.test(
              document.querySelector('input[aria-label="Preview address"]')?.value ?? "",
            ),
          null,
          { timeout: 5000 * P },
        );
        break;
      } catch (error) {
        if (attempt === 3) throw error;
      }
    }
    const opened = await page.getByLabel("Preview address").inputValue();
    await firstWindow("code");
    await page.getByRole("region", { name: "Code" }).waitFor();
    if ((await page.getByLabel("Preview address").inputValue()) !== opened)
      throw new Error("the preview lost its page when Code came first");
    await preview.getByRole("heading", { name: "ORD-1008" }).waitFor({ timeout: 5000 * P });
    await (await toolbarAction(page, "All settings")).click();
    await page.getByRole("region", { name: "Code", exact: true }).waitFor({ state: "detached" });
    await preview.getByRole("heading", { name: "ORD-1008" }).waitFor({ timeout: 5000 * P });
    await firstWindow("nocode");
    await preview.getByRole("heading", { name: "ORD-1008" }).waitFor({ timeout: 5000 * P });
  });
  await step(
    "a field picked in the preview opens Behavior at it; Code keeps its file, cursor and unsaved edit across a window change and a reload",
    async () => {
      await openPreview("/customers/new");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const email = page
        .getByRole("region", { name: "What the app does" })
        .locator(`details[open][data-path$='"email"]']`);
      // The page in select mode before the pick: one the dev server reloads after the last change
      // shows its fields before its editor knows the mode, so a click then is a plain click.
      for (let attempt = 1; ; attempt++) {
        await livePreview(page)
          .locator("html[data-sm-selecting]")
          .waitFor({ state: "attached", timeout: 60000 * P });
        await preview
          .locator('[data-sm-concept="field:Customer.email"]')
          .click({ timeout: 60000 * P });
        try {
          await email.first().waitFor({ timeout: 10000 * P });
          break;
        } catch (error) {
          if (attempt === 2) throw error;
        }
      }
      await page.getByRole("button", { name: "Select", exact: true }).click();
      // A reload keeps the place (the browser tab's session), also once Studio has heard which page
      // the preview is on: the preview says so again each time it is told of Select.
      await page.reload();
      await email.first().waitFor({ timeout: 30000 * P });
      await preview
        .locator('[data-sm-concept="field:Customer.email"]')
        .waitFor({ timeout: 60000 * P });
      await page.evaluate(() => {
        window.smithableHeard = new Promise((heard) => {
          window.addEventListener("message", (e) => {
            if (e.data?.source === "smithable-preview" && e.data.type === "navigated")
              requestAnimationFrame(() => requestAnimationFrame(heard));
          });
        });
      });
      await page.getByRole("button", { name: "Select", exact: true }).click();
      const place = await page.evaluate(async () => {
        await window.smithableHeard;
        return JSON.parse(sessionStorage.getItem("smithable:place") ?? "{}").nocode;
      });
      await page.getByRole("button", { name: "Select", exact: true }).click();
      if (place?.selection?.concept !== "field:Customer.email")
        throw new Error(`the reload lost the picked field: ${JSON.stringify(place)}`);
      await firstWindow("code");
      await page.getByLabel("File", { exact: true }).selectOption("smithable.ux.yml");
      // Beside the file, its part of the spec reference, following the file chosen.
      const howTo = await page
        .getByRole("link", { name: "How this file is written" })
        .getAttribute("href");
      if (!howTo?.endsWith("spec.html#smithableuxyml-how-the-app-looks"))
        throw new Error(`the ux file links to ${howTo}`);
      const ux = page.getByLabel("smithable.ux.yml", { exact: true });
      const saved = await ux.evaluate((e) => e.value);
      await ux.focus();
      await ux.evaluate((e) => e.setSelectionRange(0));
      // An edit with a problem (a key the file does not know): leaving cannot save it, so it is
      // kept as a draft.
      await page.keyboard.type("x");
      const kept = async (when) => {
        const editor = page.getByLabel("smithable.ux.yml", { exact: true });
        await editor.waitFor({ timeout: 30000 * P });
        if ((await page.getByLabel("File", { exact: true }).inputValue()) !== "smithable.ux.yml")
          throw new Error(`${when}: another file is open`);
        if ((await editor.evaluate((e) => e.value)) !== `x${saved}`)
          throw new Error(`${when}: the unsaved edit is gone`);
        if ((await editor.evaluate((e) => e.selectionStart)) !== 1)
          throw new Error(`${when}: the cursor moved`);
      };
      await firstWindow("nocode");
      await firstWindow("code");
      await kept("after No code and back");
      // The browser asks before a reload loses an unsaved edit; here it is kept, so leave.
      const leave = (dialog) => dialog.accept();
      page.on("dialog", leave);
      await page.reload();
      page.off("dialog", leave);
      await kept("after a reload");
      // The edit taken back is no edit: nothing is kept.
      await page.getByLabel("smithable.ux.yml", { exact: true }).evaluate((e, text) => {
        e.value = text;
      }, saved);
      // The ux file says where its choices have controls, with a way there.
      await page.getByRole("button", { name: "Open Look" }).click();
      const lookPanel = page.locator("[data-look-panel]");
      await lookPanel.waitFor({ timeout: 10000 * P });
      await closeLookPanel(page);
      await firstWindow("code");
      await page.getByLabel("File", { exact: true }).selectOption("smithable.yml");
      await firstWindow("nocode");
      await sub("Behavior");
    },
  );
  await step(
    "Select with Code first: a text opens its line in the content file, a field its lines in smithable.yml",
    async () => {
      await firstWindow("code");
      await openPreview("/customers");
      await page.getByRole("button", { name: "Select", exact: true }).click();
      // The page in the frame is in select mode before anything is clicked: a click before it is
      // the app's own (a new frame after Go hears of select mode only once it has loaded).
      const selecting = () =>
        livePreview(page)
          .locator("html[data-sm-selecting]")
          .waitFor({ state: "attached", timeout: 60000 * P });
      await selecting();
      const editorText = async (file) => {
        await page.getByLabel(file, { exact: true }).waitFor({ timeout: 10000 * P });
        if ((await page.getByLabel("File", { exact: true }).inputValue()) !== file)
          throw new Error(`another file is open than ${file}`);
        return page
          .getByLabel(file, { exact: true })
          .evaluate((e) => e.value.slice(e.selectionStart, e.selectionEnd));
      };
      const subtitle = preview.locator('[data-sm-text="pages.customers.subtitle"]');
      await subtitle.click({ timeout: 60000 * P });
      const text = await editorText("smithable.content.yml");
      if (text !== "Keep every relationship in view.")
        throw new Error(`the content file shows "${text}", not the subtitle`);
      // Not changed in place, as it is with No code shown.
      if (await subtitle.evaluate((e) => e.isContentEditable))
        throw new Error("the text became editable with Code first");
      await openPreview("/customers/new");
      await selecting();
      await preview
        .locator('[data-sm-concept="field:Customer.email"]')
        .click({ timeout: 60000 * P });
      const field = await editorText("smithable.yml");
      if (!field.trim().startsWith("email:")) throw new Error(`smithable.yml shows "${field}"`);
      await page.getByRole("button", { name: "Select", exact: true }).click();
      await firstWindow("nocode");
    },
  );
  // The log's last line before the undo: the next step reads only what came after it, since a
  // start before the undo (a page reloaded without its stylesheet) can still be in the log.
  let beforeUndo;
  await step("Ctrl+Z outside a text field undoes the last change", async () => {
    beforeUndo = (await (await fetch(`${base}/api/logs`)).json()).at(-1);
    await page.locator("header").first().click();
    await page.keyboard.press("Control+z");
    // The field may be published: what the next publish would delete is said, and asked.
    await page
      .getByRole("alert")
      .filter({ hasText: /the next publish deletes the .* values on customers/ })
      .getByRole("button", { name: "Undo anyway", exact: true })
      .click({ timeout: 60000 * P });
    await last
      .getByText("Undid: Customers: added a mobile (a phone number)")
      .first()
      .waitFor({ timeout: 60000 * P });
  });
  // A start is 15 s in a hosted workspace: after an undo the preview opens the database that
  // was put back, in the process it runs in, and is not started again.
  await step("an undo does not start the preview again", async () => {
    if (!(await answers(`http://localhost:${port + 1}/health`, { seconds: 10 })))
      throw new Error("the preview does not answer after the undo (waited 10 seconds)");
    const starts = await startsWithOneMore(base, (lines) =>
      lines.slice(lines.lastIndexOf(beforeUndo) + 1),
    );
    if (starts.length !== 1)
      throw new Error(`the undo started the preview again: ${starts.join(" | ")}`);
    await preview.locator("body[data-hydrated=true]").waitFor({ timeout: 120000 * P });
  });
  await step("Redo makes again the change undone, and then has nothing left to redo", async () => {
    const redo = page.getByRole("button", { name: "Redo", exact: true });
    await redo.click();
    // The button is off while Studio works too: first the change made again, then nothing left.
    let newest = "";
    for (const deadline = Date.now() + 90000 * P; ; ) {
      newest = await last.locator("li").first().innerText();
      if (newest.includes("a mobile") && !newest.includes("Undid")) break;
      if (Date.now() > deadline) throw new Error(`after Redo the newest change is ${newest}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    await page
      .locator("header")
      .getByRole("button", { name: "Redo", exact: true, disabled: true })
      .waitFor({ timeout: 30000 * P });
  });
  // Keep the mobile change last for the undo and redo above. Now put the CRM back
  // to accepting a customer without an email and check the new revision's own result.
  await step("the CRM tests pass again once email is optional", async () => {
    await op("changeField", { model: "Customer", field: "email", type: "email unique" });
    const newest = (await project()).trace[0].number;
    await trace
      .locator("[data-change-number]")
      .first()
      .filter({ hasText: `#${newest} ` })
      .waitFor({ timeout: 30000 * P });
    await trace
      .locator("[data-verified]")
      .first()
      .getByText(/The app's own tests passed\./)
      .waitFor({ timeout: 60000 * P });
  });
  await step(
    "an earlier change is undone by its X as a new change; one a later change built on is refused, saying why",
    async () => {
      const count = await changeCount();
      await trace
        .getByRole("button", { name: /^Undo: .*in the customers table/ })
        .first()
        .click();
      await status.getByText(/^Undid: .*customers table/).waitFor({ timeout: 60000 * P });
      if (/columns: \[email, name/.test(readFileSync(join(dir, "smithable.ux.yml"), "utf8")))
        throw new Error("the columns' change was not undone");
      if ((await changeCount()) !== count + 1)
        throw new Error("the earlier change was not undone as a change of its own");
      // The website was renamed later: undoing its adding is refused, and nothing changes.
      await trace.getByRole("button", { name: "Undo: Customers: added a website" }).click();
      const refused = page.getByRole("alert").first();
      await refused.waitFor({ timeout: 60000 * P });
      await refused.getByRole("button", { name: "Dismiss" }).click();
      if ((await changeCount()) !== count + 1) throw new Error("a refused undo changed something");
    },
  );
  await step(
    "a change is named as a milestone, found again with Only milestones, and unnamed (A 232)",
    async () => {
      // The newest change still in place (the newest is the undo before, which is no point to name).
      const entry = trace
        .locator(":scope > li", { has: page.getByRole("button", { name: /^Undo: / }) })
        .first();
      await entry.locator("button[aria-expanded]").first().click(); // the line, before its verified line
      // What its undo puts back is said, the files and whether the records go back too.
      await entry.locator("[data-undo-restores]").waitFor({ timeout: 60000 * P });
      await entry.getByLabel("Milestone name").fill("First look");
      await entry.getByRole("button", { name: "Name it" }).click();
      await trace.getByText("Milestone: First look").waitFor({ timeout: 60000 * P });
      const tags = () =>
        spawnSync("git", ["tag", "-l", "milestone/*"], {
          cwd: dir,
          encoding: "utf8",
        }).stdout.trim();
      if (tags() !== "milestone/first-look") throw new Error(`tags: ${tags()}`);
      const only = page.getByLabel("Only milestones (1)");
      await only.check();
      if ((await trace.locator(":scope > li").count()) !== 1)
        throw new Error("Only milestones shows other changes");
      await only.uncheck();
      await entry.getByRole("button", { name: "Not a milestone" }).click();
      await trace
        .getByText("Milestone: First look")
        .waitFor({ state: "detached", timeout: 60000 * P });
      if (tags()) throw new Error(`tags left: ${tags()}`);
    },
  );
  await step(
    "Smith tells the history by number, names a milestone, and undoes after one confirmation (A 234)",
    async () => {
      const box = page.getByLabel("Describe a change, or ask a question");
      const say = async (text) => {
        await box.fill(text);
        await box.press("Enter");
      };
      const history = page.getByRole("region", { name: "The history" });
      const spec = () => readFileSync(join(dir, "smithable.yml"), "utf8");
      const before = spec();
      // A change of its own, so the undo takes back nothing another step needs; Studio has it
      // before Smith is asked (its number first in Changes).
      await op("setFilters", { page: "orders", fields: ["status", "shippingMethod"] });
      const newest = (await (await fetch(`${base}/api/project`)).json()).trace[0].number;
      await trace
        .locator("[data-change-number]")
        .first()
        .filter({ hasText: `#${newest} ` })
        .waitFor({ timeout: 30000 * P });
      await (await openSuggestedTopics(page))
        .getByRole("button", { name: "What have I changed?" })
        .click({ timeout: 30000 * P });
      // The lines start with their numbers, newest first, and say what undo puts back.
      const first = history.locator("[data-history-line]").first();
      await first.waitFor({ timeout: 30000 * P });
      if (!/^#\d+ .*Undoing it puts back the app's files/.test(await first.innerText()))
        throw new Error(`the first line: ${await first.innerText()}`);
      const number = /^#(\d+)/.exec(await first.innerText())?.[1];
      if (Number(number) !== newest)
        throw new Error(`the newest line is #${number}, not #${newest}`);
      // Changes shows the same number on its line.
      await trace
        .locator("[data-change-number]", { hasText: `#${number}` })
        .first()
        .waitFor();
      await say("name this a milestone Smith's mark");
      await trace.getByText("Milestone: Smith's mark").waitFor({ timeout: 30000 * P });
      await say("remove the milestone smiths mark");
      await trace
        .getByText("Milestone: Smith's mark")
        .waitFor({ state: "detached", timeout: 30000 * P });
      // No keeps it; Yes undoes it, through the X's route.
      await say("Undo the last change");
      const confirm = page.getByRole("region", { name: "Confirm" });
      await confirm.getByText(`Undo #${number} `).waitFor({ timeout: 30000 * P });
      await confirm.getByRole("button", { name: "No" }).click();
      await history.getByText("Nothing undone.").waitFor();
      await say(`undo #${number}`);
      await confirm.getByRole("button", { name: "Yes" }).click({ timeout: 30000 * P });
      await history.getByText(`Undid: #${number} `).waitFor({ timeout: 60000 * P });
      if (spec() !== before) throw new Error("the undo did not put the spec back");
      await say(`undo #${number}`);
      await history.getByText(`#${number} is undone already`).waitFor({ timeout: 30000 * P });
      // A browser that kept no arrangement opens with Changes closed; Show all opens it. Smith
      // docked (he floats by default, and then Changes waits behind the preview's arrow).
      const fresh = await lookSeen.newPage({ viewport: { width: 1440, height: 900 } });
      try {
        await fresh.addInitScript(() => {
          try {
            localStorage.setItem("smithable:smith", "docked");
          } catch {}
        });
        await fresh.goto(`${base}/?guide=off`);
        // A browser new to the project may get Smith's presentation first.
        const overlay = fresh.getByRole("dialog", { name: /^Smith presents / });
        await fresh
          .getByRole("heading", { name: "Ask Smith", exact: true })
          .or(overlay)
          .first()
          .waitFor({ timeout: 30000 * P });
        if (await overlay.count())
          await overlay.getByRole("button", { name: "Skip", exact: true }).click();
        await fresh.getByRole("heading", { name: "Ask Smith", exact: true }).waitFor();
        const changes = fresh.getByRole("list", { name: "Change trace" });
        if (await changes.count()) throw new Error("Changes is open at first");
        await (await openSuggestedTopics(fresh))
          .getByRole("button", { name: "What have I changed?" })
          .click({ timeout: 30000 * P });
        await fresh
          .getByRole("region", { name: "The history" })
          .getByRole("button", { name: "Show all" })
          .click({ timeout: 30000 * P });
        await changes.waitFor({ timeout: 10000 * P });
      } finally {
        await fresh.close();
      }
    },
  );
  // After the steps on Undo and Redo: it leaves a change undone, which Redo would still make again.
  await step(
    "Smith has an idea when asked: shown with nothing changed, added as one change, undone whole",
    async () => {
      await checkStudioIdea(page, base, {
        topics: () => openSuggestedTopics(page),
        undo: undoNewest,
        patience: P,
      });
    },
  );
  await step(
    "Smith's speech controls sit beside his box, or one line says why speech is off (A 235)",
    async () => {
      await page
        .locator("[data-speech], [data-speech-off]")
        .first()
        .waitFor({ timeout: 30000 * P });
      if (!(await page.locator("[data-speech]").count())) return;
      await page.getByRole("button", { name: /^Mic: / }).waitFor();
      const turnOn = page.getByRole("button", { name: "Turn Smith's voice on", exact: true });
      const turnOff = page.getByRole("button", { name: "Turn Smith's voice off", exact: true });
      const wasOn = await turnOff.isVisible();
      const before = wasOn ? turnOff : turnOn;
      const after = wasOn ? turnOn : turnOff;
      if (!(await before.isEnabled())) return;
      await before.click();
      await after.waitFor();
      // The choice is the browser's, kept for the next visit.
      const kept = await page.evaluate(() => localStorage.getItem("smithable:speech"));
      if (!kept || JSON.parse(kept).sound !== !wasOn)
        throw new Error(`the sound choice is not kept: ${kept}`);
      await after.click();
    },
  );
  await step(
    "a Smith call loads Silero from the docs site's files, checked by their hashes (A 235 step 2)",
    async () => {
      // Its own browser, with a stand-in microphone; docs.smithable.ai answered from the site
      // just built (pnpm site), as the published one will.
      const ears = await chromium.launch({
        args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
      });
      try {
        const context = await seenContext({}, ears);
        const listener = await context.newPage();
        // Headless Chromium may have no system voices. Stub playback and keep real capture and detection.
        await listener.addInitScript(() => {
          window.speechSynthesis.getVoices = () => [
            { name: "Fixture voice", lang: "en-US", localService: true },
          ];
          window.speechSynthesis.speak = (utterance) => queueMicrotask(() => utterance.onend?.());
          window.SpeechSynthesisUtterance = class {
            constructor(text) {
              this.text = text;
            }
          };
        });
        await listener.route("https://docs.smithable.ai/vad/**", (route) => {
          const path = new URL(route.request().url()).pathname;
          return route.fulfill({
            body: readFileSync(join(repo, "site", path)),
            headers: { "access-control-allow-origin": "*" },
          });
        });
        await listener.goto(`${base}/?guide=off`);
        await openSmith(listener);
        const speech = listener.locator("[data-speech]");
        const start = speech.getByRole("button", { name: "Start call", exact: true });
        const end = speech.getByRole("button", { name: "End call", exact: true });
        await start.click();
        await speech.getByRole("button", { name: "Mic: on", exact: true }).waitFor({
          timeout: 30000 * P,
        });
        if (await speech.getByText("A simpler voice detector is in use.", { exact: true }).count())
          throw new Error("Silero's files did not load: the simple detector runs");
        await end.click();
        await start.waitFor();
      } finally {
        await ears.close();
      }
    },
  );
  await step("the Look tab shows smithable.ux.yml as controls, each applied at once", async () => {
    const ux = () => readFileSync(join(dir, "smithable.ux.yml"), "utf8");
    await sub("Content");
    const look = (name) => page.getByRole("region", { name });
    // The app's language: the content file says it, and English is saying nothing.
    const content = () => readFileSync(join(dir, "smithable.content.yml"), "utf8");
    await look("Language").getByLabel("The app's language").selectOption("sv");
    for (let i = 0; !/^language: sv$/m.test(content()); i++) {
      if (i === 60 * P) throw new Error("the language was not set");
      await new Promise((r) => setTimeout(r, 1000));
    }
    await look("Language").getByLabel("The app's language").selectOption("en");
    for (let i = 0; /^language:/m.test(content()); i++) {
      if (i === 60 * P) throw new Error("English did not take the language line away");
      await new Promise((r) => setTimeout(r, 1000));
    }
    // The app's logo (app-logo.md §5): a file from the computer, shown in the preview's frame,
    // then removed. One too small is refused before it is sent, saying what is wanted.
    const tiny = join(dir, "..", "studio-test-tiny.png");
    writeFileSync(tiny, png(1, 1));
    await look("App identity").locator('input[type="file"]').setInputFiles(tiny);
    await look("App identity").getByRole("alert").getByText("at least 64 px").waitFor();
    const mark = join(dir, "..", "studio-test-mark.png");
    writeFileSync(mark, png(64, 64));
    await look("App identity").locator('input[type="file"]').setInputFiles(mark);
    for (let i = 0; !/src: images\/logo\.png/.test(content()); i++) {
      if (i === 60 * P) throw new Error(`no logo in smithable.content.yml:\n${content()}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (!existsSync(join(dir, "public", "images", "logo.png")))
      throw new Error("the logo's file was not written under public/images/");
    // A 138: when the logo never shows, say which half is stale: what the dev server renders
    // for the frame's address and what it gives the browser for the root route.
    await preview
      .locator('img[data-part="logo"][src^="/images/logo.png"] >> visible=true')
      .first()
      .waitFor({ timeout: 60000 * P })
      .catch(async (error) => {
        const at = (await page.locator('iframe[title="App preview"]').getAttribute("src")) ?? "/";
        const app = `http://localhost:${port + 1}`;
        const text = (path) =>
          page
            .context()
            .request.get(new URL(path, app).toString(), { maxRetries: 1 })
            .then(
              (r) => r.text(),
              () => "",
            );
        const html = await text(at);
        const root = await text("/src/routes/__root.tsx");
        throw new Error(
          `no logo in the preview (frame at ${at}; the server's page ${html.includes('data-part="logo"') ? "has" : "lacks"} it, the root module ${/logo/.test(root) ? "has" : "lacks"} it): ${error.message.split("\n")[0]}`,
        );
      });
    await look("App identity").getByRole("button", { name: "Remove" }).click();
    for (let i = 0; /^logo:/m.test(content()); i++) {
      if (i === 60 * P) throw new Error("Remove did not take the logo away");
      await new Promise((r) => setTimeout(r, 1000));
    }
    await look("App identity")
      .getByText("Add a logo")
      .waitFor({ timeout: 60000 * P });
    await page.getByRole("button", { name: "Look", exact: true }).click();
    const densityPanel = page.locator("[data-look-panel]");
    await densityPanel.getByLabel("Density", { exact: true }).selectOption("comfortable");
    await densityPanel.getByRole("button", { name: "Apply", exact: true }).click();
    await last
      .getByText(/comfortable density/)
      .first()
      .waitFor({ timeout: 60000 * P });
    await closeLookPanel(page);
    await sub("Behavior");
    await page.evaluate(() =>
      window.dispatchEvent(
        new CustomEvent("smithable:open-part", {
          detail: { file: "smithable.yml", path: ["models", "Order", "fields", "status"] },
        }),
      ),
    );
    await look("Colors of choices").getByLabel("Color of Draft").first().selectOption("warning");
    await last
      .getByText(/draft/i)
      .first()
      .waitFor({ timeout: 60000 * P });
    await sub("Layout");
    await page.getByLabel("Page to style").selectOption("customers");
    // A second line under a column's value.
    await look("Pages").getByLabel("Second line under Email").first().selectOption("phone");
    for (let i = 0; i < 60 * P && !/email: phone/.test(ux()); i++)
      await new Promise((r) => setTimeout(r, 1000));
    if (!/email: phone/.test(ux())) throw new Error(`no second line in smithable.ux.yml:\n${ux()}`);
    // A change made while another runs is dropped: wait for the trace.
    await last
      .getByText("Show phone under email in the customers table")
      .waitFor({ timeout: 60000 * P });
    const columns = look("Pages").getByRole("list", { name: "Columns of Customers" });
    const before = await changeCount();
    await columns
      .getByRole("button", { name: /^Hide / })
      .last()
      .click();
    await columns
      .getByRole("button", { name: /^Show / })
      .first()
      .waitFor({ timeout: 60000 * P });
    // The last change is done before the next (a change while one runs is not made).
    // (Which columns depends on the fields added before: one change more is enough.)
    for (let i = 0; i < 60 * P && (await changeCount()) === before; i++)
      await new Promise((r) => setTimeout(r, 1000));
    if ((await changeCount()) === before) throw new Error("hiding a column made no change");
    // A list page's view and order, and its form's columns and sections (look.md §1.1–1.3).
    const waitUx = async (re) => {
      for (let i = 0; i < 60 * P && !re.test(ux()); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (!re.test(ux())) throw new Error(`no ${re} in smithable.ux.yml:\n${ux()}`);
    };
    const pages = look("Pages");
    // Native selected-page controls have visible labels and keyboard focus. They use the same
    // project history as chat: one Undo restores the original authored source.
    await page.getByRole("button", { name: "Look", exact: true }).click();
    const menuPanel = page.locator("[data-look-panel]");
    const menu = menuPanel.getByLabel("Menu layout", { exact: true });
    await menu.focus();
    if (!(await menu.evaluate((e) => document.activeElement === e)))
      throw new Error("Menu layout cannot receive keyboard focus");
    const shellBefore = ux();
    await menu.selectOption("topbar");
    await waitUx(/navigation: topbar/);
    await page.getByText("Updating…").waitFor({ state: "hidden", timeout: 120000 * P });
    await closeLookPanel(page);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await status.getByText(/Undid:.*menu/i).waitFor({ timeout: 60000 * P });
    if (ux() !== shellBefore) throw new Error("Undo did not restore the shell's source");
    await pages.getByLabel("Row actions", { exact: true }).selectOption("menu");
    await waitUx(/actions: menu/);
    await pages.getByLabel("Row actions", { exact: true }).selectOption("__inherited");
    for (let i = 0; /actions: menu/.test(ux()); i++) {
      if (i === 60 * P) throw new Error("Row actions did not reset");
      await new Promise((r) => setTimeout(r, 1000));
    }

    await pages
      .getByRole("group", { name: "View of Customers" })
      .getByRole("button", { name: "Cards" })
      .click();
    // The order chosen at once, while the view is still being changed: it waits its turn and
    // is made too (a change made while one runs was once refused, its refusal hidden).
    await pages.getByLabel("Order of Customers").selectOption("-email");
    await waitUx(/view: cards/);
    await waitUx(/sort: -email/);
    await pages.getByText("Form of Customers").click();
    await pages
      .getByRole("group", { name: "Columns of the Customers form" })
      .getByRole("button", { name: "Two columns" })
      .click();
    await waitUx(/columns: 2/);
    await pages.getByLabel("New section of the Customers form").fill("contact");
    await pages.getByRole("button", { name: "Add a section" }).first().click();
    await pages.getByLabel("Section of Email").first().selectOption("contact");
    await waitUx(/name: contact/);
    // A list on the record page as a conversation (conversation.md §2): the orders have no long
    // text to show as the message, so the change is refused in words.
    await pages
      .getByRole("group", { name: "Orders on a record of Customers" })
      .getByRole("button", { name: "Conversation" })
      .click();
    // No code says why, and that nothing was changed.
    const refusal = page
      .locator("[data-validation-notice]")
      .filter({ hasText: /so nothing was changed/ });
    await refusal.waitFor({ timeout: 60000 * P });
    await refusal
      .getByText(/Order cannot be a thread: it has no long text field/)
      .first()
      .waitFor({ timeout: 60000 * P });
    if (/lists:/.test(ux())) throw new Error("a refused conversation changed smithable.ux.yml");
    await refusal.getByRole("button", { name: "Dismiss", exact: true }).click();
    await checkStudioReading(page, dir);
    await sub("Behavior");
  });

  await step("a refusal is said without the files' language (finding 7)", async () => {
    // The shipping cost's formula names the shipping method: refused, in plain words.
    const order = await entry(await area("models"), "Order");
    const method = await entry(order, "shippingMethod");
    await method.getByRole("button", { name: "Remove Shipping method", exact: true }).click();
    const alert = page.getByRole("alert").first();
    await alert.waitFor({ timeout: 60000 * P });
    const said = await alert.innerText();
    if (/smithable\.yml|removeField|:\d+:\d+/.test(said))
      throw new Error(`the refusal speaks the files' language: ${said}`);
    await alert.getByRole("button", { name: "Dismiss" }).click();
  });
  await step(
    "records from a CSV file, from a kind of record in Behavior: the preview shows them as they would land, Import adds them",
    async () => {
      const customer = await entry(await area("models"), "Customer");
      await customer.getByRole("button", { name: "Import records from a file…" }).click();
      await customer.getByLabel("CSV file").setInputFiles({
        name: "customers.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(
          'Name,E-mail,Credit limit\nÅland Fish AB,fish@example.ax,"25 000,00"\nMarina Café,cafe@example.ax,1200\n',
        ),
      });
      await customer
        .getByRole("status", { name: "Import preview" })
        .getByText('"creditLimit":2500000')
        .waitFor({ timeout: 60000 * P });
      await customer.getByRole("button", { name: "Import", exact: true }).click();
      await status.getByText("2 added").waitFor({ timeout: 60000 * P });
    },
  );
  await step("a page's code is made the person's own from its entry in Behavior", async () => {
    await codeModeOn();
    const customers = await entry(await area("pages"), "customers");
    await customers.getByRole("button", { name: "Make this page's code your own" }).click();
    await customers
      // The notice shows until the files' refresh says the page is its own, which under load may come first.
      .getByText(
        /The page is now src\/custom\/pages\/customers\.tsx|This is code: the app's maker writes it/,
      )
      // Either says it, and both may show at once.
      .first()
      .waitFor({ timeout: 60000 * P });
    // Once it is, its file with a link that opens it in the person's editor (what-it-does.md §3).
    const code = customers
      .locator('[data-part="code-files"]')
      .filter({ hasText: "src/custom/pages/customers.tsx" });
    await code.first().waitFor({ timeout: 60000 * P });
    const link = await code
      .first()
      .getByRole("link", { name: "Open in your editor" })
      .getAttribute("href");
    if (!/^vscode:\/\/file\/.+\/src\/custom\/pages\/customers\.tsx$/.test(link ?? ""))
      throw new Error(`the editor link is ${link}`);
  });
  await step(
    "a landing page and a contact section show in the preview, with a theme and background of their own from Look",
    async () => {
      await op("addLandingPage", { page: "home" });
      await last
        .getByText("Added the Home page, a landing page for visitors")
        .first()
        .waitFor({ timeout: 60000 * P });
      await op("addSection", { page: "home", section: "contact" });
      await last
        .getByText("Added a contact section to the Home page")
        .first()
        .waitFor({ timeout: 60000 * P });
      // The CRM's overview holds "/" (look-gap §4), so the landing page is at /home: a new route,
      // asked for again until the dev server has made it.
      const landed = preview.getByRole("heading", { name: "Acme CRM", level: 1 });
      for (let i = 0; i < 20; i++) {
        await openPreview("/home");
        if (await landed.isVisible().catch(() => false)) break;
        await page.waitForTimeout(1500 * P);
      }
      await preview
        .getByRole("heading", { name: "Acme CRM", level: 1 })
        .waitFor({ timeout: 60000 * P });
      // Its own theme, from its Layout (look.md §1.5, T4298), and back to the app's.
      await sub("Layout");
      await page.getByLabel("Page to style").selectOption("home");
      await page.getByLabel("Theme of Home", { exact: true }).selectOption("playful");
      await last
        .getByText(/theme on the home page/i)
        .first()
        .waitFor({ timeout: 60000 * P });
      await page.getByText("Theme selection: overridden here.").waitFor({ timeout: 60000 * P });
      await page.getByRole("button", { name: "Use the app's theme", exact: true }).click();
      await page
        .getByText("Theme selection: inherited from the app.")
        .waitFor({ timeout: 60000 * P });
      await page.getByLabel("Theme of Home", { exact: true }).selectOption("playful");
      await page.getByText("Theme selection: overridden here.").waitFor({ timeout: 60000 * P });
      // The app-wide base color stays in Look.
      await page.getByRole("button", { name: "Look", exact: true }).click();
      const baseColor = page.locator("[data-look-panel]").getByLabel("Base color", { exact: true });
      await baseColor.fill("#f5efe6");
      await baseColor.blur();
      await last
        .getByText(/background #f5efe6/i)
        .first()
        .waitFor({ timeout: 60000 * P });
      if (!readFileSync(join(dir, "smithable.ux.yml"), "utf8").includes('background: "#f5efe6"'))
        throw new Error("the ux file has no background");
      await closeLookPanel(page);
      await sub("Layout");
      await page.getByLabel("Page to style").selectOption("home");
      // Moving Contact up puts it above Hero. The preview reloads at once, which can discard the
      // reply's body before it is read (T2297), so the status is read and the file is the receipt:
      // Hero, Contact, Footer before the click, Contact, Hero, Footer after it.
      const homeOrder = () => {
        const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
        const from = spec.indexOf("\n  home:");
        if (from < 0) return "";
        // Home's own lines only, comment lines left out: up to the next key at its indent or less
        // (the next page) or the end.
        const [, ...rest] = spec
          .slice(from + 1)
          .split("\n")
          .filter((line) => !/^\s*#/.test(line));
        const next = rest.findIndex((line) => /^ {0,2}[^ \r]/.test(line));
        // A section's key is six spaces in; the same word deeper down is a section's own.
        return (next < 0 ? rest : rest.slice(0, next))
          .flatMap((line) => line.match(/^ {6}(contact|hero|footer):/)?.[1] ?? [])
          .join(", ");
      };
      if (homeOrder() !== "hero, contact, footer")
        throw new Error(`before the move Home is ${homeOrder()}, not hero, contact, footer`);
      const [move] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url() === `${base}/api/op` &&
            response.request().method() === "POST" &&
            response.request().postDataJSON()?.name === "moveSection",
        ),
        page
          .getByRole("list", { name: "Sections of Home", exact: true })
          .getByRole("button", { name: "Move Contact up", exact: true })
          .click(),
      ]);
      if (!move.ok()) throw new Error(`moveSection: HTTP ${move.status()}`);
      const moved = () => homeOrder() === "contact, hero, footer";
      for (let i = 0; i < 50 && !moved(); i++) await new Promise((r) => setTimeout(r, 100));
      if (!moved())
        throw new Error(`after the move Home is ${homeOrder()}, not contact, hero, footer`);
      // The panel follows: Contact is first and can still move down.
      await page
        .getByRole("list", { name: "Sections of Home" })
        .locator("li")
        .first()
        .getByText("Contact", { exact: true })
        .waitFor({ timeout: 60000 * P });
      const down = page
        .getByRole("list", { name: "Sections of Home" })
        .getByRole("button", { name: "Move Contact down" });
      for (let i = 0; i < 60 * P && (await down.isDisabled()); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (await down.isDisabled()) throw new Error("the sections' arrows did not follow the move");
      // A page's frame (page-sections.md §4): the customers in the site's frame, in the ux file.
      await page.getByLabel("Page to style", { exact: true }).selectOption("customers");
      await page.getByLabel("Frame of Customers", { exact: true }).selectOption("site");
      const framed = () =>
        /customers:\s*\n(\s+\S.*\n)*?\s+frame: site/.test(
          readFileSync(join(dir, "smithable.ux.yml"), "utf8"),
        );
      for (let i = 0; i < 60 * P && !framed(); i++) await new Promise((r) => setTimeout(r, 1000));
      if (!framed()) throw new Error("the ux file has no frame for the customers");
      await openPreview("/home");
      const topBar = preview.locator('header[data-sm-concept="navigation:landing.home"]');
      const originalPosition = await topBar.getAttribute("data-position");
      const positions =
        originalPosition === "scrolling" ? ["sticky", "scrolling"] : ["scrolling", "sticky"];
      // Each change below loads the preview again, and a page that loads closes what was selected on the
      // one before it: the pick below waits for the new page, not for what the old one shows (T6396).
      // Studio answers a new page's "ready" with select mode in the same turn that it closes the
      // selection, so a new page in select mode has nothing left to close.
      const loadedAnew = async (change) => {
        const select = page.getByRole("button", { name: "Select", exact: true });
        if ((await select.getAttribute("aria-pressed")) !== "true") await select.click();
        const frame = page.locator('iframe[title="App preview"]');
        await frame.evaluate((node) => node.setAttribute("data-walk-before", ""));
        await change();
        await page
          .locator('iframe[title="App preview"]:not([data-walk-before])')
          .waitFor({ timeout: 60000 * P });
        await livePreview(page)
          .locator("html[data-sm-selecting] body[data-hydrated=true]")
          .waitFor({ timeout: 60000 * P });
      };
      for (const position of positions) {
        await pick(topBar, { x: 4, y: 4 });
        // Its box is drawn inside the bar, which runs to the window's edges (T1695).
        const box = await topBar.evaluate((el) => {
          const look = getComputedStyle(el);
          return (
            el.hasAttribute("data-sm-selected") && `${look.outlineStyle} ${look.outlineOffset}`
          );
        });
        if (box !== "solid -2px") throw new Error(`the selected top bar's box: ${box}`);
        const settings = page.getByRole("form", { name: "Top bar", exact: true });
        await settings
          .getByRole("checkbox", { name: "Stays at the top when scrolling", exact: true })
          .setChecked(position === "sticky");
        await loadedAnew(() =>
          settings.getByRole("button", { name: "Apply", exact: true }).click(),
        );
        await topBar.and(preview.locator(`[data-position="${position}"]`)).waitFor();
        await settings.waitFor({ state: "hidden" });
      }
      // The bar's own panel hides its menu, then the whole bar; Look, the only way back once there
      // is no bar to select, kept the menu's choice (T3868).
      const barHides = () =>
        ["bar", "menu", "signIn"].filter((part) =>
          new RegExp(`^ {2}${part}: false$`, "m").test(
            readFileSync(join(dir, "smithable.ux.yml"), "utf8"),
          ),
        );
      const hideInPanel = async (name) => {
        await pick(topBar, { x: 4, y: 4 });
        const settings = page.getByRole("form", { name: "Top bar", exact: true });
        await settings.getByRole("checkbox", { name, exact: true }).setChecked(false);
        await loadedAnew(() =>
          settings.getByRole("button", { name: "Apply", exact: true }).click(),
        );
        await settings.waitFor({ state: "hidden" });
      };
      const menuInBar = topBar.locator('[data-sm-concept="text:pages.customers.title"]');
      await hideInPanel("Show page menu");
      await menuInBar.first().waitFor({ state: "detached" });
      await hideInPanel("Show top bar");
      await preview.locator('[data-kit="landing"][data-header="none"]').waitFor();
      await topBar.waitFor({ state: "detached", timeout: 60000 * P });
      await page.getByRole("button", { name: "Look", exact: true }).click();
      const siteLook = page.getByRole("complementary", { name: "Look", exact: true });
      const barSwitch = siteLook.getByRole("checkbox", { name: "Show top bar", exact: true });
      const menuSwitch = siteLook.getByRole("checkbox", { name: "Show page menu", exact: true });
      if ((await menuSwitch.isChecked()) || (await menuSwitch.isEnabled()))
        throw new Error("Look does not keep the page menu's choice while the bar is hidden");
      await loadedAnew(() => barSwitch.click());
      await topBar.waitFor();
      if (barHides().join() !== "menu" || (await menuInBar.count()))
        throw new Error(
          `the bar came back without the saved choice: ${barHides().join() || "none"}`,
        );
      await loadedAnew(() => menuSwitch.click());
      await menuInBar.first().waitFor({ state: "attached" });
      if (barHides().length) throw new Error(`still hidden: ${barHides().join()}`);
      await closeLookPanel(page);
      const item = topBar.locator('[data-sm-concept="text:pages.customers.title"]:visible');
      const drawer = topBar.getByRole("button", { name: "Open menu", exact: true });
      if (await drawer.isVisible()) await drawer.click();
      const original = (await item.textContent())?.trim();
      if (!original) throw new Error("the menu item has no label");
      await pick(item, { x: 2, y: 2 });
      const itemEditor = page.getByRole("form", { name: original, exact: true });
      await itemEditor.getByLabel("Menu item text", { exact: true }).fill("Customer list");
      await itemEditor.getByRole("button", { name: "Apply", exact: true }).click();
      await itemEditor.waitFor({ state: "hidden" });
      if (
        !readFileSync(join(dir, "smithable.content.yml"), "utf8").includes("title: Customer list")
      )
        throw new Error("the selected menu wording was not saved");
      await openPreview("/home");
      if (await drawer.isVisible()) await drawer.click();
      await pick(item);
      await page
        .getByRole("form", { name: "Customer list", exact: true })
        .getByRole("button", { name: "Open page", exact: true })
        .click();
      await page.waitForFunction(() =>
        [...document.querySelectorAll('iframe[title="App preview"]')].some(
          (frame) => new URL(frame.src).pathname === "/customers",
        ),
      );
      await op("setText", { path: ["pages", "customers", "title"], text: original });
      await op("setSectionLook", {
        page: "home",
        section: "header",
        key: "position",
        value: originalPosition ?? "default",
      });
      // Back to its kind's, for the steps after this one.
      await sub("Layout");
      await page.getByLabel("Page to style", { exact: true }).selectOption("customers");
      await page.getByLabel("Frame of Customers", { exact: true }).selectOption("default");
      for (let i = 0; i < 60 * P && framed(); i++) await new Promise((r) => setTimeout(r, 1000));
      if (framed()) throw new Error("the customers kept the site's frame");
      await openPreview("/customers");
      const menuSource = /^navigation: (\S+)$/m.exec(
        readFileSync(join(dir, "smithable.ux.yml"), "utf8"),
      )?.[1];
      const workspace = preview.locator('[data-sm-concept="navigation:workspace"]:visible').first();
      const workspaceHeader = preview.locator('header[data-sm-concept="navigation:workspace"]');
      const placement =
        (await workspaceHeader.getAttribute("data-navigation")) === "topbar-centered"
          ? "sidebar"
          : "topbar-centered";
      await pick(workspace, { x: 4, y: 4 });
      const workspaceSettings = page.getByRole("form", { name: "App navigation", exact: true });
      await workspaceSettings.getByRole("radio", { name: "Whole app", exact: true }).check();
      await workspaceSettings
        .getByLabel("Menu for the whole app", { exact: true })
        .selectOption(placement);
      await workspaceSettings.getByRole("button", { name: "Apply", exact: true }).click();
      await workspaceSettings.waitFor({ state: "hidden" });
      const positioned = workspaceHeader.and(preview.locator(`[data-navigation="${placement}"]`));
      await positioned.waitFor({ state: "attached" });
      // Apply can replace the preview frame. Open the page on the new layout before opening its
      // mobile menu, so a frame replacement does not close the drawer under the click.
      await openPreview("/customers");
      await positioned.waitFor({ state: "attached" });
      await preview.locator("body[data-hydrated=true]").waitFor();
      const workspaceItem = preview
        .locator(
          'a:visible:has([data-sm-part="menu-item"][data-sm-concept="text:pages.customers.title"])',
        )
        .first();
      if (!(await workspaceItem.isVisible())) {
        // Select stays on after a form closes (T1684): the app's own menu is used with it off.
        const select = page.getByRole("button", { name: "Select", exact: true });
        if ((await select.getAttribute("aria-pressed")) === "true") await select.click();
        await preview.locator("html[data-sm-selecting]").waitFor({ state: "detached" });
        await workspaceHeader
          .getByRole("button", { name: "Open menu", exact: true })
          .first()
          .click();
        await preview.locator('dialog[data-kit="drawer"][open]').waitFor();
      }
      await pick(workspaceItem, { x: 2, y: 2 });
      await page
        .getByRole("form", { name: original, exact: true })
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await watchChanges();
      await op("setMenuLayout", { navigation: menuSource ?? "inherit" });
      await changesReached();
      // Only this page: the page's frame, through the menu (T1695); Default says the rule.
      await openPreview("/customers");
      await pick(workspace, { x: 4, y: 4 });
      await workspaceSettings.getByRole("radio", { name: "Default", exact: true }).check();
      await workspaceSettings
        .getByText(
          "Landing pages and public articles are public pages; the rest are workspace pages.",
          {
            exact: true,
          },
        )
        .waitFor();
      await workspaceSettings.getByRole("radio", { name: "Only this page", exact: true }).check();
      await workspaceSettings
        .getByLabel("Menu for this page", { exact: true })
        .selectOption("site");
      await workspaceSettings.getByRole("button", { name: "Apply", exact: true }).click();
      await workspaceSettings.waitFor({ state: "hidden" });
      for (let i = 0; i < 60 * P && !framed(); i++) await new Promise((r) => setTimeout(r, 1000));
      if (!framed()) throw new Error("Only this page did not give the customers the site's frame");
      await op("setFrame", { page: "customers", frame: "default" });
      await sub("Behavior");
    },
  );

  await step(
    "Look's Current page has a draft of its own: tried in the preview, held there, kept as one change on that page (T4296)",
    async () => {
      await openPreview("/home");
      await page.getByRole("button", { name: "Look", exact: true }).click();
      const panel = page.locator(".look-panel");
      await panel.waitFor();
      await panel.getByRole("button", { name: "Current page", exact: true }).click();
      await panel.getByText("To change one section, turn on Select and click it.").waitFor();
      // The page's own choice from the earlier step is listed, and the font is not yet its own.
      await panel
        .getByRole("navigation", { name: "Pages and sections with a look of their own" })
        .getByText(/^theme/)
        .waitFor();
      const uxBefore = readFileSync(join(dir, "smithable.ux.yml"), "utf8");
      const font = panel.getByLabel(/^Font/);
      const choice = await font.locator("option").nth(1).getAttribute("value");
      if (!choice) throw new Error("Look lists no font to try");
      await font.selectOption(choice);
      await panel.getByText(/^Only the preview shows/).waitFor();
      if (readFileSync(join(dir, "smithable.ux.yml"), "utf8") !== uxBefore)
        throw new Error("a font tried on the page wrote something");
      // Tried on, the page's draft holds its target: no switching to the whole app.
      await panel.getByRole("button", { name: "Whole app", exact: true }).click();
      await panel
        .getByText("You have changes that are not applied. Apply or cancel them first.")
        .waitFor();
      if (
        !(
          (await panel
            .getByRole("button", { name: "Current page", exact: true })
            .getAttribute("aria-pressed")) === "true"
        )
      )
        throw new Error("a refused switch still moved the target");
      // Apply keeps it for that page alone.
      await panel.getByRole("button", { name: "Apply", exact: true }).click();
      const kept = () => {
        const ux = readFileSync(join(dir, "smithable.ux.yml"), "utf8");
        const at = ux.indexOf("\npages:");
        return at >= 0 && ux.slice(at).includes(choice) && !ux.slice(0, at).includes(choice);
      };
      for (let i = 0; i < 60 * P && !kept(); i++) await new Promise((r) => setTimeout(r, 1000));
      if (!kept()) throw new Error("Apply did not keep the font on the home page alone");
      // Clean again: back to the whole app, then Home from the list. The target changes only once
      // the preview shows that page.
      // The panel holds the draft until Apply's answer is in, after the file is written, and refuses a
      // switch of target meanwhile (T6087).
      await panel
        .getByText(/^Only the preview shows/)
        .waitFor({ state: "detached", timeout: 60000 * P });
      await panel.getByRole("button", { name: "Whole app", exact: true }).click();
      await panel.getByText("Applies to every page.").waitFor();
      await panel
        .getByRole("navigation", { name: "Pages and sections with a look of their own" })
        .getByRole("button", { name: "Home", exact: true })
        .click();
      await panel.getByText("This page · /home", { exact: true }).waitFor({ timeout: 60000 * P });
      // The font is now marked as the page's own.
      await panel.getByText("set for this page").first().waitFor();
      await closeLookPanel(page);
    },
  );

  await step(
    "Customize is one level deeper from Look: Back keeps the draft; Cancel takes back a menu change, a background and an added theme (T4298, T4163)",
    async () => {
      await openPreview("/customers");
      await page.getByRole("button", { name: "Look", exact: true }).click();
      const panel = page.locator("[data-look-panel]");
      await panel.waitFor();
      const ux = () => readFileSync(join(dir, "smithable.ux.yml"), "utf8");
      // A density tried on, then the editor, then Back: Look is as it was, still tried on.
      const density = panel.getByLabel("Density", { exact: true });
      await density.selectOption("compact");
      await panel.getByText(/^Only the preview shows/).waitFor();
      const customize = panel.getByRole("button", { name: "Customize", exact: true });
      const lab = page.getByRole("dialog", { name: "Look", exact: true });
      for (const exit of ["Back to Look", "Close look editor", "Escape"]) {
        await customize.click();
        await lab.waitFor({ timeout: 60000 * P });
        if (await lab.getByRole("tab").count()) throw new Error("the look editor still has tabs");
        if (exit === "Escape") await lab.press("Escape");
        else await lab.getByRole("button", { name: exit, exact: true }).click();
        await lab.waitFor({ state: "detached" });
        await panel.getByText(/^Only the preview shows/).waitFor();
        if ((await density.inputValue()) !== "compact")
          throw new Error(`${exit} lost Look's density draft`);
        if (!(await customize.evaluate((button) => button === document.activeElement)))
          throw new Error(`${exit} did not return focus to Customize`);
      }
      await checkLookToolbarCloseRefusal(page);
      // A menu layout and an added theme are written at once, inside Look's session.
      await panel.getByLabel("Menu layout", { exact: true }).selectOption("topbar");
      for (let i = 0; i < 60 * P && !/navigation: topbar/.test(ux()); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (!/navigation: topbar/.test(ux())) throw new Error("the menu layout was not written");
      // The app's background is written at once too, and the theme's own takes it away again.
      const background = panel.getByLabel("Background", { exact: true });
      await background.selectOption("rays-soft");
      for (let i = 0; i < 60 * P && !/^field: rays-soft/m.test(ux()); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (!/^field: rays-soft/m.test(ux())) throw new Error("the background was not written");
      await background.selectOption("");
      for (let i = 0; i < 60 * P && /^field: /m.test(ux()); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (/^field: /m.test(ux())) throw new Error("the theme's own background left the field");
      await background.selectOption("none");
      for (let i = 0; i < 60 * P && !/^field: none/m.test(ux()); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (!/^field: none/m.test(ux())) throw new Error("Plain was not written as none");
      // The public header's style too: a native select, written at once, undone with the rest.
      const headerStyle = panel.getByLabel("Header style", { exact: true });
      await headerStyle.selectOption("flat-contrast");
      for (let i = 0; i < 60 * P && !/^header:[\s\S]*look: flat-contrast/m.test(ux()); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (!/look: flat-contrast/.test(ux())) throw new Error("the header style was not written");
      await panel.getByText("Add a theme").click();
      const forest = readFileSync(join(dir, "themes/forest.yml"), "utf8");
      await panel
        .getByRole("textbox", { name: "Theme", exact: true })
        .fill(forest.replace("name: forest", "name: pine"));
      await panel
        .getByRole("button", { name: "Add and use for the whole app", exact: true })
        .click();
      await last
        .getByText("Add theme pine and use it")
        .first()
        .waitFor({ timeout: 60000 * P });
      if (!existsSync(join(dir, "themes/pine.yml"))) throw new Error("no themes/pine.yml");
      // Cancel takes back everything Look did, the draft too.
      await panel.getByRole("button", { name: "Cancel", exact: true }).click();
      await panel.waitFor({ state: "detached", timeout: 120000 * P });
      if (/navigation: topbar/.test(ux())) throw new Error("Cancel left the menu layout");
      if (/^field: /m.test(ux())) throw new Error("Cancel left the background");
      if (/look: flat-contrast/.test(ux())) throw new Error("Cancel left the header style");
      if (existsSync(join(dir, "themes/pine.yml"))) throw new Error("Cancel left themes/pine.yml");
      if (/density: compact/.test(ux())) throw new Error("Cancel wrote the density tried on");
      // A link to a landing page's theme opens that page's Layout, where its theme is set.
      await sub("Behavior");
      await page.evaluate(() =>
        window.dispatchEvent(
          new CustomEvent("smithable:open-part", {
            detail: { file: "smithable.ux.yml", path: ["pages", "home", "theme"] },
          }),
        ),
      );
      await page.getByLabel("Theme of Home", { exact: true }).waitFor({ timeout: 30000 * P });
    },
  );

  await step(
    "Look's Header style: keyboard focus, written at once, the preview draws it, Undo and Redo, and Theme's own takes it away (T4211)",
    async () => {
      const ux = () => readFileSync(join(dir, "smithable.ux.yml"), "utf8");
      const waitUx = async (re, wanted = true) => {
        for (let i = 0; i < 60 * P && re.test(ux()) !== wanted; i++)
          await new Promise((r) => setTimeout(r, 1000));
        if (re.test(ux()) !== wanted)
          throw new Error(`smithable.ux.yml ${wanted ? "lacks" : "still has"} ${re}:\n${ux()}`);
      };
      const open = async () => {
        await page.getByRole("button", { name: "Look", exact: true }).click();
        const panel = page.locator("[data-look-panel]");
        await panel.waitFor();
        return panel;
      };
      await openPreview("/customers");
      const before = ux();
      let panel = await open();
      let style = panel.getByLabel("Header style", { exact: true });
      await style.focus();
      if (!(await style.evaluate((e) => document.activeElement === e)))
        throw new Error("Header style cannot receive keyboard focus");
      // Theme's own first, then the styles by their plain names, Plain and Floating glass last.
      const labels = await style.locator("option").allTextContents();
      if (
        labels.join("|") !==
        "Theme's own|Glass|Own design|Seamless + line|Translucent own|Flat tint|Flat contrast|Plain|Floating glass"
      )
        throw new Error(`Header style offers: ${labels.join("|")}`);
      await style.selectOption("flat-tint");
      await waitUx(/^header:[\s\S]*look: flat-tint/m);
      await page.getByText("Updating…").waitFor({ state: "hidden", timeout: 120000 * P });
      await closeLookPanel(page);
      // The public page's header is drawn in that style.
      await openPreview("/home");
      await preview
        .locator('[data-part="header"][data-look="flat-tint"]')
        .waitFor({ timeout: 60000 * P });
      // Reopened, Look shows what the file says.
      await openPreview("/customers");
      panel = await open();
      style = panel.getByLabel("Header style", { exact: true });
      if ((await style.inputValue()) !== "flat-tint") throw new Error("Look lost the header style");
      await closeLookPanel(page);
      // One Undo takes it back, Redo writes it again.
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await waitUx(/look: flat-tint/, false);
      if (ux() !== before) throw new Error("Undo did not restore the source");
      await page.getByRole("button", { name: "Redo", exact: true }).click();
      await waitUx(/^header:[\s\S]*look: flat-tint/m);
      // Plain is an explicit choice, told from the theme's own, which takes the choice away.
      panel = await open();
      style = panel.getByLabel("Header style", { exact: true });
      await style.selectOption("none");
      await waitUx(/^header:[\s\S]*look: none/m);
      await style.selectOption("");
      await waitUx(/look: (none|flat-tint)/, false);
      await closeLookPanel(page);
    },
  );

  await step(
    "Look's Menu placement and background: written at once, the preview draws them, the explanation opens with the keyboard and Escape gives focus back, Undo and Inherited take them away (T4299)",
    async () => {
      const ux = () => readFileSync(join(dir, "smithable.ux.yml"), "utf8");
      const waitUx = async (re, wanted = true) => {
        for (let i = 0; i < 60 * P && re.test(ux()) !== wanted; i++)
          await new Promise((r) => setTimeout(r, 1000));
        if (re.test(ux()) !== wanted)
          throw new Error(`smithable.ux.yml ${wanted ? "lacks" : "still has"} ${re}:\n${ux()}`);
      };
      const open = async () => {
        await page.getByRole("button", { name: "Look", exact: true }).click();
        const panel = page.locator("[data-look-panel]");
        await panel.waitFor();
        return panel;
      };
      await openPreview("/customers");
      const before = ux();
      const panel = await open();
      // The explanation: reachable by keyboard, Escape closes it and focus is back on its button.
      // The app's and the open page's menu each have one; the app's is the first.
      const info = panel
        .getByRole("button", { name: "How the menu choices work", exact: true })
        .first();
      await info.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "How the menu choices work" });
      await dialog.waitFor();
      if (!(await dialog.getByText("restaurant").first().isVisible()))
        throw new Error("the explanation lacks its example");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached" });
      await focusReturned(info, "focus did not return to the explanation's button");
      // Placement Top draws the menu in a bar, and the tone is on the shell.
      const placement = panel.getByLabel("Menu placement for the whole app", { exact: true });
      await placement.selectOption("top");
      await waitUx(/^menu:[\s\S]*placement: top/m);
      await panel
        .getByLabel("Menu background for the whole app", { exact: true })
        .selectOption("soft");
      await waitUx(/^menu:[\s\S]*tone: soft/m);
      await page.getByText("Updating…").waitFor({ state: "hidden", timeout: 120000 * P });
      await closeLookPanel(page);
      await openPreview("/customers");
      await preview
        .locator('[data-menu-tone="soft"] [data-part="header"][data-navigation="topbar"]')
        .waitFor({ timeout: 60000 * P });
      // Undo twice takes both away, and the source is as before.
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await waitUx(/tone: soft/, false);
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await waitUx(/placement: top/, false);
      if (ux() !== before) throw new Error("Undo did not restore the source");
      // None is its own choice; Inherited takes the key away.
      const again = await open();
      const pick = again.getByLabel("Menu placement for the whole app", { exact: true });
      await pick.selectOption("none");
      await waitUx(/^menu:[\s\S]*placement: none/m);
      await pick.selectOption("");
      await waitUx(/placement:/, false);
      // The open workspace page's own choice, reached in Look without Select: None, then Inherited
      // takes it away again (how a hidden menu comes back).
      const own = again.getByLabel("Menu placement for the open page (Customers)", { exact: true });
      await own.selectOption("none");
      await waitUx(/^pages:[\s\S]*customers:[\s\S]*menu:[\s\S]*placement: none/m);
      await again
        .getByLabel("Menu background for the open page (Customers)", { exact: true })
        .selectOption("plain");
      await waitUx(/tone: plain/);
      await own.selectOption("");
      await waitUx(/placement: none/, false);
      await closeLookPanel(page);
    },
  );

  await step(
    "Sign out on a public page (the landing page) ends Previewing as, though the preview stays on the page (T1705, T1714)",
    async () => {
      // Maja's change loads the preview again, twice, up to a second after Studio has it: under the click on
      // Sign out that cancels its request, and she stays signed in (T4781). So until no page has loaded for 3 s.
      let last = Date.now();
      const moved = (frame) => {
        if (frame !== page.mainFrame()) last = Date.now();
      };
      page.on("framenavigated", moved);
      try {
        await watchChanges();
        await op("addSampleUser", { name: "Maja", role: "sales" });
        await changesReached();
        last = Date.now();
        const until = last + 60000 * P;
        while (Date.now() - last < 3000 * P) {
          if (Date.now() > until) throw new Error("the preview kept loading for a minute");
          await page.waitForTimeout(100);
        }
      } finally {
        page.off("framenavigated", moved);
      }
      await (await toolbarAction(page, "Sample users")).click();
      const panel = page.getByRole("dialog", { name: "Sample users" });
      const follow = panel.getByRole("button", { name: "Follow", exact: true });
      await follow.waitFor({ timeout: 10000 * P });
      await follow.click();
      const status = page.getByRole("status").filter({ hasText: "Previewing as" });
      await status.waitFor({ timeout: 10000 * P });
      await panel.getByRole("button", { name: "Close sample users", exact: true }).click();
      await panel.waitFor({ state: "detached" });
      await openPreview("/home");
      await preview
        .getByRole("heading", { name: "Acme CRM", level: 1 })
        .waitFor({ timeout: 60000 * P });
      // Still said on the public page, so only the sign-out can take it away.
      await status.waitFor({ timeout: 10000 * P });
      // Select may still be on from the step before (T1684): the click would select the top bar.
      const select = page.getByRole("button", { name: "Select", exact: true });
      if ((await select.getAttribute("aria-pressed")) === "true") await select.click();
      await preview.locator("html[data-sm-selecting]").waitFor({ state: "detached" });
      // The heading is drawn by the server: before hydration the button has no handler yet.
      await preview.locator("body[data-hydrated=true]").waitFor({ timeout: 60000 * P });
      // Told when the step fails: what the app answered, and each page the preview loaded meanwhile (T4781).
      const clicked = Date.now();
      const heard = [];
      const hear = (what) => heard.push(`${Date.now() - clicked} ms: ${what}`);
      const signOut = (request) => new URL(request.url()).pathname === "/api/auth/sign-out";
      const answered = (answer) =>
        signOut(answer.request()) && hear(`sign-out answered ${answer.status()}`);
      const lost = (request) =>
        signOut(request) && hear(`sign-out failed: ${request.failure()?.errorText}`);
      const loaded = (frame) =>
        frame !== page.mainFrame() &&
        hear(`the preview loaded ${new URL(frame.url(), base).pathname}`);
      page.on("response", answered);
      page.on("requestfailed", lost);
      page.on("framenavigated", loaded);
      try {
        await preview.locator('[data-part="sign-out"]').first().click();
        await status.waitFor({ state: "detached", timeout: 10000 * P });
      } catch (error) {
        console.error(
          `Sign out, after the click: ${heard.join("; ") || "no answer and no page load"}`,
        );
        throw error;
      } finally {
        page.off("response", answered);
        page.off("requestfailed", lost);
        page.off("framenavigated", loaded);
      }
      // Signed out, the preview stays on the landing page: no /sign-in cleared it.
      await preview.getByRole("heading", { name: "Acme CRM", level: 1 }).waitFor();
      await op("removeSampleUser", { name: "Maja" });
      // The later steps want the preview signed in as before: the owner's sign-out is forgotten.
      await preview
        .locator("body")
        .evaluate(() => sessionStorage.removeItem("smithable:signed-out"));
      // Signed in again before the next change: a sign-in after its snapshot is a record its undo
      // would drop, and that undo is refused until confirmed. A page that needs sign-in shows it.
      // The customers page is titled Clients by now.
      await openPreview("/customers");
      await preview
        .getByRole("heading", { name: "Clients", level: 1 })
        .waitFor({ timeout: 120000 * P });
      await openPreview("/");
    },
  );

  await step(
    "a click on a section's picture opens its form at the picture, whose thumbnail asks again when it was not there yet; Select stays on after the form closes, and Show me opens where a change shows (T1686, T1691, T1684, T1682)",
    async () => {
      mkdirSync(join(dir, "public/images"), { recursive: true });
      writeFileSync(join(dir, "public/images/walk-hero.png"), png(32, 20));
      // As an upload through Studio would be: committed, so the change can be undone on its own.
      for (const args of [
        ["add", "public/images/walk-hero.png"],
        ["-c", "user.name=walk", "-c", "user.email=walk@example.com", "commit", "-qm", "A picture"],
      ])
        if (spawnSync("git", args, { cwd: dir }).status !== 0)
          throw new Error(`git ${args.at(-3)}`);
      // Studio has the change before the click: a form opened on the project as it was before has
      // its first choice refused ("The project changed while this change waited", T3435), and is
      // drawn again under the focus when the picture arrives (T3596).
      await watchChanges();
      await op("setSectionPicture", {
        page: "home",
        section: "hero",
        src: "images/walk-hero.png",
        alt: "A grey square",
      });
      await changesReached();
      await openPreview("/home");
      // The thumbnail's first ask finds nothing, as in a hosted workspace before its fetch (T1691).
      let asked = 0;
      const thumb = "**/api/images/walk-hero.png*";
      await page.route(thumb, (route) =>
        asked++ ? route.continue() : route.fulfill({ status: 404, body: "" }),
      );
      const select = page.getByRole("button", { name: "Select", exact: true });
      if ((await select.getAttribute("aria-pressed")) !== "true") await select.click();
      const picture = preview.locator('[data-kit=section][data-section="hero"] img').first();
      const alt = page.getByLabel("What it shows", { exact: true });
      // A click in a preview that reloads under it (the picture just set) selects nothing: again.
      for (let i = 0; ; i++) {
        await livePreview(page)
          .locator("html[data-sm-selecting]")
          .waitFor({ state: "attached", timeout: 60000 * P });
        await picture.dispatchEvent("click");
        if (
          await alt.waitFor({ timeout: 5000 }).then(
            () => true,
            () => false,
          )
        )
          break;
        if (i > 12 * P) throw new Error("the picture's click opened no form at the picture");
      }
      // Its picture's control has the focus, not the form's heading. It is given in an effect after
      // the form is drawn, so the field can show a moment before: waited for, not read once.
      await page
        .waitForFunction(
          () => !!document.activeElement?.closest("[data-section-picture]"),
          undefined,
          { timeout: 5000 * P },
        )
        .catch((cause) => {
          throw new Error("the picture's control does not have the focus", { cause });
        });
      await page.waitForFunction(
        () => (document.querySelector("[data-section-picture] img")?.naturalWidth ?? 0) > 0,
        undefined,
        { timeout: 15000 * P },
      );
      await page.unroute(thumb);
      if (asked < 2) throw new Error(`the thumbnail was asked for ${asked} time(s), not again`);
      // A layout clicked shows as chosen at once, with a working sign, while it is applied (T1692).
      const hero = page.locator("[role=dialog]:has([data-section-picture])");
      // Pinned by its place: "the first not chosen" is another button once this one is chosen.
      const layouts = hero.locator("fieldset").first().locator("button");
      const layout = layouts.nth(
        await layouts.evaluateAll((all) =>
          all.findIndex((one) => one.getAttribute("aria-pressed") === "false"),
        ),
      );
      await layout.click();
      await layout
        .and(page.locator("[aria-pressed=true][aria-busy=true]"))
        .waitFor({ timeout: 2000 });
      await layout.getByRole("status").getByText("Changing…", { exact: true }).waitFor();
      await layout.getByRole("status").waitFor({ state: "detached", timeout: 120000 * P });
      await layout.and(page.locator("[aria-pressed=true]")).waitFor();
      // Cancel puts the section back as it was, and closes the form.
      await hero.getByRole("button", { name: "Cancel", exact: true }).click();
      await alt.waitFor({ state: "hidden", timeout: 120000 * P });
      // Closing the form ends that selection, not Select: the next click selects again.
      if ((await select.getAttribute("aria-pressed")) !== "true")
        throw new Error("closing the form turned Select off");
      await livePreview(page)
        .locator("html[data-sm-selecting]")
        .waitFor({ state: "attached", timeout: 10000 * P });
      // Escape with nothing selected ends Select.
      await page.keyboard.press("Escape");
      await select.and(page.locator('[aria-pressed="false"]')).waitFor({ timeout: 5000 * P });
      // A change asked of Smith shows on another page: the preview stays, and Show me opens it
      // there. Only an asked change gets a Thread line (T2367, decisions.smith-silent-on-own-changes).
      const ask = (path, body) =>
        fetch(`${base}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-smithable": "1" },
          body: JSON.stringify(body),
        }).then((r) => r.json());
      const proposal = await ask("/api/ask", { request: "Add a walk phone field to customers" });
      if (!proposal.id) throw new Error(`ask: ${JSON.stringify(proposal)}`);
      const applied = await ask("/api/ask/apply", { id: proposal.id });
      if (!applied.ok) throw new Error(`apply: ${JSON.stringify(applied)}`);
      const field = /walk ?phone/i;
      if (!field.test((await project()).files.spec))
        throw new Error("the asked field is not in the spec");
      const showMe = page
        .getByRole("list", { name: "Thread" })
        .getByRole("button", { name: "Show me", exact: true });
      await showMe.waitFor({ timeout: 60000 * P });
      await page.locator('[data-preview-page][data-preview-current="/home"]').waitFor();
      await showMe.click();
      await page
        .locator('[data-preview-page][data-preview-current="/customers/new"]')
        .waitFor({ timeout: 10000 * P });
      for (let i = 0; i < 2; i++) {
        await undoNewest();
      }
      for (let i = 0; field.test((await project()).files.spec); i++) {
        if (i > 60 * P) throw new Error("the field was not undone");
        await page.waitForTimeout(1000);
      }
    },
  );

  console.log("Code");
  await firstWindow("code");
  await step(
    "the spec editor checks as you type, saves a valid edit when it is left (never on a pause), and a formatting-only edit is no change",
    async () => {
      // The editor's text element answers `value` like a text box (only the lines in view are in
      // the page), for reading and for setting the whole text.
      const editor = page.getByLabel("smithable.yml", { exact: true });
      const text = await editor.evaluate((e) => e.value);
      // Opened just after the undo above (through the API), it shows the files as they are now (T2185).
      if (text.includes("walkPhone"))
        throw new Error("the editor opened on a copy older than the disk");
      const startCount = await changeCount();
      const settled = () =>
        page.getByText("Saved", { exact: true }).waitFor({ timeout: 60000 * P });
      // Leaving the editor: the focus elsewhere.
      const leave = async () => {
        await editor.focus();
        await page
          .locator("header")
          .first()
          .click({ position: { x: 800, y: 10 } });
      };
      const write = (to) =>
        editor.evaluate((e, value) => {
          e.value = value;
        }, to);
      await write(text.replace("      notes: text\n", "      notes: txt\n"));
      // The problem is shown in the text where it is, and in the list.
      await page.locator(".cm-lintRange-error").first().waitFor();
      await page
        .getByRole("list", { name: "Problems" })
        .getByText(/Unknown field type "txt"/)
        .waitFor();
      if (await page.getByRole("button", { name: "Save", exact: true }).isEnabled())
        throw new Error("Save is enabled");
      // Two alike problems at one place (the YAML parser gives two for a line indented too far),
      // then put right: the list says only "No problems.", none of them left behind.
      await write(text.replace("      notes: text\n", "      notes: text\n        fax: phone\n"));
      await page
        .getByRole("list", { name: "Problems" })
        .getByText(/Implicit keys need to be on a single line/)
        .waitFor();
      await write(text.replace("      notes: text\n", "      notes: text\n      fax: phone\n"));
      await page.getByRole("list", { name: "Problems" }).getByText("No problems.").waitFor();
      const rows = await page.getByRole("list", { name: "Problems" }).getByRole("listitem").count();
      if (rows !== 1) throw new Error(`the problems list has ${rows} rows beside "No problems."`);
      // Valid, it is not saved on a pause, only when the editor is left. A page of its own lets a
      // minute of its clock pass after one edit, then edits again and leaves: the one save that
      // must come has the second edit too. Its saves stop there and never reach the project.
      const pausing = await lookSeen.newPage({ viewport: { width: 1920, height: 1000 } });
      try {
        await pausing.clock.install();
        const saves = [];
        await pausing.route("**/api/op", (route) => {
          saves.push(route.request().postDataJSON());
          return route.fulfill({ json: { ok: false, output: "Kept by the check." } });
        });
        await pausing.goto(`${base}/?guide=off`);
        await codeModeOnIn(pausing);
        await pausing.getByRole("tab", { name: "Code", exact: true }).click();
        const paused = pausing.getByLabel("smithable.yml", { exact: true });
        await paused.waitFor({ timeout: 60000 * P });
        const type = (lines) =>
          paused.evaluate(
            (e, value) => {
              e.value = value;
            },
            text.replace("      notes: text\n", `      notes: text\n${lines}`),
          );
        await type("      fax: phone\n");
        await pausing
          .getByText("Edited: it saves when you leave the editor", { exact: true })
          .waitFor({ timeout: 10000 * P });
        await pausing.clock.runFor(60_000);
        await type("      fax: phone\n      telex: phone\n");
        await paused.focus();
        await pausing
          .locator("header")
          .first()
          .click({ position: { x: 800, y: 10 } });
        for (let i = 0; i < 100 * P && !saves.some((s) => s.args.text.includes("telex")); i++)
          await new Promise((r) => setTimeout(r, 100));
        if (!saves.at(-1)?.args.text.includes("      telex: phone\n"))
          throw new Error("leaving the editor after a pause did not save the edit");
        if (saves.length !== 1) throw new Error("the edit was saved on a pause");
      } finally {
        await pausing.close();
      }
      // Left here, it is one change.
      await leave();
      await settled();
      if (!readFileSync(join(dir, "smithable.yml"), "utf8").includes("      fax: phone\n"))
        throw new Error("the valid edit was not saved on leaving");
      // What can be written at the cursor is offered as it is typed: one of the app's own pages
      // in the navigation, and at the start of a line the sections the spec does not have yet.
      const good = await editor.evaluate((e) => e.value);
      const cursor = (at) => editor.evaluate((e, to) => e.setSelectionRange(to), at);
      const offered = page.locator(".cm-tooltip-autocomplete");
      // The editor takes Enter for the list only a moment after it opens (75 ms), so that a line
      // break typed just then is not swallowed.
      const accept = async () => {
        await new Promise((r) => setTimeout(r, 200));
        await page.keyboard.press("Enter");
      };
      const nav = /^navigation: \[(.*), ([\w-]+)\]$/m.exec(good);
      if (!nav) throw new Error("the navigation is not a list on one line");
      const [line, before, last] = nav;
      await write(good.replace(line, `navigation: [${before}]`));
      await editor.focus();
      await cursor(nav.index + line.length - `, ${last}]`.length);
      await page.keyboard.type(`, ${last.slice(0, -1)}`);
      await offered.getByText(last, { exact: true }).waitFor();
      await accept();
      if ((await editor.evaluate((e) => e.value)) !== good)
        throw new Error("the page offered was not put in the text");
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type("pay");
      await offered.getByText("payments", { exact: true }).waitFor();
      await offered.getByText(/What a record is paid for/).waitFor();
      await accept();
      if (!(await editor.evaluate((e) => e.value)).endsWith("payments: "))
        throw new Error("the key offered was not put in the text with its colon");
      // On an empty indented line, where a key goes, the keys are offered as soon as the cursor
      // lands there, with no keystroke (a phone has no Ctrl-Space); "What goes here?" asks too.
      const crud = "    crud: Customer\n";
      await write(good.replace(crud, `${crud}    \n`));
      await editor.focus();
      await cursor(good.indexOf(crud) + crud.length + 4);
      await offered.getByText("route", { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await offered.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "What goes here?" }).click();
      await offered.getByText("route", { exact: true }).waitFor();
      await page.keyboard.press("Escape");
      // Where there is nothing to offer (inside a sentence), the button says so.
      const intent = "    intent: Find a customer";
      await cursor(good.indexOf(intent) + intent.length);
      await page.getByRole("button", { name: "What goes here?" }).click();
      await page.getByText("Nothing to suggest at the cursor").waitFor();
      // Under models:, the creation wizard is offered first; Esc goes back to the text.
      const models = "models:\n";
      await write(good.replace(models, `${models}  \n`));
      await editor.focus();
      await cursor(good.indexOf(models) + models.length + 2);
      await offered.getByText("Add a model…", { exact: true }).waitFor();
      await accept();
      const wizard = page.getByRole("region", { name: "Add a kind of record" });
      await wizard.getByLabel("Add a kind of record, in your words").waitFor();
      await page.keyboard.press("Escape");
      await wizard.waitFor({ state: "detached" });
      // Under a map of names (the actions) a template entry is offered and fills in its keys.
      const actions = "actions:\n";
      await write(good.replace(actions, `${actions}  \n`));
      await editor.focus();
      await cursor(good.indexOf(actions) + actions.length + 2);
      // (The wizard comes first in that list: the template is chosen by its name.)
      await offered.getByText("myEntry", { exact: true }).click();
      if (!/^actions:\n {2}myEntry:\n/m.test(await editor.evaluate((e) => e.value)))
        throw new Error("the template entry was not put in the text");
      // The first time, the editor says how to ask it; once seen, it stays quiet.
      const hint = page.getByText(/Ctrl-Space \(⌃Space on a Mac\) lists what fits/);
      if (await hint.isVisible()) {
        await page.getByRole("button", { name: "Got it" }).click();
        await hint.waitFor({ state: "hidden" });
      }
      await write(good);
      // A key says what it is for when the pointer rests on it.
      await cursor(good.indexOf("    crud: Customer"));
      // The editor looks once at a resting pointer, and not again when its lines were drawn anew
      // meanwhile (a suggestion that arrives late): the pointer rests again until the help shows
      // (T5403), 30 seconds in all.
      const word = page.locator(".cm-line", { hasText: "crud: Customer" }).getByText("crud");
      const help = page
        .locator(".cm-tooltip-hover")
        .getByText(/list, view, create, edit and delete/);
      for (let rests = 1; ; rests++) {
        await page.mouse.move(0, 0);
        await word.hover();
        try {
          await help.waitFor({ timeout: 2000 * P });
          break;
        } catch (error) {
          if (rests === 15) throw error;
        }
      }
      await page.mouse.move(0, 0);
      // The text back as saved, and whitespace only: leaving makes no change.
      await write(`${good}\n\n`);
      await leave();
      await settled();
      if ((await changeCount()) !== startCount + 1)
        throw new Error(`the edits made ${(await changeCount()) - startCount} changes, not one`);
      // Typed text, and Ctrl+Z in the editor: the editor's own undo, not the app's last change.
      const changes = await changeCount();
      await editor.focus();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type("# typed");
      if (!(await editor.evaluate((e) => e.value)).endsWith("# typed"))
        throw new Error("typing did not reach the editor");
      await page.keyboard.press("ControlOrMeta+z");
      if ((await editor.evaluate((e) => e.value)).endsWith("# typed"))
        throw new Error("Ctrl+Z in the editor did not undo the typing");
      await new Promise((r) => setTimeout(r, 500));
      if ((await changeCount()) !== changes)
        throw new Error("Ctrl+Z in the editor undid a change of the app");
      // A broken edit cannot be saved, but it can be discarded: the file as saved comes back.
      const discard = page.getByRole("button", { name: "Discard", exact: true });
      if (await discard.isEnabled()) throw new Error("Discard is offered with nothing edited");
      const savedText = await editor.evaluate((e) => e.value);
      await editor.focus();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type("\nmodels: [broken");
      const save = page.getByRole("button", { name: "Save", exact: true });
      const until = async (done, what) => {
        for (let i = 0; i < 100 * P && !(await done()); i++)
          await new Promise((r) => setTimeout(r, 100));
        if (!(await done())) throw new Error(what);
      };
      await until(async () => !(await save.isEnabled()), "a broken edit could be saved");
      page.once("dialog", (dialog) => dialog.accept());
      await discard.click();
      await until(
        async () => (await editor.evaluate((e) => e.value)) === savedText,
        "Discard did not bring the saved file back",
      );
    },
  );
  await step("the companion files are edited the same way, each with its own checks", async () => {
    // The auth file: a grant must name a model there is; a role added is saved as one change.
    await page.getByLabel("File", { exact: true }).selectOption("smithable.auth.yml");
    const auth = page.getByLabel("smithable.auth.yml", { exact: true });
    const text = await auth.evaluate((e) => e.value);
    if (!text.includes("roles:")) throw new Error(`not the auth file: ${text.slice(0, 80)}`);
    const write = (to) =>
      auth.evaluate((e, value) => {
        e.value = value;
      }, to);
    if (!text.includes("    write: all")) throw new Error("no write grant to break");
    await write(text.replace("    write: all", "    write: [Custmer]"));
    await page
      .getByRole("list", { name: "Problems" })
      .getByText(/Line \d+: There is no model named "Custmer"/)
      .first()
      .waitFor();
    if (await page.getByRole("button", { name: "Save", exact: true }).isEnabled())
      throw new Error("Save is enabled with a grant that names no model");
    await write(
      text
        .replace("  sales:", "  support: { description: Answers questions., pages: all }\n  sales:")
        .replace("admins:", "defaultRole: sales\nadmins:"),
    );
    await page.getByRole("list", { name: "Problems" }).getByText("No problems.").waitFor();
    // The auth file is helped from its own schema and the spec's names: a public page offered.
    const authText = await auth.evaluate((e) => e.value);
    const pagesAt = authText.indexOf("pages: [");
    if (pagesAt < 0) throw new Error("no public pages line to complete on");
    await auth.focus();
    await auth.evaluate((e, to) => e.setSelectionRange(to), pagesAt + "pages: [".length);
    await page.keyboard.type("cu");
    await page
      .locator(".cm-tooltip-autocomplete")
      .getByText("customers", { exact: true })
      .waitFor();
    await page.keyboard.press("Escape");
    await write(
      text
        .replace("  sales:", "  support: { description: Answers questions., pages: all }\n  sales:")
        .replace("admins:", "defaultRole: sales\nadmins:"),
    );
    await page.getByRole("list", { name: "Problems" }).getByText("No problems.").waitFor();
    // Another file: saved on leaving, as a change of its own.
    await auth.focus();
    await page
      .locator("header")
      .first()
      .click({ position: { x: 800, y: 10 } });
    await page.getByText("Saved", { exact: true }).waitFor({ timeout: 60000 * P });
    if (!readFileSync(join(dir, "smithable.auth.yml"), "utf8").includes("  support:"))
      throw new Error("the auth file's edit was not saved on leaving");
    // A role's grant is completed with the spec's names: a kind of record for "create".
    const saved = await auth.evaluate((e) => e.value);
    // (sales may add orders since the access step: the grant is a list.)
    const createAt = saved.indexOf("    create: [Order]");
    if (createAt < 0) throw new Error("no create grant to complete on");
    await write(saved.replace("    create: [Order]", "    create: ["));
    await auth.focus();
    await auth.evaluate((e, to) => e.setSelectionRange(to), createAt + "    create: [".length);
    await page.keyboard.type("Or");
    await page.locator(".cm-tooltip-autocomplete").getByText("Order", { exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await write(saved);
    // The context file is offered too (the test project has one; a project without starts it
    // from its first line), with its own checks.
    await page.getByLabel("File", { exact: true }).selectOption("smithable.context.yml");
    const context = page.getByLabel("smithable.context.yml", { exact: true });
    await context.evaluate((e) => {
      e.value = "smithableContext: 0.1\nplugins: [greeting]\nnonsense: true\n";
    });
    await page
      .getByRole("list", { name: "Problems" })
      .getByText(/nonsense/)
      .waitFor();
    await context.evaluate((e) => {
      e.value = "smithableContext: 0.1\nplugins: [greeting]\n";
    });
    await page.getByRole("list", { name: "Problems" }).getByText("No problems.").waitFor();
    await page.getByLabel("File", { exact: true }).selectOption("smithable.yml");
  });
  await step("an edit in Code shows in Changes, naming its file", async () => {
    await trace
      .getByText(/smithable\.auth\.yml/)
      .first()
      .waitFor({ timeout: 30000 * P });
  });
  await step(
    "a failure offers Troubleshoot: what went wrong, the log's last lines, Report, Undo and Reload",
    async () => {
      // A package that does not exist cannot be installed: the change fails and is rolled back.
      await page.getByLabel("File", { exact: true }).selectOption("smithable.context.yml");
      await page.getByLabel("smithable.context.yml", { exact: true }).evaluate((e) => {
        e.value =
          "smithableContext: 0.1\nplugins: [greeting]\npackages:\n  smithable-no-such-package: 9.9.9\n";
      });
      const save = page.getByRole("button", { name: "Save", exact: true });
      if (await save.isEnabled()) await save.click();
      const alert = page.getByRole("alert").filter({ hasText: "Nothing was changed." });
      await alert.waitFor({ timeout: 120000 * P });
      await alert.getByRole("button", { name: "Troubleshoot" }).click();
      const dialog = page.getByRole("dialog", { name: "Troubleshoot" });
      await dialog.getByRole("region", { name: "Logs" }).waitFor();
      for (const name of ["Report", "Undo last change", "Reload Studio"])
        await dialog.getByRole("button", { name, exact: true }).waitFor();
      await dialog.getByRole("button", { name: "Close troubleshooting", exact: true }).waitFor();
      const report = page.getByRole("dialog", { name: "Report this", exact: true });
      const response = Promise.withResolvers();
      const issueUrl = "https://github.com/smithable/smithable/issues/new?title=Synthetic";
      let preview = "failed";
      let sends = 0;
      let preferences = 0;
      const mockReport = heldRoute(async (route) => {
        if (route.request().method() === "GET") {
          if (preview === "failed") return route.abort();
          if (preview === "missing") return route.fulfill({ json: {} });
          return route.fulfill({ json: { text: preview } });
        }
        const request = route.request().postDataJSON();
        if (request?.send === false && request.choice === "never" && request.shown === undefined) {
          preferences++;
          return route.fulfill({ json: { ok: true } });
        }
        sends++;
        if (request?.send !== true || request.shown !== preview)
          throw new Error("the report request did not carry the displayed preview");
        if (sends === 2)
          return route.fulfill({
            status: 409,
            json: { ok: false, message: "The report changed." },
          });
        if (sends === 3) return route.fulfill({ json: { ok: true, url: "not a URL" } });
        if (sends === 4) return route.fulfill({ json: { ok: true, url: issueUrl } });
        await response.promise;
        return route.fulfill({ json: { ok: false, message: "Synthetic send failure" } });
      });
      await page.route("**/api/report", mockReport);
      const originalOpen = await page.evaluateHandle(() => window.open);
      const opener = dialog.getByRole("button", { name: "Report", exact: true });
      try {
        const send = report.getByRole("button", { name: "Send report", exact: true });
        const reload = report.getByRole("button", { name: "Reload report", exact: true });
        await opener.click();
        await report.getByRole("alert").waitFor();
        if (!(await send.isDisabled())) throw new Error("Send enabled after preview load failed");
        preview = "missing";
        await reload.click();
        await page.waitForFunction(
          () =>
            document.activeElement?.textContent ===
            "Nothing has failed, so there is nothing to report.",
        );
        if (!(await send.isDisabled())) throw new Error("Send enabled without a preview");
        await report.getByRole("button", { name: "Close report", exact: true }).click();
        await report.waitFor({ state: "detached" });
        preview = "Synthetic failure";
        await opener.click();
        await send.click();
        await report.getByText("Finishing the report request…", { exact: true }).waitFor();
        for (let attempt = 0; attempt < 3; attempt++) {
          await page.keyboard.press("Escape");
          if (!(await report.isVisible())) throw new Error("Escape closed a pending report");
        }
        for (const name of ["Close report", "Cancel", "Never ask", "Send report"]) {
          if (!(await report.getByRole("button", { name, exact: true }).isDisabled()))
            throw new Error(`${name} remained available during a report request`);
        }
        response.resolve();
        await report
          .getByRole("alert")
          .getByText("Synthetic send failure", { exact: true })
          .waitFor();
        if (sends !== 1) throw new Error("the report was sent more than once");
        await send.click();
        await reload.waitFor();
        if (!(await send.isDisabled())) throw new Error("Send enabled on a stale report");
        preview = "Updated synthetic failure";
        await reload.click();
        await report.getByText(preview, { exact: true }).waitFor();
        if (sends !== 2) throw new Error("reloading the report attempted a send");
        await page.evaluate(() => {
          window.open = () => null;
        });
        await send.click();
        await report
          .getByText("Studio could not open the GitHub issue link.", { exact: true })
          .waitFor();
        if (await report.getByRole("link").count())
          throw new Error("a malformed issue link was shown");
        await send.click();
        const issue = report.getByRole("link", { name: "Open the issue on GitHub", exact: true });
        await issue.waitFor();
        if ((await issue.getAttribute("href")) !== issueUrl)
          throw new Error("the blocked report popup left no valid issue link");
        if (sends !== 4) throw new Error("the updated report was sent more than once per click");
        await report.getByRole("button", { name: "Close report", exact: true }).click();
        await report.waitFor({ state: "detached" });
        await focusReturned(opener, "closing the report did not restore focus to Troubleshoot");
        await opener.click();
        await report.getByRole("button", { name: "Never ask", exact: true }).click();
        await report.waitFor({ state: "detached" });
        if (preferences !== 1 || sends !== 4) throw new Error("Never ask dispatched a report");
        await focusReturned(opener, "Never ask did not restore focus to Troubleshoot");
      } finally {
        response.resolve();
        await mockReport.remove(page, "**/api/report");
        await page.evaluate((open) => {
          window.open = open;
        }, originalOpen);
        await originalOpen.dispose();
      }
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await alert.getByRole("button", { name: "Dismiss" }).click();
      if (readFileSync(join(dir, "smithable.context.yml"), "utf8").includes("no-such-package"))
        throw new Error("the context file kept the failed change");
      page.once("dialog", (d) => d.accept());
      await page.getByRole("button", { name: "Discard", exact: true }).click();
      await page.getByLabel("File", { exact: true }).selectOption("smithable.yml");
    },
  );
  await step("the preview shows a change made elsewhere", async () => {
    await op("setSearch", { page: "orders", fields: ["number"] });
    // The preview may still be restarting after the last change on a slow runner; a page that
    // failed to load is not retried by the frame. Go to the page again until it shows, for up
    // to three minutes.
    const search = preview.getByRole("searchbox", { name: "Search by number" });
    for (const deadline = Date.now() + 180000 * P; ; ) {
      await openPreview("/orders");
      try {
        await search.waitFor({ timeout: 30000 * P });
        break;
      } catch (error) {
        if (Date.now() > deadline) throw error;
      }
    }
  });
  await step(
    "a change whose regeneration fails is rolled back, and the preview comes back; so does a crashed one, and a page opened while it was down shows once it is up",
    async () => {
      const health = async () => {
        for (let i = 0; i < 60 * P; i++) {
          try {
            if ((await fetch(`http://localhost:${port + 1}/health`)).ok) return;
          } catch {}
          await new Promise((r) => setTimeout(r, 500));
        }
        throw new Error("the preview did not come back");
      };
      // Regenerating fails (on the beta it was the route generator; here a package that does
      // not exist cannot be installed): the change is rolled back.
      const answer = await (
        await fetch(`http://localhost:${port}/api/op`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-smithable": "1" },
          body: JSON.stringify({
            name: "setPackage",
            args: { name: "smithable-no-such-package", version: "9.9.9" },
          }),
        })
      ).json();
      if (answer.ok || !answer.output.includes("Nothing was changed."))
        throw new Error(`the failed change was not rolled back: ${answer.output}`);
      if (readFileSync(join(dir, "smithable.context.yml"), "utf8").includes("no-such-package"))
        throw new Error("the context file kept the failed change");
      // Studio offers to report it; the report holds the change and the spec, never records.
      if (answer.report !== "offer") throw new Error(`no report offered: ${answer.report}`);
      const report = await (await fetch(`http://localhost:${port}/api/report`)).json();
      if (
        !report.text?.includes("smithable-no-such-package") ||
        !report.text.includes("smithable.yml")
      )
        throw new Error(`the report: ${report.text?.slice(0, 300)}`);
      if (report.text.includes("ORD-1001")) throw new Error("the report holds records");
      // A refusal is not a failure: a name that does not fit offers no report, not even the
      // earlier one.
      const refused = await (
        await fetch(`http://localhost:${port}/api/op`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-smithable": "1" },
          body: JSON.stringify({
            name: "addField",
            args: { model: "Customer", field: "Bad Name", type: "string" },
          }),
        })
      ).json();
      if (refused.ok || !refused.output.includes("must start with a lowercase letter"))
        throw new Error(`the name was not refused: ${refused.output}`);
      if (refused.report) throw new Error(`a refusal offered a report: ${refused.report}`);
      await health();
      // A preview that stops by itself is started again. It is the process on the preview's port.
      const held = listening(spawnSync("ss", ["-ltnpH"], { encoding: "utf8" }).stdout ?? "");
      const { pid } = held.get(port + 1) ?? {};
      if (!pid) throw new Error("no preview process to stop");
      process.kill(pid);
      // One Go while it is down (the customers page, titled Clients by now): the preview waits
      // ("Starting…") and opens the page once the server answers again, without a reload.
      await openPreview("/customers");
      await health();
      await preview
        .getByRole("heading", { name: "Clients", level: 1 })
        .waitFor({ timeout: 60000 * P });
    },
  );
  await step("an agent changes the app over MCP (HTTP), and Studio shows it", async () => {
    // An unsaved edit in the spec editor (one with a problem, which leaving cannot save) is kept
    // when the file changes under it.
    await page.getByLabel("File", { exact: true }).selectOption("smithable.yml");
    const editor = page.getByLabel("smithable.yml", { exact: true });
    const typed = `${await editor.evaluate((e) => e.value)}unsaved: [broken\n`;
    await editor.evaluate((e, value) => {
      e.value = value;
    }, typed);
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`http://localhost:${port}/mcp`)),
    );
    const result = await client.callTool({
      name: "smithable_add_field",
      arguments: { model: "Customer", field: "vatNumber", type: "text" },
    });
    await client.close();
    if (result.isError) throw new Error(result.content[0].text);
    for (let i = 0; i < 60 * P; i++) {
      const { trace: made } = await (await fetch(`${base}/api/project`)).json();
      if (made[0]?.description === "Add field vatNumber (text) to Customer") break;
      if (i === 60 * P - 1)
        throw new Error(`the agent's change is not the newest: ${made[0]?.description}`);
      await new Promise((r) => setTimeout(r, 500));
    }
    await page
      .getByText("smithable.yml changed on disk while you were editing.")
      .waitFor({ timeout: 30000 * P });
    if ((await editor.evaluate((e) => e.value)) !== typed)
      throw new Error("the unsaved edit was replaced");
    await page.getByRole("button", { name: "Use the file on disk" }).click();
    if (!(await editor.evaluate((e) => e.value)).includes("vatNumber"))
      throw new Error("not the file on disk");
  });
  await step(
    "Studio is not framed by other sites, and applies only the proposal it showed",
    async () => {
      const answer = await fetch(`${base}/`);
      if (answer.headers.get("content-security-policy") !== "frame-ancestors 'none'")
        throw new Error(`CSP: ${answer.headers.get("content-security-policy")}`);
      const post = (path, body) =>
        fetch(`${base}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-smithable": "1" },
          body: JSON.stringify(body),
        }).then((r) => r.json());
      const proposal = await post("/api/ask", { request: "Add a phone field to customers" });
      if (!proposal.id) throw new Error(JSON.stringify(proposal));
      const stale = await post("/api/ask/apply", { id: "another" });
      if (stale.ok || !/no longer the latest/.test(stale.output))
        throw new Error(JSON.stringify(stale));
    },
  );
  await step(
    "a web page cannot reach Studio through another host name, its events included",
    async () => {
      for (const path of ["/api/project", "/api/events"]) {
        const status = await new Promise((resolve, reject) =>
          request({ port, path, headers: { host: "evil.example" } }, (r) => {
            r.destroy();
            resolve(r.statusCode);
          })
            .on("error", reject)
            .end(),
        );
        if (status !== 403) throw new Error(`${path} answered ${status}`);
      }
    },
  );
  await step(
    "Content's Languages adds a language, shows each text beside its words in it, saves one, and takes the language away",
    async () => {
      // Late in the run, so the steps before keep their last change; No code first again.
      await firstWindow("nocode");
      await sub("Content");
      const languages = page.getByRole("region", { name: "Languages" });
      await languages.getByLabel("Add a language").selectOption("sv");
      await languages.getByRole("button", { name: "Add", exact: true }).click();
      const texts = page.getByRole("region", { name: "Texts in Swedish" });
      await texts.waitFor({ timeout: 60000 * P });
      await texts.getByText(/texts have no Swedish words yet/).waitFor();
      const file = join(dir, "smithable.content.sv.yml");
      const box = texts.getByLabel("Customers in Swedish").first();
      await box.fill("Kunder");
      await box.press("Enter");
      for (let i = 0; i < 60 * P && !readFileSync(file, "utf8").includes("Kunder"); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (!readFileSync(file, "utf8").includes("Kunder"))
        throw new Error(`the Swedish file has no Kunder:\n${readFileSync(file, "utf8")}`);
      await texts.getByRole("button", { name: "Remove Swedish" }).click();
      await page.getByRole("button", { name: "Apply anyway" }).click({ timeout: 30000 * P });
      for (let i = 0; i < 60 * P && existsSync(file); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (existsSync(file)) throw new Error("removing Swedish left its file");
    },
  );
  await step(
    "Content's form: a page's subtitle changed there lands in the content file",
    async () => {
      const texts = page.getByRole("region", { name: "The texts" });
      const pagesArea = texts.locator('details[data-key="pages"]').first();
      if (!(await pagesArea.evaluate((d) => d.open)))
        await pagesArea.locator("summary").first().click();
      const customers = await entry(pagesArea, "customers");
      const box = customers.getByRole("textbox", { name: "subtitle" });
      await box.fill("Every client and their orders.");
      await box.press("Enter");
      const file = join(dir, "smithable.content.yml");
      for (
        let i = 0;
        i < 60 * P && !readFileSync(file, "utf8").includes("Every client and their orders.");
        i++
      )
        await new Promise((r) => setTimeout(r, 1000));
      if (!readFileSync(file, "utf8").includes("Every client and their orders."))
        throw new Error("the subtitle did not reach the content file");
      await sub("Behavior");
    },
  );
  await step("A mail template opens in a wide editor with a live sample", async () => {
    await op("addOutgoing", {
      outgoing: "customerWelcome",
      when: "Customer created",
      recipient: "email",
    });
    await sub("Content");
    const title = "Edit mail template for Customer welcome";
    const edit = page.getByRole("button", { name: title, exact: true });
    await edit.click({ timeout: 30000 * P });
    const dialog = page.getByRole("dialog", { name: title });
    const subject = dialog.getByRole("textbox", { name: "Subject", exact: true });
    const sample = dialog.getByRole("region", { name: "Mail preview" });
    const subjectBox = await subject.boundingBox();
    const sampleBox = await sample.boundingBox();
    if (!subjectBox || !sampleBox || sampleBox.x < subjectBox.x + subjectBox.width)
      throw new Error("the editor and sample are not side by side");
    await subject.fill("Welcome, {title}");
    await dialog
      .getByRole("textbox", { name: "Text", exact: true })
      .fill("Thank you for joining us.");
    await sample.getByText("Welcome, Nordic Timber Oy", { exact: true }).waitFor();
    await sample.getByText("Thank you for joining us.", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Save template" }).click();
    await dialog.getByRole("button", { name: "Close", exact: true }).click({ timeout: 60000 * P });
    await dialog.waitFor({ state: "hidden" });
    await edit.click();
    if ((await subject.inputValue()) !== "Welcome, {title}")
      throw new Error("the saved subject was not loaded");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await page.route("**/api/outbox", (route) =>
      route.fulfill({
        json: [
          {
            file: "first",
            subject: "First mail",
            to: "first@example.invalid",
            at: "2026-11-19T18:00:00Z",
            text: "First preview",
          },
          {
            file: "second",
            subject: "Second mail",
            to: "second@example.invalid",
            at: "2026-11-19T18:01:00Z",
            text: "Second preview",
          },
        ],
      }),
    );
    const outbox = page.getByRole("dialog", { name: "Outbox", exact: true });
    await (await toolbarAction(page, "Outbox")).click();
    await outbox.getByRole("button", { name: /^Second mail/ }).click();
    await outbox.getByRole("button", { name: title, exact: true }).click();
    await dialog
      .getByRole("region", { name: "Mail preview", exact: true })
      .getByText("Welcome, Nordic Timber Oy", { exact: true })
      .waitFor();
    await dialog.getByRole("button", { name: "Back to Mail", exact: true }).click();
    if (
      (await outbox.getByRole("button", { name: /^Second mail/ }).getAttribute("aria-current")) !==
      "true"
    )
      throw new Error("the Outbox did not keep its selected message");
    await outbox.getByText("Second preview", { exact: true }).waitFor();
    await outbox.getByRole("button", { name: "Close", exact: true }).click();
    await page.unroute("**/api/outbox");
    await op("setTexts", {
      texts: { "outgoing.customerWelcome.subject": "", "outgoing.customerWelcome.text": "" },
    });
    await op("removeOutgoing", { outgoing: "customerWelcome" });
    await sub("Behavior");
  });
  await step(
    "Behavior: a kind of record's description changed there lands in smithable.yml",
    async () => {
      const customer = await entry(await area("models"), "Customer");
      let box = customer.getByRole("textbox", { name: "What it is for", exact: true }).first();
      if (!(await box.isVisible())) {
        await customer
          .locator("summary", { hasText: /^Not set/ })
          .first()
          .click();
        box = customer.getByRole("textbox", { name: "What it is for", exact: true }).first();
      }
      await box.fill("Everyone we sell to.");
      await box.press("Enter");
      const file = join(dir, "smithable.yml");
      for (
        let i = 0;
        i < 60 * P && !readFileSync(file, "utf8").includes("Everyone we sell to.");
        i++
      )
        await new Promise((r) => setTimeout(r, 1000));
      if (!readFileSync(file, "utf8").includes("description: Everyone we sell to."))
        throw new Error("the description did not reach smithable.yml");
    },
  );
  await step(
    "Behavior adds a kind of record and a field, renames the field and a page and changes the field's type and where it is unique, through their operations",
    async () => {
      await sub("Behavior");
      await area("models");
      const file = join(dir, "smithable.yml");
      const waitFile = async (text) => {
        for (let i = 0; i < 60 * P && !readFileSync(file, "utf8").includes(text); i++)
          await new Promise((r) => setTimeout(r, 1000));
        if (!readFileSync(file, "utf8").includes(text))
          throw new Error(`no ${text} in smithable.yml`);
      };
      // A kind of record comes from the creation wizard: words, then the change as a form,
      // nothing written before Create; Dismiss goes back to the words.
      const models = await area("models");
      await models.getByRole("button", { name: "Add a kind of record…" }).click();
      const wizard = page.getByRole("region", { name: "Add a kind of record" });
      const words = wizard.getByLabel("Add a kind of record, in your words");
      await words.fill("suppliers with a name and an email");
      await words.press("Escape");
      const discard = page.getByRole("dialog", { name: "Discard creation draft?", exact: true });
      await discard.waitFor();
      await page.keyboard.press("Escape");
      await discard.waitFor({ state: "hidden" });
      if ((await words.inputValue()) !== "suppliers with a name and an email")
        throw new Error("Escape from the confirmation lost the wizard draft");
      await words.press("Enter");
      const kind = wizard.getByLabel("Kind of record", { exact: true });
      await kind.waitFor({ timeout: 60000 * P });
      if (readFileSync(file, "utf8").includes("Supplier:"))
        throw new Error("the wizard wrote before Create");
      await wizard.getByRole("button", { name: "Dismiss" }).click();
      if ((await words.inputValue()) !== "suppliers with a name and an email")
        throw new Error("Dismiss did not keep the words");
      await words.press("Enter");
      // Edited in the form: the name given there is the one made.
      await kind.fill("Vendor");
      await wizard.getByRole("button", { name: "Create" }).click();
      await waitFile("Vendor:");
      await wizard.waitFor({ state: "detached" });
      const customer = await entry(await area("models"), "Customer");
      await customer.getByLabel("New entry in fields").fill("website");
      await customer
        .getByLabel("New entry in fields")
        .locator("..")
        .getByRole("button", { name: "Add" })
        .click();
      await waitFile("website: string");
      // Studio has the new spec before the entry is opened: its refresh rebuilds the entry, and a
      // click during it lands on a moving row ("element is not stable", two walks on 2026-12-05).
      await status
        .getByText("Customers: added a website")
        .first()
        .waitFor({ timeout: 60000 * P });
      // A field is renamed through renameField, which keeps its data.
      await customer.locator("summary", { hasText: /^Website$/ }).click();
      await customer.getByLabel("New name for website").fill("homepage");
      await customer
        .getByLabel("New name for website")
        .locator("..")
        .getByRole("button", { name: "Rename", exact: true })
        .click();
      await waitFile("homepage: string");
      // A field's type is its own control in the form, changed through changeField.
      const homepage = customer.locator("details", {
        has: page.locator("summary", { hasText: /^Homepage$/ }),
      });
      // Studio rebuilds the entry when it takes up a new spec, closed unless Behavior points at it:
      // open it again before each edit inside it (T2051).
      const openHomepage = async () => {
        if (!(await homepage.evaluate((d) => d.open)))
          await homepage.locator("summary", { hasText: /^Homepage$/ }).click();
      };
      await openHomepage();
      await homepage.getByLabel("Field type").selectOption({ label: "Web address" });
      await homepage.getByRole("button", { name: "Change field" }).click();
      // Another type may lose values, so it is confirmed first.
      await page.getByRole("button", { name: "Apply anyway" }).click();
      await waitFile("homepage: url");
      // Studio has the new spec before the next edit: its refresh would reset a choice made sooner.
      await status
        .getByText("Customers: now a homepage (a web address)")
        .waitFor({ timeout: 60000 * P });
      // Where it is unique (uniqueness.md): a scope is the field's own key, through setFieldRules,
      // and back to not unique.
      await openHomepage();
      await homepage
        .getByLabel("Unique", { exact: true })
        .selectOption({ label: "Unique in the whole app" });
      await homepage.getByRole("button", { name: "Change field" }).click();
      await waitFile("unique: app");
      // Studio has taken up the saved spec once the type change's line has gone: only then is the
      // entry rebuilt, so opening it sooner could be undone before the next choice.
      await status
        .getByText("Customers: now a homepage (a web address)")
        .waitFor({ state: "detached", timeout: 60000 * P });
      // The same: the form shows the scope written before it is taken away again.
      const unique = homepage.locator("form").getByLabel("Unique", { exact: true });
      for (
        let i = 0;
        i < 60 * P &&
        (await unique.evaluate((s) => s.selectedOptions[0]?.textContent)) !==
          "Unique in the whole app";
        i++
      )
        await new Promise((r) => setTimeout(r, 500));
      await openHomepage();
      await unique.selectOption({ label: "Not unique" });
      await homepage.getByRole("button", { name: "Change field" }).click();
      for (let i = 0; i < 60 * P && readFileSync(file, "utf8").includes("unique: app"); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (readFileSync(file, "utf8").includes("unique: app"))
        throw new Error("Not unique did not take the scope away");
      // A page is renamed through renamePage, its references following; and back again.
      // The pages' own entries, not a customer's list of orders.
      const pages = await area("pages");
      const pageEntry = (name) => pages.locator(`details[data-path='["pages","${name}"]']`);
      const renameBox = (name) => pages.getByLabel(`New name for ${name}`, { exact: true });
      await pageEntry("orders").locator(":scope > summary").click();
      await renameBox("orders").fill("sales");
      await renameBox("orders").locator("..").getByRole("button", { name: "Rename" }).click();
      await waitFile("  sales:");
      if (!(await renameBox("sales").isVisible()))
        await pageEntry("sales").locator(":scope > summary").click();
      await renameBox("sales").fill("orders");
      await renameBox("sales").locator("..").getByRole("button", { name: "Rename" }).click();
      for (let i = 0; i < 60 * P && readFileSync(file, "utf8").includes("  sales:"); i++)
        await new Promise((r) => setTimeout(r, 1000));
      if (readFileSync(file, "utf8").includes("  sales:"))
        throw new Error("sales was not renamed back");
    },
  );
  await step(
    "a held fix opens from ?fix=<id> on its own branch, with a line saying what to do; an unknown one is refused (A 245)",
    async () => {
      const g = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" }).stdout.trim();
      const start = g("rev-parse", "--abbrev-ref", "HEAD");
      // The service's held version: a commit kept as refs/smithable/fix/<id>, not on any branch.
      const head = g("rev-parse", "HEAD");
      const held = g(
        "commit-tree",
        `${head}^{tree}`,
        "-p",
        head,
        "-m",
        "smithable: upgrade (held: src/custom/ does not fit)",
      );
      g("update-ref", "refs/smithable/fix/demo", held);
      // The welcome presentation can cover the tabs this step checks.
      const fixUrl = `${base}/?guide=off&fix=demo`;
      try {
        await page.goto(fixUrl);
        await firstWindow("nocode");
        const repair = page.getByText(
          "The fix is open. Make your repair in Code, then publish it.",
          {
            exact: true,
          },
        );
        const details = page.getByText(
          "You are on the fix demo (the branch fix/demo): repair src/custom/ until the app works, then publish.",
          { exact: true },
        );
        await repair.waitFor({ timeout: 30000 * P });
        await details.waitFor({ state: "hidden" });
        await firstWindow("code");
        await details.waitFor({ timeout: 30000 * P });
        await firstWindow("nocode");
        if (g("rev-parse", "--abbrev-ref", "HEAD") !== "fix/demo")
          throw new Error(
            `the project is on ${g("rev-parse", "--abbrev-ref", "HEAD")}, not fix/demo`,
          );
        if (new URL(page.url()).searchParams.has("fix"))
          throw new Error("?fix= stays in the address");
        const unknown = await fetch(`http://localhost:${port}/api/fix/open`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-smithable": "1" },
          body: JSON.stringify({ id: "no-such-fix" }),
        });
        if (unknown.status !== 404) throw new Error(`an unknown fix answered ${unknown.status}`);
        // Replaced by a newer rebuild: the ref goes, the owner's branch opens as they left it (A 247).
        g("checkout", start);
        g("update-ref", "-d", "refs/smithable/fix/demo");
        await page.goto(fixUrl);
        await page
          .getByText(
            "The saved fix has been replaced. You can finish and publish the repair you opened.",
            {
              exact: true,
            },
          )
          .waitFor({ timeout: 30000 * P });
        if (g("rev-parse", "--abbrev-ref", "HEAD") !== "fix/demo")
          throw new Error("the owner's branch did not open after its ref was gone");
      } finally {
        // Back where the rest of the test left the project.
        g("checkout", start);
        g("branch", "-D", "fix/demo");
        spawnSync("git", ["update-ref", "-d", "refs/smithable/fix/demo"], { cwd: dir });
        await page.goto(`http://localhost:${port}/`);
      }
    },
  );
  await step("a message from a window other than the preview is ignored", async () => {
    await page.goto(`${base}/?guide=off`);
    // Returning from a fix can replace a hydrated frame while Studio is still restoring the app.
    // Send from the frame Studio has made interactive, including if it was replaced while reading the project.
    const interactive = livePreview(page).locator("body[data-hydrated=true]");
    await interactive.waitFor({ timeout: 120000 * P });
    const before = (await project()).files.content;
    const texts = [];
    const onRequest = (request) => {
      if (new URL(request.url()).pathname === "/api/op") texts.push(request.postDataJSON().args);
    };
    const message = (path, text) => ({ source: "smithable-preview", type: "text", path, text });
    page.on("request", onRequest);
    try {
      // Studio's own window, not the preview frame, pretending to be the preview.
      await page.evaluate(
        (m) => window.postMessage(m, "*"),
        message("pages.customers.title", "Hacked"),
      );
      // Then the preview itself, with a text for a page the app does not have: Studio takes it up
      // and the operation refuses it. Messages are heard in order, so had the first been acted on,
      // its text would have been asked for before this one.
      const heard = page
        .waitForResponse((r) => r.request().postDataJSON()?.args?.text === "From the preview", {
          timeout: 60000 * P,
        })
        .then((r) => r.json())
        .catch((error) => ({ error }));
      await interactive.evaluate(
        (_, m) => window.parent.postMessage(m, "*"),
        message("pages.nowhere.title", "From the preview"),
      );
      const answer = await heard;
      if (texts.some((t) => t.text !== "From the preview"))
        throw new Error(`the message was acted on: ${JSON.stringify(texts)}`);
      if (answer.error) throw answer.error;
      if (answer.ok) throw new Error("a page the app does not have was given a text");
    } finally {
      page.off("request", onRequest);
    }
    if ((await project()).files.content !== before) throw new Error("the message was acted on");
  });
  await step(
    "a form on another site cannot change the project, and a folder path is no crash",
    async () => {
      const answer = (path, method, headers, body) =>
        new Promise((resolve, reject) =>
          request(
            { port, path, method, headers: { host: `localhost:${port}`, ...headers } },
            (r) => {
              r.resume();
              resolve(r.statusCode);
            },
          )
            .on("error", reject)
            .end(body),
        );
      const form = await answer(
        "/api/op",
        "POST",
        { "content-type": "text/plain", origin: "https://evil.example" },
        JSON.stringify({ name: "removeField", args: { model: "Customer", field: "notes" } }),
      );
      if (form !== 403) throw new Error(`a cross-site form answered ${form}`);
      // The tools for assistants: a page on another site that calls them is refused.
      const tools = await answer(
        "/mcp",
        "POST",
        { "content-type": "application/json", origin: "https://evil.example" },
        JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      );
      if (tools !== 403) throw new Error(`/mcp from another site answered ${tools}`);
      if ((await answer("/assets", "GET", {})) !== 200) throw new Error("a folder path failed");
    },
  );
  // docs/design/fast-start.md: a hosted workspace waits with Studio running and gets its app
  // when someone claims it. Never a person's own project.
  const replace = async (at, body) => {
    const ask = () =>
      fetch(`http://localhost:${at}/api/project/replace`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-smithable": "1" },
        body: JSON.stringify(body),
      });
    // One more try after a second when the request itself failed (a pooled connection the
    // server had closed meanwhile: the answer is the same either way); a server that is down
    // fails the second time too, and the cause is printed.
    const answer = await ask().catch(async () => {
      await new Promise((r) => setTimeout(r, 1000));
      return ask();
    });
    return { status: answer.status, ...(await answer.json()) };
  };
  // The preview answers on the app that came in, in the process it was running in: a start
  // would say so in Studio's log, which begins anew with the app.
  const previewUp = async (at) => {
    for (let i = 0; i < 480 * P; i++) {
      const up = await fetch(`http://localhost:${at}/health`).then(
        (r) => r.ok,
        () => false,
      );
      if (up) return new Promise((r) => setTimeout(r, 1500));
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("the waiting workspace's preview did not answer");
  };
  const notStartedAgain = async (studio, dir) => {
    const at = Number(new URL(studio).port) + 1;
    for (let i = 0; i < 240 * P; i++) {
      if (
        await fetch(`http://localhost:${at}/health`).then(
          (r) => r.ok,
          () => false,
        )
      )
        break;
      if (i === 240 * P - 1) {
        // Rare (T2402): what Studio's log said last, so the failure names its cause.
        const said = await fetch(`${studio}/api/logs`, { signal: AbortSignal.timeout(5000) })
          .then((r) => r.json())
          .catch((error) => [`no log: ${error.message}`]);
        // And what the app that came in knows of /health (T2402): its route list, and its home page.
        const tree =
          dir && existsSync(join(dir, "src/routeTree.gen.ts"))
            ? readFileSync(join(dir, "src/routeTree.gen.ts"), "utf8").includes("/health")
            : "no route list";
        const home = await fetch(`http://localhost:${at}/`, {
          signal: AbortSignal.timeout(5000),
        }).then(
          (r) => r.status,
          (e) => e.message,
        );
        throw new Error(
          `routes list /health: ${tree}; / answers ${home}; the preview did not answer on the new app; Studio's log ends:\n${Array.isArray(said) ? said.slice(-25).join("\n") : JSON.stringify(said)}`,
        );
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    const starts = await startsWithOneMore(studio);
    if (starts.length !== 1)
      throw new Error(`the preview was started again: ${starts.join(" | ")}`);
  };
  const finished = join(root, "finished-booking");
  await step("a project that Studio was not started to replace refuses, untouched", async () => {
    const made = spawnSync("node", [cli, "new", finished, "--starter", "booking"], {
      encoding: "utf8",
    });
    if (made.status !== 0) throw new Error(made.stdout + made.stderr);
    rmSync(join(finished, "node_modules"), { recursive: true, force: true });
    const refused = await replace(port, { from: finished });
    if (refused.status !== 403 || refused.ok) throw new Error(JSON.stringify(refused));
    if (!readFileSync(join(dir, "smithable.yml"), "utf8").includes("Customer:"))
      throw new Error("the project was touched");
  });
  let waiting;
  try {
    await step(
      "a Studio started as replaceable gets another app once, under its running preview",
      async () => {
        const pool = join(root, "pool");
        const made = spawnSync("node", [cli, "new", pool, "--starter", "records"], {
          encoding: "utf8",
        });
        if (made.status !== 0) throw new Error(made.stdout + made.stderr);
        waiting = spawn(
          "node",
          [cli, "studio", pool, "--port", String(port + 2), "--replaceable"],
          { detached: true, env: { ...process.env, SMITHABLE_LOCAL_MODEL: "" } },
        );
        const other = `http://localhost:${port + 2}`;
        const preview = `http://localhost:${port + 3}`;
        const answers = async (url, within) => {
          for (let i = 0; i < within * 4; i++) {
            const status = await fetch(url, { redirect: "manual" }).then(
              (r) => r.status,
              () => 0,
            );
            if (status === 200) return true;
            await new Promise((r) => setTimeout(r, 250));
          }
          return false;
        };
        if (!(await answers(`${preview}/health`, 120))) throw new Error("the first preview");
        // An app whose packages are not the ones installed is refused, and may be asked again.
        const odd = join(root, "odd");
        cpSync(finished, odd, { recursive: true });
        const pkg = JSON.parse(readFileSync(join(odd, "package.json"), "utf8"));
        pkg.dependencies.dayjs = "1.11.13";
        writeFileSync(join(odd, "package.json"), JSON.stringify(pkg));
        const unfit = await replace(port + 2, { from: odd });
        if (unfit.ok || !unfit.output.includes("other packages")) throw new Error(unfit.output);
        if (!readFileSync(join(pool, "smithable.yml"), "utf8").includes("Our Collection"))
          throw new Error("a refused replacement touched the project");

        const started = Date.now();
        const done = await replace(port + 2, {
          from: finished,
          name: "Morning Yoga",
          admin: "tester@example.org",
        });
        if (!done.ok) throw new Error(done.output);
        // Studio shows the new app at once, under the person's name for it and with them as
        // its administrator; its history starts anew.
        const project = await (await fetch(`${other}/api/project`)).json();
        if (project.name !== "Morning Yoga") throw new Error(`Studio shows ${project.name}`);
        if (project.trace?.length) throw new Error("the new app has the old one's history");
        if (!readFileSync(join(pool, "smithable.auth.yml"), "utf8").includes("tester@example.org"))
          throw new Error("the administrator was not set");
        // A history of its own, from the swap: the start alone, none of the starter's (cloud #348).
        const log = spawnSync("git", ["log", "--format=%s"], { cwd: pool, encoding: "utf8" });
        if (log.stdout.trim() !== "smithable: start of history")
          throw new Error(`the history after the swap: ${log.stdout || log.stderr}`);
        // The preview answers on the new app: a page only the booking site has.
        if (!(await answers(`${preview}/schedule`, 60)))
          throw new Error("the preview does not show the new app's schedule");
        console.log(
          `    (the preview answered ${Math.round((Date.now() - started) / 100) / 10} s after the request)`,
        );
        // Nothing was bundled again for it (the blog shows Markdown, the collection did not):
        // every app lists the same libraries.
        if (!(await answers(`${preview}/blog`, 30))) throw new Error("the blog did not answer");
        // Its log starts with it: nothing of the app that was there, nor of the exchange.
        const said = await (await fetch(`${other}/api/logs`)).json();
        const stale = said.filter((l) =>
          /Our Collection|Failed to load url|optimized dependencies changed/.test(l),
        );
        if (stale.length) throw new Error(`the log has: ${stale[0].slice(0, 200)}`);
        // Once: the app is a person's own now.
        const again = await replace(port + 2, { from: finished });
        if (again.status !== 403) throw new Error(`a second replacement answered ${again.status}`);
      },
    );
    await step(
      "from a description without a model the starter comes in under the running preview, and Studio says it is the starter unchanged",
      async () => {
        const pool = join(root, "pool");
        process.kill(-waiting.pid);
        await new Promise((r) => setTimeout(r, 1500));
        waiting = spawn(
          "node",
          [cli, "studio", pool, "--port", String(port + 2), "--replaceable"],
          { detached: true, env: { ...process.env, SMITHABLE_LOCAL_MODEL: "" } },
        );
        const other = `http://localhost:${port + 2}`;
        // The waiting workspace is ready when its own preview has answered (as the service
        // waits before it offers one): what the log says after that is about the new app.
        await previewUp(port + 3);
        const done = await replace(port + 2, {
          describe: "A site to show my dogs",
          starter: "records",
          name: "Dogs",
          admin: "tester@example.org",
        });
        if (
          !done.ok ||
          !done.output.includes("No model is set up, so this is the records starter unchanged")
        )
          // The end: what stopped it follows the summary the step prints first.
          throw new Error(`ok ${done.ok}: ${done.output.trim().split("\n").slice(-11).join("\n")}`);
        const project = await (await fetch(`${other}/api/project`)).json();
        if (project.name !== "Dogs") throw new Error(`Studio shows ${project.name}`);
        if (!project.notice?.includes("starter unchanged, not an app made from your description"))
          throw new Error(`no notice: ${project.notice}`);
        if (readFileSync(join(pool, "smithable.yml"), "utf8").includes("ClassType"))
          throw new Error("the app that was there is still there");
        ownHistory(pool);
        await notStartedAgain(other, pool);
      },
    );
    await step(
      "an app from a description is made beside the project and comes in under the running preview",
      async () => {
        const pool = join(root, "pool");
        process.kill(-waiting.pid);
        await new Promise((r) => setTimeout(r, 1500));
        waiting = spawn(
          "node",
          [cli, "studio", pool, "--port", String(port + 2), "--replaceable"],
          {
            detached: true,
            env: {
              ...process.env,
              SMITHABLE_LOCAL_MODEL: "fake-model",
              SMITHABLE_LOCAL_URL: model.url,
            },
          },
        );
        const other = `http://localhost:${port + 2}`;
        await previewUp(port + 3);
        const done = await replace(port + 2, {
          describe: "A booking site for a pilates studio",
          admin: "tester@example.org",
        });
        if (!done.ok) throw new Error(done.output);
        const project = await (await fetch(`${other}/api/project`)).json();
        if (project.name !== "Lotus Pilates") throw new Error(`Studio shows ${project.name}`);
        if (project.notice) throw new Error(`a notice for a draft that worked: ${project.notice}`);
        if (existsSync(`${pool}.incoming`))
          throw new Error("what was made beside it is still there");
        ownHistory(pool);
        await notStartedAgain(other, pool);
      },
    );
    // docs/design/while-it-is-made.md: the person is let into Studio at once, and Studio says
    // where the making of their app is.
    await step(
      "a described app can be taken on at once: Studio says where its making is, and lets nothing else change the project meanwhile",
      async () => {
        const pool = join(root, "pool");
        process.kill(-waiting.pid);
        await new Promise((r) => setTimeout(r, 1500));
        waiting = spawn(
          "node",
          [cli, "studio", pool, "--port", String(port + 2), "--replaceable"],
          {
            detached: true,
            env: {
              ...process.env,
              SMITHABLE_LOCAL_MODEL: "fake-model",
              SMITHABLE_LOCAL_URL: model.url,
            },
          },
        );
        const other = `http://localhost:${port + 2}`;
        await previewUp(port + 3);
        // The page, open before the description is sent: the making screen comes at once, with
        // the description and the bar, then the app's name and one line once the model has answered, then
        // Builder with the app (docs/design/while-it-is-made.md stage one).
        const watcher = await lookSeen.newPage({ viewport: { width: 1440, height: 900 } });
        await watcher.goto(`${other}/?guide=off`);
        await watcher
          .locator("header")
          .first()
          .waitFor({ timeout: 60000 * P });
        const seen = (async () => {
          const screen = watcher.getByRole("region", { name: "Your app is being made" });
          await screen
            .getByText("A booking site for a pilates studio")
            .waitFor({ timeout: 15000 * P });
          await screen.getByRole("progressbar").waitFor();
          if (!(await watcher.getByRole("button", { name: "Undo", exact: true }).isDisabled()))
            throw new Error("Undo is on while the app is being made");
          // Once drafted: the app's name, and one line of what it does, not the whole summary.
          await screen
            .getByRole("heading", { name: "Preparing Studio for Lotus Pilates" })
            .waitFor({ timeout: 15000 * P });
          if ((await screen.getByRole("region", { name: "What it does" }).locator("p").count()) > 1)
            throw new Error("the making page shows more than one line of what the app does");
          await screen.waitFor({ state: "detached", timeout: 60000 * P });
          await watcher
            .locator("[data-studio-header]")
            .getByText("Studio for Lotus Pilates", { exact: true })
            .waitFor({ timeout: 30000 * P });
        })();
        // Awaited after the making: a failure meanwhile is held for then, not thrown unhandled.
        seen.catch(() => {});
        const taken = await replace(port + 2, {
          describe: "A booking site for a pilates studio",
          admin: "tester@example.org",
          wait: false,
          usual: 20000,
        });
        if (taken.status !== 202 || !taken.accepted) throw new Error(JSON.stringify(taken));
        const stages = new Set();
        let drafted = false;
        let refused = false;
        let asked = [];
        for (let i = 0; ; i++) {
          const project = await (await fetch(`${other}/api/project`)).json();
          const making = project.making;
          if (!making) {
            if (project.name !== "Lotus Pilates") throw new Error(`Studio shows ${project.name}`);
            break;
          }
          if (i > 600) throw new Error(`still ${making.stage} after a minute`);
          if (making.stage === "failed") throw new Error(`the making failed: ${making.error}`);
          if (
            making.description !== "A booking site for a pilates studio" ||
            making.usual !== 20000
          )
            throw new Error(`making says ${JSON.stringify(making).slice(0, 200)}`);
          stages.add(making.stage);
          if (making.assumptions?.length) asked = making.assumptions.map((a) => a.question);
          // Once the model has answered, the draft's files are there for "What it does".
          if (making.files?.spec?.includes("Lotus Pilates")) drafted = true;
          if (!refused) {
            const change = await fetch(`${other}/api/op`, {
              method: "POST",
              headers: { "content-type": "application/json", "x-smithable": "1" },
              body: JSON.stringify({ name: "setApp", args: { name: "Mine" } }),
            });
            if (change.status === 409) refused = true;
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        if (!stages.size) throw new Error("Studio never said the app was being made");
        if (!drafted) throw new Error("the draft's files were never shown while it was built");
        if (!refused) throw new Error("a change was let through while the app was being made");
        try {
          await seen;
          // The draft's questions are the finished app's, not the placeholder's (T5222).
          if (!asked.length) throw new Error("the draft left nothing for Smith to ask");
          await watcher.waitForFunction(
            (want) => {
              const kept = JSON.parse(sessionStorage.getItem("smithable:assumptions") ?? "null");
              return (
                kept?.app === "Lotus Pilates" &&
                JSON.stringify(kept.assumptions.map((a) => a.question)) === want
              );
            },
            JSON.stringify(asked),
            { timeout: 15000 * P },
          );
        } finally {
          await watcher.close();
        }
        await notStartedAgain(other, pool);
      },
    );
    await step(
      "asked to, Studio reads the description itself: it asks only what that leaves open, drafts with the answer, and keeps what is typed meanwhile",
      async () => {
        const pool = join(root, "pool");
        const again = async () => {
          process.kill(-waiting.pid);
          await new Promise((r) => setTimeout(r, 1500));
          waiting = spawn(
            "node",
            [cli, "studio", pool, "--port", String(port + 2), "--replaceable"],
            {
              detached: true,
              env: {
                ...process.env,
                SMITHABLE_LOCAL_MODEL: "fake-model",
                SMITHABLE_LOCAL_URL: model.url,
              },
            },
          );
          await previewUp(port + 3);
        };
        const other = `http://localhost:${port + 2}`;
        const post = (path, body) =>
          fetch(`${other}${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-smithable": "1" },
            body: JSON.stringify(body),
          });
        const until = async (done, what) => {
          for (let i = 0; i < 600 * P; i++) {
            const project = await (await fetch(`${other}/api/project`)).json();
            if (project.making?.stage === "failed")
              throw new Error(`the making failed: ${project.making.error}`);
            if (done(project)) return project;
            await new Promise((r) => setTimeout(r, 100));
          }
          throw new Error(`never ${what}`);
        };
        // A starter's own description leaves nothing open: no question, and no model.
        await again();
        const calls = model.requests.length;
        const crm = JSON.parse(
          spawnSync("node", [cli, "starters", "--json"], { encoding: "utf8" }).stdout,
        ).find((starter) => starter.name === "crm").description;
        const plain = await replace(port + 2, { describe: crm, ask: true, wait: false });
        if (plain.status !== 202) throw new Error(JSON.stringify(plain));
        const asked = new Set();
        await until((project) => {
          if (project.making) asked.add(project.making.stage);
          return !project.making;
        }, "in place");
        if (asked.has("asking")) throw new Error("it asked about a starter's own description");
        if (model.requests.length !== calls) throw new Error("a model was asked for it");

        // The reader knows this is a status page for a team, not what visitors may see: one
        // question, at once and without a model; the answer goes into what the model drafts from.
        await again();
        const taken = await replace(port + 2, {
          describe: "A status page for our services",
          ask: true,
          wait: false,
        });
        if (taken.status !== 202) throw new Error(JSON.stringify(taken));
        const asking = await until((project) => project.making?.stage === "asking", "asked");
        const questions = asking.making.questions;
        if (questions.length !== 1 || questions[0].about !== "visitors")
          throw new Error(`asked ${JSON.stringify(questions)}`);
        if (model.requests.length !== calls) throw new Error("a model was asked before the draft");
        // What the person types meanwhile waits in Studio, and may be taken back.
        await post("/api/waiting", { add: "add a phone number to components" });
        await post("/api/waiting", { add: "not this one" });
        const kept = await (await post("/api/waiting", { remove: 1 })).json();
        if (kept.waiting.join() !== "add a phone number to components")
          throw new Error(`waiting: ${kept.waiting}`);
        const answered = await post("/api/making/answer", { answers: ["Yes, they can look"] });
        if (!answered.ok) throw new Error(`the answer was refused: ${answered.status}`);
        const made = await until((project) => !project.making, "in place");
        if (made.waiting?.join() !== "add a phone number to components")
          throw new Error(`what was typed did not wait: ${made.waiting}`);
        const drafted = model.requests.slice(calls).map((request) => JSON.stringify(request));
        if (!drafted.some((text) => text.includes("Yes, they can look")))
          throw new Error("the answer did not reach the draft");
        if ((await post("/api/making/answer", { answers: [] })).status !== 409)
          throw new Error("an answer was taken with nothing asked");

        // The same through the page (stage two of docs/design/while-it-is-made.md): the question
        // with its answers as buttons, the words box keeping what is typed, and once the app is
        // in place, the request made as if typed then.
        await again();
        const watcher = await lookSeen.newPage({ viewport: { width: 1440, height: 900 } });
        try {
          await watcher.goto(`${other}/?guide=off`);
          await watcher
            .locator("header")
            .first()
            .waitFor({ timeout: 60000 * P });
          const again2 = await replace(port + 2, {
            describe: "A status page for our services",
            ask: true,
            wait: false,
          });
          if (again2.status !== 202) throw new Error(JSON.stringify(again2));
          const form = watcher.getByRole("form", { name: "Questions" });
          await form.waitFor({ timeout: 15000 * P });
          const box = watcher.getByLabel("Describe a change, or ask a question");
          await box.fill("not this one");
          await watcher.getByRole("button", { name: "Make it once the app is there" }).click();
          // Kept, the box is empty again for the next one.
          await watcher.getByText("Waiting: not this one").waitFor();
          // The stand-in model drafts its pilates studio: a request that fits it, made by the
          // wording rules without a model.
          await box.fill("add a phone number to sessions");
          await watcher.getByRole("button", { name: "Make it once the app is there" }).click();
          await watcher.getByRole("button", { name: "Take back: not this one" }).click();
          await watcher.getByText("Waiting: not this one").waitFor({ state: "detached" });
          // Several suggestions may be chosen together.
          await form.getByRole("button").first().click();
          await form.getByRole("button").nth(1).click();
          if ((await form.locator("button[aria-pressed=true]").count()) !== 2)
            throw new Error("two suggestions cannot be chosen together");
          await form.getByRole("button", { name: "Make it" }).click();
          await form.waitFor({ state: "detached", timeout: 15000 * P });
          // The request that waited is proposed once the app is there (Smith comes into view for
          // it), and waits for Apply.
          await watcher
            .getByRole("region", { name: "Proposal" })
            .getByRole("button", { name: "Apply" })
            .click({ timeout: 90000 * P });
          // The queued request has run. Open Changes from the toolbar to read its result.
          await (await toolbarAction(watcher, "Changes")).click();
          const made = watcher
            .getByRole("list", { name: "Version history", exact: true })
            .getByText("Sessions: added a phone", { exact: true });
          await made.first().waitFor({ timeout: 90000 * P });
          const after = await (await fetch(`${other}/api/project`)).json();
          if (after.waiting?.length) throw new Error(`still waiting: ${after.waiting}`);
        } catch (error) {
          await watcher.screenshot({ path: join(root, "making.png") }).catch(() => {});
          throw error;
        } finally {
          await watcher.close();
        }

        // "Which AI?" over the making screen (T3615): whole on a phone and a computer; an app done
        // behind it waits, with the screen and the box, and shows once the box is closed.
        await again();
        const reading = await lookSeen.newPage({ viewport: { width: 1440, height: 900 } });
        try {
          await reading.goto(`${other}/?guide=off`);
          await reading
            .locator("header")
            .first()
            .waitFor({ timeout: 60000 * P });
          const third = await replace(port + 2, {
            describe: "A status page for our services",
            ask: true,
            wait: false,
          });
          if (third.status !== 202) throw new Error(JSON.stringify(third));
          const screen = reading.locator('section[aria-label="Your app is being made"]');
          const whichAi = screen.locator('[data-part="which-ai"]');
          const box = screen.locator('[data-part="which-ai-overlay"]');
          const close = box.getByRole("button", { name: "Close" });
          await whichAi.waitFor({ timeout: 15000 * P });
          for (const size of [
            { width: 390, height: 844 },
            { width: 1440, height: 900 },
          ]) {
            await reading.setViewportSize(size);
            await whichAi.click();
            await box.waitFor();
            await wholeInWindow(box, `the Which AI? box (${size.width} px)`);
            await close.scrollIntoViewIfNeeded();
            await wholeInWindow(close, `its Close button (${size.width} px)`);
            await close.click();
            await box.waitFor({ state: "detached" });
          }
          await whichAi.click();
          await box.waitFor();
          // The page has read the finished project before the box is looked at: a held app
          // changes nothing on the screen to wait for.
          const read = reading.waitForResponse(
            async (response) => {
              if (response.url() !== `${other}/api/project`) return false;
              const project = await response.json().catch(() => undefined);
              return project?.name === "Lotus Pilates" && !project.making;
            },
            { timeout: 90000 * P },
          );
          read.catch(() => {});
          const sent = await post("/api/making/answer", { answers: ["Yes, they can look"] });
          if (!sent.ok) throw new Error(`the answer was refused: ${sent.status}`);
          await (await read).finished();
          // A later read answered to the same page, and two frames: the earlier one is applied.
          await reading.evaluate(async () => {
            await (await fetch("/api/project")).text();
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          });
          await reading.waitForTimeout(1000);
          if (!(await screen.isVisible()) || !(await box.isVisible()))
            throw new Error("the app opened over the Which AI? box");
          await close.click();
          await screen.waitFor({ state: "detached", timeout: 30000 * P });
          await reading
            .locator("[data-studio-header]")
            .getByText("Studio for Lotus Pilates", { exact: true })
            .waitFor({ timeout: 30000 * P });
        } catch (error) {
          await reading.screenshot({ path: join(root, "making.png") }).catch(() => {});
          throw error;
        } finally {
          await reading.close();
        }
      },
    );
  } finally {
    try {
      if (waiting) process.kill(-waiting.pid);
    } catch {}
  }
  // The first-look picker last: it keeps a theme and leaves its lines in Smith's thread, which
  // the checks before it do not expect; its own fresh browser shows it whatever ran before.
  await checkFirstLook(browser, base, join(root, "failure.png"));
  await checkMakingVoiceWelcome(browser, base);
} catch (error) {
  // A failed step has said so above; anything else (a check outside the steps, the site not
  // built) is said here, and fails the run rather than skipping the steps after it.
  if (!failed) {
    console.log(`  ✗ ${error instanceof Error ? error.message : error}`);
    failed = true;
  }
} finally {
  await browser.close();
  try {
    process.kill(-server.pid);
  } catch {}
  await model.close();
}
// The theme lab (docs/design/theme-lab.md §3) on this app, once Studio is gone: a field changes
// the CSS in its frames without a regeneration, and Save adds the theme to the project.
if (!failed) {
  const labBrowser = await chromium.launch();
  const labUrl = `http://localhost:${port + 2}`;
  const lab = spawn(
    "node",
    [cli, "theme", "lab", "--app", dir, "--project", dir, "--port", String(port + 2)],
    { env: { ...process.env, SMITHABLE_NO_OPEN: "1" }, detached: true, stdio: "ignore" },
  );
  const labContext = await labBrowser.newContext({ viewport: { width: 1600, height: 1000 } });
  const labPage = await labContext.newPage();
  try {
    await step(
      "the theme lab: a field changes its frames' CSS, and Save adds the theme",
      async () => {
        for (let i = 0; i < 120 * P; i++) {
          if (
            await fetch(`${labUrl}/api/start`).then(
              (r) => r.ok,
              () => false,
            )
          )
            break;
          await new Promise((r) => setTimeout(r, 500));
        }
        await labPage.goto(`${labUrl}/?guide=off`);
        // The frames open once the app has signed the lab in; the landing page in light first.
        const inventory = await fetch(`${labUrl}/api/start`).then((r) => r.json());
        const homeLabel = inventory.frames[0].label;
        const listLabel = inventory.frames
          .find((f) => f.id.endsWith(":new"))
          .label.replace(/ · New$/, "");
        const recordLabel = inventory.frames.find((f) => f.kind === "record").label;
        const frame = labPage.frameLocator(`[data-frame="${homeLabel}-light"]`);
        await frame.locator("body[data-hydrated=true]").waitFor({ timeout: 120000 * P });
        // One page at a time, chosen by its tab: signed in (no sign-in form in the list), and the
        // record's page shows a record.
        const tab = (name) =>
          labPage.getByRole("group", { name: "Page" }).getByRole("button", { name, exact: true });
        await tab(listLabel).click();
        const list = labPage.frameLocator(`[data-frame="${listLabel}-light"]`);
        await list.locator("body[data-hydrated=true]").waitFor({ timeout: 60000 * P });
        if (await list.getByText(/^Sign in to /).count())
          throw new Error("the lab's frames are not signed in");
        await tab(recordLabel).click();
        const record = labPage.frameLocator(`[data-frame="${recordLabel}-light"]`);
        await record.locator("body[data-hydrated=true]").waitFor({ timeout: 60000 * P });
        if (await record.getByText("does not exist, or you cannot see it").count())
          throw new Error("the record frame shows no record");
        // The width at 100 % when it fits, the phone beside it, and dark in the same frame.
        await labPage.getByRole("button", { name: "Phone 390" }).click();
        const shown = await labPage
          .locator(`[data-frame="${recordLabel}-light"]`)
          .evaluate((f) => [f.clientWidth, f.getBoundingClientRect().width]);
        if (shown[0] !== 390 || Math.round(shown[1]) !== 390)
          throw new Error(`the phone width is shown as ${shown.join(" / ")}`);
        await labPage.getByRole("button", { name: "Laptop 1280" }).click();
        await labPage.getByLabel("Phone beside").check();
        await labPage
          .frameLocator(`[data-frame="${recordLabel}-light-phone"]`)
          .locator("body[data-hydrated=true]")
          .waitFor({ timeout: 60000 * P });
        const background = (mode) =>
          labPage
            .frameLocator(`[data-frame="${recordLabel}-${mode}"]`)
            .locator("body")
            .evaluate((b) => getComputedStyle(b).backgroundColor);
        const light = await background("light");
        await labPage.getByRole("button", { name: "Dark", exact: true }).click();
        for (let i = 0; i < 40 && (await background("dark")) === light; i++)
          await new Promise((r) => setTimeout(r, 250));
        if ((await background("dark")) === light) throw new Error("Dark left the frame light");
        await labPage.getByRole("button", { name: "Light", exact: true }).click();
        await labPage.getByLabel("Phone beside").uncheck();
        await tab(homeLabel).click();
        await frame.locator("body[data-hydrated=true]").waitFor({ timeout: 60000 * P });
        await checkPreviewPages(labPage, dir);
        await checkThemeLab(labPage);
        await labPage.getByLabel("Heading font", { exact: true }).selectOption("Fraunces");
        const sheet = frame.locator("style#sm-theme");
        for (
          let i = 0;
          i < 40 && !(await sheet.textContent().catch(() => ""))?.includes("Fraunces");
          i++
        )
          await new Promise((r) => setTimeout(r, 250));
        if (!(await sheet.textContent())?.includes('--font-heading: "Fraunces Variable"'))
          throw new Error("the frame did not get the heading font");
        await labPage.getByLabel("Name", { exact: true }).fill("lab-test");
        await labPage.getByRole("button", { name: /^Save/ }).click();
        await labPage.getByRole("status").getByText("Saved").waitFor();
        const saved = readFileSync(join(dir, "themes/lab-test.yml"), "utf8");
        if (!saved.includes("heading: Fraunces"))
          throw new Error(`saved without the font:\n${saved}`);
        await checkProjectLookApply(labPage, dir);
      },
      labPage,
    );
  } catch {
    // Reported above.
  } finally {
    await labBrowser.close();
    try {
      process.kill(-lab.pid);
    } catch {}
  }
}
if (failed) {
  console.log(`\nFailed. The app is kept in ${dir}`);
  process.exit(1);
}
rmSync(root, { recursive: true, force: true });
await checkPicturePicker(port + 5);
passed("studio");
console.log("\nStudio works in both modes.");

/**
 * A described app comes in with a history of its own (T2466): one first commit, none of the app
 * that was there, so a reload, an undo or a publish of it is not refused.
 */
function ownHistory(dir) {
  const log = spawnSync("git", ["-C", dir, "log", "--format=%s"], { encoding: "utf8" });
  if (log.status !== 0 || log.stdout.trim() !== "smithable: start of history")
    throw new Error(`the new app's history: ${log.status} ${log.stdout}${log.stderr}`);
  // Its own: the commit holds the spec now on disk, not an old one with the same subject (T2515).
  // Git compares, so a CRLF checkout of the same file is the same (T2631); a diff says nothing of
  // a file the commit does not have, so that is asked first.
  const held = spawnSync("git", ["-C", dir, "cat-file", "-e", "HEAD:smithable.yml"]);
  const same = spawnSync("git", ["-C", dir, "diff", "--quiet", "HEAD", "--", "smithable.yml"]);
  if (held.status !== 0 || same.status !== 0)
    throw new Error("the new app's first commit does not hold its smithable.yml");
}
