import { surfaceOf } from "@smithable/adapter-tanstack";
import { type SpecIR, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { importsOf, moduleOf, outsideLine, outsideOf, type Rules } from "./surface-check.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Shop }
models:
  Order: { fields: { number: string!, status: open | closed } }
  Customer: { fields: { name: string! } }
actions:
  plan: { custom: true, input: { order: Order! }, intent: Plan it. }
  close: { on: Order, set: { status: closed } }
queries:
  late: { custom: true, returns: 'Order[]', intent: The late ones. }
pages:
  orders: { crud: Order }
`,
}).ir as SpecIR;
const rules: Rules = {
  ir,
  surface: surfaceOf(ir),
  packages: ["chart.js"],
  pages: new Map([
    [
      "src/custom/pages/orders.tsx",
      importsOf({
        path: "src/custom/pages/orders.tsx",
        text: 'import { ModelTable } from "#/kit/ModelTable";\nimport { List } from "lucide-react";',
      }),
    ],
  ]),
};
const PLAN = "src/custom/actions/plan.ts";
const lines = (text: string, path = PLAN) => outsideOf([{ path, text }], rules).map(outsideLine);
const whats = (text: string, path = PLAN) => outsideOf([{ path, text }], rules).map((o) => o.what);

test("the database is named with its line and what to use instead", () => {
  expect(
    lines(
      '// Plans.\nimport { eq } from "drizzle-orm";\nimport { db } from "#/db";\nimport { orders } from "#/db/schema";\n',
    ),
  ).toEqual([
    `${PLAN}:2 uses drizzle-orm. Custom code reads and changes records through #/generated/use/order.server, which keeps the access rules.`,
    `${PLAN}:3 uses #/db. Custom code reads and changes records through #/generated/use/order.server, which keeps the access rules.`,
    `${PLAN}:4 uses #/db/schema. Custom code reads and changes records through #/generated/use/order.server, which keeps the access rules.`,
  ]);
});

test.each([
  ['import { orderData } from "#/generated/order.server";', "#/generated/order.server orderData"],
  ['import { ordersTogether } from "#/generated/use/order.server";', "ordersTogether"],
  ['import { currentViewer } from "#/lib/viewer.server";', "#/lib/viewer.server currentViewer"],
  ['import { asApp } from "#/kit/caller.server";', "#/kit/caller.server asApp"],
  ['import { setClockAt } from "#/kit/now";', "#/kit/now setClockAt"],
  ['import { close } from "#/generated/actions/close";', "#/generated/actions/close close"],
  ['import { readFileSync } from "node:fs";', "node:fs readFileSync"],
  ['import { readFileSync } from "fs";', "fs readFileSync"],
  ['import lodash from "lodash";', "lodash default"],
  // However it is written, it is the file it means.
  ['import { db } from "../../db";', "#/db db"],
  ['import { db } from "../../db/index.ts";', "#/db db"],
  ['import { db } from "/src/db";', "#/db db"],
  ['import { db } from "#/custom/../db";', "#/db db"],
  // Handed on, or taken as a whole.
  ['export { db } from "#/db";', "#/db db"],
  ['export * from "#/kit/now";', "#/kit/now *"],
  ['import * as now from "#/kit/now";', "#/kit/now *"],
  ['import * as start from "@tanstack/react-start";', "@tanstack/react-start *"],
  [
    'import { createServerFn } from "@tanstack/react-start";',
    "@tanstack/react-start createServerFn",
  ],
  ['const now = await import("#/kit/now");', "#/kit/now *"],
  ['type Db = typeof import("#/db").db;', "#/db"],
  ["const m = await import(name);", "dynamic import"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: it is code that is read.
  ["const m = await import(`./${name}`);", "dynamic import"],
  ['import db = require("#/db");', "require"],
  ['const fs = require("node:fs");', "require"],
  ["const key = process.env.KEY;", "process.env"],
  ['const key = process["env"].KEY;', "process.env"],
  ["const { env } = process;", "process.env"],
  ["const key = globalThis.process.env.KEY;", "process.env"],
  ["const url = import.meta.env.VITE_URL;", "import.meta.env"],
  ["const all = import.meta.env;", "import.meta.env"],
  ['const all = import.meta.glob("../../db/*.ts");', "import.meta.glob"],
  ['import { caller } from "#/kit/testing";', "#/kit/testing caller"],
  ['import { outbox } from "#/kit/mail";', "#/kit/mail outbox"],
  ['import { test } from "vitest";', "vitest test"],
  ['import { made } from "./plan.test";', "src/custom/actions/plan.test made"],
  ["const = ;", "cannot be read"],
])("refused: %s", (text, what) => {
  const [first] = whats(text);
  expect(first).toContain(what);
});

test("what is on the surface is let be, and what only looks like something else", () => {
  expect(
    lines(
      `import { useState } from "react";
import * as React from "react";
import { z } from "zod";
import { Chart } from "chart.js/auto";
import type { PlanInput, PlanOutput } from "#/generated/actions/plan";
import type { LateRows } from "#/generated/queries/late";
import { type Caller, currentCaller } from "#/generated/use/caller.server";
import { type OrderWhere, orders } from "#/generated/use/order.server";
import { type Claim, together } from "#/generated/use/together.server";
import { Button } from "#/components/ui/button";
import { now } from "../../kit/now";
import { helper } from "../lib/helper";
import "../styles.css";
// A model that is gone is the type check's to say.
import { gone } from "#/generated/use/gone.server";
const lazy = () => import("../sections/Big");
const parts = import.meta.glob("../parts/*.tsx");
const dev = import.meta.env.DEV;
interface Step { process: string; require?: boolean }
const run = (process: { name: string }) => process.name;
const step = { process: "cut" };
const { process: how } = step;
const kind = step.process;
await fetch("https://example.com");
`,
    ),
  ).toEqual([]);
});

test("custom timer actions may import step without gaining access to timer internals", () => {
  const validated = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Order: { fields: { number: string! } }
actions:
  plan: { custom: true }
timers:
  morning: { every: day, at: "06:30", run: plan }
`,
  }).ir;
  if (!validated) throw new Error("The custom timer fixture must validate");
  const timerRules = { ...rules, ir: validated, surface: surfaceOf(validated) };
  const supported = 'import { step } from "#/kit/timer-work.server";';
  expect(outsideOf([{ path: PLAN, text: supported }], timerRules)).toEqual([]);
  expect(whats(supported)).toEqual(["#/kit/timer-work.server step"]);
  expect(
    outsideOf(
      [
        {
          path: PLAN,
          text: 'import { timerMessage, withTimerWork } from "#/kit/timer-work.server";',
        },
      ],
      timerRules,
    ).map((issue) => issue.what),
  ).toEqual(["#/kit/timer-work.server timerMessage", "#/kit/timer-work.server withTimerWork"]);
});

test("a test may use what is for tests, and nothing more", () => {
  const path = "src/custom/actions/plan.test.ts";
  expect(
    whats(
      'import { expect } from "vitest";\nimport { caller } from "#/kit/testing";\nimport { outbox, sendMail } from "#/kit/mail";\nimport { made } from "./other.test";\nimport { db } from "#/db";',
      path,
    ),
  ).toEqual(["#/db db"]);
});

test("a page or a section starts a custom action, and nothing else does", () => {
  const start = 'import { plan_action, type PlanInput } from "#/generated/actions/plan";';
  for (const path of ["src/custom/pages/Board.tsx", "src/custom/sections/home/Plan.tsx"]) {
    expect(whats(start, path), path).toEqual([]);
    // Nothing more of that file is given, and nothing of a standard action's.
    expect(
      whats('import { plan_ui, plan_action } from "#/generated/actions/plan";', path),
      path,
    ).toEqual(["#/generated/actions/plan plan_ui"]);
    expect(whats('import { runPlan } from "#/generated/actions/plan.server";', path)).toHaveLength(
      1,
    );
    expect(whats('import { close_action } from "#/generated/actions/close";', path)).toEqual([
      "#/generated/actions/close close_action",
    ]);
  }
  for (const path of [
    PLAN,
    "src/custom/hooks.ts",
    "src/custom/queries/late.ts",
    "src/custom/pages/Board.load.server.ts",
    "src/custom/sections/Plan.load.server.ts",
    "src/custom/pages/Board.test.tsx",
    "src/custom/lib/start.ts",
    "src/components/ui/start.tsx",
  ])
    expect(lines(start, path), path).toEqual([
      `${path}:1 uses plan_action from #/generated/actions/plan. An action is started from a page or a section: a file in src/custom/pages/ or src/custom/sections/ that is no load file and no test.`,
    ]);
});

test("a customized page goes on with what it started from, and only in its own file", () => {
  const text =
    'import { ModelTable, tableOf } from "#/kit/ModelTable";\nimport { Users } from "lucide-react";';
  expect(whats(text, "src/custom/pages/orders.tsx")).toEqual(["#/kit/ModelTable tableOf"]);
  expect(whats(text, "src/custom/pages/Other.tsx")).toEqual([
    "#/kit/ModelTable ModelTable",
    "#/kit/ModelTable tableOf",
    "lucide-react Users",
  ]);
});

test("mail and calls inside together are refused, and after it they are not", () => {
  expect(
    lines(`import { together as all } from "#/generated/use/together.server";
import { sendMail as mail } from "#/kit/mail";
export async function plan(viewer: null) {
  await all(viewer, (use) => {
    use.orders.list();
    void mail({ to: "a@example.com", subject: "x", text: "x" });
  });
  await mail({ to: "a@example.com", subject: "x", text: "x" });
}
`),
  ).toEqual([
    `${PLAN}:6 calls sendMail inside together. It cannot be taken back when the changes are: call it after together has resolved.`,
  ]);
  expect(
    whats(`import { together } from "#/generated/use/together.server";
const steps = () => { void fetch("https://example.com"); };
await together(null, steps);`),
  ).toEqual(["fetch in together"]);
});

test("what only runs after together is let be; what runs in it is not", () => {
  const given = (body: string) =>
    whats(`import { together } from "#/generated/use/together.server";
const url = "https://example.com";
const later = await together(null, ${body});`);
  for (const after of [
    "() => () => fetch(url)",
    "() => { const send = () => fetch(url); return send; }",
    "(use) => use.orders.list().map((o) => () => fetch(url + o.id))",
    "() => ({ send: () => fetch(url), async mail() { await fetch(url); } })",
  ])
    expect(given(after), after).toEqual([]);
  for (const during of [
    "() => { (() => fetch(url))(); }",
    "() => { const send = () => fetch(url); send(); }",
    "() => { function send() { void fetch(url); } send(); }",
    "(use) => { use.orders.list().forEach(() => { void fetch(url); }); }",
    "(use) => { const send = () => fetch(url); use.orders.list().forEach(send); }",
    "() => { setTimeout(() => fetch(url)); }",
    "() => { void globalThis.fetch?.(url); }",
    "() => { new Promise(() => fetch(url)); }",
    "() => { const mail = { send() { void fetch(url); } }; mail.send(); }",
    "() => { const mail = { send: () => fetch(url) }; mail.send(); }",
  ])
    expect(given(during), during).toEqual(["fetch in together"]);
});

test("what is handed to together is found where the file has it, and any form of it can be read", () => {
  const all = (made: string, given: string) =>
    whats(`import { together } from "#/generated/use/together.server";
import { db } from "#/db";
const url = "https://example.com";
${made}
await together(null, ${given});`);
  const sends = "{ void fetch(url); }";
  for (const [made, given] of [
    [`const actions = { plan() ${sends} };`, "actions.plan"],
    [`const actions = { plan: () => ${sends} };`, "actions.plan"],
    [`const actions = { "plan": () => ${sends} };`, 'actions["plan"]'],
    [`const deep = { actions: { plan() ${sends} } };`, "deep.actions.plan"],
    [`const plan = () => ${sends};`, "plan"],
    [`const plan = () => ${sends};`, "plan as never"],
    [`const plan = () => ${sends};`, "plan!"],
    [`const plan = () => ${sends};`, "url ? plan : () => {}"],
    [`function plan() ${sends}`, "() => plan()"],
    [`const logged = <T,>(f: T) => f;`, `logged(() => ${sends})`],
  ] as const)
    expect(all(made, given), `${made} ${given}`).toEqual(["#/db db", "fetch in together"]);
  for (const [made, given] of [
    ["const actions = { plan() { return 1 } };", "actions.plan"],
    // The same name on something else.
    [`const mail = { create() ${sends} };`, "(use) => use.orders.create({})"],
    [`const mail = { create() ${sends} };`, "(use) => { use.orders.create({}); return mail; }"],
    ["const a = b; const b = a;", "a"],
    ["let plan; plan = plan;", "plan"],
    ["class A { static plan() {} }", "A.plan"],
    ["const actions = {} as Record<string, never>;", "actions[url]"],
    ["", "undefined"],
    ["", "...[]"],
    ["", "await import('./x')"],
    ["", "this.plan"],
    ["", "url?.plan"],
    ["", "`plan`"],
  ] as const)
    expect(all(made, given), `${made} ${given}`).toEqual(["#/db db"]);
});

test("a glob takes no test, and nothing it cannot be seen to take", () => {
  const glob = (args: string, path = "src/custom/pages/index.tsx") =>
    outsideOf(
      [
        { path, text: `export const all = import.meta.glob(${args});` },
        { path: "src/custom/pages/Card.tsx", text: "export {};" },
        { path: "src/custom/pages/Card.test.tsx", text: "export {};" },
      ],
      rules,
    ).map((o) => o.says);
  for (const taken of [
    '"./*.tsx", { eager: true }',
    '"./**/*.tsx"',
    '"/src/custom/**/*.tsx"',
    '"#/custom/pages/*.tsx"',
    '["./*.tsx", "!./Other.test.tsx"]',
    '"./Card.{tsx,test.tsx}"',
  ])
    expect(glob(taken), taken).toEqual([
      expect.stringContaining("takes the test src/custom/pages/Card.test.tsx"),
    ]);
  for (const fine of [
    '["./*.tsx", "!./*.test.tsx"]',
    '["./*.tsx", "!./**/*.test.*"], { eager: true }',
    '"./parts/*.tsx"',
    '"./Card.tsx"',
    '"./*.css"',
  ])
    expect(glob(fine), fine).toEqual([]);
  for (const unread of [
    "pattern",
    '["./*.css", ...more]',
    '"./*.css", { base: "../../db" }',
    '"./*.css", options',
  ])
    expect(glob(unread), unread).toEqual([expect.stringContaining("cannot be read")]);
  for (const out of ['"../../db/*.ts"', '"./{../../db,parts}/*.ts"', '["./*.css", "/src/db/*.ts"]'])
    expect(glob(out), out).toEqual([expect.stringContaining("outside src/custom/")]);
  // A test may take the others.
  expect(glob('"./*.tsx"', "src/custom/pages/all.test.tsx")).toEqual([]);
});

test("a module is the file it means", () => {
  expect(moduleOf("#/kit/now", PLAN)).toBe("#/kit/now");
  expect(moduleOf("./helper.js", PLAN)).toBe("src/custom/actions/helper");
  expect(moduleOf("../../../server.mjs", PLAN)).toBe("./server");
  expect(moduleOf("#/kit/Landing?raw", PLAN)).toBe("#/kit/Landing");
  expect(moduleOf("chart.js", PLAN)).toBe("chart.js");
});

/** What is outside in several files, by file. */
const among = (...files: [string, string][]) =>
  outsideOf(
    files.map(([path, text]) => ({ path, text })),
    rules,
  ).map((o) => `${o.file} ${o.what}`);
const TYPES = "src/custom/lib/shapes.d.ts";
const TAKES_DB = 'import { db } from "#/db";\nexport const all = () => db;\n';

test("a file of types that is taken as code is read as code", () => {
  const found = [`${TYPES} #/db db`];
  expect(
    among([PLAN, 'import { all } from "../lib/shapes.d";\nall();'], [TYPES, TAKES_DB]),
  ).toEqual(found);
  expect(among([PLAN, 'import "../lib/shapes.d.ts";'], [TYPES, TAKES_DB])).toEqual(found);
  expect(among([PLAN, 'export * from "../lib/shapes.d";'], [TYPES, TAKES_DB])).toEqual(found);
  expect(among([PLAN, 'void import("../lib/shapes.d");'], [TYPES, TAKES_DB])).toEqual(found);
  expect(
    among([PLAN, 'export const m = import.meta.glob("../lib/*.ts");'], [TYPES, TAKES_DB]),
  ).toEqual(found);
  // Through another file of types.
  const other = "src/custom/lib/more.d.ts";
  expect(
    among(
      [PLAN, 'import "../lib/more.d";'],
      [other, 'export { all } from "./shapes.d";'],
      [TYPES, TAKES_DB],
    ),
  ).toEqual(found);
});

test("a file of types that only gives types is let be", () => {
  const types =
    'import type { Order } from "#/db/schema";\nexport const size: number;\nexport interface Shape { of: Order }\ndeclare function a(): void;\n';
  expect(among([PLAN, 'import type { Shape } from "../lib/shapes.d";'], [TYPES, types])).toEqual(
    [],
  );
  expect(among([PLAN, 'type A = import("../lib/shapes.d").Shape;'], [TYPES, types])).toEqual([]);
  expect(among([PLAN, "export {};"], [TYPES, types])).toEqual([]);
  // Taken as code, what only declares is still nothing to refuse.
  expect(
    among(
      [PLAN, 'import "../lib/shapes.d";'],
      [TYPES, "export const size: number;\ndeclare function a(): void;"],
    ),
  ).toEqual([]);
});

test("a drawing component is held to the same list, and may use its neighbours", () => {
  const ui = "src/components/ui/panel.tsx";
  const drawn =
    'import { cva } from "class-variance-authority";\nimport { cn } from "#/lib/utils";\nimport { Button } from "./button";\nimport { Legend } from "./chart/legend";\nimport { Pie } from "chart.js";\nexport const icons = import.meta.glob("./icons/*.svg");\nexport const Panel = () => <Button className={cn("a", cva("b")())}><Legend /><Pie /></Button>;\n';
  expect(among([ui, drawn])).toEqual([]);
  expect(
    among(["src/components/ui/chart/index.tsx", 'import { Legend } from "./legend";']),
  ).toEqual([]);
  expect(among([ui, `import { db } from "#/db";\n${drawn}`])).toEqual([`${ui} #/db db`]);
  expect(among([ui, 'import { readFileSync } from "node:fs";'])).toEqual([
    `${ui} node:fs readFileSync`,
  ]);
  expect(among([ui, 'import { orderData } from "#/generated/order.server";'])).toEqual([
    `${ui} #/generated/order.server orderData`,
  ]);
  expect(among([ui, "export const key = process.env.KEY;"])).toEqual([`${ui} process.env`]);
  expect(among([ui, 'export const m = import.meta.glob("../../db/*.ts");'])).toHaveLength(1);
  // A library is one that was declared, here too: the app has some that send mail or read files.
  expect(among([ui, 'export { createTransport } from "nodemailer";'])).toEqual([
    `${ui} nodemailer createTransport`,
  ]);
});

test("a test among the drawing components hands nothing to what is no test", () => {
  const test = "src/components/ui/box.test.ts";
  const outbox = 'export { outbox } from "#/kit/mail";';
  expect(among([test, outbox])).toEqual(
    whats(outbox, "src/custom/box.test.ts").map((w) => `${test} ${w}`),
  );
  expect(among([PLAN, 'import { outbox } from "#/components/ui/box.test";'])).toEqual([
    `${PLAN} #/components/ui/box.test outbox`,
  ]);
  expect(among(["src/components/ui/a.ts", 'export * from "./box.test";'])).toEqual([
    "src/components/ui/a.ts #/components/ui/box.test *",
  ]);
});

test("a file of types that names another file's types stays only types, however it is taken", () => {
  const types = 'import type { Order } from "#/db/schema";\nexport interface Shape { of: Order }\n';
  expect(among([PLAN, 'import { type Shape } from "../lib/shapes.d";'], [TYPES, types])).toEqual(
    [],
  );
});
