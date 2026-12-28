import { expect, test } from "vitest";
import { dishSections, localServiceDay, servingWeek } from "./service";

test("changes the service hours at the restaurant's midnight", () => {
  const zone = "Europe/Mariehamn";
  const before = localServiceDay(new Date("2026-12-23T21:59:59Z"), zone);
  const after = localServiceDay(new Date("2026-12-23T22:00:00Z"), zone);
  expect(before).toEqual({ weekday: "wednesday", date: "2026-12-23" });
  expect(after).toEqual({ weekday: "thursday", date: "2026-12-24" });
  expect(localServiceDay(new Date("2026-12-27T21:59:59Z"), zone).weekday).toBe("sunday");
  expect(localServiceDay(new Date("2026-12-27T22:00:00Z"), zone).weekday).toBe("monday");
});

test("the week starts on Monday and keeps all serving windows in start-time order", () => {
  const week = servingWeek([
    { weekday: "monday", service: "lunch", hours: "17:00–18:00" },
    { weekday: "monday", service: "lunch", hours: "9:00–10:00" },
    { weekday: "monday", service: "lunch", hours: "By reservation" },
  ]);
  expect(week.map(({ weekday }) => weekday)).toEqual([
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
  ]);
  expect(week[0].hours[0].times).toEqual(["9:00–10:00", "17:00–18:00", "By reservation"]);
  expect(week[1].hours.every(({ times }) => times.length === 0)).toBe(true);
});

test("menu sections preserve dish order and group blank labels together", () => {
  const first = { section: "Desserts", name: "Pear" };
  const second = { section: " ", name: "Water" };
  const third = { section: " desserts ", name: "Pie" };
  expect(dishSections([second, first, third])).toEqual([
    { title: "Desserts", items: [first, third] },
    { title: null, items: [second] },
  ]);
  expect(dishSections([])).toEqual([]);
});
