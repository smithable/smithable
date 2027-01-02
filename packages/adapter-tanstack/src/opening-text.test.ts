import { expect, test } from "vitest";

const kit = "../templates/src/kit";
const { press, sign } = await import(`${kit}/opening-staff.ts`);
const { hoursText } = await import(`${kit}/hours.ts`);
const { signText, lengthText, planText } = await import(`${kit}/opening-text.ts`);
const zone = "Europe/Mariehamn";
/** Friday 1 January in the app's zone, two hours ahead of UTC. */
const at = (time: string, day = "01") => new Date(`2027-01-${day}T${time}:00+02:00`);
const early: [number, number][] = [[660, 1200]];
const late: [number, number][] = [[660, 1320]];
const hours = { mon: early, tue: early, wed: early, thu: early, fri: late, sat: late };
type Row = {
  id: number;
  state: string | null;
  from: Date;
  until: Date | null;
  note: string | null;
};

/** The sign after these presses, each at its time, as Aino Virtanen makes them. */
function seen(now: Date, asked: [Date, object][] = [], open: object | null = hours) {
  let rows: Row[] = [];
  for (const [when, one] of asked) {
    const { change, add } = press(rows, open ?? undefined, when, one, zone);
    rows = rows.map((r) => ({ ...r, ...change.find((c: { id: number }) => c.id === r.id) }));
    if (add) rows.push({ id: rows.length + 1, ...add });
  }
  return { ...sign(rows, open ?? undefined, now, zone), who: "Aino Virtanen", may: true };
}
const text = (...given: Parameters<typeof seen>) =>
  signText(seen(...given), given[2] !== null, zone);
const sold = { to: "closed", length: "hours", note: "Sold out for today." };

test("the sign says until when and why, and a time only when one is known", () => {
  expect(text(at("13:00"))).toEqual(["Orders are open until 22:00, by the opening hours."]);
  expect(text(at("09:40"))).toEqual(["Orders are closed until 11:00 today, by the opening hours."]);
  expect(text(at("14:00"), [[at("13:40"), sold]])).toEqual([
    "Orders are closed until 11:00 tomorrow. Closed by Aino Virtanen today at 13:40.",
    "Customers see: “Sold out for today.”",
  ]);
  const always = (to: string) => [at("13:40"), { to, length: "always" }] as [Date, object];
  expect(text(at("14:00"), [always("open")])).toEqual([
    "Opening hours not active - change by hand.",
  ]);
  expect(text(at("14:00"), [always("closed")])).toEqual([
    "Closed by Aino Virtanen today at 13:40.",
  ]);
  expect(text(at("14:00"), [], null)).toEqual(["No opening hours set."]);
  expect(text(at("14:00"), [always("open")], null)).toEqual(["No opening hours set."]);
  // Nobody is named who is not known: a record an import or the app itself made.
  const now = { ...seen(at("14:00"), [always("closed")]), who: undefined };
  expect(signText(now, true, zone)).toEqual(["Closed today at 13:40."]);
});

test("a closing ahead ends the open time, and that is not said to be the hours' doing", () => {
  const plan = { to: "plan", from: at("15:00"), until: at("18:00"), note: "Yearly check" };
  const open = text(at("13:00"), [[at("12:00"), plan]]);
  expect(open).toEqual(["Orders are open until 15:00."]);
  expect(text(at("16:00"), [[at("12:00"), plan]])).toEqual([
    "Orders are closed until 18:00 today. Closed by Aino Virtanen today at 15:00.",
    "Customers see: “Yearly check”",
  ]);
  const by = (from: Date, until: Date) =>
    planText({ from: from.toISOString(), until: until.toISOString() }, zone);
  expect(by(at("15:00", "11"), at("18:00", "11"))).toBe("Monday 11 January, 15:00 to 18:00");
  expect(by(at("15:00", "11"), at("09:00", "12"))).toBe(
    "Monday 11 January, 15:00 to Tuesday 12 January, 09:00",
  );
});

test("each length says what follows from it", () => {
  const all = (now: ReturnType<typeof seen>) =>
    Object.keys(now.next).map((length) => lengthText(now, length, zone));
  expect(all(seen(at("13:40")))).toEqual([
    "Open again tomorrow at 11:00",
    "Open again tomorrow at 11:00",
    "Open again tomorrow at 13:40",
    "You then open and close by hand",
  ]);
  expect(all(seen(at("09:40")))).toEqual([
    "Open from now on, and until 22:00 by the hours",
    "Open until midnight",
    "Open until tomorrow at 09:40",
    "You then open and close by hand",
  ]);
  // Without hours, a shop that is open closes for a while, and one that is closed opens again.
  expect(all(seen(at("13:40"), [], null))).toEqual([
    "Open again at midnight",
    "Open again tomorrow at 13:40",
    "You then open and close by hand",
  ]);
});

test("the hours are written as people say them", () => {
  expect(hoursText(hours)).toBe(
    "Monday to Thursday 11:00 to 20:00, Friday and Saturday 11:00 to 22:00",
  );
  expect(
    hoursText({
      tue: [
        [540, 720],
        [780, 1440],
      ],
      thu: early,
    }),
  ).toBe("Tuesday 09:00 to 12:00, 13:00 to 00:00, Thursday 11:00 to 20:00");
});
