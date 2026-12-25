import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A field required by a condition on a computed field (record-rules.md §3, §5): the condition is
// read on the record as it would be after the change, its formulas worked out, on a create too.
const spec = `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields:
      amount: money!
      big: { type: bool, formula: amount > 10000 }
      approvedBy: { type: string, required: { big: true } }
pages:
  orders: { crud: Order }
`;
const auth = validateAuth({
  path: "smithable.auth.yml",
  text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
}).auth as AuthIR;
const checked = validateSpec({ path: "smithable.yml", text: spec });
const ir = checked.ir as SpecIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const data = files.find((f) => f.path === "src/generated/order.server.ts")?.content ?? "";

test("a required condition on a computed field is read on the new record with its formulas worked out", () => {
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(data).toContain("const next: Record<string, unknown> = withOrderFormulas({ ...values });");
  expect(data).toContain(
    'if (fits({ big: true }, next) && (next.approvedBy ?? "") === "") throw new BadInput(w.requiredNow("Approved by"));',
  );
});

test("a change that gives nothing still has something to save", () => {
  expect(data).toContain(".set({ updatedAt: new Date(), ...checked })");
});

test("on a change, the condition is read on the stored record with its formulas, then the change laid over it", () => {
  expect(data).toContain(
    "const loaded: Record<string, unknown> = orderData.getIn(db, viewer, id) ?? {};",
  );
  expect(data).toContain("const was: Record<string, unknown> = { ...before, ...loaded };");
  expect(data).toContain("const next: Record<string, unknown> = { ...was, ...given };");
});

test("a new record is checked with what the app fills in itself, and defaults read one another", () => {
  const made = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Desk }
models:
  Case:
    fields:
      name: string!
      open: { type: bool, default: true, by: app }
      agent: { type: User, by: app, default: ME(), required: { open: true } }
      note: { type: User, by: app, default: ME() }
      days: { type: int, default: 30 }
      dueOn: { type: date, default: 'DATEADD(TODAY(), days, "day")' }
pages:
  cases: { crud: Case }
`,
  }).ir as SpecIR;
  const server =
    generateApp(made, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find(
      (f) => f.path === "src/generated/case.server.ts",
    )?.content ?? "";
  // Who makes it, in the check that every way of making one goes through.
  expect(server).toContain("if (values.agentId === undefined) values.agentId = personOf(viewer);");
  expect(server).toContain("const next: Record<string, unknown> = { open: true, ...Object");
  expect(server).toContain("if (values.days === undefined) values.days = 30;");
});

test("a record that an action adds is checked with the owner it gets", () => {
  const added = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Desk }
models:
  Case: { fields: { name: string! } }
  Task:
    ownedBy: keeper
    fields:
      name: string!
      case: Case
      open: { type: bool, default: true }
      keeper: { type: User, required: { open: true } }
actions:
  addTask: { on: Case, set: { name: Called }, add: { Task: { name: Call } } }
pages:
  cases: { crud: Case, actions: [addTask] }
`,
  }).ir as SpecIR;
  const action =
    generateApp(added, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find(
      (f) => f.path === "src/generated/actions/add-task.server.ts",
    )?.content ?? "";
  expect(action).toContain(
    "taskData.checkCreate(tx, viewer, { ...p.added0, keeperId: taskData.ownerFor(viewer, p.added0.keeperId) })",
  );
});
