// A focused real-daemon check, also included in test-studio.mjs. No model is configured.
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright";
import { checkChatPanel } from "./chat-panel-checks.mjs";
import { startFakeModel } from "./fake-model.mjs";
import { checkFirstLook } from "./first-look-checks.mjs";
import { P } from "./patience.mjs";
import { checkPorts } from "./ports.mjs";
import { checkSmithWalk } from "./smith-walk-checks.mjs";
import {
  checkStudioChatLog,
  checkStudioSmithDockedEscape,
  checkStudioSmithKeyboard,
} from "./studio-chat-checks.mjs";
import { studioEnv } from "./studio-fixture.mjs";
import { checkStudioGuideSpeech } from "./studio-guide-speech-checks.mjs";
import { checkStudioQuestions } from "./studio-question-checks.mjs";
import { checkStudioSelection } from "./studio-selection-checks.mjs";
import { checkStudioSmoke } from "./studio-smoke-checks.mjs";
import { checkStudioSpeech } from "./studio-speech-checks.mjs";
import { checkStoredMediaRoute, startFakeMedia } from "./studio-stored-media-checks.mjs";
import { stopStudioFixture } from "./studio-test-processes.mjs";

const repo = resolve(import.meta.dirname, "..");
const smoke = process.argv.includes("--smoke");
const selection = process.argv.includes("--selection");
// test-studio's speech checks alone, for a pull request that changes speech (speech-paths.mjs).
const speech = process.argv.includes("--speech");
// Smith's walk through the preview alone (smith-walk-checks.mjs).
const smithWalk = process.argv.includes("--smith-walk");
const root = mkdtempSync(
  // CI keeps smithable-studio-*/failure.png: the selection check's picture goes there.
  join(
    tmpdir(),
    smoke
      ? "smithable-studio-smoke-"
      : selection
        ? "smithable-studio-selection-"
        : "smithable-first-look-",
  ),
);
const dir = join(root, "crm");
const cli = join(repo, "packages/cli/dist/bin.js");
const port = Number(process.env.TEST_STUDIO_PORT ?? 5820);
checkPorts(smoke ? "Studio smoke test" : "First look browser test", [port, port + 1]);
const base = `http://localhost:${port}`;
const env = studioEnv(root);
// The smoke and speech checks use the same stand-in Smith as test-studio.
const model = speech || smoke ? await startFakeModel() : undefined;
if (model)
  Object.assign(env, { SMITHABLE_LOCAL_MODEL: "fake-model", SMITHABLE_LOCAL_URL: model.url });
// The selection run's Studio reads stored files from a stand-in service (T1567), under a HOME of
// its own; git's identity, pnpm's store and caches stay the real ones.
const media = selection ? await startFakeMedia(root) : undefined;
if (media)
  Object.assign(env, media.env, {
    GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL ?? join(homedir(), ".gitconfig"),
    XDG_DATA_HOME: process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"),
    XDG_CACHE_HOME: process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache"),
  });
let server,
  browser,
  log = "";
try {
  execFileSync(
    process.execPath,
    [
      cli,
      "new",
      dir,
      "--starter",
      selection ? "booking" : "crm",
      "--admin",
      "studio-test@example.invalid",
    ],
    { cwd: repo, env, stdio: "pipe", timeout: 120000 * P },
  );
  server = spawn(process.execPath, [cli, "studio", dir, "--port", String(port)], {
    cwd: repo,
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (data) => {
      log = (log + data).slice(-30000);
    });
  const until = Date.now() + 120000 * P;
  let ready = false;
  while (Date.now() < until) {
    try {
      if ((await fetch(`${base}/api/project`, { signal: AbortSignal.timeout(1000) })).ok) {
        ready = true;
        break;
      }
    } catch {}
    if (server.exitCode !== null) throw new Error(log);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!ready) throw new Error(`Studio startup timeout: ${log}`);
  browser = await chromium.launch();
  // The picker opens only for an app as made (T1163): each smoke run after the first starts from
  // the app's history as it was when Studio was ready.
  const made = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const asMade = () => {
    execFileSync("git", ["-C", dir, "reset", "-q", "--hard", made]);
    execFileSync("git", ["-C", dir, "clean", "-fdq"]);
  };
  if (smoke) await checkStudioSmoke(browser, base, root, asMade);
  else if (selection) {
    await checkStudioSelection(browser, base, join(root, "failure.png"));
    await checkStoredMediaRoute(base, dir);
  } else if (speech) {
    // As test-studio gives them: the first-look picker counted as seen, except for the guide's
    // check, which passes it itself.
    const seen = async (options) => {
      const context = await browser.newContext(options);
      await context.addInitScript(() => {
        const get = Storage.prototype.getItem;
        Storage.prototype.getItem = function (key) {
          return String(key).startsWith("lookPickerSeen:") ? "1" : get.call(this, key);
        };
      });
      return context;
    };
    const returning = {
      newContext: seen,
      newPage: async (options) => {
        const context = await seen(options);
        const page = await context.newPage();
        page.on("close", () => context.close().catch(() => {}));
        return page;
      },
    };
    await checkStudioSpeech(returning, base);
    await checkStudioGuideSpeech(browser, base);
    await checkStudioQuestions(returning, base);
    await checkStudioChatLog(returning, base);
    await checkChatPanel(browser);
    await checkStudioSmithKeyboard(returning, base);
    await checkStudioSmithDockedEscape(returning, base);
  } else if (smithWalk)
    await checkSmithWalk(browser, base, {
      P,
      failed: (shown) => shown.screenshot({ path: join(root, "failure.png") }),
    });
  else await checkFirstLook(browser, base);
} catch (error) {
  if (smoke) {
    writeFileSync(join(root, "server.log"), log);
    // What the preview said: its dev server's and its tools' lines, which Studio keeps.
    try {
      const logs = await (
        await fetch(`${base}/api/logs`, { signal: AbortSignal.timeout(5000) })
      ).json();
      writeFileSync(
        join(root, "server.log"),
        `${log}\n--- preview ---\n${JSON.stringify(logs, null, 1)}`,
      );
    } catch {}
    // The app's routes as the dev server sees them (a preview that answers 404 everywhere).
    try {
      const routes = execFileSync("ls", ["-la", join(dir, "src", "routes")], { encoding: "utf8" });
      const tree = execFileSync("grep", ["-c", "health", join(dir, "src", "routeTree.gen.ts")], {
        encoding: "utf8",
      });
      const status = execFileSync("git", ["-C", dir, "status", "--short"], { encoding: "utf8" });
      appendFileSync(
        join(root, "server.log"),
        `${routes}\nhealth in routeTree: ${tree}\n${status}`,
      );
    } catch (e) {
      appendFileSync(join(root, "server.log"), String(e));
    }
    console.error(`Studio smoke evidence: ${root}`);
  }
  throw error;
} finally {
  try {
    await browser?.close();
  } finally {
    if (server) await stopStudioFixture(server, root);
    await model?.close();
    media?.close();
  }
  if (process.env.FIRST_LOOK_EVIDENCE) {
    mkdirSync(process.env.FIRST_LOOK_EVIDENCE, { recursive: true });
    writeFileSync(join(process.env.FIRST_LOOK_EVIDENCE, "server.log"), log);
  }
}
