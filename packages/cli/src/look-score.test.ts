import { expect, test } from "vitest";
import { type Check, type Mark, marks, marksFile } from "./look-rules.js";
import { afterOperation, identityLost, listFaults, scoreLines } from "./look-score.js";
import type { LookSheet } from "./look-sheet.js";
import type { PageLook, PhoneSheet } from "./site-look.js";
import type { BlockKind } from "./site-structure.js";

const check = (name: Check["check"], mark: Mark): Check => ({
  check: name,
  mark,
  before: 0,
  after: 0,
});
const look = (some: Partial<PageLook> = {}, button = "#0055aa"): PageLook => ({
  path: "/",
  light: { primary: button } as PageLook["light"],
  type: {},
  colors: {
    themeColor: null,
    logo: null,
    button,
    saturated: null,
    heading: null,
    text: null,
    generic: { body: null, heading: null },
    contrast: { checked: 5, failing: 0, lowest: 5 },
  },
  ...some,
});
const page = (path: string, blocks: BlockKind[]) => ({
  path,
  headings: blocks.length,
  form: false,
  blocks,
  buttons: [],
});
/** A made-up site and the app made from it, alike but for what a test changes. */
const sheet = (
  some: {
    source?: Partial<LookSheet["source"]>;
    app?: Partial<LookSheet["app"]>;
    map?: LookSheet["map"];
  } = {},
): LookSheet => ({
  version: 1,
  source: {
    url: "https://site.example/",
    structure: [page("/", ["hero", "gallery", "cards"])],
    looks: [look()],
    skipped: [],
    ...some.source,
  },
  app: {
    structure: [page("/", ["hero", "gallery", "cards"])],
    looks: [look()],
    skipped: [],
    ...some.app,
  },
  map: some.map ?? [{ source: "/", app: "/" }],
});

test("an operation that leaves a new regression is undone, also when it improved another check", () => {
  const before = [check("contrast", "already passed"), check("leading", "still failing")];
  const after = [check("contrast", "regressed"), check("leading", "improved")];
  expect(afterOperation(before, after)).toEqual({ verdict: "undo", regressed: [after[0]] });
  // One that was there before the operation is not its doing.
  expect(afterOperation([check("contrast", "regressed")], after).verdict).toBe("go on");
  // A check that did not apply before and is worse now is.
  expect(afterOperation([], [check("contrast", "regressed")]).verdict).toBe("undo");
});

test("the run goes on while a check gets better, and stops when none does", () => {
  const failing = [check("leading", "still failing"), check("darkMode", "regressed")];
  expect(
    afterOperation(failing, [check("leading", "improved"), check("darkMode", "regressed")]).verdict,
  ).toBe("go on");
  expect(
    afterOperation(failing, [
      check("leading", "still failing"),
      check("darkMode", "already passed"),
    ]).verdict,
  ).toBe("go on");
  expect(afterOperation(failing, failing).verdict).toBe("stop");
  // A failing check that only went away did not get better; one that came and passes on both did not.
  expect(afterOperation(failing, [check("darkMode", "regressed")]).verdict).toBe("stop");
  expect(afterOperation(failing, [...failing, check("contrast", "already passed")]).verdict).toBe(
    "stop",
  );
  expect(afterOperation(failing, [...failing, check("contrast", "improved")]).verdict).toBe(
    "go on",
  );
});

test("identity: the brand's hue, the logo and the order of the sections", () => {
  expect(identityLost(sheet())).toEqual([]);
  // A shade made darker to be read keeps its hue; another hue, or none, does not.
  expect(identityLost(sheet({ app: { looks: [look({}, "#003f80")] } }))).toEqual([]);
  expect(identityLost(sheet({ app: { looks: [look({}, "#aa2200")] } }))[0]).toMatch(/brand colour/);
  expect(identityLost(sheet({ app: { looks: [look({}, "#222222")] } }))[0]).toMatch(/no colour/);
  // Red's hue is at the ends of the circle: a step over it is a small one.
  expect(
    identityLost(
      sheet({
        source: { looks: [look({}, "#e0004d")] },
        app: { looks: [look({}, "#e0003c")] },
      }),
    ),
  ).toEqual([]);

  const logo = { first: { hero: true, logo: true } };
  const none = { first: { hero: true, logo: false } };
  const lost = { source: { looks: [look(logo)] }, app: { looks: [look(none)] } };
  expect(identityLost(sheet(lost))[0]).toMatch(/logo/);
  // A sample has none of the site's pictures, by its rules.
  expect(identityLost(sheet({ ...lost, source: { ...lost.source, sample: true } }))).toEqual([]);

  const ordered = (...blocks: BlockKind[]) =>
    identityLost(sheet({ app: { structure: [page("/", blocks)] } }));
  expect(ordered("hero", "cards", "gallery")).toEqual([
    "The order of the sections on /: the site has gallery, cards.",
  ]);
  // What the app adds, or has not, is no change of order.
  expect(ordered("hero", "cards", "gallery", "form", "cards")).toEqual([]);
  expect(ordered("hero", "cards")).toEqual([]);
});

test("the owner's list may say only what the sheets bear out", () => {
  const better = sheet({
    source: { looks: [look({ heaviest: 2_000_000 })] },
    app: { looks: [look({ heaviest: 90_000 })] },
  });
  expect(listFaults(marksFile(better), better)).toEqual([]);
  expect(listFaults(undefined, better)).toEqual([]);
  expect(listFaults("{", better)).toEqual(["The owner's list cannot be read."]);
  const told = (change: object) => {
    const kept = JSON.parse(marksFile(better)) as { checks: Check[] };
    return JSON.stringify({
      checks: kept.checks.map((c) => (c.check === "pictures" ? { ...c, ...change } : c)),
    });
  };
  expect(listFaults(told({ after: 80_000 }), better)).toHaveLength(1);
  // Told as improved, though the site passed it already.
  const same = sheet({ source: { looks: [look({ heaviest: 90_000 })] } });
  expect(listFaults(told({}), same)[0]).toMatch(/pictures improved; measured/);
});

test("three counts, never a share, and every regression is a gap", () => {
  const dropped = sheet({
    source: {
      structure: [page("/", ["hero"]), page("/careers", ["prose"]), page("/empty", [])],
      looks: [look({ first: { hero: false, logo: false } })],
    },
    app: {
      structure: [page("/", ["hero"])],
      looks: [look({ first: { hero: true, logo: false } })],
    },
    map: [
      { source: "/", app: "/" },
      { source: "/careers", app: null },
      { source: "/empty", app: null },
    ],
  });
  const lines = scoreLines(dropped, undefined);
  expect(lines[0]).toBe("Improved 1, regressed 1, still failing 1.");
  expect(lines).toContain("Gap: pages is worse than on the site.");
  expect(lines.join("\n")).not.toContain("%");
  // A page a sample had nothing to show for is left out, not lost.
  const left = { ...dropped, map: [...dropped.map] };
  left.map[1] = { source: "/careers", app: null, why: "only filler" };
  expect(marks(left).find(({ check: name }) => name === "pages")?.mark).toBe("already passed");
});

test("a picture just over the cap fails, and the hero is judged on the home page alone", () => {
  const heavy = (bytes: number) =>
    marks(
      sheet({
        source: { looks: [look({ heaviest: 1 })] },
        app: { looks: [look({ heaviest: bytes })] },
      }),
    ).find(({ check: name }) => name === "pictures")?.mark;
  expect(heavy(512 * 1024)).toBe("already passed");
  expect(heavy(512 * 1024 + 1)).toBe("regressed");
  const first = (hero: boolean) => ({ first: { hero, logo: false } });
  const two = sheet({
    source: { looks: [look(first(true)), look({ path: "/info", ...first(false) })] },
    app: { looks: [look(first(false)), look({ path: "/info", ...first(true) })] },
    map: ["/", "/info"].map((path) => ({ source: path, app: path })),
  });
  expect(marks(two).find(({ check: name }) => name === "hero")?.mark).toBe("regressed");
});

test("on a phone, and the space between sections: what must not be, is not", () => {
  const phone = (some: Partial<PhoneSheet> = {}): PhoneSheet => ({
    sideways: 0,
    targets: 0,
    text: 16,
    menuOver: false,
    ...some,
  });
  const bad = phone({ sideways: 120, targets: 7, text: 13, menuOver: true });
  const of = (before: Partial<PageLook>, after: Partial<PageLook>) =>
    Object.fromEntries(
      marks(sheet({ source: { looks: [look(before)] }, app: { looks: [look(after)] } })).map(
        ({ check: name, mark }) => [name, mark],
      ),
    );
  expect(of({ phone: bad }, { phone: phone() })).toMatchObject({
    sideways: "improved",
    menu: "improved",
    targets: "improved",
    phoneText: "improved",
  });
  expect(of({ phone: phone() }, { phone: bad })).toMatchObject({ targets: "regressed" });
  // A page with no running text on a phone says nothing of its size; one side unread, nothing at all.
  expect(of({ phone: phone({ text: null }) }, { phone: phone() })).not.toHaveProperty("phoneText");
  expect(of({}, { phone: phone() })).not.toHaveProperty("sideways");
  expect(of({ gaps: [40, 200, 90] }, { gaps: [100, 96, 110] }).spacing).toBe("improved");
  // Two spaces are too few to say how even they are.
  expect(of({ gaps: [40, 200] }, { gaps: [100, 96, 110] })).not.toHaveProperty("spacing");
});
