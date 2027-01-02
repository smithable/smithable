import { kitSources } from "@smithable/adapter-tanstack";
import { expect, test, vi } from "vitest";
import { rawErrorsAsPage } from "./preview-answer.js";
import {
  BADGES_HIDDEN,
  framedLocally,
  guardUpgrades,
  listPerRound,
  type Middleware,
  picturesSandboxed,
  previewConfig,
  RUNTIME,
  smithableEditor,
  styleStamp,
  tokenDigest,
  tokenGuard,
  type UpgradeServer,
  writePreviewConfig,
} from "./preview-editor.js";

// The config test runs an operation: no real generation.
vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

/** The runtime in a page stand-in, inside a frame; returns how to send it a message and its head. */
function page(
  at = "/",
  storage: Record<string, string> = {},
  crashed = false,
  records: string[] = [],
  search = "",
  fields: { flash: boolean; top?: number }[] = [],
) {
  // The dev server's error overlay, put up by the test; the observers watching for it, and the
  // timers the runtime sets, run by hand.
  const overlay = { shown: false };
  const observers: (() => void)[] = [];
  const timers = new Map<number, () => void>();
  let timerId = 0;
  // One rule for the dark color scheme, as the app's styles have; and the development sign-in's buttons.
  const darkRule = { media: { mediaText: "(prefers-color-scheme: dark)" } };
  const clicked: string[] = [];
  const dispatched: string[] = [];
  const buttons = ["admin", "member"].map((role) => ({
    dataset: { devRole: role },
    click: () => clicked.push(role),
  }));
  const listeners: ((event: unknown) => void)[] = [];
  // The development sign-in page's own button, in an app in Swedish: found by its mark, never by its
  // words. And the timers the runtime starts, run by hand.
  const signInButtons = [
    {
      textContent: "Logga in som admin",
      disabled: false,
      click: () => clicked.push("sign-in"),
    },
  ];
  let signInShown = true;
  const ticks: (() => void)[] = [];
  const signOutShown = { on: true };
  const session: { value: unknown } = { value: { user: { id: "admin" } } };
  const clicks: ((event: unknown) => void)[] = [];
  const head: { id: string; textContent: string; href?: string; rel?: string }[] = [];
  const posted: {
    type: string;
    path?: string;
    status?: string;
    request?: string;
    followContext?: number;
    navigationId?: number;
    documentId?: string;
    /** The change a flash answers for. */
    key?: number | null;
    /** The origin it was posted to. */
    to?: string;
  }[] = [];
  const parent = {
    postMessage: (message: { type: string }, to?: string) =>
      posted.push(to === undefined ? message : { ...message, to }),
  };
  const scrolled: number[] = [];
  const scrolledBy: number[] = [];
  /** The sections the page shows (their data-section names). */
  const sections: string[] = [];
  const reloads: number[] = [];
  const window = {
    parent,
    sectionBackgrounds: new Map<string, unknown>(),
    dispatchEvent: (event: Event) => dispatched.push(event.type) > 0,
    // The app's server renders the page cleanly; a crashed page asks before loading itself again.
    fetch: (url: string) =>
      Promise.resolve({
        ok: true,
        status: 200,
        text: () => Promise.resolve("<html>"),
        // The app's session answer: nobody once a sign-out worked.
        json: () => Promise.resolve(url === "/api/auth/get-session" ? session.value : null),
      }),
    innerHeight: 800,
    // A browser takes both forms: (x, y), and the place with how to go there.
    scrollTo: (place: number | { top: number }, y = 0) =>
      scrolled.push(typeof place === "number" ? y : place.top),
    scrollBy: ({ top }: { top: number }) => scrolledBy.push(top),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      type === "message" && listeners.push(listener),
  };
  const document = {
    head: {
      append: (element: { id: string; textContent: string }) => {
        if (head.includes(element)) head.splice(head.indexOf(element), 1);
        head.push(element);
      },
    },
    createElement: () => {
      const element = {
        id: "",
        textContent: "",
        remove: () => {
          if (head.includes(element)) head.splice(head.indexOf(element), 1);
        },
      };
      return element;
    },
    getElementById: (id: string) => head.find((e) => e.id === id) ?? null,
    querySelector: (selector: string) =>
      selector === '[data-dev-role="admin"]'
        ? signInShown
          ? signInButtons[0]
          : null
        : sections.some((name) => selector.includes(`"${name}"`))
          ? { getBoundingClientRect: () => ({ top: 300 }) }
          : null,
    getSelection: () => ({ selectAllChildren() {} }),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      type === "click" && clicks.push(listener),
    querySelectorAll: (selector: string) =>
      selector.startsWith("[data-sm-concept=")
        ? fields.map((field) => ({
            setAttribute: () => (field.flash = true),
            removeAttribute: () => (field.flash = false),
            getBoundingClientRect: () => ({ top: field.top ?? 0, bottom: (field.top ?? 0) + 40 }),
          }))
        : selector === '[data-part="record-open"][data-record-id]'
          ? records.map((id) => ({ dataset: { recordId: id } }))
          : selector === "[data-dev-role]"
            ? buttons
            : selector === '[data-part="sign-out"]'
              ? signOutShown.on
                ? [{}]
                : []
              : selector === "[data-kit=error]" && crashed
                ? [{}]
                : selector === "vite-error-overlay" && overlay.shown
                  ? [{}]
                  : [],
    styleSheets: [{ cssRules: [darkRule] }],
    body: { dataset: { hydrated: "true" } as { hydrated?: string } },
    documentElement: {
      attributes: new Set<string>(),
      toggleAttribute(name: string, on: boolean) {
        if (on) this.attributes.add(name);
        else this.attributes.delete(name);
      },
      scrollHeight: 3000,
      dataset: {} as Record<string, string>,
      style: {} as Record<string, string>,
    },
    readyState: "loading",
  };
  const noop = () => 0;
  const location = {
    pathname: at,
    search,
    origin: "http://localhost:5731",
    get href() {
      return this.origin + this.pathname + this.search;
    },
    reload: () => reloads.push(1),
  };
  const history = {
    pushState(_state: unknown, _title: string, href: string) {
      const url = new URL(href, "http://localhost:5731");
      location.pathname = url.pathname;
      location.search = url.search;
    },
    replaceState() {},
  };
  new Function(
    "window",
    "document",
    "history",
    "location",
    "setInterval",
    "setTimeout",
    "clearInterval",
    "clearTimeout",
    "MutationObserver",
    "sessionStorage",
    RUNTIME,
  )(
    window,
    document,
    history,
    location,
    (tick: () => void) => ticks.push(tick),
    (timer: () => void) => timers.set(++timerId, timer) && timerId,
    (id?: number) => {
      if (id) ticks[id - 1] = noop;
    },
    (id: number) => timers.delete(id),
    class {
      callback: () => void;
      constructor(callback: () => void) {
        this.callback = callback;
        observers.push(callback);
      }
      observe() {}
      disconnect() {
        const index = observers.indexOf(this.callback);
        if (index >= 0) observers.splice(index, 1);
      }
    },
    {
      getItem: (key: string) => storage[key] ?? null,
      setItem: (key: string, value: string) => {
        if (storage.blocked) throw new Error("blocked");
        storage[key] = value;
      },
    },
  );
  const send = (data: unknown, origin = "http://localhost:5173", source: unknown = parent) => {
    for (const listener of listeners) listener({ data, origin, source });
  };
  return {
    navigate: (href: string) => history.pushState(null, "", href),
    send,
    theme: () => document.getElementById("sm-theme")?.textContent,
    head,
    darkRule,
    root: document.documentElement,
    body: document.body,
    clicked,
    scrolled,
    scrolledBy,
    sections,
    backgrounds: window.sectionBackgrounds,
    dispatched,
    posted,
    reloads,
    tick: () => {
      for (const t of [...ticks]) t();
    },
    /** The dev server puts up (or takes down) its error overlay. */
    overlay: (shown: boolean) => {
      overlay.shown = shown;
      for (const o of [...observers]) o();
    },
    hydrate: () => {
      document.body.dataset.hydrated = "true";
      for (const o of [...observers]) o();
    },
    /** The timers set so far run, once each. */
    later: () => {
      const due = [...timers.values()];
      timers.clear();
      for (const t of due) t();
    },
    /** A click on an element, through the page's own click listeners. */
    click: (target: unknown) => {
      for (const c of clicks)
        c({
          target,
          preventDefault() {},
          stopPropagation() {},
          stopImmediatePropagation() {},
          shiftKey: false,
        });
    },
    /** The sign-in page's button, off while a sign-in is under way. */
    signingIn: (busy: boolean) => {
      for (const b of signInButtons) b.disabled = busy;
    },
    showSignIn: (shown: boolean) => {
      signInShown = shown;
    },
    /** Whether the page offers Sign out (it is gone once a sign-out worked). */
    offersSignOut: (shown: boolean) => {
      signOutShown.on = shown;
    },
    /** The app's session: someone, or nobody (null). */
    session: (value: unknown) => {
      session.value = value;
    },
    /** The owner presses the app's Sign out. */
    signOut: () => {
      for (const c of clicks)
        c({ target: { closest: (s: string) => (s.includes("sign-out") ? {} : null) } });
    },
  };
}

test("a page that crashed while the app updated is loaded again, six times with growing waits, then shown", async () => {
  const storage: Record<string, string> = {};
  const settle = () => new Promise((r) => setTimeout(r, 0));
  for (let attempt = 1; attempt <= 6; attempt++) {
    const crashed = page("/customers/new", storage, true);
    // Not ready: Studio keeps the last good page; loaded again once the server answers.
    expect(crashed.posted.map((m) => m.type)).toEqual(["errored"]);
    crashed.tick();
    await settle();
    expect(crashed.reloads).toHaveLength(1);
  }
  // The seventh time the error is shown as it is, and the address is forgotten: a later crash
  // there is tried again.
  const shown = page("/customers/new", storage, true);
  expect(shown.posted.map((m) => m.type)).toEqual(["errored", "ready"]);
  shown.tick();
  await settle();
  expect(shown.reloads).toHaveLength(0);
  expect(JSON.parse(storage["smithable:crashes"] ?? "{}")).toEqual({});
  // A good load forgets an address's crashes too.
  page("/customers/new", storage, true);
  const good = page("/customers/new", storage);
  expect(good.posted.map((m) => m.type)).toEqual(["ready"]);
  expect(JSON.parse(storage["smithable:crashes"] ?? "{}")).toEqual({});
  // An address named like something every object has is counted like any other.
  const odd = page("/toString", storage, true);
  expect(odd.posted.map((m) => m.type)).toEqual(["errored"]);
  odd.tick();
  await settle();
  expect(odd.reloads).toHaveLength(1);
  expect(JSON.parse(storage["smithable:crashes"] ?? "{}")).toEqual({ "/toString": 1 });
});

test("the dev server's overlay that stays has the page loaded again, three times in a row", () => {
  const storage: Record<string, string> = {};
  for (let attempt = 1; attempt <= 3; attempt++) {
    const p = page("/orders", storage);
    expect(p.posted.map((m) => m.type)).toEqual(["ready"]);
    p.overlay(true);
    p.later();
    expect(p.posted.map((m) => m.type)).toEqual(["ready", "errored"]);
    expect(p.reloads).toHaveLength(1);
    expect(storage["smithable:overlays"]).toBe(String(attempt));
  }
  // The fourth in a row is left as it is, and the row forgotten.
  const shown = page("/orders", storage);
  shown.overlay(true);
  shown.later();
  expect(shown.posted.map((m) => m.type)).toEqual(["ready", "errored"]);
  expect(shown.reloads).toHaveLength(0);
  expect(storage["smithable:overlays"]).toBe("0");
  // An overlay the server takes down by itself (the file arrived) means no reload.
  const brief = page("/orders", storage);
  brief.overlay(true);
  brief.overlay(false);
  brief.later();
  expect(brief.reloads).toHaveLength(0);
  expect(brief.posted.map((m) => m.type)).toEqual(["ready"]);
  // Where nothing can be stored, nothing is tried again: the overlay stays, no reload.
  const blocked = page("/orders", storage);
  storage.blocked = "1";
  blocked.overlay(true);
  blocked.later();
  expect(blocked.reloads).toHaveLength(0);
  delete storage.blocked;
  // Ten quiet seconds end a row: the next overlay is the first of a new one.
  storage["smithable:overlays"] = "2";
  const quiet = page("/orders", storage);
  quiet.later();
  expect(storage["smithable:overlays"]).toBe("0");
  quiet.overlay(true);
  quiet.later();
  expect(quiet.reloads).toHaveLength(1);
  expect(storage["smithable:overlays"]).toBe("1");
});

const flush = () => new Promise((done) => setTimeout(done, 0));

test("the preview signs in whenever it shows the sign-in page, until the owner signs out", async () => {
  const storage: Record<string, string> = {};
  const first = page("/sign-in", storage);
  first.tick();
  expect(first.clicked).toEqual(["sign-in"]);
  // A session lost (the server started again, a database put back): signed in again.
  const again = page("/sign-in", storage);
  again.tick();
  expect(again.clicked).toEqual(["sign-in"]);
  // The owner signs out: the sign-in page stays, to try another role.
  const out = page("/customers", storage);
  out.send({ type: "smithable:follow-context", context: 1 });
  out.signOut();
  // Not at the click: only once the sign-out worked and Sign out is gone (T1911).
  out.tick();
  expect(out.posted.map((m) => m.type)).not.toContain("signed-out");
  // Sign out gone while the session is still there (a menu closed): not yet.
  out.offersSignOut(false);
  out.tick();
  await flush();
  expect(out.posted.map((m) => m.type)).not.toContain("signed-out");
  out.session(null);
  out.tick();
  await flush();
  // Studio is told, so it no longer says whom the preview is signed in as (T1705).
  expect(out.posted.map((m) => m.type)).toContain("signed-out");
  const after = page("/sign-in", storage);
  after.tick();
  expect(after.clicked).toEqual([]);
});

test("a sign-out that fails leaves the preview signed in; one that loads the sign-in page counts (T1911)", async () => {
  const storage: Record<string, string> = {};
  const failed = page("/customers", storage);
  failed.send({ type: "smithable:follow-context", context: 1 });
  failed.signOut();
  failed.tick();
  expect(failed.posted.map((m) => m.type)).not.toContain("signed-out");
  // Fifteen seconds on, a session still there is kept: the sign-in page signs in as before.
  storage["smithable:signing-out"] = String(Date.now() - 16000);
  failed.offersSignOut(false);
  failed.session(null);
  failed.tick();
  await flush();
  expect(failed.posted.map((m) => m.type)).not.toContain("signed-out");
  const lost = page("/sign-in", storage);
  lost.tick();
  expect(lost.clicked).toEqual(["sign-in"]);
  // A mark left by a failed sign-out is used up by the next page, whatever comes after.
  storage["smithable:signing-out"] = String(Date.now());
  page("/customers", storage);
  const later = page("/sign-in", storage);
  later.tick();
  expect(later.clicked).toEqual(["sign-in"]);
  // A sign-out that loads the sign-in page in its place is told there, and the page stays,
  // also when that page loads again before Studio first writes.
  storage["smithable:signing-out"] = String(Date.now());
  page("/sign-in", storage);
  const landed = page("/sign-in", storage);
  expect(landed.posted.map((m) => m.type)).not.toContain("signed-out");
  landed.send({ type: "smithable:follow-context", context: 1 });
  expect(landed.posted.map((m) => m.type)).toContain("signed-out");
  landed.tick();
  expect(landed.clicked).toEqual([]);
});

test("a page loaded in the middle of a sign-out tells Studio once the session is gone, as soon as Studio writes (T4613)", async () => {
  const storage: Record<string, string> = {};
  const out = page("/home", storage);
  out.send({ type: "smithable:select-mode", on: false });
  out.signOut();
  // The app's files changed: the page loads again before the click's page saw the sign-out work.
  const again = page("/home", storage);
  again.session(null);
  await flush();
  expect(again.posted.map((m) => m.type)).not.toContain("signed-out");
  // Studio's select mode follows every load: the sign-out is told then, once.
  again.send({ type: "smithable:select-mode", on: false });
  again.send({ type: "smithable:select-mode", on: false });
  expect(again.posted.filter((m) => m.type === "signed-out")).toHaveLength(1);
  // The mark is used up: the sign-in page after it stays, to try another role.
  const after = page("/sign-in", storage);
  after.tick();
  expect(after.clicked).toEqual([]);
  // A page loaded in the middle of one that failed keeps the session, and tells nothing.
  const kept: Record<string, string> = {};
  const failed = page("/home", kept);
  failed.send({ type: "smithable:select-mode", on: false });
  failed.signOut();
  const still = page("/home", kept);
  await flush();
  still.send({ type: "smithable:select-mode", on: false });
  expect(still.posted.map((m) => m.type)).not.toContain("signed-out");
  const lost = page("/sign-in", kept);
  lost.tick();
  expect(lost.clicked).toEqual(["sign-in"]);
  // An answer of nobody that comes after the page went on to sign in again is old: not told.
  const late: Record<string, string> = {};
  const before = page("/home", late);
  before.send({ type: "smithable:select-mode", on: false });
  before.signOut();
  const moved = page("/home", late);
  moved.session(null);
  moved.navigate("/sign-in?redirect=/home");
  await flush();
  moved.send({ type: "smithable:select-mode", on: false });
  expect(moved.posted.map((m) => m.type)).not.toContain("signed-out");
  // Also there and back, on the same page as it asked from.
  const round: Record<string, string> = {};
  const first = page("/home", round);
  first.send({ type: "smithable:select-mode", on: false });
  first.signOut();
  const back = page("/home", round);
  back.session(null);
  back.navigate("/sign-in?redirect=/home");
  back.navigate("/home");
  await flush();
  back.send({ type: "smithable:select-mode", on: false });
  expect(back.posted.map((m) => m.type)).not.toContain("signed-out");
});

test("Follow's sign-in page (?as=) is left to sign in as the sample user, never as admin (T1752)", () => {
  const follow = page("/sign-in", {}, false, [], "?as=sample-maja&redirect=/");
  follow.tick();
  expect(follow.clicked).toEqual([]);
});

test("opened for the owner after a followed sample user was removed, the sign-in page signs in as admin, also after an earlier Sign out (T3786)", () => {
  const signedOut = () => ({ "smithable:signed-out": "1" });
  const kept = page("/sign-in", signedOut());
  kept.tick();
  expect(kept.clicked).toEqual([]);
  const owner = page("/sign-in", signedOut(), false, [], "?__sm_owner=1");
  owner.tick();
  expect(owner.clicked).toEqual(["sign-in"]);
  // Only on the sign-in page.
  const elsewhere = page("/customers", signedOut(), false, [], "?__sm_owner=1");
  elsewhere.navigate("/sign-in?redirect=%2Fcustomers");
  elsewhere.tick();
  expect(elsewhere.clicked).toEqual([]);
});

test("a sign-in press that came to nothing is made again, three times in all (T5056)", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const wait = (p: ReturnType<typeof page>, ms: number) => {
      vi.setSystemTime(Date.now() + ms);
      p.tick();
    };
    const lost = page("/sign-in", {}, false, [], "?__sm_owner=1");
    lost.tick();
    wait(lost, 2900);
    expect(lost.clicked).toHaveLength(1);
    wait(lost, 200);
    expect(lost.clicked).toHaveLength(2);
    wait(lost, 11_900);
    expect(lost.clicked).toHaveLength(2);
    for (let i = 0; i < 5; i++) wait(lost, 12_100);
    expect(lost.clicked).toHaveLength(3);
    // A sign-in under way is waited for, and one that worked has left the page.
    const slow = page("/sign-in", {}, false, [], "?__sm_owner=1");
    slow.tick();
    slow.signingIn(true);
    wait(slow, 10_000);
    slow.navigate("/customers");
    slow.signingIn(false);
    wait(slow, 3100);
    expect(slow.clicked).toHaveLength(1);
    // Never after Sign out was pressed.
    const out = page("/sign-in");
    out.tick();
    out.signOut();
    wait(out, 3100);
    expect(out.clicked).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

test("the first sign-in waits for its button to appear after hydration (T7031)", () => {
  const p = page("/sign-in", {}, false, [], "?redirect=%2Fcustomers");
  p.showSignIn(false);
  p.tick();
  expect(p.clicked).toEqual([]);
  p.showSignIn(true);
  p.tick();
  expect(p.clicked).toEqual(["sign-in"]);
});

test("the first sign-in reloads an unhydrated page once, within its limits (T7031)", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const storage: Record<string, string> = {};
    const load = (kept: Record<string, string>, search = "?redirect=%2Fcustomers") => {
      const p = page("/sign-in", kept, false, [], search);
      p.body.dataset.hydrated = undefined;
      return p;
    };
    const wait = (p: ReturnType<typeof page>, ms: number) => {
      vi.setSystemTime(Date.now() + ms);
      p.tick();
    };
    const first = load(storage);
    wait(first, 19_900);
    expect(first.reloads).toEqual([]);
    wait(first, 100);
    expect(first.reloads).toHaveLength(1);
    expect(first.clicked).toEqual([]);
    const again = load(storage);
    wait(again, 20_000);
    expect(again.reloads).toEqual([]);

    const signedOut = load({ "smithable:signed-out": "1" });
    const leaving = load({});
    leaving.signOut();
    const sample = load({}, "?as=sample-maja&redirect=/");
    for (const p of [signedOut, leaving, sample]) {
      wait(p, 20_000);
      expect(p.reloads).toEqual([]);
    }
    const spent = load({
      "smithable:signed-in-again": JSON.stringify([1, 2, 3].map(() => Date.now())),
    });
    wait(spent, 20_000);
    expect(spent.reloads).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("the first sign-in and later arrivals share the same attempt limit (T7031)", () => {
  const storage: Record<string, string> = {};
  const sent = page("/", storage);
  sent.navigate("/sign-in?redirect=%2F");
  sent.tick();
  expect(sent.clicked).toEqual(["sign-in"]);
  const loads = [1, 2, 3].map(() => {
    const p = page("/sign-in", storage, false, [], "?redirect=%2F");
    p.tick();
    return p.clicked.length;
  });
  expect(loads).toEqual([1, 1, 0]);
});

test("sent to sign-in by the app itself, the preview signs in again (T3621)", () => {
  const p = page("/customers");
  p.tick();
  p.navigate("/sign-in?redirect=%2Fcustomers");
  // Not while the sign-in before this one is still under way.
  p.signingIn(true);
  p.tick();
  expect(p.clicked).toEqual([]);
  p.signingIn(false);
  p.tick();
  p.tick();
  expect(p.clicked).toEqual(["sign-in"]);
  // The same page by another address is no new arrival.
  p.navigate("/sign-in?redirect=%2Forders");
  p.tick();
  expect(p.clicked).toHaveLength(1);
});

test("a sign-in page left with its buttons off is loaded again, within the same limit (T3621)", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const storage: Record<string, string> = {};
    const p = page("/customers", storage);
    p.signingIn(true);
    for (let i = 0; i < 5; i++) {
      p.navigate("/customers");
      p.navigate("/sign-in?redirect=%2Fcustomers");
      p.tick();
      vi.setSystemTime(Date.now() + 2900);
      p.tick();
      expect(p.reloads).toHaveLength(Math.min(i, 3));
      vi.setSystemTime(Date.now() + 200);
      p.tick();
      p.tick();
    }
    expect(p.reloads).toHaveLength(3);
    expect(p.clicked).toEqual([]);
    // Signed out by the owner: not loaded again either.
    const out = page("/customers");
    out.signingIn(true);
    out.signOut();
    out.navigate("/sign-in?redirect=%2Fcustomers");
    vi.setSystemTime(Date.now() + 5000);
    out.tick();
    expect(out.reloads).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("a session that does not hold is signed in again three times a minute at most (T3621)", () => {
  const storage: Record<string, string> = {};
  const p = page("/customers", storage);
  const lose = (from: ReturnType<typeof page>) => {
    from.navigate("/customers");
    from.navigate("/sign-in?redirect=%2Fcustomers");
    from.tick();
  };
  for (let i = 0; i < 6; i++) lose(p);
  expect(p.clicked).toHaveLength(3);
  // Counted across page loads too, and forgotten after a minute.
  const loaded = page("/customers", storage);
  lose(loaded);
  expect(loaded.clicked).toEqual([]);
  storage["smithable:signed-in-again"] = JSON.stringify([1, 2, 3].map(() => Date.now() - 61_000));
  lose(loaded);
  expect(loaded.clicked).toEqual(["sign-in"]);
  // Where nothing can be counted, nothing is pressed.
  const blocked = page("/customers", { blocked: "1" });
  lose(blocked);
  expect(blocked.clicked).toEqual([]);
});

test("the app's way to sign-in is left alone after Sign out, for a sample user, in Look and by hand (T3621)", () => {
  const sent = (p: ReturnType<typeof page>, to = "/sign-in?redirect=%2Fcustomers") => {
    p.navigate(to);
    p.tick();
    return p.clicked;
  };
  // Sign out takes the app there before the preview has seen that it worked.
  const leaving = page("/customers");
  leaving.signOut();
  expect(sent(leaving)).toEqual([]);
  // Signed out on a page loaded before this one.
  expect(sent(page("/", { "smithable:signed-out": "1" }))).toEqual([]);
  // Followed as a sample user: signing in as admin would change who is shown.
  const followed = page("/sign-in", {}, false, [], "?as=sample-maja&redirect=/");
  followed.navigate("/");
  expect(sent(followed)).toEqual([]);
  expect(sent(page("/"), "/sign-in?as=sample-maja&redirect=/")).toEqual([]);
  // Look's own frame, by its first address or a later one.
  expect(sent(page("/customers", {}, false, [], "?__sm_look=1"))).toEqual([]);
  expect(sent(page("/"), "/sign-in?redirect=%2F&__sm_look=1")).toEqual([]);
  // Opened by hand, to sign in as someone else.
  expect(sent(page("/"), "/sign-in")).toEqual([]);
});

test("a sign-in page left before the preview first looked is the app's own way back from then on (T3621)", () => {
  const back = (
    storage: Record<string, string> = {},
    search = "?redirect=/",
    between: (p: ReturnType<typeof page>) => void = () => {},
    hydrated = true,
  ) => {
    const p = page("/sign-in", storage, false, [], search);
    if (!hydrated) {
      p.body.dataset.hydrated = undefined;
      p.tick();
    }
    p.navigate("/customers");
    between(p);
    p.navigate("/sign-in?redirect=%2Fcustomers");
    p.body.dataset.hydrated = "true";
    p.tick();
    p.tick();
    return p.clicked;
  };
  for (const hydrated of [true, false]) {
    // Once, not once for each way.
    expect(back({}, "?redirect=/", undefined, hydrated)).toEqual(["sign-in"]);
    expect(back({}, "?redirect=/", (p) => p.signOut(), hydrated)).toEqual([]);
    expect(back({}, "?as=sample-maja&redirect=/", undefined, hydrated)).toEqual([]);
    const spent = { "smithable:signed-in-again": JSON.stringify([1, 2, 3].map(() => Date.now())) };
    expect(back(spent, "?redirect=/", undefined, hydrated)).toEqual([]);
    expect(back({ "smithable:signed-out": "1" }, "?redirect=/", undefined, hydrated)).toEqual([]);
  }
  // Sign out pressed on the page it was loaded on, before the preview looked.
  const leaving = page("/sign-in", {}, false, [], "?redirect=/");
  leaving.signOut();
  leaving.tick();
  expect(leaving.clicked).toEqual([]);
});

test("an empty theme CSS takes a tried theme off again (the first-look picker's Cancel)", () => {
  const { send, theme } = page();
  send({ type: "smithable:theme-css", css: ":root { --radius: 0; }" });
  expect(theme()).toContain("--radius: 0;");
  send({ type: "smithable:theme-css", css: "" });
  expect(theme()).toBeUndefined();
  // Nothing tried on: still nothing.
  send({ type: "smithable:theme-css", css: "" });
  expect(theme()).toBeUndefined();
});

test("the preview hides the AI badges until Studio says to show them, and only Studio may say so", () => {
  const studio = smithableEditor({ holdUpdates: true }) as unknown as {
    transform: (code: string, id: string) => string | undefined;
  };
  expect(studio.transform(":root{}", "/app/src/styles.css")).toContain(BADGES_HIDDEN);
  expect(studio.transform(":root{}", "/app/src/styles.css?url")).toBeUndefined();
  const { send, root } = page();
  send({ type: "smithable:show-badges", on: true }, "https://elsewhere.example");
  expect(root.attributes.has("data-sm-badges")).toBe(false);
  send({ type: "smithable:show-badges", on: true }, undefined, {});
  expect(root.attributes.has("data-sm-badges")).toBe(false);
  send({ type: "smithable:show-badges", on: true });
  expect(root.attributes.has("data-sm-badges")).toBe(true);
  send({ type: "smithable:show-badges", on: false });
  expect(root.attributes.has("data-sm-badges")).toBe(false);
});

test("a theme's CSS from the lab replaces the app's until reload, its fonts at Vite's paths", () => {
  const { send, theme, head } = page();
  const css = '@import "@fontsource-variable/fraunces";\n:root {\n  --radius: 0;\n}';
  send({ type: "smithable:theme-css", css });
  expect(theme()).toBe(
    '\n:root {\n  --radius: 0;\n}\n[data-part="appearance"] { display: none !important; }',
  );
  expect(head.find((e) => e.id === "sm-font:@fontsource-variable/fraunces")).toMatchObject({
    rel: "stylesheet",
    href: "/node_modules/@fontsource-variable/fraunces/index.css",
  });
  send({ type: "smithable:theme-css", css });
  expect(head.filter((e) => e.id === "sm-font:@fontsource-variable/fraunces")).toHaveLength(1);
  // A second one replaces the first, still last in the head.
  send({ type: "smithable:theme-css", css: ":root { --radius: 4px; }" }, "http://127.0.0.1:8410");
  // The app's own appearance picker is hidden beside the lab's Light and Dark.
  expect(theme()).toBe(
    ':root { --radius: 4px; }\n[data-part="appearance"] { display: none !important; }',
  );
  expect(head.filter((e) => e.id === "sm-theme")).toHaveLength(1);
  expect(head.at(-1)?.id).toBe("sm-theme");
});

test("only from the page the preview is in, on this machine", () => {
  const { send, theme } = page();
  send({ type: "smithable:theme-css", css: "a{}" }, "https://example.com");
  send({ type: "smithable:theme-css", css: "a{}" }, "http://localhost.example.com");
  send({ type: "smithable:theme-css", css: "a{}" }, "http://localhost:5173", {});
  send({ type: "smithable:theme-css", css: 42 });
  expect(theme()).toBeUndefined();
});

test("select mode and highlighting only from Studio: another site that frames the preview gets nothing", () => {
  const { send, posted } = page();
  const before = posted.length;
  send({ type: "smithable:select-mode", on: true }, "https://evil.example");
  send(
    { type: "smithable:highlight", concepts: ["model:Customer"], key: 1 },
    "https://evil.example",
  );
  expect(posted.length).toBe(before);
  // From Studio on this machine it answers as before.
  send({ type: "smithable:select-mode", on: true });
  expect(posted.length).toBeGreaterThan(before);
});

test("the preview confirms the latest Select mode after the app hydrates", () => {
  const { body, hydrate, posted, root, send } = page();
  delete body.dataset.hydrated;
  const confirmations = () => posted.filter((message) => message.type === "select-mode-applied");

  send({ type: "smithable:select-mode", on: false, request: 1 });
  send({ type: "smithable:select-mode", on: true, request: 2 });
  expect(root.attributes.has("data-sm-selecting")).toBe(true);
  expect(confirmations()).toEqual([]);
  hydrate();
  expect(confirmations()).toEqual([expect.objectContaining({ request: 2 })]);

  send({ type: "smithable:select-mode", on: false, request: 3 });
  expect(root.attributes.has("data-sm-selecting")).toBe(false);
  expect(confirmations()).toEqual([
    expect.objectContaining({ request: 2 }),
    expect.objectContaining({ request: 3 }),
  ]);
});

test("a frame in one mode: the app's dark rules always apply, or never", () => {
  const { send, darkRule, root } = page();
  send({ type: "smithable:theme-css", css: "a{}", mode: "dark" });
  expect(darkRule.media.mediaText).toBe("all");
  // An app of this version: its <html data-appearance>, which its dark rules follow.
  expect(root.dataset.appearance).toBe("dark");
  send({ type: "smithable:theme-css", css: "a{}", mode: "light" });
  expect(darkRule.media.mediaText).toBe("not all");
  expect(root.dataset.appearance).toBe("light");
});

test("the lab signs in through the development sign-in's button for the role it asks", () => {
  const { send, clicked } = page("/sign-in");
  send({ type: "smithable:dev-sign-in", role: "admin" }, "https://example.com");
  expect(clicked).toEqual([]);
  send({ type: "smithable:dev-sign-in", role: "admin" });
  expect(clicked).toEqual(["admin"]);
});

test("asked by the lab, the page starts scrolling through, so its motion plays", () => {
  const { send, scrolled } = page();
  send({ type: "smithable:motion-tour" }, "https://example.com");
  expect(scrolled).toEqual([]);
  send({ type: "smithable:motion-tour" });
  expect(scrolled).toHaveLength(1);
});

test("loaded again on the same page, the preview keeps its place; on another page it starts at the top", () => {
  const storage = { "smithable:place": JSON.stringify({ path: "/orders", y: 500 }) };
  expect(page("/orders", storage).scrolled).toEqual([500]);
  expect(page("/customers", storage).scrolled).toEqual([]);
});

test("in Studio the dev server's hot updates for generated files are held back; custom code keeps them", () => {
  const studio = smithableEditor({ holdUpdates: true });
  expect(studio.hotUpdate({ file: "/app/src/routes/orders/index.tsx" })).toEqual([]);
  expect(studio.hotUpdate({ file: "/app/src/routeTree.gen.ts" })).toEqual([]);
  expect(studio.hotUpdate({ file: "/app/src/styles.css" })).toEqual([]);
  expect(studio.hotUpdate({ file: "/app/src/custom/pages/Hello.tsx" })).toBeUndefined();
  // A words module's update reaches the components that read it: the text shows in place.
  expect(studio.hotUpdate({ file: "/app/src/generated/pages.ts" })).toBeUndefined();
  expect(studio.hotUpdate({ file: "/app/src/generated/customer.ts" })).toBeUndefined();
  expect(studio.hotUpdate({ file: "/app/src/generated/app.ts" })).toBeUndefined();
  expect(studio.hotUpdate({ file: "/app/src/generated/customer.server.ts" })).toEqual([]);
  expect(studio.hotUpdate({ file: "/app/src/generated/customer.schema.ts" })).toEqual([]);
  expect(studio.hotUpdate({ file: "/app/src/generated/actions/merge-customers.ts" })).toEqual([]);
  // Held for the browser only: the server's module runner takes the change, so the page Studio
  // reloads is rendered from the new route.
  const route = { file: "/app/src/routes/__root.tsx" };
  expect(studio.hotUpdate.call({ environment: { name: "client" } }, route)).toEqual([]);
  expect(studio.hotUpdate.call({ environment: { name: "ssr" } }, route)).toBeUndefined();
  // The theme lab and anything else: the dev server's own updates, as always.
  expect(smithableEditor().hotUpdate({ file: "/app/src/routes/orders/index.tsx" })).toBeUndefined();
  expect(previewConfig(undefined, undefined, { holdUpdates: true })).toContain(
    "smithableEditor({ holdUpdates: true })",
  );
  expect(previewConfig()).toContain("smithableEditor()");
  expect(previewConfig(undefined, undefined, { holdUpdates: true, token: true })).toContain(
    "smithableEditor({ holdUpdates: true, token: true })",
  );
});

test("a settled change to the route tree starts the server side again from the files; full reloads are held in the browser only (T1792)", async () => {
  const { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  // The app's folder, as the preview's dev server runs in it, with its route tree.
  const app = mkdtempSync(join(tmpdir(), "smithable-settled-"));
  const tree = join(app, "src/routeTree.gen.ts");
  mkdirSync(join(app, "src"));
  writeFileSync(tree, "export const routeTree = 'A';\n");
  const cwd = vi.spyOn(process, "cwd").mockReturnValue(app);
  try {
    const dev = () => {
      const sent = { client: [] as unknown[], ssr: [] as unknown[], worker: [] as unknown[] };
      const invalidated: string[] = [];
      const cleared: string[] = [];
      const routes = new Map<string, (req: unknown, res: { end(body: string): void }) => unknown>();
      const watching: ((file: string) => void)[] = [];
      const server = {
        watcher: {
          on: (_event: string, listener: (file: string) => void) => void watching.push(listener),
        },
        middlewares: {
          use: (path: unknown, handler: unknown) => {
            if (typeof path === "string") routes.set(path, handler as never);
          },
        },
        environments: Object.fromEntries(
          (["client", "ssr", "worker"] as const).map((name) => [
            name,
            {
              // A second browser environment, named otherwise; ssr runs in this process.
              config: { consumer: name === "ssr" ? "server" : "client" },
              ...(name === "ssr"
                ? { runner: { evaluatedModules: { clear: () => void cleared.push(name) } } }
                : {}),
              hot: {
                send: (payload: unknown) => {
                  sent[name].push(payload);
                },
              },
              moduleGraph: {
                getModulesByFile: () => undefined,
                invalidateModule: () => undefined,
                invalidateAll: () => {
                  invalidated.push(name);
                },
              },
            },
          ]),
        ),
      };
      const settled = async () => {
        const answered: string[] = [];
        await routes.get("/__smithable/settled")?.(
          {},
          { end: (body) => answered.push(`${body} after ${cleared.length} cleared`) },
        );
        return answered;
      };
      const write = (file: string) => {
        for (const listener of watching) listener(file);
      };
      return { server, sent, invalidated, cleared, settled, write };
    };
    const studio = dev();
    smithableEditor({ holdUpdates: true }).configureServer(studio.server as never);
    // The dev server's own full reloads: held for the browser, passed to the server's runner.
    const reload = { type: "full-reload" };
    const custom = { type: "full-reload", triggeredBy: "/app/src/custom/pages/Hello.tsx" };
    for (const environment of Object.values(studio.server.environments))
      for (const payload of [reload, custom]) environment.hot.send(payload);
    expect(studio.sent.client).toEqual([custom]);
    expect(studio.sent.worker).toEqual([custom]);
    expect(studio.sent.ssr).toEqual([reload, custom]);
    // Settled: the server side forgets what it compiled and ran, before the answer; the browser
    // environments are untouched, and the runner in this process gets no queued message.
    expect(await studio.settled()).toEqual(["settled after 1 cleared"]);
    expect(studio.invalidated).toEqual(["ssr"]);
    expect(studio.cleared).toEqual(["ssr"]);
    expect(studio.sent.ssr).toEqual([reload, custom]);
    expect(studio.sent.client).toEqual([custom]);
    // A change that leaves the route tree alone (a label) pays nothing; the tree written again,
    // even with the content it had (A, B, A), and the tree gone, each start the server again.
    expect(await studio.settled()).toEqual(["settled after 1 cleared"]);
    writeFileSync(tree, "export const routeTree = 'A';\n");
    utimesSync(tree, new Date(), new Date(Date.now() + 5000));
    expect(await studio.settled()).toEqual(["settled after 2 cleared"]);
    expect(await studio.settled()).toEqual(["settled after 2 cleared"]);
    rmSync(tree);
    expect(await studio.settled()).toEqual(["settled after 3 cleared"]);
    expect(studio.invalidated).toEqual(["ssr", "ssr", "ssr"]);
    expect(studio.sent.ssr).toEqual([reload, custom]);
    // The tree written after settled answered (the two route generators racing): the watcher's
    // event starts the server again at once; an event for a tree settled already saw, or for
    // another file, costs nothing.
    writeFileSync(tree, "export const routeTree = 'B';\n");
    studio.write(join(app, "src/routes/index.tsx"));
    expect(studio.cleared).toHaveLength(3);
    studio.write(tree);
    expect(studio.cleared).toHaveLength(4);
    studio.write(tree);
    expect(studio.cleared).toHaveLength(4);
    expect(await studio.settled()).toEqual(["settled after 4 cleared"]);
    // The watcher's path as given relative to the app; and an event for a write settled saw.
    writeFileSync(tree, "export const routeTree = 'C';\n");
    studio.write("src/routeTree.gen.ts");
    expect(studio.cleared).toHaveLength(5);
    writeFileSync(tree, "export const routeTree = 'D';\n");
    utimesSync(tree, new Date(), new Date(Date.now() + 10000));
    expect(await studio.settled()).toEqual(["settled after 6 cleared"]);
    studio.write(tree);
    expect(studio.cleared).toHaveLength(6);
    // A runner outside the process (no runner here) is told by a full reload.
    const outside = dev();
    delete (outside.server.environments.ssr as { runner?: unknown }).runner;
    smithableEditor({ holdUpdates: true }).configureServer(outside.server as never);
    expect(await outside.settled()).toEqual(["settled after 0 cleared"]);
    expect(outside.sent.ssr).toEqual([{ type: "full-reload", path: "*" }]);
    // Outside Studio (the theme lab, a plain dev server) the dev server is left to itself.
    const plain = dev();
    smithableEditor().configureServer(plain.server as never);
    expect(await plain.settled()).toEqual(["settled after 0 cleared"]);
    expect(plain.invalidated).toEqual([]);
    expect(plain.sent).toEqual({ client: [], ssr: [], worker: [] });
  } finally {
    cwd.mockRestore();
    rmSync(app, { recursive: true, force: true });
  }
}, 30000);

test("on a host the preview takes Studio's token on every request, requests and upgrades alike; without a digest nothing is served", () => {
  const call = (guard: Middleware, token?: string) => {
    const res = { statusCode: 200, headers: {} as Record<string, string>, body: "" };
    let passed = false;
    guard(
      { headers: token === undefined ? {} : { "x-smithable-preview-token": token } },
      {
        get statusCode() {
          return res.statusCode;
        },
        set statusCode(code: number) {
          res.statusCode = code;
        },
        setHeader: (name, value) => {
          res.headers[name] = value;
        },
        end: (body) => {
          res.body = body;
        },
      },
      () => {
        passed = true;
      },
    );
    return passed ? "passed" : `${res.statusCode} ${res.body}`;
  };
  const digest = tokenDigest("secret-token");
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
  const guard = tokenGuard(digest);
  expect(call(guard, "secret-token")).toBe("passed");
  expect(call(guard, "wrong")).toBe("401 The preview needs Studio's token.");
  expect(call(guard)).toBe("401 The preview needs Studio's token.");
  expect(call(guard, "secret-token-longer")).toBe("401 The preview needs Studio's token.");
  // The right value in Studio's own header is not the preview's credential.
  const old = { headers: { "x-smithable-studio-token": "secret-token" } };
  let oldPassed = false;
  const oldRes = { statusCode: 200, setHeader: () => undefined, end: () => undefined };
  guard(old, oldRes, () => {
    oldPassed = true;
  });
  expect(oldPassed).toBe(false);
  // Asked to guard without a digest: closed, not open.
  expect(call(tokenGuard(undefined), "secret-token")).toBe(
    "503 The preview has no token to check.",
  );
  // Once checked, the token is gone from the request, parsed and raw: the app's own code in the
  // preview never sees it.
  const passing = {
    headers: { host: "p.example", "x-smithable-preview-token": "secret-token" } as Record<
      string,
      string | string[] | undefined
    >,
    rawHeaders: ["Host", "p.example", "X-Smithable-Preview-Token", "secret-token", "Accept", "*/*"],
    headersDistinct: {
      host: ["p.example"],
      "x-smithable-preview-token": ["secret-token"],
    } as Record<string, string[] | undefined>,
  };
  let passedOn = false;
  guard(passing, { statusCode: 200, setHeader: () => undefined, end: () => undefined }, () => {
    passedOn = true;
  });
  expect(passedOn).toBe(true);
  expect(passing.headers).toEqual({ host: "p.example" });
  expect(passing.rawHeaders).toEqual(["Host", "p.example", "Accept", "*/*"]);
  expect(passing.headersDistinct).toEqual({ host: ["p.example"] });
  // Upgrades: the server's own listeners run only for an upgrade with the token.
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const server: UpgradeServer = {
    listeners: (event) => listeners.get(event) ?? [],
    removeAllListeners: (event) => void listeners.delete(event),
    on: (event, listener) => void listeners.set(event, [...(listeners.get(event) ?? []), listener]),
    once: (event, listener) =>
      void listeners.set(event, [...(listeners.get(event) ?? []), listener]),
  };
  const seen: string[] = [];
  const seenHeaders: unknown[] = [];
  server.on("upgrade", (req) => {
    seen.push((req as { url: string }).url);
    seenHeaders.push((req as { headers: unknown }).headers);
  });
  guardUpgrades(server, digest);
  for (const l of listeners.get("listening") ?? []) l();
  const upgrade = (token: string | undefined, url: string) => {
    const written: string[] = [];
    let destroyed = false;
    for (const l of listeners.get("upgrade") ?? [])
      l(
        { url, headers: token === undefined ? {} : { "x-smithable-preview-token": token } },
        {
          write: (t: string) => void written.push(t),
          destroy: () => {
            destroyed = true;
          },
        },
        Buffer.alloc(0),
      );
    return { written, destroyed };
  };
  expect(upgrade("secret-token", "/ok")).toEqual({ written: [], destroyed: false });
  expect(seenHeaders[0]).toEqual({});
  const refused = upgrade("wrong", "/no");
  expect(refused.destroyed).toBe(true);
  expect(refused.written[0]).toContain("401 Unauthorized");
  expect(upgrade(undefined, "/none").destroyed).toBe(true);
  expect(seen).toEqual(["/ok"]);
  // The plugin adds the guards only when asked; the digest comes from the preview's setting.
  const registered: unknown[] = [];
  const dev = {
    watcher: { on: () => undefined },
    middlewares: { use: (...args: unknown[]) => registered.push(args[0]) },
    httpServer: server,
  };
  const saved = process.env.SMITHABLE_PREVIEW_TOKEN_SHA256;
  try {
    process.env.SMITHABLE_PREVIEW_TOKEN_SHA256 = digest;
    smithableEditor({ token: true }).configureServer(dev);
    expect(registered.length).toBe(5);
    expect(typeof registered[0]).toBe("function");
    registered.length = 0;
    smithableEditor().configureServer(dev);
    expect(registered).toEqual([
      framedLocally,
      picturesSandboxed,
      rawErrorsAsPage,
      "/__smithable/settled",
    ]);
    registered.length = 0;
    delete process.env.SMITHABLE_PREVIEW_TOKEN_SHA256;
    smithableEditor({ token: true }).configureServer(dev);
    expect(typeof registered[0]).toBe("function");
    expect(call(registered[0] as Middleware, "secret-token")).toContain("503");
  } finally {
    if (saved !== undefined) process.env.SMITHABLE_PREVIEW_TOKEN_SHA256 = saved;
    else delete process.env.SMITHABLE_PREVIEW_TOKEN_SHA256;
  }
});

test("a preview on this machine may be framed only from this machine", () => {
  const framed = (host: string) => {
    const set: Record<string, string> = {};
    let passed = false;
    framedLocally(
      { headers: { host } },
      {
        statusCode: 200,
        setHeader: (name, value) => {
          set[name] = value;
        },
        end: () => {},
      },
      () => {
        passed = true;
      },
    );
    return { csp: set["Content-Security-Policy"], passed };
  };
  expect(framed("localhost:5173").csp).toMatch(/^frame-ancestors 'self' http:\/\/localhost:\*/);
  expect(framed("127.0.0.1:5173").passed).toBe(true);
  // A hosted preview's address gets no such header here: its own guard frames it.
  expect(framed("app.example.org").csp).toBeUndefined();
});

test("record discovery reads only this authorized page and refuses wrong origin/frame", () => {
  const { send, posted } = page("/cases", {}, false, ["opaque-case-a"]);
  const request = { type: "smithable:discover-record", request: "cases:record", base: "/cases" };
  const before = posted.length;
  send(request, "https://sibling.example");
  send(request, "http://localhost:5173", {});
  expect(posted).toHaveLength(before);
  send(request);
  expect(posted.at(-1)).toMatchObject({
    type: "record-discovered",
    path: "/cases/opaque-case-a",
    status: "found",
  });
  const empty = page("/cases");
  empty.send(request);
  expect(empty.posted.at(-1)).toMatchObject({ type: "record-discovered", status: "empty" });
  const denied = page("/sign-in");
  denied.send(request);
  expect(denied.posted.at(-1)).toMatchObject({ type: "record-discovered", status: "sign-in" });
});

test("a requested unavailable role never falls back to another role", () => {
  const { send, clicked } = page("/sign-in");
  send({ type: "smithable:dev-sign-in", role: "unknown" });
  expect(clicked).toEqual([]);
});

test("a design-owned frame keeps the current viewer and never clicks development sign-in", () => {
  const design = page("/sign-in", {}, false, [], "?__sm_look=1");
  design.send({ type: "smithable:dev-sign-in", role: "admin" });
  design.tick();
  expect(design.clicked).toEqual([]);
});

test("entering look mode by client navigation disables legacy preview commands", () => {
  const preview = page("/sign-in");
  preview.navigate("/overview?__sm_look=1");
  preview.send({ type: "smithable:dev-sign-in", role: "admin" });
  preview.send({ type: "smithable:theme-css", css: ":root { color: red }", mode: "dark" });
  preview.tick();
  expect(preview.clicked).toEqual([]);
  expect(preview.theme()).toBeUndefined();
  preview.navigate("/overview");
  preview.send({ type: "smithable:dev-sign-in", role: "admin" });
  preview.send({ type: "smithable:theme-css", css: ":root { color: red }", mode: "dark" });
  preview.tick();
  expect(preview.clicked).toEqual([]);
  expect(preview.theme()).toBeUndefined();
});

test("the preview's config is written once for a run: its look identity is the run's, never the project's", async () => {
  // Studio writes the config with the run's preview id (studio.ts: previewId, not the lookProject
  // that a replaced app rotates) and only when its text is not there: a dev server restarts when
  // its config file is touched. Here as Studio does it: write, a change, write again.
  const { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, statSync } = await import(
    "node:fs"
  );
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { runOperation } = await import("./op.js");
  const { captureIo } = await import("./test-io.js");
  const previewId = "run-1";
  const config = (lookProject: string) => {
    // The project's identity is the request's, not the config's: the text takes none of it.
    expect(lookProject).toBeTruthy();
    return previewConfig(undefined, undefined, {
      holdUpdates: true,
      look: {
        project: previewId,
        parentOrigins: ["http://localhost:8400"],
        previewOrigin: "http://localhost:8401",
      },
    });
  };
  const dir = mkdtempSync(join(tmpdir(), "smithable-preview-config-"));
  try {
    const path = join(dir, "data", ".smithable", "preview.vite.config.mjs");
    expect(writePreviewConfig(path, config("project-1"))).toBe(true);
    const written = readFileSync(path, "utf8");
    expect(written).toContain('"project":"run-1"');
    expect(written).not.toContain("project-1");
    const first = statSync(path).mtimeMs;
    writeFileSync(
      join(dir, "smithable.yml"),
      "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
    );
    writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\ntheme: { preset: modern }\n");
    mkdirSync(join(dir, ".smithable"), { recursive: true });
    writeFileSync(join(dir, ".smithable/files.json"), '{"files":{}}\n');
    const io = captureIo();
    expect(
      await runOperation(
        dir,
        io,
        "setTheme",
        { primary: "#334455" },
        { yes: true, reportLater: true },
      ),
      io.stderr,
    ).toBe(0);
    // After the change, and after the app is replaced (a new lookProject, the same previewId):
    // the same text, so the file is left alone.
    expect(writePreviewConfig(path, config("project-1"))).toBe(false);
    expect(writePreviewConfig(path, config("project-2"))).toBe(false);
    expect(statSync(path).mtimeMs).toBe(first);
    expect(readFileSync(path, "utf8")).toBe(written);
    // Another run's preview id is another text, and is written.
    expect(
      writePreviewConfig(
        path,
        previewConfig(undefined, undefined, {
          look: { project: "run-2", parentOrigins: [], previewOrigin: "http://localhost:8401" },
        }),
      ),
    ).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a held page stays: a link and the app's own navigation are refused and said, within the page is free (T4296)", () => {
  const { send, navigate, posted, click } = page("/offer");
  const held = () => posted.filter((message) => message.type === "navigation-held");
  const here = () => posted.filter((message) => message.type === "navigated").at(-1)?.path;
  send({ type: "smithable:select-mode", on: false, followContext: 1 });
  // Nothing is held: the app navigates freely.
  navigate("/orders");
  expect(here()).toBe("/orders");
  navigate("/offer");
  send({ type: "smithable:hold-page", route: "/offer" });
  // An untrusted origin neither holds nor lets go.
  send({ type: "smithable:hold-page", route: null }, "https://evil.example");
  navigate("/orders");
  expect(here()).toBe("/offer");
  expect(held().at(-1)).toMatchObject({ path: "/orders" });
  // A link to another page: the click is stopped before the app sees it.
  click({ closest: () => ({ href: "http://localhost:5731/pricing?x=1" }) });
  expect(held().at(-1)).toMatchObject({ path: "/pricing?x=1" });
  // The same page with a query, and a link out of the app, are not leaving it.
  const count = held().length;
  navigate("/offer?tab=2");
  expect(here()).toBe("/offer?tab=2");
  click({ closest: () => ({ href: "https://example.org/x" }) });
  expect(held()).toHaveLength(count);
  // Let go: the app navigates again.
  send({ type: "smithable:hold-page", route: null });
  navigate("/orders");
  expect(here()).toBe("/orders");
});

test("a section is scrolled to on the page it was asked for, once, and a later navigation ends the wait (T4296)", () => {
  const global = globalThis as { CSS?: { escape: (s: string) => string } };
  global.CSS ??= { escape: (s) => s };
  const shown = page("/offer");
  shown.send({ type: "smithable:select-mode", on: false, followContext: 1 });
  shown.sections.push("pricing");
  // The right page: the section comes into view, 72 px under the top.
  shown.send({ type: "smithable:scroll-to-section", section: "pricing", route: "/offer" });
  expect(shown.scrolledBy).toEqual([228]);
  // Asked for another page: nothing moves.
  shown.send({ type: "smithable:scroll-to-section", section: "pricing", route: "/other" });
  expect(shown.scrolledBy).toEqual([228]);
  // A section not there yet is waited for, but not after the page navigated away.
  shown.send({ type: "smithable:scroll-to-section", section: "faq", route: "/offer" });
  shown.navigate("/orders");
  shown.sections.push("faq");
  shown.later();
  expect(shown.scrolledBy).toEqual([228]);
  // Untrusted origins are not heard.
  shown.send(
    { type: "smithable:scroll-to-section", section: "pricing", route: "/orders" },
    "https://evil.example",
  );
  expect(shown.scrolledBy).toEqual([228]);
});

test("preview navigation echoes only trusted editor context, without turning repeated reports into navigation", () => {
  const { send, navigate, posted } = page("/customers");
  const navigation = () => posted.filter((message) => message.type === "navigated").at(-1);
  send({ type: "smithable:select-mode", on: false, followContext: 1 });
  expect(navigation()).toMatchObject({ path: "/customers", followContext: 1, navigationId: 0 });
  const documentId = navigation()?.documentId;
  expect(documentId).toBeTruthy();
  const count = posted.length;
  send({ type: "smithable:follow-context", context: 2 });
  expect(posted).toHaveLength(count);
  send({ type: "smithable:follow-context", context: 99 }, "https://evil.example");
  send({ type: "smithable:follow-context", context: 99 }, "http://localhost:5173", {});
  navigate("/orders");
  expect(navigation()).toMatchObject({
    path: "/orders",
    followContext: 2,
    navigationId: 1,
    documentId,
  });
  send({ type: "smithable:select-mode", on: false, followContext: 1 });
  expect(navigation()).toMatchObject({ followContext: 2, navigationId: 1 });
});

test("on the hosted shape the preview reports its pages to the Studio origin the host names, and to no other", () => {
  // The service's Studio (s-<id>) and its preview (p-<id>) are two origins (STUDIO_ORIGIN, T907).
  const studio = "https://s-abc.smithable.app";
  const named = globalThis as { __smithableStudioOrigins?: string[] };
  named.__smithableStudioOrigins = [studio];
  try {
    const { send, navigate, posted } = page("/customers");
    const navigation = () => posted.filter((message) => message.type === "navigated").at(-1);
    send({ type: "smithable:follow-context", context: 1 }, "https://p-other.smithable.app");
    navigate("/orders");
    expect(navigation()).toBeUndefined();
    send({ type: "smithable:follow-context", context: 1 }, studio);
    navigate("/invoices");
    expect(navigation()).toMatchObject({ path: "/invoices", followContext: 1, to: studio });
  } finally {
    delete named.__smithableStudioOrigins;
  }
});

test("a change is flashed once the page is hydrated, never on the server's HTML before (T1657)", () => {
  // Below the fold: the page is 800 high, the field starts at 1000.
  const field = { flash: false, top: 1000 };
  const shown = page("/", {}, false, [], "", [field]);
  // The runtime escapes the concept with the browser's CSS.escape; Node has none.
  const global = globalThis as { CSS?: { escape: (s: string) => string } };
  global.CSS ??= { escape: (s) => s };
  shown.body.dataset.hydrated = undefined;
  shown.send({ type: "smithable:highlight", concepts: ["field:Order.notes"], key: 7 });
  expect(field.flash).toBe(false);
  expect(shown.posted.some((m) => m.type === "flashed")).toBe(false);
  shown.later();
  expect(field.flash).toBe(false);
  // A newer change before hydration ends the older one's wait: one flash, answered with its key.
  shown.send({ type: "smithable:highlight", concepts: ["field:Order.notes"], key: 8 });
  shown.body.dataset.hydrated = "true";
  shown.later();
  expect(field.flash).toBe(false); // The server-rendered field's attributes are never changed.
  expect(
    shown.head.some((style) =>
      style.textContent.includes('[data-sm-concept="field:Order.notes"]{outline:3px'),
    ),
  ).toBe(true);
  expect(shown.posted.filter((m) => m.type === "flashed").map((m) => m.key)).toEqual([8]);
  // The flashed field is brought into view, by the page's own scroll only (T1668): to its bottom.
  expect(shown.scrolledBy).toEqual([240]);
});

test("a text changed in place and saved with Enter is sent to Studio once, not again by the blur", () => {
  const { send, posted, click } = page();
  const Element = class {};
  vi.stubGlobal("Element", Element);
  try {
    send({ type: "smithable:follow-context", context: 1 });
    send({ type: "smithable:select-mode", on: true });
    const listeners: Record<string, (event: unknown) => void> = {};
    const text = Object.assign(new Element(), {
      dataset: { smText: "pages.home.hero.title" },
      textContent: "Find your calm",
      isContentEditable: false,
      closest: (selector: string) => (selector === "[data-sm-text]" ? text : null),
      focus() {},
      addEventListener: (type: string, listener: (event: unknown) => void) => {
        listeners[type] = listener;
      },
      removeEventListener: (type: string, listener: (event: unknown) => void) => {
        if (listeners[type] === listener) delete listeners[type];
      },
    });
    // As in a browser: editing turned off on the focused text blurs it, once.
    let focused = true;
    let editable = "inherit";
    Object.defineProperty(text, "contentEditable", {
      set(on: string) {
        editable = on;
        if (on !== "false" || !focused) return;
        focused = false;
        listeners.blur?.({});
      },
    });
    click(text);
    text.textContent = "Slow down a little";
    listeners.keydown?.({ key: "Enter", preventDefault() {} });
    expect(posted.filter((m) => m.type === "text")).toEqual([
      expect.objectContaining({ path: "pages.home.hero.title", text: "Slow down a little" }),
    ]);
    // And the text is no longer editable.
    expect(editable).toBe("false");
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a server emptied while a request loads its modules answers the next one (T2377)", async () => {
  // Vite's own module runner: no package here depends on Vite, but Studio's web app does.
  const { createRequire } = await import("node:module");
  const studio = createRequire(new URL("../../../apps/studio/package.json", import.meta.url));
  const { ESModulesEvaluator, ModuleRunner } = await import(studio.resolve("vite/module-runner"));
  const { moduleRunnerTransform } = await import(studio.resolve("vite"));
  // As TanStack Start's: the entry makes the handler as it loads, a request then loads the app's
  // start file, and that imports the library again.
  const files: Record<string, string> = {
    "/entry": 'import { make } from "/library"; export const handler = make();',
    "/library": 'export * from "/core";',
    "/core": 'import { make } from "/make"; export { make };',
    "/make": 'export const make = () => async () => (await import("/start")).answer();',
    "/start":
      'import { make } from "/library"; import.meta.hot.accept(); export const answer = () => typeof make;',
  };
  const run = async (guarded: boolean) => {
    const asked: string[] = [];
    const held = new Map<string, () => void>();
    const hold = new Set<string>();
    const runner = new ModuleRunner(
      {
        hmr: { logger: false },
        sourcemapInterceptor: false,
        transport: {
          connect: () => {},
          async invoke({ data }: { data: { name: string; data: [string] } }) {
            if (data.name === "getBuiltins") return { result: [] };
            const [url] = data.data;
            asked.push(url);
            if (hold.delete(url)) await new Promise<void>((go) => held.set(url, go));
            const code = (await moduleRunnerTransform(files[url], null, url, files[url])).code;
            return { result: { code, file: url, id: url, url, invalidate: false } };
          },
        },
      },
      new ESModulesEvaluator(),
    );
    if (guarded) listPerRound({ environments: { ssr: { hot: { send: () => {} }, runner } } });
    const ask = async () => (await runner.import("/entry")).handler();
    const settled = (answer: Promise<unknown>) => answer.catch((error: Error) => error.message);
    // A request is loading the start file when the server is emptied.
    hold.add("/start");
    const first = settled(ask());
    await vi.waitFor(() => expect(held.has("/start")).toBe(true));
    // What is registered for hot updates stays when the list is emptied.
    const callback = { deps: ["/start"], fn: () => {} };
    const registered = { id: "/start", callbacks: [callback] };
    runner.hmrClient.hotModulesMap.set("/start", registered);
    runner.evaluatedModules.clear();
    // Another one has the library's core loading, not done, when the first goes on.
    hold.add("/make");
    const second = settled(runner.import("/core"));
    await vi.waitFor(() => expect(held.has("/make")).toBe(true));
    asked.length = 0;
    held.get("/start")?.();
    // The first has begun the library before a third comes, which needs it for the entry.
    await vi.waitFor(() => expect(asked).toContain("/library"));
    const third = settled(ask());
    if (guarded) {
      // The old load ends with what it had, and leaves the hot updates to the newer module.
      expect(await first).toBe("function");
      expect(registered.callbacks[0]).toBe(callback);
      expect(runner.hmrClient.hotModulesMap.get("/start")).toBe(registered);
    } else await Promise.race([third, new Promise((r) => setTimeout(r, 2000))]);
    held.get("/make")?.();
    const answers = await Promise.all([first, third]);
    await second;
    return [...answers, await settled(ask())];
  };
  expect(await run(true)).toEqual(["function", "function", "function"]);
  // Without it Vite still breaks: when this fails, Vite has its own fix and `listPerRound` can go.
  expect((await run(false))[2]).toMatch(/make\) is not a function/);
});

test("requests that load modules in a circle are answered when files change or the server is emptied (T4840)", async () => {
  const { createRequire } = await import("node:module");
  const studio = createRequire(new URL("../../../apps/studio/package.json", import.meta.url));
  const { ESModulesEvaluator, ModuleRunner } = await import(studio.resolve("vite/module-runner"));
  const { moduleRunnerTransform } = await import(studio.resolve("vite"));
  // The same order of events for the same seed: the runner is asked and answered turn by turn.
  const turns = async (n: number) => {
    for (let i = 0; i < n; i++) await new Promise(setImmediate);
  };
  const run = async (seed: number, change: "file" | "emptied", guarded: boolean) => {
    let state = seed;
    const below = (n: number) => {
      state = (Math.imul(state, 1103515245) + 12345) >>> 0;
      return (state >>> 16) % n;
    };
    const count = 5 + below(4);
    const url = (i: number) => `/${i}`;
    const code = new Map<string, string>();
    for (let i = 0; i < count; i++) {
      const imports = [...new Set([(i + 1) % count, below(count), below(count)])];
      const text = imports.map((d) => `import "${url(d)}";`).join("");
      const { code: ready } = await moduleRunnerTransform(text, null, url(i), text);
      code.set(url(i), ready);
    }
    // As Vite's own server answers: what it has compiled again since the runner last asked is stale.
    const compiled = new Set<string>();
    const runner = new ModuleRunner(
      {
        hmr: { logger: false },
        sourcemapInterceptor: false,
        transport: {
          connect: () => {},
          async invoke({ data }: { data: { name: string; data: [string, string, object] } }) {
            if (data.name === "getBuiltins") return { result: [] };
            const [file, , known] = data.data;
            await turns(below(4));
            const same = compiled.has(file);
            if (same && "cached" in known && known.cached) return { result: { cache: true } };
            await turns(below(4));
            compiled.add(file);
            return {
              result: { code: code.get(file), file, id: file, url: file, invalidate: !same },
            };
          },
        },
      },
      new ESModulesEvaluator(),
    );
    if (guarded) listPerRound({ environments: { ssr: { hot: { send: () => {} }, runner } } });
    const asked: Promise<unknown>[] = [];
    const ask = () => asked.push(runner.import(url(below(count))));
    for (let i = 0; i < 3; i++) {
      ask();
      await turns(below(4));
    }
    await turns(below(24));
    if (change === "emptied") {
      compiled.clear();
      runner.evaluatedModules.clear();
    } else for (const file of code.keys()) if (below(2)) compiled.delete(file);
    ask();
    ask();
    // Long, so a busy machine's stall is not taken for one that hangs; only the last run waits it out.
    const late = new Promise((r) => setTimeout(r, 10_000, "hangs"));
    return Promise.race([Promise.all(asked).then(() => "answered"), late]);
  };
  // Seeds that hung before the fix.
  for (const seed of [12, 14, 20, 27])
    expect([seed, await run(seed, "file", true)]).toEqual([seed, "answered"]);
  for (const seed of [12, 35, 51, 52])
    expect([seed, await run(seed, "emptied", true)]).toEqual([seed, "answered"]);
  // Without it Vite still hangs: when this fails, Vite has its own fix.
  expect(await run(12, "file", false)).toBe("hangs");
});

test("a request that needs the router while it loads gets it whole (T7326)", async () => {
  const { createRequire } = await import("node:module");
  const studio = createRequire(new URL("../../../apps/studio/package.json", import.meta.url));
  const { ESModulesEvaluator, ModuleRunner } = await import(studio.resolve("vite/module-runner"));
  const { moduleRunnerTransform } = await import(studio.resolve("vite"));
  // TanStack Start's shape: the handler fetches the router at a request, and the router's pages use
  // the library the handler is in.
  const files: Record<string, string> = {
    "/handler":
      'import "/library"; export const answer = async () => (await import("/router")).getRouter();',
    "/library": "export {};",
    "/circle": 'import { back } from "/back"; await back();',
    "/back": 'export const back = () => import("/circle");',
    // What a module starts while it loads, and that goes on when it has loaded, asks from outside.
    "/later":
      'import "/slow"; const own = "whole"; export const read = () => own; export const again = new Promise((r) => globalThis.laterT7326.push(r)).then(() => import("/later")).then((m) => m.read());',
    "/slow": "export {};",
    "/router":
      'import "/handler"; import "/page"; const listed = "whole"; export function getRouter() { return listed; }',
    "/page": "export {};",
  };
  const run = async (guarded: boolean) => {
    let go = () => {};
    let reached = false;
    const page = new Promise<void>((r) => {
      go = r;
    });
    const begun: (() => void)[] = [];
    vi.stubGlobal("laterT7326", begun);
    let slow: Promise<void> | undefined;
    let slowly = false;
    const runner = new ModuleRunner(
      {
        hmr: { logger: false },
        sourcemapInterceptor: false,
        transport: {
          connect: () => {},
          async invoke({ data }: { data: { name: string; data: [string] } }) {
            if (data.name === "getBuiltins") return { result: [] };
            const [url] = data.data;
            if (url === "/slow") {
              slowly = slow !== undefined;
              await slow;
            }
            if (url === "/page") {
              reached = true;
              await page;
            }
            const code = (await moduleRunnerTransform(files[url], null, url, files[url])).code;
            return { result: { code, file: url, id: url, url, invalidate: false } };
          },
        },
      },
      new ESModulesEvaluator(),
    );
    if (guarded) listPerRound({ environments: { ssr: { hot: { send: () => {} }, runner } } });
    // A module that waits, while it loads, for an import of itself: a true circle, never a wait.
    await runner.import("/circle");
    // It loads again when what it began the first time goes on.
    const { again } = await runner.import("/later");
    let end = () => {};
    slow = new Promise<void>((r) => {
      end = r;
    });
    for (const url of ["/later", "/slow"])
      runner.evaluatedModules.invalidateModule(runner.evaluatedModules.getModuleById(url));
    const next = runner.import("/later");
    await vi.waitFor(() => expect(slowly).toBe(true));
    begun[0]?.();
    const late = again.catch((e: Error) => e.message);
    await Promise.race([late, new Promise((r) => setTimeout(r, 200))]);
    end();
    await next;
    expect(await late).toMatch(guarded ? "whole" : /read is not a function/);
    vi.unstubAllGlobals();
    // The router is loading, and has loaded the handler on its way.
    const router = runner.import("/router");
    await vi.waitFor(() => expect(reached).toBe(true));
    const answer = (await runner.import("/handler")).answer().catch((e: Error) => e.message);
    await Promise.race([answer, new Promise((r) => setTimeout(r, 200))]);
    go();
    await router;
    return answer;
  };
  expect(await run(true)).toBe("whole");
  // Without it Vite still hands out the half: when this fails, Vite has its own fix.
  expect(await run(false)).toMatch(/Cannot access 'listed' before initialization/);
});

test("a module changed while it loads is new for the next request (T4840)", async () => {
  const { createRequire } = await import("node:module");
  const studio = createRequire(new URL("../../../apps/studio/package.json", import.meta.url));
  const { ESModulesEvaluator, ModuleRunner } = await import(studio.resolve("vite/module-runner"));
  const { moduleRunnerTransform } = await import(studio.resolve("vite"));
  const files: Record<string, string> = {
    "/page": 'import "/slow"; export const text = "old";',
    "/slow": "export {};",
  };
  let compiled = false;
  let go = () => {};
  const slow = new Promise<void>((r) => {
    go = r;
  });
  const runner = new ModuleRunner(
    {
      hmr: { logger: false },
      sourcemapInterceptor: false,
      transport: {
        connect: () => {},
        async invoke({ data }: { data: { name: string; data: [string] } }) {
          if (data.name === "getBuiltins") return { result: [] };
          const [url] = data.data;
          if (url === "/slow") await slow;
          const invalidate = url === "/page" && !compiled;
          if (url === "/page") compiled = true;
          const code = (await moduleRunnerTransform(files[url], null, url, files[url])).code;
          return { result: { code, file: url, id: url, url, invalidate } };
        },
      },
    },
    new ESModulesEvaluator(),
  );
  listPerRound({ environments: { ssr: { hot: { send: () => {} }, runner } } });
  const first = runner.import("/page");
  await vi.waitFor(() =>
    expect(runner.evaluatedModules.getModuleByUrl("/page")?.promise).toBeTruthy(),
  );
  files["/page"] = 'import "/slow"; export const text = "new";';
  compiled = false;
  const second = runner.import("/page");
  await vi.waitFor(() => expect(compiled).toBe(true));
  go();
  await Promise.all([first, second]);
  await new Promise(setImmediate);
  await new Promise(setImmediate);
  expect((await runner.import("/page")).text).toBe("new");
});

test.each(["create", "delete"] as const)(
  "a route's %s drops both compiled copies without sending a browser update (T7095)",
  (type) => {
    const file = "/app/src/routes/index.tsx";
    const environment = (name: "client" | "ssr") => {
      const module = { id: file };
      return {
        name,
        module,
        moduleGraph: {
          getModulesByFile: (path: string) => new Set(path === file ? [module] : []),
          invalidateModule: vi.fn(),
        },
      };
    };
    const studio = smithableEditor({ holdUpdates: true });
    const client = environment("client");
    const ssr = environment("ssr");
    const update = { file, type };
    expect(studio.hotUpdate.call({ environment: client }, update)).toEqual([]);
    expect(studio.hotUpdate.call({ environment: ssr }, update)).toBeUndefined();
    expect(client.moduleGraph.invalidateModule).toHaveBeenCalledExactlyOnceWith(client.module);
    expect(ssr.moduleGraph.invalidateModule).toHaveBeenCalledExactlyOnceWith(ssr.module);
  },
);

test("a compiled file written without the watcher's word is taken in again at settled (T2369)", async () => {
  const { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const app = mkdtempSync(join(tmpdir(), "smithable-unseen-"));
  mkdirSync(join(app, "src/routes"), { recursive: true });
  const page = join(app, "src/routes/index.tsx");
  writeFileSync(page, '<Hero layout="cover" />\n');
  const cwd = vi.spyOn(process, "cwd").mockReturnValue(app);
  try {
    const invalidated: string[] = [];
    const cleared: string[] = [];
    const routes = new Map<string, (req: unknown, res: { end(body: string): void }) => unknown>();
    const watching: ((file: string) => void)[] = [];
    const environment = (name: string, server: boolean) => ({
      config: { consumer: server ? "server" : "client" },
      ...(server ? { runner: { evaluatedModules: { clear: () => void cleared.push(name) } } } : {}),
      hot: { send: () => undefined },
      moduleGraph: {
        getModulesByFile: (file: string) => new Set([`${name}:${file}`]),
        invalidateModule: (module: unknown) => void invalidated.push(String(module)),
        invalidateAll: () => void invalidated.push(`${name}:all`),
      },
    });
    const server = {
      watcher: {
        // A write to a file that is there is one word of the watcher's: "change".
        on: (event: string, listener: (file: string) => void) => {
          if (event === "change") watching.push(listener);
        },
      },
      middlewares: {
        use: (path: unknown, handler: unknown) => {
          if (typeof path === "string") routes.set(path, handler as never);
        },
      },
      environments: { client: environment("client", false), ssr: environment("ssr", true) },
    };
    const plugin = smithableEditor({ holdUpdates: true });
    plugin.configureServer(server as never);
    const settled = () =>
      routes.get("/__smithable/settled")?.({}, { end: () => undefined }) as Promise<void>;
    await settled();
    invalidated.length = 0;
    cleared.length = 0;
    plugin.load(`${page}?tsr-split=component`);
    // Nothing written: nothing is dropped (one stat per loaded file).
    await settled();
    expect(invalidated).toEqual([]);
    // Written, and the watcher said so: Vite takes it in, settled leaves it. Vite tells the
    // browser's side first, then the server's.
    const taken = () => {
      for (const name of ["client", "ssr"] as const)
        plugin.hotUpdate.call(
          { environment: { name, config: server.environments[name].config } },
          { file: page.replaceAll("\\", "/") },
        );
    };
    writeFileSync(page, '<Hero layout="plain" />\n');
    utimesSync(page, new Date(), new Date(Date.now() + 5000));
    for (const listener of watching) listener(page);
    taken();
    await settled();
    expect(invalidated).toEqual([]);
    // Said by the watcher, while Vite still waits for a plugin and so keeps its copies (T5297):
    // settled waits for it.
    plugin.load(page);
    writeFileSync(page, '<Hero layout="cover" />\n');
    utimesSync(page, new Date(), new Date(Date.now() + 6000));
    for (const listener of watching) listener(page);
    const answered = vi.fn();
    const waiting = settled().then(answered);
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(answered).not.toHaveBeenCalled();
    taken();
    await waiting;
    expect(invalidated).toEqual([]);
    // Two writes close together: the first one taken in does not end the wait for the second.
    plugin.load(page);
    for (const second of [7000, 8000]) {
      writeFileSync(page, `<Hero layout="${second}" />\n`);
      utimesSync(page, new Date(), new Date(Date.now() + second));
      for (const listener of watching) listener(page);
    }
    const both = vi.fn();
    const second = settled().then(both);
    taken();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(both).not.toHaveBeenCalled();
    taken();
    await second;
    expect(invalidated).toEqual([]);
    // Vite takes longer than settled waits: the copies are dropped here, once.
    plugin.load(page);
    writeFileSync(page, '<Hero layout="banner" />\n');
    utimesSync(page, new Date(), new Date(Date.now() + 9000));
    for (const listener of watching) listener(page);
    await settled();
    expect(invalidated).toEqual([`client:${page.replaceAll("\\", "/")}`, "ssr:all"]);
    await settled();
    expect(invalidated).toHaveLength(2);
    invalidated.length = 0;
    cleared.length = 0;
    // Its late answer to that write is not taken for the answer to the next one.
    plugin.load(page);
    writeFileSync(page, '<Hero layout="tall" />\n');
    utimesSync(page, new Date(), new Date(Date.now() + 9500));
    for (const listener of watching) listener(page);
    const next = vi.fn();
    const late = settled().then(next);
    taken();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(next).not.toHaveBeenCalled();
    taken();
    await late;
    expect(invalidated).toEqual([]);
    // Loaded again, then written with no word from the watcher, and a variant loaded after the
    // write (the server's): the first load's stamp stays, so the browser's module and the server
    // side are dropped, once.
    plugin.load(page);
    writeFileSync(page, '<Hero layout="split" />\n');
    utimesSync(page, new Date(), new Date(Date.now() + 10000));
    plugin.load(`${page}?tsr-split=component`);
    await settled();
    expect(invalidated).toEqual([`client:${page.replaceAll("\\", "/")}`, "ssr:all"]);
    expect(cleared).toEqual(["ssr"]);
    await settled();
    expect(invalidated).toHaveLength(2);
  } finally {
    cwd.mockRestore();
    rmSync(app, { recursive: true, force: true });
  }
});

test("a picture from the preview runs nothing and is read only as its type", () => {
  const headers = (url: string) => {
    const set: Record<string, string> = {};
    picturesSandboxed(
      { url, headers: {} },
      {
        statusCode: 200,
        setHeader: (name, value) => {
          set[name] = value;
        },
        end: () => {},
      },
      () => {},
    );
    return set;
  };
  const paths = [
    "/images/logo.svg",
    "/media/m_1/w400.webp",
    "/uploads/a.png",
    "/x.svg?v=1",
    "/%69mages/logo.png",
    "/media%2Fflower.png",
    "/x.sv%67",
    "/bad%",
  ];
  for (const url of paths) {
    expect(headers(url)["Content-Security-Policy"], url).toMatch(/^sandbox;/);
    expect(headers(url)["X-Content-Type-Options"]).toBe("nosniff");
  }
  expect(headers("/")).toEqual({});
  expect(headers("/orders?next=/a.svg")).toEqual({});

  const server = kitSources["server.mjs"] ?? "";
  const policy = server.slice(
    server.indexOf("function picturePath("),
    server.indexOf("\n}\n", server.indexOf("function picturePath(")) + 2,
  );
  expect(server).toContain("response.ok && picturePath(");
  const picturePath = new Function(`${policy}\nreturn picturePath;`)();
  for (const url of paths)
    expect(picturePath(new URL(url, "https://app.test").pathname), url).toBe(true);
  expect(picturePath("/orders")).toBe(false);
});

test("asked for the look generation after a save the watcher has not seen, the preview drops its stale CSS first (T3026)", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const app = mkdtempSync(join(tmpdir(), "smithable-look-generation-"));
  mkdirSync(join(app, "src"));
  const css = join(app, "src/styles.css");
  writeFileSync(css, ":root { --primary: red; }\n");
  const cwd = vi.spyOn(process, "cwd").mockReturnValue(app);
  try {
    const editor = smithableEditor({
      look: {
        project: "run-1",
        parentOrigins: ["http://localhost:8400"],
        previewOrigin: "http://localhost:8401",
      },
    }) as unknown as {
      configureServer(server: unknown): void;
      transform(code: string, id: string): string | undefined;
    };
    const invalidated: unknown[] = [];
    const plain: ((req: unknown, res: unknown, next: () => void) => void)[] = [];
    editor.configureServer({
      watcher: { on: () => undefined },
      middlewares: {
        use: (path: unknown) => {
          if (typeof path === "function") plain.push(path as never);
        },
      },
      environments: {
        client: {
          moduleGraph: {
            getModulesByFile: (file: string) => (file === css ? new Set(["styles"]) : undefined),
            invalidateModule: (module: unknown) => void invalidated.push(module),
          },
        },
      },
    });
    const generation = () => {
      let passed = 0;
      const res = { setHeader: () => undefined };
      for (const handler of plain)
        handler({ url: "/__smithable/look/generation", headers: {} }, res, () => {
          passed++;
        });
      return passed === plain.length;
    };
    const stamp = () =>
      /--sm-look-generation: "([^"]+)"/.exec(editor.transform("", `${css}`) ?? "")?.[1];
    // Nothing compiled yet: nothing to drop.
    expect(generation()).toBe(true);
    expect(invalidated).toEqual([]);
    const first = stamp();
    expect(generation()).toBe(true);
    expect(invalidated).toEqual([]);
    // The Lab saved a theme; the watcher has not told the server yet.
    writeFileSync(css, ":root { --primary: blue; }\n");
    expect(generation()).toBe(true);
    expect(invalidated).toEqual(["styles"]);
    // Compiled again, the CSS carries the new generation, and nothing more is dropped.
    expect(stamp()).not.toBe(first);
    expect(generation()).toBe(true);
    expect(invalidated).toEqual(["styles"]);
  } finally {
    cwd.mockRestore();
    rmSync(app, { recursive: true, force: true });
  }
});

test("overlapping loads of the styles stamp none current, in whichever order they finish (T3026)", () => {
  const open = ["boot:old", "boot:new"];
  expect(styleStamp(open, () => "boot:now")).toBe("overlap");
  expect(styleStamp(open, () => "boot:now")).toBe("overlap");
  expect(styleStamp([], () => "boot:now")).toBe("boot:now");
});

test("a proposed style rule is shown in its own sheet, says what it reaches, and leaves no trace on discard (T3060)", () => {
  const { send, head, posted } = page();
  const before = head.length;
  send({
    type: "smithable:style-css",
    css: '[data-kit="card"] {\n  border-radius: 1rem;\n}\n',
    selector: '[data-kit="card"]',
  });
  const sheet = head.find((e) => e.id === "sm-style-rule");
  expect(sheet?.textContent).toContain("border-radius: 1rem");
  // The theme's sheet is not touched: a tried theme and a proposed rule are apart.
  expect(head.find((e) => e.id === "sm-theme")).toBeUndefined();
  expect(posted.at(-1)).toMatchObject({ type: "style-matched", count: 0, path: "/" });
  // Discard: the sheet is gone, the head as it was.
  send({ type: "smithable:style-css", css: "" });
  expect(head.find((e) => e.id === "sm-style-rule")).toBeUndefined();
  expect(head.length).toBe(before);
  // Only Studio may show one.
  send({ type: "smithable:style-css", css: "a{}", selector: "a" }, "https://evil.example");
  expect(head.find((e) => e.id === "sm-style-rule")).toBeUndefined();
});

test("the frame accepts only scoped background choices from its trusted parent", () => {
  const { send, backgrounds, dispatched, head, sections, posted } = page();
  const place = "pages.home.hero";
  sections.push(place);
  const horizon = { type: "smithable:section-background", place, field: "shapes-horizon" };
  send(horizon, "https://example.com");
  send(horizon, "http://localhost:5173", {});
  send({ ...horizon, place: "pages.home.*" });
  send({ ...horizon, field: "url(example.com)" });
  expect(backgrounds.size).toBe(0);
  expect(dispatched).toEqual([]);
  send(horizon);
  expect(backgrounds.get(place)).toEqual({ field: "shapes-horizon" });
  expect(dispatched).toEqual(["section-background"]);
  expect(posted.at(-1)).toMatchObject({ type: "background-seen", place });
  expect(head.find(({ id }) => id === "sm-hero-shapes")?.textContent).toContain("shapes-horizon");
  send({ type: "smithable:section-background", place });
  expect(backgrounds.size).toBe(0);
  expect(head.some(({ id }) => id === "sm-theme" || id === "sm-style-rule")).toBe(false);
});
