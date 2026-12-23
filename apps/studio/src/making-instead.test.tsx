import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { Making } from "./Making";

// The words box reads a browser store, which a server render has none of.
vi.mock("./builder/Ask", () => ({ Ask: () => null }));

test("the building page says why a starter is made instead of the description's app", () => {
  const instead =
    "Your description could not be used this time: the AI allowance is used up. The booking starter is made instead.";
  const markup = renderToStaticMarkup(
    <Making
      making={{
        description: "A salon",
        stage: "building",
        since: new Date().toISOString(),
        instead,
      }}
      project={{ plugins: [], ownThemes: [] } as never}
      onWhichAi={() => {}}
      sharedDraft={{ current: undefined }}
      draftKey="test"
    />,
  );
  expect(markup).toContain("The booking starter is made instead.");
});
