import { type AuthIR, type SpecIR, validateAuth, validateSpec, validateUx } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

test("a landing page reads each list once and sends each section only the rows it shows (A 154)", () => {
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
  // One read of the list for both sections, and each section's rows cut on the server.
  expect(route.match(/await listIncidents\(\)/g)).toHaveLength(1);
  expect(route).toContain(
    '"open": incidents.filter((row) => row.status === "open").slice(0, 3), "recent": incidents.filter((row) => row.status === "resolved").slice(0, 5)',
  );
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
  expect(plain).toContain('"team": employees.slice(0, 6)');
  expect(plain).not.toContain("line:");
  const said = route(
    "smithableUx: 0.1\npages:\n  people: { table: { sort: order } }\n  home: { sections: { team: { line: role } } }\n",
  );
  expect(said).toMatch(
    /"team": \[\.\.\.employees\]\.sort\(\(a, b\) => \{ const x = a\.order;.*\* 1; \}\)\.slice\(0, 6\)/,
  );
  expect(said).toContain("line: row.role == null ? undefined : String(row.role),");
  // The look's line shapes the records only: no component prop the kit does not take.
  expect(said).not.toMatch(/\sline=/);
});

test("a card's line is a date after its label, or a start and an end, in the app's zone (T3591)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status, timezone: Europe/Mariehamn }
models:
  Work: { fields: { title: string!, day: date, lastDay: date, startsAt: datetime!, endsAt: datetime! } }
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
  expect(closed).toContain("const projects = (await listProjects().catch(unlessRefused))?.rows;");
  expect(closed).toContain('"projects": projects && projects.slice(0, 6)');
  expect(closed).toMatch(/\{data\["projects"\] && \(\s*<RecordCards/);
  expect(closed).toContain(
    "...(projects ? [{ label: projectUi.pluralLabel, value: projects.length }] : [])",
  );
  // What visitors may read loads as before.
  expect(closed).toContain("const services = (await listServices()).rows;");
  expect(closed).not.toContain('data["services"] &&');
  // Nobody who opens the page is refused a list: nothing is guarded.
  for (const open of [
    "public: { pages: [home, projects, services], read: [Project, Service] }\n",
    "roles:\n  staff: { pages: all, read: all }\n",
  ])
    expect(route(open)).not.toContain("unlessRefused");
});
