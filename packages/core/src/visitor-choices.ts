// A choice a visitor picks on a model they may create, read by the rest of the app (T2459). Where
// it decides what people may do (an action's `when` or `set`, a record rule, an occupied time's
// `while`, what visitors may read), the visitor's pick would decide it: the field belongs to the
// app, and so where a timer that acts or sends on it reads it. Where only lists, tiles, quiet timers or messages read it, staff may sort by a real pick (a
// topic), so it stays the visitor's and is only named. By shape, never by a field's name.
import type { AuthIR } from "./auth.js";
import type { Condition, SpecIR } from "./ir.js";

export type VisitorChoiceRead = "decides" | "lists";

/**
 * The choice fields of `model` a visitor fills in (not `by: app`, not `by: person`; a default only starts the form at it)
 * that something else reads, and how: "decides" wins over "lists".
 */
export function visitorChoiceReads(
  ir: SpecIR,
  auth: AuthIR,
  model: string,
): Map<string, VisitorChoiceRead> {
  const found = ir.models.find((m) => m.name === model);
  const reads = new Map<string, VisitorChoiceRead>();
  if (!found || !auth.public.create.includes(model)) return reads;
  const asked = new Set(
    found.fields
      .filter((f) => f.type.kind === "choice" && !f.formula && !f.byApp && !f.byPerson)
      .map((f) => f.name),
  );
  const mark = (field: string, how: VisitorChoiceRead) => {
    if (asked.has(field) && reads.get(field) !== "decides") reads.set(field, how);
  };
  const keys = (c: Condition | undefined, how: VisitorChoiceRead) => {
    for (const k of Object.keys(c ?? {})) mark(k, how);
  };
  for (const a of ir.actions) {
    if (a.custom || a.on !== model) continue;
    keys(a.when, "decides");
    for (const v of a.set) mark(v.field, "decides");
  }
  for (const f of found.fields) {
    if (f.locked && f.locked !== true) keys(f.locked, "decides");
    keys(f.requiredWhen, "decides");
  }
  keys(found.occupies?.while, "decides");
  keys(auth.public.readWhere[model], "decides");
  for (const p of ir.pages) {
    if (p.pattern.kind === "crud" && p.pattern.model === model)
      for (const f of p.filters ?? []) mark(f, "lists");
    if (p.pattern.kind === "dashboard")
      for (const t of p.pattern.items) if (t.model === model) keys(t.where, "lists");
  }
  // A timer acts on what it finds (T2478): when it runs an action that sets a field, or an outgoing
  // entry goes out on it or on that action, the visitor's pick would start it, so it decides.
  // A timer `on` a model cannot run a custom action (the spec refuses it, T2508); were it to, its
  // code is not read here, so it counts as setting a field and fails closed.
  for (const t of ir.timers) {
    if (t.on !== model) continue;
    const run = ir.actions.find((a) => a.name === t.run);
    const sets = !!run && (run.custom || run.set.length > 0);
    const sends = ir.outgoing.some(
      (o) =>
        "model" in o.when &&
        (("timer" in o.when && o.when.timer === t.name) ||
          ("action" in o.when && run !== undefined && o.when.action === run.name)),
    );
    keys(t.where, sets || sends ? "decides" : "lists");
  }
  for (const o of ir.outgoing)
    if ("model" in o.when && o.when.model === model) keys(o.where, "lists");
  return reads;
}
