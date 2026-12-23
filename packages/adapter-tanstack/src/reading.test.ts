import {
  type AuthIR,
  applyOperation,
  type SpecIR,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A record's parts read one at a time (docs/design/reading-view.md): one element on the record's
// page, and the view's code only in an app that has one.
const fixtures = import.meta.glob("../../../scripts/fixtures/recipes/*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const fixture = (name: string) =>
  Object.entries(fixtures).find(([path]) => path.endsWith(`/${name}`))?.[1] as string;
const spec = fixture("smithable.yml");
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const auth = validateAuth({ path: "smithable.auth.yml", text: fixture("smithable.auth.yml") }, ir)
  .auth as AuthIR;
const app = (text: string) => {
  const { ux, diagnostics } = validateUx({ path: "smithable.ux.yml", text }, ir, [], auth);
  if (!ux) throw new Error(JSON.stringify(diagnostics));
  return generateApp(ir, { smithableVersion: "0.0.0", ux, auth });
};
const file = (files: ReturnType<typeof app>, path: string) =>
  files.find((f) => f.path === path)?.content;
const page = "src/routes/recipes/$id.tsx";

test("the record's page hands the rows it has read to the view, each key as said", () => {
  const files = app(fixture("smithable.ux.yml"));
  expect(file(files, page)).toContain(`<Reading
              key={row.id}
              title={String(row.title || \`Recipe #\${row.id}\`)}
              ui={stepUi}
              rows={row.steps}
              order="place"
              text="text"
              picture="photo"
              atOnce={!canWrite}
              timed
              seconds={45}
              fade
            />`);
  // The record's own pictures.
  expect(file(files, "src/routes/albums/$id.tsx")).toContain(`ui={recipeUi}
              rows={[row]}
              pictures="photos"
            />`);
  expect(file(files, "src/kit/Reading.tsx")).toBeDefined();
  expect(file(files, "src/kit/turning.ts")).toBeDefined();
  // The parts are shown on the page too, as before, and are read by the rule they had.
  expect(file(files, page)).toContain("rows={row.steps}\n          hide=");
  expect(file(files, "src/generated/recipe.server.ts")).toContain(
    "steps: { where: stepData.readable(viewer)",
  );
  // That rule is the parts' own: a visitor's list has only the steps that are ready.
  expect(file(files, "src/generated/step.server.ts")).toMatch(/readable[\s\S]*?ready/);
});

test("an app without a view, and one whose view was taken away, is generated as before", () => {
  const none = "smithableUx: 0.1\n";
  const before = app(none);
  expect(before.some((f) => /Reading|turning/.test(f.path))).toBe(false);
  expect(before.some((f) => /kit\/(Reading|turning)/.test(f.content))).toBe(false);
  const set = applyOperation({ spec, ux: none }, "setRecordRead", {
    page: "recipes",
    parts: "steps",
    order: "-place",
    awake: false,
  });
  if (!set.ok) throw new Error(set.message);
  const files = app(set.files.ux as string);
  expect(file(files, page)).toContain(
    'order="place"\n              descending\n              text="text"\n              picture="photo"\n              awake={false}',
  );
  // Only the page and the view's own code differ.
  const others = (list: typeof files) =>
    list.filter((f) => f.path !== page && !/kit\/(Reading|turning)\./.test(f.path));
  expect(others(files)).toEqual(others(before));
  const off = applyOperation({ spec, ux: set.files.ux as string }, "setRecordRead", {
    page: "recipes",
    off: true,
  });
  if (!off.ok) throw new Error(off.message);
  expect(app(off.files.ux as string)).toEqual(before);
});
