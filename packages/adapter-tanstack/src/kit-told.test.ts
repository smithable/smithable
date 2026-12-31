import { afterEach, expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

// What changes without the focus moving is told in one region of the page (kit/announce.ts).
const path: string = "../templates/src/kit/announce.ts";
const { announce, ANNOUNCER } = (await import(path)) as {
  announce(text: string): void;
  ANNOUNCER: string;
};

type Region = { textContent: string };
/** A page with its region, and the open dialogs a test gives it. */
function page(dialogs: unknown[] = []) {
  const region: Region = { textContent: "before" };
  vi.stubGlobal("document", {
    querySelectorAll: () => dialogs,
    getElementById: (id: string) => (id === ANNOUNCER ? region : null),
    createElement: () => ({ textContent: "", setAttribute() {}, className: "" }),
  });
  return region;
}

/** An open dialog: the region appended to it is the one found in it. */
const dialog = (added: Region[]) => ({
  querySelector: () => added[0] ?? null,
  append: (made: Region) => added.push(made),
  addEventListener() {},
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the region is emptied and then filled, so the same words twice are told twice", () => {
  vi.useFakeTimers();
  const region = page();
  announce("Sent");
  expect(region.textContent).toBe("");
  vi.runAllTimers();
  expect(region.textContent).toBe("Sent");
});

test("under an open dialog the words go into the dialog", () => {
  vi.useFakeTimers();
  const added: Region[] = [];
  const region = page([dialog(added)]);
  announce("Sent");
  vi.runAllTimers();
  expect([added.map((r) => r.textContent), region.textContent]).toEqual([["Sent"], "before"]);
});

test("words go where the reader is when they are told: a dialog closed or opened meanwhile", () => {
  vi.useFakeTimers();
  const added: Region[] = [];
  const dialogs: unknown[] = [dialog(added)];
  const region = page(dialogs);
  announce("Saved");
  dialogs.length = 0;
  vi.runAllTimers();
  expect(region.textContent).toBe("Saved");
  announce("Sent");
  dialogs.push(dialog(added));
  vi.runAllTimers();
  expect(added[0]?.textContent).toBe("Sent");
});

test("texts told close together are told together, none over another", () => {
  vi.useFakeTimers();
  const region = page();
  announce("Bookings");
  announce("Looking for free times…");
  announce("Bookings");
  vi.runAllTimers();
  expect(region.textContent).toBe("Looking for free times…. Bookings");
  announce("2 free times");
  vi.runAllTimers();
  expect(region.textContent).toBe("2 free times");
});

test("sizes follow the browser's text, the waiting page holds still and Yes and No are big enough", () => {
  expect(TEMPLATES["src/kit/AppShell.tsx"]).toContain("animate-pulse motion-reduce:animate-none");
  for (const file of ["src/kit/AppShell.tsx", "src/components/ui/table.tsx"])
    expect(TEMPLATES[file], file).not.toMatch(/text-\[\d+px\]/);
  expect(TEMPLATES["src/kit/Live.tsx"]?.match(/min-h-6 min-w-8 underline/g)).toHaveLength(2);
});

test("a landing page's open page is underlined, over a field too, and its main takes the skip", () => {
  const landing = TEMPLATES["src/kit/LandingLayout.tsx"] ?? "";
  expect(landing).toContain('className: onField ? "underline" : "text-primary-text underline",');
  expect(landing).toContain("<main id={MAIN} tabIndex={-1}");
});

test("headings skip no level, names are not cut at one line and a tip can be closed", () => {
  const { "src/kit/AppShell.tsx": shell = "" } = TEMPLATES;
  for (const kind of ["Features", "Pricing", "RecordCards"])
    expect(TEMPLATES[`src/kit/Landing${kind}.tsx`], kind).toContain(
      'const Under = title ? "h3" : "h2";',
    );
  expect(shell).not.toContain("title={shell.appName}");
  expect(shell).not.toContain("title={viewer.email}");
  expect(shell).toContain("scroll-mt-[100dvh]");
  const filters = TEMPLATES["src/kit/Filters.tsx"] ?? "";
  expect(filters).toContain('event.key === "Escape" && icon.matches(":hover, :focus-within")');
  expect(filters).not.toContain("pointer-events-none absolute top-full");
});
