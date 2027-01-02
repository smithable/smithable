// A shop that closes on some days (docs/design/order-opening.md): its order page goes by what staff
// write of it from the first draft, by rule and with no model. A model of closed days that the page
// does not name stops no order, whatever the page with its records is called.

import {
  applyOperation,
  openingModel,
  type ProjectFiles,
  type SpecIR,
  validateAuth,
  validateSpec,
  YamlEditor,
} from "@smithable/core";
import type { Assumption } from "./draft.js";
import type { Step } from "./draft-access.js";

/** The name of the model made for a shop that has none. */
const OPENING = "Opening";

const B = String.raw`(?<!\p{L})`;
const E = String.raw`(?!\p{L})`;
const CLOSING = String.raw`${B}(?:clos(?:e|es|ed|ing|ings|ure|ures)|shut|stäng(?:er|a|d|t|da|s|ning|ningar)?)${E}`;
const REST = String.raw`[^.!?;\n]{0,80}?`;
/** Words for days the shop is closed beside its weekly hours, in English and Swedish. */
const SOME_DAYS = [
  // "close a day when I'm ill", "closes on some days", "stängt vissa dagar"
  String.raw`${CLOSING}${REST}${B}(?:a|an|any|some|certain|extra|single|odd|special|specific|individual|particular|enstaka|vissa|någon|några|en|extra)(?: \p{L}+)? (?:days?|dag(?:ar)?|dates?|datum)${E}(?! (?:before|ahead|earlier|in advance|innan|före))`,
  // "close when we are away", "closed for the holidays", "stängt när jag är sjuk"
  String.raw`${CLOSING}${REST}${B}(?:ill|sick|away|on leave|holidays?|vacations?|sjuk|sjuka|borta|lediga?|semester|helgdag(?:ar)?)${E}`,
  // "closed days", "a closed period", "stängda dagar"
  String.raw`${B}(?:closed|closing|stängda?|stängd) (?:days?|periods?|dates?|dag(?:ar)?|perioder|period)${E}`,
  // "stop taking orders", "pausa beställningarna"
  String.raw`${B}(?:stop|pause|stoppa|pausa) (?:taking |accepting |ta emot )?(?:new |nya )?(?:orders?|ordering|beställning\p{L}*|ordrar)${E}`,
].map((one) => new RegExp(one, "iu"));

/** Said just before them: "we never close on a holiday", "no closed days"; not "no orders on closed days". */
const NOT = new RegExp(
  String.raw`${B}(?:never|no|not|don['’]t|without|aldrig|inga|inte|utan)(?: \p{L}+)? $`,
  "iu",
);

/** Whether a text says that the shop is closed on some days beside its weekly hours. */
export function closesSomeDays(text: string): boolean {
  return text.split(/[.!?;\n]/).some((one) => {
    const found = SOME_DAYS.map((words) => words.exec(one)).find(Boolean);
    return !!found && !NOT.test(one.slice(0, found.index));
  });
}

const irOf = (files: ProjectFiles) => validateSpec({ path: "smithable.yml", text: files.spec }).ir;

/** The order pages that no closing stops. */
const openPages = (ir: SpecIR | undefined) =>
  (ir?.pages ?? []).filter((p) => p.pattern.kind === "order" && !p.pattern.opening);

const authOf = (files: ProjectFiles, ir: SpecIR) =>
  files.auth === undefined
    ? undefined
    : validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth;

/** Whether a field of a model says more than its kind (a rule, a description), which fitting it would lose. */
function saysMore(files: ProjectFiles, model: string): boolean {
  const fields = new YamlEditor(files.spec).get(["models", model, "fields"]);
  return Object.values((fields ?? {}) as Record<string, unknown>).some(
    (field) =>
      !!field &&
      typeof field === "object" &&
      Object.keys(field).some((key) => !["type", "default"].includes(key)),
  );
}

/**
 * Connects the order pages of a draft to the staff's model of openings and closings, where what was
 * `said` (the description, and what the draft went with) has the shop closed on some days: the one
 * the draft has, fitted where a field is not of the kind it takes, or a new one. Its shape alone
 * says nothing: a log of incidents may have it, and its notes would be read by every customer. The
 * applied operations are added to `done`.
 */
export function connectOpenings(files: ProjectFiles, done: Step[], said = ""): ProjectFiles {
  let next = files;
  const ir = irOf(files);
  if (!ir || !closesSomeDays(said)) return files;
  for (const page of openPages(ir)) {
    // Two such models: which of them the page goes by is the person's to say.
    const own = ir.models.filter((m) => openingModel(m));
    const [model] = own;
    if (own.length > 1) continue;
    const read = model && openingModel(model);
    const connect: Step = {
      op: "setOrder",
      args: { page: page.id, opening: model?.name ?? OPENING },
    };
    // A date for a date-time, or a required end: a draft holds no records yet, so they are rewritten.
    const fit: Step[] =
      model && read && !read.fits && !read.state
        ? [
            {
              op: "editSpec",
              args: {
                path: ["models", model.name, "fields"],
                value: {
                  [read.parts.state]: { type: "open | closed", default: "none" },
                  [read.parts.from]: "datetime!",
                  [read.parts.until]: "datetime",
                  [read.parts.note]: "text",
                },
              },
            },
          ]
        : [];
    if (fit.length && model && saysMore(next, model.name)) continue;
    // A draft holds no records yet, so none of a visitor's is among them.
    const create = authOf(next, ir)?.public.create ?? [];
    const closed: Step[] =
      model && create.includes(model.name)
        ? [{ op: "setPublic", args: { create: create.filter((name) => name !== model.name) } }]
        : [];
    const steps = [...fit, ...closed, connect];
    let tried: ProjectFiles | undefined = next;
    for (const step of steps) {
      const result: ReturnType<typeof applyOperation> | undefined =
        tried && applyOperation(tried, step.op, step.args);
      tried = result?.ok ? { ...tried, ...result.files } : undefined;
    }
    if (!tried) continue;
    next = tried;
    done.push(...steps);
  }
  return next;
}

/** The choices a draft names, without one that says a closed day stops orders where none does. */
export function keptClosings(files: ProjectFiles, assumptions: Assumption[]): Assumption[] {
  if (!openPages(irOf(files)).length) return assumptions;
  return assumptions.filter((a) => !closesSomeDays(`${a.question}\n${a.chosen}`));
}
