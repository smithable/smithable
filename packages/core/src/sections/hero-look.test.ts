import { expect, test } from "vitest";
import { applyOperation } from "../apply.js";
import { validateAuth } from "../auth.js";
import { validateSpec } from "../spec.js";
import { validateUx } from "../ux.js";

const files = import.meta.glob("../../../../examples/booking/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const file = (name: string) =>
  Object.entries(files).find(([path]) => path.endsWith(`/${name}`))?.[1] as string;
const spec = file("smithable.yml");
const authText = file("smithable.auth.yml");
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
if (!ir) throw new Error("the booking starter does not read");
const auth = validateAuth({ path: "smithable.auth.yml", text: authText }, ir).auth;
const read = (hero: string) =>
  validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: ${hero}\n`,
    },
    ir,
    [],
    auth,
  );
const message = (hero: string) => read(hero).diagnostics[0]?.message;

test("a hero's inset layout, overlay, facts and line from the contact section (look-gap §4)", () => {
  const said = read("{ layout: inset, facts: [Instructor, ClassType], eyebrow: address }");
  expect(said.diagnostics).toEqual([]);
  expect(said.ux?.pages.home?.looks?.hero).toEqual({
    layout: "inset",
    facts: ["Instructor", "ClassType"],
    eyebrow: "address",
  });
  expect(read("{ layout: photo, overlay: brand }").ux?.pages.home?.looks?.hero?.overlay).toBe(
    "brand",
  );
  expect(read("{ layout: cover, overlay: paper }").ux?.pages.home?.looks?.hero?.overlay).toBe(
    "paper",
  );
  expect(message("{ layout: split, overlay: dark }")).toBe(
    '"overlay" goes with cover or photo, where the text stands on the picture.',
  );
  expect(message("{ layout: cover, overlay: none }")).toBe(
    'The text of hero on page "home" stands on the picture; brand, dark or paper keeps it readable.',
  );
  expect(message("{ facts: [Booking] }")).toBe(
    "home is public, and visitors may not read Booking: its count would show what they may not see.",
  );
  expect(message("{ facts: [Teacher] }")).toBe('There is no model named "Teacher".');
});

test("a picture across the hero names its own point for a phone (T3532)", () => {
  for (const layout of ["cover", "photo", "centered", "tiles"])
    expect(read(`{ layout: ${layout}, phoneFocal: right }`).diagnostics, layout).not.toContainEqual(
      expect.objectContaining({ code: "invalid-key" }),
    );
  expect(message("{ layout: split, phoneFocal: right }")).toBe(
    '"phoneFocal" goes with cover, photo, centered, tiles, where the picture is cut to the hero\'s shape.',
  );
  expect(message("{ layout: photo, phoneFocal: 72% }")).toBe(
    '"phoneFocal" of the look of hero on page "home" is one of center, top, bottom, left, right.',
  );
  const set = (ux: string, key: string, value: string) => {
    const done = applyOperation({ spec, auth: authText, ux }, "setSectionLook", {
      page: "home",
      section: "hero",
      key,
      value,
    });
    if (!done.ok) throw new Error(done.message);
    return done.files.ux as string;
  };
  const photo = set("smithableUx: 0.1\n", "layout", "photo");
  const right = set(photo, "phoneFocal", "right");
  expect(right).toContain("phoneFocal: right");
  // Taken away by its default, and by a layout that does not cut the picture.
  expect(set(right, "phoneFocal", "default")).toBe(photo);
  expect(set(right, "layout", "cover")).toContain("phoneFocal: right");
  expect(set(right, "layout", "split")).not.toContain("phoneFocal");
});

test("setSectionLook writes a hero's facts as a list of models", () => {
  const files = { spec, auth: authText, ux: "smithableUx: 0.1\n" };
  const set = applyOperation(files, "setSectionLook", {
    page: "home",
    section: "hero",
    key: "facts",
    value: "Instructor ClassType",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toMatch(/facts:[\s\S]*Instructor[\s\S]*ClassType/);
  // A model visitors may not read is refused on the public home page.
  expect(
    applyOperation(files, "setSectionLook", {
      page: "home",
      section: "hero",
      key: "facts",
      value: "Booking",
    }).ok,
  ).toBe(false);
});

test("an auth change that closes a model the public hero shows is refused (T3007)", () => {
  const set = applyOperation({ spec, auth: authText, ux: "smithableUx: 0.1\n" }, "setSectionLook", {
    page: "home",
    section: "hero",
    key: "facts",
    value: "Instructor ClassType",
  });
  if (!set.ok) throw new Error(set.message);
  // The ux file is checked against the auth file as the operation leaves it, not as it was.
  const closed = applyOperation(set.files, "setPublic", { read: ["ClassType"] });
  expect(closed.ok).toBe(false);
  expect(closed.ok ? "" : closed.message).toContain("smithable.ux.yml");
  expect(applyOperation(set.files, "setPublic", { read: ["ClassType", "Instructor"] }).ok).toBe(
    true,
  );
});

test("a hero's height: auto or full (A 215)", () => {
  expect(read("{ layout: photo, height: auto }").ux?.pages.home?.looks?.hero?.height).toBe("auto");
  expect(read("{ layout: split, height: full }").ux?.pages.home?.looks?.hero?.height).toBe("full");
  expect(message("{ height: tall }")).toBe(
    '"height" of the look of hero on page "home" is one of auto, full.',
  );
});
