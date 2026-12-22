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
  ['const now = await import("#/kit/now");', "#/kit/now *"],
  ['type Db = typeof import("#/db").db;', "#/db"],
  ["const m = await import(name);", "import()"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: it is code that is read.
  ["const m = await import(`./${name}`);", "import()"],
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
import { createServerFn } from "@tanstack/react-start";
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

test("a test may use what is for tests, and nothing more", () => {
  const path = "src/custom/actions/plan.test.ts";
  expect(
    whats(
      'import { expect } from "vitest";\nimport { caller } from "#/kit/testing";\nimport { outbox, sendMail } from "#/kit/mail";\nimport { made } from "./other.test";\nimport { db } from "#/db";',
      path,
    ),
  ).toEqual(["#/db db"]);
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

test("a module is the file it means", () => {
  expect(moduleOf("#/kit/now", PLAN)).toBe("#/kit/now");
  expect(moduleOf("./helper.js", PLAN)).toBe("src/custom/actions/helper");
  expect(moduleOf("../../../server.mjs", PLAN)).toBe("./server");
  expect(moduleOf("#/kit/Landing?raw", PLAN)).toBe("#/kit/Landing");
  expect(moduleOf("chart.js", PLAN)).toBe("chart.js");
});
