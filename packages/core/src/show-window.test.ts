import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";
import { validateAuth } from "./auth.js";
import { validateContent } from "./content.js";
import { WINDOW_KEY, windowWords } from "./show-window.js";
import { validateSpec } from "./spec.js";

// A model's show window, step 1: the key, setWindow, validation (docs/design/show-window.md §3, §10).
const spec = (film = "") => `smithable: 0.1
app: { name: Cinema }
models:
  Film:
${film}    fields:
      title: string!
      poster: picture
pages:
  films: { crud: Film }
`;
const auth = (roles: string, extra = "") => `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: shared
defaultRole: member
roles:
  admin: all
${roles}${extra}`;
const read = (film: string) => validateSpec({ path: "smithable.yml", text: spec(film) });
const warnings = (film: string, roles: string, extra = "") => {
  const ir = read(film).ir;
  if (!ir) throw new Error("invalid spec");
  return validateAuth({ path: "smithable.auth.yml", text: auth(roles, extra) }, ir)
    .diagnostics.filter((d) => d.code === "window-hides-nothing")
    .map((d) => d.message);
};

test("window: true is read into the model; false and unsaid leave it off", () => {
  expect(WINDOW_KEY).toBe("window");
  expect(read("    window: true\n").ir?.models[0]?.window).toBe(true);
  expect(read("    window: false\n").ir?.models[0]?.window).toBeUndefined();
  expect(read("").ir?.models[0]?.window).toBeUndefined();
  // Only true or false.
  expect(read("    window: soon\n").diagnostics.some((d) => d.severity === "error")).toBe(true);
});

test("setWindow turns it on and off; off asks first; on then off gives the spec back (undo)", () => {
  const files = { spec: spec(), auth: auth("  member: { pages: all }\n") };
  const on = applyOperation(files, "setWindow", { model: "Film", window: true });
  if (!on.ok) throw new Error(on.message);
  expect(on.files.spec).toContain("    window: true\n");
  expect(on.destructive).toBe(false);
  const off = applyOperation(on.files, "setWindow", { model: "Film", window: false });
  if (!off.ok) throw new Error(off.message);
  // Turning it off removes the times, so records outside theirs appear at once: asked first.
  expect(off.destructive).toBe(true);
  expect(off.files.spec).toBe(files.spec);
});

test("setWindow refuses User, a model that is not there, and a change to what is already so", () => {
  const files = { spec: spec(), auth: auth("  member: { pages: all }\n") };
  const message = (args: { model: string; window: boolean }, f: ProjectFiles = files) => {
    const r = applyOperation(f, "setWindow", args);
    return r.ok ? "applied" : r.message;
  };
  expect(message({ model: "User", window: true })).toContain("User is the people who sign in");
  expect(message({ model: "Show", window: true })).toContain('There is no model named "Show"');
  expect(message({ model: "Film", window: false })).toContain(
    "Film records have no time to appear and go.",
  );
  const on = applyOperation(files, "setWindow", { model: "Film", window: true });
  if (!on.ok) throw new Error(on.message);
  expect(message({ model: "Film", window: true }, on.files)).toContain("already");
  // User cannot be written as a model at all, window or not.
  const user = validateSpec({
    path: "smithable.yml",
    text: spec().replace(
      "  Film:\n",
      "  User:\n    window: true\n    fields: { a: string }\n  Film:\n",
    ),
  });
  expect(user.diagnostics.map((d) => d.code)).toContain("reserved-name");
});

test("a window that keeps nobody out is a warning; one a reader or a visitor is kept from is not", () => {
  const on = "    window: true\n";
  // Shared, and the member may change films too: everyone who reads may change.
  expect(warnings(on, "  member: { pages: all, write: [Film] }\n")).toEqual([
    "Film records have a time to appear and go, but everyone who may read them may also change them: outside their times they would be hidden from nobody.",
  ]);
  // Shared, the member reads but may not change: kept out.
  expect(warnings(on, "  member: { pages: all }\n")).toEqual([]);
  // Visitors read films: kept out.
  expect(
    warnings(
      on,
      "  member: { pages: all, write: [Film] }\n",
      "public:\n  pages: [films]\n  read: [Film]\n",
    ),
  ).toEqual([]);
  // No window, no warning.
  expect(warnings("", "  member: { pages: all, write: [Film] }\n")).toEqual([]);
});

test("the words for What it does and --explain", () => {
  expect(windowWords("Film", "Films")).toBe(
    "A film may have a time to appear and a time to go. Outside them only the people who may change films see it.",
  );
  expect(windowWords("Offer", "Offers")).toBe(
    "An offer may have a time to appear and a time to go. Outside them only the people who may change offers see it.",
  );
});

test("setWindow gives the window's words in the content files, for the maker to change, and takes them back (T3088)", () => {
  const content = "smithableContent: 0.1\nlanguage: en\nlanguages: [sv]\n";
  const files = {
    spec: spec(),
    auth: auth("  member: { pages: all }\n"),
    content,
    translations: { sv: "smithableContent: 0.1\n" },
  };
  const on = applyOperation(files, "setWindow", { model: "Film", window: true });
  if (!on.ok) throw new Error(on.message);
  expect(on.files.content).toContain(
    "models:\n  Film:\n    window:\n      title: On show\n      from: From\n      until: Until\n",
  );
  expect(on.files.translations?.sv).toContain("title: Visas");
  // A maker's own word is kept and read; on a model with no window it is refused.
  const changed = (on.files.content ?? "").replace("title: On show", "title: Showing");
  const ir = validateSpec({ path: "smithable.yml", text: on.files.spec }).ir;
  if (!ir) throw new Error("invalid spec");
  const read = validateContent({ path: "smithable.content.yml", text: changed }, ir);
  expect(read.content?.models.Film?.window).toEqual({
    title: "Showing",
    from: "From",
    until: "Until",
  });
  const plain = validateSpec({ path: "smithable.yml", text: spec() }).ir;
  if (!plain) throw new Error("invalid spec");
  const none = validateContent({ path: "smithable.content.yml", text: changed }, plain);
  expect(none.diagnostics.map((d) => d.message).join(" ")).toContain("has no show window");
  // Off takes them back, from every file: on then off gives the files back (undo).
  const off = applyOperation(on.files, "setWindow", { model: "Film", window: false });
  if (!off.ok) throw new Error(off.message);
  expect(off.files.content).toBe(content);
  expect(off.files.translations).toEqual(files.translations);
});
