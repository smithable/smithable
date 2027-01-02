// What was ordered, in short ("2 × Sourdough, 1 × Buns and 4 more"): an order page (docs/design/orders.md
// §3) says which list of a model holds an order's lines, so a mail about the order and the list of orders
// say them by rule. Any other list is never in a mail or a column: nothing says what its records are to
// the one they are on.
import { readAccess } from "./access.js";
import type { AuthIR } from "./auth.js";
import { channelsOf, type OutgoingIR, type PatternOf, type SpecIR } from "./ir.js";

/** The order page that makes the model's records, which names their lines; undefined for no order. */
export function orderOf(
  ir: Partial<Pick<SpecIR, "pages">>,
  model: string,
): PatternOf<"order"> | undefined {
  for (const { pattern } of ir.pages ?? [])
    if (pattern.kind === "order" && pattern.into === model) return pattern;
  return undefined;
}

/** Whether a role may read the order's lines and what was ordered: a mail says both. */
export const readsLines = (
  order: PatternOf<"order">,
  role: string,
  ir: Pick<SpecIR, "models">,
  auth: AuthIR,
): boolean =>
  [order.line, order.from].every((name) => {
    const model = ir.models.find((m) => m.name === name);
    const read = model && readAccess(model, ir.models, auth);
    return Boolean(read && ((read.public && !read.where) || read.roles.includes(role)));
  });

/**
 * The order whose lines a mail lists: those its `show` names, and without `show` every order's, unless
 * it goes to a role that may not read the lines or what was ordered. Never a call's, a deleted order's
 * (its lines are gone) or a list mail's.
 */
export function linesMailed(
  o: OutgoingIR,
  ir: Pick<SpecIR, "pages" | "models">,
  auth?: AuthIR,
): PatternOf<"order"> | undefined {
  if (!channelsOf(o)?.includes("mail") || o.list || !("model" in o.when)) return undefined;
  if ("event" in o.when && o.when.event === "deleted") return undefined;
  const order = orderOf(ir, o.when.model);
  if (!order) return undefined;
  if (o.show) return o.show.includes(order.lines) ? order : undefined;
  const role = o.recipient?.kind === "role" ? o.recipient.role : undefined;
  return !role || !auth || readsLines(order, role, ir, auth) ? order : undefined;
}
