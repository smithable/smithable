import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A custom query keeps its name in the project's file, and is called by it wherever that name is free. A
// table, a variable or an import of the same name must not take its place (T6039).
const app = (query: string) => {
  const read = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Post }
models:
  Parcel:
    fields: { number: string!, arrives: date }
queries:
  ${query}: { custom: true, returns: "Parcel[]" }
timers:
  morning: { every: day, at: "08:00" }
outgoing:
  today: { when: morning, to: mail, recipient: admin, list: { query: ${query}, columns: [number] } }
pages:
  start:
    route: /
    dashboard:
      total: { count: Parcel }
      late: { query: ${query} }
`,
  });
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const text =
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\nroles: { admin: { description: Runs it. } }\ndefaultAccess: shared\n";
  const signIn = validateAuth({ path: "smithable.auth.yml", text }, read.ir as SpecIR);
  expect(signIn.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const files = generateApp(read.ir as SpecIR, {
    smithableVersion: "0.0.0",
    auth: signIn.auth as AuthIR,
  });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  return {
    stub: file(`src/custom/queries/${query}.ts`),
    page: file("src/routes/index.tsx"),
    timers: file("src/generated/timers.server.ts"),
  };
};

test("a query named as its records' table: the table's functions take another name in its file", () => {
  const { stub, page, timers } = app("parcels");
  expect(stub).toContain('import { parcels as parcelsData } from "#/generated/use/parcel.server";');
  expect(stub).toContain("export async function parcels(viewer");
  expect(stub).toContain("return parcelsData.list(viewer);");
  // The page has the table's rows in a variable of that name; the timers' file has no other use of it.
  expect(page).toContain('import { parcels as parcels_query } from "#/custom/queries/parcels";');
  expect(page).toContain("const parcels = await parcelData.tally(viewer)");
  expect(page).toContain("asCaller(viewer, parcels_query)");
  expect(timers).toContain('import { parcels } from "#/custom/queries/parcels";');
});

test.each(["db", "due", "app", "attempt"])(
  "a query named %s, as the timers' code has it",
  (query) => {
    const { stub, timers } = app(query);
    expect(stub).toContain('import { parcels } from "#/generated/use/parcel.server";');
    expect(timers).toContain(
      `import { ${query} as ${query}_query } from "#/custom/queries/${query}";`,
    );
    expect(timers).toContain(`asCaller(as("morning"), ${query}_query)`);
  },
);

test.each(["viewer", "data"])("a query named %s, as the page's code has it", (query) => {
  expect(app(query).page).toContain(`asCaller(viewer, ${query}_query)`);
});

test("a name the files have no other use for stays as it is, a tile's own name too", () => {
  const { stub, page, timers } = app("waiting");
  expect(stub).toContain("return parcels.list(viewer);");
  expect(page).toContain('import { waiting } from "#/custom/queries/waiting";');
  expect(page).toContain("late: (await asCaller(viewer, waiting))");
  expect(timers).toContain('asCaller(as("morning"), waiting)');
  expect(app("late").page).toContain("late: (await asCaller(viewer, late))");
});

test.each(["from", "type"])("a query named %s: an import and a type only spell it", (query) => {
  const { page, timers } = app(query);
  for (const code of [page, timers])
    expect(code).toContain(`import { ${query} } from "#/custom/queries/${query}";`);
});

test("a query named pageUi is not taken for the pages' words", () => {
  const { timers } = app("pageUi");
  expect(timers).toContain('asCaller(as("morning"), pageUi_query)');
  expect(timers).not.toContain("#/generated/pages");
});
