// The last look at a draft's closed days (docs/design/order-opening.md, "From the first draft"): an
// order page keeps the model of openings it names only when setOrder made that model for it, and
// only staff may write in it. Read from the draft's structure and its access, never from anybody's
// words: a model of the same shape may be a log whose notes every customer would read.

import {
  applyOperation,
  humanize,
  OPENING_FIELDS,
  type ProjectFiles,
  plural,
  rightsText,
  type SpecIR,
  signUpRights,
  validateAuth,
  validateSpec,
  YamlEditor,
} from "@smithable/core";
import type { Assumption } from "./draft.js";
import type { Step } from "./draft-access.js";

/**
 * How a draft came to be: its applied steps, with the models `connectsOther` kept an order page
 * from, by their names in the end, or the starter its files were written from.
 */
type Made = { steps: Step[]; refused?: string[] } | { starter: ProjectFiles };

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

/** What a model is called once these steps are applied. */
export const renamed = (model: string, steps: Step[]): string =>
  steps.reduce(
    (name, { op, args }) => (op === "renameModel" && args.from === name ? String(args.to) : name),
    model,
  );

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

/**
 * The last step of every draft, however it was made and whoever made the connection: an order page
 * goes by no model that is not setOrder's own, or that everyone who signs up may write in. The
 * person is told of each page, first of the draft's choices; its own choices about pages, which may
 * say that closed days stop orders, are then left out. An applied step is added to the draft's.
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
  const told: Assumption[] = [];
  const off: Step[] = [];
  const connected = ir ? orderPages(ir) : [];
  // Closed days were asked for and refused: every order page that goes by nothing is told of.
  const refused = "steps" in made ? made.refused?.at(-1) : undefined;
  const bare = (refused ? (ir?.pages ?? []) : []).filter(
    (page) => page.pattern.kind === "order" && !page.pattern.opening,
  );
  for (const { page, model } of [
    ...connected,
    ...bare.map((page) => ({ page, model: refused as string })),
  ]) {
    const connects = !bare.includes(page);
    const rights = new Set(auth ? signUpRights(model, auth) : []);
    const own = connects && ownOpening(files, page.id, model, made);
    if (own && !rights.size) continue;
    if (connects) {
      const step: Step = { op: "setOrder", args: { page: page.id, opening: "none" } };
      const result = applyOperation(next, step.op, step.args);
      if (!result.ok) throw new Error(`The order page ${page.id} kept ${model}: ${result.message}`);
      next = { ...next, ...result.files };
      off.push(step);
    }
    const name = humanize(page.id);
    const records = humanize(plural(model)).toLowerCase();
    const visitors = !!auth?.public.create.includes(model);
    const so = `${records}, and so open or close the shop`;
    const why = [
      visitors && `visitors may add ${so}`,
      rights.size && `anyone who signs up may ${rightsText([...rights])} ${so}`,
      !own &&
        `customers would read the notes of ${model}, which the app may also use for something else`,
    ].filter(Boolean);
    const staffOnly = rightsText(
      (["create", "write", "delete"] as const).filter(
        (right) => rights.has(right) || (right === "create" && visitors),
      ),
    );
    told.push({
      part: "pages",
      question: "Do closed days stop orders?",
      chosen: `Closed days do not stop orders on the page ${name} yet: ${why.join(", and ")}.`,
      options: [
        staffOnly
          ? `Let only staff ${staffOnly} ${records},${visitors ? " look through those already there," : ""} then connect them to the page ${name}${own ? "" : ", where customers read the note of the one that holds"}`
          : `Connect ${model} to the page ${name} all the same`,
      ],
    });
  }
  if ("steps" in made) made.steps.push(...off);
  return {
    files: next,
    assumptions: told.length
      ? [...told, ...assumptions.filter((a) => a.part !== "pages")]
      : assumptions,
  };
}
