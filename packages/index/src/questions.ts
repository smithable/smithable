// Questions about the app that the spec answers on its own (docs/design/studio-v2.md §4): who
// may do what, what a thing is, whether something is public, where a field is used, and what
// happens when a record is removed. The shapes are few and plain; anything else is for a model.
import {
  type Allowed,
  type AuthIR,
  article,
  type ContentIR,
  emptyContent,
  type FieldIR,
  humanize,
  listed,
  type ModelIR,
  modelAccess,
  type PageIR,
  pageAccess,
  pageModel,
  readingRoles,
  type SpecIR,
} from "@smithable/core";
import {
  dropArticles,
  fieldAnywhere,
  fieldFor,
  modelByVerb,
  modelFor,
  normalize,
  pageFor,
  verbOf,
} from "./phrases.js";
import { conditionWords, who, wordsFor } from "./summary.js";

export interface Answer {
  text: string;
  /** The concepts the answer is about, e.g. "model:Order", for linking to their sentences. */
  concepts: string[];
  /** The question shape that answered, e.g. "who-can". */
  rule: string;
}

/**
 * Whether a request is a question about the app rather than a change to it. One that says
 * something before it asks ("Our phone number is 040 123. Can people see the prices?") gives
 * something to set too, so it is not only a question (T7333).
 */
export function looksLikeQuestion(request: string): boolean {
  // A full stop after a short word may be an abbreviation's ("e.g. Anna's"), so there a capital
  // must follow.
  const sentences = request
    .trim()
    .split(/(?<=[.!?])\s+(?=\p{Lu})|(?<=[\p{L}\p{N}]{3}[.!?])\s+|\n+/u)
    .flatMap(givenFirst);
  return sentences.some(asks) && !sentences.some((s) => !asks(s) && says(s));
}

/** "Our number is 040 123, can people see it?" gives its value before the comma: two parts. */
function givenFirst(sentence: string): string[] {
  const comma = sentence.indexOf(",");
  const given = sentence.slice(0, Math.max(comma, 0));
  return /^(?:our|my|we)\b/i.test(given) && /\d/.test(given)
    ? [given, sentence.slice(comma + 1)]
    : [sentence];
}

/** A greeting, a thanks or an "OK." before the question says nothing to set; two words may. */
const says = (sentence: string) =>
  /\d/.test(sentence) ||
  (!/^\W*(?:hi|hello|hey|thanks?|ok(?:ay)?|great|nice|perfect|please|good (?:morning|day|afternoon|evening))\b(?:\W+\w+){0,2}\W*$/i.test(
    sentence,
  ) &&
    sentence.trim().split(/\s+/).length > 1);

function asks(sentence: string): boolean {
  const text = sentence.trim().toLowerCase();
  return (
    text.endsWith("?") ||
    /^(?:who|what|whats|which|where|when|why|how|is|are|does|do|can|could|will|would|should)\b/.test(
      text,
    )
  );
}

const VERB_WORDS = { read: "see", create: "add", write: "change", delete: "delete" } as const;

/** Who reads a model's records, those who read them with the record they belong to included. */
const readRule = (model: ModelIR, ir: SpecIR, auth: AuthIR): Allowed => ({
  ...modelAccess(model, auth).read,
  roles: readingRoles(model, ir.models, auth),
});

/**
 * The answer to a question the spec can give, or undefined when a model should read it. The
 * question is matched on its wording; names resolve like the everyday changes' do.
 */
export function answerQuestion(
  ir: SpecIR,
  request: string,
  auth?: AuthIR,
  content: ContentIR = emptyContent(),
): Answer | undefined {
  const text = normalize(request).replace(/\?$/, "").trim();
  const w = wordsFor(ir, content);
  const plural = (m: ModelIR) => w.pluralLabel(m).toLowerCase();
  const the = (m: ModelIR) => w.label(m).toLowerCase();
  // "Anyone can see items, without signing in."; with a where, who sees the rest.
  const sentence = (rule: Allowed, does: string) =>
    rule.public
      ? rule.where
        ? `Anyone can ${does} where ${conditionWords(rule.where)}, without signing in; the rest, ${who([...rule.roles, ...(rule.owner ? ["owner"] : [])]).toLowerCase()}.`
        : `Anyone can ${does}, without signing in.`
      : rule.roles.length || rule.owner
        ? `${capitalize(who([...rule.roles, ...(rule.owner ? ["owner"] : [])]))} can ${does}.`
        : `Nobody can ${does}.`;

  // "who can delete orders", "who may see customers", "who is allowed to add sessions"
  let m = /^who (?:can|may|is allowed to|is able to|are allowed to) (\w+) (.+)$/.exec(text);
  if (m && auth) {
    const verb = verbOf(m[1] as string);
    const model = modelFor(ir, m[2] as string);
    const page = !model ? pageFor(ir, m[2] as string) : undefined;
    if (verb && model) {
      const rule = verb === "read" ? readRule(model, ir, auth) : modelAccess(model, auth)[verb];
      return {
        text: sentence(rule, `${VERB_WORDS[verb]} ${plural(model)}`),
        concepts: [`model:${model.name}`],
        rule: "who-can",
      };
    }
    if (page && (verb === "read" || /^(?:open|use|visit|access)$/.test(m[1] as string))) {
      const rule = pageAccess(page, auth);
      return {
        text: sentence(rule, `open the ${humanize(page.id).toLowerCase()} page`),
        concepts: [`page:${page.id}`],
        rule: "who-can",
      };
    }
    // "who can book a class?": the app's own verb for adding a record of its model.
    if (!verb) {
      const made = modelByVerb(ir, m[1] as string);
      if (made) {
        const rule = modelAccess(made, auth).create;
        return {
          text: sentence(rule, `${m[1]} ${m[2]} (adding ${article(the(made))})`),
          concepts: [`model:${made.name}`],
          rule: "who-can",
        };
      }
    }
    if (verb && !model && !page) return undefined;
  }

  // "is the schedule public", "is the schedule page public", "are sessions public",
  // "can visitors see sessions", "can anyone read posts"
  m =
    /^(?:is|are) (.+?) (?:public|open to (?:anyone|everyone|visitors)|visible (?:to|for) (?:anyone|everyone|visitors))$/.exec(
      text,
    ) ?? /^can (?:visitors|anyone|everyone|the public) (?:see|read|view|open|use) (.+)$/.exec(text);
  if (m && auth) {
    const model = modelFor(ir, m[1] as string);
    const page = !model ? pageFor(ir, m[1] as string) : undefined;
    if (model) {
      const rule = readRule(model, ir, auth);
      const create = modelAccess(model, auth).create.public;
      return {
        text: rule.public
          ? `Yes: anyone can see ${plural(model)}${
              rule.where ? ` where ${conditionWords(rule.where)}` : ""
            } without signing in${create ? `, and add them` : ""}.`
          : `No: ${plural(model)} need sign-in; ${who([...rule.roles, ...(rule.owner ? ["owner"] : [])]).toLowerCase()} can see them.`,
        concepts: [`model:${model.name}`],
        rule: "is-public",
      };
    }
    if (page) {
      const rule = pageAccess(page, auth);
      return {
        text: rule.public
          ? `Yes: the ${humanize(page.id).toLowerCase()} page opens without signing in.`
          : `No: the ${humanize(page.id).toLowerCase()} page needs sign-in (${who(rule.roles).toLowerCase()}).`,
        concepts: [`page:${page.id}`],
        rule: "is-public",
      };
    }
    return undefined;
  }

  // "what is a customer", "what are orders", "what is the schedule page", "what is a credit limit"
  m = /^what (?:is|are|does) (.+?)(?: (?:mean|for|do))?$/.exec(text);
  if (m) {
    const phrase = m[1] as string;
    const model = modelFor(ir, phrase);
    if (model)
      return { text: describeModel(model, w), concepts: [`model:${model.name}`], rule: "what-is" };
    const page = pageFor(ir, phrase);
    if (page)
      return { text: describePage(page, ir, w), concepts: [`page:${page.id}`], rule: "what-is" };
    const found = fieldAnywhere(ir, phrase) ?? fieldOfModel(ir, phrase);
    if (found) {
      const { model: owner, field } = found;
      // The field's notes as its list line gives them: "a phone (a phone number, required)".
      const item = w.item(owner, field);
      const open = item.endsWith(")") ? item.lastIndexOf("(") : -1;
      const notes = open === -1 ? undefined : item.slice(open + 1, -1);
      const calculated = field.formula ? `calculated as ${w.words(owner, field.formula)}` : "";
      const what = [notes, calculated].filter(Boolean).join(", ");
      return {
        text: `The ${w.fieldLabel(owner, field)} of ${article(the(owner))} is ${what || "a field of its own"}.`,
        concepts: [`model:${owner.name}`],
        rule: "what-is",
      };
    }
    return undefined;
  }

  // "where is the email used", "where is credit limit used", "which pages show customers"
  m =
    /^where (?:is|are) (.+?) (?:used|shown|displayed)$/.exec(text) ??
    /^(?:which|what) pages? (?:shows?|lists?|uses?) (.+)$/.exec(text);
  if (m) {
    const phrase = m[1] as string;
    const model = modelFor(ir, phrase);
    if (model) {
      const pages = ir.pages.filter(
        (p) =>
          pageModel(p) === model.name ||
          (p.pattern.kind === "landing" && p.pattern.sections.some((s) => s.model === model.name)),
      );
      const refs = ir.models.filter(
        (o) =>
          o !== model &&
          o.fields.some(
            (f) => f.type.kind === "relation" && f.type.model === model.name && !f.type.many,
          ),
      );
      const parts = [
        pages.length
          ? `on the ${listed(pages.map((p) => humanize(p.id).toLowerCase()))} ${pages.length === 1 ? "page" : "pages"}`
          : "",
        refs.length
          ? `by ${listed(refs.map((r) => plural(r)))}, which refer to ${article(the(model))}`
          : "",
      ].filter(Boolean);
      return {
        text: parts.length
          ? `${w.pluralLabel(model)} are shown ${parts.join(", and used ")}.`
          : `${w.pluralLabel(model)} are not shown on any page.`,
        concepts: [`model:${model.name}`, ...pages.map((p) => `page:${p.id}`)],
        rule: "where-used",
      };
    }
    const found = fieldAnywhere(ir, phrase) ?? fieldOfModel(ir, phrase);
    if (found) {
      const { model: owner, field } = found;
      const formulas = owner.fields.filter(
        (f) => f.formula && JSON.stringify(f.formula).includes(`"${field.name}"`),
      );
      const tiles = ir.pages.flatMap((p) =>
        p.pattern.kind === "dashboard"
          ? p.pattern.items
              .filter(
                (i) =>
                  i.field === field.name ||
                  i.by === field.name ||
                  (i.where && field.name in i.where),
              )
              .map(() => p)
          : [],
      );
      const parts = [
        `in the ${the(owner)} form and list`,
        ...(formulas.length
          ? [
              `in the ${listed(formulas.map((f) => w.fieldLabel(owner, f)))} ${formulas.length === 1 ? "formula" : "formulas"}`,
            ]
          : []),
        ...(tiles.length
          ? [
              `on the ${listed([...new Set(tiles.map((p) => humanize(p.id).toLowerCase()))])} dashboard`,
            ]
          : []),
      ];
      return {
        text: `The ${w.fieldLabel(owner, field)} is used ${listed(parts)}.`,
        concepts: [`model:${owner.name}`],
        rule: "where-used",
      };
    }
    return undefined;
  }

  // "what happens when i delete a customer", "what happens if a customer is removed"
  m =
    /^what happens (?:when|if) (?:i |we |someone |you |a user )?(?:delete|remove) (.+)$/.exec(
      text,
    ) ?? /^what happens (?:when|if) (.+?) (?:is|are|gets) (?:deleted|removed)$/.exec(text);
  if (m) {
    const model = modelFor(ir, m[1] as string);
    if (!model) return undefined;
    const holders = ir.models.flatMap((o) =>
      o.fields
        .filter((f) => f.type.kind === "relation" && f.type.model === model.name && !f.type.many)
        .map((f) => ({ model: o, field: f })),
    );
    const blocked = holders.filter((h) => h.field.required);
    const cleared = holders.filter((h) => !h.field.required);
    const parts = [
      ...(blocked.length
        ? [
            `it cannot be deleted while ${listed(blocked.map((h) => plural(h.model)))} still refer to it`,
          ]
        : []),
      ...(cleared.length
        ? [
            `${listed(cleared.map((h) => `${plural(h.model)} lose their ${w.fieldLabel(h.model, h.field)}`))}`,
          ]
        : []),
    ];
    return {
      text: parts.length
        ? `When ${article(the(model))} is deleted, ${parts.join("; and ")}.`
        : `${capitalize(article(the(model)))} can be deleted; nothing else refers to it.`,
      concepts: [`model:${model.name}`, ...holders.map((h) => `model:${h.model.name}`)],
      rule: "what-happens",
    };
  }
  return undefined;
}

/** A field named as "the customer's email" or "email of customer". */
function fieldOfModel(ir: SpecIR, phrase: string): { model: ModelIR; field: FieldIR } | undefined {
  const m =
    /^(.+?)'s (.+)$/.exec(dropArticles(phrase)) ?? /^(.+?) of (.+)$/.exec(dropArticles(phrase));
  if (!m) return undefined;
  const [first, second] = m[0].includes("'s")
    ? [m[1] as string, m[2] as string]
    : [m[2] as string, m[1] as string];
  const model = modelFor(ir, first);
  const field = model && fieldFor(model, second);
  return model && field ? { model, field } : undefined;
}

function describeModel(model: ModelIR, w: ReturnType<typeof wordsFor>): string {
  const own = model.fields.filter(
    (f) => !f.formula && !(f.type.kind === "relation" && f.type.many),
  );
  const fields = own.map((f) => w.item(model, f));
  return `${model.description ? `${model.description.replace(/\.$/, "")}. ` : ""}${w.pluralLabel(model)} have ${listed(fields)}.`;
}

function describePage(page: PageIR, ir: SpecIR, w: ReturnType<typeof wordsFor>): string {
  const modelName = pageModel(page);
  const model = modelName ? ir.models.find((m) => m.name === modelName) : undefined;
  const kind = page.pattern.kind;
  const what =
    kind === "crud" && model
      ? `lists ${w.pluralLabel(model).toLowerCase()}, with a form to add, change and delete them`
      : kind === "landing"
        ? "is a page for visitors, built from sections"
        : kind === "dashboard"
          ? "shows numbers, charts and the latest records"
          : kind === "calendar" && model
            ? `shows ${w.pluralLabel(model).toLowerCase()} by week or month`
            : `is a ${kind} page`;
  return `The ${humanize(page.id).toLowerCase()} page (${page.route}) ${what}.`;
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
