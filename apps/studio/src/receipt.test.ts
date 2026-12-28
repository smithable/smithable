import { expect, test } from "vitest";
import type { TraceEntry } from "./api";
import { receipt, showCosts, usageReceipt } from "./receipt";

const entry = (over: Partial<TraceEntry>): TraceEntry =>
  ({
    id: "a",
    description: "",
    at: "",
    engine: "generator",
    tokens: 0,
    undone: false,
    isUndo: false,
    files: [],
    rewritten: [],
    snapshot: false,
    ...over,
  }) as TraceEntry;

test("a change by rule costs nothing", () => {
  expect(receipt([entry({})])).toBe("Done by rule, no AI, cost 0");
  expect(receipt([entry({ isUndo: true })])).toBe("Undone by rule, no AI, cost 0");
});

test("a request's changes name the model and sum the cost", () => {
  const first = entry({
    engine: "frontier model",
    model: "claude-opus-5-5",
    cost: 0.0123,
    currency: "USD",
  });
  const rest = entry({
    operation: { op: "addField", args: {} },
    engine: "frontier model",
    model: "claude-opus-5-5",
    cost: 0,
    currency: "USD",
  });
  expect(receipt([first, rest])).toBe("Done by claude-opus-5-5, cost $0.0123");
  expect(
    receipt([entry({ engine: "Smithable model", model: "small", cost: 0.5, currency: "EUR" })]),
  ).toBe("Done by small, cost €0.50");
  expect(
    receipt([entry({ engine: "local model", model: "llama", cost: 0, currency: "EUR" })]),
  ).toBe("Done by llama, cost 0");
});

test("a coder that reports no cost has none, never zero (T4695)", () => {
  const coder = entry({ engine: "frontier model", model: "my-coder", cost: 0, currency: "USD" });
  expect(receipt([coder])).toBe("Done by my-coder, cost not reported");
  const asked = entry({ engine: "frontier model", model: "opus", cost: 0.5, currency: "USD" });
  expect(receipt([coder, asked])).toBe(
    "Done by my-coder and opus, cost $0.50 and more not reported",
  );
  // One model for both: what the proposal cost does not stand for the build.
  const opus = { ...coder, model: "opus" };
  expect(receipt([opus, asked])).toBe("Done by opus, cost $0.50 and more not reported");
  const later = { ...opus, operation: { op: "addField", args: {} } } as TraceEntry;
  expect(receipt([later, asked])).toBe("Done by opus, cost $0.50");
});

test("the receipt of a request reads the engine's usage line", () => {
  const line = "Frontier model (claude-opus-5-5) · 1,200 tokens (1,000 in, 200 out) · €0.0042";
  expect(usageReceipt(line, "done")).toBe("Done by claude-opus-5-5, cost €0.0042");
  expect(usageReceipt(line, "proposed")).toBe("Proposed by claude-opus-5-5, cost €0.0042");
  expect(usageReceipt(line, "nothing")).toBe("Nothing changed; AI was asked, cost €0.0042");
  expect(usageReceipt("Generator (wording rules) · 0 tokens", "done")).toBe(
    "Done by rule, no AI, cost 0",
  );
  expect(usageReceipt("No model was used", "nothing")).toBe("Nothing changed, cost 0");
  expect(usageReceipt("", "nothing")).toBe("Nothing changed, cost 0");
});

test("where the service pays for the model, the line names who made it and no amount", () => {
  showCosts(false);
  try {
    expect(receipt([entry({})])).toBe("Done by rule, no AI");
    const paid = entry({ engine: "Smithable model", model: "mistral-medium", cost: 0.002 });
    expect(receipt([paid])).toBe("Done by mistral-medium");
    expect(usageReceipt("Smithable model (mistral-medium): 1200 tokens, €0.0021", "proposed")).toBe(
      "Proposed by mistral-medium",
    );
    expect(usageReceipt("Smithable model (mistral-medium): €0.0021", "nothing")).toBe(
      "Nothing changed; AI was asked",
    );
    expect(usageReceipt("No model was used", "nothing")).toBe("Nothing changed");
  } finally {
    showCosts(true);
  }
});

test("a model whose price is not known has no cost said as 0", () => {
  const { cost: _, ...first } = entry({ engine: "Smithable model", model: "own", currency: "EUR" });
  const rest = entry({ engine: "Smithable model", model: "own", cost: 0, currency: "EUR" });
  expect(receipt([first, rest])).toBe("Done by own, cost not reported");
  const line = "Smithable model (own) · 20 tokens (20 in, 0 out) · ";
  expect(usageReceipt(`${line}unknown cost`, "done")).toBe("Done by own, cost not reported");
  expect(usageReceipt(`${line}$0.0030 + unknown cost`, "done")).toBe(
    "Done by own, cost $0.0030 and more not reported",
  );
});
