// @vitest-environment jsdom

import { areaChoices, emptyUx, type UxIR } from "@smithable/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, onTestFinished, test, vi } from "vitest";
import { api, type Project } from "./api";
import type { Spec } from "./engine";
import { FirstLook } from "./FirstLook";
import { lookSeed, themeChosen } from "./first-look";

vi.mock("./api", () => ({
  api: { pictureStyles: () => new Promise(() => {}), chooseTheme: vi.fn() },
}));
vi.mock("@smithable/adapter-tanstack/themes", () => ({}));

const names = ["nordic", "craft", "navy", "editorial"];
const project = {
  name: "app",
  files: {},
  themes: names.map((name) => ({ name, source: "built-in", font: "Inter", thumbnail: "" })),
  ownThemes: [],
} as unknown as Project;
// An app smithable new made with --area trades: its first look's preset and face, and the area.
const made = (preset: string): Spec => {
  const ux: UxIR = emptyUx();
  ux.theme = { ...ux.theme, preset, font: "Instrument Sans", area: "trades" };
  return { ux };
};
const none = () => {};
const picker = (spec: Spec, seed?: number) =>
  renderToStaticMarkup(
    <FirstLook
      project={project}
      spec={spec}
      preset={spec.ux?.theme.preset ?? "modern"}
      aiBadge={undefined}
      {...(seed !== undefined ? { seed } : {})}
      onRefresh={async () => {}}
      onKeep={async () => true}
      onClose={none}
    />,
  );
// The suggested looks in the order shown, each with whether it is pressed.
const suggested = (html: string) =>
  [...html.matchAll(/aria-pressed="(true|false)" aria-label="Try (\w+) with/g)].map(
    ([, pressed, name]) => `${name}${pressed === "true" ? " (in use)" : ""}`,
  );

test("the picker's order follows the caller's seed, the same as smithable new's for it", () => {
  const [usual, distinctive] = areaChoices("trades");
  expect(picker(made(usual.preset))).toContain("Suggested for trades");
  expect(suggested(picker(made(usual.preset)))).toEqual(["Nordic (in use)", "Craft"]);
  // new --area trades --seed 1 made the distinctive look; the caller's seed 1 lists it first.
  expect(areaChoices("trades", 1)[0]).toEqual(distinctive);
  expect(suggested(picker(made(distinctive.preset), 1))).toEqual(["Craft (in use)", "Nordic"]);
});

test("reopened without a seed, an app on its distinctive look: usual first, its own still in use, Keep writes nothing", () => {
  expect(suggested(picker(made("craft")))).toEqual(["Nordic", "Craft (in use)"]);
  // The face the app set itself is the one each suggestion names, not the preset's own (Inter).
  expect(picker(made("craft"))).toContain('aria-label="Try Craft with Instrument Sans"');
  expect(picker(made("craft"))).toContain('aria-label="Try Nordic with Instrument Sans"');
  expect(picker(made("craft"))).not.toContain("with Inter");
  expect(themeChosen("craft", "craft", undefined)).toBe(false);
  expect(themeChosen("nordic", "craft", undefined)).toBe(true);
  expect(themeChosen("craft", "craft", "Inter")).toBe(true);
});

test("Keep without a change does not call chooseTheme", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const onKeep = vi.fn(async (_revision, steps: ((revision: string) => Promise<unknown>)[]) => {
    for (const step of steps) await step("r1");
    return true;
  });
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  await act(async () =>
    root.render(
      <FirstLook
        project={project}
        spec={made("craft")}
        preset="craft"
        aiBadge={undefined}
        onRefresh={async () => {}}
        onKeep={onKeep}
        onClose={none}
      />,
    ),
  );
  const button = [...container.querySelectorAll("button")].find((item) =>
    item.textContent?.includes("Keep this look"),
  );
  if (!button) throw new Error("Missing Keep button");
  await act(async () => button.click());
  expect(onKeep).toHaveBeenCalledOnce();
  expect(api.chooseTheme).not.toHaveBeenCalled();
});

test("no area, no suggestions; the seed is read from the address only as a whole number", () => {
  expect(picker({ ux: emptyUx() })).not.toContain("Suggested for");
  expect(lookSeed("?lookSeed=1")).toBe(1);
  expect(lookSeed("?lookSeed=0&x=2")).toBe(0);
  for (const bad of ["", "?lookSeed=", "?lookSeed=-1", "?lookSeed=1.5", "?lookSeed=a"])
    expect(lookSeed(bad), bad).toBeUndefined();
});

test("the theme the app began with is the first card, the rest keep the gallery's order", () => {
  const cards = (html: string) =>
    [...html.matchAll(/aria-label="Use (\w+) theme"/g)].map(([, name]) => name);
  expect(cards(picker(made("navy")))).toEqual(["Navy", "Nordic", "Craft", "Editorial"]);
});
