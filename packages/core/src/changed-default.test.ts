import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { verificationBefore } from "./verification.js";

const spec = (status = "draft | placed | shipped") => `smithable: 0.1
app: { name: Shop }
models:
  WorkOrder:
    fields:
      title: string!
      status: ${status}
      note: string
pages:
  orders: { crud: WorkOrder }
`;
const op = (name: string, args: Record<string, unknown>, status?: string) => {
  const files = { spec: spec(status) };
  const result = applyOperation(files, name, args);
  if (!result.ok) throw new Error(result.message);
  const shown = verificationBefore(files, result, {
    base: "",
    environment: { where: "local", engine: "test" },
    depth: "change",
  });
  return {
    description: result.description,
    records: shown.consequences.filter((c) => c.about === "records").map((c) => [c.says, c.undo]),
  };
};
const change = (type: string, renames?: string[], status?: string) =>
  op(
    "changeField",
    { model: "WorkOrder", field: "status", type, ...(renames ? { renames } : {}) },
    status,
  );

test("a choice that starts at another value says so, and a new order of its values clears nothing", () => {
  const starts = "new work orders now start as placed, not draft (status)";
  const kept = [["WorkOrder.status changes; every record keeps its value.", "full"]];
  const reordered = change("placed | draft | shipped");
  expect(reordered.description).toBe(
    `Change WorkOrder.status to placed | draft | shipped; ${starts}`,
  );
  expect(reordered.records).toEqual(kept);
  // One added in front, and one added at the end, which changes no default.
  expect(change("new | draft | placed | shipped").description).toContain(
    "now start as new, not draft",
  );
  const added = change("draft | placed | shipped | lost");
  expect(added.description).not.toContain("now start");
  expect(added.records).toEqual(kept);
});

test("the first value gone changes the default, and one renamed does not", () => {
  const gone = change("placed | shipped");
  expect(gone.description).toContain("now start as placed, not draft");
  expect(gone.records).toEqual([
    ["WorkOrder.status changes; values that do not fit are cleared or replaced.", "data-snapshot"],
  ]);
  expect(change("open | placed | shipped", ["draft=open"]).description).not.toContain("now start");
  expect(change("placed | shipped", ["draft=placed"]).description).not.toContain("now start");
});

test("a default of its own stays, and the operation that sets one says it once", () => {
  const own = "{ type: draft | placed | shipped, default: placed }";
  expect(change("shipped | draft | placed", undefined, own).description).not.toContain("now start");
  const set = op("setFieldDefault", { model: "WorkOrder", field: "status", value: "placed" });
  expect(set.description).toBe("Start WorkOrder.status at placed");
});

test("the file edited by hand says it too, also for a model with a new name", () => {
  const edited = op("editSpec", { text: spec("shipped | draft | placed") });
  expect(edited.description).toContain("new work orders now start as shipped, not draft (status)");
  const renamed = op("renameModel", { from: "WorkOrder", to: "Job" });
  expect(renamed.description).not.toContain("now start");
});
