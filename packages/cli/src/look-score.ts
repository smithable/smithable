// The daily run's score (docs/design/from-website-looks.md §4): an app made from a website against
// that site, from the two sheets alone. Three counts, never one share; whether an operation is
// kept, undone or the last; whether the site's identity is kept; and whether the owner's list says
// only what was measured. Run by scripts/from-website-score.mjs.
import { hexToRgb, rgbToOklch } from "@smithable/core";
import { brandColor, type Check, homeOf, type Mark, marks, sentence } from "./look-rules.js";
import type { LookSheet } from "./look-sheet.js";

/** The most a brand colour's hue may turn, in degrees: a colour made readable keeps its hue. */
const HUE_NEAR = 15;
/** Less colour than this has no hue to speak of. */
const GREY = 0.03;

const passes = (mark: Mark | undefined) => mark === "improved" || mark === "already passed";

/**
 * What to do after an operation, from the marks before and after it (§4 point 3). `undo`: it left a
 * check regressed that was not, whatever else it improved. `go on`: a check passes now that did
 * not. `stop`: neither.
 */
export function afterOperation(
  before: Check[],
  after: Check[],
): { verdict: "undo" | "go on" | "stop"; regressed: Check[] } {
  const was = new Map(before.map(({ check, mark }) => [check, mark]));
  const regressed = after.filter(
    ({ check, mark }) => mark === "regressed" && was.get(check) !== "regressed",
  );
  if (regressed.length) return { verdict: "undo", regressed };
  const better = after.some(({ check, mark }) =>
    // A check that did not apply before counts only as an improvement on the site.
    was.has(check) ? passes(mark) && !passes(was.get(check)) : mark === "improved",
  );
  return { verdict: better ? "go on" : "stop", regressed };
}

/** What of the site's identity is not in the app (§4 point 4), each in a sentence. */
export function identityLost(sheet: LookSheet): string[] {
  const lost: string[] = [];
  const start = homeOf(sheet);
  const to = sheet.map.find(({ source }) => source === start)?.app;
  const before = sheet.source.looks.find(({ path }) => path === start);
  const after = to ? sheet.app.looks.find(({ path }) => path === to) : undefined;
  const brand = before?.colors && brandColor(before.colors)?.color;
  if (brand && after) {
    const used = after.colors?.button ?? after.light.primary;
    const [, chroma, hue] = used ? rgbToOklch(hexToRgb(used)) : [0, 0, 0];
    const turned = Math.abs(hue - rgbToOklch(hexToRgb(brand))[2]);
    if (chroma < GREY) lost.push("The brand colour: the app's buttons have no colour.");
    else if (Math.min(turned, 360 - turned) > HUE_NEAR)
      lost.push(`The brand colour: ${brand} on the site, ${used} on the app's buttons.`);
  }
  if (!sheet.source.sample && before?.first?.logo && after?.first && !after.first.logo)
    lost.push("The logo: the site's home shows one, the app's does not.");
  for (const { source, app } of sheet.map) {
    const there = sheet.source.structure.find(({ path }) => path === source)?.blocks ?? [];
    const here = sheet.app.structure.find(({ path }) => path === app)?.blocks ?? [];
    // A page's first block is its hero, and prose says nothing of what a section is.
    const order = [...new Set(there)].filter(
      (kind) => kind !== "hero" && kind !== "prose" && here.includes(kind),
    );
    let at = -1;
    const kept = order.every((kind) => {
      at = here.indexOf(kind, at + 1);
      return at >= 0;
    });
    if (!kept) lost.push(`The order of the sections on ${app}: the site has ${order.join(", ")}.`);
  }
  return lost;
}

/** Lines of the owner's list (the kept marks) that the sheets do not bear out (§4 point 5). */
export function listFaults(kept: string | undefined, sheet: LookSheet): string[] {
  if (!kept) return [];
  let checks: Partial<Check>[];
  try {
    checks = (JSON.parse(kept) as { checks: Partial<Check>[] }).checks;
    if (!Array.isArray(checks)) throw new Error("no list");
  } catch {
    return ["The owner's list cannot be read."];
  }
  const measured = new Map(marks(sheet).map((check) => [check.check, check]));
  return checks.flatMap((told) => {
    if (told?.mark !== "improved") return [];
    const now = told.check && measured.get(told.check);
    if (now && now.mark === "improved" && now.before === told.before && now.after === told.after)
      return [];
    return [
      `The owner's list says ${told.check} improved; measured: ${now ? now.mark : "nothing"}.`,
    ];
  });
}

/** The day's result in lines: the three counts, what is behind them, and every gap. */
export function scoreLines(sheet: LookSheet, kept: string | undefined): string[] {
  const checks = marks(sheet);
  const of = (mark: Mark) => checks.filter((check) => check.mark === mark);
  const named = (["regressed", "still failing", "improved"] as const).flatMap((mark) =>
    of(mark).map((check) => `  ${mark}: ${sentence(check)}`),
  );
  const gaps = [
    ...of("regressed").map(({ check }) => `${check} is worse than on the site.`),
    ...identityLost(sheet),
    ...listFaults(kept, sheet),
  ];
  return [
    `Improved ${of("improved").length}, regressed ${of("regressed").length}, still failing ${of("still failing").length}.`,
    ...named,
    ...gaps.map((gap) => `Gap: ${gap}`),
  ];
}
