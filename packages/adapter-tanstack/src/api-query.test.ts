import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A list's query in its bounds, and an import a key's only (T821 #8, #9).
const ir = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp: { name: Acme }\nmodels:\n  Message:\n    trash: true\n    fields: { text: string!, size: int }\npages:\n  messages: { crud: Message }\n  team: { users: manage }\n",
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { create: [Message] }\napi: { models: all }\n",
  },
  ir,
).auth as AuthIR;
const route =
  generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find(
    (f) => f.path === "src/routes/api/v1/messages/index.ts",
  )?.content ?? "";

test("a list's page, limit and sums stay in their bounds, and ?trashed is no filter", () => {
  expect(route).toContain("return Number.isSafeInteger(n) && n >= 1 ? n : fallback;");
  expect(route).toContain('const page = Math.min(whole("page", 1), 1_000_000);');
  expect(route).toContain('"sort", "sum", "trashed"]');
  expect(route).toContain(
    'const sums = [...new Set(query.get("sum")?.split(",").filter(Boolean))].slice(0, 10);',
  );
});

test("a visitor adds one at a time: a list from a visitor is no import", () => {
  expect(route).toContain('if (viewer === null) throw new BadInput("Add one at a time.");');
  expect(route).toMatch(/import \{ BadInput, [^}]*openApiCall[^}]*\} from "#\/kit\/api\.server";/);
});

test("a role with actions: none is shown no action's address, another owner is (T3595)", () => {
  const shop = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Booking:\n    fields: { name: string!, status: { type: asked | confirmed, locked: true }, booker: User }\n    ownedBy: booker\nactions:\n  confirm: { on: Booking, when: { status: asked }, set: { status: confirmed } }\npages:\n  bookings: { crud: Booking, actions: [confirm] }\n  team: { users: manage }\n",
  }).ir as SpecIR;
  const access = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles:\n  admin: all\n  partner: { pages: all, create: [Booking] }\n  customer: { pages: all, create: [Booking], actions: none }\ndefaultRole: customer\napi: { models: [Booking], actions: [confirm] }\n",
    },
    shop,
  ).auth as AuthIR;
  const code =
    generateApp(shop, { smithableVersion: "0.0.0", auth: access, content: emptyContent() }).find(
      (f) => f.path === "src/generated/api.server.ts",
    )?.content ?? "";
  const marker = "export const OPENAPI_BY_ROLE: ReadonlyMap<string, unknown> = new Map(";
  expect(code).toContain(marker);
  const byRole = new Map<string, { paths: Record<string, unknown> }>(
    JSON.parse(code.slice(code.indexOf(marker) + marker.length).replace(/\);\s*$/, "")),
  );
  const confirm = "/api/v1/bookings/{id}/actions/confirm";
  expect(byRole.get("partner")?.paths).toHaveProperty([confirm]);
  expect(byRole.get("customer")?.paths).not.toHaveProperty([confirm]);
  expect(byRole.get("customer")?.paths).toHaveProperty(["/api/v1/bookings/{id}", "patch"]);
});
