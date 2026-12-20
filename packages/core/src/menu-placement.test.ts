// The menu's placement and background (T4299): the ux key, its operations, the refused pair and a
// theme's default under the app's and the page's own.
import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { validateSpec } from "./spec.js";
import { builtInThemes, type ThemeIR } from "./theme.js";
import { validateUx } from "./ux.js";
import { MENU_PLACEMENTS, MENU_TONES, uxChoiceProblem } from "./ux-capabilities.js";

const spec = `smithable: 0.1
app: { name: Site }
models:
  Item: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero:
  items: { crud: Item }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
const read = (text: string, themes?: ThemeIR[]) => {
  if (!ir) throw new Error("no ir");
  return validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${text}` }, ir, themes);
};
const errors = (r: ReturnType<typeof read>) => r.diagnostics.filter((d) => d.severity === "error");

test("the ux file says the menu's placement and background, for the app and for a page", () => {
  const r = read(
    "menu: { placement: top, tone: soft }\npages:\n  items:\n    menu: { placement: none, tone: contrast }\n",
  );
  expect(errors(r)).toEqual([]);
  expect(r.ux?.menu).toEqual({ placement: "top", tone: "soft" });
  expect(r.ux?.pages.items?.menu).toEqual({ placement: "none", tone: "contrast" });
  // Auto is a choice of its own, kept as said.
  expect(read("menu: { placement: auto }\n").ux?.menu).toEqual({ placement: "auto" });
  // Unsaid stays unsaid, and the legacy keys are read as before.
  const legacy = read("navigation: topbar\nchrome: dark\n");
  expect(legacy.ux?.menu).toBeUndefined();
  expect(legacy.ux?.navigation).toBe("topbar");
  expect(legacy.ux?.chrome).toBe("dark");
  expect(errors(read("menu: { placement: left }\n")).map((d) => d.code)).toEqual(["invalid-value"]);
  expect(errors(read("menu: { tone: pink }\n")).map((d) => d.code)).toEqual(["invalid-value"]);
  expect(errors(read("menu: { colour: soft }\n")).map((d) => d.code)).toEqual(["unknown-key"]);
});

test("Side is refused for a page in the public site's frame, with the reason", () => {
  const landing = errors(read("pages:\n  home:\n    menu: { placement: side }\n"));
  expect(landing.map((d) => d.code)).toEqual(["invalid-value"]);
  expect(landing[0]?.message).toContain("public site's frame");
  const framed = errors(read("pages:\n  items:\n    frame: site\n    menu: { placement: side }\n"));
  expect(framed).toHaveLength(1);
  // Top, none and auto are fine there, and Side on a workspace page.
  for (const placement of ["top", "none", "auto"])
    expect(errors(read(`pages:\n  home:\n    menu: { placement: ${placement} }\n`))).toEqual([]);
  expect(errors(read("pages:\n  items:\n    menu: { placement: side }\n"))).toEqual([]);
  // The control says it too, for the page it stands on.
  expect(
    uxChoiceProblem("pageMenuPlacement", "side", { kind: "landing", siteFrame: true }),
  ).toMatch(/top bar/);
  expect(uxChoiceProblem("pageMenuPlacement", "top", { kind: "landing", siteFrame: true })).toBe(
    undefined,
  );
  expect(uxChoiceProblem("pageMenuTone", "soft", { kind: "crud" })).toBeUndefined();
});

test("setMenuPlacement and setMenuTone write, keep auto, and take the key away on inherit", () => {
  let files = { spec };
  const apply = (name: string, args: Record<string, unknown>) => {
    const done = applyOperation(files, name, args);
    if (!done.ok) throw new Error(done.message);
    files = done.files as typeof files;
    return (files as { ux?: string }).ux ?? "";
  };
  expect(apply("setMenuPlacement", { placement: "none" })).toContain("placement: none");
  expect(apply("setMenuTone", { tone: "soft" })).toContain("tone: soft");
  expect(apply("setMenuPlacement", { placement: "side", page: "items" })).toMatch(
    /items:[\s\S]*menu:[\s\S]*placement: side/,
  );
  // Auto is written; it is not a reset.
  expect(apply("setMenuPlacement", { placement: "auto" })).toContain("placement: auto");
  // Inherit removes the key, and an emptied menu with it; the page's own stays.
  apply("setMenuPlacement", { placement: "inherit" });
  const withoutApp = apply("setMenuTone", { tone: "inherit" });
  expect(withoutApp).not.toMatch(/^menu:/m);
  expect(withoutApp).toContain("placement: side");
  expect(apply("setMenuPlacement", { placement: "default", page: "items" })).not.toContain("menu");
  expect(applyOperation(files, "setMenuPlacement", { placement: "left" }).ok).toBe(false);
  expect(applyOperation(files, "setMenuPlacement", { placement: "top", page: "nope" }).ok).toBe(
    false,
  );
  expect(applyOperation(files, "setMenuPlacement", { placement: "side", page: "home" }).ok).toBe(
    false,
  );
});

test("a theme's menu default is the app's until the app or a page says its own", () => {
  const base = builtInThemes()[0];
  if (!base) throw new Error("no theme");
  const quiet: ThemeIR = {
    ...base,
    name: "quiet",
    source: "project",
    defaults: { app: { menu: { placement: "top", tone: "soft" } } },
  };
  const themes = [quiet];
  const under = (text: string) => read(`theme: { preset: quiet }\n${text}`, themes);
  expect(under("").ux?.menu).toEqual({ placement: "top", tone: "soft" });
  // The app's own wins, per key; an explicit auto is not the theme's top.
  expect(under("menu: { placement: auto }\n").ux?.menu).toEqual({
    placement: "auto",
    tone: "soft",
  });
  expect(under("menu: { placement: side }\n").ux?.menu?.placement).toBe("side");
  // Without the theme, nothing is said.
  expect(read("").ux?.menu).toBeUndefined();
});

test("the closed words are the ones the schema and the controls list", () => {
  expect(MENU_PLACEMENTS).toEqual(["auto", "top", "side", "none"]);
  expect(MENU_TONES).toEqual(["match", "plain", "soft", "contrast"]);
});
