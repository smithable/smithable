import { DatabaseSync } from "node:sqlite";
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const spec = `smithable: 0.1
app: { name: Acme }
models:
  Customer:
    fields: { name: string!, email: email, orders: "Order[]" }
  Order:
    fields: { number: string!, customer: Customer!, total: money }
  Message:
    fields: { body: text! }
pages:
  customers: { crud: Customer }
  admin: { data: all }
outgoing:
  welcome: { when: Customer created, to: mail, recipient: email }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {}, support: {} }\n",
  },
  ir,
).auth as AuthIR;
const app = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (path: string) => app.find((f) => f.path === path)?.content ?? "";

test("a data page has an overview and each model's list, new and record routes inside it", () => {
  const paths = app.map((f) => f.path);
  for (const models of ["customers", "orders", "messages"])
    for (const route of ["index.tsx", "new.tsx", "$id.tsx"])
      expect(paths).toContain(`src/routes/admin/${models}/${route}`);
  const overview = file("src/routes/admin/index.tsx");
  // Every model, counted through its data function (so by access), linking inside the page.
  for (const data of ["customerData", "orderData", "messageData"])
    expect(overview).toContain(`${data}.count(viewer)`);
  expect(overview).toContain('to: "/admin/orders"');
  expect(file("src/generated/pages.ts")).toMatch(/admin: \{\s*public: false,\s*roles: \["admin"\]/);
});

test("the routes inside are guarded by the data page's rule, titled by the model, and capped", () => {
  const list = file("src/routes/admin/orders/index.tsx");
  expect(list).toContain('createFileRoute("/admin/orders/")');
  expect(list).toContain('pageAccess["admin"]');
  expect(list).toContain("title={orderUi.pluralLabel}");
  // No text marker points at the data page's own title from a model's list.
  expect(list).not.toContain('page="admin"');
  expect(list).toContain("orderData.list(viewer, where, 501)");
  expect(list).toContain("{w.newestShown(500, ");
  expect(file("src/routes/admin/orders/$id.tsx")).toContain('pageAccess["admin"]');
  // A related record opens inside the data page, not on its crud page.
  expect(file("src/routes/admin/customers/$id.tsx")).toContain('"/admin/orders/$id"');
  expect(file("src/routes/customers/$id.tsx")).not.toContain("/admin/");
});

test("only the models a data page shows get a count; every list takes a limit, for an app's own code", () => {
  expect(file("src/generated/order.server.ts")).toContain("limit?: number");
  expect(file("src/generated/order.server.ts")).toContain(
    "count(viewer: Viewer | null, where?: SQL)",
  );
  const ordinary = generateApp(
    validateSpec({ path: "s", text: spec.replace("  admin: { data: all }\n", "") }).ir as SpecIR,
    { smithableVersion: "0.0.0", auth, content: emptyContent() },
  );
  const server = ordinary.find((f) => f.path === "src/generated/order.server.ts")?.content ?? "";
  expect(server).toContain("limit?: number");
  expect(server).not.toContain("count(viewer");
});

test("the data page alone gives administrators a link to the same failures Activity lists", () => {
  const root = file("src/routes/__root.tsx");
  expect(root).toContain('href: "/admin/activity?failures=yes"');
  expect(root).toContain("failures: failureCount(viewer)");
  const route = file("src/routes/admin/activity.tsx");
  expect(route).toContain("data.failures ? pendingFailure() : undefined");
  expect(route).toContain("markFailureSeen(viewer, data)");
  const audit = file("src/kit/audit.server.ts");
  expect(audit).toMatch(/function failureCount[^}]+viewer\?\.role !== "admin"\) return 0/);
  expect(audit).toMatch(
    /function markFailureSeen[^}]+viewer\?\.role !== "admin"\) throw new AccessDenied/,
  );
});

test("a retry matches its own channel and delivery, and seeing a failure clears just that line", () => {
  const audit = file("src/kit/audit.server.ts");
  const predicate = /function pendingFailure[^`]+`([^`]+)`/.exec(audit)?.[1];
  if (!predicate) throw new Error("missing Activity filter");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("create table audit_log (id integer primary key, action text, details text)");
    const add = db.prepare("insert into audit_log (action, details) values (?, ?)");
    const query = db.prepare(
      `select id from audit_log where ${predicate.replace(/\$\{auditLog\.id\}/, "id")} order by id`,
    );
    const pending = () => query.all().map((row) => row.id);
    add.run("mail not sent", '{"mail":1}');
    add.run("call not made", '{"call":1}');
    add.run("text not sent", '{"sms":1}');
    add.run("push not sent", '{"push":1}');
    add.run("timer given up", null);
    add.run("timer skipped", null);
    add.run("mail not sent yet", '{"mail":2}');
    expect(pending()).toEqual([1, 2, 3, 4, 5, 6]);
    add.run("mail sent again", '{"mail":1}');
    add.run("failure seen", '{"line":5}');
    expect(pending()).toEqual([2, 3, 4, 6]);
    add.run("mail not sent", '{"mail":1}');
    add.run("text sent again", '{"sms":1}');
    add.run("push sent again", '{"push":1}');
    add.run("call sent again", '{"call":1}');
    expect(pending()).toEqual([6, 10]);
  } finally {
    db.close();
  }
});

test("Send again is offered on each kind of line that was given up, and its function takes it", () => {
  const described = file("src/generated/activity.server.ts");
  const offered = /\n {6}resend:([\s\S]*?),\n {4}\};/.exec(described)?.[1];
  const resend = new Function("r", `return (${offered})`) as (r: object) => object | undefined;
  const given = (action: string, details: object) => resend({ action, details });
  expect(given("mail not sent", { mail: 1 })).toEqual({ mail: 1 });
  expect(given("call not made", { call: 2 })).toEqual({ call: 2 });
  expect(given("text not sent", { outgoing: "ready", sms: 3 })).toEqual({ sms: 3 });
  expect(given("text unknown", { outgoing: "ready", sms: 4 })).toEqual({ sms: 4 });
  expect(given("push not sent", { push: 5 })).toEqual({ push: 5 });
  // A code is asked for anew by its person; a number that was not whole was never queued.
  expect(given("text unknown", { outgoing: "phone code", sms: 6 })).toBeUndefined();
  expect(given("text not sent", { outgoing: "ready" })).toBeUndefined();
  expect(given("texted", { outgoing: "ready", sms: 7 })).toBeUndefined();
  const page = app.find((f) => f.content.includes("const resend = createServerFn"))?.content;
  for (const kind of ["mail", "call", "sms", "push"])
    expect(page).toContain(`z.object({ ${kind}: z.number().int() })`);
});

test("forgetting is offered on the line that took a record away: deleted, or emptied from the trash", () => {
  const described = file("src/generated/activity.server.ts");
  const gone = /const GONE = (\[.*\]);/.exec(described)?.[1] ?? "[]";
  expect(JSON.parse(gone)).toEqual(["deleted", "removed", "merged", "split undone"]);
  expect(described).toContain("gone && GONE.includes(r.action) && r.model");
  // A record still in the trash is not gone, and its line says "trashed".
  expect(JSON.parse(gone)).not.toContain("trashed");
});
