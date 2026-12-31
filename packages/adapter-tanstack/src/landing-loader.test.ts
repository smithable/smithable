import { type AuthIR, type SpecIR, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

test("a landing page reads each section's own rows on the server, never a whole list (A 154, T5261)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status }
models:
  Incident: { fields: { title: string!, status: open | resolved } }
pages:
  home:
    route: /
    landing:
      hero: { button: incidents }
      open: { records: Incident, where: { status: open }, limit: 3 }
      recent: { records: Incident, where: { status: resolved }, limit: 5 }
  incidents: { crud: Incident }
navigation:
  main: [incidents]
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth as AuthIR;
  const route =
    generateApp(ir, { smithableVersion: "0.0.0", auth }).find(
      (f) => f.path === "src/routes/index.tsx",
    )?.content ?? "";
  // One server function; each section's filter and limit are its query's. The loader, which also
  // runs in the browser, gets no list to cut.
  expect(route).toContain(`const getHomeRows = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  return {
    "open": await incidentData.list(viewer, eq(schema.incidents.status, "open"), 3),
    "recent": await incidentData.list(viewer, eq(schema.incidents.status, "resolved"), 5),
  };
});`);
  expect(route).toContain("  loader: () => getHomeRows(),\n");
  expect(route).toContain('import { eq } from "drizzle-orm";');
  expect(route).not.toContain("listIncidents");
  expect(route).toContain('cards={data["recent"].map((row) => ({');
  expect(route).not.toContain("data.incidents");
});

test("a landing's records come in their list page's order and show the line the ux file names (T1945)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Employee: { fields: { name: string!, role: string, photo: picture, order: int } }
pages:
  home:
    route: /
    landing:
      hero: { button: people }
      team: { records: Employee }
  people: { crud: Employee }
navigation:
  main: [people]
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { read: [Employee] }\n",
    },
    ir,
  ).auth as AuthIR;
  const route = (ux?: string) =>
    generateApp(ir, {
      smithableVersion: "0.0.0",
      auth,
      ...(ux ? { ux: validateUx({ path: "smithable.ux.yml", text: ux }, ir).ux } : {}),
    }).find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
  const plain = route();
  // Nothing said: the list's own order (newest first) and no second line.
  expect(plain).toContain('"team": await employeeData.list(viewer, undefined, 6),');
  expect(plain).not.toContain("line:");
  const said = route(
    "smithableUx: 0.1\npages:\n  people: { table: { sort: order } }\n  home: { sections: { team: { line: role } } }\n",
  );
  // In the query, before the limit; records without a value last whichever way it runs.
  const order = "sql`${schema.employees.order} is null, ${schema.employees.order}";
  expect(said).toContain(`"team": await employeeData.list(viewer, undefined, 6, ${order}\`),`);
  const down = route("smithableUx: 0.1\npages:\n  people: { table: { sort: -order } }\n");
  expect(down).toContain(`employeeData.list(viewer, undefined, 6, ${order} desc\`),`);
  // Only what the query calls: an unused import is an error in the app's type check.
  expect(down).toContain('import { sql } from "drizzle-orm";');
  expect(said).toContain("line: row.role == null ? undefined : String(row.role),");
  // The look's line shapes the records only: no component prop the kit does not take.
  expect(said).not.toMatch(/\sline=/);
});

test("a records section whose line is the model's first text says it once, in every layout (T5841)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Service: { fields: { name: string!, summary: text, notes: text, price: decimal, day: date } }
pages:
  home: { route: /, landing: { services: { records: Service } } }
  services: { crud: Service }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { read: [Service] }\n",
    },
    ir,
  ).auth as AuthIR;
  const route = (look: string) =>
    generateApp(ir, {
      smithableVersion: "0.0.0",
      auth,
      ux: validateUx(
        {
          path: "smithable.ux.yml",
          text: `smithableUx: 0.1\npages:\n  home: { sections: { services: { ${look} } } }\n`,
        },
        ir,
      ).ux,
    }).find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
  for (const layout of ["cards", "list", "grid", "ledger", "week"]) {
    const once = route(`layout: ${layout}, line: summary`);
    expect(once).toContain("line: row.summary");
    expect(once).not.toContain("text: row.summary");
    // Another line, or none, keeps the text under it.
    expect(route(`layout: ${layout}, line: notes`)).toContain("text: row.summary ?? undefined,");
    expect(route(`layout: ${layout}`)).toContain("text: row.summary ?? undefined,");
  }
});

test("a card's line is a date or a number after its label, or a start and an end, in the app's zone (T3591)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status, timezone: Europe/Mariehamn }
models:
  Work: { fields: { title: string!, day: date, lastDay: date, startsAt: datetime!, endsAt: datetime!, minutes: int, hours: decimal } }
pages:
  home: { route: /, landing: { planned: { records: Work } } }
  works: { crud: Work }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { read: [Work] }\n",
    },
    ir,
  ).auth as AuthIR;
  const line = (value: string) =>
    /\n +line: (.*),\n/.exec(
      generateApp(ir, {
        smithableVersion: "0.0.0",
        auth,
        ux: validateUx(
          {
            path: "smithable.ux.yml",
            text: `smithableUx: 0.1\npages:\n  home: { sections: { planned: { line: ${value} } } }\n`,
          },
          ir,
        ).ux,
      }).find((f) => f.path === "src/routes/index.tsx")?.content ?? "",
    )?.[1];
  expect(line("startsAt")).toBe(
    'row.startsAt == null ? undefined : [workUi.fields.find((f) => f.name === "startsAt")?.label, instantText(row.startsAt, app.timeZone)].filter(Boolean).join(" ")',
  );
  expect(line("day")).toContain("dayText(row.day)");
  expect(line("[startsAt, endsAt]")).toBe(
    "spanText(row.startsAt, row.endsAt, false, app.timeZone)",
  );
  expect(line("[day, lastDay]")).toBe("spanText(row.day, row.lastDay, true)");
  // A bare "20" says nothing (T5846). Zero is a value, and a year keeps its four figures.
  expect(line("minutes")).toBe(
    'row.minutes == null ? undefined : [workUi.fields.find((f) => f.name === "minutes")?.label, String(row.minutes)].filter(Boolean).join(" ")',
  );
  expect(line("hours")).toContain("numberText(row.hours)");
});

test("a card's line of several values leaves out one that is not given, with its mark (T7020)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Homes, currency: SEK }
models:
  Home: { fields: { title: string!, price: money, place: string, rooms: int, seen: date } }
pages:
  home: { route: /, landing: { homes: { records: Home } } }
  list: { crud: Home }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { read: [Home] }\n",
    },
    ir,
  ).auth as AuthIR;
  const route = (look: string) =>
    generateApp(ir, {
      smithableVersion: "0.0.0",
      auth,
      ux: validateUx(
        {
          path: "smithable.ux.yml",
          text: `smithableUx: 0.1\npages:\n  home: { sections: { homes: { ${look} } } }\n`,
        },
        ir,
      ).ux,
    }).find((f) => f.path === "src/routes/index.tsx")?.content ?? "";
  const code = (look: string) =>
    /\n +line: ([\s\S]*?),\n +(?:\w+:|\}\))/.exec(route(look))?.[1] ?? "";
  // What the server does not give the viewer is null in the row, as an empty field is.
  const said = (look: string, row: Record<string, unknown>) =>
    new Function("row", "homeUi", "app", "moneyText", "dayText", `return ${code(look)};`)(
      { price: null, place: null, rooms: null, seen: null, ...row },
      { fields: [{ name: "rooms", label: "Rooms" }] },
      { currency: "SEK" },
      (cents: number, currency: string) => `${cents / 100} ${currency}`,
      (day: string) => day,
    );
  const all = { price: 125000, place: "Mariehamn", rooms: 0 };
  expect(said("line: [price, place, rooms]", all)).toBe("1250 SEK · Mariehamn · Rooms\u00a00");
  expect(said("line: [price, place, rooms]", { ...all, place: null })).toBe(
    "1250 SEK · Rooms\u00a00",
  );
  expect(said("line: [price, place]", { place: "Mariehamn" })).toBe("Mariehamn");
  expect(said("line: [price, place]", {})).toBe("");
  // The amount stands on the line, so the card does not say it again beside it.
  expect(route("line: [price, place]").split("moneyText(row.price").length).toBe(2);
  expect(route("line: place").split("moneyText(row.price").length).toBe(2);
  // Among dates the card says its own date once.
  expect(said("layout: dates, by: seen, line: [seen, place]", { ...all, seen: "2027-01-02" })).toBe(
    "Mariehamn",
  );
});

test("a section whose records the viewer may not read is left out, not the whole page (T4653)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Builder }
models:
  Project: { fields: { title: string!, year: int } }
  Service: { fields: { title: string! } }
pages:
  home:
    route: /
    landing:
      hero: { button: services }
      projects: { records: Project }
      services: { records: Service }
  projects: { crud: Project }
  services: { crud: Service }
navigation:
  main: [projects, services]
`,
  }).ir as SpecIR;
  const route = (rest: string) => {
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google], allowedDomains: [example.com] }\ndefaultAccess: private\n${rest}`,
      },
      ir,
    ).auth as AuthIR;
    const ux = validateUx(
      {
        path: "smithable.ux.yml",
        text: "smithableUx: 0.1\npages:\n  home: { sections: { hero: { facts: [Project, Service] } } }\n",
      },
      ir,
    ).ux;
    return (
      generateApp(ir, { smithableVersion: "0.0.0", auth, ...(ux ? { ux } : {}) }).find(
        (f) => f.path === "src/routes/index.tsx",
      )?.content ?? ""
    );
  };
  const closed = route("public: { pages: [home, projects, services], read: [Service] }\n");
  // Only a refusal is taken for "leave it out": the list itself still refuses, any other error stands.
  expect(closed).toContain(
    '"projects": await projectData.list(viewer, undefined, 6).catch(unlessRefused),',
  );
  expect(closed).toMatch(/\{data\["projects"\] && \(\s*<RecordCards/);
  // The facts are counts, and one of what the viewer may not read is left out.
  expect(closed).toContain(
    '"heroFacts": [{ label: projectUi.pluralLabel, value: projectData.count(viewer) }, { label: serviceUi.pluralLabel, value: serviceData.count(viewer) }].flatMap(({ label, value }) => (value === null ? [] : [{ label, value }])),',
  );
  // What visitors may read loads as before.
  expect(closed).toContain('"services": await serviceData.list(viewer, undefined, 6),');
  expect(closed).not.toContain('data["services"] &&');
  // Nobody who opens the page is refused a list: nothing is guarded.
  for (const open of [
    "public: { pages: [home, projects, services], read: [Project, Service] }\n",
    "roles:\n  staff: { pages: all, read: all }\n",
  ])
    expect(route(open)).not.toContain("unlessRefused");
});

test("a landing's order by a computed field, and a week's days, are settled on the server (T5261)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Yard }
models:
  Plot: { fields: { name: string!, width: int!, depth: int!, area: { type: int, formula: width * depth }, visits: "Visit[]" } }
  Visit: { fields: { title: string!, day: date, plot: Plot } }
pages:
  home:
    route: /
    landing:
      largest: { records: Plot, limit: 4 }
      week: { records: Visit }
  plots: { crud: Plot }
  visits: { crud: Visit }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth as AuthIR;
  const by = (sort: string) => {
    const { ux } = validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  plots: { table: { sort: ${sort} } }\n  home: { sections: { week: { layout: week } } }\n`,
      },
      ir,
    );
    return (
      generateApp(ir, { smithableVersion: "0.0.0", auth, ux }).find(
        (f) => f.path === "src/routes/index.tsx",
      )?.content ?? ""
    );
  };
  const route = by("-area");
  // A computed field is no column: every plot is read, but only four leave the server.
  expect(route).toMatch(
    /"largest": await plotData\.list\(viewer\)\.then\(\(rows\) => rows\.sort\(\(a, b\) => \{ const x = a\.area;.*\* -1; \}\)\.slice\(0, 4\)\),/,
  );
  expect(route).toContain(
    '"week": await visitData.list(viewer, undefined, 6, dateOrder(schema.visits.day, false)),',
  );
  // A list of other records orders nothing, as on the list page: the newest first.
  expect(by("visits")).toContain('"largest": await plotData.list(viewer, undefined, 4),');
});
