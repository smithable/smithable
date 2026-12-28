import assert from "node:assert/strict";

import { openSmith } from "./studio-form-checks.mjs";
import { fakeDetector, feedSpeechFrames } from "./studio-speech-checks.mjs";

export async function checkStudioQuestions(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const project = await (await page.request.get(`${base}/api/project`, { maxRetries: 1 })).json();
  let asks = 0;
  const admins = [];
  try {
    await page.addInitScript(
      ({ name }) => {
        localStorage.setItem(`guideDone:${name}`, "1");
        localStorage.setItem(`presented:${name}`, "1");
        if (!sessionStorage.getItem(`questionFixture:${name}`)) {
          localStorage.removeItem(`zoneAsked:${name}`);
          localStorage.removeItem(`ownerAsked:${name}`);
          localStorage.removeItem(`firmAsked:${name}`);
          sessionStorage.setItem(`questionFixture:${name}`, "1");
        }
        localStorage.setItem("smithable:smith", "floating");
        localStorage.setItem(
          "smithable:speech",
          JSON.stringify({
            sound: true,
            mic: "press",
            voice: "Google UK English Male",
            rate: 1.5,
            told: true,
          }),
        );
        window.questionFixture = { spoken: [], hold: true, cancels: 0, pauses: 0, resumes: 0 };
        window.SpeechRecognition = class {
          start() {
            window.questionFixture.rec = this;
            this.onstart?.();
          }
          stop() {
            this.onend?.();
          }
          abort() {
            this.onend?.();
          }
        };
        window.webkitSpeechRecognition = undefined;
        const track = { stop() {}, getSettings: () => ({}) };
        Object.defineProperty(navigator, "mediaDevices", {
          configurable: true,
          value: {
            async getUserMedia() {
              return { getTracks: () => [track], getAudioTracks: () => [track] };
            },
          },
        });
        const connect = {
          connect(target) {
            return target;
          },
        };
        Object.defineProperty(window, "AudioContext", {
          configurable: true,
          value: class {
            destination = {};
            sampleRate = 16000;
            audioWorklet = { async addModule() {} };
            async resume() {}
            async close() {}
            createGain() {
              return { ...connect, gain: { value: 1 } };
            }
            createMediaStreamSource() {
              return connect;
            }
          },
        });
        Object.defineProperty(window, "AudioWorkletNode", {
          configurable: true,
          value: class {
            port = {};
            constructor() {
              window.questionFixture.worklet = this;
            }
            connect(target) {
              return target;
            }
          },
        });
        const synth = new EventTarget();
        synth.getVoices = () => [
          { name: "Google UK English Male", lang: "en-GB", localService: false },
        ];
        synth.cancel = () => {
          synth.speaking = false;
          window.questionFixture.cancels++;
        };
        synth.pause = () => {
          synth.paused = true;
          window.questionFixture.pauses++;
        };
        synth.resume = () => {
          synth.paused = false;
          window.questionFixture.resumes++;
        };
        synth.speak = (u) => {
          window.questionFixture.spoken.push({ text: u.text, voice: u.voice?.name, rate: u.rate });
          window.questionFixture.utterance = u;
          synth.speaking = true;
          u.onstart?.();
          if (
            !(
              window.questionFixture.hold &&
              /Times in this app|This app has no time zone/.test(u.text)
            )
          )
            queueMicrotask(() => {
              synth.speaking = false;
              u.onend?.();
            });
        };
        window.questionFixture.synth = synth;
        Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
        window.SpeechSynthesisUtterance = class {
          constructor(text) {
            this.text = text;
            this.rate = 1;
          }
        };
      },
      { name: project.name },
    );
    await fakeDetector(page);
    await page.route("**/api/project", async (route) => {
      const response = await route.fetch({
        maxRetries: route.request().method() === "GET" ? 1 : 0,
      });
      const body = await response.json();
      body.speech = [{ name: "browser" }];
      // A starter's made-up firm, which Smith asks about last.
      body.files.content = `${body.files.content ?? "smithableContent: 0.1\n"}\nbusiness:\n  name: Made-up Ab\n  email: hello@made-up.example\n`;
      body.home = "https://example.invalid/projects/fixture";
      body.beta = {
        ...body.beta,
        limit: {
          limit: "projects",
          message: "Synthetic limit notice naming every project",
          blocking: [],
          apps: "https://example.invalid/apps",
        },
      };
      await route.fulfill({ response, json: body });
    });
    await page.route("**/api/ask", async (route) => {
      asks++;
      await route.fulfill({
        json: {
          kind: "answer",
          id: `optional-fixture-${asks}`,
          text: "Unrelated request completed.",
          concepts: [],
          usage: "",
        },
      });
    });
    await page.route("**/api/op", async (route) => {
      const body = route.request().postDataJSON();
      if (body.name !== "setAdmins") return route.continue();
      admins.push(body.args.admins);
      await route.fulfill({ json: { ok: true, output: "Administrator updated." } });
    });
    await page.goto(base);
    await openSmith(page);
    const card = page.locator("[data-studio-question]");
    const zone = page.locator('[data-part="time-zone-check"]');
    await zone.waitFor();
    assert.equal(await page.locator('[data-studio-header] [data-part="limit"]').count(), 0);
    assert.equal(
      await page.getByText("Synthetic limit notice naming every project", { exact: true }).count(),
      0,
    );
    assert.equal(await card.count(), 1);
    assert.ok(
      await zone.evaluate((el) => Boolean(el.closest("[data-smith-layer], [data-window]"))),
    );
    assert.notEqual(await zone.evaluate((el) => getComputedStyle(el).position), "fixed");
    await page.waitForFunction(() =>
      window.questionFixture.spoken.some((s) =>
        /Times in this app|This app has no time zone/.test(s.text),
      ),
    );
    const spokenZones = () =>
      page.evaluate(() =>
        window.questionFixture.spoken.filter((s) =>
          /Times in this app|This app has no time zone/.test(s.text),
        ),
      );
    const spoken = await spokenZones();
    assert.equal(spoken.length, 1);
    assert.equal(spoken[0].voice, "Google UK English Male");
    // The saved 1.5x, times Smith's pace (T2349).
    assert.ok(Math.abs(spoken[0].rate - 1.725) < 0.001, `spoken at ${spoken[0].rate}`);
    const cancels = await page.evaluate(() => window.questionFixture.cancels);
    await page.getByRole("button", { name: "Turn Smith's voice off", exact: true }).click();
    await page.getByRole("button", { name: "Turn Smith's voice on", exact: true }).waitFor();
    assert.equal(
      await page.evaluate(() => window.questionFixture.cancels),
      cancels,
      "Sound off cancelled the paused card",
    );
    await page.getByRole("button", { name: "Turn Smith's voice on", exact: true }).click();
    assert.ok(await page.evaluate(() => window.questionFixture.resumes > 0));
    assert.equal((await spokenZones()).length, 1, "Sound on restarted the card");
    await page.evaluate(() => {
      window.questionFixture.hold = false;
      window.questionFixture.synth.speaking = false;
      window.questionFixture.utterance.onend?.();
    });
    await page.getByRole("button", { name: "Close Smith", exact: true }).click();
    await page.locator("[data-question-waiting]").waitFor();
    await page.getByRole("button", { name: "Smith, a question is waiting", exact: true }).click();
    await zone.waitFor();
    await page.waitForTimeout(100);
    assert.equal((await spokenZones()).length, 1, "reopening repeated the optional question");
    const input = page.getByRole("textbox", { name: "Describe a change, or ask a question" });
    await input.fill("Please add a birthday field to customers.");
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await page.getByText("Unrelated request completed.", { exact: true }).waitFor();
    await zone.waitFor();
    assert.equal(asks, 1, "an optional card held the request");
    const keep = await zone.getByRole("button", { name: /^(Keep |Not now$)/ }).textContent();
    const dictate = async (text, { call = false, focus } = {}) => {
      await page.evaluate(() => {
        window.questionFixture.rec = undefined;
      });
      if (call) await feedSpeechFrames(page, "questionFixture", true);
      else await page.getByRole("button", { name: /^Mic:/ }).click();
      await page.waitForFunction(() => Boolean(window.questionFixture.rec));
      if (focus) await focus.focus();
      await page.evaluate(
        ({ text, call }) => {
          const rec = window.questionFixture.rec;
          const result = Object.assign([{ transcript: text }], { isFinal: true });
          rec.onresult?.({ resultIndex: 0, results: [result] });
          if (!call) rec.onend?.();
        },
        { text, call },
      );
      if (call) await feedSpeechFrames(page, "questionFixture", false);
      await page.waitForFunction(
        (text) =>
          document.querySelector('textarea[aria-label="Describe a change, or ask a question"]')
            ?.value === text,
        text,
      );
      if (call)
        await page.waitForFunction(
          () =>
            document.querySelector('textarea[aria-label="Describe a change, or ask a question"]')
              ?.value === "",
        );
      else await page.getByRole("button", { name: "Send", exact: true }).click();
    };
    await dictate(keep.trim());
    // Keeping the zone closes with Smith's word back, not in silence (T1670).
    if (keep.startsWith("Keep "))
      assert.equal(
        await page.locator('[data-part="question-acknowledged"] p').textContent(),
        `Times stay in ${keep.trim().slice(5)}.`,
      );
    // …and heard, with sound on (a second reviewer's point on #1439).
    if (keep.startsWith("Keep "))
      await page.waitForFunction(
        (said) => window.questionFixture.spoken.some((s) => s.text === said),
        `Times stay in ${keep.trim().slice(5)}.`,
      );
    const owner = page.locator('[data-part="owner-check"]');
    await owner.waitFor();
    assert.equal(asks, 1, "a recognized optional answer called a model");
    assert.equal(await card.count(), 1);
    await owner.getByRole("button", { name: "Someone else", exact: true }).click();
    const email = owner.getByLabel("The owner's email address", { exact: true });
    await email.fill("not-an-email");
    assert.ok(
      await owner
        .getByRole("button", { name: "Make them the administrator", exact: true })
        .isDisabled(),
    );
    await email.fill("next@example.invalid");
    await owner.getByRole("checkbox", { name: "I help run it too", exact: true }).uncheck();
    await page.getByRole("button", { name: "Close Smith", exact: true }).click();
    await page.getByRole("button", { name: "Smith, a question is waiting", exact: true }).click();
    assert.equal(await email.inputValue(), "next@example.invalid");
    assert.equal(
      await owner.getByRole("checkbox", { name: "I help run it too", exact: true }).isChecked(),
      false,
    );
    await dictate("Make them the administrator");
    assert.deepEqual(admins, [], "spoken words changed administrators");
    await email.press("Enter");
    assert.deepEqual(admins, [], "Enter in the address field bypassed the button");
    await page.getByRole("button", { name: "Start call", exact: true }).click();
    await page.waitForFunction(
      () =>
        window.questionFixture.spoken.some((utterance) => utterance.text === "I’m listening.") &&
        !window.speechSynthesis.speaking,
    );
    await dictate("hijack@example.invalid", { call: true, focus: email });
    assert.equal(
      await email.inputValue(),
      "next@example.invalid",
      "Call dictation changed the owner field",
    );
    await dictate("Make them the administrator", { call: true });
    assert.deepEqual(admins, [], "Call dictation changed administrators");
    await page.getByRole("button", { name: "End call", exact: true }).click();
    await owner.getByRole("button", { name: "Make them the administrator", exact: true }).click();
    const firm = page.locator('[data-part="firm-check"]');
    await firm.getByText("made-up firm, Made-up Ab", { exact: false }).waitFor();
    assert.deepEqual(admins, [["next@example.invalid"]]);
    assert.equal(asks, 2);
    // Its answer opens the firm's details where they are written, and it is not asked again.
    await firm.getByRole("button", { name: "Write our details", exact: true }).click();
    await card.waitFor({ state: "detached" });
    const details = page.locator(`[data-path='["business"]']`);
    await details.waitFor();
    await details.getByRole("textbox", { name: /name/i }).first().waitFor();
    await page.evaluate((name) => localStorage.removeItem(`zoneAsked:${name}`), project.name);
    await page.reload();
    await openSmith(page);
    await zone.waitFor();
    await zone.getByRole("button", { name: "Close question", exact: true }).click();
    await card.waitFor({ state: "detached" });
    await page.reload();
    await openSmith(page);
    await page.getByRole("textbox", { name: "Describe a change, or ask a question" }).waitFor();
    assert.equal(await card.count(), 0, "dismissed questions returned after reload");
    const after = await (await page.request.get(`${base}/api/project`, { maxRetries: 1 })).json();
    assert.equal(after.files.spec, project.files.spec);
    assert.equal(after.files.auth, project.files.auth, "closing a question changed its assumption");
    console.log(
      "  ✓ Optional Studio cards: voice, waiting badge, no repeated speech, unrelated requests, dictated choices, owner draft and silent X",
    );
  } finally {
    // A routed request still in flight must not fail the run once the page is gone (T1867).
    await page.unrouteAll({ behavior: "ignoreErrors" });
    await page.close();
  }
}
