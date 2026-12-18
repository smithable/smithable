// The shared chat panel mounted on its own (apps/studio/src/chat/Chat.tsx, T3977): opened by
// keyboard, the AI notice's Escape before the panel's, the focus back on a launcher that was made
// anew, a draft kept through narrow and short windows, reduced motion, and the question on the
// right. The component is bundled for the page here, as a host's own build would; no Studio.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const repo = resolve(import.meta.dirname, "..");
const studio = join(repo, "apps/studio");
// Vite is Studio's own dependency, not the root's.
const { build } = await import(
  pathToFileURL(join(studio, "node_modules/vite/dist/node/index.js")).href
);

async function bundle() {
  const dir = mkdtempSync(join(tmpdir(), "smithable-chat-panel-"));
  const entry = join(dir, "main.mjs");
  writeFileSync(
    entry,
    `import { createElement as h, Fragment, useState } from "react";
import { createRoot } from "react-dom/client";
import { ChatHeader, ChatLauncher, ChatLog, ChatNotice, ChatPanel, Turn } from ${JSON.stringify(join(studio, "src/chat/Chat.tsx"))};
function App() {
  const [open, setOpen] = useState(false);
  // The launcher is made anew each time the panel closes, as a host that re-renders it may.
  const [launcher, setLauncher] = useState(0);
  const close = () => { setOpen(false); setLauncher((n) => n + 1); };
  const turns = [];
  for (let i = 0; i < 12; i++) {
    turns.push(h(Turn, { who: "mine", key: "m" + i }, "Can visitors see when a class " + i + " is full?"));
    turns.push(h(Turn, { who: "theirs", key: "t" + i }, "The booking page shows the class time and the places left. ".repeat(3)));
  }
  return h(Fragment, null,
    h("main", null, h("button", { id: "before" }, "Before")),
    h(ChatLauncher, { key: launcher, name: "Ask", hint: "Ask me", seenKey: "chat-panel-check", open, onOpen: () => setOpen(true) }, "A"),
    open && h(ChatPanel, {
      label: "Ask panel", onClose: close,
      header: h(ChatHeader, { title: "Ask" },
        h(ChatNotice, { text: "AI assistant — answers may be wrong. What you ask may be sent to a service.", label: "About the assistant", close: "Close notice" }),
        h("button", { type: "button", "aria-label": "Close panel", onClick: close }, "×")),
      composer: h("textarea", { "aria-label": "Message", rows: 2 }),
    }, h(ChatLog, { label: "Conversation" }, turns)));
}
createRoot(document.getElementById("root")).render(h(App));
`,
  );
  const out = join(dir, "dist");
  const { default: react } = await import(
    pathToFileURL(join(studio, "node_modules/@vitejs/plugin-react/dist/index.js")).href
  );
  await build({
    root: dir,
    configFile: false,
    logLevel: "silent",
    plugins: [react()],
    resolve: {
      alias: {
        react: join(studio, "node_modules/react"),
        "react-dom": join(studio, "node_modules/react-dom"),
      },
    },
    build: {
      outDir: out,
      lib: { entry, formats: ["iife"], name: "ChatPanelCheck", fileName: () => "app.js" },
      minify: false,
    },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  return readFileSync(join(out, "app.js"), "utf8");
}

const THEME =
  ":root{--chat-accent:#006962;--chat-surface:#fff;--chat-line:#ccd;--chat-fg:#123;--chat-muted:#567;--chat-theirs:#eef;--chat-mine:#dfe;--chat-mine-fg:#031}body{margin:0;font:15px sans-serif;height:100dvh}";

export async function checkChatPanel(browser) {
  const script = await bundle();
  const css = readFileSync(join(studio, "src/chat/chat.css"), "utf8");
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await page.setContent(`<style>${THEME}${css}</style><div id="root"></div>`);
    await page.addScriptTag({ content: script });
    const inPanel = () =>
      page.evaluate(() => !!document.activeElement?.closest('[data-chat="panel"]'));
    const onLauncher = () =>
      page.evaluate(() => document.activeElement?.getAttribute("data-chat") === "launcher");
    // Opened from the keyboard: Tab to the launcher, Enter; the focus goes into the panel.
    await page.locator("#before").focus();
    // The hint comes first on the way, then the launcher.
    for (let i = 0; i < 3 && !(await onLauncher()); i++) await page.keyboard.press("Tab");
    assert.ok(await onLauncher(), "Tab did not reach the launcher");
    await page.keyboard.press("Enter");
    await page.locator('[data-chat="panel"]').waitFor();
    assert.ok(await inPanel(), "opened by keyboard, the focus did not go into the panel");
    // The AI notice: its Escape closes it alone and the focus goes back to its button.
    await page.getByRole("button", { name: "About the assistant" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "About the assistant" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.equal(
      await page.locator('[data-chat="panel"]').count(),
      1,
      "Escape closed the panel with the notice",
    );
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-chat")),
      "more",
      "the focus did not go back to the notice's button",
    );
    // Escape again closes the panel, and the focus lands on the launcher made anew.
    await page.keyboard.press("Escape");
    await page.locator('[data-chat="panel"]').waitFor({ state: "detached" });
    assert.ok(await onLauncher(), "after Escape the focus is not on the launcher");
    // A draft survives a narrow and a short window, and the composer stays in view.
    await page.keyboard.press("Enter");
    await page.locator('[data-chat="panel"]').waitFor();
    const box = page.getByRole("textbox", { name: "Message" });
    await box.fill("a draft that stays");
    for (const [width, height] of [
      [390, 700],
      [390, 380],
      [320, 300],
      [1280, 800],
    ]) {
      await page.setViewportSize({ width, height });
      await page.waitForTimeout(150);
      assert.equal(
        await box.inputValue(),
        "a draft that stays",
        `${width}x${height}: the draft was lost`,
      );
      const fits = await page.evaluate(() => {
        const r = (el) => el.getBoundingClientRect();
        const p = r(document.querySelector('[data-chat="panel"]'));
        const c = r(document.querySelector('[data-chat="dock"] textarea'));
        return {
          panel: p.left >= 0 && p.right <= innerWidth && p.top >= 0 && p.bottom <= innerHeight,
          composer: c.top >= p.top && c.bottom <= p.bottom && c.bottom <= innerHeight,
          log: document.querySelector('[data-chat="log"]').clientHeight > 0,
        };
      });
      assert.deepEqual(
        fits,
        { panel: true, composer: true, log: true },
        `${width}x${height}: ${JSON.stringify(fits)}`,
      );
    }
    // The question is on the right, the answer on the left.
    const sides = await page.evaluate(() => {
      const log = document.querySelector('[data-chat="log"]').getBoundingClientRect();
      const mine = document.querySelector('[data-who="mine"]').getBoundingClientRect();
      const theirs = document.querySelector('[data-who="theirs"]').getBoundingClientRect();
      return { mineRight: log.right - mine.right < 40, theirsLeft: theirs.left - log.left < 40 };
    });
    assert.deepEqual(sides, { mineRight: true, theirsLeft: true });
    // Reduced motion: the panel arrives without its animation.
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(
      await page.evaluate(
        () => getComputedStyle(document.querySelector('[data-chat="panel"]')).animationName,
      ),
      "none",
    );
    console.log(
      "  ✓ Chat panel: keyboard open, notice Escape then panel Escape, launcher focus, draft kept through narrow and short windows, reduced motion",
    );
  } finally {
    await page.close();
  }
}
