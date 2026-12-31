// biome-ignore lint/correctness/noNodejsModules: the test reads the fixture typecheck-app.sh generates.
import { readFileSync } from "node:fs";
import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// Where sign-in leads: a role that may not open the page at "/" or the onboarding goes on to a
// page of its own. The app itself opens them as each role (src/custom/rings.test.ts there).
const fixture = (file: string) =>
  readFileSync(new URL(`../../../scripts/fixtures/rings/${file}`, import.meta.url), "utf8");
const SPEC = fixture("smithable.yml");
const AUTH = fixture("smithable.auth.yml");

function app(spec: string, access: string) {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: access }, ir).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
}

test("a page sign-in leads to sends whoever may not open it on, before its own guard", () => {
  const file = app(SPEC, AUTH);
  for (const [path, id] of [
    ["src/routes/index.tsx", "overview"],
    ["src/routes/welcome/index.tsx", "welcome"],
  ] as const) {
    expect(file(path)).toContain(
      `    leadOn("${id}", context.viewer);\n    guardPage(pageAccess["${id}"], context.viewer, location.href);`,
    );
    expect(file(path)).toMatch(/import \{ leadOn, [^}]*\} from "#\/generated\/pages";/);
  }
  // The menu's order, the page at "/" where it stands in it, and never the onboarding itself.
  const pages = file("src/generated/pages.ts");
  expect(pages).toContain(
    'const START_PAGES = [\n  ["overview", "/"],\n  ["copies", "/copies"],\n  ["loans", "/loans"],',
  );
  expect(pages).not.toContain('["welcome", "/welcome"]');
  // Any other page keeps its guard alone.
  expect(file("src/routes/copies/index.tsx")).not.toContain("leadOn");
});

test("the smoke test signs in as each role that is led on, and finds a page", () => {
  const smoke = app(SPEC, AUTH)("tests/smoke.spec.ts");
  const signedInAs = (role: string) =>
    smoke.split(`test.describe("signed in as ${role}"`)[1]?.split("test.describe(")[0] ?? "";
  const led = 'test("signing in leads to a page of theirs"';
  expect(
    ["admin", "member", "reader", "helper"].filter((r) => signedInAs(r).includes(led)),
  ).toEqual(["reader"]);
  expect(signedInAs("reader")).toContain('await visit(page, "/welcome");');
});

test("an app whose every role opens its first pages has none of it", () => {
  const file = app(SPEC, AUTH.replace(/ {2}reader:[\s\S]*/, ""));
  expect(file("src/routes/index.tsx")).toContain(
    "beforeLoad: ({ context, location }) => guardPage(",
  );
  expect(file("src/generated/pages.ts")).not.toMatch(/START_PAGES|leadOn|startOf/);
  expect(file("src/routes/welcome/index.tsx")).toContain('throw redirect({ to: "/" });');
  expect(file("tests/smoke.spec.ts")).not.toContain("leads to a page of theirs");
});

test("an onboarding at the start of the app never leads to itself", () => {
  const file = app(
    SPEC.replace("overview: { route: /, dashboard", "overview: { dashboard").replace(
      "welcome: { onboarding",
      "welcome: { route: /, onboarding",
    ),
    AUTH,
  );
  const pages = file("src/generated/pages.ts");
  expect(pages).toContain('const START_PAGES = [\n  ["overview", "/overview"],');
  expect(pages).not.toContain('["welcome", "/"],\n');
  // The helper fills it in, may not open the overview, and goes on to the loans.
  expect(file("src/routes/index.tsx")).toContain(
    'throw redirect({ to: startOf(context.viewer) ?? "/overview" });',
  );
});

test("a role whose only page is outside the menu is not promised one", () => {
  const file = app(
    `${SPEC}navigation:\n  main: [overview, copies]\n`,
    AUTH.replace("reader: { pages: [copies, loans, desk]", "reader: { pages: [desk]"),
  );
  expect(file("src/generated/pages.ts")).toContain(
    'const START_PAGES = [\n  ["overview", "/"],\n  ["copies", "/copies"],\n] as const;',
  );
  expect(file("tests/smoke.spec.ts")).not.toContain("leads to a page of theirs");
});
