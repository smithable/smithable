import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A component of the project's own keeps its name in its own file. A route that has another use for the
// name imports it under one of its own (T6043).
const app = (section: string, page: string) => {
  const read = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields: { number: string! }
pages:
  home:
    route: /
    landing:
      hero:
      mine: { custom: ${section} }
  orders:
    crud: Order
    sections:
      extra: { custom: ${section} }
  planner: { custom: ${page} }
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
    home: file("src/routes/index.tsx"),
    parts: file("src/routes/orders/-orders-parts.tsx"),
    planner: file("src/routes/planner/index.tsx"),
    sectionStub: file(`src/custom/sections/${section}.tsx`),
    pageStub: file(`src/custom/pages/${page}.tsx`),
  };
};

test("a section and a page named as something their route has: each name is bound once", () => {
  const { home, parts, planner } = app("Hero", "Route");
  expect(home).toMatch(/import \{ [^}]*\bHero\b[^}]* \} from "#\/kit\/Landing";/);
  expect(home).toContain('import { Hero as Hero_own } from "#/custom/sections/Hero";');
  expect(home.match(/<Hero\s/g)).toHaveLength(1);
  expect(home.match(/<Hero_own\s/g)).toHaveLength(1);
  // The other page's sections have no hero of the kit's, so the name is free there.
  expect(parts).toContain('import { Hero } from "#/custom/sections/Hero";');
  expect(planner).toContain('import { Route as Route_own } from "#/custom/pages/Route";');
  expect(planner).toContain('<Route_own page="planner"');
});

test("a component named as what its first file imports", () => {
  const { sectionStub, pageStub } = app("Section", "PageHeader");
  expect(sectionStub).toContain('import { Section as KitSection } from "#/kit/Landing";');
  expect(sectionStub).toContain("export function Section(");
  expect(sectionStub).toMatch(/<KitSection [\s\S]*<\/KitSection>/);
  expect(pageStub).toContain('import { PageHeader as KitPageHeader } from "#/kit/AppShell";');
  expect(pageStub).toContain("<KitPageHeader page={page}");
});

test("a name that is free stays as it is", () => {
  const { home, planner, sectionStub } = app("Repayment", "Planner");
  expect(home).toContain('import { Repayment } from "#/custom/sections/Repayment";');
  expect(planner).toContain('import { Planner } from "#/custom/pages/Planner";');
  expect(sectionStub).toContain('import { Section } from "#/kit/Landing";');
});
