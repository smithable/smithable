import { applyOperation } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { parse } from "yaml";
import {
  FigureChoice,
  type FigureState,
  figureAnswered,
  figureChoice,
  figurePick,
  figureTyped,
  figureValue,
  figureView,
} from "./LookSections";

const files = import.meta.glob<string>("../../../../examples/ultra/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});
const read = (name: string) => files[`../../../../examples/ultra/${name}`] as string;
const ultra = {
  spec: read("smithable.yml"),
  auth: read("smithable.auth.yml"),
  ux: read("smithable.ux.yml"),
  content: read("smithable.content.yml"),
};
const set = (from: typeof ultra, value: string) => {
  const done = applyOperation(from, "setSectionLook", {
    page: "home",
    section: "nextClasses",
    key: "figure",
    value,
  });
  if (!done.ok) throw new Error(done.message);
  return done.files as typeof ultra;
};
const written = (from: typeof ultra) => parse(from.ux).pages.home.sections.nextClasses;

test("each choice writes its own thing to smithable.ux.yml", () => {
  expect(written(ultra).figure).toBe("min");
  const none = set(ultra, figureValue("none"));
  expect(written(none).figure).toBe(false);
  const number = set(none, figureValue("number"));
  expect(written(number)).not.toHaveProperty("figure");
  expect(written(number).layout).toBe("ledger");
  expect(written(set(number, figureValue("unit", " min "))).figure).toBe("min");
  // A unit cleared away leaves the number.
  expect(written(set(ultra, figureValue("unit", "  ")))).not.toHaveProperty("figure");
});

test("the choice shown is what the file says, with a text box for a unit only", () => {
  for (const [figure, choice] of [
    [undefined, "number"],
    ["min", "unit"],
    [false, "none"],
  ] as const) {
    expect(figureChoice(figure)).toBe(choice);
    const html = renderToStaticMarkup(
      <FigureChoice section="Classes" figure={figure} set={() => {}} />,
    );
    expect(html).toContain(`<option value="${choice}" selected="">`);
    expect(html.includes('aria-label="Unit of Classes"')).toBe(choice === "unit");
  }
});

type Event = ["pick", "number" | "unit" | "none"] | ["leave", string] | ["answer", boolean];

// A save takes a while: the file still says the old thing when the next event comes.
/** The control's events in order on a file that says `figure`; "answer" answers the last save. */
function events(figure: string | false | undefined, ...steps: Event[]) {
  let state: FigureState = {};
  const sent: string[] = [];
  for (const [kind, what] of steps) {
    if (kind === "answer") {
      state = figureAnswered(state, sent.at(-1) as string, what);
      // Saved: the file says it now.
      if (what) figure = sent.at(-1) === "false" ? false : sent.at(-1);
      if (figure === "default") figure = undefined;
      continue;
    }
    const step =
      kind === "pick" ? figurePick(state, figure, what) : figureTyped(state, figure, what);
    state = step.state;
    if (step.send !== undefined) sent.push(step.send);
  }
  return { sent, ...figureView(state, figure) };
}

test("a pick made while a save is on its way is sent, back to what the file says too", () => {
  for (const [figure, back] of [
    [undefined, "number"],
    [false, "none"],
  ] as const) {
    const done = events(figure, ["pick", "unit"], ["leave", "min"], ["pick", back]);
    expect(done.sent).toEqual(["min", figureValue(back)]);
    expect(done.choice).toBe(back);
  }
  const hidden = events("min", ["pick", "none"], ["pick", "number"]);
  expect(hidden.sent).toEqual(["false", "default"]);
});

test("an empty unit box left untouched writes nothing; one emptied takes the unit away", () => {
  const untouched = events(false, ["pick", "unit"], ["leave", ""]);
  expect(untouched).toEqual({ sent: [], choice: "unit", unit: "" });
  expect(events(undefined, ["pick", "unit"], ["leave", " "]).sent).toEqual([]);
  // "Leave it out" still on its way holds too.
  const queued = events("min", ["pick", "none"], ["pick", "unit"], ["leave", ""]);
  expect(queued.sent).toEqual(["false"]);
  expect(events("min", ["leave", ""]).sent).toEqual(["default"]);
  expect(events("min", ["leave", "min"]).sent).toEqual([]);
});

test("a unit asked for stays asked while the choice before it lands, and ends with another", () => {
  const { state } = figurePick({}, "min", "none");
  const asked = figurePick(state, "min", "unit").state;
  // The save is answered: the file says false, the box is still there.
  expect(figureView({ asked: asked.asked }, false).choice).toBe("unit");
  // An undo brings the unit back: what was asked over "hidden" is over.
  expect(figureView({ asked: asked.asked }, "min")).toEqual({ choice: "unit", unit: "min" });
  expect(figureView({ asked: asked.asked }, undefined).choice).toBe("number");
});

test("a refused unit stays in the box, and leaving the box again sends it again", () => {
  for (const figure of [false, undefined, "min"] as const) {
    const typed: Event[] = [
      ["pick", "unit"],
      ["leave", "h"],
      ["answer", false],
    ];
    expect(events(figure, ...typed)).toEqual({ sent: ["h"], choice: "unit", unit: "h" });
    expect(events(figure, ...typed, ["leave", "h"]).sent).toEqual(["h", "h"]);
  }
  const given = events(
    false,
    ["pick", "unit"],
    ["leave", "h"],
    ["answer", false],
    ["pick", "none"],
  );
  expect(given).toEqual({ sent: ["h"], choice: "none", unit: "" });
});

test("the empty box stays open when the save before it is in", () => {
  const open = events("min", ["pick", "none"], ["pick", "unit"], ["answer", true]);
  expect(open).toEqual({ sent: ["false"], choice: "unit", unit: "" });
});
