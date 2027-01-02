// From a request in plain words to operations (ARCHITECTURE §9.1–9.4). The model only chooses
// operations and their arguments; every proposal is dry-run against the project before anyone
// sees it, and nothing is applied until the user confirms.

import {
  type AnyOperation,
  type AuthIR,
  applyOperation,
  checkStyleRule,
  type Effect,
  forModels,
  humanize,
  newVisitorWarnings,
  type OperationArgs,
  operationsFor,
  PEOPLE_PATH,
  type ProjectFiles,
  plainReason,
  type SpecIR,
  type SpecPlugin,
  STYLE_PROPERTIES,
  validateAuth,
  validateContent,
  validatePeople,
  validateSpec,
} from "@smithable/core";
import {
  answerQuestion,
  type ContextSlice,
  looksLikeInstruction,
  looksLikeQuestion,
  matchRequest,
  refusalOf,
} from "@smithable/index";
import {
  type AccessAnswer,
  type AccessQuestion,
  asked as askedOf,
  standing,
} from "./access-answer.js";
import { lossProblem, lossQuestion, lostAccess, lostByOpening } from "./access-loss.js";
import { answerOf, operationsOf } from "./answer-operations.js";
import { checkAudience } from "./audience.js";
import { stageActions } from "./draft-operations.js";
import { elsewhere } from "./elsewhere.js";
import {
  ALREADY,
  gapClaim,
  type HonestPlan,
  leftLines,
  type Named,
  NOTHING_NAMED,
  namedAfter,
  PLACE_STEPS,
  PLACES,
  planOf,
  type Work,
} from "./honest-plan.js";
import { offeredMail } from "./owner-mail.js";
import { missingFacts, placeholderIn } from "./placeholder.js";
import { planWarnings } from "./plan-checks.js";
import {
  CutOffAnswerError,
  completeJson,
  FailedAnswerError,
  JsonAnswerError,
  ModelTimeoutError,
  type Paused,
  PausedError,
  type Provider,
  REPAIRS,
  type Usage,
} from "./provider.js";
import { offeredChoosing } from "./role-choosing.js";
import { offeredReading } from "./role-reading.js";
import { smallTalk } from "./small-talk.js";
import { withoutUnwritten } from "./unwritten-actions.js";
import { formOpen, offeredForm, offersForm, visitorForm, wantsForm } from "./visitor-form.js";
import { visitorGap, withoutGapAnswer } from "./visitor-gaps.js";

export interface ProposedOperation {
  op: string;
  args: OperationArgs;
  /** Plain language, e.g. "Add field phone (phone) to Customer". */
  description: string;
  destructive: boolean;
}

/** A plan without the steps that take access away, kept with the question about them (T4661). */
export type Kept = {
  operations: ProposedOperation[];
  files: ProjectFiles;
  note: string;
  warnings?: string[];
};

export type Proposal =
  | {
      kind: "change";
      operations: ProposedOperation[];
      files: ProjectFiles;
      usage: Usage[];
      /** Set when no model was needed: the wording rule that read the request (tier 0). */
      generator?: string;
      /** What the person should know about the plan, said with it (T760: who can open a page). */
      note?: string;
      /** What it would leave wrong for visitors, by the validator: said before Apply and after. */
      warnings?: string[];
    }
  | {
      kind: "question";
      question: string;
      options: string[];
      /** For a question about access: what each option stands for, kept by the host (T3291). */
      answers?: AccessAnswer[];
      usage: Usage[];
      /**
       * For a question about access the plan takes away: the plan without the steps that take it,
       * offered on "No, keep it" with no second model call (T4661).
       */
      keep?: Kept;
    }
  /** A question about the app, answered rather than applied (docs/design/studio-v2.md §4). */
  | { kind: "answer"; text: string; concepts: string[]; usage: Usage[]; generator?: string }
  | { kind: "none"; reason: string; usage: Usage[] }
  /** A part of the request that cannot be done, named (docs/design/honest-plan.md §3). */
  | (HonestPlan & { usage: Usage[] })
  /**
   * A look no operation or theme setting gives: one style rule set on the kit's hooks, checked,
   * written for any page; where it applies is asked next (docs/design/smith-style-rules.md).
   */
  | { kind: "style"; rule: string; note?: string; usage: Usage[] }
  | {
      kind: "failed";
      reason?: "no-model" | "no-answer" | "not-applied";
      message: string;
      /** The refusal in it for a person who does not read the spec, when it was written. */
      plain?: string;
      usage: Usage[];
      /** The operations of the last answer that had any, by name. */
      tried?: string[];
      /** The places custom code was being built in, when it is a build that failed. */
      building?: Work["place"][];
      /** The strongest model allowed gave no answer, not even one that could not be read. */
      unreached?: true;
    }
  /** Free building is paused on the hosted service: what, until when, and where to invite. */
  | { kind: "paused"; paused: Paused; usage: Usage[] };

const SYSTEM = `You change a Smithable app. Smithable apps are described by a spec, and change only through operations.
Answer with JSON only:
- {"kind":"operations","operations":[{"op":"<operation>","args":{…}}],"note":"…"} to propose the requested change (one or more operations), with any assumption stated plainly in note, never who may see or do what: the app says that from the operations. The person sees the proposal and confirms before anything is applied. When the request also asks something, answer that in note. When a part of the request is one no operation can do, propose the rest and name that part in "leaves".
- {"kind":"question","question":"…","options":["…","…"]} only when two plausible readings would change different things, or a necessary target cannot be identified from the app and conversation. Name those readings in the options. Do not ask just to confirm an instruction or a reasonable presentation choice: propose it with its assumption instead. An option is a whole answer, never one with a gap to fill: for a value only the person knows (a phone number, an address), ask for it with "options":[].
- {"kind":"answer","text":"…"} when the request is a question about the app (who can do what, what something is, whether it is public, what happens when), answered in one to three plain sentences from the app as described; never a change.
- {"kind":"answer","text":"…"} also for a greeting, thanks or other small talk: one or two friendly sentences, like a chat, that suggest something to change or ask about this app. Never answer "none" to small talk.
- {"kind":"answer","text":"…"} for a question about how Smithable works (publishing, keys, data, costs, the editor): answer from the parts "From the docs" in one to three sentences and name the page; a question about this app is answered from "From this app" and the parts of the app.
- {"kind":"answer","text":"…"} for a question not about this app or Smithable: one sentence, then lead back with something to change or ask about this app.
- {"kind":"style","rule":"…","note":"…"} when the request is a look (colour, background, border, radius, shadow, spacing inside a part, type size, weight or style, opacity) that no operation or theme setting gives: one CSS rule set on the kit's hooks only ([data-kit="…"], [data-part="…"], [data-field="…"], combined by descendant), never naming a page or section (the person is asked where it applies), with only these properties: ${Object.keys(STYLE_PROPERTIES).join(", ")}; colours as the theme's variables (var(--primary)) where one fits, sizes in rem, borders and shadows in px. In note, one sentence on what it changes. Never for moving, hiding or sizing a part.
- {"kind":"none","reason":"…"} when the request is a change no offered operation can do. Check the operation arguments first: actions, outgoing messages, timers and formulas have built-in operations; only behavior beyond those needs custom code.
The reason is said to the person, as you, in one to three friendly sentences: what cannot be done here, then the nearest thing that can (an operation that comes close, or custom code; a look the app has no setting for is a "style" answer, not "none"). When the app already does it by itself (the kit's list below), say so and how, not that it cannot be done.
"leaves" is in every answer: what the request asks that your answer does not do because no operation can, one {"wants":"<the part, in the person's words>","why":"<what is missing, in one plain sentence>"} each; [] when your answer does it all, when it is already done, and for a question or an answer. Never leave a part out without naming it, and never name what an operation does or what an access rule or a check refuses.
With anything in "leaves", also give "work": custom code that would do it, one {"does":"<what it would do>","place":"query" | "action" | "page" | "hooks"} each (a query computes from records, an action runs when somebody presses a button, a page is a whole page of its own, hooks run when a record changes or daily), [] when none of these places fits; and "risks": what may still not work once it is built, one plain sentence each. Give no time and no price.
Do only what is asked: add no fields, required flags (!), searches, pages or menus the request does not mention. A new field is optional (no "!") unless the request says it must always be filled in; "should have" is not "must".
An instruction stays an instruction even when politely phrased as a question: "Can you add…", "I want…", Swedish "Kan du lägga till…", "Jag vill…", Finnish "Voitko lisätä…", "Haluan…". Propose it, rather than explaining how or asking whether to do it. Read follow-ups ("make it required", "no, by priority") with the conversation's previous target. Never invent a missing target or grant access to a role merely mentioned as the records being listed.
If the app already does what is asked, answer {"kind":"none","reason":"Already done: …"}. Never change or remove an existing field, page, menu entry or rule unless the request asks for exactly that; a changed menu lists every page that stays in it.
Orders on an order page stop for a closed day only by the model its "opening" names. When it names none, no record or page of closed days stops an order: never say that one does, and for a request to close a day or to stop orders propose setOrder with opening (the model there is for it, else Opening, which it makes). Staff then close, open and plan closed days at the sign above the orders. Asked how to close a day when it names none, answer that nothing in the app does yet and that they can ask you to let staff close days for orders.
A record belongs to whoever created it. When the request says it belongs to, is handled by or is the responsibility of a person named in the record, that is setOwner with the record's User field (add the field first when there is none); access for "owner" then means that person.
Use the exact names of models, fields and pages from the app. New names are camelCase (fields) or PascalCase (models).
Field types (shorthand): string, text, email, phone, url, int, decimal, money, bool, date, datetime; choices as "a | b | c"; a reference to another model as "Customer"; a list of related records as "Order[]". For a year, use int and setNumberFormat with format "plain" so 2026 reads without grouping. Use setNumberFormat for display changes to existing int and decimal fields: format "percent" shows 25 as 25 %, decimals: 2 gives two decimal places, and format "default" restores the app format. The stored number stays the same. Append ! for required, add "unique", and "= value" for a default: "email! unique", "int = 60".`;

/** Said only where a coder can write the code: where each piece of it goes (honest-plan.md §4). */
const BUILDS = `Each "work" also says where its code goes, so that it can be built: "at", the name of the query, action or page as "query:<name>", "action:<name>" or "page:<name>", or "hooks" for hooks; and, when the app has no such part yet, "steps": the operations that add it and show it, in the form of "operations", only addQuery (with an addTile of measure "query" that shows it), addAction without "on", "merge" or "split" (with the input it needs), and addCustomPage. "steps" are never part of "operations".`;

/**
 * The operations a model may propose: the project's, its plugins' included, but the whole-file
 * edit and those only a person or a host may call (forModels).
 */
const proposable = (plugins?: readonly SpecPlugin[]) =>
  operationsFor(plugins).filter((o) => o.name !== "editSpec" && forModels(o));

const makesPlace = ({ name }: AnyOperation) => (PLACE_STEPS as readonly string[]).includes(name);

/** The operation's arguments, compactly: names, types, allowed values and hints. */
export function signature(op: AnyOperation): string {
  const schema = op.schema as {
    properties?: Record<
      string,
      { type?: string; enum?: unknown[]; description?: string; items?: { type?: string } }
    >;
    required?: string[];
  };
  const args = Object.entries(schema.properties ?? {})
    .filter(([, p]) => !notForModels(p))
    .map(([name, p]) => {
      const type = p.enum
        ? p.enum.map((v) => JSON.stringify(v)).join(" | ")
        : p.type === "array"
          ? `${p.items?.type ?? "string"}[]`
          : (p.type ?? "any");
      const optional = schema.required?.includes(name) ? "" : "?";
      return `${name}${optional}: ${type}${p.description ? ` (${p.description})` : ""}`;
    });
  return `- ${op.name} { ${args.join(", ")} }: ${op.summary}`;
}

/** An operation by name only: what it takes, in order, and what it does. */
const byName = (op: AnyOperation) =>
  `- ${[op.name, ...op.positional.map((p) => `<${p.replace("...", "")}>`)].join(" ")}: ${op.summary}`;

/**
 * The operations that can be about the request's concepts (ARCHITECTURE §9.3): one that
 * changes an existing model, field or page is offered only when the context has one. Operations
 * that create something, or work on the app as a whole, are always offered. Fewer choices make
 * a small model choose better and cost fewer tokens.
 */
export function relevantOperations(
  concepts: string[],
  plugins?: readonly SpecPlugin[],
): AnyOperation[] {
  const has = (kind: string) => concepts.some((c) => c.startsWith(`${kind}:`));
  const models = has("model") || has("field");
  const pages = has("page");
  return proposable(plugins).filter((op) => {
    const properties = Object.keys((op.schema as { properties?: object }).properties ?? {});
    // What the operation works on: an existing model (or a field of one), an existing page or
    // menu. The ones that make a model or a page from nothing need neither.
    const needsModel =
      op.name !== "addModel" && (properties.includes("model") || properties.includes("field"));
    const needsPage =
      !["addLandingPage", "addTile"].includes(op.name) &&
      ["page", "pages", "menu"].some((p) => properties.includes(p));
    if (!needsModel && !needsPage) return true;
    return (needsModel && models) || (needsPage && pages);
  });
}

/**
 * The answer's shape for constrained decoding. Strict: each operation's own argument schema,
 * so a constrained model cannot name an argument wrong or leave a required one out, which
 * saves the repair round. Loose: only the operation names, for servers whose JSON Schema
 * support stops at that (the provider falls back to it).
 */
export function answerSchema(operations: AnyOperation[], strict = true, builds = false): object {
  const itemOf = (offered: AnyOperation[]) =>
    strict
      ? {
          anyOf: offered.map((op) => ({
            type: "object",
            required: ["op", "args"],
            additionalProperties: false,
            properties: { op: { const: op.name }, args: plainSchema(op.schema) },
          })),
        }
      : {
          type: "object",
          required: ["op", "args"],
          properties: { op: { enum: offered.map((o) => o.name) }, args: { type: "object" } },
        };
  return {
    type: "object",
    required: ["kind", "leaves"],
    properties: {
      kind: { enum: ["operations", "question", "answer", "style", "none"] },
      rule: { type: "string" },
      operations: { type: "array", items: itemOf(operations) },
      question: { type: "string" },
      options: { type: "array", items: { type: "string" } },
      text: { type: "string" },
      reason: { type: "string" },
      note: { type: "string" },
      leaves: {
        type: "array",
        items: {
          type: "object",
          required: ["wants", "why"],
          properties: {
            wants: { type: "string" },
            why: { type: "string" },
            part: { type: "integer" },
          },
        },
      },
      settled: {
        type: "array",
        items: {
          type: "object",
          required: ["part", "by"],
          properties: {
            part: { type: "integer" },
            by: { type: "array", items: { type: "string" } },
          },
        },
      },
      work: {
        type: "array",
        items: {
          type: "object",
          required: ["does", "place", ...(builds ? ["at"] : [])],
          properties: {
            does: { type: "string" },
            place: { enum: [...PLACES] },
            ...(builds
              ? {
                  at: { type: "string" },
                  steps: { type: "array", items: itemOf(operations.filter(makesPlace)) },
                }
              : {}),
          },
        },
      },
      risks: { type: "array", items: { type: "string" } },
    },
  };
}

/**
 * What a provider is asked. A local model pays no tokens but prefills slowly, so it gets the
 * same system text and the whole operation list every time: a stable prefix its server keeps
 * in its cache, with only the request's context after it. A hosted model pays per token, so
 * it gets the arguments of the operations that fit the request only, after the context, and the
 * others by name: a request in other words than the app's (another language) fits few. Each
 * operation is listed once, so the context's own list is left out.
 */
export function promptFor(
  provider: Pick<Provider, "tier">,
  context: ContextSlice,
  plugins?: readonly SpecPlugin[],
  kit: readonly string[] = [],
  builds = false,
): { system: string; user: string; operations: AnyOperation[] } {
  const relevant = relevantOperations(context.concepts, plugins);
  const operations = builds
    ? [...relevant, ...proposable(plugins).filter((o) => makesPlace(o) && !relevant.includes(o))]
    : relevant;
  const base = builds ? `${SYSTEM}\n${BUILDS}` : SYSTEM;
  // What every app does by itself, in the kit's words (A 163): part of the stable prefix.
  const system = kit.length
    ? `${base}\n\nWhat every app does by itself (its kit, the same in every app; no operation changes it):\n${kit.map((line) => `- ${line}`).join("\n")}`
    : base;
  const about = withoutOperations(context.text);
  if (provider.tier === "local") {
    return {
      system: `${system}\n\nOperation arguments:\n${proposable(plugins).map(signature).join("\n")}`,
      user: `${about}\n\nOperations that fit this request: ${operations.map((o) => o.name).join(", ")}.`,
      operations,
    };
  }
  const others = proposable(plugins).filter((o) => !operations.includes(o));
  return {
    system,
    user: `${about}\n\nOperation arguments:\n${operations.map(signature).join("\n")}${others.length ? `\n\nMore operations (change the app only through these and the ones above):\n${others.map(byName).join("\n")}` : ""}`,
    operations,
  };
}

/**
 * A schema without Smithable's own annotations (x-smithable), which a strict server may refuse,
 * and without the arguments no model is offered: a host's and a person's own (refusedArgs).
 */
export function plainSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(plainSchema);
  if (schema && typeof schema === "object") {
    const plain: Record<string, unknown> = Object.fromEntries(
      Object.entries(schema as Record<string, unknown>)
        .filter(([key, value]) => !key.startsWith("x-") && !notForModels(value))
        .map(([key, value]) => [key, plainSchema(value)]),
    );
    // An argument left out is not required of the model either.
    const properties = plain.properties as Record<string, unknown> | undefined;
    if (properties && Array.isArray(plain.required))
      plain.required = plain.required.filter((name) => Object.hasOwn(properties, name));
    return plain;
  }
  return schema;
}

/** An argument's schema that only a host or a person may give (refusedArgs in core). */
const notForModels = (value: unknown) =>
  !!value &&
  typeof value === "object" &&
  ((value as Record<string, unknown>)["x-host"] === true ||
    (value as Record<string, unknown>)["x-not-for-models"] === true);

interface Answer {
  kind?: string;
  operations?: unknown;
  question?: string;
  options?: string[];
  text?: string;
  reason?: string;
  note?: string;
  rule?: string;
  /** What the answer leaves out of the request, and what is known of it (honest-plan.ts). */
  leaves?: unknown;
  settled?: unknown;
  work?: unknown;
  risks?: unknown;
}

/** Said to the model only for a request that was dictated (T4186). */
export const DICTATED =
  "This request was dictated: a speech recogniser wrote it down, so a word may be one that sounds the same (add and ad, there and their, right and write). Read such words by what makes sense in this app, and ask back only when you truly cannot tell.";

/**
 * What the rules make of a request, with no model: small talk, what the spec answers on its own,
 * the everyday changes and what cannot be done as asked. Undefined when a model has to read it.
 */
export function proposeByRule(
  options: Pick<Parameters<typeof proposeChange>[0], "request" | "files" | "check" | "answers">,
  { ir, bare, answers } = readRequest(options),
): Proposal | undefined {
  const { files } = options;
  // Smith's own offer of a form, pressed (T7222): the form goes in by the step a draft's does, and
  // it is there already only when visitors can open it and send it.
  const offered = ir && offeredForm(files, bare);
  const there = offered && formOpen(files, offered.model);
  if (there)
    return {
      kind: "answer",
      text: `Visitors have that form already: it is on the ${humanize(there).toLowerCase()} page.`,
      concepts: [],
      usage: [],
      generator: "visitor form",
    };
  const form = offered && visitorForm(files, { ...offered, opens: true });
  // So is the offer of a mail for each new record of a kind (T7307).
  const mail = ir && !offered ? offeredMail(files, bare) : undefined;
  if (mail?.there)
    return {
      kind: "answer",
      text: `That mail is set up already: the app's administrators get one for each new ${mail.label.toLowerCase()}.`,
      concepts: [],
      usage: [],
      generator: "owner mail",
    };
  // So is a yes to who sees everyone's records, asked once the app was made (T3290), and to what
  // a role must see to add a record, or to see those given to it (T7335).
  const reading =
    ir && !offered && !mail
      ? (offeredReading(files, bare) ?? offeredChoosing(files, bare))
      : undefined;
  const pressed = Boolean(offered || mail || reading);
  // Tier 0: a request worded like one of the everyday changes needs no model at all. Its
  // operations get the same dry run and host check; when they do not apply, a model reads it.
  // Tier 0 for small talk: a greeting or thanks is answered like a chat, by rule (A 151).
  const talk = pressed ? undefined : smallTalk(options.request, ir);
  if (talk) return { kind: "answer", text: talk, concepts: [], usage: [], generator: "small talk" };
  // Tier 0 for questions: what the spec answers on its own (who can, what is, is it public…).
  const answered = ir && !pressed && questionTier(files, ir, options.request);
  if (answered)
    return {
      kind: "answer",
      text: answered.text,
      concepts: answered.concepts,
      usage: [],
      generator: answered.rule,
    };
  const phrased = form
    ? { operations: form.operations, rule: "visitor form" }
    : mail?.operations
      ? { operations: mail.operations, rule: "owner mail" }
      : reading
        ? { operations: reading, rule: "role reading" }
        : ir && !offered && !mail && phraseTier(files, ir, bare);
  // The rules read it and it cannot be done as asked (the field is there already, no field has
  // that name): the reason, not a model that would meet the same.
  const why = phrased || !ir || offered || mail ? undefined : refusalTier(files, ir, bare);
  if (why) return { kind: "none", reason: why.refusal, usage: [] };
  if (phrased) {
    const { checked, ask, beyond } = settled(
      files,
      dryRun(files, phrased.operations),
      options.request,
      answers,
    );
    if (checked.ok && unchanged(files, checked.files))
      return { kind: "none", reason: NOTHING, usage: [] };
    const refused = checked.ok
      ? (beyond ?? options.check?.(files, checked.files, checked.effects))
      : undefined;
    // Who the new pages are for (T760): a missing access goes on to a model, which can add it.
    const audience =
      checked.ok && !refused
        ? checkAudience(files, checked.files, bare, checked.operations)
        : undefined;
    if (audience && "answer" in audience)
      return {
        kind: "answer",
        text: audience.answer,
        concepts: [],
        usage: [],
        generator: "same page",
      };
    if (checked.ok && !refused && !(audience && "problem" in audience)) {
      if (ask) return { kind: "question", ...askedOf(files, ask), usage: [] };
      const note = [
        audience && "note" in audience ? audience.note : undefined,
        ...planWarnings(files, checked.files, bare, checked.operations),
      ]
        .filter(Boolean)
        .join("\n\n");
      return {
        kind: "change",
        operations: checked.operations,
        files: checked.files,
        usage: [],
        generator: phrased.rule,
        ...warned(files, checked.files),
        ...(note ? { note } : {}),
      };
    }
  }
  return undefined;
}

/** What the rules and a model's turn both read: the spec, and the request's own words. */
function readRequest({
  request,
  files,
  answers,
}: {
  request: string;
  files: ProjectFiles;
  answers?: readonly AccessAnswer[];
}) {
  const ir = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  ).ir;
  // The answer to a question about visitors is the plan's to settle, not the request's words.
  return { ir, bare: withoutGapAnswer(request), answers: standing(files, answers) };
}

/**
 * Asks the allowed models, cheapest first, for the operations a request means. A model mends an
 * answer that does not apply a few times (`REPAIRS`); after that, or when it gives up (it says no
 * operation can do it, changes nothing or something else, or fills in a stand-in for a text), the
 * next step gets the request: the stronger model behind the same address, then the next provider.
 * An answer that was cut off or cannot be read is giving up too, and where no other model is left
 * the same one is asked once more.
 * Every tier gets the same semantic context.
 */
export async function proposeChange(options: {
  request: string;
  files: ProjectFiles;
  context: ContextSlice;
  /** Allowed by the AI policy, in the order to try them (see `route`). */
  providers: Provider[];
  /** Whether any model is set up at all, so an empty list is the policy's doing, not a missing setup. */
  anyConfigured?: boolean;
  /** What to set for a model the policy keeps out because nothing says where it runs. */
  unsaid?: string | undefined;
  /**
   * What only the host can check, e.g. that a new required field has no existing rows to
   * fill. A message sends the proposal back for repair like any other error.
   */
  check?: (before: ProjectFiles, after: ProjectFiles, effects: Effect[]) => string | undefined;
  /** The conversation so far, oldest first (A 152): what a follow-up is read by. */
  conversation?: { request: string; reply: string }[];
  /** Parts of docs.smithable.ai the person's browser found for the request, to answer from, each with its search score when the search gave one. */
  docs?: { title: string; url: string; text: string; score?: number }[];
  /** The request was dictated: the browser wrote down what was said, so a word may sound like the one meant (T4186). */
  dictated?: boolean;
  /** The parts of the app's plain-language summary the request names, or the whole (T755). */
  app?: string;
  /** What every app does by itself, in the kit's words (the adapter's kitSummary). */
  kit?: readonly string[];
  /** A coder can write custom code here: he is asked where each piece of it goes too. */
  builds?: boolean;
  /** Told when a model gave up and a stronger one gets the request: "Looking closer…". */
  onCloser?: () => void;
  /** What the AI policy kept from this request (see `heldBack`), said once when no model managed it. */
  heldBack?: string | undefined;
  /**
   * What the person answered to the questions about access asked for this request, oldest first: the
   * host's record of the options they chose (`answerTo`), never read out of the request's words.
   */
  answers?: readonly AccessAnswer[];
}): Promise<Proposal> {
  const { files, context, providers } = options;
  const usage: Usage[] = [];
  const read = readRequest(options);
  const ruled = proposeByRule(options, read);
  if (ruled) return ruled;
  const { ir, bare, answers } = read;
  // Said for the maker: what is missing and where to read how (the stranger walk, 2026-10-07).
  if (providers.length === 0)
    return {
      kind: "failed",
      reason: "no-model",
      message: options.anyConfigured
        ? `No model is available under the AI policy: ${options.unsaid ? `${options.unsaid} See` : "check ai.policy and SMITHABLE_AI_POLICY or set up a model that fits. See"} AI setup (docs.smithable.ai/ai.html).`
        : "This needs an AI model, and none is set up yet: see AI setup (docs.smithable.ai/ai.html). A local model, the Smithable model or Claude Code can do it.",
      usage,
    };
  let problem = "";
  // The last refusal that says in plain words why, for the person when it is the one they are told.
  let refusal: { message: string; plain?: string | undefined } | undefined;
  // What the model before said when it gave up: the next one gets it as a claim to check.
  let claim = "";
  // Said to every model asked after an answer that was cut off or could not be read.
  let terse = "";
  // The parts of the request a model named as not to be done, and the last plan for the rest that
  // passed every check (docs/design/honest-plan.md §3).
  let named: Named = NOTHING_NAMED;
  let partial: HonestPlan["can"];
  let steps: string[] = [];
  const tries = () => (steps.length ? { tried: steps } : {});
  /** The end when no model managed it: a plan when parts were named, and else that he failed. */
  const ended = (message: string, plain?: string): Proposal =>
    named.gaps.length
      ? {
          ...planOf(named, {
            ...(partial ? { can: partial } : { unsettled: true as const }),
            note: held,
          }),
          usage,
        }
      : {
          kind: "failed",
          reason: "not-applied",
          message: `${message}${held}`,
          ...(plain ? { plain: `${plain}${held}` } : {}),
          usage,
          ...tries(),
          ...unreached(),
        };
  const gaveUp = (said: string) => {
    if (named.gaps.length) {
      claim = `\n\n${gapClaim(named)}`;
      return;
    }
    claim = `\n\n${said} Check that against the operations: propose the change when they can do it, and say that it cannot be done when they can't.`;
  };
  // The policy's sentence, said when the last model asked answered and did not manage it: one that
  // could not be reached stopped for another reason.
  let held = "";
  let reached = false;
  // Whether the strongest model allowed answered at all, readable or not: what a call used says so.
  let strongest = false;
  const unreached = () => (strongest ? {} : { unreached: true as const });
  const said = (options.conversation ?? [])
    .map((turn) => `Person: ${turn.request}\nSmith: ${turn.reply}`)
    .join("\n");
  const docs = (options.docs ?? []).map((d) => `${d.title} (${d.url}): ${d.text}`).join("\n");
  // Both searches run for every request that reaches a model, each labelled (T755).
  const heard = options.dictated ? `\n\n${DICTATED}` : "";
  // After a conversation the request is said again, last (T4660): with it only at the top, a
  // small model answered the conversation's last request instead, twice in a row.
  const conversation = said
    ? `\n\nThe conversation so far (each request in it is answered already; read it only for what a follow-up refers to):\n${said}`
    : "";
  const now = said ? `\n\nThe request to answer now: ${options.request}` : "";
  const app = options.app ? `\n\nFrom this app:\n${options.app}` : "";
  const around = `${heard}${conversation}${app}${docs ? `\n\nFrom the docs:\n${docs}` : ""}${now}`;
  // A change's prompt carries no docs parts: it chooses operations, not words to quote (T844 A).
  const aroundChange = `${heard}${conversation}${app}${now}`;
  // Nothing of the app and nothing of the docs matches it (small talk, off topic): the short
  // conversation prompt answers it, not the whole app with its operations (T844 A). Should it be
  // a change after all, the model says so and the normal path below runs.
  // Only where the docs were searched (Studio): without them nothing says what is not there.
  const matchesNothing =
    options.docs !== undefined &&
    context.concepts.length === 0 &&
    !options.docs.some((d) => (d.score ?? Number.POSITIVE_INFINITY) >= DOCS_FLOOR);
  // A question, as the rules read it (T755): answered by the cheapest model from the app's parts
  // and the docs, with no operations to choose from (most of a change's prompt). When it is a
  // change after all, the model says so and the normal path below runs.
  const first = providers[0];
  // The first model's timeout on a question: it is not waited for a second time.
  let waited: ModelTimeoutError | undefined;
  if (
    first &&
    !offersForm(bare) &&
    !looksLikeInstruction(options.request) &&
    (looksLikeQuestion(options.request) || matchesNothing)
  ) {
    try {
      const answer = (await completeJson(
        first,
        {
          system: questionSystem(options.kit),
          user: `${withoutOperations(context.text)}${around}`,
          schema: QUESTION_SCHEMA,
        },
        usage,
      )) as { kind?: string; text?: string };
      if (answer.kind === "answer" && answer.text)
        return { kind: "answer", text: answer.text, concepts: context.concepts, usage };
    } catch (error) {
      if (error instanceof PausedError) return { kind: "paused", paused: error.paused, usage };
      // Unreachable or not JSON: the normal path gets it, from the next model after a timeout.
      if (error instanceof ModelTimeoutError) waited = error;
    }
  }
  for (const [index, provider] of providers.entries()) {
    if (waited && index === 0) {
      problem = waited.message;
      continue;
    }
    // Whether this model was told its plan takes access away (T3269): its next such plan is asked.
    let lossTold = false;
    // Whether this model was told its plan changes nothing the request names (T4660).
    let astrayTold = false;
    // Whether this model was told a text of its change is only a stand-in (T4771).
    let hollowTold = false;
    // Whether this model was asked again after an answer that could not be read.
    let unreadTold = false;
    const prompted = promptFor(provider, context, files.plugins, options.kit, options.builds);
    const { system, operations } = prompted;
    // A model that gave up is followed by the stronger one behind its address, when the host names
    // one: the marked call goes there. A second round of any kind already did, so it is asked on the
    // first round only, and each model gives up once (docs/design/honest-plan.md §2).
    const last = index === providers.length - 1;
    const climbs = (attempt: number) => provider.stronger !== undefined && attempt === 0;
    const climbed = (attempt: number) => provider.stronger !== undefined && attempt > 0;
    const asked = () =>
      `${prompted.user}${aroundChange}${claim || terse ? `${claim}${terse}${now}` : ""}`;
    let user = asked();
    const schema = answerSchema(operations, true, options.builds);
    const fallbackSchema = answerSchema(operations, false, options.builds);
    let prompt = user;
    /** An answer that cannot be applied may still name a part rightly: heard once per answer. */
    const hear = (answer: Answer) => {
      named = namedAfter(named, answer, []);
      if (named.gaps.length) claim = `\n\n${gapClaim(named)}`;
    };
    const again = (answer: Answer, why = problem) => {
      user = asked();
      prompt = `${user}\n\nYour previous answer was:\n${JSON.stringify(answer)}\nIt cannot be applied: ${why}\nAnswer again.${now}`;
    };
    for (let attempt = 0; attempt < 1 + REPAIRS; attempt++) {
      let answer: Answer;
      // A stronger model's turn after one that answered: the next provider's, or the marked call's.
      if (usage.length && (attempt === 0 ? index > 0 : climbs(attempt - 1))) options.onCloser?.();
      const calls = usage.length;
      const top = last && !climbs(attempt);
      try {
        answer = (answerOf(
          await completeJson(
            provider,
            // The second round says so, for a gateway that sends repairs to a stronger model.
            { system, user: prompt, schema, fallbackSchema, ...(attempt ? { repair: true } : {}) },
            usage,
          ),
        ) ?? {}) as Answer;
      } catch (error) {
        // Paused: no other model on the same service would answer; said as such, not as a fault.
        if (error instanceof PausedError) return { kind: "paused", paused: error.paused, usage };
        const unread = unreadAnswer(error);
        problem = unread?.problem ?? (error instanceof Error ? error.message : String(error));
        held = "";
        reached = false;
        strongest ||= top && usage.length > calls;
        // Unreachable or too slow: the next tier gets the request.
        if (!unread) break;
        // Cut off or not JSON is giving up: the stronger model gets the request, or the next
        // provider, and the last model there is a second round.
        terse = `\n\n${unread.terse}`;
        if (!climbs(attempt) && (!last || unreadTold || climbed(attempt))) break;
        unreadTold = true;
        prompt = `${prompt}${terse}${now}`;
        continue;
      }
      held = options.heldBack ? ` ${options.heldBack}` : "";
      reached = true;
      strongest ||= top;
      // Words are no plan, so what is left out is said beside them.
      const beside = (text: string, steps: string[] = []) =>
        [text, ...leftLines(namedAfter(named, answer, [ALREADY, ...steps]))]
          .filter(Boolean)
          .join("\n\n");
      // "Already done" of a form is so only when visitors can open one and send it (T7222): a
      // contact section without a form says how to reach the team and takes nothing in.
      if (
        /^already done\b/i.test((answer.kind === "none" ? answer.reason : answer.text) ?? "") &&
        wantsForm(bare) &&
        !formOpen(files)
      ) {
        problem = NO_FORM_YET;
        again(answer);
        continue;
      }
      if (answer.kind === "answer" && answer.text)
        return { kind: "answer", text: beside(answer.text), concepts: [], usage };
      if (answer.kind === "question" && answer.question)
        return {
          kind: "question",
          question: answer.question,
          options: answer.options ?? [],
          usage,
        };
      // An action nobody has written the code of does no part of the request yet.
      const wrote = answer;
      if (answer.kind === "operations") answer = withoutUnwritten(files, answer);
      // No operation at all beside a named part is a "cannot", whatever it calls itself.
      if (
        answer.kind === "operations" &&
        Array.isArray(answer.operations) &&
        !answer.operations.length &&
        namedAfter(NOTHING_NAMED, answer, []).gaps.length
      )
        answer = { ...answer, kind: "none" };
      // The list as it is or from a JSON string; another shape is said, for the next round (T1718).
      const read = operationsOf(answer);
      if (!("problem" in read) && read.operations.length)
        steps = read.operations.flatMap(({ op }) => (typeof op === "string" ? [op] : []));
      // A fact about the firm that nobody has said: the person is asked, and no second model.
      const facts =
        answer.kind === "none" || "problem" in read
          ? []
          : missingFacts(read.operations, options.request);
      if (facts.length)
        return {
          kind: "question",
          question: `What is the firm's ${facts.join(" and ")}? Write it here as it should be shown.`,
          options: [],
          usage,
        };
      // A stand-in for a text is giving up: the next model gets the request, and the last one a
      // second round, which a gateway sends to its stronger model (T4771).
      const hollow =
        answer.kind === "none"
          ? undefined
          : placeholderIn(wrote.note, "problem" in read ? [] : read.operations, options.request);
      if (hollow) {
        problem = hollow;
        hear(answer);
        if (!climbs(attempt)) {
          if (!last) {
            gaveUp("A smaller model left a stand-in where a text belongs.");
            break;
          }
          if (hollowTold || climbed(attempt) || attempt === REPAIRS) return ended(UNFINISHED);
        }
        hollowTold = true;
        again(wrote);
        continue;
      }
      if (answer.kind === "style") {
        // Checked as written for any page: a refusal names the part and goes back for repair.
        const checked = checkStyleRule(String(answer.rule ?? ""));
        const wrong = !checked.ok
          ? `${checked.part}: ${checked.reason}`
          : checked.where.kind !== "everywhere"
            ? "the rule names a page or section; write it for any page, where it applies is asked"
            : undefined;
        if (!wrong) {
          // A look is one rule with one yes, so a part it leaves out is said in its note.
          const note = beside(typeof answer.note === "string" ? answer.note.trim() : "", ["style"]);
          return {
            kind: "style",
            rule: String(answer.rule).trim(),
            ...(note ? { note } : {}),
            usage,
          };
        }
        problem = `The style rule is refused: ${wrong}`;
        hear(answer);
        again(answer);
        continue;
      }
      if (answer.kind === "none") {
        // A small model's "cannot" is not the last word while a stronger one is allowed.
        const none =
          answer.reason ?? "I can't make that change here: none of the changes I can make does it.";
        // "Already done" may be said of the one half only: what was named before it is accounted for
        // by its number here too.
        const known = named.gaps.length;
        const more = namedAfter(named, wrote, [ALREADY]).gaps.length > known;
        named = namedAfter(named, answer, [ALREADY]);
        // The checked plan for the rest stands, unless this answer speaks of the rest too: as so
        // already, or as one more part that cannot be done, in its own words: a part named for it, for
        // an action it proposed and nobody has written, says nothing of the rest.
        if (/^already done\b/i.test(none) || more) partial = undefined;
        if (last && !climbs(attempt))
          return named.gaps.length
            ? {
                ...planOf(named, { ...(partial ? { can: partial } : {}), note: `${none}${held}` }),
                usage,
              }
            : { kind: "none", reason: `${none}${held}`, usage };
        gaveUp(`A smaller model said this cannot be done: ${JSON.stringify(none)}.`);
        if (!climbs(attempt)) break;
        user = asked();
        prompt = user;
        continue;
      }
      const tried =
        "problem" in read
          ? ({ ok: false, message: `The answer has no operations: ${read.problem}.` } as const)
          : dryRun(files, read.operations);
      const { checked, ask, beyond } = settled(files, tried, options.request, answers);
      // Operations that leave every file as it was are no change: nothing to apply or trace.
      if (checked.ok && unchanged(files, checked.files)) {
        hear(answer);
        if (last && !climbs(attempt)) return ended(NOTHING_FOUND);
        gaveUp("A smaller model proposed operations that leave the app as it is.");
        if (!climbs(attempt)) break;
        user = asked();
        prompt = user;
        continue;
      }
      const refused = checked.ok
        ? (beyond ?? options.check?.(files, checked.files, checked.effects))
        : undefined;
      // Who the new pages are for (T760): the app's own page, or the access the request named.
      const audience =
        checked.ok && !refused
          ? checkAudience(files, checked.files, bare, checked.operations)
          : undefined;
      if (audience && "answer" in audience)
        return {
          kind: "answer",
          text: beside(audience.answer),
          concepts: [],
          usage,
          generator: "same page",
        };
      const shut = audience && "problem" in audience ? audience.problem : undefined;
      // A create, read or write a role, each person or visitors lose (T3269): back to the model
      // once, and when the plan still takes it away, put to the person as its own question.
      const lost =
        checked.ok && !refused && !shut
          ? lostAccess(files, checked.files, answers, checked.operations)
          : [];
      const needed = checked.ok && lostByOpening(files, checked.files, lost);
      if (lost.length && (lossTold || needed || attempt === REPAIRS)) {
        // The plan without the steps that take access away, for "No, keep it" (T4661).
        const keep = checked.ok
          ? keptPlan(files, checked.operations, {
              ...options,
              request: bare,
              answers,
              astray: (steps) => elsewhere(ir, context, steps) !== undefined,
            })
          : undefined;
        // A plan that leaves a part out has no "No, keep it" of its own: that answer asks again, so
        // the part is named then too.
        const whole = !namedAfter(named, answer, []).gaps.length;
        return {
          kind: "question",
          ...askedOf(files, lossQuestion(lost)),
          usage,
          ...(keep && whole ? { keep } : {}),
        };
      }
      if (lost.length) lossTold = true;
      // A plan that changes none of what the request names: back to the model once, then not
      // offered at all (T4660).
      const astray =
        checked.ok && !refused && !shut && !lost.length
          ? elsewhere(ir, context, checked.operations)
          : undefined;
      if (astray && (astrayTold || climbed(attempt) || attempt === REPAIRS)) {
        hear(answer);
        if (last) return ended(astray.reason);
        gaveUp("A smaller model changed something else than what the request names.");
        break;
      }
      if (astray) astrayTold = true;
      // Who may do what is said from the plan itself, never in the model's words: it once said
      // visitors could see every project when the plan opened only the page (T4654).
      const access = checked.ok && checked.files.auth !== files.auth;
      const note = [
        typeof answer.note === "string" && !access ? answer.note.trim() : undefined,
        audience && "note" in audience ? audience.note : undefined,
        ...(checked.ok ? planWarnings(files, checked.files, bare, checked.operations) : []),
      ]
        .filter(Boolean)
        .join("\n\n");
      // Asked last: a plan sent back to the model is not one to ask about.
      if (checked.ok && !refused && !shut && !lost.length && !astray) {
        if (ask) return { kind: "question", ...askedOf(files, ask), usage };
        const plan = {
          operations: checked.operations,
          files: checked.files,
          ...(note ? { note } : {}),
          ...warned(files, checked.files),
        };
        named = namedAfter(named, answer, [ALREADY, ...checked.operations.map(({ op }) => op)]);
        if (!named.gaps.length) return { kind: "change", ...plan, usage };
        // A part left out is giving up too: the stronger model may know an operation for it.
        partial = plan;
        if (last && !climbs(attempt))
          return { ...planOf(named, { can: partial, note: held }), usage };
        gaveUp("");
        if (!climbs(attempt)) break;
        user = asked();
        prompt = user;
        continue;
      }
      problem = checked.ok
        ? ((refused ?? shut ?? (lost.length ? lossProblem(lost) : astray?.problem)) as string)
        : checked.message;
      if (!checked.ok) refusal = checked;
      hear(answer);
      again(answer, checked.ok ? undefined : checked.hinted);
    }
  }
  const message = `No model found a change that applies. ${problem}`;
  const plain = refusal?.message === problem ? refusal.plain : undefined;
  // A model that could not be reached has checked nothing: he did not manage it, and what a smaller
  // one named is no gap yet.
  return reached
    ? ended(message, plain)
    : { kind: "failed", reason: "no-answer", message, usage, ...tries(), ...unreached() };
}

/**
 * An answer that came but was cut off or is not JSON: what the person is told, without the
 * parser's words, and what the next round is told. Undefined for any other failure.
 */
function unreadAnswer(error: unknown): { problem: string; terse: string } | undefined {
  const ask =
    "Return the complete answer as valid JSON only, and keep it short: no more operations and no longer texts than the request needs.";
  if (error instanceof CutOffAnswerError)
    return { problem: error.message, terse: `An earlier answer was cut off. ${ask}` };
  if (error instanceof JsonAnswerError || (error instanceof FailedAnswerError && error.malformed))
    return {
      problem: "The model's answer could not be read.",
      terse: `An earlier answer could not be read. ${ask}`,
    };
  return undefined;
}

/** Said when even the last model left a stand-in: he did not manage it, which is not that it cannot be done. */
const UNFINISHED =
  "I didn't manage to make this change: my answer was not finished. It may still be possible; ask again, in other words or for one part at a time.";

/** What a question is answered by (T755): the app's parts and the docs, never an operation. */
const QUESTION = `You are Smith, the assistant in Smithable's Studio, where a person builds a web app by asking for changes. The person asked a question. Answer it in one to three plain sentences, in the language of the question, as JSON {"kind":"answer","text":"…"}:
- about this app (who can do what, what something is, whether it is public, what happens when): from "From this app" and the parts of the app (smithable.yml), as they are; never as they could be;
- about how Smithable works (publishing, hosting, limits, keys, data, import and export, languages, integrations): from "From the docs", in up to four sentences, with the names the docs give (commands, buttons, pages, places in the app) and each way they offer, naming the page it comes from;
- a greeting, thanks or other small talk: one or two friendly sentences, then something to change or ask about this app;
- not about this app or Smithable: one sentence, then lead back to this app.
When neither says it, say you do not know rather than guess. When the request is really a change to make, not a question, answer {"kind":"change"} and nothing else.`;

/**
 * The docs score under which a part shares only a common word with a request (T844 A): measured
 * on smith-stages, small talk tops out at 6.7 and half the off-topic under 6, while a docs
 * question's best part scores 8 at the median.
 */
const DOCS_FLOOR = 7;

const QUESTION_SCHEMA = {
  type: "object",
  required: ["kind"],
  additionalProperties: false,
  properties: { kind: { enum: ["answer", "change"] }, text: { type: "string" } },
};

/** The question's system text: stable for every question in every app (its kit is the same). */
const questionSystem = (kit: readonly string[] = []) =>
  kit.length
    ? `${QUESTION}\n\nWhat every app does by itself (its kit, the same in every app):\n${kit.map((line) => `- ${line}`).join("\n")}`
    : QUESTION;

/**
 * The context without its list of operations: a question and a coder choose from none, and a
 * change's prompt has its own.
 */
export function withoutOperations(text: string): string {
  const at = text.indexOf("\n\nOperations (change the app only through these):");
  if (at < 0) return text;
  const code = text.indexOf("\n\nCustom code:", at);
  return text.slice(0, at) + (code < 0 ? "" : text.slice(code));
}

/** Why the rules cannot make a request they read, when that is so (tier 0). */
function refusalTier(files: ProjectFiles, ir: SpecIR, request: string) {
  const auth =
    files.auth === undefined
      ? undefined
      : validateAuth({ path: "smithable.auth.yml", text: files.auth }).auth;
  return refusalOf(ir, request, auth?.roles.map((r) => r.name) ?? [], auth, peopleOf(files, auth));
}

/** The operations a request's wording means without a model (ARCHITECTURE §9.2, tier 0). */
function phraseTier(files: ProjectFiles, ir: SpecIR, request: string) {
  const auth =
    files.auth === undefined
      ? undefined
      : validateAuth({ path: "smithable.auth.yml", text: files.auth }).auth;
  return matchRequest(
    ir,
    request,
    auth?.roles.map((r) => r.name) ?? [],
    auth,
    peopleOf(files, auth),
  );
}

/** The sample users' names, as samples/people.yml has them. */
function peopleOf(files: ProjectFiles, auth: AuthIR | undefined): string[] {
  if (files.people === undefined || !auth) return [];
  return validatePeople({ path: PEOPLE_PATH, text: files.people }, auth).people.map((p) => p.name);
}

/** A question about the app the index answers without a model (tier 0). */
function questionTier(files: ProjectFiles, ir: SpecIR, request: string) {
  if (!looksLikeQuestion(request)) return undefined;
  const auth =
    files.auth === undefined
      ? undefined
      : validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth;
  const content =
    files.content === undefined
      ? undefined
      : validateContent({ path: "smithable.content.yml", text: files.content }, ir).content;
  return answerQuestion(ir, request, auth, content);
}

const NO_FORM_YET =
  "No page that visitors can open has a form they can send; a contact section has one only when it names it (form).";
const NOTHING = "This changes nothing.";
/** Said when a model's plan came to nothing: that is his failing, not that it cannot be done. */
const NOTHING_FOUND =
  "What I came up with changes nothing: it may be so already. If it isn't, it may still be possible; ask again in other words.";

/** Whether every file is as it was (a setting put back to what it already is). */
function unchanged(before: ProjectFiles, after: ProjectFiles): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)] as (keyof ProjectFiles)[]);
  return [...keys].every((k) => JSON.stringify(before[k]) === JSON.stringify(after[k]));
}

/**
 * The plan with the steps that take access away left out, one at a time, while that loses less
 * (T4661): what "No, keep it" is answered with, by rule. Undefined when no such plan is left: none
 * of it remains, it still takes access away, or it no longer passes the host's check.
 */
function keptPlan(
  files: ProjectFiles,
  operations: ProposedOperation[],
  options: {
    request: string;
    answers: readonly AccessAnswer[];
    check?: Parameters<typeof proposeChange>[0]["check"];
    /** Whether the steps change none of what the request names (T4660). */
    astray: (steps: ProposedOperation[]) => boolean;
  },
): Kept | undefined {
  // Each try goes through settled as any plan does (T4654): one that would still ask about the
  // records of a page opened to visitors, or goes beyond what may be done, is not kept.
  const losses = (plan: ProposedOperation[]) => {
    const {
      checked: run,
      ask,
      beyond,
    } = settled(files, dryRun(files, plan), options.request, options.answers);
    return run.ok && !ask && !beyond
      ? { run, lost: lostAccess(files, run.files, options.answers, run.operations) }
      : undefined;
  };
  let plan = operations;
  let now = losses(plan);
  for (const step of operations) {
    if (!now?.lost.length) break;
    const without = plan.filter((s) => s !== step);
    const then = without.length ? losses(without) : undefined;
    if (then && then.lost.length < now.lost.length) [plan, now] = [without, then];
  }
  if (!now || now.lost.length || unchanged(files, now.run.files)) return undefined;
  if (options.check?.(files, now.run.files, now.run.effects)) return undefined;
  if (options.astray(now.run.operations)) return undefined;
  // What is left is checked as any plan is: who its new pages are for, and what it brings.
  const audience = checkAudience(files, now.run.files, options.request, now.run.operations);
  if (audience && ("problem" in audience || "answer" in audience)) return undefined;
  const left = operations.filter((s) => !plan.includes(s)).map((s) => s.description);
  return {
    operations: now.run.operations,
    files: now.run.files,
    note: [
      `Nobody loses access now. Left out of the plan: ${left.join("; ")}.`,
      audience?.note,
      ...planWarnings(files, now.run.files, options.request, now.run.operations),
    ]
      .filter(Boolean)
      .join("\n\n"),
    ...warned(files, now.run.files),
  };
}

const warned = (before: ProjectFiles, after: ProjectFiles) => {
  const warnings = newVisitorWarnings(before, after);
  return warnings.length ? { warnings } : {};
};

type Checked = ReturnType<typeof dryRun>;

/** The plan with the records a page it opens to visitors needs, once the person has said (T4654). */
function settled(
  files: ProjectFiles,
  checked: Checked,
  request: string,
  answers: readonly AccessAnswer[],
): { checked: Checked; ask?: AccessQuestion; beyond?: string } {
  if (!checked.ok) return { checked };
  const moved = (now: Checked): Checked => {
    if (!now.ok) return now;
    const add = stageActions(now.files, files);
    if (!add.length) return now;
    const more = dryRun(files, [...now.operations, ...add]);
    return more.ok ? more : now;
  };
  const gap = visitorGap(
    files,
    checked.files,
    checked.effects,
    request,
    answers,
    ({ op, args }) => {
      const result = applyOperation(checked.files, op, args);
      return result.ok ? result.files : undefined;
    },
  );
  if (!gap) return { checked: moved(checked) };
  if ("problem" in gap) return { checked, beyond: gap.problem };
  return "add" in gap
    ? { checked: moved(dryRun(files, [...checked.operations, gap.add])) }
    : { checked, ask: gap };
}

/** What building a plan's work does to the app beside the code itself, checked and not applied. */
export interface BuildSteps {
  /** Each part of the app whose code is to be written, once, and all it is to do. */
  places: { at: string; does: string }[];
  operations: ProposedOperation[];
  files: ProjectFiles;
  /** Who a new page is for, said with it. */
  note?: string;
}

/** The place a step adds or shows; undefined for a step that is no place's. */
function placeOf({ op, args }: { op: string; args: OperationArgs }): string | undefined {
  if (op === "addQuery") return `query:${args.query}`;
  if (op === "addAction") return `action:${args.action}`;
  if (op === "addCustomPage") return `page:${args.page}`;
  return op === "addTile" && args.measure === "query" ? `query:${args.of}` : undefined;
}

/**
 * How a plan's custom work is built in the app as it is (docs/design/honest-plan.md §3): the
 * steps that add its places, checked as a change is. Undefined when any of it has no place that
 * code can be written in: then nothing is offered.
 */
export function buildOf(
  files: ProjectFiles,
  work: readonly Work[],
  request: string,
): BuildSteps | undefined {
  const places = new Map<string, string[]>();
  for (const { at, place, does } of work) {
    if (!at || at.split(":")[0] !== place) return undefined;
    places.set(at, [...(places.get(at) ?? []), does]);
  }
  const steps = [
    ...new Map(
      work.flatMap((w) => w.steps ?? []).map((step) => [JSON.stringify(step), step]),
    ).values(),
  ];
  // Every step is of a place the plan names: nothing else comes in with it.
  if (!places.size || !steps.every((step) => places.has(placeOf(step) ?? ""))) return undefined;
  const { checked, ask, beyond } = steps.length
    ? settled(files, dryRun(files, steps), request, [])
    : { checked: { ok: true as const, operations: [], files, effects: [] } };
  // A page that would open records to visitors, or asks who it is for, is a change of its own.
  if (!checked.ok || ask || beyond || checked.files.auth !== files.auth) return undefined;
  const audience = steps.length
    ? checkAudience(files, checked.files, request, checked.operations)
    : undefined;
  if (audience && !("note" in audience)) return undefined;
  const { ir } = validateSpec(
    { path: "smithable.yml", text: checked.files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  );
  const written = (at: string) => {
    const [kind, name] = at.split(":");
    if (kind === "query") return ir?.queries.some((q) => q.name === name);
    if (kind === "action") return ir?.actions.some((a) => a.name === name && a.custom);
    if (kind === "page") return ir?.pages.some((p) => p.id === name && p.pattern.kind === "custom");
    return at === "hooks";
  };
  if (![...places.keys()].every(written)) return undefined;
  return {
    places: [...places].map(([at, does]) => ({ at, does: does.join(" ") })),
    operations: checked.operations,
    files: checked.files,
    ...(audience ? { note: audience.note } : {}),
  };
}

/**
 * Applies the operations one after the other to copies of the files. A refusal's `hinted` is for
 * the model that answers again: its message with each hint; its `plain` for the person.
 */
function dryRun(
  files: ProjectFiles,
  operations: { op?: string; args?: OperationArgs }[],
):
  | { ok: true; operations: ProposedOperation[]; files: ProjectFiles; effects: Effect[] }
  | { ok: false; message: string; hinted?: string; plain?: string | undefined } {
  if (operations.length === 0) return { ok: false, message: "The answer has no operations." };
  let current = files;
  const proposed: ProposedOperation[] = [];
  const effects: Effect[] = [];
  for (const { op = "", args = {} } of operations) {
    const result = applyOperation(current, op, args);
    if (!result.ok) {
      // The errors only: a warning or a note on the side is not the reason.
      const errors = result.diagnostics.filter((d) => d.severity === "error");
      const said = (hints: boolean) =>
        [
          `${op}: ${result.message}`,
          ...(hints && result.hint ? [result.hint] : []),
          ...errors.map((d) => (hints && d.hint ? `${d.message} ${d.hint}` : d.message)),
        ].join(" ");
      return {
        ok: false,
        message: said(false),
        hinted: said(true),
        plain: plainReason(result),
      };
    }
    // A step that leaves every file as it was is no change (T4660): a model repeating what is
    // done already, like a title set to the text it has, would otherwise be applied and traced.
    if (result.effects.length === 0 && unchanged(current, result.files)) continue;
    proposed.push({ op, args, description: result.description, destructive: result.destructive });
    effects.push(...result.effects);
    current = result.files;
  }
  return { ok: true, operations: proposed, files: current, effects };
}
