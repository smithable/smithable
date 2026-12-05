import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { CodeModeContext } from "../code-jump";
import { SummaryTab } from "./SummaryTab";

// Code mode off, as it starts (T2072): the summary offers no Code; on, the choice is there.
const summary = (codeMode: boolean) =>
  renderToStaticMarkup(
    createElement(
      CodeModeContext.Provider,
      { value: codeMode },
      createElement(SummaryTab, { sections: [], onOpen: () => {} }),
    ),
  );

test("without Code mode the summary offers no Code, with it the choice is there", () => {
  expect(summary(false)).not.toContain("Open links in Code");
  expect(summary(false)).not.toContain("No code");
  expect(summary(true)).toContain("Open links in Code");
});
