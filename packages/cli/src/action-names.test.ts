import { readFileSync } from "node:fs";
import { generateApp } from "@smithable/adapter-tanstack";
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
  readFileSync(
    new URL(`../../../scripts/fixtures/custom-action-inputs/${file}`, import.meta.url),
    "utf8",
  );
const spec = validateSpec({ path: "smithable.yml", text: read("smithable.yml") });
const ir = spec.ir as SpecIR;

test("an app takes every word as an action's name but the reserved ones and its models'", () => {
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(ir.actions.length).toBeGreaterThan(60);
});

test("what a file takes from an action has a name no spec can give", () => {
  const { auth } = validateAuth(
    { path: "smithable.auth.yml", text: read("smithable.auth.yml") },
    ir,
  );
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth: auth as AuthIR,
    content: emptyContent(),
  }).filter((f) => /^src\/(generated|routes)\/.*\.tsx?$/.test(f.path));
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
  // A file with its own run… takes an action's run under another name.
  const timers = files.find((f) => f.path === "src/generated/timers.server.ts")?.content ?? "";
  expect(timers).toContain("runTimer as timer_run");
  expect(timers).toContain("export async function runTimer(");
  // An action named w: its file imports the kit's words, also w, only where it says one.
  const own = files.find((f) => f.path === "src/generated/actions/w.ts")?.content ?? "";
  expect(own).toContain("export const w_action = createServerFn(");
  expect(own).not.toContain("#/kit/words");
});
