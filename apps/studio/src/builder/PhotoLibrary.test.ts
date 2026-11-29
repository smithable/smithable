import { expect, test } from "vitest";
import { canTakeFocus, inertAround, placeName, returnFocus, tileStep } from "./PhotoLibrary";

test("the arrow keys move between the library's tiles and stop at its edges", () => {
  // Seven tiles in rows of three.
  expect(tileStep("ArrowRight", 0, 7, 3)).toBe(1);
  expect(tileStep("ArrowLeft", 0, 7, 3)).toBe(0);
  expect(tileStep("ArrowDown", 1, 7, 3)).toBe(4);
  expect(tileStep("ArrowDown", 4, 7, 3)).toBe(4);
  expect(tileStep("ArrowUp", 4, 7, 3)).toBe(1);
  expect(tileStep("ArrowRight", 6, 7, 3)).toBe(6);
  expect(tileStep("Enter", 2, 7, 3)).toBe(2);
});

test("a use is named by page, section and slot, a film as the video", () => {
  expect(placeName(["pages", "home", "hero", "image"])).toBe("the picture of hero on home");
  expect(placeName(["pages", "home", "hero", "image", "film"])).toBe("the video of hero on home");
  expect(placeName(["pages", "home", "gallery", "items", "1", "image"])).toBe(
    "picture 2 of gallery on home",
  );
});

test("the page behind the library is inert while it is open, and only what it made inert is freed (T1842)", () => {
  type Node = {
    inert: boolean;
    parentElement: Node | null;
    children: Node[];
    ownerDocument?: unknown;
  };
  const node = (parent: Node | null, inert = false): Node => {
    const made: Node = { inert, parentElement: parent, children: [] };
    parent?.children.push(made);
    return made;
  };
  const html = node(null);
  const body = node(html);
  const doc = { body };
  const studio = node(body);
  const toolbar = node(studio);
  const holder = node(studio);
  const overlay = node(holder);
  const beside = node(holder);
  const already = node(body, true);
  for (const n of [html, body, studio, toolbar, holder, overlay, beside, already])
    n.ownerDocument = doc;
  const undo = inertAround(overlay as unknown as Element);
  expect([toolbar.inert, beside.inert, already.inert, overlay.inert, studio.inert]).toEqual([
    true,
    true,
    true,
    false,
    false,
  ]);
  undo();
  expect([toolbar.inert, beside.inert, already.inert]).toEqual([false, false, true]);
});

test("focus goes back to the opener, else to Choose media once it is enabled again (T1842)", () => {
  const body = { focus: () => {} };
  const focused: string[] = [];
  const control = (name: string, disabled = false) => ({
    disabled,
    isConnected: true,
    focus: () => focused.push(name),
  });
  expect(canTakeFocus(body, body)).toBe(false);
  returnFocus(control("opener"), () => control("choose"), { body });
  expect(focused).toEqual(["opener"]);
  // Opened from a pointer click that focused nothing, and the button still disabled by the change.
  const choose = control("choose", true);
  const waits: (() => void)[] = [];
  const later = (again: () => void) => waits.push(again);
  const page = { body, activeElement: body as unknown };
  returnFocus(body, () => choose, page, later);
  expect(focused).toEqual(["opener"]);
  choose.disabled = false;
  waits.shift()?.();
  expect(focused).toEqual(["opener", "choose"]);
  // A disabled opener counts as gone too; no fallback, nothing is tried again.
  returnFocus(control("opener", true), () => undefined, { body }, later);
  expect(waits).toHaveLength(0);
  // A retry does not take focus from where the user moved it.
  const late = control("late", true);
  returnFocus(body, () => late, page, later);
  page.activeElement = control("elsewhere");
  late.disabled = false;
  waits.shift()?.();
  expect(focused).toEqual(["opener", "choose"]);
  // An opener whose focus() did not take falls back to Choose media.
  page.activeElement = body;
  returnFocus(control("hidden"), () => control("choose"), page);
  expect(focused).toEqual(["opener", "choose", "hidden", "choose"]);
});
