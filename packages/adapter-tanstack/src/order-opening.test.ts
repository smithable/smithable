import { expect, test } from "vitest";

const path: string = "../templates/src/kit/order-opening.ts";
const { ordering } = await import(path);
const hoursPath: string = "../templates/src/kit/hours.ts";
const { hoursChange } = await import(hoursPath);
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
  // The weekly hours are said only while they decide: not while a decision of the staff holds.
  expect(ordering(rows, hours, at("09:00"), "UTC").menu(false).byHand).toBe(true);
  expect(
    ordering([row(4, "closed", "08:00", "20:00")], hours, at("12:00"), "UTC").menu(false).byHand,
  ).toBe(true);
  const message = { ...row(4, "closed", "08:00", "20:00"), state: null };
  expect(
    ordering([message, row(5, "open", "08:00", "10:00")], hours, at("12:00"), "UTC").menu(false)
      .byHand,
  ).toBeUndefined();
  // Open past the weekly closing from before it: a time after that closing can be had.
  const late = ordering([row(7, "open", "11:30", "22:00")], hours, at("19:45"), "UTC", 60);
  expect(late.menu(true)).toMatchObject({ byHand: true, earliest: "2027-01-01T20:45:00.000Z" });
  const open = ordering([row(3, "open", "08:00", "10:00")], hours, at("09:00"), "UTC", 20);
  expect(open.refusal("wanted", at("09:19"))).toBe("too-early:wanted:2027-01-01T09:20:00.000Z");
  expect(open.refusal("wanted", at("10:00"))).toBeUndefined();
  expect(open.refusal("wanted", at("11:30"))).toBe("too-late:wanted:2027-01-01T10:00:00.000Z");
  // Open for two hours over a closing with no end, which holds again after them.
  const over = [row(5, "closed", "08:00", null), row(6, "open", "11:00", "13:00")];
  expect(ordering(over, hours, at("12:00"), "UTC").menu(false)).toMatchObject({
    open: true,
    byHand: true,
  });
  // Closed by staff up to the weekly closing: neither then nor at that time, and the next is offered.
  const evening = ordering([row(8, "closed", "18:00", "20:00")], hours, at("12:00"), "UTC");
  for (const wanted of ["19:00", "20:00"])
    expect(evening.refusal("wanted", at(wanted))).toBe(
      "outside-hours:wanted:2027-01-04T11:00:00.000Z",
    );
  expect(evening.refusal("wanted", at("17:59"))).toBeUndefined();
  expect(ordering([], hours, at("12:00"), "UTC").refusal("wanted", at("20:00"))).toBeUndefined();
  // Opened by hand until the evening, and closed by a later plan from six: not at the end either.
  const plans = [row(9, "open", "11:30", "20:00"), row(10, "closed", "18:00", "20:00")];
  const planned = ordering(plans, hours, at("12:00"), "UTC");
  expect(planned.refusal("wanted", at("20:00"))).toMatch(/^outside-hours:wanted/);
  expect(planned.refusal("wanted", at("17:59"))).toBeUndefined();
  // Without weekly hours nothing closes the shop once the plan is over.
  const always = ordering(plans, undefined, at("12:00"), "UTC");
  expect(always.refusal("wanted", at("20:00"))).toBeUndefined();
  // Opened before the weekly hours, and a plan closes a little sooner: the last time is before it.
  const sooner = [row(11, "open", "08:00", "10:00"), row(12, "closed", "09:45", "10:00")];
  expect(ordering(sooner, hours, at("09:00"), "UTC").refusal("wanted", at("11:30"))).toBe(
    "too-late:wanted:2027-01-01T09:40:00.000Z",
  );
  // Ten minutes before the end and twenty ahead: no last time is promised that is refused too.
  const ending = ordering([row(3, "open", "08:00", "10:00")], hours, at("09:50"), "UTC", 20);
  expect(ending.refusal("wanted", at("10:30"))).toBe("outside-hours:wanted");
  // Opened outside the weekly hours until ten: those are not what an order now goes by.
  expect(open.menu(true).byHand).toBe(true);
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

test("whatever decisions overlap, no time is taken or offered while closed, and none open is called closed", () => {
  const spans = [
    ["08:00", "10:00"],
    ["09:00", "09:30"],
    ["09:45", "10:00"],
    ["11:30", "20:00"],
    ["18:00", "20:00"],
    ["19:00", "21:00"],
    ["18:00", null],
  ] as const;
  const rows = (id: number) =>
    spans.flatMap(([from, until]) => [
      row(id, "open", from, until),
      row(id, "closed", from, until),
    ]);
  const quarter = (i: number) => new Date(+at("08:00") + i * 900_000);
  for (const first of rows(1))
    for (const second of rows(2))
      for (const weekly of [hours, undefined])
        for (const now of [at("09:00"), at("18:30")]) {
          // What holds at a time, read plainly: the decision begun last, or else the weekly hours.
          const isOpen = (time: Date) => {
            const on = [first, second]
              .filter((r) => r.from <= time && (!r.until || r.until > time))
              .sort((a, b) => +b.from - +a.from || b.id - a.id)[0];
            return on
              ? on.state === "open"
              : !weekly || (time >= at("11:00") && time < at("20:00"));
          };
          if (!isOpen(now)) continue;
          const shop = ordering([first, second], weekly, now, "UTC");
          for (let i = 0; i < 60; i++) {
            const time = quarter(i);
            if (time < now) continue;
            const said: string | undefined = shop.refusal("wanted", time);
            const seen = JSON.stringify([first, second, !!weekly, now, time, said]);
            if (!said) expect(isOpen(time) || isOpen(new Date(+time - 60_000)), seen).toBe(true);
            if (said?.startsWith("outside-hours")) expect(isOpen(time), seen).toBe(false);
            const offered = said?.split(":").slice(2).join(":");
            if (offered) expect(shop.refusal("wanted", new Date(offered)), seen).toBeUndefined();
          }
        }
});
