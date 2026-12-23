import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { GitHubNote } from "./Feedback";

test("it says before the link opens that GitHub gets the text then, not at Submit (T4908)", () => {
  const said = (mail?: boolean) =>
    renderToStaticMarkup(<GitHubNote mail={mail} />).replace(/\s+/g, " ");
  expect(said()).toContain(
    "Opening it already sends GitHub that text, before you submit the issue there. Once you submit it, anyone can read it.",
  );
  expect(said()).not.toContain("by mail");
  expect(said(true)).toContain("You can send it by mail instead.");
});
