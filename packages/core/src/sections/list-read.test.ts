import { expect, test } from "vitest";
import { applyOperation } from "../apply.js";
import { validateSpec } from "../spec.js";
import { validateUx } from "../ux.js";

const daily = (fields = "caption: text, photo: picture") => `smithable: 0.1
app: { name: Daily }
models:
  Picture:
    fields: { title: string!, shownOn: date, read: bool, ${fields} }
pages:
  pictures: { crud: Picture }
`;
const read = (value: string, spec = daily()) => {
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text: spec });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  const found = validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages:\n  pictures:\n    table: { sort: -shownOn, read: ${value} }\n`,
    },
    ir,
  );
  return {
    read: found.ux?.pages.pictures?.listRead,
    says: found.diagnostics.map((d) => d.message).join("\n"),
  };
};

test("a list's reading view settles each key", () => {
  const unsaid = {
    text: "caption",
    picture: "photo",
    turn: "hand",
    seconds: 20,
    opens: "button",
    fade: false,
    awake: true,
    said: [],
  };
  expect(read("true")).toEqual({ read: unsaid, says: "" });
  expect(
    read(
      "{ picture: photo, text: false, turn: timed, seconds: 45, opens: page, fade: true, awake: false }",
    ),
  ).toEqual({
    read: {
      picture: "photo",
      turn: "timed",
      seconds: 45,
      opens: "page",
      fade: true,
      awake: false,
      said: ["text", "picture", "turn", "seconds", "opens", "fade", "awake"],
    },
    says: "",
  });
  // A name is a string field, shown when it is named; a field called none is a field.
  expect(read("{ text: title }").read?.text).toBe("title");
  expect(read("{ text: none }", daily("none: text, photo: picture")).read?.text).toBe("none");
});

test("what a list cannot show is refused, and names the key", () => {
  for (const [value, says, spec] of [
    ["false", /is true, or what a record shows/],
    ["photo", /is true, or what a record shows/],
    ["{ parts: photo }", /parts/],
    ["{ order: shownOn }", /order/],
    ["{ text: photo }", /"text" .* string, text or markdown field of Picture, or false/],
    ["{ picture: caption }", /"picture" .* picture field of Picture, or false/],
    ["{ text: nowhere }", /"text" .* of Picture/],
    ["{ turn: slowly }", /hand or timed/],
    ["{ seconds: 30 }", /how long a record stays .* write "turn: timed" too/],
    ["{ turn: timed, seconds: 121 }", /whole number from 5 to 120/],
    ["{ text: false, picture: false }", /A record .* nothing to show/],
    ["true", /nothing to show/, daily("size: int")],
    ["true", /2 fields that could be the text of a record/, daily("caption: text, tip: markdown")],
    [
      "true",
      /2 fields that could be the picture of a record/,
      daily("caption: text, photo: picture, plate: picture"),
    ],
  ] as [string, RegExp, string?][])
    expect(read(value, spec).says, value).toMatch(says);
});

const applied = (files: Record<string, unknown>, name: string, args: Record<string, unknown>) => {
  const result = applyOperation(files as never, name, args);
  if (!result.ok) throw new Error(result.message);
  return result.files as unknown as Record<string, string>;
};

test("setListRead writes, keeps, resets and takes away", () => {
  const spec = daily();
  const set = (files: Record<string, unknown>, args: Record<string, unknown>) =>
    applied(files, "setListRead", { page: "pictures", ...args });
  const head = "smithableUx: 0.1\npages:\n  pictures:\n    table:\n";
  const first = set({ spec }, {});
  expect(first.ux).toBe(`${head}      read: true\n`);
  const more = set(first, { text: "title", turn: "timed", seconds: "45" });
  expect(more.ux).toBe(
    `${head}      read:\n        text: title\n        turn: timed\n        seconds: 45\n`,
  );
  const kept = set(more, { noPicture: true, awake: "false" });
  expect(kept.ux).toContain("seconds: 45");
  expect(kept.ux).toContain("picture: false");
  expect(kept.ux).toContain("awake: false");
  // The pace goes with the turning, and with nothing left to say it is true again.
  expect(set(more, { text: "", turn: "" }).ux).toBe(first.ux);
  expect(set(more, { off: true }).ux).toBe("smithableUx: 0.1\n");
  for (const args of [
    { page: "nowhere" },
    { page: "pictures", off: true, turn: "hand" },
    { page: "pictures", text: "title", noText: true },
    { page: "pictures", turn: "timed", seconds: "soon" },
    { page: "pictures", text: "photo" },
  ])
    expect(applyOperation({ spec }, "setListRead", args).ok, JSON.stringify(args)).toBe(false);
});

test("the list's view follows its fields", () => {
  const spec = daily();
  const ux =
    "smithableUx: 0.1\npages:\n  pictures:\n    table: { read: { text: title, picture: photo } }\n";
  const rename = applied({ spec, ux }, "renameField", {
    model: "Picture",
    from: "title",
    to: "name",
  });
  expect(rename.ux).toContain("text: name");
  const one = applied({ spec, ux }, "removeField", { model: "Picture", field: "title" });
  expect(one.ux).toContain("read: { picture: photo }");
  const none = applied({ spec: one.spec, ux: one.ux }, "removeField", {
    model: "Picture",
    field: "photo",
  });
  expect(none.ux).toContain("read: true");
});
