import { describe, expect, it } from "vitest";
import pinned from "./__fixtures__/pinned-cards-v1.yml?raw";
import { applyOperation, type ProjectFiles } from "./apply.js";
import { readProject } from "./read-project.js";

const NAME = "pinned-cards-v1";
const spec = `smithable: 0.1
app: { name: Finds }
models:
  Find: { fields: { name: string!, price: money, photo: picture, about: text, place: string } }
  Visit: { fields: { title: string!, on: date } }
pages:
  home:
    route: /
    landing:
      hero:
      finds: { records: Find }
      visits: { records: Visit }
      all: { records: Find, view: table }
`;
const after = (files: ProjectFiles, op: string, args: Record<string, unknown>) => {
  const done = applyOperation(files, op, args);
  if (!done.ok) throw new Error(`${done.message} ${done.diagnostics.map((d) => d.message)}`);
  return done;
};
const look = (section: string, value = NAME) => ({ page: "home", section, key: "drawing", value });
const withDrawing = () => after({ spec }, "addDrawing", { name: NAME, text: pinned });

describe("a section's drawing", () => {
  it("is added as a file of the project's, and chosen by its name", () => {
    const added = withDrawing();
    expect(added.added).toEqual([{ path: `drawings/${NAME}.yml`, text: pinned }]);
    expect(added.files.drawings?.map((d) => d.name)).toEqual([NAME]);
    const drawn = after(added.files, "setSectionLook", look("finds"));
    expect(drawn.files.ux).toMatch(/finds:\s+(\{ )?drawing: pinned-cards-v1/);
    expect(drawn.description).toContain(
      "drawn when it shows at least 3 records, a picture and a price on each, a title of at most 60 characters",
    );
    expect(drawn.destructive).toBe(false);
    // Taken off, the files are as they were before it was chosen.
    const off = after(drawn.files, "setSectionLook", look("finds", "default"));
    expect(off.files.ux ?? "").not.toContain("drawing");
  });

  it("keeps the section's other looks beneath it", () => {
    const list = after(withDrawing().files, "setSectionLook", {
      ...look("finds", "list"),
      key: "layout",
    });
    const drawn = after(list.files, "setSectionLook", look("finds"));
    const off = after(drawn.files, "setSectionLook", look("finds", "default"));
    expect(off.files.ux).toBe(list.files.ux);
  });

  it.each([
    [
      "visits",
      "a picture and a price on each|each record needs a picture and a price, and the section's cards have none: give Visit",
    ],
    ["all", "records shown as cards"],
    ["hero", 'A hero section has no "drawing"'],
  ])("is refused for %s, with the reason", (section, said) => {
    const done = applyOperation(withDrawing().files, "setSectionLook", look(section));
    expect(done.ok).toBe(false);
    if (!done.ok) expect(done.message).toMatch(new RegExp(said));
  });

  it("needs a badge that differs: one value shown is no badge, with a title or without", () => {
    const text = pinned
      .replace("needs: [picture, amount]", "needs: [badge]")
      .replace("limits: {", "limits: { badge: 20,")
      .replace("    - { slot: line", "    - { slot: badge }\n    - { slot: line");
    const chosen = (section: string) => {
      const badged = spec
        .replace("place: string }", "place: string, state: new | worn }")
        .replace("{ records: Visit }", "{ records: Find, where: { state: new } }");
      const added = after({ spec: badged }, "addDrawing", { name: NAME, text });
      return applyOperation(added.files, "setSectionLook", look(section));
    };
    expect(chosen("finds").ok).toBe(true);
    const same = chosen("visits");
    expect(!same.ok && same.message).toContain("shows more than one value of");
  });

  it("is refused under a name the project has, or does not have", () => {
    const again = applyOperation(withDrawing().files, "addDrawing", { name: NAME, text: pinned });
    expect(!again.ok && again.message).toContain("pinned-cards-v2");
    // Nor by way of a folder, which would write the same file.
    const other = { name: `other/${NAME}`, text: pinned };
    const around = applyOperation(withDrawing().files, "addDrawing", other);
    expect(!around.ok && around.message).toContain("no drawing's name");
    const none = applyOperation({ spec }, "setSectionLook", look("finds"));
    expect(!none.ok && none.message).toContain('no drawing "pinned-cards-v1"');
  });

  it("is refused when its file is not in order, saying where", () => {
    const text = pinned.replace("items: 3", "items: 0").replace("for: records", "for: prices");
    const done = applyOperation({ spec }, "addDrawing", { name: NAME, text });
    expect(!done.ok && done.message).toMatch(/drawings\/pinned-cards-v1\.yml:\d+:\d+/);
  });

  it("stops nothing when the file is gone or damaged, or the field is taken away", () => {
    const ux = `smithableUx: 0.1\npages:\n  home:\n    sections:\n      finds: { drawing: ${NAME} }\n`;
    const said = (texts: { spec?: string; drawings?: Record<string, string> }) => {
      const read = readProject({ spec, ux, ...texts });
      expect(read.ux?.pages.home?.looks?.finds?.drawing).toBe(NAME);
      const all = read.files.flatMap((f) => f.diagnostics);
      expect(all.filter((d) => d.severity === "error")).toEqual([]);
      return all.map((d) => d.message).join("\n");
    };
    const path = `drawings/${NAME}.yml`;
    expect(said({})).toBe("");
    expect(said({ drawings: {} })).toContain(`no drawing that can be read in ${path}`);
    expect(said({ drawings: { [path]: "smithableDrawing: 9\n" } })).toContain("can be read");
    expect(said({ drawings: { [path]: pinned } })).toBe("");
    expect(
      said({ spec: spec.replace(" price: money,", ""), drawings: { [path]: pinned } }),
    ).toContain("needs a price, and the section's cards have none: give Find a money field");
    const gone = after({ spec, ux, drawings: withDrawing().files.drawings ?? [] }, "removeField", {
      model: "Find",
      field: "photo",
    });
    expect(gone.files.ux).toContain(NAME);
  });

  it("is never a theme's or another kind of section's to give", () => {
    const ux = `smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { drawing: ${NAME} }\n`;
    const read = readProject({ spec, ux, drawings: {} });
    expect(read.files.flatMap((f) => f.diagnostics).map((d) => d.severity)).toContain("error");
  });
});
