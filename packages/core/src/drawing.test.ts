import { describe, expect, it } from "vitest";
import text from "./__fixtures__/pinned-cards-v1.yml?raw";
import { type DrawingNode, parseDrawing, partsOf } from "./drawing.js";

const PATH = "drawings/pinned-cards-v1.yml";
const read = (from = text, path = PATH) => parseDrawing({ path, text: from });
/** What is said of the fixture with one place changed; the place must be there. */
const said = (from: string, to: string, path = PATH) => {
  expect(text).toContain(from);
  const { drawing, diagnostics } = read(text.split(from).join(to), path);
  expect(drawing).toBeUndefined();
  return diagnostics.map((d) => d.message).join("\n");
};

describe("a drawing", () => {
  it("is read whole, with its parts in reading order", () => {
    const { drawing, diagnostics } = read();
    expect(diagnostics).toEqual([]);
    expect(drawing).toMatchObject({
      name: "pinned-cards-v1",
      needs: ["picture", "amount"],
      items: 3,
      limits: { title: 60, line: 60, amount: 14 },
      grid: { columns: [3, 2], gap: [40, 28], phoneGap: [28, 16] },
    });
    expect(partsOf(drawing?.item as DrawingNode)).toEqual(["picture", "amount", "title", "line"]);
  });

  it("is read alike twice", () => {
    expect(read()).toEqual(read());
  });

  it.each([
    [
      "a style",
      "shadow: soft",
      "shadow: soft\n      style: 'position: fixed'",
      'Unknown key "style"',
    ],
    ["HTML", "{ slot: picture, ratio: [4, 3] }", "{ html: '<b>' }", "one of stack, row, sheet"],
    ["an address as a color", 'pin: "#a8322d"', 'pin: "url(https://x.test/a)"', "is a color like"],
    ["an address in a path", "M12 20 L12 34", "M12 20 url(https://x.test)", "is an SVG path"],
    ["a quote in a path", "M12 20 L12 34", "M12 20' onload='x", "is an SVG path"],
    ["a color by value", "fill: pin }", 'fill: "#ff0000" }', "by name"],
    ["a part unknown to a card", "slot: line", "slot: owner", "picture, title, line"],
    ["a number out of its range", "size: [24, 36]", "size: [24, 3600]", "from 4 to 480"],
    ["a lean that topples it", "turn: [1.5, -1, 0.5]", "turn: [45]", "from -3 to 3"],
    ["too many columns", "columns: [3, 2]", "columns: [3, 3]", "one or two columns"],
    ["another kind of section", "for: records", "for: hero", "is one of records"],
  ])("takes no %s", (_what, from, to, why) => {
    expect(said(from, to)).toContain(why);
  });

  it("takes no aliases, and no file larger than a drawing is", () => {
    expect(said("paper: [card, card-low]", "paper: [&a card, *a]")).toContain("no aliases");
    expect(read(`${text}#${"x".repeat(40_000)}`).diagnostics[0]?.message).toContain("32 kB");
  });

  it("has a file name that can be no path", () => {
    expect(read(text, "C:\\app\\drawings\\pinned-cards-v1.yml").drawing?.name).toBe(
      "pinned-cards-v1",
    );
    for (const path of ["Pinned", "a--b", "-a", "default", "inherit"].map(
      (n) => `drawings/${n}.yml`,
    ))
      expect(read(text, path).drawing).toBeUndefined();
  });

  it("never lets art lie on words", () => {
    expect(said("into: 20", "into: 30")).toContain(
      "reaches 31 into the sheet under it, which has 26",
    );
    // A sheet that leans comes up to meet it, the more the further it stands from the middle.
    const leaning = (art: string, sheet: string) =>
      read(
        text
          .replace("turn: [1.5, -1, 0.5]", `turn: [3]${sheet}`)
          .replace("place: center", `place: ${art}`),
      )
        .diagnostics.map((d) => d.message)
        .join();
    const own = "\n      width: [200, 480]";
    expect(leaning("center", "")).toBe("");
    expect(leaning("center", `${own}\n      place: center`)).toBe("");
    const far = "reaches 33 into the sheet under it, which has 26 free at its top and leans";
    for (const [art, sheet] of [
      ["start", `${own}\n      place: center`],
      ["center", `${own}\n      place: end`],
      // A sheet with a width, and no word of its place, begins at the side.
      ["center", own],
    ] as const)
      expect(leaning(art, sheet)).toContain(far);
    expect(leaning("start", "")).toContain("is not over its middle");
    expect(leaning("center", "\n      place: end")).toContain("is not over its middle");
    // The browser would keep to the first of two turned round, and the sheet be wider than counted.
    expect(leaning("center", "\n      width: [480, 24]\n      place: end")).toContain(
      "the least and then the most: [24, 480]",
    );
    // No further than it is high, or the sheet would be drawn up over what stands before the art.
    expect(said("size: [24, 36]", "size: [24, 12]")).toContain("12 high, and can reach no further");
    // Over the picture's sheetless neighbour there is no free room to reach into.
    const { diagnostics } = read(
      text.replace(
        "  stack:\n    - { slot: picture",
        "  stack:\n    - { art: [{ d: 'M0 0 L4 4', stroke: pin }], size: [8, 8], into: 4 }\n    - { slot: picture",
      ),
    );
    expect(diagnostics.map((d) => d.message).join()).toContain("right over a sheet");
  });

  it("has words that can be read on all of their paper", () => {
    expect(said('ink: "#2b2a24"', 'ink: "#b9a24a"')).toContain("words need 4.5");
    // Both ends read, and the colors between them do not.
    const between = text
      .replace('card: "#f6e7a8"', 'card: "#009000"')
      .replace('card-low: "#efd985"', 'card-low: "#ff0000"')
      .replace('ink: "#2b2a24"', 'ink: "#000000"');
    expect(
      read(between.replace("paper: [card, card-low]", "paper: card")).diagnostics.filter(
        (d) => d.severity === "error",
      ),
    ).toEqual([]);
    expect(read(between).diagnostics.map((d) => d.code)).toContain("low-contrast");
  });

  it("shows each part once, the title always, and what it needs", () => {
    expect(said("slot: line", "slot: title")).toContain("shown once");
    expect(said("slot: title", "slot: text")).toContain('has the record\'s "title"');
    expect(said("needs: [picture, amount]", "needs: [picture, badge]")).toContain(
      "names the badge",
    );
    expect(said("line: 60, ", "")).toContain("how many characters of the line");
  });

  it("is refused, and throws nothing, however deep its file goes", () => {
    for (const deep of [1000, 4000, 16_000])
      expect(read(`item: ${"[".repeat(deep)}`).drawing).toBeUndefined();
  });

  it("is bounded in depth and in parts", () => {
    const deep = (n: number): string => (n ? `{ stack: [${deep(n - 1)}] }` : "{ slot: title }");
    const many = Array.from(
      { length: 4 },
      () =>
        `{ row: [${Array(11).fill("{ stack: [{ art: [{ d: 'M0 0 L1 1', fill: a }], size: [4, 4] }] }").join(", ")}] }`,
    );
    const small = (item: string) =>
      read(
        `smithableDrawing: 0.1\nfor: records\nneeds: []\nitems: 1\nlimits: { title: 40 }\ncolors: { a: "#112233" }\ngrid: { columns: [2, 1], gap: [8, 8] }\nitem: ${item}\n`,
      );
    expect(small(deep(3)).drawing).toBeDefined();
    expect(
      small(deep(9))
        .diagnostics.map((d) => d.message)
        .join(),
    ).toContain("6 deep");
    expect(
      small(`{ stack: [{ slot: title }, ${many.join(", ")}] }`)
        .diagnostics.map((d) => d.message)
        .join(),
    ).toContain("at most 40 parts");
  });
});
