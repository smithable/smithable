import {
  type AuthIR,
  emptyContent,
  type SamplesIR,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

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
const generate = (text: string, samples?: SamplesIR) => {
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
