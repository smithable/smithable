// Property-based checks (backlog A 63): random sequences of operations on the examples. An
// operation is applied or refused with a reason, never a crash; what it writes is a valid
// project; the app generated from it is byte-identical each time; and the files it started from
// still generate what they did, so going back (an undo restores them) is clean.
import {
  type AuthIR,
  applyOperation,
  type JsonSchema,
  OPERATIONS,
  type ProjectFiles,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import fc from "fast-check";
import { describe, expect, test } from "vitest";
import { generateApp } from "./generate.js";

const raw = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const examples = Object.keys(raw)
  .filter((p) => p.endsWith("/smithable.yml"))
  .map((p) => p.split("/").at(-2) as string);
const fileOf = (example: string, kind: string) =>
  raw[`../../../examples/${example}/smithable${kind ? `.${kind}` : ""}.yml`];

function irOf(files: ProjectFiles): { ir: SpecIR; auth: AuthIR } {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const auth =
    files.auth && validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth;
  if (!ir || !auth) throw new Error("an operation left the project invalid");
  return { ir, auth };
}

function generate(files: ProjectFiles) {
  const { ir, auth } = irOf(files);
  const content = files.content
    ? validateContent({ path: "smithable.content.yml", text: files.content }, ir).content
    : undefined;
  const ux = files.ux ? validateUx({ path: "smithable.ux.yml", text: files.ux }, ir).ux : undefined;
  return generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    ...(content ? { content } : {}),
    ...(ux ? { ux } : {}),
  });
}

/** The paths a generation gives more than once. */
const twice = (files: { path: string }[]) =>
  files.map((f) => f.path).filter((p, i, all) => all.indexOf(p) !== i);

/** The names the spec has, for arguments that name something, with a few it does not have. */
function names(ir: SpecIR, auth: AuthIR) {
  const fields = ir.models.flatMap((m) => m.fields);
  return {
    model: ir.models.map((m) => m.name),
    field: fields.map((f) => f.name),
    page: ir.pages.map((p) => p.id),
    role: auth.roles.map((r) => r.name),
    choiceValue: fields.flatMap((f) => (f.type.kind === "choice" ? f.type.values : [])),
    outgoing: (ir.outgoing ?? []).map((o) => o.name),
    menu: ["main"],
    section: ["hero", "features"],
    grantNames: [...ir.models.map((m) => m.name), ...ir.pages.map((p) => p.id), "all"],
    text: [
      "note",
      "Thing",
      "status",
      "phone",
      "string!",
      "draft | sent",
      "a b",
      "",
      "x".repeat(70),
    ],
  } as Record<string, string[]>;
}

/** An argument's value from its schema, chosen by the next number of `pick`; a field (or a
 * choice) of the model another argument names, when it says so. */
function value(
  schema: JsonSchema,
  known: Record<string, string[]>,
  pick: () => number,
  ir: SpecIR,
  args: Record<string, unknown>,
): unknown {
  const s = schema as {
    type?: string | string[];
    enum?: unknown[];
    items?: JsonSchema;
    "x-smithable"?: { ref: string; model?: string; page?: string; field?: string };
  };
  const choose = <T>(list: T[]) => list[pick() % list.length] as T;
  if (s.enum) return choose(s.enum);
  const ref = s["x-smithable"]?.ref;
  const by = s["x-smithable"];
  const modelName = by?.model
    ? args[by.model]
    : by?.page
      ? (ir.pages.find((p) => p.id === args[by.page as string])?.pattern as { model?: string })
          ?.model
      : undefined;
  const model = ir.models.find((m) => m.name === modelName);
  if (model && ref === "field" && pick() % 4 !== 0)
    known = { ...known, field: model.fields.map((f) => f.name) };
  const field = model?.fields.find((f) => f.name === args[by?.field ?? ""]);
  if (ref === "choiceValue" && field?.type.kind === "choice")
    known = { ...known, choiceValue: field.type.values };
  const type = Array.isArray(s.type) ? choose(s.type) : s.type;
  // The spec's own names three times in four, so most operations get somewhere.
  const own = known[ref ?? ""] ?? [];
  const word = () => choose(own.length && pick() % 4 !== 0 ? own : (known.text as string[]));
  if (type === "array") return Array.from({ length: pick() % 3 }, word);
  if (type === "boolean") return pick() % 2 === 0;
  if (type === "integer" || type === "number") return choose([0, 1, 2, 5, 100, -1]);
  if (type === "object") return {};
  return word();
}

function argsFor(
  op: (typeof OPERATIONS)[number],
  ir: SpecIR,
  known: Record<string, string[]>,
  pick: () => number,
) {
  const schema = op.schema as { properties?: Record<string, JsonSchema>; required?: string[] };
  const args: Record<string, unknown> = {};
  for (const [name, s] of Object.entries(schema.properties ?? {}))
    if (schema.required?.includes(name) || pick() % 2 === 0)
      args[name] = value(s, known, pick, ir, args);
  return args;
}

/** The weekly long run multiplies every property's cases (and their time) by FC_SCALE. */
const SCALE = Number(import.meta.env.FC_SCALE) || 1;
const { FC_RUNS, FC_SEED, FC_PATH } = import.meta.env;
/**
 * The runs, and a fixed seed, so a gate always tries the same cases: FC_SEED tries others, FC_RUNS
 * more of them. Each example adds a number made from its name, so no two get the same sequences and
 * a new example leaves the others' as they were. A failure prints its own seed and path: with
 * FC_PATH, FC_SEED is that seed as it stands (and `-t <example>` the example it failed on).
 */
const fcOptions = (example: string, runs: number) => {
  const own = [...example].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 1_000_003, 0);
  return {
    numRuns: Number(FC_RUNS ?? runs * SCALE),
    seed: Number(FC_SEED ?? 1) + (FC_PATH ? 0 : own),
    ...(FC_PATH ? { path: FC_PATH } : {}),
  };
};

const steps = fc.array(fc.array(fc.nat(), { minLength: 24, maxLength: 24 }), {
  minLength: 1,
  maxLength: 6,
});

/** The operations the examples' sequences tried, and those that were applied at least once. */
const tried = new Set<string>();
const succeeded = new Set<string>();

describe.each(examples)("%s", (example) => {
  const start: ProjectFiles = {
    spec: fileOf(example, "") as string,
    ...Object.fromEntries(
      ["auth", "ux", "content", "context"].flatMap((k) =>
        fileOf(example, k) === undefined ? [] : [[k, fileOf(example, k)]],
      ),
    ),
  };
  const before = generate(start);

  test(
    "random operations: applied or refused, never a crash; the app generated the same each time",
    () => {
      let applied = 0;
      fc.assert(
        fc.property(steps, (seq) => {
          let files = start;
          const ops: string[] = [];
          for (const numbers of seq) {
            let i = 0;
            const pick = () => numbers[i++ % numbers.length] as number;
            const op = OPERATIONS[pick() % OPERATIONS.length] as (typeof OPERATIONS)[number];
            const { ir, auth } = irOf(files);
            const args = argsFor(op, ir, names(ir, auth), pick);
            const result = applyOperation(files, op.name, args as never);
            tried.add(op.name);
            if (result.ok) ops.push(`${op.name} ${JSON.stringify(args)}`);
            if (!result.ok) {
              expect(result.message.length, `${op.name} refused without a reason`).toBeGreaterThan(
                0,
              );
              continue;
            }
            applied++;
            succeeded.add(op.name);
            files = { ...files, ...result.files };
          }
          if (files !== start) {
            const made = generate(files);
            expect(made).toEqual(generate(files));
            // Each file once: the CLI writes and counts a path given twice only once (T1082).
            expect(twice(made), `after ${ops.join(", ")}`).toEqual([]);
          }
        }),
        // More with FC_RUNS=400 to hunt; a gate's few dozen keep the suite quick.
        fcOptions(example, 40),
      );
      // Some sequences change something, or the property tests nothing.
      expect(applied).toBeGreaterThan(0);
      // Nothing an operation did reached the files it started from.
      expect(generate(start)).toEqual(before);
      expect(twice(before)).toEqual([]);
    },
    180_000 * SCALE,
  );
});

// The numbers are those of the fixed seed and all the examples above, so not for a hunt.
test.skipIf(FC_SEED || FC_RUNS || FC_PATH)(
  "all examples together: every operation is tried, and no fewer succeed than before",
  () => {
    const missing = (seen: Set<string>) =>
      OPERATIONS.flatMap((o) => (seen.has(o.name) ? [] : [o.name])).join(", ");
    expect(missing(tried), `never tried: ${missing(tried)}`).toBe("");
    // Raise it when more succeed. Most of the others are refused for an argument that does not fit.
    expect(
      succeeded.size,
      `operations that succeed; never: ${missing(succeeded)}`,
    ).toBeGreaterThanOrEqual(80);
  },
);

test("a hero shortcut to the review page gets its shield icon (found by this test, 2026-10-12)", () => {
  const files: ProjectFiles = {
    spec: fileOf("marketplace", "") as string,
    auth: fileOf("marketplace", "auth") as string,
  };
  const result = applyOperation(files, "setShortcuts", {
    page: "home",
    pages: ["review"],
  } as never);
  if (!result.ok) throw new Error(result.message);
  const made = generate({ ...files, ...result.files });
  expect(
    made.some((f) => f.content.includes('label: pageUi["review"].title, icon: Shield }')),
  ).toBe(true);
});

test("two pages of your own with one component create it once (found by this test, T2514)", () => {
  let files: ProjectFiles = {
    spec: fileOf("crm", "") as string,
    auth: fileOf("crm", "auth") as string,
  };
  for (const page of ["x".repeat(70), "note"]) {
    const result = applyOperation(files, "addCustomPage", { page, component: "Thing" } as never);
    if (!result.ok) throw new Error(result.message);
    files = { ...files, ...result.files };
  }
  const made = generate(files);
  expect(twice(made)).toEqual([]);
  expect(made.filter((f) => f.path === "src/custom/pages/Thing.tsx")).toHaveLength(1);
  // And both pages use it: each route imports the one component (T2553).
  const importing = made.filter(
    (f) => f.path.startsWith("src/routes/") && f.content.includes(`from "#/custom/pages/Thing"`),
  );
  expect(importing).toHaveLength(2);
});
