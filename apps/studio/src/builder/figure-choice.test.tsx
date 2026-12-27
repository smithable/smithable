import { applyOperation } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { parse } from "yaml";
import { FigureChoice, figureChoice, figureSender, figureValue } from "./LookSections";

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

// A save takes a while: the file still says the old thing when the next pick comes.
test("a pick made while a save is on its way is sent, back to what the file says too", async () => {
  for (const back of ["default", "false"]) {
    const sent: string[] = [];
    const answer: (() => void)[] = [];
    const set = (value: string) => {
      sent.push(value);
      return new Promise<void>((done) => answer.push(done));
    };
    const send = figureSender();
    send(back, back, set);
    send("min", back, set);
    send(back, back, set);
    expect(sent).toEqual(["min", back]);
    // The first save's answer does not forget the second, still on its way.
    answer[0]?.();
    await Promise.resolve();
    send(back, "min", set);
    expect(sent).toEqual(["min", back]);
    answer[1]?.();
    await Promise.resolve();
    send("min", back, set);
    expect(sent).toEqual(["min", back, "min"]);
  }
});
