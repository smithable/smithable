import {
  type AuthIR,
  emptyContent,
  type SamplesIR,
  type SpecIR,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

// The kit's calendar is called as a plain function, and what it draws is read as elements.
const element = (type: unknown, props: Record<string, unknown>) => ({ type, props });
vi.mock("react", () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: () => {},
}));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () => ({ ChevronLeft: "i", ChevronRight: "i" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/lib/utils", () => ({ cn: (...names: unknown[]) => names.filter(Boolean).join(" ") }));

const spec = `smithable: 0.1
app: { name: Studio, timezone: Europe/Mariehamn }
models:
  ClassType:
    fields: { name: string!, durationMinutes: int! }
  Session:
    fields: { classType: ClassType!, startsAt: datetime! }
pages:
  sessions: { crud: Session }
  schedule: { calendar: { model: Session, duration: classType.durationMinutes } }
`;
const generate = (text: string, samples?: SamplesIR, uxText?: string) => {
  const ir = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "a",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
    ...(samples ? { samples } : {}),
    ...(uxText ? { ux: validateUx({ path: "smithable.ux.yml", text: uxText }, ir).ux } : {}),
  });
  return (path: string) => files.find((f) => f.path === path)?.content;
};
const file = generate(spec);

test("a calendar loads the range shown through the model's data function, with lengths one reference away", () => {
  const route = file("src/routes/schedule/index.tsx") ?? "";
  expect(route).toContain(
    "sessionData.list(viewer, and(gte(schema.sessions.startsAt, new Date(data.from)), lt(schema.sessions.startsAt, new Date(data.to))))",
  );
  expect(route).toContain("await classTypeData.list(viewer)");
  expect(route).toContain("minutes.get(row.classTypeId)");
  // A block says its session's class type (the model has no title field of its own).
  expect(route).toContain('title: String(row.classType?.name ?? "")');
  expect(route).toContain('allows(pageAccess["sessions"], viewer)');
  expect(file("src/kit/Calendar.tsx")).toBeDefined();
});

test("the new session's form takes its start from the address; seeds are placed around today", () => {
  const form = file("src/routes/sessions/new.tsx") ?? "";
  expect(form).toContain(
    "validateSearch: (s: Search) => optional({ startsAt: text(s.startsAt, 40) })",
  );
  expect(form).toContain("instantOf(search.startsAt, shownZone(app.timeZone))");
  expect(file("src/db/seed.ts")).toContain("function aroundToday(");
});

test("an hour pressed in the calendar is that hour in the zone the calendar is shown in (T5461)", async () => {
  const kit = (name: string): string => `../templates/src/kit/${name}.ts`;
  const { personFrom, shownZone } = await import(kit("time-text"));
  const { instantOf, wallTime } = await import(kit("zoned"));
  const form = file("src/routes/sessions/new.tsx") ?? "";
  const [, read = ""] = /startsAt: (instantOf\(.*?\)\)) \}/.exec(form) ?? [];
  const start = new Function("instantOf", "shownZone", "search", "app", `return ${read};`);
  const app = { timeZone: "Europe/Mariehamn" };
  const opened = (startsAt: string): Date => start(instantOf, shownZone, { startsAt }, app);
  // The calendar gives the hour as it shows it.
  expect(opened("2026-12-28T09:00").toISOString()).toBe("2026-12-28T07:00:00.000Z");
  personFrom(() => ({ zone: "America/New_York" }));
  try {
    const at = opened("2026-12-28T09:00");
    expect(at.toISOString()).toBe("2026-12-28T14:00:00.000Z");
    // The form then shows the hour that was pressed.
    expect(wallTime(at, shownZone(app.timeZone))).toBe("2026-12-28T09:00");
  } finally {
    personFrom(() => ({}));
  }
});

test("without a calendar, no kit file, no search on the new form and no moved samples", () => {
  const plain = generate(spec.replace(/ {2}schedule: .*\n/, ""));
  expect(plain("src/kit/Calendar.tsx")).toBeUndefined();
  expect(plain("src/routes/sessions/new.tsx")).not.toContain("validateSearch");
  expect(plain("src/db/seed.ts")).not.toContain("aroundToday");
});

test("a sample's date and time is the clock's in the app's zone, whatever the machine's", () => {
  const plain = spec.replace(/ {2}schedule: .*\n/, "");
  const seed = generate(plain)("src/db/seed.ts");
  expect(seed).toContain('import { instantOf } from "#/kit/zoned";');
  expect(seed).toContain('startsAt: instantOf("2026-09-01T08:00", app.timeZone)');
  // Without a zone there is none to read it in: UTC, the same on every machine.
  const none = generate(plain.replace(/,? *timezone: [\w/]+/, ""))("src/db/seed.ts");
  expect(none).toContain('startsAt: new Date("2026-09-01T08:00:00.000Z")');
  expect(none).not.toContain("#/kit/zoned");
});

test("a default that names its zone is that moment in a sample file's row, and a text is no call", () => {
  const seed = (at: string, zone: string) => {
    const text = `smithable: 0.1\napp: { name: Desk${zone} }\nmodels:\n  Note:\n    fields: { title: string!, due: 'datetime = ${at}' }\npages:\n  notes: { crud: Note }\n`;
    return generate(text, { Note: [{ title: "Try instantOf(now)" }] })("src/db/seed.ts");
  };
  const zone = ", timezone: Europe/Mariehamn";
  expect(seed("2026-09-01T08:00:45Z", zone)).toContain('due: new Date("2026-09-01T08:00:45Z")');
  expect(seed("2026-09-01T08:00:45Z", zone)).not.toContain("#/kit/zoned");
  expect(seed("2026-09-01T08:00", zone)).toContain(
    'due: instantOf("2026-09-01T08:00", app.timeZone)',
  );
  expect(seed("2026-09-01T08:00", "")).not.toContain("#/kit/zoned");
  // Without either zone it is UTC, never the machine's own.
  expect(seed("2026-09-01T08:00", "")).toContain('due: new Date("2026-09-01T08:00Z")');
  // A calendar's start by its default is moved from the same clock time.
  const booked = spec.replace("startsAt: datetime!", "startsAt: 'datetime! = 2026-09-01T08:00'");
  const rows = { ClassType: [{ name: "Yoga", durationMinutes: 60 }], Session: [{ classType: 1 }] };
  expect(generate(booked, rows)("src/db/seed.ts")).toContain(
    'startsAt: instantOf(aroundToday(new Date("2026-09-01T08:00Z"), 0), app.timeZone)',
  );
});

test("a calendar of records that need a person gets no samples, and no helper to move them", () => {
  const seed = generate(
    spec.replace("startsAt: datetime! }", "startsAt: datetime!, coach: User! }"),
  )("src/db/seed.ts");
  expect(seed).not.toContain("aroundToday");
  expect(seed).not.toContain("#/kit/zoned");
});

test("a calendar filtered by the model's own choice imports the model's labels for its chips", () => {
  const route =
    generate(`smithable: 0.1
app: { name: Conference }
models:
  Talk:
    fields:
      title: string!
      track: design | code
      startsAt: datetime!
pages:
  talks: { crud: Talk }
  schedule:
    calendar: { model: Talk, starts: startsAt }
    filters: [track]
`)("src/routes/schedule/index.tsx") ?? "";
  expect(route).toContain('talkUi.fields.find((f) => f.name === "track")?.choices');
  expect(route).toMatch(/import \{[^}]*\btalkUi\b[^}]*\} from "#\/generated\/talk";/);
});

type Element = { type: unknown; props: Record<string, unknown> };
const found = (node: unknown, type: unknown): Element[] => {
  if (Array.isArray(node)) return node.flatMap((n) => found(n, type));
  if (!node || typeof node !== "object") return [];
  const e = node as Element;
  return [...(e.type === type ? [e] : []), ...found(e.props.children, type)];
};
const text = (node: unknown): string =>
  Array.isArray(node)
    ? node.map(text).join("")
    : node && typeof node === "object"
      ? text((node as Element).props.children)
      : typeof node === "string" || typeof node === "number"
        ? String(node)
        : "";

/** What the kit's calendar draws in UTC: each day's records, the hours at the side and those to press. */
async function drawn(
  search: Record<string, unknown>,
  shifts: [start: string, end: string][],
  more: Record<string, unknown> = {},
) {
  // The kit file as the generated apps get it (a path the build does not follow).
  const path: string = "../templates/src/kit/Calendar.tsx";
  const { Calendar } = (await import(path)) as {
    Calendar: (props: Record<string, unknown>) => Element;
  };
  const dialogPath: string = "../templates/src/kit/Dialog.tsx";
  const { Dialog } = await import(dialogPath);
  const pressed: string[] = [];
  const page = Calendar({
    search,
    items: shifts.map(([start, end], i) => ({
      id: i + 1,
      title: "Shift",
      start: `${start}:00Z`,
      end: `${end}:00Z`,
    })),
    timeZone: "UTC",
    dateOnly: false,
    newLabel: "New shift",
    onNavigate: () => {},
    onCreate: (start: string) => pressed.push(start),
    ...more,
  });
  const days = found(page, "section");
  for (const button of days.flatMap((d) => found(d, "button")))
    if (button.props["aria-label"]) (button.props.onClick as () => void)();
  type Piece = { text: string; style: Record<string, string> };
  return {
    days: Object.fromEntries<Piece[]>(
      days
        .map((d) => [String(d.props["aria-label"]), found(d, "li")] as const)
        .filter(([, records]) => records.length > 0)
        .map(([day, records]) => [
          day,
          records.map((r) => ({ text: text(r), style: r.props.style as Record<string, string> })),
        ]),
    ),
    hours: found(page, "div")
      .filter((d) => (d.props.style as { height?: string } | undefined)?.height === "3rem")
      .map(text),
    pressed,
    panel: text(found(page, Dialog)),
  };
}

test("a shift from 22:00 to 06:00 is on both its days, and every hour to press exists", async () => {
  const { days, hours, pressed } = await drawn({ week: "2026-W53" }, [
    ["2026-12-31T22:00", "2027-01-01T06:00"],
  ]);
  expect(Object.keys(days)).toEqual(["Thursday 31 December", "Friday 1 January"]);
  for (const [piece] of Object.values(days)) {
    expect(piece?.text).toContain("22:00–06:00");
    expect(piece?.text).toContain("Thursday 31 December, 22:00 – Friday 1 January, 06:00");
  }
  // On the grid of the whole day: from 22 to its end, and from its start to 6.
  const [evening, night] = Object.values(days).map(([piece]) => piece?.style);
  expect(Number.parseFloat(evening?.top ?? "")).toBeCloseTo((22 / 24) * 100);
  expect(Number.parseFloat(evening?.height ?? "")).toBeCloseTo((2 / 24) * 100);
  expect(Number.parseFloat(night?.top ?? "")).toBe(0);
  expect(Number.parseFloat(night?.height ?? "")).toBeCloseTo((6 / 24) * 100);
  expect([hours[0], hours.at(-1), hours.length]).toEqual(["00:00", "23:00", 24]);
  // No button under the shift, on either day, and none past 23:00.
  expect(pressed).toHaveLength(7 * 24 - 2 - 6);
  expect(pressed.filter((start) => Number.isNaN(Date.parse(`${start}:00Z`)))).toEqual([]);
  expect(pressed.filter((start) => Number(start.slice(11, 13)) > 23)).toEqual([]);
});

test("a week with late records alone shows its last four hours, and none past midnight", async () => {
  const late = ["20:00", "21:00", "22:00", "23:00"];
  const evening = await drawn({ week: "2026-W53" }, [["2026-12-31T22:00", "2026-12-31T23:00"]]);
  expect(evening.hours).toEqual(late);
  const lastMinutes = await drawn({ week: "2026-W53" }, [["2026-12-31T23:50", "2026-12-31T23:55"]]);
  expect(lastMinutes.hours).toEqual(late);
  // An end at midnight is still the day it started.
  const midnight = await drawn({ week: "2026-W53" }, [["2026-12-31T22:00", "2027-01-01T00:00"]]);
  expect(midnight.hours).toEqual(late);
  expect(Object.keys(midnight.days)).toEqual(["Thursday 31 December"]);
});

test("a shift from the Sunday before is on the week's Monday, and one of three days on each", async () => {
  const sunday = await drawn({ week: "2026-W53" }, [["2026-12-27T22:00", "2026-12-28T06:00"]]);
  expect(Object.keys(sunday.days)).toEqual(["Monday 28 December"]);
  const long = await drawn({ week: "2026-W53" }, [["2026-12-29T22:00", "2026-12-31T06:00"]]);
  expect(Object.keys(long.days)).toEqual([
    "Tuesday 29 December",
    "Wednesday 30 December",
    "Thursday 31 December",
  ]);
  expect(long.days["Wednesday 30 December"]?.[0]?.style).toMatchObject({
    top: "0%",
    height: "100%",
  });
});

test("a night shift is an evening's record by its start, and its panel says both its days", async () => {
  const shift: [string, string][] = [["2026-12-31T22:00", "2027-01-01T06:00"]];
  const at = (time: string) => drawn({ week: "2026-W53", time }, shift, { timeOfDay: true });
  expect(Object.keys((await at("morning")).days)).toEqual([]);
  expect(Object.keys((await at("evening")).days)).toHaveLength(2);
  const { panel } = await drawn({ week: "2026-W53", open: 1 }, shift);
  expect(panel).toContain("Thursday 31 December, 22:00 – Friday 1 January, 06:00");
});

test("the calendar says today, a block's colour and one tab stop for each day (accessibility)", async () => {
  const path: string = "../templates/src/kit/Calendar.tsx";
  const { Calendar } = (await import(path)) as {
    Calendar: (props: Record<string, unknown>) => Element;
  };
  const now = new Date();
  const month = now.toISOString().slice(0, 7);
  const drawnAs = (search: Record<string, unknown>) =>
    Calendar({
      search,
      items: [
        {
          id: 1,
          title: "Shift",
          start: `${month}-01T09:00:00Z`,
          end: `${month}-01T10:00:00Z`,
          tone: "danger",
          said: "Cancelled",
        },
      ],
      timeZone: "UTC",
      dateOnly: false,
      newLabel: "New shift",
      onNavigate: () => {},
      onCreate: () => {},
    });
  // The month has the days beside it; the week has the hours to press.
  const page = drawnAs({ month });
  const days = found(page, "section");
  // No day is drawn faded: the days of the months beside it take the quieter text in their heading.
  expect(days.map((d) => String(d.props.className)).join(" ")).not.toContain("opacity");
  const current = found(page, "h3").filter((h) => h.props["aria-current"] === "date");
  expect(current).toHaveLength(1);
  expect(String(current[0]?.props.className)).toContain("underline");
  expect(
    days
      .flatMap((d) => found(d, "li"))
      .map(text)
      .join(),
  ).toContain(", Cancelled");
  const week = found(drawnAs({}), "section");
  for (const day of week) {
    const hours = found(day, "button").filter((b) => b.props["data-hour"]);
    if (hours.length === 0) continue;
    expect(hours.map((b) => b.props.tabIndex)).toEqual([0, ...hours.slice(1).map(() => -1)]);
  }
  // The arrows, Home and End move among a day's hours and stop at its ends.
  const [first] = week.flatMap((d) => found(d, "button")).filter((b) => b.props["data-hour"]);
  expect(first).toBeDefined();
  const focused: number[] = [];
  const buttons = [0, 1, 2].map((i) => ({ focus: () => focused.push(i) }));
  const press = (key: string, at: number) =>
    ((first as Element).props.onKeyDown as (event: unknown) => void)({
      key,
      currentTarget: Object.assign(buttons[at] as object, {
        parentElement: { querySelectorAll: () => buttons },
      }),
      preventDefault: () => {},
    });
  press("ArrowDown", 0);
  press("ArrowUp", 0);
  press("End", 0);
  press("Home", 2);
  press("Tab", 1);
  expect(focused).toEqual([1, 0, 2, 0]);
});

test("a calendar coloured by a choice gives each block the value in words", () => {
  const withStatus = spec.replace(
    "startsAt: datetime! }",
    "startsAt: datetime!, status: planned | cancelled }",
  );
  const route = generate(
    withStatus,
    undefined,
    "smithableUx: 0.1\npages:\n  schedule: { calendar: { colorBy: status } }\n",
  )("src/routes/schedule/index.tsx");
  // Read from the model's own labels: a label is written once (words-once.md).
  expect(route).toContain(
    'Ui.fields.find((f) => f.name === "status")?.choices?.find((c) => c.value === row.status)?.label',
  );
});
