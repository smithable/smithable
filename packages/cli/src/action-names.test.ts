import { readFileSync } from "node:fs";
import { customPageSource, earlierActionName, generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";

// Whatever an action is called, it is never the name of something else in the file that uses it.
// scripts/typecheck-app.sh type-checks the same app; here, that nothing brings a bare name in.
const read = (file: string) =>
  readFileSync(new URL(`../../../scripts/fixtures/action-names/${file}`, import.meta.url), "utf8");
const spec = validateSpec({ path: "smithable.yml", text: read("smithable.yml") });
const ir = spec.ir as SpecIR;

test("an app takes every word as an action's name but the reserved ones and its models'", () => {
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(ir.actions.length).toBeGreaterThan(60);
});

const options = {
  smithableVersion: "0.0.0",
  auth: validateAuth({ path: "smithable.auth.yml", text: read("smithable.auth.yml") }, ir)
    .auth as AuthIR,
  content: emptyContent(),
};
const imports = (text: string) =>
  [...text.matchAll(/import \{([^}]*)\} from "#\/generated\/actions\/([^"./]+)";/g)].flatMap(
    ([, names = "", file]) => names.split(",").map((name) => ({ file, name: name.trim() })),
  );

test("a page made before takes an action's parts by their earlier names", () => {
  expect(["close_action", "close_ask_ui", "close_user_options"].map(earlierActionName)).toEqual([
    "close",
    "closeAskUi",
    "closeUserOptions",
  ]);
  const source = customPageSource(ir, "parcels", options);
  const made = imports(source);
  expect(made.length).toBeGreaterThan(100);
  const module = (customPages: string[], file?: string) =>
    generateApp(ir, { ...options, customPages }).find(
      (f) => f.path === `src/generated/actions/${file}.ts`,
    )?.content ?? "";
  const app = generateApp(ir, { ...options, customPages: ["parcels"] });
  const without = made.filter(
    ({ file, name }) =>
      !app
        .find((f) => f.path === `src/generated/actions/${file}.ts`)
        ?.content.includes(`\n  ${name} as ${earlierActionName(name)},\n`),
  );
  expect(without).toEqual([]);
  // An action's input is its own page's alone, and customize takes a list or a dashboard only.
  expect(source).not.toContain('.input"');
  // An app with no page of its own has the one name.
  expect(module([], "w")).not.toContain("export {");
  expect(module(["parcels"], "w")).toContain("  w_action as w,\n");
});

test("what a file takes from an action has a name no spec can give", () => {
  const files = generateApp(ir, options).filter((f) =>
    /^src\/(generated|routes)\/.*\.tsx?$/.test(f.path),
  );
  const taken = files.flatMap((f) =>
    [
      ...f.content.matchAll(
        /import \{([^}]*)\} from "(?:#\/generated|\.)\/actions\/[^"./]+(?:\.input)?";/g,
      ),
    ].flatMap((m) => (m[1] as string).split(",").map((name) => `${f.path}: ${name.trim()}`)),
  );
  expect(taken.length).toBeGreaterThan(200);
  expect(taken.filter((name) => !/: (type [A-Z]\w*|[a-z][A-Za-z0-9]*_\w+)$/.test(name))).toEqual(
    [],
  );
  // Nor does a file say an earlier name anywhere, where nothing would bring it in. Of the actions
  // page, run and sort the code has such names of its own: the app's type check sees those.
  const others = ir.actions.map((a) => a.name).filter((n) => !["page", "run", "sort"].includes(n));
  const earlier = new RegExp(
    `\\b(?:${others.join("|")})(?:Ui|Access|Fits|Asks|AskUi|AskOptions|Many|Question|Keep|Preview|Undo|Input|Button)\\b`,
    "g",
  );
  expect(
    files.flatMap((f) => [...f.content.matchAll(earlier)].map((m) => `${f.path}: ${m[0]}`)),
  ).toEqual([]);
  expect(files.find((f) => f.path === "src/routes/seats/$id.tsx")?.content).toContain(
    "!(closed && !(!!viewer && (!!viewer.system || closed_access.roles.includes(viewer.role))))",
  );
  // A file with its own run… takes an action's run under another name.
  const timers = files.find((f) => f.path === "src/generated/timers.server.ts")?.content ?? "";
  expect(timers).toContain("runTimer as timer_run");
  expect(timers).toContain("export async function runTimer(");
  // An action named w: its file imports the kit's words, also w, only where it says one.
  const own = files.find((f) => f.path === "src/generated/actions/w.ts")?.content ?? "";
  expect(own).toContain("export const w_action = createServerFn(");
  expect(own).not.toContain("#/kit/words");
});
