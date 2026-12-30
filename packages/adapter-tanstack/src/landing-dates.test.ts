import { type AuthIR, type SpecIR, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./index.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Studio, timezone: Europe/Mariehamn }
models:
  Kind: { fields: { name: string! } }
  Class:
    namedBy: [kind, begins]
    fields: { kind: Kind!, begins: datetime!, over: datetime, minutes: int }
  Fair: { fields: { title: string!, on: date } }
pages:
  home:
    route: /
    landing:
      next: { records: Class, limit: 4 }
      fairs: { records: Fair }
  timetable: { calendar: { model: Class, starts: begins } }
  fairs: { crud: Fair }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
public: { pages: [home, timetable, fairs], read: [Kind, Class, Fair] }
`,
  },
  ir,
).auth as AuthIR;
const home = (next: string, calendar = "") => {
  const { ux, diagnostics } = validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1
pages:
  home: { sections: { next: ${next}, fairs: { layout: dates } } }
${calendar}`,
    },
    ir,
    [],
  );
  expect(diagnostics).toEqual([]);
  return (
    generateApp(ir, { smithableVersion: "0.0.0", auth, ux }).find(
      (f) => f.path === "src/routes/index.tsx",
    )?.content ?? ""
  );
};

test("dates ask for the records to come, soonest first, when the page is read", () => {
  const route = home("{ layout: dates }");
  expect(route).toContain(
    'inRange(schema.classes.begins, "upcoming", "instant", 1, app.timeZone), 4, dateOrder(schema.classes.begins, false))',
  );
  // A date alone is to come from today, in the app's time zone.
  expect(route).toContain(
    'inRange(schema.fairs.on, "upcoming", "date", 1, app.timeZone), 6, dateOrder(schema.fairs.on, false))',
  );
  expect(route).toContain('layout="dates"');
});

test("one with an end stays until it is over, and says its times once", () => {
  const route = home("{ layout: dates, line: [begins, over] }");
  expect(route).toMatch(
    /or\(inRange\(schema\.classes\.begins, "upcoming".*inRange\(schema\.classes\.over, "upcoming"/,
  );
  expect(route).toContain("until: row.over ?");
  expect(route).not.toContain("spanText");
  // A required start is always there; one that may be missing is asked for beside the end.
  expect(route).not.toContain("isNotNull(schema.classes.begins)");
  expect(home("{ layout: dates, by: over, line: [over, begins] }")).toMatch(
    /isNotNull\(schema\.classes\.over\), or\(inRange\(schema\.classes\.over/,
  );
});

test("a card opens its record: its page, else a public calendar of the same date", () => {
  const route = home("{ layout: dates }");
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the generated code's own template
  expect(route).toContain("href: `/fairs/${row.id}`");
  expect(route).toContain("/timetable?month=");
  expect(home("{ layout: dates }", "  timetable: { calendar: { view: days } }\n")).toContain(
    "/timetable?from=",
  );
  // The name leaves out the date the card is led by.
  expect(route).toContain('className(row as Record<string, unknown>, ["begins"])');
  // Other layouts have no day to open the calendar on.
  expect(home("{ layout: list }")).not.toContain("/timetable?");
});

test("dates show a number only with its unit", () => {
  expect(home("{ layout: dates }")).not.toContain("amount:");
  expect(home("{ layout: dates, figure: min }")).toContain('numberText(row.minutes) + " min"');
});

test("the samples of a dated section are in the weeks to come, each end as long after its start", () => {
  const seed = (layout: string) => {
    const { ux } = validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages: { home: { sections: { next: { layout: ${layout}, line: [begins, over] }, fairs: { layout: ${layout} } } } }\n`,
      },
      ir,
      [],
    );
    const samples = {
      Class: [{ kind: 1, begins: "2026-10-12T22:00", over: "2026-10-12T23:00" }],
      Fair: [
        { title: "Spring", on: "2026-10-12" },
        { title: "Autumn", on: "2026-10-13" },
      ],
    };
    return (
      generateApp(ir, { smithableVersion: "0.0.0", auth, ux, samples }).find(
        (f) => f.path === "src/db/seed.ts",
      )?.content ?? ""
    );
  };
  // The start is said with its zone, so the machine that seeds has no say in the end.
  expect(seed("dates")).toContain(
    'over: new Date(instantOf(aroundToday(new Date("2026-10-12T22:00:00Z"), 0), app.timeZone).getTime() + 60 * 60_000)',
  );
  // A date alone, in no calendar: next week and the one after, never this week's days gone by.
  expect(seed("dates")).toContain(
    'on: aroundToday(new Date("2026-10-12T00:00:00Z"), 1).slice(0, 10)',
  );
  expect(seed("dates")).toContain(
    'on: aroundToday(new Date("2026-10-13T00:00:00Z"), 2).slice(0, 10)',
  );
  expect(seed("list")).toContain('on: "2026-10-12"');
});

test("dates that may not be the same stay apart, and an end that leads a section stays after its start", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Days }
models:
  Day: { fields: { name: string!, on: { type: date, required: true, unique: true } } }
  Trip: { fields: { name: string!, leaves: date!, back: { type: date, required: true, unique: true } } }
  Shift: { fields: { name: string!, from: datetime!, at: { type: datetime, required: true, unique: true } } }
pages:
  home: { route: /, landing: { days: { records: Day }, trips: { records: Trip }, home: { records: Trip }, work: { records: Shift } } }
  days: { crud: Day }
  trips: { crud: Trip }
  shifts: { calendar: { model: Shift, starts: at } }
`,
  }).ir as SpecIR;
  const { ux, diagnostics } = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages: { home: { sections: { days: { layout: dates }, trips: { layout: dates, line: [leaves, back] }, home: { layout: dates, by: back }, work: { layout: dates, line: [from, at] } } } }\n",
    },
    spec,
    [],
  );
  expect(diagnostics).toEqual([]);
  const samples = {
    Day: ["2026-10-12", "2026-10-19", "2026-10-26"].map((on, i) => ({ name: `Day ${i}`, on })),
    Trip: [
      { name: "Out", leaves: "2026-10-12", back: "2026-10-14" },
      { name: "Over", leaves: "2026-10-18", back: "2026-10-19" },
      { name: "Again", leaves: "2026-10-20", back: "2026-10-21" },
    ],
    Shift: ["2026-10-12T08:00", "2026-10-19T08:00", "2026-10-26T08:00"].map((at, i) => ({
      name: `Shift ${i}`,
      from: at.replace("T08", "T07"),
      at,
    })),
  };
  const seed =
    generateApp(spec, { smithableVersion: "0.0.0", auth, ux, samples }).find(
      (f) => f.path === "src/db/seed.ts",
    )?.content ?? "";
  // Three Mondays are three Mondays still.
  for (const week of [1, 2, 3])
    expect(seed).toMatch(new RegExp(`on: aroundToday\\(.*, ${week}\\)`));
  for (const [leaves, week, days] of [
    ["2026-10-12", 1, 2],
    ["2026-10-18", 1, 1],
    ["2026-10-20", 2, 1],
  ])
    expect(seed).toContain(
      `back: dayAfter(aroundToday(new Date("${leaves}T00:00:00Z"), ${week}).slice(0, 10), ${days})`,
    );
  // Beside a calendar too, from the week that is now, and an end it shows stays with its start.
  for (const week of [0, 1, 2]) {
    expect(seed).toMatch(new RegExp(`from: instantOf\\(aroundToday\\(.*, ${week}\\)`));
    expect(seed).toMatch(
      new RegExp(`at: new Date\\(instantOf\\(aroundToday\\(.*, ${week}\\).* \\+ 60 \\*`),
    );
  }
});

test("each date a section is led by moves, also beside a calendar of another one", () => {
  const { ux } = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages: { home: { sections: { next: { layout: dates, by: over } } } }\n",
    },
    ir,
    [],
  );
  const samples = {
    Class: [{ kind: 1, begins: "2026-10-12T22:00", over: "2026-10-12T23:00" }],
  };
  const seed =
    generateApp(ir, { smithableVersion: "0.0.0", auth, ux, samples }).find(
      (f) => f.path === "src/db/seed.ts",
    )?.content ?? "";
  expect(seed).toContain(
    'begins: instantOf(aroundToday(new Date("2026-10-12T22:00:00Z"), 0), app.timeZone)',
  );
  expect(seed).toContain(
    'over: instantOf(aroundToday(new Date("2026-10-12T23:00:00Z"), 1), app.timeZone)',
  );
});

test("a chain of dated sections moves by one shift for the whole row, keeping order and distances", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Voyages }
models:
  Voyage: { fields: { name: string!, departs: date, arrives: date, returns: date } }
pages:
  home: { route: /, landing: { out: { records: Voyage }, in: { records: Voyage } } }
  voyages: { crud: Voyage }
`,
  }).ir as SpecIR;
  const seed = (sections: string, samples: Record<string, string>[]) => {
    const { ux, diagnostics } = validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages: { home: { sections: { ${sections} } } }\n`,
      },
      spec,
      [],
    );
    expect(diagnostics).toEqual([]);
    return (
      generateApp(spec, {
        smithableVersion: "0.0.0",
        auth,
        ux,
        samples: { Voyage: samples },
      }).find((f) => f.path === "src/db/seed.ts")?.content ?? ""
    );
  };
  const moved = (from: string, days: number) =>
    `dayAfter(aroundToday(new Date("${from}T00:00:00Z"), 1).slice(0, 10), ${days})`;
  const out = "layout: dates, line: [departs, arrives]";
  const back = "layout: dates, by: arrives, line: [arrives, returns]";
  // Arriving and returning each fall in a later week than the date before.
  const row = { name: "Long", departs: "2026-10-12", arrives: "2026-10-20", returns: "2026-10-28" };
  // Whichever link of the chain the page shows first.
  for (const sections of [`out: { ${out} }, in: { ${back} }`, `out: { ${back} }, in: { ${out} }`]) {
    const made = seed(sections, [row]);
    expect(made).toContain(`arrives: ${moved("2026-10-12", 8)}`);
    expect(made).toContain(`returns: ${moved("2026-10-12", 16)}`);
  }
  // A row without the chain's first date moves from the next one it has.
  const late = seed(`out: { ${out} }, in: { ${back} }`, [{ ...row, departs: "" }]);
  expect(late).toContain(`returns: ${moved("2026-10-20", 8)}`);
  // Two sections that name the same two dates the other way round pair them once.
  const round = seed(
    `out: { ${out} }, in: { layout: dates, by: arrives, line: [arrives, departs] }`,
    [row],
  );
  expect(round).toContain(`arrives: ${moved("2026-10-12", 8)}`);
});
