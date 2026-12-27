import { applyOperation, screenFields, type UxIR, validateSpec, validateUx } from "@smithable/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { NONE, partsChoices, shownArgs, shownChoice, startArgs, UxReading } from "./UxReading";

// Models that a plain "on" would be refused for, beside ones it would not.
const spec = `smithable: 0.1
app: { name: Kitchen }
models:
  Recipe:
    fields:
      title: string!
      intro: text
      photo: picture
      cover: picture
      album: pictures
      steps: "Step[]"
      lines: "Line[]"
      counts: "Count[]"
  Step:
    fields: { recipe: Recipe!, place: int!, text: text, photo: picture }
  Line:
    fields: { recipe: Recipe!, name: string!, amount: string }
  Count:
    fields: { recipe: Recipe!, value: int }
pages:
  recipes: { crud: Recipe }
`;

function parsed(ux = "smithableUx: 0.1\n") {
  const { ir } = validateSpec({ path: "smithable.yml", text: spec });
  if (!ir) throw new Error("the spec does not parse");
  const read = validateUx({ path: "smithable.ux.yml", text: ux }, ir);
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return { ir, ux: read.ux as UxIR };
}
const model = (name: string) => {
  const found = parsed().ir.models.find((m) => m.name === name);
  if (!found) throw new Error(name);
  return found;
};
const op = (name: string, args: Record<string, unknown>, ux?: string) => {
  const result = applyOperation({ spec, ...(ux ? { ux } : {}) }, name, {
    page: "recipes",
    ...args,
  });
  if (!result.ok) throw new Error(`${name} ${JSON.stringify(args)}: ${JSON.stringify(result)}`);
  return (result.files.ux ?? ux) as string;
};

test("only the lists with something to show are offered as parts", () => {
  expect(partsChoices(parsed().ir, model("Recipe")).map((c) => c.parts)).toEqual([
    "album",
    "steps",
    "lines",
  ]);
});

test("turning a view on is taken, also where a field has to be named", () => {
  op("setListRead", startArgs(model("Recipe")));
  for (const { parts, target } of partsChoices(parsed().ir, model("Recipe")))
    op("setRecordRead", { parts, ...(target ? startArgs(target) : {}) });
  expect(startArgs(model("Recipe"))).toEqual({ picture: "photo" });
  expect(startArgs(model("Line"))).toEqual({ text: "name" });
  expect(startArgs(model("Step"))).toEqual({});
});

test("every text and picture offered is taken, from any of them", () => {
  const cases = [
    { name: "setListRead", key: "table", of: model("Recipe"), on: startArgs(model("Recipe")) },
    // A pictures field as parts has no text or picture to choose.
    ...partsChoices(parsed().ir, model("Recipe")).flatMap(({ parts, target }) =>
      target
        ? [
            {
              name: "setRecordRead",
              key: "record",
              of: target,
              on: { parts, ...startArgs(target) },
            },
          ]
        : [],
    ),
  ];
  for (const { name, key, of, on } of cases) {
    const read = (ux: string) => {
      const page = parsed(ux).ux.pages.recipes;
      const found = key === "table" ? page?.listRead : page?.recordRead;
      if (!found) throw new Error(`no view in ${ux}`);
      return found;
    };
    // Every state the choices reach, each choice made from each.
    const seen = new Set([op(name, on)]);
    for (const ux of seen)
      for (const shown of ["text", "picture"] as const) {
        const { value, options } = shownChoice(of, read(ux), shown);
        expect(options.map(([v]) => v)).toContain(value);
        for (const [choice] of options) {
          const next = op(name, shownArgs(shown, choice), ux);
          expect(shownChoice(of, read(next), shown).value).toBe(choice);
          seen.add(next);
        }
      }
    expect(seen.size).toBeGreaterThan(1);
  }
});

test("a screen's only kind cannot be taken away", () => {
  const ux = op("setRecordRead", { parts: "lines", ...startArgs(model("Line")) });
  const read = parsed(ux).ux.pages.recipes?.recordRead;
  if (!read) throw new Error("no view");
  expect(shownChoice(model("Line"), read, "text").options.map(([v]) => v)).not.toContain(NONE);
});

test("each order offered is taken, either way round", () => {
  const ux = op("setRecordRead", { parts: "steps" });
  const orders = screenFields(model("Step")).order.map((f) => f.name);
  expect(orders).toEqual(["place"]);
  for (const order of orders.flatMap((name) => [name, `-${name}`]).concat(""))
    op("setRecordRead", { order }, ux);
});

test("a pictures field called off is a choice of its own, apart from no view", () => {
  const { ir } = validateSpec({ path: "smithable.yml", text: spec.replace("album:", "off:") });
  const [page] = ir?.pages ?? [];
  const recipe = ir?.models.find((m) => m.name === "Recipe");
  if (!ir || !page || !recipe) throw new Error("the spec does not parse");
  const html = renderToStaticMarkup(
    createElement(UxReading, { ir, page, model: recipe, ux: {}, run: async () => true }),
  );
  expect(html.match(/value="off"/g)).toHaveLength(2);
  expect(html).toContain('value="_off" selected="">No reading view');
});
