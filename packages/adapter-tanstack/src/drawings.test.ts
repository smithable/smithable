import { parseDrawing, readProject } from "@smithable/core";
import { expect, test } from "vitest";
import pinned from "../../core/src/__fixtures__/pinned-cards-v1.yml?raw";
import { generateApp } from "./generate.js";

const spec = `smithable: 0.1
app: { name: Finds }
models:
  Find: { fields: { name: string!, price: money, photo: picture, place: string } }
pages:
  home: { route: /, landing: { hero: , finds: { records: Find }, more: { records: Find } } }
  finds: { crud: Find }
`;
const NAME = "pinned-cards-v1";
const drawing = parseDrawing({ path: `drawings/${NAME}.yml`, text: pinned }).drawing;
const app = (look: string, drawings = drawing ? [drawing] : []) => {
  const { ir, ux, auth } = readProject({
    spec,
    auth: "smithableAuth: 0.1\nsignIn: none\ndefaultAccess: shared\n",
    ...(look ? { ux: `smithableUx: 0.1\npages:\n  home:\n    sections:\n${look}` } : {}),
  });
  if (!ir || !auth) throw new Error("no spec");
  return new Map(
    generateApp(ir, { smithableVersion: "0.0.0", auth, ...(ux ? { ux } : {}), drawings }).map(
      (file) => [file.path, file.content],
    ),
  );
};
const DRAWN = `      finds: { drawing: ${NAME} }\n`;

test("a drawn section has the drawing's component in its cards' place, with the same records", () => {
  const plain = app("");
  const drawn = app(DRAWN);
  const before = plain.get("src/routes/index.tsx") ?? "";
  const after = drawn.get("src/routes/index.tsx") ?? "";
  expect(after).toContain(
    'import { Drawing_pinned_cards_v1 } from "#/generated/drawings/pinned-cards-v1";',
  );
  expect(after).toContain("<Drawing_pinned_cards_v1");
  // Nothing else of the page changes: the other section, the heading, the links and the amounts.
  expect(
    after
      .replace(/import \{ Drawing_pinned_cards_v1 \}.*\n/, "")
      .replace("<Drawing_pinned_cards_v1", "<RecordCards"),
  ).toBe(before);
  const changed = [...drawn].filter(([path, text]) => plain.get(path) !== text).map(([p]) => p);
  expect(changed.filter((path) => path.startsWith("src/")).sort()).toEqual([
    `src/generated/drawings/${NAME}.css`,
    `src/generated/drawings/${NAME}.tsx`,
    "src/kit/DrawnRecords.tsx",
    "src/kit/drawing-fits.ts",
    "src/looks.css",
    "src/routes/index.tsx",
  ]);
  expect(drawn.get("src/looks.css")).toContain(
    '@import "./generated/drawings/pinned-cards-v1.css"',
  );
});

test("a picture beside words in a row shares the room with them", () => {
  const text = pinned
    .replace("    - { slot: picture, ratio: [4, 3] }\n", "")
    .replace(
      "    - { slot: line, size: small, tone: muted, align: center }",
      "    - row:\n        - { slot: picture, ratio: [4, 3] }\n        - { slot: line, size: small }",
    );
  const beside = parseDrawing({ path: `drawings/${NAME}.yml`, text }).drawing;
  const css = app(DRAWN, beside ? [beside] : []).get(`src/generated/drawings/${NAME}.css`) ?? "";
  const rule = (part: string) =>
    css
      .slice(css.indexOf(` .${part}-1 {`))
      .split("}")[0]
      ?.replace(/\s+/g, " ");
  expect(rule("picture")).toContain("flex: 1 1 9rem");
  expect(rule("line")).toContain("flex: 1 1 9rem");
  // Where that is too little for both, one goes under the other.
  expect(rule("row")).toContain("flex-wrap: wrap");
});

test("a long amount has smaller letters, in two steps, where they are the largest", async () => {
  const { long } = (await import("../templates/src/kit/drawing-fits.ts" as string)) as {
    long: (amount: string) => string | undefined;
  };
  expect(["€1,290.00", "€12,900.00", "€125,000.00", "125 000,00 €"].map(long)).toEqual([
    undefined,
    "some",
    "more",
    "more",
  ]);
  const css = app(DRAWN).get(`src/generated/drawings/${NAME}.css`) ?? "";
  expect(css).toContain(".amount-1[data-long] {");
  expect(css).toContain('.amount-1[data-long="more"] {');
  const small = parseDrawing({
    path: `drawings/${NAME}.yml`,
    text: pinned.replace("slot: amount, size: huge", "slot: amount, size: large"),
  }).drawing;
  expect(app(DRAWN, small ? [small] : []).get(`src/generated/drawings/${NAME}.css`)).not.toContain(
    "data-long",
  );
});

test("with the drawing taken off, or its file gone, the app is byte for byte as before", () => {
  const plain = app("");
  expect([...app("", drawing ? [drawing] : [])]).toEqual([...plain]);
  // The name is still in the ux file, and the app is made without it.
  const gone = app(DRAWN, []);
  for (const [path, text] of plain)
    if (path.startsWith("src/")) expect(gone.get(path), path).toBe(text);
  expect([...gone.keys()]).toEqual([...plain.keys()]);
});

test("a drawing has room for the records a viewer is shown, or says which one it has not", async () => {
  const { misfit } = (await import("../templates/src/kit/drawing-fits.ts" as string)) as {
    misfit: (cards: object[], fits: object, broken?: string) => string | undefined;
  };
  const fits = { items: 3, needs: ["picture", "amount"], limits: { title: 12, amount: 8 } };
  const card = (title: string, more = {}) => ({ title, amount: "€25", picture: {}, ...more });
  const goods = (n: number) => Array.from({ length: n }, (_, i) => card(`Lamp ${i}`));
  expect(misfit(goods(3), fits)).toBeUndefined();
  expect(misfit(goods(9), fits)).toBeUndefined();
  // Counted from what this viewer is given, and said of that alone.
  expect(misfit(goods(1), fits)).toBe("It shows 1 of at least 3 records.");
  expect(misfit([...goods(3), card("Chair", { picture: undefined })], fits)).toBe(
    '"Chair" has no picture.',
  );
  expect(misfit([...goods(3), card("Chair", { amount: "" })], fits)).toBe('"Chair" has no amount.');
  expect(misfit([...goods(3), card("A wooden sideboard")], fits)).toBe(
    'The title of "A wooden sideboard" is 18 characters, over the 12 there is room for.',
  );
  // As a person counts them: a letter with its accent, and a family, are one each.
  expect(misfit([...goods(3), card("e\u0301".repeat(12))], fits)).toBeUndefined();
  expect(misfit([...goods(3), card("👨‍👩‍👧".repeat(12))], fits)).toBeUndefined();
  expect(misfit([...goods(3), card("Chair", { amount: "€1,234,567" })], fits)).toMatch(
    /^The amount of "Chair" is 10/,
  );
  // A drawing that can do without a picture draws a record that has none.
  const bare = { ...fits, needs: [] };
  expect(misfit([...goods(3), card("Chair", { picture: undefined })], bare)).toBeUndefined();
  const pictured = [...goods(3), card("Chair", { picture: { src: "/chair.webp" } })];
  expect(misfit(pictured, bare, "/other.webp")).toBeUndefined();
  expect(misfit(pictured, bare, "/chair.webp")).toBe("A picture could not be loaded.");
});

test("the drawing's files are its parts in order and its numbers, scoped to it", () => {
  const files = app(DRAWN);
  expect(files.get(`src/generated/drawings/${NAME}.tsx`)).toMatchSnapshot("component");
  const css = files.get(`src/generated/drawings/${NAME}.css`) ?? "";
  expect(css).toMatchSnapshot("stylesheet");
  for (const line of css.split("\n"))
    if (line.endsWith("{") && !line.startsWith("@")) expect(line.trim()).toMatch(/^\.drawn-pinned/);
  expect(css).not.toMatch(/url\(|@import|expression/);
  // Its colors by their values: a name there would be no color, or another one.
  const tsx = files.get(`src/generated/drawings/${NAME}.tsx`) ?? "";
  for (const [, color] of tsx.matchAll(/(?:fill|stroke)="([^"]*)"/g))
    expect(color).toMatch(/^(none|#[0-9a-f]{6})$/);
  for (const [, color] of css.matchAll(/(?:background|color): ([^;]*);/g))
    expect(color).toMatch(/^(#[0-9a-f]{6}|linear-gradient\(#.*\)|var\(--[a-z-]+\))$/);
  expect(app(DRAWN).get(`src/generated/drawings/${NAME}.css`)).toBe(css);
});
