import { expect, test } from "vitest";
import { bookingHomeScore, bookingScore, bookingTrials, heroLayout } from "./booking-options.mjs";
import {
  chooseSession,
  dialogShows,
  heroIssues,
  opens,
  PREFERRED,
  rank,
  runCase,
} from "./booking-search-rules.mjs";

const power = { index: 1, title: "Power flow", text: "Power flow, Thursday, 17:30–18:30\n17:30" };
const hatha = { index: 0, title: "Hatha", text: "Hatha, Monday, 08:00–09:00\n08:00" };
const yin = { index: 2, title: "Yin", text: "Yin, Wednesday, 19:00–20:00\n19:00" };

test("the preferred class is tried first and the rest in the page's order", () => {
  expect(rank([hatha, power, yin]).map((s) => s.title)).toEqual(["Power flow", "Hatha", "Yin"]);
  expect(PREFERRED.test(power.text)).toBe(true);
});

test("after Thursday 17:30 the class is taken from the next week, once, for the whole run", async () => {
  const asked = [];
  const list = async (week) => (week === 0 ? [hatha, power, yin] : [hatha, power, yin]);
  // This week's Power flow has started: only the next week's can be booked.
  const canBook = async (session, week) => {
    asked.push(`${week}:${session.title}`);
    return week === 1 && session.title === "Power flow";
  };
  const chosen = await chooseSession(list, canBook);
  expect(chosen).toMatchObject({ title: "Power flow", week: 1, index: 1 });
  // It stops at the first bookable class, and asks nothing of the classes after it.
  expect(asked).toEqual(["0:Power flow", "0:Hatha", "0:Yin", "1:Power flow"]);
});

test("a bookable preferred class this week is the choice, and another class is the fallback", async () => {
  expect(
    await chooseSession(
      async () => [hatha, power],
      async () => true,
    ),
  ).toMatchObject({ title: "Power flow", week: 0 });
  const onlyYin = async (session) => session.title === "Yin";
  expect(await chooseSession(async () => [hatha, power, yin], onlyYin)).toMatchObject({
    title: "Yin",
    week: 0,
  });
});

test("no bookable class in either week is no choice", async () => {
  expect(
    await chooseSession(
      async () => [hatha, power],
      async () => false,
    ),
  ).toBeUndefined();
  expect(
    await chooseSession(
      async () => [],
      async () => true,
    ),
  ).toBeUndefined();
});

test("the dialog must show the chosen class and its time, not another with the same time", () => {
  expect(dialogShows("Power flow\nThursday 17:30 – 18:30\nSign in", power)).toBe(true);
  expect(dialogShows("Hatha\nThursday 17:30", power)).toBe(false);
  expect(dialogShows("Power flow\nThursday 19:00", power)).toBe(false);
  expect(dialogShows("Power flow 17:30", { title: "", text: "17:30" })).toBe(false);
});

test("the same weekly class on another date has the same text but is not the chosen one", () => {
  const dialog = "Power flow\nThursday 17:30 – 18:30";
  expect(dialogShows(dialog, power)).toBe(true);
  expect(opens("http://127.0.0.1:9162/schedule?week=2026-12-14&open=17", 17)).toBe(true);
  expect(opens("http://127.0.0.1:9162/schedule?week=2026-12-21&open=41", 17)).toBe(false);
  expect(opens("http://127.0.0.1:9162/schedule?week=2026-12-14", 17)).toBe(false);
});

test("a cover or photo hero that is asked for and missing is an issue", () => {
  const hero = { layout: "cover", pictures: 1 };
  expect(heroIssues("cover", hero)).toEqual([]);
  expect(heroIssues("photo", { layout: "photo", pictures: 2 })).toEqual([]);
  expect(heroIssues("cover", { layout: null, pictures: 0 })).toEqual([
    "expected cover hero, found none",
  ]);
  expect(heroIssues("photo", { layout: "inset", pictures: 0 })).toEqual([
    "expected photo hero, found inset",
  ]);
  expect(heroIssues("cover", { layout: "cover", pictures: 0 })).toEqual([
    "cover hero without its picture",
  ]);
  // Other layouts, and a trial that names none, ask for no picture.
  expect(heroIssues("split", { layout: null, pictures: 0 })).toEqual([]);
  expect(heroIssues(undefined, { layout: null, pictures: 0 })).toEqual([]);
});

const views = (issues = {}) =>
  ["home", "schedule", "member"].flatMap((page) =>
    [390, 1440].flatMap((width) =>
      ["dark", "light"].map((mode) => {
        const key = [page, width, mode].join("-");
        return { key, height: 800, bottom: page === "home" ? 400 : 600, issues: issues[key] ?? [] };
      }),
    ),
  );

test("a missing hero nulls both scores, and home is scored from its own four views", () => {
  expect(bookingScore(views())).toBeCloseTo(33.33, 1);
  expect(bookingHomeScore(views())).toBe(50);
  const missing = views({ "home-1440-light": heroIssues("cover", { layout: null, pictures: 0 }) });
  expect(bookingScore(missing)).toBeNull();
  expect(bookingHomeScore(missing)).toBeNull();
  // An issue elsewhere does not touch the home figure.
  expect(bookingHomeScore(views({ "member-390-dark": ["wrong appearance"] }))).toBe(50);
  expect(() => bookingHomeScore(views().filter((v) => v.key !== "home-390-dark"))).toThrow(
    /Incomplete/,
  );
});

test("the expected hero is read from the trial's own UX file, not from its name", () => {
  const { trials } = bookingTrials();
  const asked = trials.flatMap(({ steps, files, name }) => {
    const set = steps.filter((s) => s.op === "setSectionLook" && s.args.key === "layout");
    return set.length ? [{ name, layout: set.at(-1).args.value, read: heroLayout(files) }] : [];
  });
  // Not the starter's own layout, cover: asking for it changes nothing, so it is no trial.
  expect(asked.some((t) => t.layout === "inset")).toBe(true);
  expect(asked.some((t) => t.layout === "photo")).toBe(true);
  for (const { layout, read } of asked) expect(read).toBe(layout);
  const control = trials.find((t) => t.steps.length === 0);
  // The starter's own file says cover, and no operation changes it.
  expect(heroLayout(control.files)).toBe("cover");
});

test("a case claims the port before it writes or generates, and stops its server whatever happens", async () => {
  const log = [];
  const steps = (fail) => ({
    claim: async () => log.push("claim"),
    write: async () => log.push("write"),
    generate: async () => log.push("generate"),
    serve: async () => (log.push("serve"), () => log.push("stop")),
    capture: async () => {
      log.push("capture");
      if (fail) throw new Error("capture failed");
      return "views";
    },
  });
  expect(await runCase(steps(false), "control")).toBe("views");
  expect(log).toEqual(["claim", "write", "generate", "serve", "capture", "stop"]);
  log.length = 0;
  await expect(runCase(steps(true), "control")).rejects.toThrow("capture failed");
  expect(log.at(-1)).toBe("stop");
  // A port that still answers stops the case before anything is written.
  log.length = 0;
  const busy = {
    ...steps(false),
    claim: async () => {
      throw new Error("port 9162 already answers");
    },
  };
  await expect(runCase(busy, "next")).rejects.toThrow("already answers");
  expect(log).toEqual([]);
});
