import {
  type AuthIR,
  type ContentIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A count over a list of a windowed model (docs/design/show-window.md §4): the builder's services
// count their projects, and a project out of its window is not counted, for anyone.
const raw = import.meta.glob("../../../examples/builder/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const at = (file: string) => raw[`../../../examples/builder/${file}`] as string;

function app(spec: string): Map<string, string> {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: at("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const content = validateContent(
    { path: "smithable.content.yml", text: at("smithable.content.yml") },
    ir,
  ).content as ContentIR;
  return new Map(
    generateApp(ir, { smithableVersion: "0.0.0", auth, content }).map((f) => [f.path, f.content]),
  );
}
const counting = (spec: string) =>
  spec
    .split("      projects: Project[]\n")
    .join(
      "      projects: Project[]\n      projectsShown: { type: int, formula: COUNT(projects) }\n",
    );

test("a count over a windowed list takes only what is on show at the request's time (T2917)", () => {
  const spec = counting(at("smithable.yml"));
  expect(spec).toContain("COUNT(projects)");
  const service = app(spec).get("src/generated/service.server.ts") ?? "";
  expect(service).toContain(
    "projects: { where: (t, { and, gt, isNull, lte, or }) => { const at = requestNow(); return and(or(isNull(t.windowFrom), lte(t.windowFrom, at)), or(isNull(t.windowUntil), gt(t.windowUntil, at))); } }",
  );
  expect(service).toContain('import { requestNow } from "#/kit/trace.server";');
  // The generated access tests count a parent with one record before, one inside and one after.
  const tests = [...app(spec)].find(([path]) => path.endsWith("access.test.ts"))?.[1] ?? "";
  expect(tests).toContain(
    "Service's projectsShown counts only the projects on show, for a visitor",
  );
  expect(tests).toMatch(/\?\.projectsShown\)\.toBe\(1\);/);
});

test("without a window the list is taken whole, and the module does not ask for the time", () => {
  const spec = counting(at("smithable.yml")).replace(/^ {4}window: true.*\n/m, "");
  const service = app(spec).get("src/generated/service.server.ts") ?? "";
  expect(service).toContain("projects: true");
  expect(service).not.toContain("requestNow");
});

test("outside its window a person reads their own records only where the update rule lets them change them: among narrows it (T2917)", () => {
  const project = app(at("smithable.yml")).get("src/generated/project.server.ts") ?? "";
  expect(project).toContain("const among = projectAccess.write.among;");
  expect(project).toContain(
    'const changesOwn = change === "own" && viewer && (!among || among.includes(viewer.role));',
  );
});

// A case's conversation (the support example, its messages a thread): with windowed messages the
// counts and unread marks take only what a reader would see now (T3083).
const support = import.meta.glob("../../../examples/support/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const desk = (file: string) => support[`../../../examples/support/${file}`] as string;

function caseData(windowed: boolean): string {
  const spec = windowed
    ? desk("smithable.yml").replace("  Message:\n", "  Message:\n    window: true\n")
    : desk("smithable.yml");
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: desk("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const content = validateContent(
    { path: "smithable.content.yml", text: desk("smithable.content.yml") },
    ir,
  ).content as ContentIR;
  const ux = validateUx({ path: "smithable.ux.yml", text: desk("smithable.ux.yml") }, ir).ux;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content, ux });
  return files.find((x) => x.path === "src/generated/support-case.server.ts")?.content ?? "";
}

test("a conversation's counts and unread marks leave out a message outside its window (T3083)", () => {
  const shown =
    "or(isNull(target.windowFrom), lte(target.windowFrom, requestNow())), or(isNull(target.windowUntil), gt(target.windowUntil, requestNow()))";
  const windowed = caseData(true);
  expect(windowed).toContain("threadCounts(");
  expect(windowed).toContain(`const theirs = and(inArray(parent, ids), ${shown});`);
  expect(windowed).toContain(`.where(and(isNotNull(target.supportCaseId), ${shown},`);
  expect(windowed).toContain('import { requestNow } from "#/kit/trace.server";');
  // Without a window the conversation reads as before.
  const plain = caseData(false);
  expect(plain).toContain("const theirs = inArray(parent, ids);");
  expect(plain).not.toContain("requestNow");
});
