// What the public site's top bar shows (docs/design/page-sections.md §4, T3868).
import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { validateSpec } from "./spec.js";
import { validateUx } from "./ux.js";

const spec = `smithable: 0.1
app: { name: Site }
models: { Item: { fields: { name: string! } } }
pages:
  home: { route: /, landing: { hero: } }
  items: { crud: Item }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
const read = (text: string) => {
  if (!ir) throw new Error("no ir");
  return validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${text}` }, ir);
};

test("a part of the top bar is shown unless the file says false, beside the header's look", () => {
  expect(read("").ux?.header).toBeUndefined();
  expect(read("header: { bar: true, menu: true }\n").ux?.header).toBeUndefined();
  const r = read("header: { bar: false, look: translucent, signIn: false }\n");
  expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(r.ux?.header).toEqual({ bar: false, look: "translucent", signIn: false });
  expect(r.ux?.pages.home?.header).toEqual({ look: "translucent" });
  expect(read("header: { menu: hidden }\n").diagnostics).toHaveLength(1);
  expect(read("header: { logo: false }\n").diagnostics).toHaveLength(1);
});

test("setSiteHeader keeps the other choices while the bar is off, and show leaves no trace", () => {
  let files: Parameters<typeof applyOperation>[0] = { spec };
  const set = (part: string, shown: string) => {
    const done = applyOperation(files, "setSiteHeader", { part, shown });
    if (!done.ok) throw new Error(`setSiteHeader ${part} ${shown} was refused`);
    files = done.files;
    return files.ux ?? "";
  };
  set("signIn", "hide");
  set("menu", "hide");
  expect(read(set("bar", "hide").replace("smithableUx: 0.1", "")).ux?.header).toEqual({
    signIn: false,
    menu: false,
    bar: false,
  });
  expect(read(set("bar", "show").replace("smithableUx: 0.1", "")).ux?.header).toEqual({
    signIn: false,
    menu: false,
  });
  set("menu", "show");
  expect(set("signIn", "show")).not.toContain("header");
});

test("an app with no public site has no top bar to choose for; a page in the site's frame is one", () => {
  const plain = spec.replace("  home: { route: /, landing: { hero: } }\n", "");
  const args = { part: "bar", shown: "hide" };
  expect(applyOperation({ spec: plain }, "setSiteHeader", args).ok).toBe(false);
  const ux = "smithableUx: 0.1\npages: { items: { frame: site } }\n";
  expect(applyOperation({ spec: plain, ux }, "setSiteHeader", args).ok).toBe(true);
});
