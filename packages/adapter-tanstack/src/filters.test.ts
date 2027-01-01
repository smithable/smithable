import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

vi.mock("drizzle-orm", () => ({
  and: (...bounds: unknown[]) => bounds,
  gte: (_column: unknown, value: unknown) => ({ gte: value }),
  lt: (_column: unknown, value: unknown) => ({ lt: value }),
}));

// Test the kit modules as generated apps get them, through paths the build does not follow.
const zonedPath: string = "../templates/src/kit/zoned.ts";
const paramsPath: string = "../templates/src/kit/params.ts";
const rangePath: string = "../templates/src/kit/date-range.ts";
const filterPath: string = "../templates/src/kit/filter.ts";
const clockPath: string = "../templates/src/kit/now.ts";
interface Kind {
  input?: "number" | "date";
  moments?: boolean;
}
interface Ends {
  from: string;
  to: string;
}
const range = (await import(rangePath)) as {
  endsOf(value: string | undefined, filter: Kind, timeZone?: string): Ends;
  rangeOf(ends: Ends, filter: Kind, timeZone?: string): string | undefined;
  settled(value: string | undefined, filter: Kind, timeZone?: string): string | undefined;
  datesText(ends: Ends, timeZone?: string): string;
  openSide(ends: Ends, side: keyof Ends): string | undefined;
};
const zoned = (await import(zonedPath)) as {
  relativeDays(value: string, now: Date, timeZone?: string): { from?: string; to?: string };
};
const params = (await import(paramsPath)) as {
  asTyped(value: string): unknown;
  text(value: unknown, max?: number): string | undefined;
  listQuery(data: unknown): { q?: string; f?: Record<string, string> };
  withDefaults(
    given: Record<string, string | undefined>,
    defaults: Record<string, string>,
  ): Record<string, string | undefined>;
  periodSort(
    filters: string[],
    values?: Record<string, string | undefined>,
    defaults?: Record<string, string>,
  ): string | undefined;
};

test("a relative date spans the right days in the app's time zone; a week starts on Monday", () => {
  const { relativeDays } = zoned;
  // 23:30 UTC on a Wednesday is already Thursday the 15th in Mariehamn (UTC+3 in October).
  const now = new Date("2026-10-14T23:30:00Z");
  const tz = "Europe/Mariehamn";
  expect(relativeDays("today", now, tz)).toEqual({ from: "2026-10-15", to: "2026-10-16" });
  expect(relativeDays("today", now, "UTC")).toEqual({ from: "2026-10-14", to: "2026-10-15" });
  expect(relativeDays("thisWeek", now, tz)).toEqual({ from: "2026-10-12", to: "2026-10-19" });
  expect(relativeDays("thisMonth", now, tz)).toEqual({ from: "2026-10-01", to: "2026-11-01" });
  expect(relativeDays("upcoming", now, tz)).toEqual({ from: "2026-10-15" });
  expect(relativeDays("past", now, tz)).toEqual({ to: "2026-10-15" });
  // December's month ends in the next year; a Sunday's week began the Monday before.
  expect(relativeDays("thisMonth", new Date("2026-12-20T12:00:00Z"), "UTC")).toEqual({
    from: "2026-12-01",
    to: "2027-01-01",
  });
  expect(relativeDays("thisWeek", new Date("2026-10-18T12:00:00Z"), "UTC")).toEqual({
    from: "2026-10-12",
    to: "2026-10-19",
  });
});

test("a page's defaults fill what the address leaves out, and 'all' clears one", () => {
  const { withDefaults } = params;
  const defaults = { startsAt: "upcoming", status: "open,full" };
  expect(withDefaults({}, defaults)).toEqual(defaults);
  expect(withDefaults({ startsAt: "past" }, defaults)).toEqual({
    startsAt: "past",
    status: "open,full",
  });
  expect(withDefaults({ startsAt: "all", q: "yoga" }, defaults)).toEqual({
    q: "yoga",
    status: "open,full",
  });
});

test("a search or a filter that is a number or a yes or no is kept, as it was typed", () => {
  const { asTyped, text, listQuery } = params;
  expect(text(1984)).toBe("1984");
  expect(text(0)).toBe("0");
  expect(text(true)).toBe("true");
  expect(text(false)).toBe("false");
  expect(text(1984, 3)).toBeUndefined();
  for (const other of [undefined, null, ["1984"], { q: "1984" }])
    expect(text(other)).toBeUndefined();
  expect(listQuery({ q: 1984, f: { year: 1984, listed: false, tags: ["a"] } })).toMatchObject({
    q: "1984",
    f: { year: "1984", listed: "false" },
  });
  // What would change when read as a number, or be nothing at all, stays as it was typed.
  for (const typed of ["1e3", "1.50", "-0", "9789100123456789012", "null", "true"])
    expect(asTyped(typed)).toBe(typed);
  // The addresses the app's own search box writes, and an object, are read as before.
  expect(asTyped('"1984"')).toBe("1984");
  expect(asTyped('{"a":1}')).toEqual({ a: 1 });
  // Not JSON: the router keeps the text when this throws.
  expect(() => asTyped("gaudy")).toThrow();
});

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Studio, timezone: Europe/Mariehamn }
models:
  Session:
    fields:
      title: string!
      startsAt: datetime!
      status: open | full | canceled
      places: int
pages:
  sessions:
    crud: Session
    filters: [startsAt, status, places, createdAt]
    defaultFilter: { startsAt: upcoming, status: [open, full] }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  },
  ir,
).auth as AuthIR;

test("the list route applies the page's defaults and the time zone, and marks folded filters", () => {
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  sessions:\n    filters: { shown: [startsAt, status] }\n",
    },
    ir,
  ).ux;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent(), ux });
  const route = files.find((f) => f.path === "src/routes/sessions/index.tsx")?.content ?? "";
  // The server function reads the address with the defaults; a date range in the app's time zone.
  expect(route).toContain(
    'withDefaults(given.f ?? {}, { startsAt: "upcoming", status: "open,full" })',
  );
  expect(route).toContain(
    'inRange(schema.sessions.startsAt, data.f?.startsAt, "instant", 1, personZone(app.timeZone))',
  );
  expect(route).toContain(
    'inRange(schema.sessions.createdAt, data.f?.createdAt, "instant", 1, personZone(app.timeZone))',
  );
  expect(route).toContain('inRange(schema.sessions.places, data.f?.places, "number")');
  expect(route).toContain('import { app } from "#/generated/app";');
  expect(route).toMatch(/import \{ [^}]*withDefaults[^}]* \} from "#\/kit\/params";/);
  // The kit gets the address as it is and the defaults, and which filters fold.
  expect(route).toContain("values={values}");
  expect(route).toContain('defaults={{ startsAt: "upcoming", status: "open,full" }}');
  expect(route).toMatch(/name: "places"[^}]*folded: true/);
  expect(route).toMatch(/name: "createdAt"[^}]*folded: true/);
  expect(route).not.toMatch(/name: "startsAt"[^}]*folded/);
  // Without the ux file's shown, nothing folds; without defaults, the address is read as it is.
  const plain = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const plainRoute = plain.find((f) => f.path === "src/routes/sessions/index.tsx")?.content ?? "";
  expect(plainRoute).not.toContain("folded");
});

test("a filter on a reference is a search from 200 readable records, or as the ux file says (A 208)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Rooms }
models:
  Room:
    fields:
      name: string!
  Booking:
    fields:
      room: Room!
pages:
  bookings:
    crud: Booking
    filters: [room]
`,
  }).ir as SpecIR;
  const route = (pick?: string) => {
    const ux = pick
      ? validateUx(
          {
            path: "smithable.ux.yml",
            text: `smithableUx: 0.1\npages:\n  bookings:\n    filters: { pick: { room: ${pick} } }\n`,
          },
          spec,
        ).ux
      : undefined;
    const files = generateApp(spec, {
      smithableVersion: "0.0.0",
      auth,
      content: emptyContent(),
      ux,
    });
    const at = (path: string) => files.find((f) => f.path === path)?.content ?? "";
    return { list: at("src/routes/bookings/index.tsx"), data: at("src/generated/room.server.ts") };
  };
  // Unsaid: the related records the viewer may read are counted, never listed to decide.
  const counted = route();
  expect(counted.data).toContain("pickCount(viewer: Viewer | null): number {");
  expect(counted.list).toContain("const pickRoomMany = roomData.pickCount(viewer) >= 200;");
  expect(counted.list).toContain(
    "options: { room: pickRoomMany ? pickRoomChosen : (await roomData.list(viewer))",
  );
  expect(counted.list).toContain(
    "search: options.roomSearch ? (text: string) => pickRoom({ data: { text } }) : undefined",
  );
  // Said: always a search, or always the list as before (core's ux.ts: "every related record").
  expect(route("search").list).toContain("const pickRoomMany = true;");
  const listed = route("list").list;
  expect(listed).not.toContain("pickRoom");
  expect(listed).toContain("options: { room: (await roomData.list(viewer))");
});

test("filters.look: chips makes every choice and reference a row of chips, a picture on a related record's (look-gap §4)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Instructor:
    fields:
      name: string!
      portrait: picture
  Lesson:
    fields:
      instructor: Instructor!
      level: beginner | allLevels | advanced
pages:
  lessons:
    crud: Lesson
    filters: [instructor, level]
`,
  }).ir as SpecIR;
  const route = (look?: string) => {
    const ux = look
      ? validateUx(
          {
            path: "smithable.ux.yml",
            text: `smithableUx: 0.1\npages:\n  lessons:\n    filters: { look: ${look} }\n`,
          },
          spec,
        ).ux
      : undefined;
    const files = generateApp(spec, {
      smithableVersion: "0.0.0",
      auth,
      content: emptyContent(),
      ux,
    });
    return files.find((f) => f.path === "src/routes/lessons/index.tsx")?.content ?? "";
  };
  const chips = route("chips");
  expect(chips).toMatch(/name: "instructor"[^}]*chips: true/);
  expect(chips).toMatch(/name: "level"[^}]*chips: true/);
  expect(chips).toContain(
    "picture: r.portrait ? `/files/instructor/${r.id}/portrait?v=${r.portrait.file.slice(-29, -5)}` : undefined",
  );
  // Unsaid: today's controls, no pictures asked for.
  const plain = route();
  expect(plain).not.toContain("chips: true");
  expect(plain).not.toContain("/files/instructor/");
});

test("last month and this year, across a year's turn", () => {
  const january = new Date("2027-01-15T12:00:00Z");
  expect(zoned.relativeDays("lastMonth", january, "UTC")).toEqual({
    from: "2026-12-01",
    to: "2027-01-01",
  });
  expect(zoned.relativeDays("thisYear", january, "UTC")).toEqual({
    from: "2027-01-01",
    to: "2028-01-01",
  });
});

test("what a list mail's day reaches, and the order of dates", async () => {
  const path: string = "../templates/src/kit/zoned.ts";
  const { earlier, withinRange } = (await import(path)) as {
    earlier(a: unknown, b: unknown): number;
    withinRange(day: string, within: unknown): string;
  };
  expect(withinRange("2026-12-31", "today")).toBe("2026-12-31..2026-12-31");
  expect(withinRange("2026-12-31", "tomorrow")).toBe("2027-01-01..2027-01-01");
  expect(withinRange("2026-12-31", { amount: 2, unit: "week" })).toBe("..2027-01-13");
  expect(earlier("2026-01-01", "2026-01-02")).toBe(-1);
  expect(earlier(new Date("2026-01-02T00:00:00Z"), new Date("2026-01-01T00:00:00Z"))).toBe(1);
  expect(earlier(undefined, "2026-01-01")).toBe(1);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("server relative filters follow the moved development clock", async () => {
  const { inRange } = (await import(filterPath)) as {
    inRange(
      column: unknown,
      value: string,
      kind: string,
      scale?: number,
      timeZone?: string,
    ): unknown;
  };
  const { setClockAt, setClockOffset } = (await import(clockPath)) as {
    setClockAt(time: number): void;
    setClockOffset(offset: number): void;
  };
  vi.stubEnv("DEV", true);
  vi.useFakeTimers({ now: new Date("2026-12-01T10:00:00Z") });
  const moved = new Date("2026-12-16T12:00:00Z");
  const column = {};
  setClockAt(moved.getTime());
  try {
    expect(inRange(column, "upcoming", "instant")).toEqual({ gte: moved });
    expect(inRange(column, "past", "instant")).toEqual({ lt: moved });
    expect(inRange(column, "today", "date", 1, "UTC")).toEqual([
      { gte: "2026-12-16" },
      { lt: "2026-12-17" },
    ]);
  } finally {
    setClockOffset(0);
  }
});

test("a period fills the two dates, and dates that are a period's are that period (T3845)", () => {
  // A Wednesday.
  vi.useFakeTimers({ now: new Date("2026-12-16T12:00:00Z") });
  const day: Kind = { input: "date" };
  const moment: Kind = { input: "date", moments: true };
  const periods = {
    upcoming: ["2026-12-16", ""],
    today: ["2026-12-16", "2026-12-16"],
    thisWeek: ["2026-12-14", "2026-12-20"],
    thisMonth: ["2026-12-01", "2026-12-31"],
    lastMonth: ["2026-11-01", "2026-11-30"],
    thisYear: ["2026-01-01", "2026-12-31"],
  };
  for (const [period, [from = "", to = ""]] of Object.entries(periods))
    for (const kind of [day, moment]) {
      expect(range.endsOf(period, kind, "UTC"), period).toEqual({ from, to });
      expect(range.settled(period, kind, "UTC"), period).toBe(period);
      if (period !== "upcoming" || kind === day)
        expect(range.rangeOf({ from, to }, kind, "UTC"), period).toBe(period);
    }
  // A day before today; a moment before now, which today has too.
  expect(range.endsOf("past", day, "UTC")).toEqual({ from: "", to: "2026-12-15" });
  expect(range.endsOf("past", moment, "UTC")).toEqual({ from: "", to: "2026-12-16" });
  expect(range.rangeOf({ from: "", to: "2026-12-15" }, day, "UTC")).toBe("past");
  // Dates of one's own stay dates, the earlier first; numbers are left as they are.
  expect(range.rangeOf({ from: "2026-12-20", to: "2026-12-09" }, day, "UTC")).toBe(
    "2026-12-09..2026-12-20",
  );
  expect(range.rangeOf({ from: "50", to: "" }, { input: "number" })).toBe("50..");
  expect(range.rangeOf({ from: "", to: "" }, day)).toBeUndefined();
});

test("from today is the whole of today, which upcoming is not where a day has moments (T3845)", () => {
  // At noon: upcoming leaves out the morning's, and past the evening's; whole days have them all.
  vi.useFakeTimers({ now: new Date("2026-12-16T12:00:00Z") });
  const moment: Kind = { input: "date", moments: true };
  for (const days of ["2026-12-16..", "..2026-12-16"])
    expect(range.settled(days, moment, "UTC")).toBe(days);
  expect(range.datesText(range.endsOf("2026-12-16..", moment), "UTC")).toBe("From 16 Dec");
  // The period itself stays, though its fields show the same days.
  for (const period of ["upcoming", "past"])
    expect(range.settled(period, moment, "UTC")).toBe(period);
  // Whole days against whole days are the same either way.
  expect(range.settled("2026-12-16..", { input: "date" }, "UTC")).toBe("upcoming");
  expect(range.settled("2026-12-16..2026-12-16", moment, "UTC")).toBe("today");
});

test("a range of one's own is said in dates, the year only when it is not this one (T3845)", () => {
  vi.useFakeTimers({ now: new Date("2026-12-16T12:00:00Z") });
  const said = (from: string, to: string) => range.datesText({ from, to }, "UTC");
  expect(said("2026-12-09", "2026-12-20")).toBe("9–20 Dec");
  expect(said("2026-12-09", "")).toBe("From 9 Dec");
  expect(said("", "2026-12-20")).toBe("Until 20 Dec");
  expect(said("2026-12-09", "2026-12-09")).toBe("9 Dec");
  expect(said("2026-11-28", "2026-12-03")).toBe("28 Nov – 3 Dec");
  expect(said("2025-12-28", "2026-01-03")).toBe("28 Dec 2025 – 3 Jan 2026");
  expect(said("2025-03-09", "2025-03-20")).toBe("9–20 Mar 2025");
});

const listRoute = (page: string, rules: Partial<AuthIR> = {}, look?: string) => {
  const of = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, listed: bool, startsAt: datetime, endsAt: datetime } }
pages:
  sessions: { crud: Session${page} }
`,
  });
  expect(of.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const files = generateApp(of.ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth: { ...auth, ...rules },
    content: emptyContent(),
    ...(look
      ? {
          ux: validateUx(
            { path: "smithable.ux.yml", text: `smithableUx: 0.1\npages:\n  sessions: ${look}\n` },
            of.ir as SpecIR,
          ).ux,
        }
      : {}),
  });
  return files.find((f) => f.path === "src/routes/sessions/index.tsx")?.content ?? "";
};

test("the search stands in the filters' row; a list with a search alone has the search alone (T3845)", () => {
  const inside = /<Filters\s[\s\S]*?>\n\s*<SearchBox\s[\s\S]*?\/>\n\s*<\/Filters>/;
  expect(listRoute(", search: [title], filters: [startsAt]")).toMatch(inside);
  expect(listRoute(", search: [title], sortable: [title]")).toMatch(inside);
  expect(listRoute(", search: [title]")).not.toContain("<Filters");
  expect(listRoute(", search: [title]")).toContain("<SearchBox");
  expect(listRoute(", filters: [startsAt]")).not.toContain("<SearchBox");
});

test("a filter on a field the read rule fixes is drawn only for those who read more (T3845)", () => {
  const page = ", filters: [listed, startsAt]";
  const hidden = /name: "listed",[^}]*hidden: !\((.*?)\)(?:,\n| \})/;
  expect(listRoute(page)).not.toContain("hidden:");
  // The public reads the listed ones; the roles that read every session, or add their own, choose.
  const open = {
    ...auth.public,
    read: ["Session"],
    readWhere: { Session: { listed: true } },
    create: [],
  };
  const of = listRoute(page, { public: open });
  expect(of.match(/hidden:/g)).toHaveLength(1);
  const rule = hidden.exec(of)?.[1] ?? "";
  expect(rule).toContain("viewer != null");
  expect(rule).toContain('"admin"');
  // With records private, whoever signs in may add one, and have an unlisted one of their own.
  expect(
    hidden.exec(
      listRoute(page, { defaultAccess: "private", public: { ...open, create: ["Session"] } }),
    )?.[1],
  ).toBe("viewer != null");
});

test("an open side of a date range says so; with neither side set both are dates to fill in", () => {
  const sides = (value: string | undefined) => {
    const ends = range.endsOf(value, { input: "date" }, "UTC");
    return [range.openSide(ends, "from"), range.openSide(ends, "to")];
  };
  expect(sides("upcoming")).toEqual([undefined, "No end"]);
  expect(sides("past")).toEqual(["No start", undefined]);
  expect(sides("2026-12-09..")).toEqual([undefined, "No end"]);
  expect(sides("thisWeek")).toEqual([undefined, undefined]);
  expect(sides(undefined)).toEqual([undefined, undefined]);
});

test("Upcoming orders a list from the soonest and Past from the latest; the first filter decides (T3903)", () => {
  const { periodSort } = params;
  expect(periodSort(["startsAt"], { startsAt: "upcoming" })).toBe("startsAt");
  expect(periodSort(["startsAt"], { startsAt: "past" })).toBe("-startsAt");
  for (const other of [undefined, "all", "thisWeek", "2026-12-16.."])
    expect(periodSort(["startsAt"], { startsAt: other })).toBeUndefined();
  expect(periodSort(["startsAt", "endsAt"], { startsAt: "past", endsAt: "upcoming" })).toBe(
    "-startsAt",
  );
  // The page's default counts, and so does its being cleared.
  expect(periodSort(["startsAt"], {}, { startsAt: "upcoming" })).toBe("startsAt");
  expect(periodSort(["startsAt"], { startsAt: "all" }, { startsAt: "upcoming" })).toBeUndefined();
});

test("a period's order comes after the viewer's own and before the page's (T3903)", () => {
  const server = (route: string) => /const order = (.*);/.exec(route)?.[1];
  const byPeriod =
    'orderOf({ startsAt: schema.sessions.startsAt }, periodSort(["startsAt"], data.f), undefined, ["startsAt"])';
  const filters = ", filters: [startsAt]";
  // No sort at all: the period's, else the newest first.
  expect(server(listRoute(filters))).toBe(byPeriod);
  // What the viewer sorts by wins, and the sort button is told what applies.
  const sortable = listRoute(
    `${filters}, sortable: [title], defaultFilter: { startsAt: upcoming }`,
  );
  expect(server(sortable)).toBe(
    `orderOf({ title: schema.sessions.title }, data.sort, "en") ?? ${byPeriod}`,
  );
  expect(sortable).toContain(
    'const byPeriod = periodSort(["startsAt"], values, { startsAt: "upcoming" });',
  );
  expect(sortable).toContain("periodSort={byPeriod}");
  // The ux file's sort on the same date gives way, in the query and in the page.
  const same = listRoute(filters, {}, "{ table: { sort: startsAt } }");
  expect(server(same)).toBe(byPeriod);
  expect(same).toContain(
    'order ?? orderOf({ field: schema.sessions.startsAt }, "field", "en", ["field"])',
  );
  expect(same).toContain("rows={rows}");
  expect(same).not.toContain("sortRows");
  // One on another field was set on purpose, and stays.
  const other = listRoute(filters, {}, "{ table: { sort: title } }");
  expect(other).not.toContain("periodSort");
  expect(other).toContain('orderOf({ field: schema.sessions.title }, "field", "en")');
  expect(listRoute(", sortable: [startsAt]")).toContain(
    'orderOf({ startsAt: schema.sessions.startsAt }, data.sort, "en", ["startsAt"])',
  );
  // Two dates: the first on the page decides.
  expect(listRoute(", filters: [endsAt, startsAt]")).toContain(
    'periodSort(["endsAt", "startsAt"], data.f)',
  );
});

// The kit files as text (paths the build does not follow).
const kitText = async (file: string): Promise<string> =>
  (
    (await import(/* @vite-ignore */ "../templates/src/kit/" + file + "?raw")) as {
      default: string;
    }
  ).default;

test("a date filter has no Custom chip or Reset date, one Apply, and an open side shows a dash for everyone but a screen reader", async () => {
  const filters = await kitText("Filters.tsx");
  for (const word of ["customDates", "resetDate", "applyDates"]) {
    expect(filters).not.toContain(word);
    expect(await kitText("words/en.ts")).not.toContain(word);
    expect(await kitText("words/sv.ts")).not.toContain(word);
  }
  // The open side: a dash on screen, the words (No start, No end) for a screen reader.
  expect(filters).toContain("<span aria-hidden>-</span>");
  expect(filters).toContain('<span className="sr-only">{open}</span>');
  // The filter's name sits on a row of its own above its choices in the phone's sheet.
  expect(filters).toContain('grouped ? "flex-col"');
});

test("a yes/no filter's No takes the empty ones on a calendar and one reference away (T5313)", () => {
  const of = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, listed: bool, startsAt: datetime, endsAt: datetime } }
  Seat: { fields: { name: string!, session: Session } }
pages:
  seats: { crud: Seat, filters: [session.listed] }
  week: { calendar: { model: Session, starts: startsAt }, filters: [listed] }
`,
  });
  expect(of.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const files = generateApp(of.ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
  });
  for (const path of ["src/routes/seats/index.tsx", "src/routes/week/index.tsx"]) {
    const route = files.find((f) => f.path === path)?.content ?? "";
    expect(route).toContain(
      "or(eq(schema.sessions.listed, false), isNull(schema.sessions.listed))",
    );
    const drizzle = /import \{ (.*) \} from "drizzle-orm"/.exec(route)?.[1]?.split(", ");
    expect(drizzle).toEqual(expect.arrayContaining(["eq", "isNull", "or"]));
  }
});

test("a list can filter on the person who owns the record, and mine is whose the record is", () => {
  const of = validateSpec(
    {
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Service }
models:
  Visit: { ownedBy: technician, fields: { title: string!, technician: User! } }
  Renter: { ownedBy: email, fields: { name: string!, email: email! } }
  Rental: { ownedBy: renter, fields: { title: string!, renter: Renter! } }
pages:
  visits: { crud: Visit, filters: [technician] }
  rentals: { crud: Rental, filters: [owner] }
  renters: { crud: Renter, filters: [owner] }
  myRentals: { crud: Rental, mine: true }
`,
    },
    { roles: ["admin", "member"] },
  );
  expect(of.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const files = generateApp(of.ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
  });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  expect(file("src/routes/visits/index.tsx")).toContain(
    "technician: visitData.people(viewer) ?? []",
  );
  const visits = file("src/generated/visit.server.ts");
  expect(visits).toContain("people(viewer: Viewer | null) {");
  expect(visits).toContain('import { userChoices, withAddresses } from "./user-choices.server";');
  // The page and the Mine filter ask the same: the renter's own, whoever made the rental.
  expect(file("src/routes/my-rentals/index.tsx")).toContain(
    "viewer ? rentalData.belongTo(viewer) : sql`false`",
  );
  expect(file("src/routes/rentals/index.tsx")).toContain(
    'data.f?.owner === "mine" && viewer ? rentalData.belongTo(viewer) : undefined',
  );
  // No name is imported that the route does not use: the app would not pass its type check.
  for (const route of ["rentals", "renters", "my-rentals"])
    expect(file(`src/routes/${route}/index.tsx`)).not.toMatch(
      /import \{[^}]*\beq\b[^}]*\} from "drizzle-orm"/,
    );
  const rentals = file("src/generated/rental.server.ts");
  expect(rentals).toContain(
    "return inArray(schema.rentals.renterId, db.select({ id: schema.renters.id }).from(schema.renters).where(renterData.own(viewer)));",
  );
  // A reference kept as it was is not asked again.
  expect(rentals).toContain("values.renterId !== before?.renterId && !renterData.canRead(");
  expect(rentals).toContain("checkReferences(viewer, updated, before);");
});

test("a reference search checks subtitles and open records beyond the first batch", async () => {
  const path: string = "../templates/src/kit/search.ts";
  type Choice = { value: number; label: string; detail?: string };
  type Page = { id?: number; text: string; offset: number };
  const { formChoices } = (await import(path)) as {
    formChoices(
      query: { id?: number; text?: string },
      many: () => boolean,
      load: (page?: Page) => Choice[],
      open: (rows: Choice[]) => Choice[],
      computed: boolean,
    ): Promise<{ rows: Choice[]; search: boolean }>;
  };
  const choices = Array.from({ length: 250 }, (_, i) => ({
    value: i + 1,
    label: `Client ${i + 1}`,
    detail: i === 249 ? "Unique subtitle" : "",
  }));
  const load = (page?: Page) =>
    !page
      ? choices
      : page.id
        ? choices.filter((c) => c.value === page.id)
        : choices.slice(page.offset, page.offset + 200);
  const open = (rows: Choice[]) => rows.filter((c) => c.value > 210);
  expect((await formChoices({ id: 100 }, () => true, load, open, true)).rows).toEqual([]);
  expect((await formChoices({ text: "unique" }, () => true, load, open, true)).rows).toEqual([
    choices.at(-1),
  ]);
  expect((await formChoices({ text: "" }, () => true, load, open, true)).rows).toEqual(
    choices.slice(210, 230),
  );
});
