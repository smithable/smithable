// The last look at a draft's closed days (docs/design/order-opening.md, "From the first draft"): an
// order page keeps the model of openings it names only when setOrder made that model for it, and
// only staff may write in it. Read from the draft's structure and its access, never from anybody's
// words: a model of the same shape may be a log whose notes every customer would read.

import {
  type AuthIR,
  applyOperation,
  humanize,
  OPENING_FIELDS,
  type ProjectFiles,
  plural,
  rightsText,
  type SpecIR,
  signUpRights,
  unconnectedOpenings,
  validateAuth,
  validateSpec,
  YamlEditor,
} from "@smithable/core";
import type { Assumption } from "./draft.js";
import type { Step } from "./draft-access.js";

const CLOSED_DAYS = "Do closed days stop orders?";
/** Whether the person is told here that closed days stop no orders. */
export const isClosedDays = ({ question }: Assumption) => question === CLOSED_DAYS;

/** How a draft came to be: its applied steps, or the starter its files were written from. */
type Made = { steps: Step[] } | { starter: ProjectFiles };

const irOf = (files: ProjectFiles) => validateSpec({ path: "smithable.yml", text: files.spec }).ir;

/** Words on the screen, which name no model whatever they say. */
const WORDS = new Set(["label", "title", "description", "help", "text"]);

/** Whether a value names the model anywhere in it: as itself, a field's type or a key. */
function names(value: unknown, model: string): boolean {
  if (typeof value === "string") return value.replace(/(?:\[\])?!?$/, "") === model;
  if (Array.isArray(value)) return value.some((one) => names(one, model));
  if (typeof value !== "object" || value === null) return false;
  return Object.entries(value).some(
    ([key, one]) => key === model || (!WORDS.has(key) && names(one, model)),
  );
}

const modelText = (files: ProjectFiles, model: string) =>
  JSON.stringify(new YamlEditor(files.spec).get(["models", model]) ?? null);

const recordsOf = (model: string) => humanize(plural(model)).toLowerCase();

const orderPages = (ir: SpecIR | undefined) =>
  (ir?.pages ?? []).flatMap((page) =>
    page.pattern.kind === "order" && page.pattern.opening
      ? [{ page, model: page.pattern.opening.model }]
      : [],
  );

/** Whether nothing of the app but the order pages' `opening` uses the model. */
function unused(ir: SpecIR, model: string): boolean {
  const pages = ir.pages.map((page) =>
    page.pattern.kind === "order" ? { ...page, pattern: { ...page.pattern, opening: null } } : page,
  );
  return !names({ ...ir, models: ir.models.filter((m) => m.name !== model), pages }, model);
}

/**
 * Whether a step of a draft would have an order page go by a model that is there and that no order
 * page goes by: one made for something else. Refused before it is applied, so that the model and
 * who reads it stay as they were, and a page only ever goes by a model that this step made.
 */
export function connectsOther(files: ProjectFiles, { op, args }: Step): boolean {
  if (op !== "setOrder" || !args.opening || args.opening === "none") return false;
  const ir = irOf(files);
  return (
    !!ir?.models.some((m) => m.name === args.opening) &&
    !orderPages(ir).some((p) => p.model === args.opening)
  );
}

/** Whether setOrder made the model for the order page and nothing has touched or used it since. */
function ownOpening(files: ProjectFiles, page: string, model: string, made: Made): boolean {
  const ir = irOf(files);
  if (!ir || !unused(ir, model)) return false;
  // By steps every connection was made with its model (connectsOther), and follows a new name.
  if ("steps" in made)
    return modelText(files, model) === JSON.stringify({ fields: OPENING_FIELDS });
  return (
    orderPages(irOf(made.starter)).some((p) => p.page.id === page && p.model === model) &&
    modelText(files, model) === modelText(made.starter, model)
  );
}

/** Why a model is not connected by what others may do with it, and what the person is offered. */
function offer(model: string, page: string, auth: AuthIR | undefined) {
  const rights = new Set(auth ? signUpRights(model, auth) : []);
  const visitors = !!auth?.public.create.includes(model);
  const records = recordsOf(model);
  const then = `${records}, and could then open or close the shop`;
  const held = rightsText(
    (["create", "write", "delete"] as const).filter(
      (right) => rights.has(right) || (right === "create" && visitors),
    ),
  );
  const first = visitors ? " look through those already there," : "";
  const shown = "their notes are then shown to every customer";
  return {
    why: [
      ...(visitors ? [`visitors may add ${then}`] : []),
      ...(rights.size ? [`anyone who signs up may ${rightsText([...rights])} ${then}`] : []),
    ],
    option: held
      ? `Let only staff ${held} ${records},${first} then connect them to the page ${page}: ${shown}`
      : `Connect ${records} to the page ${page}: ${shown}`,
  };
}

/**
 * The last step of every draft, however it was made and whoever made the connection: an order page
 * goes by no model that is not setOrder's own, or that everyone who signs up may write in. Then the
 * finished draft is read: of each order page that goes by nothing, while a model that could say when
 * the shop is closed stands there, the person is told first of the draft's choices. Its own choices
 * about pages, which may say that closed days stop orders, are then left out. An applied step is
 * added to the draft's.
 */
export function finishOpenings(
  files: ProjectFiles,
  made: Made,
  assumptions: Assumption[] = [],
): { files: ProjectFiles; assumptions: Assumption[] } {
  const ir = irOf(files);
  const auth =
    ir && files.auth !== undefined
      ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
      : undefined;
  let next = files;
  for (const { page, model } of orderPages(ir)) {
    if (ownOpening(files, page.id, model, made) && !(auth && signUpRights(model, auth).length))
      continue;
    const step: Step = { op: "setOrder", args: { page: page.id, opening: "none" } };
    const result = applyOperation(next, step.op, step.args);
    if (!result.ok) throw new Error(`The order page ${page.id} kept ${model}: ${result.message}`);
    next = { ...next, ...result.files };
    if ("steps" in made) made.steps.push(step);
  }
  const last = irOf(next);
  const { pages, models } = last ? unconnectedOpenings(last) : { pages: [], models: [] };
  if (!pages.length || !models.length) return { files: next, assumptions };
  const told = pages.map((page): Assumption => {
    const name = humanize(page.id);
    const offers = models.map((model) => offer(model.name, name, auth));
    const why = offers.flatMap((one) => one.why);
    const all = models.map((model) => recordsOf(model.name));
    // With several, the person says which: nothing here knows.
    if (all.length > 1)
      why.push(`nobody has said which are the shop's closed days: ${all.join(" or ")}`);
    else if (!why.length) why.push(`nobody has said that ${all[0]} are the shop's closed days`);
    return {
      part: "pages",
      question: CLOSED_DAYS,
      chosen: `Closed days do not stop orders on the page ${name} yet: ${why.join(", and ")}.`,
      options: offers.map((one) => one.option),
    };
  });
  return { files: next, assumptions: [...told, ...assumptions.filter((a) => a.part !== "pages")] };
}
