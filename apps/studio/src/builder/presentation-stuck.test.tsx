// The overlay's last part always has a way on (T5409): Show me the app once the preview runs, and
// Studio without it when the preview did not come after its tries.
import type { Part } from "@smithable/index";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Assumption } from "../api";
import { Presentation } from "./Presentation";

const parts = [{ part: "app", text: "This is your app." }] as unknown as Part[];
const last = (preview: { runs?: boolean; stuck?: boolean }, questions: Assumption[] = []) =>
  renderToStaticMarkup(
    <Presentation
      parts={parts}
      going
      last
      overlay
      runsAt={undefined}
      previewRuns={preview.runs ?? false}
      previewStuck={preview.stuck ?? false}
      onNext={() => {}}
      onSkip={() => {}}
      questions={() => questions}
      settled={new Map()}
      onKeep={() => {}}
      onAnswer={() => {}}
    />,
  );

test("while the preview is still tried, the last part waits for it", () => {
  const html = last({});
  expect(html).toContain("A moment, the app is still being made.");
  expect(html).not.toContain("Go on to Studio");
});

test("a preview that did not come is said, with a way on to Studio", () => {
  const html = last({ stuck: true });
  expect(html).toContain("its preview has not started");
  expect(html).toContain("Go on to Studio");
  expect(html).not.toContain("still being made");
});

test("a preview that came after all has Show me the app", () => {
  const html = last({ runs: true, stuck: true });
  expect(html).toContain("Show me the app");
  expect(html).not.toContain("Go on to Studio");
});

test("an open question is answered before the way on", () => {
  const open = {
    part: "app",
    question: "Is it set up?",
    chosen: "No.",
    options: [],
  } as Assumption;
  const html = last({ stuck: true }, [open]);
  expect(html).toContain("Is it set up?");
  expect(html).not.toContain("Go on to Studio");
});
