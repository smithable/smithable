// A synthetic harness for Ask's dictation (T4065): the app's own Ask, bundled with the generated
// app's Vite and mounted alone in a browser page with a recognizer that listens to nothing. No
// users, roles or API: who is asking, and whether the owner switched dictation on, are props the
// test changes. Run on a generated app's folder after its dependencies are installed.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { walkGuard } from "./walk-guard.mjs";

const ENTRY = `import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Ask } from "#/kit/Ask";

const w = window as unknown as Record<string, unknown>;
w.__pending = [];
function Harness() {
  const [p, set] = useState({ who: "a", dictation: true });
  w.__set = set;
  return (
    <Ask
      who={p.who}
      dictation={p.dictation}
      ai={null}
      ask={(question: string) =>
        question === "?"
          ? Promise.reject(new Error("no starters here"))
          : new Promise((resolve) => (w.__pending as unknown[]).push({ question, resolve }))
      }
    />
  );
}
createRoot(document.getElementById("root") as HTMLElement).render(<Harness />);
`;

async function bundle(dir) {
  const vite = await import(pathToFileURL(join(dir, "node_modules/vite/dist/node/index.js")).href);
  const entryDir = join(dir, ".ask-harness");
  mkdirSync(entryDir, { recursive: true });
  writeFileSync(join(entryDir, "main.tsx"), ENTRY);
  try {
    const built = await vite.build({
      root: dir,
      configFile: false,
      logLevel: "silent",
      esbuild: { jsx: "automatic" },
      resolve: { alias: [{ find: /^#\//, replacement: `${join(dir, "src")}/` }] },
      define: { "process.env.NODE_ENV": '"development"' },
      build: {
        write: false,
        minify: false,
        lib: { entry: join(entryDir, "main.tsx"), formats: ["iife"], name: "AskHarness" },
      },
    });
    const outputs = (Array.isArray(built) ? built : [built]).flatMap((one) => one.output);
    const chunk = outputs.find((one) => one.type === "chunk");
    assert.ok(chunk, "the harness did not bundle");
    return chunk.code;
  } finally {
    rmSync(entryDir, { recursive: true, force: true });
  }
}

export async function checkAskDictation(dir) {
  walkGuard();
  const code = await bundle(dir);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.route("http://harness.test/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><body><div id="root"></div></body></html>',
      }),
    );
    await page.addInitScript(() => {
      window.__rec = { made: [] };
      window.SpeechRecognition = class {
        constructor() {
          window.__rec.made.push(this);
        }
        start() {}
        abort() {
          this.aborted = true;
        }
      };
    });
    const load = async () => {
      await page.goto("http://harness.test/");
      await page.addScriptTag({ content: code });
    };
    const set = (value) => page.evaluate((value) => window.__set(value), value);
    const sheet = page.getByRole("region", { name: "Ask" });
    const mic = sheet.locator('[data-part="dictate"]');
    const note = sheet.locator('[data-part="dictation-note"]');
    const box = sheet.getByLabel("Question");
    const made = () => page.evaluate(() => window.__rec.made.length);
    // The handler itself is called, as the browser would call a saved one: a missing handler is a
    // failure of the test, never a silent skip. "latest" is the newest recognizer's own; anything
    // else is a function saved earlier (window.__saved).
    const hear = async (words, from = "latest") => {
      await page.evaluate(
        ([words, from]) => {
          const handler =
            from === "latest" ? window.__rec.made.at(-1).onresult : window.__saved[from];
          if (typeof handler !== "function") throw new Error(`no handler to call for ${from}`);
          handler({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: words } }] });
        },
        [words, from],
      );
      // React places the words a moment later; a word that never arrives is judged after it.
      await page.waitForTimeout(150);
    };
    const open = async () => {
      await page.locator('[data-kit="ask-launch"]').click();
      await sheet.waitFor();
    };
    const start = async () => {
      await mic.click();
      await note.getByRole("button", { name: "Start dictating" }).click();
      await note.waitFor({ state: "detached" });
    };

    // A listens and has a question on its way; then B is there while Ask stays eligible.
    await load();
    await open();
    await start();
    assert.equal(await made(), 1, "Start did not listen once");
    await hear("alpha");
    assert.equal(await box.inputValue(), "alpha");
    await box.fill("alpha beta");
    // What the old listener could still call after A is gone.
    await page.evaluate(() => {
      window.__saved = { a: window.__rec.made[0].onresult };
    });
    await sheet.getByRole("button", { name: "Ask", exact: true }).click();
    await page.waitForFunction(() => window.__pending.length === 1);
    assert.equal(
      await page.evaluate(() => window.__rec.made[0].aborted),
      true,
      "send left A listening",
    );
    await set({ who: "b", dictation: true });
    // The old panel is gone and the new one is closed (a closed panel stays in the page, hidden).
    await sheet.waitFor({ state: "hidden" });
    // B's panel is new: closed, no draft, nothing heard, nothing left listening, no notice.
    assert.equal(await sheet.isVisible(), false, "B's panel opened with A's");
    await open();
    assert.equal(await box.inputValue(), "", "B has A's draft");
    assert.equal(await note.count(), 0, "B has A's notice");
    await hear("stale from A", "a");
    assert.equal(await box.inputValue(), "", "a saved callback of A's put words in B's box");
    // A's question is answered after B came: it is not B's turn, and B is not left busy.
    await page.evaluate(() =>
      window.__pending[0].resolve({ source: "none", steps: [], ms: 1, text: "A's answer" }),
    );
    await page.waitForTimeout(300);
    assert.equal(await sheet.getByText("A's answer").count(), 0, "A's answer reached B's panel");
    assert.equal(await box.inputValue(), "", "B has A's draft after A's answer");
    // B has not been told: the notice comes before anything listens.
    await mic.click();
    await note.waitFor();
    assert.equal(await made(), 1, "B was heard before being told");

    // Switched off while listening: it stops, the microphone goes, a saved callback places
    // nothing; stored marks of any name give nothing; back on, it tells again.
    await page.evaluate(() => {
      localStorage.setItem("ask:dictation-told", "1");
      localStorage.setItem("ask:dictation-told:deadbeef", "1");
    });
    await note.getByRole("button", { name: "Start dictating" }).click();
    assert.equal(await made(), 2, "Start did not listen");
    await page.evaluate(() => {
      window.__saved.b = window.__rec.made[1].onresult;
    });
    await set({ who: "b", dictation: false });
    await mic.waitFor({ state: "detached" });
    assert.equal(
      await page.evaluate(() => window.__rec.made[1].aborted),
      true,
      "off left it listening",
    );
    await hear("late", "b");
    assert.equal(await box.inputValue(), "", "words came in after the owner's switch went off");
    await set({ who: "b", dictation: true });
    await mic.click();
    await note.waitFor();
    assert.equal(await made(), 2, "a stored mark started it without telling");

    // Another person arrives while B is listening with an unsent question: it is aborted on the
    // switch itself (nothing was sent), and what the old listener says later places nothing.
    await note.getByRole("button", { name: "Start dictating" }).click();
    const listening = (await made()) - 1;
    await box.fill("unsent b");
    await hear("heard b");
    assert.equal(await box.inputValue(), "unsent b heard b", "B's words were not placed");
    await page.evaluate((index) => {
      window.__saved.b2 = window.__rec.made[index].onresult;
    }, listening);
    assert.equal(
      await page.evaluate((index) => window.__rec.made[index].aborted === true, listening),
      false,
      "it was aborted before the switch",
    );
    await set({ who: "c", dictation: true });
    // The old panel is gone and the new one is closed (a closed panel stays in the page, hidden).
    await sheet.waitFor({ state: "hidden" });
    assert.equal(
      await page.evaluate((index) => window.__rec.made[index].aborted === true, listening),
      true,
      "the switch did not abort the listener",
    );
    await open();
    assert.equal(await box.inputValue(), "", "C has B's unsent question");
    await hear("late from B", "b2");
    assert.equal(await box.inputValue(), "", "B's late words reached C's box");

    // A reload is anyone's first: told again, so are people sharing a browser who are not signed in.
    await load();
    await set({ who: "visitor", dictation: true });
    await open();
    await mic.click();
    await note.waitFor();
    assert.equal(await made(), 0, "a visitor was heard before being told");
  } finally {
    await browser.close();
  }
  console.log(
    "  ✓ Ask's dictation, mounted alone: another person gets a new panel (no draft, notice or listener, no late words, no one else's answer), the owner's switch off stops it and a stored mark gives nothing, and a reload or a visitor is told first",
  );
}
