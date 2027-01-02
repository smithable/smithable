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

/** The name of the staff's model: what the draft is told to call it, and the one made for a shop that has none. */
const OPENING = "Opening";

const B = String.raw`(?<!\p{L})`;
const E = String.raw`(?!\p{L})`;
/** The shop, in the words its owner uses for it, and whoever may close it. */
const SHOP = String.raw`we|i|us|it|owner|staff|shop|store|bakery|caf[eé]|restaurant|kitchen|truck|stand|kiosk|business|place|vi|jag|oss|man|det|ägaren|personalen|butiken|affären|bageriet|kafeet|restaurangen|köket|vagnen|kiosken`;
const CLOSING = String.raw`${B}(?:clos(?:e|es|ed|ing)|shut|stäng(?:er|a|d|t|da|s)?)${E}`;
/** What may stand between the closing and its days: the shop, and no other thing that is closed. */
const ITSELF = String.raw`(?: (?:${SHOP}|down|up|for|on|during|when|whenever|if|while|the|our|my|am|are|is|be|sometimes|also|orders|ordering|för|på|under|när|om|är|också|ibland|beställningar(?:na)?|['’]m|['’]re)(?:['’](?:m|re))?){0,6} `;
/** Words for days the shop is closed beside its weekly hours, in English and Swedish. */
const SOME_DAYS = [
  // "close a day when I'm ill", "closes on some days", "stängt vissa dagar"
  String.raw`${CLOSING}${ITSELF}(?:a|an|any|some|certain|extra|single|odd|special|specific|individual|particular|enstaka|vissa|någon|några|en)(?: \p{L}+)? (?:days?|dag(?:ar)?|dates?|datum)${E}(?! (?:before|ahead|earlier|later|after|in advance|innan|före|senare|efter))`,
  // "close when we are away", "closed for the holidays", "stängt när jag är sjuk"
  String.raw`${CLOSING}${ITSELF}(?:ill|sick|away|on leave|holidays?|vacations?|sjuk|sjuka|borta|lediga?|semester|helgdag(?:ar)?)${E}`,
].map((one) => new RegExp(one, "giu"));

/** Just before a closing, after who or what closes: "we also need to be able to", "the shop is". */
const LEADING = new RegExp(
  String.raw`(?:(?:${B}(?:am|is|are|be|being|to|able|need|needs|want|wants|can|could|may|might|must|will|would|should|have|has|also|sometimes|often|usually|then|open|or|är|blir|att|behöver|behöva|vill|kan|kunna|måste|ska|har|håller|också|ibland|ofta|öppna|eller)|['’](?:m|re|ll|d|ve)) +)+$`,
  "iu",
);
const CLOSER = new RegExp(String.raw`(?:^|${B}(?:${SHOP}|and|but|och|men)) *$`, "iu");

// "no orders on closed days", "add a closed period on the Openings page", "on days we are closed":
// days, said beside the shop.
const CLOSED_DAYS = new RegExp(
  String.raw`${B}(?:closed|closing|stängda?) (?:days?|periods?|dates?|dag(?:ar)?|perioder|period)${E}|${B}(?:days?|dates?|dag(?:ar)?) (?:(?:when|that|som|då|när) )?(?:(?:the|our) )?(?:${SHOP})(?: (?:is|are|am|har|är)|['’](?:re|m))? (?:closed|shut|stängd?t?)${E}`,
  "iu",
);
const ABOUT_ORDERS = new RegExp(
  String.raw`${B}(?:order|orders|ordering|opening|openings|shop|store|bakery|beställ\p{L}*|ordrar|butiken)${E}`,
  "iu",
);
// "stop taking orders", "pausa beställningarna"
const NO_ORDERS = new RegExp(
  String.raw`${B}(?:stops?|pauses?|stoppar?|pausar?) (?:taking |accepting |ta emot )?(?:new |nya )?(?:orders?|ordering|beställning\p{L}*|ordrar)${E}`,
  "iu",
);

/** Said just before them: "we never close on a holiday", "no closed days"; not "no orders on closed days". */
const NOT = new RegExp(
  String.raw`${B}(?:never|no|not|don['’]t|without|aldrig|inga|inte|utan)(?: \p{L}+)? $`,
  "iu",
);

/**
 * Whether a text says that the shop is closed on some days beside its weekly hours: the shop, and
 * not something it keeps ("staff close incidents after some days"), since the words decide which
 * records every customer is shown.
 */
export function closesSomeDays(text: string): boolean {
  return text.split(/[.!?;\n]/).some((one) => {
    const said = (at: number | undefined) => at !== undefined && !NOT.test(one.slice(0, at));
    if (said(NO_ORDERS.exec(one)?.index)) return true;
    if (ABOUT_ORDERS.test(one) && said(CLOSED_DAYS.exec(one)?.index)) return true;
    return SOME_DAYS.some((words) =>
      [...one.matchAll(words)].some(
        ({ index }) => said(index) && CLOSER.test(one.slice(0, index).replace(LEADING, "")),
      ),
    );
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
    // One of another name may be a log of something else, whose notes every customer would read:
    // whether the page goes by it is the person's to say (the note opening-unconnected offers it).
    const own = ir.models.filter((m) => openingModel(m));
    const model = own.find((m) => m.name === OPENING);
    if (own.length && !model) continue;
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

/** A page named in a sentence, the order page apart. */
const A_PAGE = new RegExp(`${B}(?<!order )(?:pages?|sida|sidan)${E}`, "iu");
/** Orders named in a sentence: an app that takes none may close on some days all the same. */
const ORDERS = /(?<!\p{L})(?:order(?:s|ing)?(?!\p{L})|beställ|ordrar)/iu;

/** Any word of closing, whatever is said with it. */
const ANY_CLOSING = new RegExp(CLOSING, "iu");

/**
 * The choices a draft names, without one that says a closed day stops orders where none does (no
 * order page, or one that no closing stops), or that it is written on a page of its own where staff
 * write it at the sign above the orders. With no order page at all, or one without hours too,
 * nothing closed stops an order: there every choice that speaks of both goes, however it is worded.
 */
function keptClosings(files: ProjectFiles, assumptions: Assumption[]): Assumption[] {
  const pages = (irOf(files)?.pages ?? []).map((p) => p.pattern);
  const orders = pages.flatMap((p) => (p.kind === "order" ? [p] : []));
  const shown = (model?: string) => pages.some((p) => p.kind === "crud" && p.model === model);
  return assumptions.filter(({ question, chosen }) => {
    const said = `${question}\n${chosen}`;
    if (!orders.some((p) => p.opening || p.hours) && ORDERS.test(said) && ANY_CLOSING.test(said))
      return false;
    if (!closesSomeDays(said) || !orders.length) return true;
    if (orders.some((p) => !p.opening)) return false;
    return !A_PAGE.test(chosen) || orders.every((p) => shown(p.opening?.model));
  });
}

/** Said of a draft whose closed days stop no order, since not only staff could write one. */
const NOT_YET: Assumption = {
  part: "pages",
  question: "Do the shop's closed days stop orders?",
  chosen: "Not yet, since anyone who signs up could then close the shop.",
  options: ["Let only staff add closed days, and let those stop orders"],
};

/** How many order pages everyone who signs up could open and close, as validate warns. */
function openToAll(files: ProjectFiles): number {
  const ir = irOf(files);
  if (!ir || files.auth === undefined) return 0;
  return validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).diagnostics.filter(
    (d) => d.code === "opening-open-access",
  ).length;
}

/**
 * The last step of every draft, however it was made: an order page that everyone who signs up could
 * open and close goes by no closing, whether the model or connectOpenings connected it, and the
 * person is told. The draft's own choices are kept as far as they hold (keptClosings). The applied
 * operations are added to `done`.
 */
export function finishOpenings(
  files: ProjectFiles,
  done: Step[],
  assumptions: Assumption[] = [],
): { files: ProjectFiles; assumptions: Assumption[] } {
  let next = files;
  for (const page of irOf(files)?.pages ?? []) {
    if (page.pattern.kind !== "order" || !page.pattern.opening) continue;
    const step: Step = { op: "setOrder", args: { page: page.id, opening: "none" } };
    const result = applyOperation(next, step.op, step.args);
    const without = result.ok ? { ...next, ...result.files } : next;
    if (openToAll(without) >= openToAll(next)) continue;
    next = without;
    done.push(step);
  }
  const kept = keptClosings(next, assumptions);
  return { files: next, assumptions: next === files ? kept : [...kept, NOT_YET] };
}
