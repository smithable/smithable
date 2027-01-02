import { expect, test } from "vitest";

const path: string = "../templates/src/kit/order-opening.ts";
const { ordering, hoursChange, press, sign } = await import(path);
const at = (time: string) => new Date(`2027-01-01T${time}:00Z`);
const hours = { fri: [[660, 1200]], mon: [[660, 1200]] };
const row = (
  id: number,
  state: string | null,
  from: string,
  until: string | null,
  note: string | null = null,
) => ({ id, state, from: at(from), until: until && at(until), note });

test("a message follows hours and yields to a decision's note without exposing future notices", () => {
  const rows = [
    row(1, null, "06:00", null, "Winter menu"),
    row(2, "closed", "13:00", "15:00", "Sold out"),
    row(3, null, "13:30", "14:30", "Back soon"),
    row(4, "open", "14:00", "14:15"),
  ];
  const menu = (time: string) => ordering(rows, hours, at(time), "UTC").menu(false);
  expect(menu("09:00")).toEqual({
    asOf: at("09:00").toISOString(),
    open: false,
    note: "Winter menu",
    opens: at("11:00").toISOString(),
    until: at("11:00").toISOString(),
  });
  expect(menu("11:00")).toMatchObject({
    open: true,
    note: "Winter menu",
    until: at("13:00").toISOString(),
  });
  expect(menu("13:30")).toMatchObject({
    open: false,
    note: "Sold out",
    opens: at("14:00").toISOString(),
  });
  expect(menu("14:00")).toMatchObject({ open: true, note: "Back soon" });
  expect(menu("14:15")).toMatchObject({ open: false, note: "Sold out" });
  expect(menu("15:00")).toMatchObject({ open: true, note: "Winter menu" });
});

test("closing during service rejects stale baskets and skips a closed weekend", () => {
  const rows = [row(1, "closed", "13:00", "22:00")];
  const before = ordering(rows, hours, at("12:45"), "UTC", 20);
  expect(before.refusal()).toBeUndefined();
  expect(before.refusal("wanted", at("13:10"))).toBe(
    "outside-hours:wanted:2027-01-04T11:00:00.000Z",
  );
  expect(before.menu(true).earliest).toBe("2027-01-04T11:00:00.000Z");
  const closed = ordering(rows, hours, at("13:00"), "UTC");
  expect(closed.refusal()).toBe("order-closed");
  expect(closed.menu(false).opens).toBe("2027-01-04T11:00:00.000Z");
});

test("manual control, ties, optional hours and pickup lead and end", () => {
  const rows = [row(2, "closed", "08:00", null), row(1, "open", "08:00", null)];
  expect(ordering(rows, undefined, at("09:00")).menu(false)).toMatchObject({
    open: false,
    opens: null,
  });
  expect(ordering([], undefined, at("09:00")).refusal()).toBeUndefined();
  const open = ordering([row(3, "open", "08:00", "10:00")], hours, at("09:00"), "UTC", 20);
  expect(open.refusal("wanted", at("09:19"))).toBe("too-early:wanted:2027-01-01T09:20:00.000Z");
  expect(open.refusal("wanted", at("10:00"))).toBeUndefined();
  expect(open.refusal("wanted", at("11:30"))).toBe("outside-hours:wanted");
  expect(
    ordering([rows[1]], hours, at("09:00"), "UTC").refusal("wanted", at("23:00")),
  ).toBeUndefined();
});

test("weekly boundaries include midnight and both clock changes in the app zone", () => {
  const zone = "Europe/Mariehamn";
  const change = (now: string) =>
    hoursChange({ sun: [[210, 270]] }, new Date(now), zone)?.toISOString();
  expect(change("2027-03-28T00:55Z")).toBe("2027-03-28T01:00:00.000Z");
  expect(change("2027-10-31T00:45Z")).toBe("2027-10-31T01:00:00.000Z");
  expect(change("2027-10-31T01:10Z")).toBe("2027-10-31T01:30:00.000Z");
  expect(
    hoursChange({ fri: [[660, 1440]], sat: [[0, 60]] }, at("22:00"), "UTC").toISOString(),
  ).toBe("2027-01-02T01:00:00.000Z");
});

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
  expect(shown(close("always"), at("13:41"))).toMatchObject({ open: false, until: null, hand: true });
  // Opened before the hours begin, it stays open through them.
  const early = pressed([], at("09:40"), { to: "open", length: "hours" });
  expect(shown(early, at("09:41"))).toMatchObject({ open: true, until: at("20:00").toISOString() });
  // No hours to wait for, and none while staff open and close by hand.
  const byHours = { to: "open", length: "hours" };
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
  expect(shown(pressed(next, at("15:00"), { to: "message", note: " " }), at("15:00")).note).toBeNull();
});
