import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { TraceEntry } from "./api";
import { Trace } from "./shared";

test("a line in Changes says the change in plain words, without its files or how long it took", () => {
  const entry: TraceEntry = {
    id: "a",
    description: "addModel Customer",
    at: "2026-12-25T00:00:00.000Z",
    engine: "generator",
    tokens: 0,
    undone: false,
    isUndo: false,
    files: ["smithable.yml"],
    rewritten: [],
    snapshot: false,
    ms: 1200,
    operation: { op: "addModel", args: { model: "Customer" } },
  };
  const html = renderToStaticMarkup(
    <Trace entries={[entry]} words={(op) => (op === "addModel" ? "Added customers" : undefined)} />,
  );
  expect(html).toContain("Added customers");
  for (const left of ["addModel", "smithable.yml", "1.2 s"]) expect(html).not.toContain(left);
});
