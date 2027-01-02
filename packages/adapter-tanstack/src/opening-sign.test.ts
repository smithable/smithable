import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import kiosk from "../../core/src/order.test.ts?raw";
import { generateApp } from "./generate.js";

/** The kiosk of core's order tests, its opening model's fields under names of their own, and a dashboard. */
const plain = /const KIOSK = `([\s\S]*?)`;/.exec(kiosk)?.[1] ?? "";
const spec = plain
  .replace(
    "models:",
    `models:
  Schedule:
    fields:
      decision: { type: closed | open, default: none }
      start: datetime!
      end: datetime
      message: text`,
  )
  .replace("      into: Order", "      into: Order\n      opening: Schedule")
  .replace(
    "pages:",
    `pages:
  overview:
    dashboard:
      waiting: { count: Order }
  kitchen:
    dashboard:
      menu: { count: Dish }`,
  );

function app(text: string, customPages: string[] = []) {
  const ir = validateSpec({ path: "smithable.yml", text }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { staff: { pages: all } }\ndefaultRole: staff\npublic: { pages: [menu], read: [Dish], create: [Order] }\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
    customPages,
  });
  return new Map(files.map((f) => [f.path, f.content]));
}
const files = app(spec);
const orders = [...files.keys()].find(
  (p) => /^src\/routes\/.*\$id\.tsx$/.test(p) && /order/.test(p),
);
const folder = orders?.replace("/$id.tsx", "") ?? "";

test("the sign stands on the order list, each order and a dashboard of orders, and nowhere else", () => {
  const signed = [...files].filter(([, code]) => code.includes("<MenuSign />")).map(([p]) => p);
  expect(signed.sort()).toEqual(
    [`${folder}/$id.tsx`, `${folder}/index.tsx`, "src/routes/overview/index.tsx"].sort(),
  );
  for (const path of signed) {
    const route = files.get(path) as string;
    expect(route).toContain(
      'import { loadMenuSign, MenuSign } from "#/generated/order-sign/menu";',
    );
    // Read with the page, after its guard: whoever may not open the page is told nothing.
    expect(route).toMatch(
      /beforeLoad: async \(\{ context, location \}\) => \{\n\s+guardPage\(.*\);\n\s+return \{ orderSigns: \{ Menu: await loadMenuSign\(\) \} \};/,
    );
    expect(route).toMatch(/<>\n\s+<MenuSign \/>\n\s+<\w+ \/>\n\s+<\/>/);
  }
});

test("a page of the project's own keeps the sign above it", () => {
  const list = [...app(spec, ["orders"])].find(([p]) => p === `${folder}/index.tsx`)?.[1] ?? "";
  expect(list).toContain("#/custom/pages/orders");
  expect(list).toMatch(/<MenuSign \/>\n\s+<\w+ \/>/);
});

test("what the sign shows and writes is asked of the opening model's own rights at every press", () => {
  const sign = files.get("src/generated/order-sign/menu.tsx") as string;
  expect(sign).toContain("if (!allows(scheduleAccess.read, viewer)) return null;");
  expect(sign).toContain("check(scheduleAccess.create, viewer);");
  expect(sign).toContain("check(scheduleAccess.write, viewer);");
  // The records are read in the press's own transaction, and its fields go by the model's own names.
  expect(sign).toContain(
    "decisions: (now: Date) => reads(run, (_viewer, tx) => decisions(tx, now))",
  );
  expect(sign).toContain(
    "use.create({ decision: state, start: from, end: until, message: note });",
  );
  expect(sign).toContain("...(until && { end: until })");
  expect(sign).toContain("const note = scheduleSchema.shape.message.optional();");
  // The customer's page is sent none of it.
  const menu = files.get("src/routes/index.tsx") ?? files.get("src/routes/menu/index.tsx");
  expect(menu).not.toMatch(/order-sign|schema\.user/);
});

test("an app whose staff cannot open and close orders gets none of it", () => {
  const without = app(plain);
  for (const path of without.keys())
    expect(path).not.toMatch(/order-sign|OpeningSign|opening-staff/);
  expect([...without.values()].some((code) => code.includes("orderSigns"))).toBe(false);
});
