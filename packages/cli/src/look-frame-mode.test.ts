import { expect, test } from "vitest";
import { LOOK_STATIC_RUNTIME } from "./frame-runtime.js";

// The kit's appearance.ts, as the generated apps get it (a path the build does not follow).
const kitPath: string = "../../adapter-tanstack/templates/src/kit/appearance.ts";
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const ORIGIN = "http://localhost:5730";

/** A preview on a device in dark mode, framed by Studio's Look: the app's own script, then Look's. */
async function preview() {
  const { APPEARANCE_SCRIPT } = (await import(kitPath)) as { APPEARANCE_SCRIPT: string };
  const observers = new Set<() => void>();
  // <html>: a change of its mode reaches whoever observes it, after the code that made it.
  const told = () => {
    for (const heard of observers) queueMicrotask(heard);
  };
  const watched = () =>
    new Proxy({} as Record<string, string>, {
      set: (target, key, value) => {
        target[String(key)] = value;
        told();
        return true;
      },
    });
  const root = { dataset: watched(), style: watched() };
  class MutationObserver {
    private readonly heard: () => void;
    constructor(heard: () => void) {
      this.heard = heard;
    }
    observe(target: unknown) {
      if (target === root) observers.add(this.heard);
    }
    disconnect() {
      observers.delete(this.heard);
    }
  }
  const media = Object.assign(new EventTarget(), { matches: true });
  const answers: { type: string; document: string }[] = [];
  const parent = { postMessage: (m: (typeof answers)[number]) => answers.push(m) };
  const elements = new Map<string, unknown>();
  const document = {
    documentElement: root,
    body: { dataset: {} },
    styleSheets: [],
    fonts: { load: async () => [], ready: Promise.resolve() },
    head: { append: (element: { id: string }) => elements.set(element.id, element) },
    createElement: () => ({ id: "", textContent: "", remove() {}, getContext: () => null }),
    getElementById: (id: string) => elements.get(id) ?? null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const window = Object.assign(new EventTarget(), {
    parent,
    matchMedia: () => media,
    localStorage: { getItem: () => null },
  });
  const location = new URL(`${ORIGIN}/?__sm_look=1`);
  const history = { pushState() {}, replaceState() {} };
  new Function("document", "window", APPEARANCE_SCRIPT)(document, window);
  new Function(
    "document",
    "window",
    "location",
    "history",
    "MutationObserver",
    "getComputedStyle",
    LOOK_STATIC_RUNTIME,
  )(document, window, location, history, MutationObserver, () => ({
    font: "16px serif",
    getPropertyValue: () => "",
  }));
  await tick();
  const ready = answers.find((m) => m.type === "look-ready");
  if (!ready) throw new Error("the preview never said it is ready");
  const say = async (data: object) => {
    window.dispatchEvent(
      Object.assign(new Event("message"), { source: parent, origin: ORIGIN, data }),
    );
    await tick();
  };
  const command = {
    version: 1,
    session: "session-1",
    project: "public-export",
    document: ready.document,
    page: "/",
    generation: "static-v1",
  };
  await say({ ...command, type: "look-bind", ticket: "static", revision: 0 });
  return {
    shown: () => `${root.dataset.appearance} ${root.style.colorScheme}`,
    style: (mode: "light" | "dark", revision: number) =>
      say({ ...command, type: "look-style", css: "body{color:red}", mode, revision }),
    discard: (revision: number) =>
      say({ ...command, type: "look-reset", reason: "discard", revision }),
    /** Another frame of the tab keeps something: the preview's own runtime does, on a scroll. */
    stored: async () => {
      window.dispatchEvent(Object.assign(new Event("storage"), { key: "smithable:place" }));
      await tick();
    },
    device: async (dark: boolean) => {
      media.matches = dark;
      media.dispatchEvent(new Event("change"));
      await tick();
    },
  };
}

test("a draft shown in Light stays light on a dark device, whatever the app hears meanwhile (T3587)", async () => {
  const page = await preview();
  expect(page.shown()).toBe("dark dark");
  await page.style("light", 1);
  expect(page.shown()).toBe("light light");
  await page.stored();
  expect(page.shown()).toBe("light light");
  await page.device(false);
  await page.device(true);
  expect(page.shown()).toBe("light light");
  // The person's own choice in Look still changes it, and that holds too.
  await page.style("dark", 2);
  expect(page.shown()).toBe("dark dark");
  await page.device(false);
  expect(page.shown()).toBe("dark dark");
});

test("a discarded draft gives the app its mode back, the device's as it is now (T3587)", async () => {
  const page = await preview();
  await page.style("light", 1);
  await page.discard(2);
  expect(page.shown()).toBe("dark dark");
  await page.style("dark", 3);
  await page.device(false);
  await page.discard(4);
  expect(page.shown()).toBe("light light");
  // Nothing is held after it: the app follows the device again.
  await page.device(true);
  expect(page.shown()).toBe("dark dark");
});
