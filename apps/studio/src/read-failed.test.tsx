// A read that failed says so, with a way to try again (T5156): an opened change, and the project's
// first read.
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { type ChangeDetail, StudioRequestError } from "./api";
import { ChangeInFiles, ChangeInWords } from "./OpenedChange";
import { Opening, ReadFailed, settled } from "./ReadFailed";

const none = () => {};
const NOTHING = "Nothing the summary says changed";
const NO_FILE = "No file a person edits changed.";

test("a failed read keeps the server's words, and none of the browser's", async () => {
  expect(await settled(Promise.resolve([]))).toEqual({ got: [] });
  expect(await settled(Promise.reject(new StudioRequestError("Not now.", 500)))).toEqual({
    failed: "Not now.",
  });
  expect(await settled(Promise.reject(new TypeError("Failed to fetch")))).toEqual({ failed: "" });
});

test("an opened change that could not be read is not said to have changed nothing", () => {
  const files = (read?: Parameters<typeof ChangeInFiles>[0]["read"]) =>
    renderToStaticMarkup(<ChangeInFiles read={read} all={false} onAll={none} again={none} />);
  const words = (read?: Parameters<typeof ChangeInWords>[0]["read"]) =>
    renderToStaticMarkup(<ChangeInWords read={read} again={none} />);
  for (const html of [words({ failed: "Not now." }), files({ failed: "Not now." })]) {
    expect(html).toContain("This change could not be read. Not now.");
    expect(html).toContain("Try again");
    expect(html).not.toContain(NOTHING);
    expect(html).not.toContain(NO_FILE);
  }
  // Still being read, and read with nothing in it, are as before.
  const empty: ChangeDetail = { patch: "", generated: 0, before: {}, after: {} };
  expect(words()).toContain("Reading the change…");
  expect(files()).toContain("Reading the change…");
  expect(words({ got: [] })).toContain(NOTHING);
  expect(files({ got: empty })).toContain(NO_FILE);
  expect(files({ got: { ...empty, generated: 2 } })).toContain("and 2 generated files");
});

test("the project's first read says that it failed, instead of opening for ever", () => {
  const opening = (unread?: string) =>
    renderToStaticMarkup(<Opening unread={unread} again={none} />);
  expect(opening()).toContain("Opening the project…");
  for (const unread of ["", "The workspace did not start."]) {
    expect(opening(unread)).toContain(`The project could not be read. ${unread}`);
    expect(opening(unread)).toContain("Try again");
    expect(opening(unread)).not.toContain("Opening the project…");
  }
});

test("Try again asks again", () => {
  const again = vi.fn();
  const { children } = ReadFailed({ what: "It", why: "", again }).props;
  children[1].props.onClick();
  expect(again).toHaveBeenCalledOnce();
});
