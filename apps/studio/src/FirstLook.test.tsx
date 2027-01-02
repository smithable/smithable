// @vitest-environment jsdom

import { areaChoices, emptyUx, type UxIR } from "@smithable/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, onTestFinished, test, vi } from "vitest";
import { api, type LookChoices, type PictureStyles, type Project } from "./api";
import type { Spec } from "./engine";
import { FirstLook, TOLD_MS } from "./FirstLook";
import { lookSeed } from "./first-look";

vi.mock("./api", () => ({
  api: {
    pictureStyles: vi.fn(() => new Promise(() => {})),
    lookChoices: vi.fn(() => new Promise(() => {})),
    chooseTheme: vi.fn(),
    choosePictureStyle: vi.fn(async () => ({ ok: true })),
  },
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
// The themes of the list that suits the app, in the order shown.
const best = (html: string) =>
  [
    ...(/aria-label="Best themes"(.*?)<\/ul>/.exec(html)?.[1] ?? "").matchAll(
      /aria-label="Use (\w+) theme"/g,
    ),
  ].map(([, name]) => name);

test("the picker's order follows the caller's seed, the same as smithable new's for it", () => {
  const [usual, distinctive] = areaChoices("trades");
  expect(picker(made(usual.preset))).toContain("Best for trades");
  expect(best(picker(made(usual.preset)))).toEqual(["Nordic", "Craft"]);
  // new --area trades --seed 1 made the distinctive look; the caller's seed 1 lists it first.
  expect(areaChoices("trades", 1)[0]).toEqual(distinctive);
  expect(best(picker(made("navy"), 1))).toEqual(["Navy", "Craft", "Nordic"]);
});

test("the app's own theme is on top of those that suit it, each theme shown once", () => {
  const html = picker(made("craft"));
  expect(best(html)).toEqual(["Craft", "Nordic"]);
  expect(html.match(/aria-label="Use Craft theme"/g)).toHaveLength(1);
  expect(html).toContain("· Chosen");
});

test("Keep without a change does not call chooseTheme", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.mocked(api.pictureStyles).mockResolvedValueOnce({ styles: [] });
  vi.mocked(api.lookChoices).mockRejectedValueOnce(new Error("No such address."));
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
  expect(picker({ ux: emptyUx() })).not.toContain("Best for");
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

const style = (id: string, kind: PictureStyles["styles"][number]["kind"], kept = 0) => ({
  id,
  name: id,
  line: "",
  ...(kind ? { kind } : {}),
  kept,
  total: 3,
  generated: kind === "photograph" ? 0 : 3,
  previews: [{ src: `/${id}.webp`, alt: id }],
});
/** The picker as it stands once the service has said what suits the app. */
async function opened(
  choices: LookChoices | Promise<LookChoices>,
  current = "photographs",
  styles: Promise<unknown> = Promise.resolve(),
) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const answers = (offered?: string[], suits = Promise.resolve(choices)) => {
    vi.mocked(api.pictureStyles).mockReturnValueOnce(
      styles.then(() => ({
        offer: "o",
        current,
        styles: [
          style("photographs", "photograph"),
          style("lifelike", "ai-realistic"),
          style("pastel", "ai-drawn", 1),
        ].filter((s) => !offered || offered.includes(s.id)),
      })),
    );
    vi.mocked(api.lookChoices).mockReturnValueOnce(suits);
  };
  answers();
  vi.mocked(api.choosePictureStyle).mockClear();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });
  const draw = (revision: string) =>
    root.render(
      <FirstLook
        project={{ ...project, revision, lookProject: revision } as Project}
        spec={made("craft")}
        preset="craft"
        aiBadge={undefined}
        onRefresh={async () => {}}
        onKeep={async (revision, steps) => {
          for (const step of steps) await step(revision);
          return true;
        }}
        onClose={none}
      />,
    );
  await act(async () => draw("r0"));
  /** The app changed under the open window, as the build's own later writes do. */
  let changes = 0;
  const change = (offered?: string[], suits?: Promise<LookChoices>) => {
    answers(offered, suits);
    return act(async () => draw(`r${++changes}`));
  };
  const window = container.querySelector(".first-look") as HTMLElement;
  const button = (text: string) =>
    [...container.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
  const press = (text: string) =>
    act(async () => {
      const found = button(text);
      if (!found) throw new Error(`no button ${text}`);
      found.click();
    });
  return { window, button, press, change };
}
const examples: NonNullable<LookChoices["examples"]> = [
  { kind: "ai-realistic", src: "/real.webp", alt: "A class" },
  { kind: "ai-drawn", src: "/drawn.webp", alt: "A class, drawn" },
];

test("no photographs that fit: the kind is asked after the theme, on a phone's whole screen, and answered first", async () => {
  const { window, button, press } = await opened({
    subject: "a painting firm",
    photographs: "missing",
    examples,
  });
  expect(window.className).toBe("first-look");
  expect(button("Change")).toBeUndefined();
  await press("Next: pictures");
  expect(window.classList).toContain("first-look-whole");
  expect(window.textContent).toContain("no real photographs that suit a painting firm yet");
  for (const answer of [
    "AI pictures that look real",
    "AI pictures that are drawn",
    "No pictures for now",
  ])
    expect(button(answer)?.getAttribute("aria-pressed"), answer).toBe("false");
  expect(button("Photographs")).toBeUndefined();
  // The badge a visitor would see is on the realistic example alone.
  expect(window.querySelectorAll('[aria-label="AI generated"]')).toHaveLength(1);
  expect(button("Keep this look")?.disabled).toBe(true);
  await press("AI pictures that are drawn");
  await press("Keep this look");
  expect(vi.mocked(api.choosePictureStyle).mock.calls.map(([id]) => id)).toEqual(["pastel"]);
});

test("Keep waits for what suits the app, so that a slow answer still asks, and only so long", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  let tell: (choices: LookChoices) => void = () => {};
  const late = new Promise<LookChoices>((resolve) => {
    tell = resolve;
  });
  const { button } = await opened(late);
  expect(button("Keep this look")?.disabled).toBe(true);
  expect(button("Cancel")?.disabled).toBe(false);
  expect(button("Change")).toBeUndefined();
  await act(async () => tell({ photographs: "missing", examples }));
  expect(button("Next: pictures")?.disabled).toBe(false);
  const other = await opened(new Promise(() => {}));
  expect(other.button("Keep this look")?.disabled).toBe(true);
  await act(async () => vi.advanceTimersByTime(TOLD_MS));
  expect(other.button("Keep this look")?.disabled).toBe(false);
  // What is said after that opens no question, in the window or under the looks it opened.
  const slow = await opened(
    new Promise((resolve) => {
      tell = resolve;
    }),
  );
  await act(async () => vi.advanceTimersByTime(TOLD_MS));
  await act(async () => tell({ photographs: "missing", examples }));
  expect(slow.button("Next: pictures")).toBeUndefined();
  expect(slow.button("Change")).toBeDefined();
});

test("picture styles that come after the wait open no question either", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  let come: (value?: unknown) => void = () => {};
  const { button } = await opened(
    { photographs: "missing", examples },
    "photographs",
    new Promise((resolve) => {
      come = resolve;
    }),
  );
  expect(button("Keep this look")?.disabled).toBe(true);
  await act(async () => vi.advanceTimersByTime(TOLD_MS));
  expect(button("Keep this look")?.disabled).toBe(false);
  await act(async () => come());
  expect(button("Next: pictures")).toBeUndefined();
  expect(button("Keep this look")?.disabled).toBe(false);
  expect(button("Change")).toBeDefined();
});

test("another app under the open window, and no word of what suits it: the old question goes", async () => {
  const { window, button, press, change } = await opened({
    subject: "a painting firm",
    photographs: "missing",
    examples,
  });
  await press("Next: pictures");
  expect(window.textContent).toContain("a painting firm");
  await change(undefined, Promise.reject(new Error("No such address.")));
  expect(window.textContent).not.toContain("a painting firm");
  expect(window.querySelector("h2")?.textContent).toBe("Choose a look");
  expect(button("Next: pictures")).toBeUndefined();
  expect(button("Keep this look")?.disabled).toBe(false);
});

test("the focus goes to the heading of each step, once it says that step", async () => {
  const { window, press } = await opened({ photographs: "missing", examples });
  const heard: (string | null)[] = [];
  window.addEventListener("focusin", (e) => heard.push((e.target as HTMLElement).textContent));
  for (const [go, title] of [
    ["Next: pictures", "Choose the pictures"],
    ["Back", "Choose a look"],
  ] as const) {
    (document.activeElement as HTMLElement | null)?.blur();
    await press(go);
    expect(document.activeElement).toBe(window.querySelector("h2"));
    expect(heard.at(-1)).toBe(title);
  }
});

test("an app that changes while the window is open keeps the kind chosen", async () => {
  const { press, change } = await opened({ photographs: "missing", examples });
  await press("Next: pictures");
  await press("AI pictures that are drawn");
  await change();
  await press("Keep this look");
  expect(vi.mocked(api.choosePictureStyle).mock.calls.map(([id]) => id)).toEqual(["pastel"]);
});

test("the question opens with no answer given, also where the app's pictures are AI already", async () => {
  const { window, button, press, change } = await opened(
    { photographs: "missing", examples },
    "lifelike",
  );
  const pressed = () =>
    [...window.querySelectorAll("[aria-pressed=true]")].map((b) => b.textContent);
  await press("Next: pictures");
  expect(pressed()).toEqual([]);
  expect(button("Keep this look")?.disabled).toBe(true);
  await press("No pictures for now");
  await change();
  expect(pressed()).toEqual([expect.stringContaining("No pictures for now")]);
  await press("AI pictures that are drawn");
  // The style chosen is offered no more: the question waits for an answer again.
  await change(["photographs", "lifelike"]);
  expect(pressed()).toEqual([]);
  expect(button("Keep this look")?.disabled).toBe(true);
});

test("a kind chosen in Looks is kept from the Theme tab too", async () => {
  const { press } = await opened({});
  await press("Change");
  await press("AI pictures that are drawn");
  await press("Theme");
  await press("Keep this look");
  expect(vi.mocked(api.choosePictureStyle).mock.calls.map(([id]) => id)).toEqual(["pastel"]);
});

test("No pictures for now is an answer, and leaves the pictures as they are", async () => {
  const { press } = await opened({ photographs: "missing", examples });
  await press("Next: pictures");
  await press("No pictures for now");
  await press("Keep this look");
  expect(api.choosePictureStyle).not.toHaveBeenCalled();
});

test("only where the pictures are made after the choice does the question say so", async () => {
  for (const made of [undefined, "after"] as const) {
    const { window, press } = await opened({
      photographs: "missing",
      examples,
      ...(made ? { made } : {}),
    });
    await press("Next: pictures");
    expect(window.textContent?.includes("in the background")).toBe(made === "after");
    expect(window.textContent?.includes("within a few minutes")).toBe(made === "after");
  }
});

test("photographs that fit, or nothing said: no question, and Change opens every kind with the one in use first", async () => {
  for (const choices of [{ photographs: "fit" } as const, {}]) {
    const { window, button, press } = await opened(choices);
    expect(button("Keep this look")).toBeDefined();
    await press("Change");
    expect(window.classList).not.toContain("first-look-whole");
    expect(window.querySelector("h2")?.textContent).toBe("Looks");
    const kinds = [...window.querySelectorAll("li > button")].map((b) => b.textContent);
    expect(kinds).toHaveLength(3);
    expect(kinds[0]).toContain("In use");
    expect(kinds[2]).toContain("1 of your own picture stays.");
  }
});
