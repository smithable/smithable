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
  expect(said).not.toMatch(/\sline="/);
});
