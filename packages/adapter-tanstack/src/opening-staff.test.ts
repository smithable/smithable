import { expect, test } from "vitest";

const kit = "../templates/src/kit";
const { press, sign } = await import(`${kit}/opening-staff.ts`);
const at = (time: string) => new Date(`2027-01-01T${time}:00Z`);
const hours = { fri: [[660, 1200]], mon: [[660, 1200]] };
const row = (
  id: number,
  state: string | null,
  from: string,
  until: string | null,
  note: string | null = null,
) => ({ id, state, from: at(from), until: until && at(until), note });

type Row = ReturnType<typeof row>;
/** The records after a press, as the server writes it. */
function pressed(rows: Row[], now: Date, asked: object, open: object | undefined = hours) {
  const written = press(rows, open, now, asked, "UTC");
  if (!written) return [];
  const after: Row[] = rows.map((r) => ({
    ...r,
    ...written.change.find((c: { id: number }) => c.id === r.id),
  }));
  return written.add ? [...after, { id: rows.length + 1, ...written.add }] : after;
}
const shown = (rows: Row[], now: Date) => sign(rows, hours, now, "UTC");

test("a press holds until the hours change, midnight, this time tomorrow or the next press", () => {
  const close = (length: string) =>
    pressed([], at("13:40"), { to: "closed", length, note: " Sold out " });
  expect(close("hours")[0]?.until).toEqual(at("20:00"));
  expect(close("today")[0]?.until).toEqual(new Date("2027-01-02T00:00Z"));
  expect(close("day")[0]?.until).toEqual(new Date("2027-01-02T13:40Z"));
  expect(close("always")[0]?.until).toBeNull();
  expect(shown(close("hours"), at("13:41"))).toMatchObject({
    open: false,
    until: "2027-01-04T11:00:00.000Z",
    note: "Sold out",
    hand: false,
  });
  expect(shown(close("always"), at("13:41"))).toMatchObject({
    open: false,
    until: null,
    hand: true,
  });
  // What the dialog says will follow is what follows, each length.
  const { next } = shown([], at("13:40"));
  expect(next).toEqual({
    hours: "2027-01-04T11:00:00.000Z",
    today: "2027-01-04T11:00:00.000Z",
    day: "2027-01-04T11:00:00.000Z",
    always: null,
  });
  for (const length of Object.keys(next))
    expect(shown(close(length), at("13:40")).until).toBe(next[length]);
  // Opened before the hours begin, it stays open through them.
  const early = pressed([], at("09:40"), { to: "open", length: "hours" });
  expect(shown(early, at("09:41"))).toMatchObject({ open: true, until: at("20:00").toISOString() });
  // No hours to wait for, and none while staff open and close by hand.
  const byHours = { to: "open", length: "hours" };
  expect(Object.keys(sign([], undefined, at("13:40"), "UTC").next)).toEqual([
    "today",
    "day",
    "always",
  ]);
  expect(press([], undefined, at("13:40"), byHours, "UTC")).toBeUndefined();
  expect(press(close("always"), hours, at("14:00"), byHours, "UTC")).toBeUndefined();
});

test("a timed press lies over one by hand, the last press wins, and one without an end is alone", () => {
  const hand = pressed([], at("12:00"), { to: "closed", length: "always" });
  const over = pressed(hand, at("13:00"), { to: "open", length: "today" });
  expect(shown(over, at("13:01"))).toMatchObject({ open: true, hand: true });
  expect(shown(over, new Date("2027-01-02T00:00Z")).open).toBe(false);
  // In the same tick the later press holds.
  const again = pressed(over, at("13:00"), { to: "closed", length: "today" });
  expect(shown(again, at("13:00")).open).toBe(false);
  expect(again.filter((r) => Number(r.until) === +at("13:00"))).toHaveLength(1);
  const last = pressed(again, at("14:00"), { to: "open", length: "always" });
  expect(last.filter((r) => !r.until)).toHaveLength(1);
  expect(shown(last, at("14:00"))).toMatchObject({ open: true, until: null, hand: true });
});

test("back to the hours ends what holds and keeps messages and closings ahead", () => {
  const rows = [
    row(1, null, "06:00", null, "Winter menu"),
    row(2, "closed", "12:00", null),
    row(3, "closed", "16:00", "18:00", "Yearly check"),
  ];
  const back = pressed(rows, at("13:00"), { to: "hours" });
  expect(shown(back, at("13:00"))).toMatchObject({
    open: true,
    until: at("16:00").toISOString(),
    note: "Winter menu",
    decision: null,
    hand: false,
    plans: [{ id: 3, note: "Yearly check" }],
  });
  const freed = pressed(back, at("13:00"), { to: "unplan", id: 3 });
  expect(shown(freed, at("13:00"))).toMatchObject({ plans: [], until: at("20:00").toISOString() });
  expect(shown(freed, at("16:30")).open).toBe(true);
  // One that has begun, and a record that is no plan, are not taken away so.
  expect(press(back, hours, at("16:30"), { to: "unplan", id: 3 }, "UTC")).toBeUndefined();
  expect(press(back, hours, at("13:00"), { to: "unplan", id: 1 }, "UTC")).toBeUndefined();
  // Opening during a closing that was planned ends it.
  const opened = pressed(back, at("16:30"), { to: "open", length: "today" });
  expect(shown(opened, at("17:00")).open).toBe(true);
  expect(opened.find((r) => r.id === 3)?.until).toEqual(at("16:30"));
});

test("a closing ahead needs a start to come and a later end", () => {
  const plan = (from: string, until: string) =>
    press([], hours, at("13:00"), { to: "plan", from: at(from), until: at(until) }, "UTC");
  expect(plan("15:00", "18:00")).toMatchObject({ change: [], add: { state: "closed" } });
  expect(plan("12:00", "18:00")).toBeUndefined();
  expect(plan("15:00", "15:00")).toBeUndefined();
});

test("a message changes what customers read, on the decision or by itself, and never the state", () => {
  const closed = pressed([], at("13:00"), { to: "closed", length: "today", note: "Sold out" });
  const said = pressed(closed, at("13:10"), { to: "message", note: "Back tomorrow" });
  expect(said).toHaveLength(1);
  expect(shown(said, at("13:10"))).toMatchObject({ open: false, note: "Back tomorrow" });
  const alone = pressed([], at("13:00"), { to: "message", note: "Fresh buns" });
  const next = pressed(alone, at("14:00"), { to: "message", note: "Soup too" });
  expect(shown(next, at("14:00"))).toMatchObject({ open: true, note: "Soup too" });
  expect(
    shown(pressed(next, at("15:00"), { to: "message", note: " " }), at("15:00")).note,
  ).toBeNull();
  // The same text writes nothing; an emptied one takes the message under the decision's away too.
  expect(
    press(next, hours, at("15:00"), { to: "message", note: "Soup too" }, "UTC").change,
  ).toEqual([]);
  const both = pressed(next, at("15:00"), { to: "closed", length: "today", note: "Sold out" });
  expect(shown(both, at("15:00"))).toMatchObject({ note: "Sold out", standing: "Soup too" });
  expect(shown(pressed(both, at("15:10"), { to: "message" }), at("15:10"))).toMatchObject({
    open: false,
    note: null,
  });
});

test("the sign knows when the hours begin, and midnight and tomorrow are the app's own", () => {
  expect(shown([], at("09:40")).begins).toBe(at("11:00").toISOString());
  expect(shown([], at("13:40")).begins).toBeUndefined();
  // The night the clocks go forward is an hour short, and this time tomorrow is the same clock time.
  const evening = new Date("2027-03-27T18:00Z");
  const zone = "Europe/Mariehamn";
  const until = (length: string) =>
    press([], undefined, evening, { to: "closed", length }, zone).add.until.toISOString();
  expect(until("today")).toBe("2027-03-27T22:00:00.000Z");
  expect(until("day")).toBe("2027-03-28T17:00:00.000Z");
});
