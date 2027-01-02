// What a first build promises and does not have (docs/design/first-build.md §2.11): its description,
// its own one-sentence description and its privacy page name a form, contact details, photos or a
// page, and the finished spec is checked for each by rule, with no model. English and Swedish, the
// languages the app kit has words in; a promise in other words is not seen, never guessed at.
import {
  type AuthIR,
  type ContentIR,
  emptyContent,
  type FieldIR,
  humanize,
  type ModelIR,
  modelAccess,
  type PageIR,
  pageAccess,
  pageModel,
  plural,
  type SpecIR,
  storesPictures,
  titleField,
  validateAuth,
  validateContent,
  validateSpec,
  withBusiness,
} from "@smithable/core";
import { PAGE_START } from "./language.js";
import { readDescription, stem, visitorsMaySend, visitorsQuestion } from "./read-description.js";

/** A promise the app does not keep. */
export interface Unkept {
  /** What is missing, as a person would say it: "your contact details". */
  what: string;
  /** Why no change to the app alone can add it: only the owner knows it. */
  needs?: string;
  /**
   * For the model: the operations that build it. None when there is nothing it could build, or
   * when it is the person's to say (opening something to visitors).
   */
  fix?: string;
  /** The changes of a field `fix` offers: a draft's round applies these and no others. */
  longer?: Longer[];
}

interface App {
  ir: SpecIR;
  auth?: AuthIR;
  content: ContentIR;
}

/** As much of a description, and of its answers, as is read: the patterns stay fast on any text. */
const READ = 8000;

/**
 * The answers folded into a description (describedWith): a question answered yes is its words.
 * `answersOnly` leaves the description itself out.
 */
export function asked(description: string, answersOnly = false): string {
  if (description.startsWith(PAGE_START)) return "";
  const [own = "", answers = ""] = description.split("\n\nAnswers:\n");
  const said = answers
    .slice(0, READ)
    .split("\n")
    // What visitors see is a choice, not a promise of a form or a page (T4951).
    .filter((line) => !line.startsWith(`- ${visitorsQuestion().question}`))
    .map((line) => {
      const [, question = "", answer = ""] = /^- (.*?[?)]) (.*)$/.exec(line) ?? [];
      if (/^(yes|ja)\b/i.test(answer)) return `${question} ${answer}`;
      // Declined: said as not wanted, so nothing else brings it back.
      return /^(no|nej)\b/i.test(answer) ? `not ${question} ${answer}` : answer;
    });
  return [answersOnly ? "" : own.slice(0, READ), said.join("\n")].join("\n");
}

/** What puts a clause off: "photos can come later". */
const LATER = /(?<!\p{L})(?:later|eventually|senare)(?!\p{L})/iu;

/** The text without what it says is not wanted, or not yet. */
const wanted = (text: string) =>
  text
    .split(/(?<=[.,;!?\n])/)
    .filter((clause) => !LATER.test(clause))
    .join("")
    .replace(/\bnot only\b/gi, "")
    .replace(
      /(?<!\p{L})(?:no|not|don['’]t|doesn['’]t|without|never|inga|ingen|inget|inte|utan)(?!\p{L})[^.,;!?\n]*?(?=[.,;!?\n]|\b(?:but|and|with|men|och|med)\b|$)/giu,
      " ",
    );

/**
 * The firm's own details in words that can mean nobody else's, each with what keeps the promise:
 * one of these. A town alone is no way to reach anyone, so an address keeps only an address's.
 */
type Detail = "phone" | "email" | "address" | "hours";
const DETAILS: Record<Detail, string> = {
  phone: "phone number",
  email: "email address",
  address: "address",
  hours: "opening hours",
};
const REACH: Detail[] = ["phone", "email"];
const OUR = String.raw`(?<!\p{L})(?:our|vår|vårt|våra) (?:street |postal )?`;
const OUR_DETAILS: [RegExp, Detail[]][] = [
  [
    new RegExp(
      String.raw`${OUR}(?:contact (?:details|information|info)|kontaktuppgifter)(?!\p{L})|(?<!\p{L})how to (?:reach|contact) us|(?<!\p{L})hur man når oss`,
      "iu",
    ),
    REACH,
  ],
  [
    new RegExp(
      String.raw`${OUR}(?:phone|telephone|telefon|telefonnummer)(?!\p{L})|(?<!\p{L})(?:call|phone|ringa?) (?:or (?:e-?mail|text) )?(?:us|oss)(?!\p{L})`,
      "iu",
    ),
    ["phone"],
  ],
  [new RegExp(String.raw`${OUR}(?:e-?mail|e-?post|e-?postadress)(?!\p{L})`, "iu"), ["email"]],
  [
    new RegExp(
      String.raw`${OUR}(?:address|adress)(?!\p{L})|(?<!\p{L})(?:(?:how|where) to find us|(?:hur|var) man hittar oss)`,
      "iu",
    ),
    ["address"],
  ],
  // Never "supplier opening hours": the word before is the firm's, or a list's.
  [
    /(?:^|[.,:;\n]\s*|(?<!\p{L})(?:our|the|and|with|see|sees|show|shows|vår|våra|och|med|ser|visar) )(?:opening hours|öppettider)(?! (?:for|of|per|för|av) |\p{L})/iu,
    ["hours"],
  ],
];
const EACH = /(?<!\p{L})(?:each|every|their|varje|deras)(?!\p{L})/iu;
const CONTACT =
  /(?<!\p{L})(?:contact (?:details|information|info)|kontaktuppgifter|kontaktinformation)(?!\p{L})/giu;
/** What comes before somebody else's: "customers with contact details", "their contact details". */
const OTHERS =
  /(?:(?<!\p{L})(?:their|his|her|whose|emergency|deras|hans|hennes|vars)|['’]s|s['’]|(?<!\p{L})(?:customers?|clients?|members?|suppliers?|guests?|people|leads?|owners?|kund(?:er)?|medlem(?:mar)?|leverantör(?:er)?)(?: \p{L}+)? (?:with|and|med|och)[\p{L}, ]*)\s*$/iu;

const FORM_NAMED =
  /(?<!\p{L})(?:contact|enquiry|inquiry|quote|estimate|feedback)[ -]form(?!\p{L})|(?<!\p{L})(?:contact|reach|message|write to|get in touch)[^.;,\n]* form(?!\p{L})|(?<!\p{L})(?:kontakt|offert|förfrågnings)formulär/giu;
/** The same form by another of its names. */
const FORM_KINDS: [RegExp, string][] = [
  [/^(?:contact|kontakt)[ -]?form/i, "contact"],
  [/^(?:enquiry|inquiry|förfrågnings)[ -]?form/i, "enquiry"],
  [/^(?:quote|estimate|offert)[ -]?form/i, "quote"],
  [/^feedback/i, "feedback"],
];
const FORM_SENT =
  /(?<!\p{L})(?:send|sends|make|makes|submit)(?: us)? (?:an? |their )?(?:enquir|inquir)|(?<!\p{L})(?:ask|asks|asking|request|requests)(?: us)?(?: for)? an? (?:free )?(?:quote|estimate)(?!\p{L})|(?<!\p{L})(?:skicka|skickar) (?:in )?(?:en )?förfråg|(?<!\p{L})be(?:r|gär|gära)? (?:om )?(?:en )?offert(?!\p{L})/giu;

/** People with an account, or a form kept to some. */
const CLOSED =
  /(?<!\p{L})(?:authenticat\p{L}*|authori[sz]\p{L}*|staff|team|crew|employees?|colleagues?|members?|admins?|administrators?|editors?|managers?|moderators?|authors?|subscribers?|subscription|paying|registered|users?|sign(?:s|ed|ing)?[- ]in|log(?:s|ged|ging)?[- ]in|accounts?|internal|private|restricted|invit(?:e|es|ed|ation)|only|personal(?:en)?|medlem(?:mar|marna)?|anställda|inloggade?|loggar in|konto|intern|interna|inbjudna|endast|bara)(?!\p{L})/iu;
const NEGATED =
  /(?<!\p{L})(?:no|not|never|without|cannot|inte|inga|ingen|inget|ej|utan)(?!\p{L})|n['’]t(?!\p{L})/iu;
/** Kept to some: a detail or a page in such a sentence is not for visitors. */
const KEPT =
  /(?<!\p{L})(?:only|private|internal|registered|restricted|confidential|privata?|konfidentiell\p{L}*|(?:for|to) (?:our |the )?(?:staff|team|admins?|administrators?|members?|employees?|colleagues?|subscribers?)|endast|bara|internt?|interna)(?!\p{L})/iu;
/** A phone number or an email address. An answer about a promise brings none: the person does. */
export const REACHES = /\+?\d[\d ()./\u2010-\u2015\u00a0-]{5,}\d|[^\s@"]+@[^\s@"]+\.\p{L}{2,}/u;
/** Asked for another way: "call us to request a quote", "a quote by phone". */
const BY_PHONE = /(?<!\p{L})(?:call|phone|ring|visit|e-?mail)(?!\p{L})[^.,\n]* to\s*$/iu;
const THEN_BY_PHONE =
  /^\S* (?:by|over the|on the|via|per) (?:phone|telephone|e-?mail|telefon|e-?post)/iu;

const PHOTOS =
  /(?<!\p{L})(?:photos?|photographs?|pictures|images|foton?|bilder|(?:with|and|has|its) an? (?:picture|image))(?!\p{L})/iu;

const SHOWN =
  /(?<!\p{L})(?:visitors?|gallery|show(?:s|ing)?|sees?|besökare|galleri|visar?|ser?)(?!\p{L})/iu;

/** Words before "page" that name no page of their own: the site itself, or any page. */
const PLAIN = new Set(
  `a an the our my your their its and or with for of on in to one own each every all any this that
   these other another same new separate single simple first front home main start landing web
   public private open whole full nice small sign-in login sign-up signin signup log-in
   en ett den det vår vårt min egen och med för varje alla start hem webb landnings
   inloggnings framsida första enkel publik`.split(/\s+/),
);

/** The pages the text promises, each by the words that name it. */
function pagesNamed(text: string): { words: string[]; said: string }[] {
  const named: { words: string[]; said: string }[] = [];
  const add = (said: string, phrase: string) => {
    const words = phrase
      .toLowerCase()
      .split(/[^\p{L}\p{N}-]+/u)
      .filter((w) => w.length > 1 && !PLAIN.has(w));
    if (words.length) named.push({ words, said: said || `the ${words.join(" ")} page` });
  };
  // "a page for each project", "a page about the team"
  for (const m of text.matchAll(
    /(?<!\p{L})(?:an? |own |en |egen )?(?:page|sida) (?:(?:for|per|för) (?:each|every|varje)|per|about|om) ((?:the |our |vår |vårt |våra )?[\p{L}-]+)/giu,
  ))
    add(m[0].replace(/^(?:own|egen) /i, "").trim(), m[1] ?? "");
  // "an about page", "a price list page": never the app itself ("A status page for …").
  for (const m of text.matchAll(
    /(?<=(?:^|[^\p{L}])(?:an?|and|och|en) )([\p{L}-]+(?: [\p{L}-]+)?) page(?!\p{L})/giu,
  ))
    if (/\p{L}{2,}\s+(?:an?|and)\s*$/iu.test(text.slice(0, m.index))) add("", m[1] ?? "");
  // "services, about and contact pages"
  for (const m of text.matchAll(
    /((?:[\p{L}-]+, )*[\p{L}-]+,? (?:and|och) [\p{L}-]+) (?:pages|sidor)(?!\p{L})/giu,
  ))
    for (const one of (m[1] ?? "").split(/, |,? (?:and|och) /)) add("", one);
  for (const m of text.matchAll(/(?<!\p{L})([\p{L}]{4,}?)(?:s|-)?sida(?!\p{L})/giu))
    add(m[0], m[1] ?? "");
  for (const [re, words] of KNOWN_PARTS) {
    const said = re.exec(text)?.[0];
    if (said) named.push({ words, said });
  }
  return named;
}

/** Parts with a name of their own, "page" or not, and the words the app may have for them. */
const KNOWN_PARTS: [RegExp, string[]][] = [
  [
    /(?<!\p{L})(?:an? )?(?:FAQ|frequently asked questions|vanliga frågor)(?!\p{L})/iu,
    ["faq", "question", "fråga"],
  ],
  [
    /(?<!\p{L})(?:testimonials|customer reviews|kundomdömen)(?!\p{L})/iu,
    ["testimonial", "review", "omdöme"],
  ],
  [/(?<!\p{L})(?:an? |en )?blogg?(?!\p{L})/iu, ["blog", "blogg", "article", "post", "news"]],
  [/(?<!\p{L})(?:an? )?privacy (?:page|policy)(?!\p{L})/iu, ["privacy", "legal"]],
];

const near = (a: string, b: string) =>
  a === b || (a.length > 3 && b.length > 3 && stem(a) === stem(b));

/** Every word the app itself has for a page: its name, title, kind, records and sections. */
function wordsOf(page: PageIR, { ir, content }: App): string[] {
  const texts = content.pages[page.id];
  const models = [pageModel(page), ...page.sections.map((s) => s.model)].flatMap((name) => {
    const model = ir.models.find((m) => m.name === name);
    const said = name === undefined ? undefined : content.models[name];
    return model ? [humanize(model.name), model.description, said?.label, said?.pluralLabel] : [];
  });
  return [
    humanize(page.id),
    page.pattern.kind,
    texts?.title,
    ...models,
    ...page.sections.flatMap((s) => [humanize(s.name), s.kind, texts?.sections?.[s.name]?.title]),
  ]
    .filter((t): t is string => typeof t === "string")
    .flatMap((t) => t.toLowerCase().split(/[^\p{L}\p{N}]+/u))
    .filter(Boolean);
}

/** The pages a visitor may open. */
const openPages = ({ ir, auth }: App) =>
  ir.pages.filter((p) => auth && (auth.signIn === "none" || pageAccess(p, auth).public));

/**
 * No remedy here changes who may see or add anything: the words that ask for it may be the draft's
 * own, and a rule about wording is no permission. What needs that is named, and the person says.
 */
const NO_ACCESS = "Leave who may see, read or add anything as it is.";

function contactMissing(app: App, all: string): Unkept | undefined {
  const text = all
    .split(/(?<=[!?\n]|\.(?=\s|$))/)
    .filter((sentence) => !KEPT.test(sentence))
    .join("");
  const asked = OUR_DETAILS.flatMap(([re, any]) =>
    text.split(/[.!?\n]/).some((sentence) => {
      const m = re.exec(sentence);
      // "Each supplier's address and opening hours" are not the firm's.
      return (
        m &&
        (/(?<!\p{L})(?:our|us|vår\p{L}*|oss)(?!\p{L})/iu.test(m[0]) ||
          !EACH.test(sentence.slice(0, m.index)))
      );
    })
      ? [any]
      : [],
  );
  if (
    !asked.includes(REACH) &&
    [...text.matchAll(CONTACT)].some(
      (m) => !OTHERS.test(text.slice(Math.max(0, m.index - 80), m.index)),
    )
  )
    asked.unshift(REACH);
  if (!asked.length) return undefined;
  const shown = withBusiness(app.content, app.ir).content;
  const places = openPages(app).flatMap((page) =>
    page.sections
      .filter((s) => s.kind === "contact")
      .map((s) => shown.pages[page.id]?.sections?.[s.name] ?? {}),
  );
  const what = "your contact details";
  if (!places.length)
    return {
      what,
      fix: `Add a section of kind contact to a page visitors open (addSection, e.g. { "page": "home", "section": "contact" }). The firm's details themselves are the person's to give. ${NO_ACCESS}`,
    };
  const unsaid = asked.filter((any) => !any.some((d) => places.some((p) => p[d])));
  if (!unsaid.length) return undefined;
  const need = unsaid.map((any) => any.map((d) => DETAILS[d]).join(" or "));
  return { what, needs: `there is a place for them, and I need your ${need.join(", your ")}` };
}

/** What a missing form is called. */
export const A_FORM = "a form for visitors to write to you";

/** A line of text holds a person's surname in any language as well as a subject. */
const isLine = ({ type }: FieldIR) => type.kind === "scalar" && type.name === "string";
/**
 * Room for what a visitor writes: a long text, or what a sign-up does not ask for beside a name, an
 * email and a box to tick (a phone number, a date, a number, a choice). Told by the field's type
 * alone, never by its name, so never by the language it is named in; a line of text is no room.
 */
const says = (field: FieldIR) => {
  const { type, byApp, formula } = field;
  if (byApp || formula || type.kind === "relation" || isLine(field)) return false;
  return type.kind !== "scalar" || (type.name !== "email" && type.name !== "bool");
};

/**
 * Whether a record has room for what a visitor writes. A sign-up for an event or a newsletter has
 * none, whatever it is called.
 */
const takesWords = ({ ir }: App, model: string) =>
  ir.models.some((m) => m.name === model && m.fields.some(says));

/** A `changeField` that the repair offers: a form's one line made long. */
export interface Longer {
  model: string;
  field: string;
  type: "text" | "text!";
}

/**
 * The line of a record without room that its message may be in: the only one beside the title, with
 * nothing that the field's shorthand would lose.
 */
function longer({ ir }: App, name: string): Longer | undefined {
  const model = ir.models.find((m) => m.name === name);
  if (!model || model.fields.some(says)) return undefined;
  const [line, ...more] = model.fields.filter(
    (f) => isLine(f) && !f.byApp && !f.formula && f.name !== titleField(model),
  );
  if (!line || more.length) return undefined;
  const { unique, default: value, defaultFormula, min, max } = line;
  const bare = [value, defaultFormula, min, max].every((set) => set === undefined);
  if (!bare || unique) return undefined;
  return { model: name, field: line.name, type: line.required ? "text!" : "text" };
}

/**
 * For a form whose message may be in that line: it is made long, not doubled. Whether it is where
 * the message goes is the model's to judge.
 */
function lengthened(app: App, name: string): string {
  const step = longer(app, name);
  if (!step) return "";
  return `${name}'s ${step.field} is one line, too short for a message. If it is where the message goes, make it long text (changeField, e.g. ${JSON.stringify(step)}) and add no field beside it; otherwise add a text field (addField). `;
}

/** How each of these gets its room: a line made long, else `added`, said for those without one. */
function roomIn(app: App, models: string[], added: (rest: string[]) => string): string {
  const lines = models.map((m) => lengthened(app, m));
  const rest = models.filter((_, i) => !lines[i]);
  return `${lines.join("")}${rest.length ? added(rest) : ""}`;
}

/** Whether visitors read a kind of record, and so can open the page of one. */
const visitorsRead = ({ ir, auth }: App, name: string | undefined) => {
  const model = ir.models.find((m) => m.name === name);
  return Boolean(auth && model && modelAccess(model, auth).read.public);
};

/**
 * The page where visitors can add this model's records: one they may open, with the form itself. A
 * contact section alone has none, and a record page's block is out of reach where its records are.
 */
const takesForm = (app: App, model: string): PageIR | undefined =>
  openPages(app).find(
    (p) =>
      pageModel(p) === model ||
      (p.contact?.keep === model && visitorsRead(app, pageModel(p))) ||
      p.sections.some((s) => s.form === model),
  );

/** The page visitors write to the team on, by any record they may add or by the one named. */
function formPage(app: App, model?: string): PageIR | undefined {
  for (const name of app.auth?.public.create ?? []) {
    if (model === undefined ? !takesWords(app, name) : name !== model) continue;
    const page = takesForm(app, name);
    if (page) return page;
  }
  return undefined;
}

/** The same on the files, by the page's id: nothing says "already there" of a form but this. */
export function openForm(
  files: Record<string, string | undefined>,
  model?: string,
): string | undefined {
  const app = read(files);
  return app && formPage(app, model)?.id;
}

/**
 * Where another clause of a sentence begins: after a comma, a dash, or at an "and" with a subject of its
 * own, but for one that goes on with who it is about ("registered guests and clients can …").
 */
const CLAUSES =
  /(?<=[,;:])|(?<=\s[-\u2013\u2014]\s)|(?<=\s)(?<!(?:^|[,;:])\W*(?:registered|paying|invited|signed[- ]in|logged[- ]in|only|inloggade|registrerade|endast|bara) \p{L}+ )(?=(?:and|but|while|whereas|plus|och|men|medan|samt) (?:an? |the |our |their |they |we |it |there |visitors? |people |any(?:one|body) |every(?:one|body) |customers? |guests? |clients? |staff |team |crew |members? |employees? |admins? |en |ett |vår|vi |de |det |alla |besökare |kunder |personalen |medlemmar))/iu;
/** A clause that says who does it: no part of a list going on ("…, and send an enquiry"). */
const SUBJECT =
  /^\W*(?:(?:and|but|while|whereas|where|so|plus|och|men|medan|där|så) )?(?:visitors?|people|any(?:one|body)|every(?:one|body)|customers?|guests?|clients?|it|there|we|you|besökare|kunder|alla|det|vi|man)(?!\p{L})/iu;
/** A clause that says when or for whom the next one holds: "Once signed in, visitors can …". */
const LEADS =
  /^\W*(?:if|when|once|after|as|for|in|on|with|to|om|när|efter|för|i|på|med)(?!\p{L})/iu;
/** A clause that goes on about the one before it: "a contact form, for members", "…, members only". */
const TAIL =
  /^\W*(?:(?:but|and|men|och) )?(?:for|to|only|just|which|that|who|where|visible|open|available|used|för|till|endast|bara|som|där|\p{L}+ only)(?!\p{L})/iu;
/** Who may use the form named just before, in a sentence of its own: "Only members may use it." */
const OF_IT =
  /(?<!\p{L})(?:us(?:e|es|ing)|fill|send|submit|open|access|reach|see)(?: in| out)? (?:it|them|(?:the|this|that) (?:[\p{L}-]+ )?form)(?!\p{L})|(?<!\p{L})(?:it|they|(?:the|this|that) (?:[\p{L}-]+ )?forms?) (?:is|are|needs?|requires?|should|must|can|may|will)(?!\p{L})|(?<!\p{L})(?:den|det|formuläret) (?:är|ska|kräver|får|kan)(?!\p{L})|(?<!\p{L})(?:använd\p{L}*|fyll\p{L}*|skick\p{L}*)(?: i| in)? (?:den|det|formuläret)(?!\p{L})/iu;
/** The one form there is, not one of several. */
const THE_FORM =
  /(?<!\p{L})(?:the|this|that) (?:[\p{L}-]+ ){0,2}form(?!\p{L})|formuläret(?!\p{L})/iu;

/** A sentence of a few words that only says who the form just named is for: "Members only." */
const FOR_WHOM =
  /^\W*(?:(?:(?:only|just|endast|bara) )?(?:(?:for|för) )?(?:(?:the|our|all|signed[- ]in|logged[- ]in|registered|paying|våra|inloggade) )?\p{L}+|(?:[\p{L}-]+ ){0,2}[\p{L}-]+[- ]only|(?:sign|log)[- ]?in (?:required|needed))\W*$/iu;
/** What becomes of an enquiry once sent, which says nothing of who may send it. */
const READS =
  /(?<!\p{L})(?:see|sees|read|reads|view|views|visible|open|opens|access|answer\p{L}*|repl(?:y|ies)|handle\p{L}*|manage[sd]?|follow\p{L}*|gets?|receive\p{L}*|shown|go|goes|comes?|läs\p{L}*|ser?|synlig\p{L}*|svara\p{L}*)(?!\p{L})|(?<!\p{L})(?:to|till|with|for) (?:[\p{L}-]+ ){0,3}(?:staff|team|crew|admins?|editors?|managers?|colleagues?|personal\p{L}*)(?!\p{L})/iu;
/** Where a condition begins: "once signed in". */
const CONDITION = /(?<!\p{L})(?=(?:once|when|if|after|unless|när|om|efter)(?!\p{L}))/iu;
/** The team spoken of in a condition, not as who may: "if they need help from our team". */
const TEAM_ASIDE =
  /(?<!(?:are|is|be|är) (?:[\p{L}-]+ ){0,3})(?<!\p{L})(?:staff|team|crew|employees?|colleagues?|personal(?:en)?)(?!\p{L})/giu;
const closedWhen = (condition: string) => CLOSED.test(condition.replace(TEAM_ASIDE, " "));
/** Who may send it, in the sentence after "send an enquiry": "Only members can send one to us." */
const SEND_IT =
  /(?<!\p{L})(?:us(?:e|es|ing)|fill|send|submit|använd\p{L}*|fyll\p{L}*|skick\p{L}*)(?: in| out| i| in)? (?:it|them|one|den|det|en)(?!\p{L})/iu;
/**
 * Whom what is sent goes to, or who reads it, up to a word that begins a condition: "send it on to our
 * support team", "is read by the staff". They are not who may send it, so it is taken out first.
 */
const TO_WHOM =
  /(?<!\p{L})(?:(?:sen[dt]|sends|submit(?:ted)?|goes|comes|passed|mailed|skick\p{L}*|går)(?: (?:it|them|one|den|det|en))?(?: on| vidare)? (?:to|till)|(?:read|seen|answered|handled|managed|received|läses|besvaras|hanteras) (?:by|av))(?: (?!(?:once|when|if|after|only|by|with|as|unless|who|that|and|but|när|om|efter|endast|bara|som|och|men)(?!\p{L}))[\p{L}'’-]+)+/giu;

/** A sentence's clauses, each looked at once, however many forms the sentence names. */
function clausesOf(sentence: string) {
  const all: { start: number; text: string; closed: boolean; the: boolean; from: number }[] = [];
  /** How many clauses before each one close a form, and how many say "the form". */
  const closed = [0];
  const the = [0];
  let start = 0;
  for (const [i, text] of sentence.split(CLAUSES).entries()) {
    const before = all[i - 1];
    // Where what it says begins: the last clause with a subject, and one before that leads to it.
    const from =
      before && SUBJECT.test(text) ? i - Number(LEADS.test(before.text)) : (before?.from ?? 0);
    const clause = { start, text, closed: CLOSED.test(text), the: THE_FORM.test(text), from };
    all.push(clause);
    closed.push((closed[i] ?? 0) + Number(clause.closed));
    the.push((the[i] ?? 0) + Number(clause.the));
    start += text.length;
  }
  /** What the clauses after each one add to it; of an enquiry sent, not what says who reads it. */
  const added = all.map(() => ({ closed: false, sentClosed: false, the: false }));
  for (let i = all.length - 2; i >= 0; i -= 1) {
    const next = all[i + 1];
    const more = added[i + 1];
    // A condition after a comma is of the clause before it, unless a clause of its own follows.
    const adds = (text: string) =>
      TAIL.test(text) ||
      (/^\W*$/.test(text.split(CONDITION)[0] ?? "") && !SUBJECT.test(all[i + 2]?.text ?? ""));
    if (!next || !more || !adds(next.text)) continue;
    const [said = "", ...conditions] = next.text.split(CONDITION);
    const closes = CLOSED.test(said) || conditions.some(closedWhen);
    added[i] = {
      closed: closes || more.closed,
      sentClosed: (closes && !READS.test(next.text)) || more.sentClosed,
      the: next.the || more.the,
    };
  }
  let at = 0;
  return {
    /** The clause a place is in; places are asked for in order, or from the start again. */
    index: (place: number) => {
      if (place < (all[at]?.start ?? 0)) at = 0;
      while ((all[at + 1]?.start ?? Number.POSITIVE_INFINITY) <= place) at += 1;
      return at;
    },
    /**
     * What clause `i` says with those it goes on from and those that add to it, of a form named or an
     * enquiry `sent` in it up to `to`.
     */
    says: (i: number, to: number, sent: boolean) => {
      const own = all[i];
      const more = added[i];
      if (!own || !more) return { kept: false, the: false };
      const end = to - own.start;
      // After "send an enquiry": who gets or reads it says nothing of who may send it, a condition does.
      const [said = "", ...conditions] = own.text.slice(end).split(CONDITION);
      const itself =
        CLOSED.test(own.text.slice(0, end)) ||
        (CLOSED.test(said) && !(sent && READS.test(said))) ||
        conditions.some(closedWhen);
      return {
        kept: itself || closed[i] !== closed[own.from] || (sent ? more.sentClosed : more.closed),
        the: the[i + 1] !== the[own.from] || more.the,
      };
    },
  };
}

/** A form a text names: not wanted (or not yet), kept to those who sign in, or for visitors. */
interface FormNamed {
  off: boolean;
  kept: boolean;
  /** It is "the form", so what is said of it holds wherever the text means that form. */
  the: boolean;
  /** Which form it is by its name; without one it may be any. */
  kind?: string | undefined;
  /** Said as something visitors send, not by the form's name. */
  sent?: boolean;
}

function formsNamed(text: string, signsUp: boolean): FormNamed[] {
  const sentences = text.split(/[.!?\n]+/);
  return sentences.flatMap((sentence, i) => {
    const sent =
      signsUp && !/visitor|besökare/i.test(sentence)
        ? []
        : [...sentence.matchAll(FORM_SENT)].filter(
            (m) =>
              !BY_PHONE.test(sentence.slice(Math.max(0, m.index - 200), m.index)) &&
              !THEN_BY_PHONE.test(sentence.slice(m.index + m[0].length)),
          );
    const called = [...sentence.matchAll(FORM_NAMED)];
    if (!sent.length && !called.length) return [];
    const next = sentences[i + 1] ?? "";
    const both = `${sentence}. ${next}`;
    const off = NEGATED.test(both) || LATER.test(both);
    const clauses = clausesOf(sentence);
    // A word such as "team" speaks for the clause it stands in, not for the whole description.
    const some = CLOSED.test(next.replace(TO_WHOM, " "));
    const closes = (of: RegExp) => some && (FOR_WHOM.test(next) || of.test(next));
    const named: FormNamed[] = [];
    const seen = new Set<number>();
    // What is sent is a quote or an enquiry; a clause that says both may mean either form.
    const sentKind = (at: number) => {
      const kinds = new Set(
        sent
          .filter((m) => clauses.index(m.index + m[0].length - 1) === at)
          .map((m) => (/quote|estimate|offert/i.test(m[0]) ? "quote" : "enquiry")),
      );
      return kinds.size === 1 ? [...kinds][0] : undefined;
    };
    for (const m of sent) {
      const end = m.index + m[0].length;
      const at = clauses.index(end - 1);
      if (seen.has(at)) continue;
      seen.add(at);
      const { kept, the } = clauses.says(at, end, true);
      const closed = kept || closes(SEND_IT) || closes(THE_FORM);
      named.push({ off, the, kind: sentKind(at), sent: true, kept: closed });
    }
    for (const m of called) {
      // A name found from an early word ("contact us through a form") is at its end.
      const end = m.index + m[0].length;
      const { kept, the } = clauses.says(clauses.index(end - 1), end, false);
      const kind = FORM_KINDS.find(([name]) => name.test(m[0]))?.[1];
      named.push({ off, the, kind, kept: kept || closes(OF_IT) });
    }
    return named;
  });
}

/** Whether a text asks for a form that it does not keep to those who sign in, or put off. */
function formAsked(own: string, signsUp: boolean): boolean {
  const named = formsNamed(own, signsUp);
  // "The contact form is for members" speaks for that form wherever it is named, not for another.
  const shut = named.filter((f) => f.kept && f.the);
  // An enquiry that visitors send goes through the contact form too.
  const through = (a: FormNamed, b: FormNamed) =>
    a.sent && a.kind === "enquiry" && b.kind === "contact";
  const same = (a: FormNamed, b: FormNamed) =>
    !a.kind || !b.kind || a.kind === b.kind || through(a, b) || through(b, a);
  const asks = named.some((f) => !f.kept && !shut.some((s) => same(s, f)));
  return asks && !named.some((f) => f.off);
}

/** Whether a description reads as asking for a form for visitors, whoever is to send it. */
export const asksForm = (description: string): boolean => formAsked(asked(description), false);

/**
 * A form for visitors that the person asked for. The app's own description is not read for it: the
 * model wrote that. A form the spec itself lets visitors use and no page holds is told apart from
 * this, by the spec alone (core's unreachedCreates).
 */
function formMissing(app: App, own: string): Unkept | undefined {
  // Where people make their own account, what they send may be theirs once signed in, unless the
  // sentence says visitors do.
  const signsUp = Boolean(app.auth && app.auth.signIn !== "none" && app.auth.signIn.selfSignUp);
  if (!formAsked(own, signsUp)) return undefined;
  const open = openPages(app);
  const added = app.auth?.public.create ?? [];
  if (formPage(app)) return undefined;
  if (open.some((p) => p.contact?.to)) return undefined;
  const what = A_FORM;
  // Only for records the draft itself already lets visitors add. Opening one is the person's to say.
  if (!added.length || !open.length) return { what };
  // A record with a form of its own and no room to write is not offered a second form, only the room.
  const placed = added.filter((m) => takesForm(app, m));
  const room = placed.length
    ? `Visitors already have a form for ${placed.join(", ")}, with nowhere to write a message. When one of these is what visitors write to the team, ${roomIn(app, placed, (rest) => `${rest.length < placed.length ? `For ${rest.join(", ")}, ` : ""}give that one a field for the message (addField, type text) and `)}add no other form. `
    : "";
  const may = added
    .filter((m) => !placed.includes(m))
    .sort((a, b) => Number(takesWords(app, b)) - Number(takesWords(app, a)));
  const bare = may.filter((m) => !takesWords(app, m));
  // A page has one contact section: where each has a form already, there is no place for another.
  const free = open.find((p) => !p.sections.some((s) => s.kind === "contact" && s.form));
  const offer = (models: string[]) => {
    const steps = models.flatMap((m) => longer(app, m) ?? []);
    return steps.length ? { longer: steps } : {};
  };
  if (!may.length || !free)
    return { what, ...(room ? { fix: `${room}${NO_ACCESS}`, ...offer(placed) } : {}) };
  const links = app.ir.models
    .filter((m) => may.includes(m.name))
    .flatMap((m) =>
      m.fields
        .filter((f) => f.type.kind === "relation" && !f.type.many && f.required)
        .map((f) => `${m.name}.${f.name}`),
    )
    .join(", ");
  return {
    what,
    ...offer([...placed, ...bare]),
    fix: `${room}Visitors may already add ${may.join(", ")}, and no page they open has a form for it. When one of them is what visitors write to the team, add a contact section with it to a page they open (addSection, e.g. { "page": "${free.id}", "section": "contact", "form": "${may[0]}" }; one that is there without a form gets it). ${bare.length ? `When the one is ${bare.join(" or ")}, it has nowhere to write a message yet: ${roomIn(app, bare, (rest) => `${rest.length < bare.length ? `For ${rest.join(", ")}, ` : ""}give it a text field first (addField). `)}` : ""}A form leaves out a field that refers to another record${links ? `, and ${links} must have one: make it optional first (changeField)` : ""}. A new model would not do: visitors may not add to it. ${NO_ACCESS}`,
  };
}

/** The kinds of record with pictures: those visitors read, or in an app without visitors all. */
function pictured({ ir, auth }: App, open: PageIR[]): ModelIR[] {
  const all = ir.models.filter((m) => m.fields.some(storesPictures));
  return open.length
    ? all.filter((m) => auth?.signIn === "none" || auth?.public.read.includes(m.name))
    : all;
}

function photosMissing(app: App, text: string): Unkept | undefined {
  if (!PHOTOS.test(text)) return undefined;
  // Photos the text shows visitors need a place they can see; any other promise, any place.
  const shown = text
    .split(/[.!?\n]/)
    .some((one) => PHOTOS.test(one) && SHOWN.test(one) && !CLOSED.test(one));
  if (pictured(app, shown ? openPages(app) : []).length) return undefined;
  if (openPages(app).some((p) => p.sections.some((s) => s.kind === "gallery"))) return undefined;
  return {
    what: "a place for photos",
    fix: `Give the records the description shows with photos a field of type "pictures" (addField), or add a gallery section to a page that is about them (addSection). ${NO_ACCESS}`,
  };
}

function pagesMissing(app: App, said: string): Unkept[] {
  const open = openPages(app);
  return said.split(/[.!?\n]/).flatMap((whole) => {
    const sentence = wanted(whole);
    // What a sentence gives visitors is there only on a page they may open.
    const visitors = /visitor|besökare/i.test(whole);
    if (KEPT.test(whole) || (visitors && NEGATED.test(whole))) return [];
    const inside = (pages: PageIR[], words: string[]) =>
      pages.some((p) => wordsOf(p, app).some((o) => words.some((w) => near(w, o))));
    return pagesNamed(sentence)
      .filter(({ words }) => !inside(visitors ? open : app.ir.pages, words))
      .map(({ said, words }) => {
        // There, and closed to visitors: only the person may open it.
        if (visitors && inside(app.ir.pages, words)) return { what: `${said} for visitors` };
        const how = visitors
          ? "add a section for it to a page they already open (addSection)"
          : "add the page or the section for it (addPage or addSection)";
        return {
          what: said,
          fix: `${visitors ? "Visitors have" : "The app has"} nothing that is "${said}": ${how}, under a name that says so. ${NO_ACCESS}`,
        };
      });
  });
}

function read(files: Record<string, string | undefined>): App | undefined {
  const { ir } = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" });
  if (!ir) return undefined;
  const auth = files["smithable.auth.yml"];
  const content = files["smithable.content.yml"];
  return {
    ir,
    ...(auth ? { auth: validateAuth({ path: "smithable.auth.yml", text: auth }, ir).auth } : {}),
    content:
      (content && validateContent({ path: "smithable.content.yml", text: content }, ir).content) ||
      emptyContent(),
  };
}

/** Sections that only say something: their titles name no place in the app. */
const SAYS = new Set(["hero", "features", "callToAction"]);

/**
 * The features items visitors read, by title, that share no word with any page, section, kind of
 * record or field of the app (T5398). A true service and an invented page look the same here, so
 * they are named for the owner, never taken out.
 */
export function textOnlyItems(files: Record<string, string | undefined>): string[] {
  const app = read(files);
  if (!app) return [];
  const words = (texts: (string | undefined)[]) =>
    texts
      .flatMap((t) => (t ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u))
      .filter((w) => w.length > 2 && !PLAIN.has(w));
  const { ir, content } = app;
  const has = words([
    ...ir.pages.flatMap((p) => [
      humanize(p.id),
      p.pattern.kind,
      content.pages[p.id]?.title,
      ...p.sections
        .filter((s) => !SAYS.has(s.kind))
        .flatMap((s) => [humanize(s.name), s.kind, content.pages[p.id]?.sections?.[s.name]?.title]),
    ]),
    ...ir.models.flatMap((m) => [
      humanize(m.name),
      content.models[m.name]?.label,
      content.models[m.name]?.pluralLabel,
      ...m.fields.flatMap((f) => [
        humanize(f.name),
        content.models[m.name]?.fields?.[f.name]?.label,
      ]),
    ]),
  ]);
  const said = (value: unknown) => (typeof value === "string" ? value : undefined);
  const items = openPages(app).flatMap((p) =>
    p.sections
      .filter((s) => s.kind === "features")
      .flatMap((s) => content.pages[p.id]?.sections?.[s.name]?.items ?? []),
  );
  return [
    ...new Set(
      items.flatMap((item) => {
        const title = said(item.title);
        const own = words([title, said(item.text)]);
        return title && !own.some((w) => has.some((h) => near(w, h))) ? [title] : [];
      }),
    ),
  ];
}

/** What the app's own words promise: its description and its privacy page. */
function appsWords({ ir, content }: App): string {
  const privacy = ir.pages
    .filter((p) => p.pattern.kind === "legal")
    .map((p) => content.pages[p.id]?.privacy?.custom ?? "");
  return [ir.app.description ?? "", ...privacy].join("\n");
}

/**
 * What the app promises and does not have. `description` is the person's own, with the answers
 * folded in; the app's description, which its privacy page repeats as its purpose, counts too, but for
 * a form (formMissing).
 *
 * `teamSendsForm` is the model's reading of who sends the forms the description names, where one
 * was asked (clarifyProject): who that is cannot be told from words by rule ("our volunteers submit
 * the contact form"). It only takes a form's promise back, and never against the person's answers.
 */
export function unkeptPromises(
  files: Record<string, string | undefined>,
  description: string,
  teamSendsForm = false,
): Unkept[] {
  const app = read(files);
  if (!app) return [];
  const own = asked(description);
  const said = `${own}\n${appsWords(app)}`;
  const text = wanted(said);
  // Contact details and a form are for visitors: in an app for a team alone the words are about
  // its records.
  const visited = openPages(app).length > 0 || readDescription(own).visitors === "read";
  const forms = teamSendsForm && !visitorsMaySend(description) ? asked(description, true) : own;
  const found = [
    ...(visited ? [contactMissing(app, text), formMissing(app, forms)] : []),
    photosMissing(app, text),
    ...pagesMissing(app, said),
  ].filter((u): u is Unkept => u !== undefined);
  return found.filter((u, i) => found.findIndex((o) => o.what === u.what) === i);
}

/**
 * Where promised photos have a place and none to show: the kinds of record by their plural names
 * (`withPictures` are the models whose example records got some), and a gallery with no picture.
 */
export function photosToAdd(
  files: Record<string, string | undefined>,
  description: string,
  withPictures: ReadonlySet<string>,
): string[] {
  const app = read(files);
  if (!app) return [];
  const text = wanted(`${asked(description)}\n${appsWords(app)}`);
  if (!PHOTOS.test(text)) return [];
  const open = openPages(app);
  const shown = pictured(app, open);
  // Where only those who sign in see any, that is their place, unless one for visitors is missing.
  const places = shown.length || photosMissing(app, text) ? shown : pictured(app, []);
  const records = places
    .filter((m) => !withPictures.has(m.name))
    .map((m) => app.content.models[m.name]?.pluralLabel ?? plural(humanize(m.name)));
  const empty = open.some((p) =>
    p.sections.some(
      (s) =>
        s.kind === "gallery" &&
        !app.content.pages[p.id]?.sections?.[s.name]?.items?.some((item) => item.image),
    ),
  );
  return empty ? [...records, "the gallery"] : records;
}
