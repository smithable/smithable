// Advice on a spec that is valid as it is (docs/design/advice.md): notes, each with the
// operation that does what it says. Deterministic, run after the sections when the spec has no
// errors; a note never changes what the app does.
import { closedLists, sameCondition } from "./closed-lists.js";
import { conditionText } from "./condition.js";
import type { ParseContext } from "./context.js";
import { type Expr, fieldsUsed } from "./formula.js";
import type { Condition, FieldIR, ModelIR, SpecIR } from "./ir.js";
import { article, listed, plural, uncapitalize } from "./naming.js";
import { openingModel } from "./opening-model.js";
import { pageModel } from "./patterns.js";

/** The one reference of `from` to `to`, if there is exactly one and no list back. */
function oneReference(from: ModelIR, to: ModelIR): FieldIR | undefined {
  const refs = from.fields.filter(
    (f) => f.type.kind === "relation" && !f.type.many && f.type.model === to.name,
  );
  const listed = to.fields.some(
    (f) => f.type.kind === "relation" && f.type.many && f.type.model === from.name,
  );
  return refs.length === 1 && !listed ? refs[0] : undefined;
}

/** The lists a formula adds up, each with the field it sums. */
function sumsIn(expr: Expr): { list: string; field: string }[] {
  switch (expr.kind) {
    case "unary":
      return sumsIn(expr.operand);
    case "binary":
      return [...sumsIn(expr.left), ...sumsIn(expr.right)];
    case "call":
      return expr.args.flatMap(sumsIn);
    case "aggregate":
      return expr.name === "SUM" && expr.field ? [{ list: expr.list, field: expr.field }] : [];
    default:
      return [];
  }
}

/** Whether nobody can enter another value once the record is made, a worked-out field by what it reads. */
function settled(model: ModelIR, name: string): boolean {
  const field = model.fields.find((f) => f.name === name);
  if (field?.formula) return fieldsUsed(field.formula).every((used) => settled(model, used));
  return field?.locked === true || !!field?.byApp;
}

/**
 * Whether a line's owner is kept from adding, moving and deleting lines of `parent` by the line's
 * capacity (docs/design/booking.md §6): the one rule that reaches them from the record they belong to.
 */
function closes(line: ModelIR, parent: ModelIR): boolean {
  const { capacity } = line;
  const per = line.fields.find((f) => f.name === capacity?.per);
  return (
    per?.type.kind === "relation" &&
    per.type.model === parent.name &&
    !!capacity?.closes &&
    !!capacity.cancelUntil &&
    (!!capacity.closesChanges || per.locked === true)
  );
}

const isList = (f: FieldIR) => f.type.kind === "relation" && f.type.many;

/**
 * A record with a field locked by a condition that sums a list whose records may still change: no
 * lock on the list, or one that holds in other states than the fields' own.
 */
function lockedSums(ctx: ParseContext, ir: SpecIR, model: ModelIR): void {
  const rules = model.fields.flatMap((f) =>
    f.locked && f.locked !== true && !isList(f) ? [{ name: f.name, when: f.locked }] : [],
  );
  const locked = rules.map((r) => r.name);
  const [first] = rules;
  if (!first) return;
  for (const list of model.fields) {
    const { type } = list;
    const line =
      type.kind === "relation" && type.many && ir.models.find((m) => m.name === type.model);
    if (!line) continue;
    const sums = model.fields.filter(
      (f) =>
        f.formula &&
        sumsIn(f.formula).some(
          (s) => s.list === list.name && !(closes(line, model) && settled(line, s.field)),
        ),
    );
    if (!sums.length) continue;
    const closed = list.locked;
    if (closed && closed !== true) {
      if (!rules.some((r) => sameCondition(r.when, closed)))
        ctx.note(
          ctx.at(`field:${model.name}.${list.name}`),
          "lines-lock-differs",
          `The ${list.name} of ${model.name} are closed while ${conditionText(closed)}, but its ${first.name} is locked while ${conditionText(first.when)}: in between, only one of them can change.`,
          undefined,
          `Its ${listed(sums.map((f) => f.name))} adds up the ${list.name}, so both are usually closed in the same states.`,
        );
      continue;
    }
    ctx.note(
      ctx.at(`field:${model.name}.${locked[0]}`),
      "lock-not-lines",
      `A condition locks ${listed(locked)} of ${model.name}, but not its ${list.name}: whoever may add, change or delete ${article(line.name)} still can, and that changes ${listed(sums.map((f) => f.name))}.`,
      // Offered where the fields agree on the states: with two conditions, which one is a choice.
      rules.every((r) => sameCondition(r.when, first.when))
        ? { op: "setFieldRules", args: { model: model.name, field: list.name, locked: first.when } }
        : undefined,
      `A field's lock does not reach the record's lines, or deleting. The same condition on ${list.name} closes them too.`,
    );
  }
}

/** An action that adds to a closed list, and may run while it is closed: a way round that may not be meant. */
function addsToClosed(ctx: ParseContext, ir: SpecIR): void {
  for (const { parent, list, child, back, when } of closedLists(ir))
    for (const action of ir.actions) {
      if (action.custom || action.on !== parent.name) continue;
      if (!action.add?.some((a) => a.model === child.name && a.reference === back.name)) continue;
      if (action.when && apart(action.when, when)) continue;
      ctx.note(
        ctx.at(`action:${action.name}`),
        "action-adds-to-closed",
        `${action.name} adds to the ${list.name} of ${parent.name} also while they are closed (${conditionText(when)}).`,
        undefined,
        `An action does what it says although the list is closed. If that is not meant, give it a "when" that leaves out those states.`,
      );
    }
}

/** Whether no record fits both conditions: a field they both name, with no value in common. */
function apart(a: Condition, b: Condition): boolean {
  return Object.entries(a).some(([key, wanted]) => {
    const other = b[key];
    if (other === undefined) return false;
    const values = [other].flat().map(String);
    return ![wanted].flat().some((v) => values.includes(String(v)));
  });
}

/** A recipient that is both a field and a role: the field is meant, which nothing else says. */
function fieldNotRole(ctx: ParseContext, ir: SpecIR): void {
  const roles = ctx.defined("role");
  for (const { name, recipient, when } of ir.outgoing) {
    if (recipient?.kind !== "field" || recipient.path.length > 1 || !("model" in when)) continue;
    const [field = ""] = recipient.path;
    if (!roles?.has(field)) continue;
    ctx.note(
      ctx.at(`recipient:${name}`),
      "recipient-field-not-role",
      `Outgoing "${name}" goes to the ${field} of the ${when.model}, not to everyone with the role ${field}: a field goes before a role of the same name.`,
      undefined,
      "If the role is meant, give the field or the role another name.",
    );
  }
}

export function advise(ctx: ParseContext, ir: SpecIR): void {
  addsToClosed(ctx, ir);
  fieldNotRole(ctx, ir);
  for (const model of ir.models) {
    lockedSums(ctx, ir, model);
    for (const other of ir.models) {
      if (other === model) continue;
      // A model others refer to, with no list back: its page shows none of them.
      const ref = oneReference(other, model);
      if (ref && other.name !== "User") {
        const field = plural(uncapitalize(other.name));
        if (!model.fields.some((f) => f.name === field))
          ctx.note(
            ctx.at(`model:${model.name}`),
            "list-back",
            `${other.name} refers to ${model.name} (${ref.name}), but the ${model.name} page does not list its ${field}.`,
            { op: "addField", args: { model: model.name, field, type: `${other.name}[]` } },
            `Add "${field}: ${other.name}[]" to ${model.name}: the page then lists them, with a button to add one.`,
          );
      }
      // A required reference to a model with a trash, from one without: the parent cannot go.
      const required = other.fields.find(
        (f) =>
          f.type.kind === "relation" && !f.type.many && f.type.model === model.name && f.required,
      );
      if (model.trash && !other.trash && required)
        ctx.note(
          ctx.at(`model:${other.name}`),
          "trash-together",
          `${model.name} has a trash but ${other.name} has none, so a ${uncapitalize(model.name)} with ${plural(uncapitalize(other.name))} cannot be put in the trash.`,
          { op: "setTrash", args: { model: other.name, trash: true } },
          `Give ${other.name} a trash too: they then go to the trash together and come back together.`,
        );
    }
  }
  // A list of records with a choice to filter by, and no filters on any of the model's lists.
  for (const page of ir.pages) {
    if (page.pattern.kind !== "crud" || page.filters?.length || page.mine || page.favorites)
      continue;
    const model = ir.models.find((m) => m.name === pageModel(page));
    if (!model) continue;
    const elsewhere = ir.pages.some(
      (p) =>
        p !== page && p.pattern.kind === "crud" && pageModel(p) === model.name && p.filters?.length,
    );
    if (elsewhere) continue;
    const choices = model.fields.filter((f) => f.type.kind === "choice").map((f) => f.name);
    if (!choices.length) continue;
    ctx.note(
      ctx.at(`page:${page.id}`),
      "filters-possible",
      `${page.id} lists ${plural(uncapitalize(model.name))} with ${choices.join(" and ")}, but offers no filter.`,
      { op: "setFilters", args: { page: page.id, fields: choices } },
      `Add "filters: [${choices.join(", ")}]" to the page: each becomes a row of chips over the list.`,
    );
  }
  // A record of a closed day that no order page goes by: orders for that day come in all the same.
  const orders = ir.pages.flatMap((p) => (p.pattern.kind === "order" ? [p.pattern] : []));
  const unconnected = ir.pages.find((p) => p.pattern.kind === "order" && !p.pattern.opening);
  for (const model of unconnected ? ir.models : []) {
    const read = openingModel(model);
    if (!(read?.fits || read?.state) || orders.some((o) => o.opening?.model === model.name))
      continue;
    ctx.note(
      ctx.at(`page:${unconnected?.id}`),
      "opening-unconnected",
      `The order page ${unconnected?.id} does not go by ${model.name}: if that says when the shop is open or closed, an order for a closed day is taken all the same.`,
      { op: "setOrder", args: { page: unconnected?.id, opening: model.name } },
      `If it does, write "opening: ${model.name}" under the order page. Customers then read the text of the record that holds.`,
    );
  }
}
