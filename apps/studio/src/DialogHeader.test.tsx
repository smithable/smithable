import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { BadgeOverlay } from "./AiBadge";
import { ContentLab } from "./builder/ContentLab";
import { TroubleshootDialog } from "./Troubleshoot";
import { DialogHeader } from "./ui";

vi.mock("./logs", () => ({ useLogs: () => [] }));

const none = () => {};

// The closing rule (H581): a window has its × at the top right, named for the window, kept in view while the
// contents scroll; Escape closes through the dialog's own cancel and is the browser's.
const closeButton = (markup: string, name: string) =>
  new RegExp(
    `<header[^>]*sticky top-0[^>]*>.*<button[^>]*aria-label="${name}"[^>]*>.*×.*</header>`,
  ).test(markup);

test("a native dialog's header keeps its × in view and names the window", () => {
  const markup = renderToStaticMarkup(
    <DialogHeader title="Content lab" closeLabel="Close content lab" onClose={none} />,
  );
  expect(closeButton(markup, "Close content lab")).toBe(true);
  expect(markup).toContain('type="button"');
  expect(markup).toContain("<h2");
  const busy = renderToStaticMarkup(
    <DialogHeader title="Saving" closeLabel="Close saving" onClose={none} disabled />,
  );
  expect(busy).toContain("disabled");
});

test.each([
  [
    "What went wrong",
    "Close troubleshooting",
    <TroubleshootDialog key="t" error="x" canUndo onUndo={none} onClose={none} />,
  ],
  ["Content lab", "Close content lab", <ContentLab key="c" version={{}} onClose={none} />],
])("%s has a top × named %s beside its text actions", (title, name, element) => {
  const markup = renderToStaticMarkup(element);
  expect(closeButton(markup, name)).toBe(true);
  expect(markup).toContain(title);
});

test("the badge explanation has a top × and keeps its text Close", () => {
  const markup = renderToStaticMarkup(<BadgeOverlay onClose={none} />);
  expect(markup).toMatch(/<header[^>]*sticky top-0/);
  expect(markup).toContain('aria-label="Close ');
  expect(markup).toContain("×");
});
