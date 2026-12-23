import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { GitHubNote } from "./Feedback";

test("it says before the link opens that GitHub gets the text then, not at Submit (T4908)", () => {
  const said = (mail?: boolean) =>
    renderToStaticMarkup(<GitHubNote mail={mail} />).replace(/\s+/g, " ");
  expect(said()).toContain(
    "GitHub gets it as soon as the issue opens, before you submit it there. Once you submit it, anyone can read it.",
  );
  expect(said()).not.toContain("by mail");
  expect(said(true)).toContain("You can send it by mail instead.");
});
