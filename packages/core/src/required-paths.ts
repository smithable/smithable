import { isNode, LineCounter, parseDocument } from "yaml";
import { actionAccess, modelAccess, pageAccess, readAccess, roleMay } from "./access.js";
import type { AuthIR } from "./auth.js";
import { closedLists } from "./closed-lists.js";
import type { Diagnostic } from "./diagnostics.js";
import type { Condition, FieldIR, FieldValue, ModelIR, SpecIR } from "./ir.js";
import type { SpecFile } from "./spec.js";

interface Step {
  page: string;
  role: string;
  action: string;
  value: FieldValue | null;
  /** Not an action: the page's edit form empties the field. */
  clears?: true;
}

export interface RequiredPath {
  model: string;
  field: string;
  status: string;
  verdict: "holds" | "blocked" | "unknown";
  reason: string;
  steps: Step[];
}

const matches = (wanted: Condition[string], value: FieldValue | null) =>
  Array.isArray(wanted) ? wanted.some((v) => v === value) : wanted === value;

// Prefer pages in menu order. A page outside the menu can still be opened by its route.
function routes(ir: SpecIR, auth: AuthIR, model: ModelIR) {
  const menu = new Set(ir.navigation.flatMap((group) => group.pages));
  const pages = ir.pages.filter((p) => p.pattern.kind === "crud" && p.pattern.model === model.name);
  // Prefer an ordinary role in a witness if an administrator could do the same.
  const roles = auth.roles
    .map((r) => r.name)
    .sort((a, b) => Number(a === "admin") - Number(b === "admin"));
  const read = readAccess(model, ir.models, auth);
  const { create, write } = modelAccess(model, auth);
  const starts = [];
  const moves = [];
  const edits = [];
  for (const page of [
    ...pages.filter((p) => menu.has(p.id)),
    ...pages.filter((p) => !menu.has(p.id)),
  ]) {
    const access = pageAccess(page, auth);
    const viewers = roles.filter((role) => roleMay(access, role));
    for (const role of viewers) {
      if (roleMay(create, role)) starts.push({ page: page.id, role });
      // An edit, like a move, is on the person's own records unless the role reaches everyone's.
      if (roleMay(read, role) && roleMay(write, role)) {
        const own =
          !!page.mine ||
          !write.roles.includes(role) ||
          !(read.roles.includes(role) || (read.public && !read.where));
        edits.push({ role, page: page.id, own });
      }
    }
    for (const action of ir.actions) {
      if (action.custom || action.on !== model.name || !page.actions?.includes(action.name))
        continue;
      const run = actionAccess(action, auth, ir.models);
      for (const role of viewers) {
        if (!roleMay(read, role) || !roleMay(run, role)) continue;
        const own =
          !!page.mine ||
          !run.roles.includes(role) ||
          !(read.roles.includes(role) || (read.public && !read.where));
        moves.push({ action, role, page: page.id, own });
      }
    }
  }
  return { starts, moves, edits };
}

function outside(ir: SpecIR, model: ModelIR): string {
  for (const a of ir.actions) {
    if (a.custom) {
      if (!a.touches || a.touches.writes.some((w) => w.model === model.name))
        return `Custom action ${a.name} may write ${model.name}.`;
    } else if (
      a.add?.some((x) => x.model === model.name) ||
      (a.on === model.name && (a.merge || a.split || a.copy))
    )
      return `The records made or combined by ${a.name} are outside this search.`;
  }
  if (
    ir.incoming.some((i) => i.create === model.name || i.custom) ||
    ir.timers.some((t) => t.on === model.name && t.run) ||
    ir.payments.some((p) => p.on === model.name && p.paid)
  )
    return "An incoming call, timer or payment may write this record.";
  if (model.ownedBy) return "The record's owner depends on a field.";
  return "";
}

interface State {
  owner: string;
  value: FieldValue | null;
  filled: boolean;
  steps: Step[];
}

/** Breadth first, keeping the creator across role changes. Two paths to the same status
 * can differ in exactly the fact we need: whether the required field is still empty. */
function search(
  ir: SpecIR,
  model: ModelIR,
  field: FieldIR,
  rule: Condition,
  paths: ReturnType<typeof routes>,
  limit: number,
): RequiredPath {
  const [status = ""] = Object.keys(rule);
  const answer = (
    verdict: RequiredPath["verdict"],
    reason: string,
    steps: Step[] = [],
  ): RequiredPath => ({ model: model.name, field: field.name, status, verdict, reason, steps });
  const stage = model.fields.find((f) => f.name === status);
  const wanted = rule[status];
  if (!stage || wanted === undefined || Object.keys(rule).length !== 1)
    return answer("unknown", "The requirement depends on more than one field.");
  if (
    stage.formula ||
    stage.defaultFormula ||
    field.formula ||
    field.defaultFormula ||
    field.defaultMe
  )
    return answer("unknown", "A computed value or default affects the requirement.");
  if (stage.type.kind !== "choice" && !(stage.type.kind === "scalar" && stage.type.name === "bool"))
    return answer("unknown", "Only choice and yes/no statuses are checked.");
  const values = stage.type.kind === "choice" ? stage.type.values : [true, false];
  const initial = stage.byApp
    ? [stage.default ?? null]
    : [...values, ...(!stage.required ? [null] : [])];
  const queue: State[] = [];
  const seen = new Set<string>();
  let uncertainty = outside(ir, model);
  if (field.default !== undefined && !field.byApp)
    uncertainty ||= "The person may change the default in the form.";
  let reached = false;
  // Lines of a list that closes may refuse the edit, a checkbox is never empty, and a list's
  // records are not emptied by the form.
  const editable =
    !model.ownedBy &&
    !(field.type.kind === "scalar" && field.type.name === "bool") &&
    !(field.type.kind === "relation" && field.type.many) &&
    !closedLists(ir).some((c) => c.child.name === model.name);
  // A later action can lock the field after a form edit has emptied it.
  const clear = (state: State) => {
    const lock = field.locked;
    // A field that is never locked can be asked for by the action that needs it.
    if (!lock) return;
    const maybe = `A person may clear ${field.name} in the form before the next action.`;
    if (lock !== true && Object.keys(lock).some((k) => k !== status)) {
      uncertainty ||= maybe;
      return;
    }
    if (lock === true || (lock[status] !== undefined && matches(lock[status], state.value))) return;
    const edit = paths.edits.find((e) => !e.own);
    const mayOwn = paths.edits.some((e) => e.own && e.role === state.owner);
    if (edit && editable) {
      const { role, page } = edit;
      const step: Step = { role, page, action: "edit", value: state.value, clears: true };
      visit({ ...state, filled: false, steps: [...state.steps, step] });
    } else if (edit || mayOwn) uncertainty ||= maybe;
  };
  const visit = (state: State) => {
    const key = JSON.stringify([state.owner, state.value, state.filled]);
    if (seen.has(key)) return;
    if (queue.length >= limit) {
      uncertainty = "The search reached its limit.";
      return;
    }
    seen.add(key);
    queue.push(state);
    if (matches(wanted, state.value)) reached = true;
  };
  for (const { role, page } of paths.starts) {
    for (const value of initial) {
      const steps = [{ role, page, action: "create", value }];
      const required = matches(wanted, value);
      if (required && field.byApp && field.default === undefined && !model.ownedBy)
        return answer(
          "blocked",
          "The app must supply the field at creation but has no default for it.",
          steps,
        );
      visit({ owner: role, value, filled: required || field.default !== undefined, steps });
    }
  }
  for (const state of queue) {
    // Here and not in visit, so a shorter way to the same state is taken first.
    if (!matches(wanted, state.value) && state.filled && !field.byApp && !field.required)
      clear(state);
    for (const { action, role, page, own } of paths.moves) {
      if (own && (state.owner !== role || model.ownedBy)) continue;
      if (action.merge || action.split || action.copy) continue;
      const when = action.when ?? {};
      if (when[status] !== undefined && !matches(when[status], state.value)) continue;
      const set = (key: string) => action.set.find((v) => v.field === key);
      const change = set(status);
      const given = set(field.name);
      if (
        Object.keys(when).some((k) => k !== status) ||
        action.add ||
        (change && !("value" in change)) ||
        (given && "formula" in given)
      ) {
        uncertainty ||= `The result of ${action.name} depends on other values.`;
        continue;
      }
      const value = change ? change.value : state.value;
      const required = matches(wanted, value);
      const steps = [...state.steps, { role, page, action: action.name, value }];
      // A set that names the field, including an explicit question, frees its lock.
      // An extra question inferred from the destination does not (T2938).
      if (required && !state.filled && !given && field.locked) {
        const lock = field.locked;
        if (lock !== true && Object.keys(lock).some((k) => k !== status)) {
          uncertainty ||= `The lock of ${field.name} depends on another field.`;
          continue;
        }
        if (lock === true || (lock[status] !== undefined && matches(lock[status], state.value)))
          return answer(
            "blocked",
            `${action.name} needs a value for ${field.name}, but the field is empty and locked before the change.`,
            steps,
          );
      }
      visit({
        owner: state.owner,
        value,
        filled: required || (given ? !("asked" in given) : state.filled),
        steps,
      });
    }
  }
  if (!stage.byApp) uncertainty ||= "The status can also be edited directly.";
  if (!reached) uncertainty ||= "No checked path reached the required status.";
  return uncertainty
    ? answer("unknown", uncertainty)
    : answer("holds", "The checked actions can supply the field.");
}

export function requiredPaths(ir: SpecIR, auth: AuthIR, limit = 1000): RequiredPath[] {
  return ir.models.flatMap((model) => {
    if (!model.fields.some((f) => f.requiredWhen)) return [];
    const paths = routes(ir, auth, model);
    return model.fields.flatMap((f) =>
      f.requiredWhen ? [search(ir, model, f, f.requiredWhen, paths, limit)] : [],
    );
  });
}

export function requiredWarnings(ir: SpecIR, auth: AuthIR, file: SpecFile): Diagnostic[] {
  const blocked = requiredPaths(ir, auth).filter((r) => r.verdict === "blocked");
  if (!blocked.length) return [];
  const lines = new LineCounter();
  const doc = parseDocument(file.text, { lineCounter: lines });
  const at = (path: string[]) => {
    const node = doc.getIn(path, true);
    return lines.linePos(isNode(node) && node.range ? node.range[0] : 0);
  };
  return blocked.map((r) => {
    const path = ["models", r.model, "fields", r.field, "required"];
    const { line, col } = at(path);
    const way = r.steps
      .map((s, i) => {
        const place = at(i === 0 || s.clears ? ["pages", s.page] : ["actions", s.action]);
        const does = s.clears
          ? `clears ${r.field} in the form`
          : `${s.action} → ${s.value ?? "empty"}`;
        return `${s.role} on ${s.page} (line ${place.line}): ${does}`;
      })
      .join(", then ");
    return {
      severity: "warning",
      code: "required-path",
      file: file.path,
      line,
      column: col,
      message: `${r.model}.${r.field} is required by ${r.status}. ${r.reason} ${way}.`,
      plain: { message: r.reason, path },
      hint:
        r.steps.length === 1
          ? "Give the field a default or let the person fill it."
          : "Name the field in the action's set or change when it is locked.",
    };
  });
}
