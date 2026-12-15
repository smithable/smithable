import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// The kit's zoned.ts and params.ts, as the generated apps get them (paths the build does not follow).
const zonedPath: string = "../templates/src/kit/zoned.ts";
const paramsPath: string = "../templates/src/kit/params.ts";
const zoned = (await import(zonedPath)) as {
  relativeDays(value: string, now: Date, timeZone?: string): { from?: string; to?: string };
};
const params = (await import(paramsPath)) as {
  withDefaults(
    given: Record<string, string | undefined>,
    defaults: Record<string, string>,
  ): Record<string, string | undefined>;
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

test("search and sort share a row, the filters under them; a list without both keeps its rows", () => {
  const route = (page: string) => {
    const of = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, status: open | full, places: int, startsAt: datetime } }
pages:
  sessions: { crud: Session${page} }
`,
    });
    expect(of.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const files = generateApp(of.ir as SpecIR, {
      smithableVersion: "0.0.0",
      auth,
      content: emptyContent(),
    });
    return files.find((f) => f.path === "src/routes/sessions/index.tsx")?.content ?? "";
  };
  const search = ", search: [title]";
  const sort = ", sortable: [title]";
  const some = (...names: string[]) => `, filters: [${names.join(", ")}]`;
  // One row holds the two, in the order the keyboard takes them, with any number of filters.
  const row =
    /<div className="[^"]*md:flex[^"]*">\n\s*<SearchBox\s[\s\S]*?\/>\n\s*<Filters\s[\s\S]*?\/>\n\s*<\/div>\n/;
  for (const filters of ["", some("status"), some("status", "places", "startsAt")])
    expect(route(search + filters + sort)).toMatch(row);
  expect(route(`${search}${sort}, favorites: only`)).toMatch(row);
  // Nothing to share a row with, or the saved-record tabs between the two: as they were.
  for (const page of [
    search,
    sort,
    some("status"),
    search + some("status"),
    some("status") + sort,
    `${search}${sort}, favorites: true`,
  ])
    expect(route(page)).not.toContain("md:flex");
});
