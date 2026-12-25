import assert from "node:assert/strict";
import { join } from "node:path";
import { stubPictureCatalogue } from "./first-look-checks.mjs";
import { fakeDetector, feedSpeechFrames } from "./studio-speech-checks.mjs";

const HEADING = "Hi, I’m Smith.";
const READY = "Your app is ready. Take your time.";
const BUILDING = "Your app is building in the background.";
const TEXTBOX = "Describe a change, or ask a question";
const KEY = "smithable:voice-welcome";
const SETTINGS = "smithable:speech";
const write = { "content-type": "application/json" };

export async function fakeSpeech(page, { denyStorage = false, allowCall = false } = {}) {
  await page.addInitScript(
    ({ denyStorage, allowCall, key, settings }) => {
      if (self !== top) return;
      if (denyStorage) {
        const get = Storage.prototype.getItem;
        const set = Storage.prototype.setItem;
        Storage.prototype.getItem = function (name) {
          if (name === key) throw new DOMException("Test blocked storage", "SecurityError");
          return get.call(this, name);
        };
        Storage.prototype.setItem = function (name, value) {
          if (name === key) throw new DOMException("Test blocked storage", "SecurityError");
          return set.call(this, name, value);
        };
      }
      window.welcomeAudio = { spoken: [], captures: 0, recognised: 0 };
      // A broken object should leave the speech settings usable, and never starts a call.
      if (localStorage.getItem(settings) === null)
        localStorage.setItem(
          settings,
          JSON.stringify({ sound: "broken", rate: 3, voice: 14, mic: "active" }),
        );
      const synthesis = new EventTarget();
      synthesis.getVoices = () => [
        { name: "Fixture US", lang: "en-US", localService: true },
        { name: "Fixture UK", lang: "en-GB", localService: true },
      ];
      synthesis.cancel = () => {
        synthesis.speaking = false;
      };
      synthesis.resume = () => {};
      synthesis.pause = () => {};
      synthesis.speak = (utterance) => {
        window.welcomeAudio.spoken.push({
          text: utterance.text,
          rate: utterance.rate,
          voice: utterance.voice?.name,
        });
        synthesis.speaking = true;
        utterance.onstart?.();
        queueMicrotask(() => {
          synthesis.speaking = false;
          utterance.onend?.();
        });
      };
      Object.defineProperty(window, "speechSynthesis", { value: synthesis });
      Object.defineProperty(window, "SpeechSynthesisUtterance", {
        value: class {
          constructor(text) {
            this.text = text;
          }
        },
      });
      Object.defineProperty(window, "SpeechRecognition", {
        value: class {
          start() {
            window.welcomeAudio.recognised++;
          }
          stop() {
            if (allowCall)
              this.onresult?.({
                resultIndex: 0,
                results: [Object.assign([{ transcript: "Check the orders" }], { isFinal: true })],
              });
            this.onend?.();
          }
          abort() {
            this.onend?.();
          }
        },
      });
      Object.defineProperty(navigator, "mediaDevices", {
        value: {
          async getUserMedia() {
            window.welcomeAudio.captures++;
            if (!allowCall) throw new DOMException("Fixture permission denied", "NotAllowedError");
            const track = { stop() {}, getSettings: () => ({}) };
            return { getTracks: () => [track], getAudioTracks: () => [track] };
          },
        },
      });
      if (allowCall) {
        const node = { connect: (target) => target };
        Object.defineProperty(window, "AudioContext", {
          value: class {
            destination = {};
            sampleRate = 16000;
            audioWorklet = { async addModule() {} };
            async resume() {}
            async close() {}
            createGain() {
              return { ...node, gain: { value: 1 } };
            }
            createMediaStreamSource() {
              return node;
            }
          },
        });
        Object.defineProperty(window, "AudioWorkletNode", {
          value: class {
            port = {};
            constructor() {
              window.welcomeAudio.worklet = this;
            }
            connect(target) {
              return target;
            }
          },
        });
      }
    },
    { denyStorage, allowCall, key: KEY, settings: SETTINGS },
  );
  // Even an attempted network load of the detector is answered by the fixture.
  await page.route("**/vad/**", (route) =>
    route.fulfill({ contentType: "application/octet-stream", body: Buffer.alloc(1) }),
  );
}

function welcomeLocators(page) {
  return {
    greeting: page.getByRole("heading", { name: HEADING, exact: true }),
    next: page.getByRole("button", { name: "Continue", exact: true }),
    look: page.getByRole("dialog", { name: "Choose a look", exact: true }),
    presentation: page.getByRole("dialog", { name: /^Smith presents / }),
  };
}

/** A ready app still waits for Continue, then Look precedes presentation. */
export async function checkReadyVoiceWelcome(browser, base, evidence) {
  for (const [width, colorScheme] of [
    [1440, "light"],
    [1440, "dark"],
    [390, "light"],
    [390, "dark"],
  ]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 900 },
      colorScheme,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    try {
      await stubPictureCatalogue(context);
      await fakeSpeech(page);
      await page.route("**/api/project", async (route) => {
        const response = await route.fetch({ maxRetries: 1 });
        const json = { ...(await response.json()), asMade: true, speech: [{ name: "browser" }] };
        await route.fulfill({ response, json });
      });
      const { greeting, next, look, presentation } = welcomeLocators(page);
      await page.goto(base);
      await greeting.waitFor();
      await page.getByText(READY, { exact: true }).waitFor();
      if (evidence) {
        await page.locator("main img").evaluate((image) => image.decode());
        await page.screenshot({
          path: join(evidence, `welcome-ready-${width}-${colorScheme}@2x.png`),
          fullPage: true,
        });
      }
      await page.keyboard.press("Control+Shift+Space");
      assert.deepEqual(await page.evaluate(() => window.welcomeAudio), {
        spoken: [],
        captures: 0,
        recognised: 0,
      });
      assert.equal(await look.count(), 0);
      assert.equal(await presentation.count(), 0);
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), KEY), null);
      await page.getByRole("button", { name: /^As a call/ }).click();
      assert.equal(await page.evaluate(() => window.welcomeAudio.captures), 0);
      await page.reload();
      await greeting.waitFor();
      assert.equal(
        await page.getByRole("button", { name: /^As a call/, pressed: false }).count(),
        1,
      );
      await next.click();
      await look.waitFor();
      assert.equal(await presentation.count(), 0);
      assert.equal(await page.getByRole("heading", { name: HEADING, exact: true }).count(), 0);
      await look.getByRole("button", { name: "Cancel", exact: true }).click();
      await presentation.waitFor();
      assert.equal(await presentation.getByText(/Hi! I'm Smith/).count(), 0);
      assert.equal(await page.evaluate(() => window.welcomeAudio.spoken.length), 0);
      await presentation.getByRole("button", { name: "Skip", exact: true }).click();
      await presentation.waitFor({ state: "detached" });
      await page.reload();
      await page.locator("[data-studio-header]").waitFor();
      assert.equal(await greeting.count(), 0);
      assert.equal(
        await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).sound, SETTINGS),
        false,
      );
      assert.equal(await page.evaluate(() => window.welcomeAudio.captures), 0);
      console.log(
        `  ✓ ready voice welcome, ${width}px ${colorScheme}: silent, Continue, look, presentation, reload`,
      );
    } finally {
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await context.close();
    }
  }
}

/** An explicitly transferred call does not receive input during the walk or guide handoff. */
export async function checkVoiceWelcomeCall(browser, base) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const requests = [];
  const frames = async () => {
    await feedSpeechFrames(page, "welcomeAudio", true);
    await feedSpeechFrames(page, "welcomeAudio", false);
  };
  const stillPaused = async () => {
    await frames();
    // Give the fake detector's queued frames a turn before asking whether recognition ran.
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.deepEqual(
      await page.evaluate(() => [window.welcomeAudio.captures, window.welcomeAudio.recognised]),
      [1, 0],
    );
    assert.deepEqual(requests, []);
  };
  try {
    await stubPictureCatalogue(context);
    await fakeSpeech(page, { allowCall: true });
    await fakeDetector(page);
    await page.route("**/api/project", async (route) => {
      const response = await route.fetch({ maxRetries: 1 });
      await route.fulfill({
        response,
        json: { ...(await response.json()), asMade: true, speech: [{ name: "browser" }] },
      });
    });
    page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname === "/api/ask")
        requests.push(request.postDataJSON().request);
    });
    const { greeting, next, look, presentation } = welcomeLocators(page);
    await page.goto(base);
    await greeting.waitFor();
    await page.getByRole("button", { name: /^As a call/ }).click();
    await page.getByRole("button", { name: "Start call", exact: true }).click();
    await page.getByRole("button", { name: "End call", exact: true }).waitFor();
    await stillPaused();
    await next.click();
    await look.waitFor();
    await stillPaused();
    await look.getByRole("button", { name: "Cancel", exact: true }).click();
    await presentation.waitFor();
    await presentation
      .getByRole("button", { name: "Show me the app", exact: true })
      .click({ timeout: 60000 });
    await presentation.waitFor({ state: "detached" });
    await page.locator("[data-walk-card]").first().waitFor();
    await stillPaused();
    await page.keyboard.press("a");
    await page
      .getByRole("button", { name: "Skip the guide", exact: true })
      .waitFor({ timeout: 45000 });
    await stillPaused();
    await page.getByRole("button", { name: "Skip the guide", exact: true }).click();
    await page.locator("[data-guide-card]").first().waitFor({ state: "detached" });
    await frames();
    await page.waitForFunction(() => window.welcomeAudio.recognised === 1);
    const begin = Date.now();
    while (!requests.length && Date.now() - begin < 6000)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(requests, ["Check the orders"]);
    assert.equal(await page.evaluate(() => window.welcomeAudio.captures), 1);
    console.log(
      "  ✓ explicitly started call waits for welcome, look, presentation, walk and guide; one capture and one eligible send",
    );
  } finally {
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
  }
}

async function changeMaking(page, making) {
  await page.evaluate((making) => {
    window.welcomeEvents.dispatchEvent(
      new MessageEvent("making", { data: JSON.stringify(making) }),
    );
  }, making);
}

/** Build lifecycle is driven through Studio's normal project read and making events. */
/** What a draft leaves for Smith to ask about the app; the first is never folded away. */
const ASKED = [
  {
    part: "signedIn",
    question: "Who may read everyone's records?",
    chosen: "The owner only",
    options: ["Everyone signed in"],
    pinned: true,
  },
  {
    part: "app",
    question: "Is anything missing from what this app says it has?",
    chosen: "A first version without a form for visitors.",
    options: [],
  },
];

export async function checkMakingVoiceWelcome(browser, base) {
  for (const order of ["ready first", "Continue first", "unrelated replacement"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    try {
      const page = await context.newPage();
      await fakeSpeech(page, { denyStorage: order === "Continue first" });
      const source = await context.request.get(`${base}/api/project`);
      const project = await source.json();
      const worker = {
        stage: "building",
        description: "Synthetic test app",
        since: new Date().toISOString(),
        assumptions: ASKED,
      };
      let current = {
        ...project,
        name: "Placeholder app",
        lookProject: undefined,
        asMade: undefined,
        speech: [{ name: "browser" }],
        making: worker,
      };
      await page.route("**/api/project", (route) => route.fulfill({ json: current }));
      await page.route("**/api/making/{answer,retry}", (route) =>
        route.fulfill({ headers: write, json: { ok: true } }),
      );
      await page.addInitScript(() => {
        if (self !== top) return;
        window.EventSource = class StudioEvents extends EventTarget {
          constructor() {
            super();
            window.welcomeEvents = this;
          }
          close() {}
        };
      });
      const { greeting, next, look, presentation } = welcomeLocators(page);
      await page.goto(base);
      await greeting.waitFor();
      await page.getByText(BUILDING, { exact: true }).waitFor();
      assert.equal(await presentation.count(), 0);
      assert.equal(await page.evaluate(() => window.welcomeAudio.spoken.length), 0);

      if (order === "unrelated replacement") {
        await next.click();
        const draft = page.getByRole("textbox", { name: TEXTBOX, exact: true });
        await draft.fill("Keep these words with the original build");
        current = {
          ...current,
          name: "Unrelated project",
          localDir: "/synthetic/unrelated-project",
          making: undefined,
        };
        await page.evaluate(() =>
          window.welcomeEvents.dispatchEvent(new MessageEvent("changed", { data: "{}" })),
        );
        await page
          .getByRole("banner")
          .getByText("Studio for Unrelated project", { exact: true })
          .waitFor();
        const skip = page.getByRole("button", { name: "Skip", exact: true });
        const asksNothing = async () => {
          for (const { question } of ASKED)
            assert.equal(
              await page.getByText(question).count(),
              0,
              `asked of another app: ${question}`,
            );
        };
        await asksNothing();
        if (await presentation.isVisible()) await skip.first().click();
        await draft.or(skip.first()).first().waitFor({ timeout: 45000 });
        if (!(await draft.count())) await skip.first().click();
        await draft.waitFor();
        assert.equal(await draft.inputValue(), "");
        await asksNothing();
        assert.equal(await page.evaluate(() => window.welcomeAudio.captures), 0);
        console.log(
          "  ✓ unrelated replacement does not inherit the construction draft, Smith's questions or microphone",
        );
        continue;
      }

      if (order === "ready first") {
        await page.getByRole("button", { name: /^As a call/ }).click();
        assert.equal(await page.evaluate(() => window.welcomeAudio.captures), 0);
        await page.getByRole("button", { name: "Start call", exact: true }).click();
        await page.getByText("Microphone access was refused.", { exact: true }).waitFor();
        assert.equal(await page.evaluate(() => window.welcomeAudio.captures), 1);
      } else {
        const asking = {
          ...worker,
          stage: "asking",
          questions: [{ question: "Which records should it track?", options: ["All records"] }],
        };
        await changeMaking(page, asking);
        await page.getByText("Which records should it track?", { exact: true }).waitFor();
        assert.equal(await greeting.isVisible(), false);
        const draft = page.getByRole("textbox", { name: TEXTBOX, exact: true });
        await draft.fill("Unsaved work from the build");
        await changeMaking(page, { ...worker, stage: "failed", error: "Synthetic build failure" });
        await page.getByRole("button", { name: /^Try again/ }).waitFor();
        assert.equal(await greeting.isVisible(), false);
        await page.getByRole("button", { name: /^Try again/ }).click();
        await changeMaking(page, worker);
        await greeting.waitFor();
        await page.getByRole("button", { name: /^With speech/ }).click();
        await page.getByRole("combobox", { name: "Voice", exact: true }).selectOption("Fixture UK");
        await page.getByRole("combobox", { name: "Speed", exact: true }).selectOption("2");
        const sampled = await page.evaluate(() => window.welcomeAudio.spoken.length);
        await next.click();
        await draft.waitFor();
        assert.equal(await draft.inputValue(), "Unsaved work from the build");
        assert.equal(await page.evaluate(() => window.welcomeAudio.spoken.length), sampled);
        assert.equal(await page.evaluate(() => window.welcomeAudio.captures), 0);
        assert.deepEqual(
          await page.evaluate((key) => {
            const { sound, voice, rate } = JSON.parse(localStorage.getItem(key));
            return { sound, voice, rate };
          }, SETTINGS),
          { sound: true, voice: "Fixture UK", rate: 2 },
        );
      }

      // Deliver the end of making first and return the new project from the ensuing read.
      await changeMaking(page, null);
      if (order === "ready first") await page.getByText(BUILDING, { exact: true }).waitFor();
      current = { ...current, name: "Ready test app", asMade: true, making: undefined };
      await page.evaluate(() =>
        window.welcomeEvents.dispatchEvent(new MessageEvent("changed", { data: "{}" })),
      );
      if (order === "ready first") {
        await page.getByText(READY, { exact: true }).waitFor();
        assert.equal(await presentation.count(), 0);
        await next.click();
      }
      // No eligible Look, so the presentation must still start.
      await presentation.waitFor();
      assert.equal(await look.count(), 0);
      assert.equal(await greeting.count(), 0);
      assert.equal(await page.evaluate(() => window.welcomeAudio.recognised), 0);
      // The draft's questions came under the placeholder's name, and are asked of the app (T5222).
      for (const { question } of ASKED)
        await presentation.locator("[data-assumption]").filter({ hasText: question }).waitFor();
      await presentation.getByRole("button", { name: "Skip", exact: true }).click();
      await presentation.waitFor({ state: "detached" });
      if (order === "Continue first") {
        const draft = page.getByRole("textbox", { name: TEXTBOX, exact: true });
        const skip = page.getByRole("button", { name: "Skip", exact: true });
        await draft.or(skip.first()).first().waitFor({ timeout: 45000 });
        if (!(await draft.count())) await skip.first().click();
        await draft.waitFor();
        assert.equal(await draft.inputValue(), "Unsaved work from the build");
      }
      console.log(
        `  ✓ voice welcome during a build: ${order}, questions/retry or microphone fallback, no-look path`,
      );
    } finally {
      await context.close();
    }
  }
}
