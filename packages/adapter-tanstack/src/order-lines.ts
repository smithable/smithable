// What was ordered, in short, as the app's code (core's order-lines.ts says where it is shown): in an
// order's mail, and as a column of the orders' list.
import {
  type FieldIR,
  type ModelIR,
  orderOf,
  type PatternOf,
  type SpecIR,
  type UxIR,
} from "@smithable/core";
import { dataKey } from "./shared.js";

/** The property a list's row has it under: the row's own list of lines is its records. */
export const LINES_COLUMN = "linesInShort";

/** The order whose lines one of the model's list pages shows, by rule or as its columns say. */
export function listedOrder(ir: SpecIR, ux: UxIR, model: ModelIR): PatternOf<"order"> | undefined {
  const order = orderOf(ir, model.name);
  return order &&
    ir.pages.some(
      ({ id, pattern }) =>
        pattern.kind === "crud" &&
        pattern.model === model.name &&
        (ux.pages[id]?.columns?.includes(order.lines) ?? true),
    )
    ? order
    : undefined;
}

/** The line's reference to its order. */
export const orderRef = (line: ModelIR, order: PatternOf<"order">): FieldIR =>
  line.fields.find(
    (f) => f.type.kind === "relation" && !f.type.many && f.type.model === order.into,
  ) as FieldIR;

/** One line in words, "2 × Sourdough", as code: `row` the line's, `item` what names what was ordered. */
export function lineText(
  line: ModelIR,
  order: PatternOf<"order">,
  row: string,
  item: string,
): string {
  const quantity = line.fields.find((f) => f.name === order.quantity);
  return quantity ? `\`\${${row}.${dataKey(quantity)}} × \${${item}}\`` : item;
}
