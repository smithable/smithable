// A plan that changes none of what the request names is not offered as its answer (T4660). In the
// contractor walkthrough a small model answered "Show the year of a project as 2026" with the
// rewrite of the home page's features asked for one request before: the plan was valid, applied
// cleanly and was nothing the person had asked for.
//
// A rule over the parts the request's words found (the context's shortlist and what they belong
// to or work with), so it holds back only where it is sure: every step of the plan names a
// record, field or page the app already has, and none of them is among those. A step that makes
// something new, or names nothing of that kind (a theme, a menu, the app's name), lets the plan
// through, as does a request that found no part at all (a follow-up like "make it required").
import { conceptsWithRules, type OperationArgs, pageModels, type SpecIR } from "@smithable/core";
import type { ContextSlice } from "@smithable/index";

/**
 * The operations that change which records a page lists, their order, or the fields it shows and
 * finds them by. Only for these does a changed page stand for the records it shows.
 */
const RECORD_STEPS: ReadonlySet<string> = new Set([
  "setSearch",
  "setSort",
  "setSortable",
  "setColumns",
  "setFilters",
  "setDefaultFilter",
  "setFiltersShown",
]);

/** The parts of the app an operation's arguments name: models, their fields and pages. */
export function targetsOf(args: OperationArgs | undefined): string[] {
  const a = (args ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === "string" && v ? [v] : []);
  const texts = (v: unknown) => (Array.isArray(v) ? v.flatMap(text) : text(v));
  const models = [...texts(a.model), ...texts(a.models)];
  const fields = models.length === 1 ? texts(a.field).map((f) => `field:${models[0]}.${f}`) : [];
  const path = Array.isArray(a.path) ? a.path : [];
  const at =
    path[0] === "pages"
      ? text(path[1]).map((p) => `page:${p}`)
      : path[0] === "models"
        ? text(path[1]).map((m) => `model:${m}`)
        : [];
  return [
    ...new Set([
      ...models.map((m) => `model:${m}`),
      ...fields,
      ...[...texts(a.page), ...texts(a.pages)].map((p) => `page:${p}`),
      ...at,
    ]),
  ];
}

/**
 * Why the plan is not the request's answer, said for the model, or undefined when it may be: some
 * step changes a part the request names, or the rule cannot tell.
 */
export function elsewhere(
  ir: SpecIR | undefined,
  context: Pick<ContextSlice, "concepts" | "near">,
  operations: { op: string; args?: OperationArgs }[],
): { problem: string; reason: string } | undefined {
  if (!ir || context.concepts.length === 0 || operations.length === 0) return undefined;
  const existing = new Set(conceptsWithRules(ir).map((c) => c.concept));
  const steps = operations.map((o) => targetsOf(o.args));
  if (steps.some((t) => t.length === 0 || t.some((c) => !existing.has(c)))) return undefined;
  // A field stands for its model, and a page for the records it shows when the step changes those:
  // "make it searchable by customer" names Customer and Order.customer, and its plan the page
  // orders. A page whose icon changes stands for itself only, and so does a named page: a
  // dashboard's records would be most of the app.
  const withModel = (c: string): string[] =>
    c.startsWith("field:") ? [c, `model:${c.slice("field:".length).split(".")[0]}`] : [c];
  const shownOn = (c: string): string[] => {
    const page = ir.pages.find((p) => c === `page:${p.id}`);
    return page ? pageModels(page).map((m) => `model:${m}`) : [];
  };
  const named = new Set([...context.concepts, ...(context.near ?? [])].flatMap(withModel));
  const touched = operations.flatMap(({ op }, i) =>
    (steps[i] ?? []).flatMap((c) => [...withModel(c), ...(RECORD_STEPS.has(op) ? shownOn(c) : [])]),
  );
  if (touched.some((c) => named.has(c))) return undefined;
  const changes = [...new Set(steps.flat())].map(plain);
  const asks = context.concepts.map(plain);
  return {
    problem: `the plan changes ${changes.join(", ")}, and the request to answer now is about ${asks.join(", ")}. Answer that request, not one from the conversation`,
    reason: `The change I found is to ${changes.join(", ")}, not to what you asked about (${asks.join(", ")}), so I'm not offering it. Ask again, naming the part to change.`,
  };
}

/** "page:home" as "the page home", "field:Project.year" as "Project's year". */
function plain(concept: string): string {
  const [kind, name = ""] = concept.split(":");
  if (kind === "field") return `${name.split(".")[0]}'s ${name.split(".")[1]}`;
  if (kind === "page") return `the page ${name}`;
  return name;
}
