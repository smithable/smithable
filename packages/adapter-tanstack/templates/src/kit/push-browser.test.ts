// Smithable app kit: generated-app tests for this browser's side of push, using a browser stand-in.
import { afterEach, expect, test, vi } from "vitest";
import { askInTheTap, homeScreenFirst, prepare } from "./push-browser";

afterEach(() => vi.unstubAllGlobals());

const KEY = "BAEC"; // three bytes, base64url

function browser(kept: { key: string } | null = null) {
  const order: string[] = [];
  const made = { endpoint: "https://push.example/1" } as PushSubscription;
  const subscription = kept && {
    options: {
      applicationServerKey: Uint8Array.from(atob(kept.key), (c) => c.charCodeAt(0)).buffer,
    },
    unsubscribe: vi.fn(async () => true),
  };
  const pushManager = {
    getSubscription: vi.fn(async () => subscription),
    subscribe: vi.fn(async () => {
      order.push("subscribe");
      return made;
    }),
  };
  vi.stubGlobal("navigator", {
    userAgent: "Fixture",
    maxTouchPoints: 0,
    serviceWorker: { register: vi.fn(async () => ({})), ready: Promise.resolve({ pushManager }) },
  });
  const answer = { value: "granted" as NotificationPermission };
  vi.stubGlobal("Notification", {
    permission: kept ? "granted" : "default",
    requestPermission: vi.fn(() => {
      order.push("ask");
      return Promise.resolve(answer.value);
    }),
  });
  return { order, made, pushManager, subscription, answer };
}

test("making the browser ready asks nothing", async () => {
  const b = browser();
  const ready = await prepare(KEY);
  expect(Notification.requestPermission).not.toHaveBeenCalled();
  expect(ready.kept).toBeNull();
  expect([...ready.key]).toEqual([4, 1, 2]);
  expect(b.pushManager.subscribe).not.toHaveBeenCalled();
});

test("the tap asks the browser in its own turn, then subscribes", async () => {
  const b = browser();
  const ready = await prepare(KEY);
  const sub = askInTheTap(ready);
  // Asked before anything is awaited.
  expect(b.order).toEqual(["ask"]);
  expect(await sub).toBe(b.made);
  expect(b.order).toEqual(["ask", "subscribe"]);
});

test("a refusal makes no subscription", async () => {
  const b = browser();
  b.answer.value = "denied";
  expect(await askInTheTap(await prepare(KEY))).toBeNull();
  expect(b.pushManager.subscribe).not.toHaveBeenCalled();
});

test("once allowed, the tap asks nothing and takes the subscription as it is now; one from an old key is dropped", async () => {
  const same = browser({ key: "BAEC" });
  expect(await askInTheTap(await prepare(KEY))).toBe(same.made);
  expect(Notification.requestPermission).not.toHaveBeenCalled();
  expect(same.pushManager.subscribe).toHaveBeenCalled();
  const old = browser({ key: "AAAA" });
  const ready = await prepare(KEY);
  expect(old.subscription?.unsubscribe).toHaveBeenCalled();
  expect(ready.kept).toBeNull();
});

function visit(userAgent: string, standalone: boolean, touch = 5) {
  vi.stubGlobal("navigator", { userAgent, maxTouchPoints: touch, standalone });
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
}

test("an iPhone or iPad browser is sent to the home screen first; the added app is not", () => {
  visit("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", false);
  expect(homeScreenFirst()).toBe(true);
  visit("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", false);
  expect(homeScreenFirst()).toBe(true);
  visit("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", true);
  expect(homeScreenFirst()).toBe(false);
  visit("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", false, 0);
  expect(homeScreenFirst()).toBe(false);
  visit("Mozilla/5.0 (Linux; Android 15)", false);
  expect(homeScreenFirst()).toBe(false);
});
