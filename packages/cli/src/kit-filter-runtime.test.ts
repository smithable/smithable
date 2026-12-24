import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Column, idsWhere, type SQL } from "./test-drizzle.js";

vi.mock("drizzle-orm", () => import("./test-drizzle.js"));

// The kit's filter.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../../adapter-tanstack/templates/src/kit/filter.ts";
const kit = (await import(path)) as {
  inRange(
    column: Column,
    text: string,
    kind: "number" | "date" | "instant",
    scale?: number,
    timeZone?: string,
  ): SQL | undefined;
  orderOf(columns: Record<string, Column>, sort?: string): SQL | undefined;
};

const ZONE = "Europe/Helsinki";
// Half past midnight on Thursday 15 October in Helsinki, still Wednesday in UTC.
const NOW = "2026-10-14T21:30:00.000Z";
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

/** The values, of those given, that the filter lets through. */
function through(
  values: (string | number)[],
  text: string,
  kind: "number" | "date" | "instant",
  scale?: number,
  timeZone?: string,
) {
  const database = new DatabaseSync(":memory:");
  database.exec("create table visits (id integer primary key, v)");
  const add = database.prepare("insert into visits values (?, ?)");
  for (const [i, value] of values.entries())
    add.run(i, kind === "instant" ? Date.parse(String(value)) : value);
  const condition = kit.inRange(new Column("visits", "v"), text, kind, scale, timeZone);
  return idsWhere(database, "visits", condition).map((i) => values[i as number]);
}

test("both ends of a range of numbers are in it, and either may be left out", () => {
  const cents = [999, 1000, 1050, 2000, 2001];
  expect(through(cents, "10..20", "number", 100)).toEqual([1000, 1050, 2000]);
  expect(through(cents, "10,50..", "number", 100)).toEqual([1050, 2000, 2001]);
  expect(through(cents, " .. 10.5 ", "number", 100)).toEqual([999, 1000, 1050]);
  expect(through([0, 1, 2], "0..1", "number")).toEqual([0, 1]);
});

test("all, an empty range and what is no number or date are no condition", () => {
  const column = new Column("visits", "v");
  expect(kit.inRange(column, "all", "number")).toBeUndefined();
  expect(kit.inRange(column, "..", "number")).toBeUndefined();
  expect(kit.inRange(column, "few..many", "number")).toBeUndefined();
  expect(kit.inRange(column, "today", "number")).toBeUndefined();
  expect(kit.inRange(column, "5.10.2026..", "date")).toBeUndefined();
});

test("a range of dates has both its days", () => {
  const days = ["2026-10-04", "2026-10-05", "2026-10-06", "2026-10-07"];
  expect(through(days, "2026-10-05..2026-10-06", "date")).toEqual(["2026-10-05", "2026-10-06"]);
});

test("a range of days holds their moments, the first to the last, in the viewer's time zone", () => {
  const day = "2026-10-14..2026-10-14";
  const inHelsinki = ["2026-10-13T21:00:00.000Z", "2026-10-14T20:59:59.999Z"];
  const helsinki = ["2026-10-13T20:59:59.999Z", ...inHelsinki, "2026-10-14T21:00:00.000Z"];
  expect(through(helsinki, day, "instant", 1, ZONE)).toEqual(inHelsinki);
  // Without one, the days are UTC's.
  const inUtc = ["2026-10-14T00:00:00.000Z", "2026-10-14T23:59:59.999Z"];
  const utc = ["2026-10-13T23:59:59.999Z", ...inUtc, "2026-10-15T00:00:00.000Z"];
  expect(through(utc, day, "instant")).toEqual(inUtc);
});

test("a moment is upcoming from now on and past before it", () => {
  const moments = ["2026-10-14T21:29:59.999Z", NOW, "2026-10-14T21:30:00.001Z"];
  expect(through(moments, "upcoming", "instant", 1, ZONE)).toEqual(moments.slice(1));
  expect(through(moments, "past", "instant", 1, ZONE)).toEqual(moments.slice(0, 1));
});

test("a date is upcoming from the viewer's today and past before it", () => {
  const days = ["2026-10-14", "2026-10-15", "2026-10-16"];
  expect(through(days, "upcoming", "date", 1, ZONE)).toEqual(["2026-10-15", "2026-10-16"]);
  expect(through(days, "past", "date", 1, ZONE)).toEqual(["2026-10-14"]);
  expect(through(days, "today", "date", 1, ZONE)).toEqual(["2026-10-15"]);
  expect(through(days, "today", "date", 1, "UTC")).toEqual(["2026-10-14"]);
});

test("today and this week end where the next begin, in the viewer's time zone", () => {
  const today = ["2026-10-14T21:00:00.000Z", "2026-10-15T20:59:59.999Z"];
  const around = ["2026-10-14T20:59:59.999Z", ...today, "2026-10-15T21:00:00.000Z"];
  expect(through(around, "today", "instant", 1, ZONE)).toEqual(today);
  const days = ["2026-10-11", "2026-10-12", "2026-10-18", "2026-10-19"];
  expect(through(days, "thisWeek", "date", 1, ZONE)).toEqual(["2026-10-12", "2026-10-18"]);
});

test("the order is by a column the page offers, down with a minus, else none", () => {
  const columns = { price: new Column("visits", "price") };
  expect(kit.orderOf(columns, "price")?.text).toBe('"visits"."price" asc');
  expect(kit.orderOf(columns, "-price")?.text).toBe('"visits"."price" desc');
  expect(kit.orderOf(columns, undefined)).toBeUndefined();
  expect(kit.orderOf(columns, "secret")).toBeUndefined();
  expect(kit.orderOf(columns, "constructor")).toBeUndefined();
});
