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
              sound="voice"
              files="/files/step"
              atOnce={!canWrite}
              timed
              seconds={45}
              fade
            />`);
  // The record's own pictures.
  expect(file(files, "src/routes/albums/$id.tsx")).toContain(`ui={recipeUi}
              rows={[row]}
              pictures="photos"
              files="/files/recipe"
            />`);
  expect(file(files, "src/kit/Reading.tsx")).toBeDefined();
  expect(file(files, "src/kit/turning.ts")).toBeDefined();
  expect(file(files, "src/kit/sounding.ts")).toBeDefined();
  // The parts are shown on the page too, and are read by the rule they had; with none for a
  // visitor, who reads only those that are ready, the page does not say so.
  expect(file(files, page)).toMatch(/rows=\{row\.steps\}\n +hide=/);
  expect(file(files, page)).toContain("{(row.steps.length > 0 || saysEmpty.steps) && (");
  expect(file(files, "src/generated/recipe.server.ts")).toContain(
    "steps: { where: stepData.readable(viewer)",
  );
  // That rule is the parts' own: a visitor's list has only the steps that are ready.
  expect(file(files, "src/generated/step.server.ts")).toMatch(/readable[\s\S]*?ready/);
});

test("the pictures' address is the one the app serves them at, whatever the model is called", () => {
  const text = `smithable: 0.1
app: { name: Help }
models:
  FAQ:
    fields: { title: string!, shots: pictures, entries: "FAQEntry[]" }
  FAQEntry:
    fields: { of: FAQ!, text: text, photo: picture }
pages:
  faqs: { crud: FAQ }
  shots: { route: /shots, crud: FAQ }
  entries: { crud: FAQEntry }
`;
  const help = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
  const { ux, diagnostics } = validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1
pages:
  faqs: { record: { read: entries } }
  shots: { record: { read: shots } }
`,
    },
    help,
  );
  if (!ux) throw new Error(JSON.stringify(diagnostics));
  const signIn = "smithableAuth: 0.1\nsignIn: { selfSignUp: true }\ndefaultAccess: private\n";
  const auth = validateAuth({ path: "smithable.auth.yml", text: signIn }, help).auth as AuthIR;
  const files = generateApp(help, { smithableVersion: "0.0.0", ux, auth });
  // The names the file routes know the models by.
  const served = file(files, "src/generated/uploads.ts") ?? "";
  for (const [path, slug] of [
    ["src/routes/faqs/$id.tsx", "faq-entry"],
    ["src/routes/shots/$id.tsx", "faq"],
  ] as const) {
    expect(file(files, path)).toContain(`files="/files/${slug}"`);
    expect(served).toMatch(new RegExp(`^\\s*"?${slug}"?: `, "m"));
  }
});

test("an app without a view, and one whose view was taken away, is generated as before", () => {
  const none = "smithableUx: 0.1\n";
  const before = app(none);
  expect(before.some((f) => /Reading|turning|sounding/.test(f.path))).toBe(false);
  expect(before.some((f) => /kit\/(Reading|turning|sounding)/.test(f.content))).toBe(false);
  const set = applyOperation({ spec, ux: none }, "setRecordRead", {
    page: "recipes",
    parts: "steps",
    order: "-place",
    awake: false,
  });
  if (!set.ok) throw new Error(set.message);
  const files = app(set.files.ux as string);
  expect(file(files, page)).toContain(
    'order="place"\n              descending\n              text="text"\n              picture="photo"\n              sound="voice"\n              files="/files/step"\n              awake={false}',
  );
  // Only the page and the view's own code differ.
  const others = (list: typeof files) =>
    list.filter((f) => f.path !== page && !/kit\/(Reading|turning|sounding)\./.test(f.path));
  expect(others(files)).toEqual(others(before));
  const off = applyOperation({ spec, ux: set.files.ux as string }, "setRecordRead", {
    page: "recipes",
    off: true,
  });
  if (!off.ok) throw new Error(off.message);
  expect(app(off.files.ux as string)).toEqual(before);
});

const list = "src/routes/steps/index.tsx";
const plain = (keys = "") =>
  `smithableUx: 0.1\npages:\n  steps: { table: { sort: place${keys} } }\n`;

test("a list's page asks for the records around the one shown, by its own question", () => {
  const files = app(fixture("smithable.ux.yml"));
  const content = file(files, list) ?? "";
  // The same filters, search and order as the list has, and the viewer's own rule in both.
  expect(content).toContain(
    "load={async (id) => (await searchSteps({ data: { q, sort, f: values, around: true, at: id } })).reading}",
  );
  const order = /stepData\.around\(viewer, data\.at, where, (.*)\) : undefined/.exec(content)?.[1];
  expect(order).toContain("schema.steps.place");
  expect(content).toContain(`stepData.page(viewer, where, data.around ? undefined : ${order}, `);
  const server = file(files, "src/generated/step.server.ts") ?? "";
  expect(server.slice(server.indexOf("around(")).slice(0, 1500)).toContain("readable(viewer)");
  // The record's key is the page's own, never one of the filters, though a field is called read.
  expect(content).toContain("read: text(s.read), page: count(s.page), _read: count(s._read)");
  expect(content).toContain("loaderDeps: ({ search: { _read, ...search } }) => search");
  // Another list, another place in it: no change of the list keeps the record.
  const changes = content.match(/page: undefined/g)?.length;
  expect(changes).toBeGreaterThan(0);
  expect(content.match(/page: undefined, _read: undefined/g)?.length).toBe(changes);
  expect(content).toContain("page: next > 1 ? next : undefined, _read: undefined");
  // From the record's own page into the view.
  expect(file(files, "src/routes/steps/$id.tsx")).toContain('<ReadFrom to="/steps" id={row.id} />');
});

test("a list without a view is generated as before", () => {
  const before = app(plain());
  expect(before.some((f) => /\b_read\b|\.around\(|\baround:/.test(f.content))).toBe(false);
  const files = app(plain(", read: { text: text }"));
  // Its page, its records' page, its question and the view's own code differ; nothing else does.
  const known = [list, "src/routes/steps/$id.tsx", "src/generated/step.server.ts"];
  const others = (all: typeof files) =>
    all.filter((f) => !known.includes(f.path) && !/kit\/(Reading|turning|sounding)\./.test(f.path));
  expect(others(files)).toEqual(others(before));
  const off = applyOperation({ spec, ux: plain(", read: { text: text }") }, "setListRead", {
    page: "steps",
    off: true,
  });
  if (!off.ok) throw new Error(off.message);
  expect(app(off.files.ux as string)).toEqual(before);
});

test("a list sorted by a text has one order, the server's, for its table and its view", () => {
  const files = app(fixture("smithable.ux.yml"));
  const content = file(files, "src/routes/shelf/index.tsx") ?? "";
  expect(content).toContain(
    // The view's own call sorts the list once, in `around`.
    'recipeData.page(viewer, where, data.around ? undefined : orderOf({ field: schema.recipes.title }, "field", "en"), ',
  );
  expect(content).toContain(
    'recipeData.around(viewer, data.at, where, orderOf({ field: schema.recipes.title }, "field", "en"))',
  );
  const recipes = file(files, "src/generated/recipe.server.ts") ?? "";
  expect(recipes).toContain("order?: SQL | { by: string; descending?: boolean }");
  expect(recipes).toContain("async sorted(");
  // The table shows the query order with or without a reading view.
  expect(content).toContain("rows={rows}");
  expect(content).not.toContain("sortRows");
  const alone = file(
    app("smithableUx: 0.1\npages:\n  shelf: { table: { sort: title } }\n"),
    "src/routes/shelf/index.tsx",
  );
  expect(alone).toContain("rows={rows}");
  expect(alone).not.toContain("sortRows");
  // Where the reader may choose another order too, the view's call still sorts once.
  expect(file(files, "src/routes/words/index.tsx")).toContain(
    'stepData.page(viewer, where, data.around ? undefined : order ?? orderOf({ field: schema.steps.text }, "field", "en"), ',
  );
  // By a number the query's own order does for both.
  const steps = file(files, list) ?? "";
  expect(steps).toContain("rows={rows}");
  expect(steps).not.toContain("sortRows");
  const plain = app(
    "smithableUx: 0.1\npages:\n  steps: { table: { sort: place, read: { text: text } } }\n",
  );
  expect(file(plain, "src/generated/step.server.ts")).not.toContain("async sorted(");
});

test("a list sorted by a computed field is sorted by the server too, the largest first when said", () => {
  const computed = validateSpec({
    path: "smithable.yml",
    text: spec
      .split("      cook: string\n")
      .join(
        "      cook: string\n      minutes: int\n      hours: { type: decimal, formula: minutes / 60 }\n",
      ),
  });
  if (!computed.ir) throw new Error(JSON.stringify(computed.diagnostics));
  const { ux, diagnostics } = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  shelf: { table: { sort: -hours, read: { text: title } } }\n",
    },
    computed.ir,
    [],
    auth,
  );
  if (!ux) throw new Error(JSON.stringify(diagnostics));
  const files = generateApp(computed.ir, { smithableVersion: "0.0.0", ux, auth });
  expect(file(files, "src/routes/shelf/index.tsx")).toContain(
    'around(viewer, data.at, where, { by: "hours", descending: true })',
  );
});

test("Read on a record's page turns the list's own filters off, and only those", () => {
  const files = app(
    "smithableUx: 0.1\npages:\n  shelf: { table: { read: { text: title } } }\n  steps: { table: { read: { text: text } } }\n",
  );
  expect(file(files, "src/routes/shelf/$id.tsx")).toContain(
    '<ReadFrom to="/shelf" id={row.id} all={["status"]} />',
  );
  expect(file(files, "src/routes/steps/$id.tsx")).toContain('<ReadFrom to="/steps" id={row.id} />');
  // The list still sets its filter for an address that says nothing.
  expect(file(files, "src/routes/shelf/index.tsx")).toContain("withDefaults(given.f ?? {}");
});

test("a list's records turn by their sounds, whose address is theirs with or without a picture", () => {
  const files = app(fixture("smithable.ux.yml"));
  const shown = (content: string | undefined) =>
    /<ListReading[\s\S]*?\/>;?\n|<ListReading[\s\S]*?\n\s*\/>/.exec(content ?? "")?.[0] ?? "";
  const steps = shown(file(files, list));
  expect(steps).toContain('sound="voice"\n          files="/files/step"');
  expect(steps).toContain("bySound");
  expect(steps).not.toContain("timed");
  // A recipe has a sound and no single picture.
  const shelf = shown(file(files, "src/routes/shelf/index.tsx"));
  expect(shelf).toContain('text="title"\n          sound="told"\n          files="/files/recipe"');
  expect(shelf).not.toContain("picture=");
  // Without a sound nothing says one, and nothing asks for a file.
  const silent = shown(
    file(
      app(
        "smithableUx: 0.1\npages:\n  shelf: { table: { read: { text: title, sound: false } } }\n",
      ),
      "src/routes/shelf/index.tsx",
    ),
  );
  expect(silent).not.toMatch(/sound|files|bySound/i);
});
