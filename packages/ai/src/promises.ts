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
  type PageIR,
  pageAccess,
  pageModel,
  plural,
  type SpecIR,
  storesPictures,
  validateAuth,
  validateContent,
  validateSpec,
  withBusiness,
} from "@smithable/core";
import { PAGE_START } from "./language.js";
import { readDescription, stem } from "./read-description.js";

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
}

interface App {
  ir: SpecIR;
  auth?: AuthIR;
  content: ContentIR;
}

/** As much of a description, and of its answers, as is read: the patterns stay fast on any text. */
const READ = 8000;

/** The answers folded into a description (describedWith): a question answered yes is its words. */
function asked(description: string): string {
  if (description.startsWith(PAGE_START)) return "";
  const [own = "", answers = ""] = description.split("\n\nAnswers:\n");
  const said = answers
    .slice(0, READ)
    .split("\n")
    .map((line) => {
      const [, question = "", answer = ""] = /^- (.*?[?)]) (.*)$/.exec(line) ?? [];
      if (/^(yes|ja)\b/i.test(answer)) return `${question} ${answer}`;
      // Declined: said as not wanted, so nothing else brings it back.
      return /^(no|nej)\b/i.test(answer) ? `not ${question} ${answer}` : answer;
    });
  return [own.slice(0, READ), said.join("\n")].join("\n");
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
  /(?<!\p{L})(?:contact|enquiry|inquiry|quote|estimate|feedback)[ -]form(?!\p{L})|(?<!\p{L})(?:contact|reach|message|write to|get in touch)[^.;,\n]* form(?!\p{L})|(?<!\p{L})(?:kontakt|offert|förfrågnings)formulär/iu;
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

/**
 * Who sends it, where a clause of its own names them: ", and our volunteers submit the form". The
 * clause ends at the next "and", and few words lead to the form, so the pattern stays fast.
 */
const AND = "and|but|while|or|och|men|medan";
const HELPS =
  "can|could|may|might|will|should|must|also|then|usually|often|(?:want|need|have|get)s? to|has to|kan|får|ska|skall|vill|brukar|måste|bör|också|sedan|ofta";
const SENDS =
  "(?:submit|send|fill|complete|use|make|request(?! form)|ask|skicka|fylla|fyller|använda|använder|be|ber|begär)s?r?";
const DOES =
  "(?:review|check|read|see|browse|open|write|collect|gather|prepare|approve|print|sign|edit|update|take|receive)";
/**
 * What the same sender does first: "volunteers review and submit", "family reviews and submits". The
 * two verbs agree: "our product reviews and send an enquiry" is a list, and the visitors send.
 */
const FIRST = [
  [`(?<=(?:s|${HELPS}) )${DOES}`, String.raw`(?!\p{L}+s )`],
  [`${DOES}s`, String.raw`(?=\p{L}+s )`],
  ["(?:granska|läs|kontrollera|skriv|samla|öppna|se|ta)(?:r|er|a)?", ""],
]
  .map(
    ([verb, agrees]) =>
      String.raw`${verb}(?: (?!(?:${AND}) )[\p{L}-]+){0,4} (?:and|och) (?:(?:${HELPS}) )*${agrees}`,
  )
  .join("|");
const SENT = String.raw`(?:[\p{L}-]*-)?(?:forms?(?!\p{L})|enquir|inquir|quotes?(?!\p{L})|estimates?(?!\p{L})|\p{L}*(?:formulär|förfråg|offert))`;
const SENDER = new RegExp(
  String.raw`(^|[,;:]|(?<!\p{L})(?:${AND})(?= )) ?(our |the |my |vår |våra |min |mina )?([\p{L}-]+ )??([\p{L}-]+) (?:(?:${HELPS}) )*(${FIRST})?${SENDS}(?: (?!(?:${AND}) )[\p{L}-]+){0,6}? ${SENT}`,
  "giu",
);
/** Those a public form is for, and the words that only carry on from whoever came before. */
const FROM_OUTSIDE = new RegExp(
  String.raw`^(?:visitors?|customers?|clients?|guests?|people|persons?|any(?:one|body)|every(?:one|body)|public|they|you|who|that|which|to|(?:web)?site|(?:home)?page|app|webbplats(?:en)?|(?:hem|webb)?sidan?|appen|(?!family)\p{L}+ly|besökar(?:e|na)|kund(?:er|erna)?|gäst(?:er|erna)?|folk|alla|man|de|som|eller|att|${AND}|${HELPS})$`,
  "iu",
);

/** Words that lead to a time or a condition, no person: "and if interested submit the form". */
const LEADS =
  /^(?:if|when|once|unless|until|in|within|at|on|for|with|without|as|after|before|by|from|via|through|during|om|när|efter|innan|inom|på|i|med|för|utan|vid|under) $/iu;
/** Several of a kind, as people without an "our" are named, in the language visitors are named in. */
const SEVERAL =
  /(?<!^(?:alway|sometime|perhap|afterward|thi|it|unles|\p{L}*selve|time|day|week|hour|minute|second))s$/iu;
const FLERA = /(?:er|ar|or|na)$/iu;

/** Whether the sentence gives its form to somebody else than those it is open to. */
function sentByOthers(sentence: string): boolean {
  const senders = [...sentence.matchAll(SENDER)];
  const several = /visitor/i.test(sentence)
    ? SEVERAL
    : /besökare/i.test(sentence)
      ? FLERA
      : undefined;
  return (
    senders.length > 0 &&
    senders.every(({ 1: after, 2: whose = "", 3: lead = "", 4: who = "", 5: first }) => {
      if (FROM_OUTSIDE.test(who) || LEADS.test(lead)) return false;
      // ", our status update and send an enquiry" ends a list; a new sender comes after an "and".
      if (first && after === ",") return false;
      if (/^(?:our|my|vår|våra|min|mina) $/i.test(whose)) return true;
      // "Homeowners request a quote" are visitors, unless visitors are named beside them, before or after.
      return several !== undefined && (whose !== "" || several.test(who));
    })
  );
}

const PHOTOS =
  /(?<!\p{L})(?:photos?|photographs?|pictures|images|foton?|bilder|(?:with|and|has|its) an? (?:picture|image))(?!\p{L})/iu;

const SHOWN =
  /(?<!\p{L})(?:visitors?|gallery|show(?:s|ing)?|sees?|besökare|galleri|visar?|ser?)(?!\p{L})/iu;

/** "A website for a builder with photos of finished houses": what a site has, its visitors see. */
function photosOnSite(sentence: string): boolean {
  const [, ...site] = sentence.split(
    /(?<!\p{L})(?:(?:web)?site|homepage|webbplats|webbsida|hemsida)(?!\p{L})/iu,
  );
  const [, ...has] = site.join(" ").split(/(?<!\p{L})(?=(?:with|med) )/iu);
  return PHOTOS.test(has.join(""));
}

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

/** What a form asks for beside who it is from: their name, how to reach them, a box to tick. */
const says = ({ name, type, byApp, formula }: FieldIR) =>
  !byApp &&
  !formula &&
  type.kind !== "relation" &&
  !(type.kind === "scalar" && ["email", "phone", "bool"].includes(type.name)) &&
  !(
    type.kind === "scalar" &&
    type.name === "string" &&
    /(?:name|namn|e-?mail|epost|phone|mobile|telefon|mobil)(?:address|adress|number|nummer)?$/i.test(
      name,
    )
  );

/**
 * Whether a record has room for what a visitor writes. A sign-up for an event or a newsletter has
 * none, whatever it is called.
 */
const takesWords = ({ ir }: App, model: string) =>
  ir.models.some((m) => m.name === model && m.fields.some(says));

/** Whether visitors can add this model's records somewhere they may open. */
const takesForm = (model: string, open: PageIR[]) =>
  open.some(
    (p) =>
      pageModel(p) === model ||
      p.contact?.keep === model ||
      p.sections.some((s) => s.form === model),
  );

function formMissing(app: App, said: string): Unkept | undefined {
  // Where people make their own account, what they send may be theirs once signed in, unless the
  // sentence says visitors do.
  const signsUp = app.auth?.signIn !== "none" && app.auth?.signIn.selfSignUp;
  const sentences = said.split(/[.!?\n]+/);
  const forms = sentences.flatMap((sentence, i) => {
    const sent =
      (!signsUp || /visitor|besökare/i.test(sentence)) &&
      [...sentence.matchAll(FORM_SENT)].some(
        (m) =>
          !BY_PHONE.test(sentence.slice(0, m.index)) &&
          !THEN_BY_PHONE.test(sentence.slice(m.index + m[0].length)),
      );
    if (sentByOthers(sentence)) return [];
    return sent || FORM_NAMED.test(sentence) ? [`${sentence}. ${sentences[i + 1] ?? ""}`] : [];
  });
  // One mention of a form that is kept to some, or not wanted, in its sentence or the next, is a
  // silence for all of them.
  const promises =
    forms.length > 0 && !forms.some((f) => CLOSED.test(f) || NEGATED.test(f) || LATER.test(f));
  if (!promises) return undefined;
  const open = openPages(app);
  const added = app.auth?.public.create ?? [];
  if (added.some((m) => takesForm(m, open) && takesWords(app, m))) return undefined;
  if (open.some((p) => p.contact?.to)) return undefined;
  const what = A_FORM;
  // Only for records the draft itself already lets visitors add. Opening one is the person's to say.
  if (!added.length || !open.length) return { what };
  // A record with a form of its own and no room to write is not offered a second form, only the room.
  const placed = added.filter((m) => takesForm(m, open));
  const room = placed.length
    ? `Visitors already have a form for ${placed.join(", ")}, with nowhere to write a message. When that is what visitors write to the team, give it a field for the message (addField, type text) and add no other form. `
    : "";
  const may = added
    .filter((m) => !placed.includes(m))
    .sort((a, b) => Number(takesWords(app, b)) - Number(takesWords(app, a)));
  const bare = may.filter((m) => !takesWords(app, m));
  if (!may.length) return { what, fix: `${room}${NO_ACCESS}` };
  const links = app.ir.models
    .filter((m) => may.includes(m.name))
    .flatMap((m) =>
      m.fields.filter((f) => f.type.kind === "relation").map((f) => `${m.name} has ${f.name}`),
    )
    .join(", ");
  return {
    what,
    fix: `${room}Visitors may already add ${may.join(", ")}, and no page they open has a form for it. When one of them is what visitors write to the team, add a contact section with it to a page they open (addSection, e.g. { "page": "${open[0]?.id}", "section": "contact", "form": "${may[0]}" }; removeSection first when the page has one without a form). ${bare.length ? `${bare.join(", ")} has nowhere to write a message: give it a text field first (addField), when it is the one. ` : ""}A form's model has no field that refers to another record${links ? `, and ${links}: take that field away first (removeField), when the message makes sense without it` : ""}. A new model would not do: visitors may not add to it. ${NO_ACCESS}`,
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
    .some(
      (one) => !CLOSED.test(one) && ((PHOTOS.test(one) && SHOWN.test(one)) || photosOnSite(one)),
    );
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

/** What the description and the app's own words promise, as one text; the app's own last. */
function promised({ ir, content }: App, description: string): string {
  const privacy = ir.pages
    .filter((p) => p.pattern.kind === "legal")
    .map((p) => content.pages[p.id]?.privacy?.custom ?? "");
  return [asked(description), ir.app.description ?? "", ...privacy].join("\n");
}

/**
 * What the app promises and does not have. `description` is the person's own, with the answers
 * folded in; the app's description, which its privacy page repeats as its purpose, counts too.
 */
export function unkeptPromises(
  files: Record<string, string | undefined>,
  description: string,
): Unkept[] {
  const app = read(files);
  if (!app) return [];
  const said = promised(app, description);
  const text = wanted(said);
  // Contact details and a form are for visitors: in an app for a team alone the words are about
  // its records.
  const visited =
    openPages(app).length > 0 || readDescription(asked(description)).visitors === "read";
  const found = [
    ...(visited ? [contactMissing(app, text), formMissing(app, said)] : []),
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
  if (!app || !PHOTOS.test(wanted(promised(app, description)))) return [];
  const open = openPages(app);
  const records = pictured(app, open)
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
