import type { Expr, FieldIR } from "@smithable/core";

const OPERATORS: Record<string, string> = {
  "+": "plus",
  "-": "minus",
  "*": "times",
  "/": "divided by",
  "&": "followed by",
  "=": "is",
  "<>": "is not",
  "<": "is less than",
  ">": "is more than",
  "<=": "is at most",
  ">=": "is at least",
};
const PRECEDENCE: Record<string, number> = {
  "=": 1,
  "<>": 1,
  "<": 1,
  ">": 1,
  "<=": 1,
  ">=": 1,
  "&": 2,
  "+": 2,
  "-": 2,
  "*": 3,
  "/": 3,
};

/**
 * A formula in plain words for the Builder's summary: "quantity * unitPrice" → "the quantity
 * times the unit price", IF(total > 100, 0, 5) → "0 if the total is more than 100, otherwise
 * 5". `label` names a field, or for "lines.amount" the list and the field; `type` is a field's,
 * since a yes/no field alone as a condition is said to be yes: "if rush is yes".
 */
export function formulaInWords(
  expr: Expr,
  label: (name: string) => string,
  type: (name: string) => FieldIR["type"] | undefined,
  /** The whole formula, not a part of a longer one. */
  whole = true,
): string {
  const words = (e: Expr) => formulaInWords(e, label, type, false);
  const condition = (e: Expr) => {
    if (e.kind !== "field") return words(e);
    const own = type(e.name);
    return own?.kind === "scalar" && own.name === "bool" ? `${label(e.name)} is yes` : words(e);
  };
  const operand = (e: Expr, min: number) =>
    e.kind === "binary" && (PRECEDENCE[e.op] ?? 0) < min ? `(${words(e)})` : words(e);
  const own = (list: string, field?: string) =>
    field ? `${label(field)} of its ${label(list)}` : `its ${label(list)}`;
  switch (expr.kind) {
    case "number":
      return String(expr.value);
    case "text":
      return `“${expr.value}”`;
    case "bool":
      return expr.value ? "yes" : "no";
    case "field": {
      const [first, second] = expr.name.split(".");
      return second
        ? `the ${label(second)} of the ${label(first as string)}`
        : `the ${label(first as string)}`;
    }
    case "unary":
      return `minus ${operand(expr.operand, 4)}`;
    case "binary": {
      const p = PRECEDENCE[expr.op] ?? 0;
      return `${operand(expr.left, p)} ${OPERATORS[expr.op]} ${operand(expr.right, p + 1)}`;
    }
    case "call": {
      const [a, b, c] = expr.args.map(words);
      switch (expr.name) {
        case "IF":
          return `${b} if ${condition(expr.args[0] as Expr)}, otherwise ${c}`;
        case "AND":
          return expr.args.map(condition).join(" and ");
        case "OR":
          return expr.args.map(condition).join(" or ");
        case "NOT":
          return `not ${a}`;
        case "ISBLANK":
          return `${a} is empty`;
        case "ROUND": {
          const to = !b || b === "0" ? "a whole number" : `${b} decimal${b === "1" ? "" : "s"}`;
          const first = expr.args[0];
          // "(the price if urgent, otherwise the fee), rounded": whichever it is.
          const value = first?.kind === "call" && first.name === "IF" ? `(${a})` : a;
          return whole ? `${value}, rounded to ${to}` : `(${value}, rounded to ${to})`;
        }
        case "ABS":
          return `the absolute value of ${a}`;
        case "PMT":
          return `the payment per period of ${words(expr.args[2] as never)} over ${b} periods at ${a} per period`;
        case "MIN":
          return `the smaller of ${a} and ${b}`;
        case "MAX":
          return `the larger of ${a} and ${b}`;
        case "TODAY":
          return "today";
        case "NOW":
          return "now";
        case "DATEADD": {
          const unit = String(c).replace(/[“”]/g, "");
          // "1 day after (the due date if late, otherwise the issued date)": after either of them.
          const part = (i: number, said?: string) =>
            /^(field|number)$/.test(expr.args[i]?.kind ?? "") ? said : `(${said})`;
          const from = part(0, a);
          if (!/^\d+$/.test(b ?? ""))
            return `${a === "today" || a === "now" ? a : from} plus ${part(1, b)} ${unit}s`;
          const span = `${b} ${unit}${b === "1" ? "" : "s"}`;
          return a === "today" || a === "now" ? `${span} from ${a}` : `${span} after ${from}`;
        }
        case "DAYS":
          return `the number of days from ${b} to ${a}`;
        case "CONCAT":
          return expr.args.map(words).join(" followed by ");
      }
      return expr satisfies never;
    }
    case "aggregate": {
      const what = own(expr.list, expr.field);
      switch (expr.name) {
        case "SUM":
          // A field that is itself a total: "the total total" says nothing.
          return /^total\b/.test(label(expr.field ?? ""))
            ? `the sum of the ${label(expr.field ?? "") === "total" ? "totals" : label(expr.field ?? "")} of its ${label(expr.list)}`
            : `the total ${what}`;
        case "COUNT":
          return `the number of ${what}`;
        case "COUNTIF":
          return `the number of its ${label(expr.list)} whose ${label(expr.field ?? "")} is ${expr.value ? words(expr.value) : ""}`;
        case "AVG":
          return `the average ${what}`;
        case "MIN":
          return `the lowest ${what}`;
        case "MAX":
          return `the highest ${what}`;
        case "LAST":
          return `the ${label(expr.field ?? "")} of the newest of its ${label(expr.list)}`;
        case "FIRST":
          return `the ${label(expr.field ?? "")} of the first of its ${label(expr.list)}`;
      }
    }
  }
}
