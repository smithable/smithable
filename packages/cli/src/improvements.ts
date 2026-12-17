// What the new app does better than the website it was made from, told to its owner
// (docs/design/from-website-looks.md §3): from the measured marks alone (look-rules.ts), the same
// list for the CLI's last lines and Studio's first screen. The sentences are made here from the
// figures; no text kept in the project's folder is shown.
import type { AuthIR } from "@smithable/core";
import { type Check, kilobytes } from "./look-rules.js";

/** One part of the list, with its heading. */
export interface ImprovementPart {
  title: string;
  lines: string[];
  /** The lines after the first five, shown behind "All improvements". */
  more?: string[];
}

/** The most lines of a part shown at first. */
const FIRST = 5;

const figure = (n: number) => String(Math.round(n * 100) / 100);

/**
 * Each check's line and its part, in the order they are told: what an owner notices first. At most
 * the home and two more pages are measured, which the parts' headings say.
 */
const LINES: Partial<
  Record<Check["check"], { part: "see" | "hidden"; line: (c: Figures) => string }>
> = {
  hero: {
    part: "see",
    line: () =>
      "A clear start: the first screen has a title with a button; your site's lacked one or both.",
  },
  titleSizes: {
    part: "see",
    line: ({ before }) =>
      `Even headings: the same kind of heading came in up to ${figure(before)} sizes on your site, now in one.`,
  },
  bodySize: {
    part: "see",
    line: ({ before, after }) =>
      `Larger text to read: ${figure(before)} pixels on your site, ${figure(after)} now.`,
  },
  leading: {
    part: "see",
    line: ({ before, after }) =>
      `More air between the lines: ${figure(before)} times the text's size on your site, ${figure(after)} now.`,
  },
  darkMode: {
    part: "see",
    line: () => "A dark mode for those who prefer one: your site had none.",
  },
  spacing: {
    part: "see",
    line: () => "Even spacing between the sections.",
  },
  contrast: {
    part: "hidden",
    line: ({ before }) =>
      `Text that stands out from its background: ${before === 1 ? "1 text was" : `${figure(before)} texts were`} hard to read on your site, none now.`,
  },
  pictures: {
    part: "hidden",
    line: ({ before, after }) =>
      `Lighter pictures: the heaviest was ${kilobytes(before)} on your site, ${kilobytes(after)} now.`,
  },
  sideways: {
    part: "hidden",
    line: ({ before }) =>
      `Fits a phone's screen: a page on your site scrolled ${figure(before)} pixels sideways, none does now.`,
  },
  menu: {
    part: "hidden",
    line: () => "A menu that fits a phone: your site's ran over the edge of the screen.",
  },
  targets: {
    part: "hidden",
    line: ({ before }) =>
      `Easier to tap on a phone: ${before === 1 ? "1 link, button or field was" : `${figure(before)} links, buttons and fields were`} too small on your site, none now.`,
  },
  phoneText: {
    part: "hidden",
    line: ({ before, after }) =>
      `Larger text on a phone: ${figure(before)} pixels on your site, ${figure(after)} now.`,
  },
};

type Figures = Pick<Check, "before" | "after">;

/**
 * The list from the kept marks (MARKS' text); undefined when there is none to tell: no file (not
 * made from a site, or not measured), one that cannot be read, or nothing that got better. Only an
 * improved check with both its figures is a line; one that is missing is left out.
 */
export function improvements(
  kept: string | undefined,
  auth: AuthIR | undefined,
): ImprovementPart[] | undefined {
  if (!kept) return undefined;
  let checks: unknown;
  try {
    checks = (JSON.parse(kept) as { checks?: unknown } | null)?.checks;
  } catch {
    return undefined;
  }
  if (!Array.isArray(checks)) return undefined;
  const told = { see: [] as string[], hidden: [] as string[] };
  for (const [name, { part, line }] of Object.entries(LINES)) {
    const check = (checks as (Partial<Check> | null)[]).find((c) => c?.check === name);
    if (check?.mark !== "improved") continue;
    const { before, after } = check;
    if (!Number.isFinite(before) || !Number.isFinite(after)) continue;
    told[part].push(line({ before, after } as Figures));
  }
  if (!told.see.length && !told.hidden.length) return undefined;
  // What the app can do: never said to be better than the site, whose owner was not asked.
  const can = ["You can change every text and picture in Studio, or by asking Smith."];
  if (auth?.public.create.length)
    can.push("What visitors send with the app's forms is kept in the app.");
  if (auth && auth.signIn !== "none") can.push("People can sign in.");
  return [
    { title: "Better on the pages compared, and you can see it", lines: told.see },
    { title: "Better on the pages compared, though not seen at once", lines: told.hidden },
    { title: "What your new site can do", lines: can },
  ].flatMap(({ title, lines }) =>
    lines.length
      ? [
          {
            title,
            lines: lines.slice(0, FIRST),
            ...(lines.length > FIRST ? { more: lines.slice(FIRST) } : {}),
          },
        ]
      : [],
  );
}

/** The list as the CLI's last lines. */
export function improvementLines(parts: ImprovementPart[]): string {
  return parts
    .map(
      ({ title, lines, more }) =>
        `${title}:\n${lines.map((line) => `  - ${line}\n`).join("")}${more ? `  ${more.length} more in Studio, under All improvements.\n` : ""}`,
    )
    .join("");
}
