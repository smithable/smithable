import { afterEach, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  createRouter: () => ({ state: { location: { pathname: "/" } }, subscribe: vi.fn() }),
  parseSearchWith: vi.fn(),
}));
// kit/focus.ts has hooks beside the condition the router takes from it.
vi.mock("react", () => ({ useEffect: vi.fn(), useRef: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createIsomorphicFn: () => ({ server: () => Object.assign(vi.fn(), { client: () => vi.fn() }) }),
}));
vi.mock("../templates/src/kit/AppShell", () => ({ Loading: null }));
vi.mock("../templates/src/kit/listed.server", () => ({ listedTree: vi.fn() }));
vi.mock("../templates/src/kit/params", () => ({ asTyped: vi.fn() }));
vi.mock("./routeTree.gen", () => ({ routeTree: {} }));

const path: string = "../templates/src/router.tsx";
const { getRouter } = await import(path);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("focuses a replacement page, keeps menu focus and ignores filter changes", () => {
  const heading = { focus: vi.fn(), textContent: "Customers" };
  // The page's region (kit/announce.ts), filled a moment after it is told.
  const status = { textContent: "" };
  const body = {};
  let framedElsewhere = false;
  vi.useFakeTimers();
  const doc = {
    hasFocus: () => !framedElsewhere,
    body,
    activeElement: body as object,
    addEventListener: vi.fn(),
    querySelector: () => heading,
    querySelectorAll: () => [],
    getElementById: (id: string) => (id === "announcer" ? status : null),
  };
  vi.stubGlobal("document", doc);
  const router = getRouter();
  const rendered = router.subscribe.mock.calls.find(
    ([event]: string[]) => event === "onRendered",
  )[1];
  const show = (pathname: string, search = "") => rendered({ toLocation: { pathname, search } });
  show("/");
  expect(heading.focus).not.toHaveBeenCalled();
  status.textContent = "Earlier";
  show("/customers");
  expect(status.textContent).toBe("");
  expect(heading.focus).toHaveBeenCalledTimes(1);
  show("/customers", "?q=a");
  expect(heading.focus).toHaveBeenCalledTimes(1);
  doc.activeElement = {};
  heading.textContent = "Orders";
  show("/orders");
  expect(heading.focus).toHaveBeenCalledTimes(1);
  vi.runAllTimers();
  expect(status.textContent).toBe("Orders");
  // A framed app the person is not in (Studio's preview): say where it went, take no keyboard.
  doc.activeElement = body;
  framedElsewhere = true;
  heading.textContent = "Invoices";
  show("/invoices");
  expect(heading.focus).toHaveBeenCalledTimes(1);
  vi.runAllTimers();
  expect(status.textContent).toBe("Invoices");
});

/** A page with one link to a part of it, and the way to press that link and to show a page. */
function linkedPage(options: { tabIndex?: number; found?: boolean } = {}) {
  const part = { tabIndex: options.tabIndex ?? -1, scrollIntoView: vi.fn(), focus: vi.fn() };
  const heading = { focus: vi.fn(), textContent: "Guide" };
  const status = { textContent: "" };
  const body = {};
  const doc = {
    title: "Guide - App",
    hasFocus: () => true,
    body,
    activeElement: body as object,
    addEventListener: vi.fn(),
    querySelector: (selector: string) => (selector === "h1" ? heading : null),
    querySelectorAll: () => [],
    getElementById: (id: string) =>
      id === "announcer" ? status : options.found === false ? null : part,
  };
  vi.useFakeTimers();
  vi.stubGlobal("document", doc);
  const router = getRouter();
  const rendered = router.subscribe.mock.calls.find(
    ([event]: string[]) => event === "onRendered",
  )[1];
  const clicked = doc.addEventListener.mock.calls.find(([event]) => event === "click")?.[1];
  const link = { hash: "#more%20help" };
  return {
    doc,
    part,
    heading,
    status,
    link,
    press: (keys: object = {}) => clicked({ button: 0, target: { closest: () => link }, ...keys }),
    show: (pathname: string, hash = "more help") => rendered({ toLocation: { pathname, hash } }),
  };
}

it("moves to the part a pressed link names, and only for that press", () => {
  const page = linkedPage();
  page.doc.activeElement = page.link;
  page.press();
  page.show("/");
  expect(page.part.scrollIntoView).toHaveBeenCalledTimes(1);
  expect(page.part.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(page.part.tabIndex).toBe(-1);
  // Shown again with no new press (a page loading its data again).
  page.show("/");
  expect(page.part.focus).toHaveBeenCalledTimes(1);
});

it("gives a part that cannot take the focus a way to, and leaves one that can as it is", () => {
  for (const [before, after] of [
    [-2, -1],
    [0, 0],
  ]) {
    const page = linkedPage({ tabIndex: before });
    page.press();
    page.show("/");
    expect(page.part.tabIndex).toBe(after);
  }
});

it("leaves alone someone who has gone on to something else", () => {
  const page = linkedPage();
  page.press();
  page.doc.activeElement = {};
  page.show("/other");
  expect(page.part.focus).not.toHaveBeenCalled();
  vi.runAllTimers();
  expect(page.status.textContent).toBe("");
});

it("treats a link opened elsewhere, or one the address did not follow, as no press", () => {
  for (const keys of [
    { button: 1 },
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
  ]) {
    const page = linkedPage();
    page.press(keys);
    page.show("/");
    expect(page.part.focus).not.toHaveBeenCalled();
  }
  const page = linkedPage();
  page.press();
  page.show("/other", "");
  expect(page.part.focus).not.toHaveBeenCalled();
  expect(page.heading.focus).toHaveBeenCalledTimes(1);
});

it("goes to the heading when the named part is not there", () => {
  const page = linkedPage({ found: false });
  page.press();
  page.show("/other");
  expect(page.heading.focus).toHaveBeenCalledTimes(1);
});

it("tells the page's title when the heading has no words", () => {
  const page = linkedPage();
  page.heading.textContent = "";
  page.doc.activeElement = {};
  page.show("/other", "");
  vi.runAllTimers();
  expect(page.status.textContent).toBe("Guide - App");
});

it("focuses the main region of a page without a heading, with no ring, and names the page", () => {
  const main = {
    tabIndex: 0,
    style: { outline: "" },
    onblur: undefined as (() => void) | undefined,
    focus: vi.fn(),
  };
  const status = { textContent: "Earlier" };
  const body = {};
  const doc = {
    title: "Pay - App",
    hasFocus: () => true,
    body,
    activeElement: body as object,
    addEventListener: vi.fn(),
    querySelector: (selector: string) => (selector === "main" ? main : null),
    querySelectorAll: () => [],
    getElementById: (id: string) => (id === "announcer" ? status : null),
  };
  vi.useFakeTimers();
  vi.stubGlobal("document", doc);
  const router = getRouter();
  const rendered = router.subscribe.mock.calls.find(
    ([event]: string[]) => event === "onRendered",
  )[1];
  rendered({ toLocation: { pathname: "/pay" } });
  expect(main.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(main.tabIndex).toBe(-1);
  expect(main.style.outline).toBe("none");
  vi.runAllTimers();
  expect(status.textContent).toBe("Pay - App");
  // Another window takes over: the region stays the focused part, still with no ring.
  doc.activeElement = main;
  main.onblur?.();
  expect(main.style.outline).toBe("none");
  // The person moves on: the region is as it was.
  doc.activeElement = body;
  main.onblur?.();
  expect(main.style.outline).toBe("");
});

it("scrolls to the part a pressed link names, taking the keyboard only where the person is", () => {
  const part = { tabIndex: -1, scrollIntoView: vi.fn(), focus: vi.fn() };
  const link = { hash: "#part" };
  const body = {};
  let framedElsewhere = true;
  const doc = {
    hasFocus: () => !framedElsewhere,
    body,
    activeElement: body,
    addEventListener: vi.fn(),
    querySelector: () => null,
    getElementById: (id: string) => (id === "part" ? part : null),
  };
  vi.stubGlobal("document", doc);
  const router = getRouter();
  const rendered = router.subscribe.mock.calls.find(
    ([event]: string[]) => event === "onRendered",
  )[1];
  const click = doc.addEventListener.mock.calls[0]?.[1];
  const press = () => {
    click({ target: { closest: () => link }, button: 0 });
    rendered({ toLocation: { pathname: "/", hash: "part" } });
  };
  press();
  expect(part.scrollIntoView).toHaveBeenCalledTimes(1);
  expect(part.focus).not.toHaveBeenCalled();
  framedElsewhere = false;
  press();
  expect(part.focus).toHaveBeenCalledTimes(1);
});
