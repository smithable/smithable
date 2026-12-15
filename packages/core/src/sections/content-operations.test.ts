import { expect, test } from "vitest";
import { applyOperation, findOperation, parseOperationArgs } from "../apply.js";

const files = {
  spec: "smithable: 0.1\napp:\n  name: Club\nmodels:\n  Court:\n    fields:\n      name: string!\npages:\n  courts:\n    crud: Court\n  home:\n    route: /\n    landing:\n      hero: {}\n      features:\n      faq:\n      footer: {}\n",
  content: "smithableContent: 0.1\n",
};

test("setTexts points to setItems before a new section has a list", () => {
  const texts = { "pages.home.features.items.0.title": "Evening courts" };
  expect(applyOperation(files, "setTexts", { texts })).toMatchObject({
    ok: false,
    message: expect.stringContaining("Use setItems"),
  });
  const list = applyOperation(files, "setItems", {
    page: "home",
    section: "features",
    items: [{ title: "Daytime courts", text: "Open all week." }],
  });
  if (!list.ok) throw new Error(list.message);
  const changed = applyOperation(list.files, "setTexts", { texts });
  expect(changed.ok && changed.files.content).toContain("title: Evening courts");
});

test("setItems gives a section its items, in place of its others", () => {
  const set = applyOperation(files, "setItems", {
    page: "home",
    section: "faq",
    items: [
      { question: "Can children play?", answer: "Yes, from six years old." },
      { question: "Do you rent rackets?", answer: "At the desk, for a few euros." },
    ],
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.content).toContain("question: Can children play?");
  const again = applyOperation(set.files, "setItems", {
    page: "home",
    section: "faq",
    items: [{ question: "Open on Sundays?", answer: "Every day from eight." }],
  });
  if (!again.ok) throw new Error(again.message);
  expect(again.files.content).not.toContain("Can children play?");
  expect(again.files.content).toContain("Open on Sundays?");
  const none = applyOperation(again.files, "setItems", { page: "home", section: "faq", items: [] });
  if (!none.ok) throw new Error(none.message);
  expect(none.files.content).not.toContain("items");
});

test("setItems refuses a key the section's items do not have, and a section without items", () => {
  expect(
    applyOperation(files, "setItems", {
      page: "home",
      section: "features",
      items: [{ question: "?" }],
    }),
  ).toMatchObject({ ok: false, message: expect.stringContaining("title, text") });
  expect(
    applyOperation(files, "setItems", { page: "home", section: "hero", items: [{ title: "x" }] }),
  ).toMatchObject({ ok: false });
});

test("the command line gives setItems its list of objects as JSON (T1213)", () => {
  const op = findOperation("setItems");
  if (!op) throw new Error("no setItems");
  const list = parseOperationArgs(op, [
    "home",
    "features",
    "--items",
    '[{"title":"Courts, lit","text":"Play after dark, until ten."},{"title":"Coaching","text":"Weekly."}]',
  ]);
  expect(list.items).toEqual([
    { title: "Courts, lit", text: "Play after dark, until ten." },
    { title: "Coaching", text: "Weekly." },
  ]);
  const set = applyOperation(files, "setItems", list);
  if (!set.ok) throw new Error(set.message);
  expect(set.files.content).toContain("Courts, lit");
  // One item at a time adds to the list given before.
  const one = parseOperationArgs(op, [
    "home",
    "faq",
    "--items",
    '{"question":"Open on Sundays?","answer":"Yes."}',
    "--items",
    '{"question":"Parking?","answer":"Behind the hall."}',
  ]);
  expect(one.items).toHaveLength(2);
  // Then a text of an item, by its place in the list, as the command line writes it.
  const setText = findOperation("setText");
  if (!setText) throw new Error("no setText");
  const text = applyOperation(
    set.files,
    "setText",
    parseOperationArgs(setText, [
      "Courts with lights",
      "pages",
      "home",
      "features",
      "items",
      "0",
      "title",
    ]),
  );
  if (!text.ok) throw new Error(text.message);
  expect(text.files.content).toContain("Courts with lights");
  // A list of words still splits on commas, brackets and all.
  const words = {
    ...op,
    positional: [],
    schema: { type: "object", properties: { pages: { type: "array", items: { type: "string" } } } },
  } as typeof op;
  expect(parseOperationArgs(words, ["--pages", "[draft],home"]).pages).toEqual(["[draft]", "home"]);
  expect(() => parseOperationArgs(op, ["home", "faq", "--items", "[{oops"])).toThrow(
    /^--items is not JSON: .+\. Give a JSON list, or one JSON object per --items\.$/,
  );
});

test("a stored picture's change is named by what it shows, never its id (T1697)", () => {
  const op = findOperation("setSectionPicture");
  // The words read only the arguments.
  const ir = {} as Parameters<NonNullable<typeof op>["describe"]>[1];
  const asset = "m_01hz8k3q4r5s6t7v8w9x0y1z2a";
  expect(op?.describe({ page: "home", section: "hero", asset, alt: "A red roof" }, ir)).toBe(
    "Use the picture “A red roof” as the picture of the hero section of home",
  );
  // Without a description, only that it changed (T1699).
  expect(op?.describe({ page: "home", section: "hero", asset }, ir)).toBe(
    "Changed the picture of the hero section of home",
  );
  expect(op?.describe({ page: "home", section: "hero", asset, alt: "  " }, ir)).toBe(
    "Changed the picture of the hero section of home",
  );
  const film = findOperation("setSectionFilm");
  const filmIr = {} as Parameters<NonNullable<typeof film>["describe"]>[1];
  expect(film?.describe({ page: "home", section: "hero", asset }, filmIr)).toBe(
    "Changed the video of the hero section of home",
  );
});
