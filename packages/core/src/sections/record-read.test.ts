import { expect, test } from "vitest";
import { applyOperation } from "../apply.js";
import { validateAuth } from "../auth.js";
import { validateSpec } from "../spec.js";
import { validateUx } from "../ux.js";

const recipes = (step = "text: text, photo: picture", recipe = "") => `smithable: 0.1
app: { name: Kitchen }
models:
  Recipe:
    fields:
      title: string!
      steps: "Step[]"${recipe}
  Step:
    fields: { recipe: Recipe!, place: int, minutes: int, shownOn: date, total: { type: int, formula: minutes * 2 }, shown: bool, ${step} }
pages:
  recipes: { crud: Recipe }
`;
const irOf = (spec: string) => {
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text: spec });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  return ir;
};
const read = (value: string, spec = recipes()) => {
  const { ux, diagnostics } = validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages:\n  recipes:\n    record: { read: ${value} }\n`,
    },
    irOf(spec),
  );
  return { read: ux?.pages.recipes?.recordRead, says: diagnostics.map((d) => d.message) };
};

test("a record's parts are read from its list, each key settled", () => {
  const unsaid = {
    parts: "steps",
    model: "Step",
    text: "text",
    picture: "photo",
    turn: "hand",
    seconds: 20,
    opens: "button",
    fade: false,
    awake: true,
    said: ["parts"],
  };
  expect(read("steps")).toEqual({ read: unsaid, says: [] });
  expect(read("{ parts: steps }").read).toEqual(unsaid);
  expect(
    read(
      "{ parts: steps, order: -place, text: false, turn: timed, seconds: 45, opens: page, fade: true, awake: false }",
    ),
  ).toEqual({
    read: {
      parts: "steps",
      model: "Step",
      order: { field: "place", descending: true },
      picture: "photo",
      turn: "timed",
      seconds: 45,
      opens: "page",
      fade: true,
      awake: false,
      said: ["parts", "order", "text", "turn", "seconds", "opens", "fade", "awake"],
    },
    says: [],
  });
  // The record's own pictures, which have an order and no text.
  const pictures = read("photos", recipes(undefined, "\n      photos: pictures"));
  expect(pictures.says).toEqual([]);
  expect(pictures.read).toMatchObject({ parts: "photos", turn: "hand" });
  expect(pictures.read).not.toHaveProperty("model");
});

test("what cannot be read is refused, and names the key", () => {
  const pictured = recipes(undefined, "\n      photos: pictures");
  const voiced = recipes("text: text, voice: sound");
  for (const [value, says, spec] of [
    ["{ order: place }", /needs "parts"/],
    ["title", /Recipe has no list or pictures field named "title"/],
    ["{ parts: steps, pace: 3 }", /pace/],
    ["{ parts: steps, order: text }", /"order" .* number, date or date-time field Step stores/],
    ["{ parts: steps, order: total }", /"order" .* "total" is not one/],
    ["{ parts: steps, order: nowhere }", /"nowhere" is not one/],
    ["{ parts: steps, text: photo }", /"text" .* string, text or markdown field of Step, or false/],
    ["{ parts: steps, text: true }", /or false for no text/],
    ["{ parts: steps, picture: text }", /"picture" .* picture field of Step, or false/],
    ["{ parts: steps, turn: slowly }", /"turn" .* hand, timed or sound/],
    ["{ parts: steps, turn: sound }", /"turn: sound" .* Step has no sound field/],
    ["{ parts: steps, sound: voice }", /"sound" .* sound field of Step, or false for no sound/],
    ["{ parts: steps, sound: text }", /"sound" .* sound field of Step, or false/, voiced],
    ["{ parts: steps, sound: true }", /or false for no sound/, voiced],
    [
      "{ parts: steps, sound: false, turn: sound }",
      /"turn: sound" .* "sound: false" says there is none/,
      voiced,
    ],
    [
      "steps",
      /2 fields that could be the sound of a part .*voice, tune/,
      recipes("text: text, voice: sound, tune: sound"),
    ],
    // A sound is heard with a part, never all there is of one.
    ["steps", /nothing to show/, recipes("voice: sound")],
    ["{ parts: photos, sound: voice }", /"sound" .* for a list of records/, pictured],
    ["{ parts: photos, turn: sound }", /"turn: sound" .* pictures, which have no sound/, pictured],
    ["{ parts: steps, opens: door }", /"opens" .* button or page/],
    ["{ parts: steps, turn: timed, seconds: 4 }", /whole number from 5 to 120/],
    ["{ parts: steps, turn: timed, seconds: 121 }", /whole number from 5 to 120/],
    ["{ parts: steps, turn: timed, seconds: 7.5 }", /whole number from 5 to 120/],
    ["{ parts: steps, seconds: 30 }", /write "turn: timed" too/],
    ["{ parts: steps, fade: sometimes }", /true or false/],
    ["{ parts: steps, text: false, picture: false }", /nothing to show/],
    ["steps", /2 fields that could be the text .*text, tip/, recipes("text: text, tip: markdown")],
    [
      "steps",
      /2 fields that could be the picture .*photo, plate/,
      recipes("text: text, photo: picture, plate: picture"),
    ],
    ["steps", /nothing to show/, recipes("name: string")],
    ["{ parts: photos, order: place }", /"order" .* for a list of records/, pictured],
    ["{ parts: photos, text: false }", /"text" .* for a list of records/, pictured],
    ["{ parts: photos, picture: photo }", /"picture" .* for a list of records/, pictured],
  ] as [string, RegExp, string?][]) {
    const found = read(value, spec);
    expect(found.read, value).toBeUndefined();
    expect(found.says.join("\n"), value).toMatch(says);
  }
});

test("a field called none is a field, and false is none", () => {
  const spec = recipes("text: text, none: string, photo: picture");
  expect(read("{ parts: steps, text: none }", spec).read?.text).toBe("none");
  expect(read("{ parts: steps, text: false }", spec).read).not.toHaveProperty("text");
  const named = applyOperation({ spec }, "setRecordRead", {
    page: "recipes",
    parts: "steps",
    text: "none",
  });
  expect(named).toMatchObject({
    ok: true,
    files: { ux: expect.stringContaining("text: none") },
  });
  expect(
    applyOperation({ spec }, "setRecordRead", { page: "recipes", parts: "steps", noText: true }),
  ).toMatchObject({ ok: true, files: { ux: expect.stringContaining("text: false") } });
});

test("a field's name cannot begin with an underscore, which keeps the view's address keys free", () => {
  expect(
    validateSpec({ path: "smithable.yml", text: recipes("_part: text") }).diagnostics.map(
      (d) => d.severity,
    ),
  ).toContain("error");
});

test("a part's sound is the one there is, the one named, or none", () => {
  const spec = recipes("text: text, voice: sound");
  expect(read("steps", spec)).toMatchObject({ read: { sound: "voice", turn: "hand" }, says: [] });
  expect(read("{ parts: steps, turn: sound }", spec)).toMatchObject({
    read: { sound: "voice", turn: "sound" },
    says: [],
  });
  expect(read("{ parts: steps, sound: false }", spec).read).not.toHaveProperty("sound");
  const two = recipes("text: text, voice: sound, none: sound");
  expect(read("{ parts: steps, sound: none, turn: timed }", two).read?.sound).toBe("none");
  expect(read("{ parts: steps, sound: false }", two)).toMatchObject({ says: [] });
});

const applied = (files: Record<string, unknown>, name: string, args: Record<string, unknown>) => {
  const result = applyOperation(files as never, name, args);
  if (!result.ok) throw new Error(result.message);
  return result.files as unknown as Record<string, string>;
};

test("setRecordRead writes, keeps, resets and takes away", () => {
  const spec = recipes();
  const set = (files: Record<string, unknown>, args: Record<string, unknown>) =>
    applied(files, "setRecordRead", { page: "recipes", ...args });
  const first = set({ spec }, { parts: "steps" });
  const head = "smithableUx: 0.1\npages:\n  recipes:\n    record:\n";
  expect(first.ux).toBe(`${head}      read: steps\n`);
  const more = set(first, { order: "place", turn: "timed", seconds: "45", fade: "true" });
  expect(more.ux).toBe(
    `${head}      read:\n        parts: steps\n        order: place\n        turn: timed\n        seconds: 45\n        fade: true\n`,
  );
  // What is left out stays; an empty one goes back to its default.
  const reset = set(more, { order: "", awake: false });
  expect(reset.ux).not.toContain("order");
  expect(reset.ux).toContain("seconds: 45");
  expect(reset.ux).toContain("awake: false");
  // The pace goes with the turning.
  expect(set(reset, { turn: "hand" }).ux).not.toContain("seconds");
  expect(set(more, { off: true }).ux).toBe("smithableUx: 0.1\n");
  for (const args of [
    { page: "recipes" },
    { page: "nowhere", parts: "steps" },
    { page: "recipes", off: true, turn: "hand" },
    { page: "recipes", parts: "steps", text: "text", noText: true },
    { page: "recipes", parts: "steps", turn: "timed", seconds: "soon" },
  ])
    expect(applyOperation({ spec }, "setRecordRead", args).ok, JSON.stringify(args)).toBe(false);
  // Other parts have other fields.
  const pictured = recipes(undefined, "\n      photos: pictures");
  const other = set({ spec: pictured, ux: more.ux }, { parts: "photos" });
  expect(other.ux).toContain("parts: photos");
  expect(other.ux).not.toContain("order");
});

test("the view follows its list and its fields, and goes with its list", () => {
  const spec = recipes();
  const ux =
    "smithableUx: 0.1\npages:\n  recipes:\n    record:\n      read: { parts: steps, order: -place, text: text }\n";
  const rename = (model: string, field: string, to: string, from = ux) =>
    applied({ spec, ux: from }, "renameField", { model, from: field, to }).ux;
  expect(rename("Recipe", "steps", "stages")).toContain("parts: stages");
  expect(rename("Recipe", "steps", "stages", ux.replace(/read: .*/, "read: steps"))).toContain(
    "read: stages",
  );
  expect(rename("Step", "place", "number")).toContain("order: -number");
  expect(rename("Step", "text", "words")).toContain("text: words");
  const gone = applied({ spec, ux }, "removeField", { model: "Step", field: "place" });
  expect(gone.ux).toContain("read: { parts: steps, text: text }");
  expect(applied({ spec, ux }, "removeField", { model: "Recipe", field: "steps" }).ux).toBe(
    "smithableUx: 0.1\n",
  );
});

test("a turn by the sound goes with the sound, and stays where there is another", () => {
  const head = "smithableUx: 0.1\npages:\n  recipes:\n    record:\n";
  const by = `${head}      read: { parts: steps, turn: sound }\n`;
  const named = `${head}      read: { parts: steps, sound: voice, turn: sound }\n`;
  const spec = recipes("text: text, voice: sound", "\n      photos: pictures");
  const two = recipes("text: text, voice: sound, tune: sound");
  const remove = (from: string, ux: string, field = "voice") =>
    applied({ spec: from, ux }, "removeField", { model: "Step", field }).ux;
  expect(remove(spec, by)).toContain("read: { parts: steps }");
  expect(remove(spec, named)).toContain("read: { parts: steps }");
  expect(remove(two, named)).toContain("read: { parts: steps, turn: sound }");
  expect(remove(spec, by, "place")).toContain("turn: sound");
  expect(
    applied({ spec, ux: named }, "renameField", { model: "Step", from: "voice", to: "told" }).ux,
  ).toContain("sound: told, turn: sound");
  // The operation: no sound, or parts that have none.
  const set = (args: Record<string, unknown>, ux = named) =>
    applied({ spec, ux }, "setRecordRead", { page: "recipes", ...args }).ux;
  expect(set({ noSound: true })).toContain("read: { parts: steps, sound: false }");
  expect(set({ noSound: true, turn: "timed" })).toContain("turn: timed");
  expect(set({ parts: "photos" })).toContain("read: { parts: photos }");
  expect(set({ sound: "" })).toContain("read: { parts: steps, turn: sound }");
  for (const args of [
    { sound: "voice", noSound: true },
    { noSound: true, turn: "sound" },
    { sound: "text" },
  ])
    expect(
      applyOperation({ spec, ux: named }, "setRecordRead", { page: "recipes", ...args }).ok,
      JSON.stringify(args),
    ).toBe(false);
});

test("parts every visitor may read, of records they may read only some of, are warned about", () => {
  const spec = recipes(undefined, "\n      status: draft | published");
  const ir = irOf(spec);
  const codes = (rule: string) => {
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { selfSignUp: true }\ndefaultAccess: shared\npublic:\n  pages: [recipes]\n  read:\n    - Recipe: { where: { status: published } }\n    - ${rule}\n`,
      },
      ir,
    );
    if (!auth.auth) throw new Error(JSON.stringify(auth.diagnostics));
    return validateUx(
      {
        path: "smithable.ux.yml",
        text: "smithableUx: 0.1\npages:\n  recipes:\n    record: { read: steps }\n",
      },
      ir,
      [],
      auth.auth,
    ).diagnostics.map((d) => d.code);
  };
  expect(codes("Step")).toEqual(["parts-without-rule"]);
  expect(codes("Step: { where: { shown: true } }")).toEqual([]);
});
