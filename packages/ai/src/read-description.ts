// An experiment (Johan, 2026-10-05): reading a first description without a model. Every decision
// a first build needs starts unknown; each word of the description either settles something or
// is left over. What is still unknown and matters becomes a question, never a guess: rather a
// question than a mistake. This file imports nothing, so scripts/bench-read.mjs runs it as it is.

export type Kind =
  | "booking"
  | "crm"
  | "invoicing"
  | "product"
  | "marketplace"
  | "status"
  | "records"
  | "api"
  | "support"
  | "kiosk"
  | "barbers"
  | "restaurant"
  | "builder"
  | "painter"
  | "business";

export interface Question {
  about: "kind" | "audience" | "visitors" | "languages";
  question: string;
  options: string[];
}

export interface Reading {
  /** Whether it was read at all: only English is, so far. */
  read: boolean;
  /** The app's shape: the starter that is its example. */
  kind?: Kind;
  /** Who signs in: only me, people I invite, or anyone who signs up. */
  audience?: "me" | "team" | "members";
  /** What anyone on the internet may do without signing in. */
  visitors?: "nothing" | "read";
  /** Something was answered: what visitors see is then only what was chosen (T4951). */
  answered?: boolean;
  /** For programs or an AI assistant rather than people at a screen. */
  api?: boolean;
  /** The kinds of record the description names, as it names them. */
  things: string[];
  /**
   * Items of its list that no word list knows ("shopping lists", but also "SMS reminders"):
   * perhaps a thing to keep, perhaps a wish. Their words stay left over: asked, never built.
   */
  maybe: string[];
  /** What a record holds, where the description says so (price, photos, who handles it). */
  fields: string[];
  /** Words nothing accounted for. */
  leftover: string[];
  /** What must be asked before building. */
  questions: Question[];
  /** How each word was read, for the report. */
  trace: { word: string; as: string }[];
}

// A language's name as a description may write it (in English, in itself, in Finnish), and two
// named together, as packages/ai/src/language.ts reads them for the draft.
const LANGUAGES = "english|engelska|englanti|swedish|svenska|svensk|ruotsi|ruotsiksi";
const LANGUAGE_WORD = new RegExp(`\\b(${LANGUAGES})\\b`, "i");
const TWO_LANGUAGES = new RegExp(
  `\\b(${LANGUAGES})\\s*(?:,|and|och|ja|&|\\+)\\s*(?:also\\s+|även\\s+|också\\s+)?(${LANGUAGES})\\b`,
  "i",
);

const set = (words: string) => new Set(words.split(/\s+/).filter(Boolean));

// Short words of English that say nothing about the app.
const STOP = set(`a an the and or but of to for in on at by with from as is are be been was were
  can could may should will would that this these those so it its they them their there here
  where which who what when how each every one all any some no not still also other others
  than then into about up out off over under more most less very just only own new do does did
  has have had get gets got you your he she his her if while per via etc`);

// Words every app description has: they settle nothing and are not left over.
const GENERIC = set(`app application tool system software program solution platform
  need want like keep manage managing hold store know small
  little local simple basic good nice thing stuff way one single whole together page board
  desk work month year week day longer front-page shared kept written second-hand invite
  invited behind`);

// The app's shape, by the words that are evidence for it.
const KIND: Record<string, [Kind, number][]> = {};
const cue = (kind: Kind, weight: number, words: string) => {
  for (const w of words.split(/\s+/).filter(Boolean))
    KIND[w] = [...(KIND[w] ?? []), [kind, weight]];
};
cue("booking", 3, "booking book reservation reserve appointment registration");
cue("booking", 2, "lesson class schedule timetable slot session stylist salon studio teacher");
cue("crm", 3, "crm lead deal pipeline prospect");
cue("crm", 2, "sales contact follow-up followup customer");
cue("crm", 1, "client company");
cue("invoicing", 3, "invoice invoicing billing bill quote quoted");
cue("invoicing", 2, "payment paid unpaid pay");
cue("invoicing", 1, "client fee");
cue("marketplace", 3, "marketplace sell selling sale swap lend lending borrow claim");
cue("marketplace", 2, "post offer listing ad advert market buy job");
cue("product", 3, "release-planning");
cue("status", 3, "status status-page uptime outage incident downtime maintenance");
cue("status", 1, "down service");
cue("records", 3, "collection catalogue catalog log register archive inventory");
cue("records", 2, "sighting museum recipe list record");
cue("api", 3, "backend assistant chatbot bot");
cue("support", 3, "support helpdesk help-desk case");
cue("support", 2, "inbox agent reply");
cue("support", 1, "request");
cue("kiosk", 3, "takeaway take-away food-truck truck pre-order preorder hatch");
cue("kiosk", 2, "dish dishes pick-up pickup");
cue("kiosk", 1, "menu");
cue("restaurant", 4, "restaurant bistro");
cue("restaurant", 1, "lunch dinner");
cue(
  "barbers",
  3,
  "barber barbers barbershop hairdresser hairdressers salon appointment appointments",
);
cue("barbers", 2, "haircut haircuts physiotherapist therapist clinic massage");
cue("barbers", 1, "slot slots");
cue(
  "builder",
  3,
  "builder builders joinery joiner joiners carpenter carpenters carpentry contractor tradesman estimate estimates",
);
cue("builder", 2, "renovation renovations enquiry enquiries plumber electrician roofer");
cue("painter", 4, "painter painters painting decorator decorators");
cue("painter", 2, "facade facades repaint repainting wallpaper");
cue("business", 3, "business businesses florist florists storefront");
// Generic words only tip the balance: a trade named beside them keeps its own starter.
cue("business", 1, "company firm employees");

// Who it is for. "My" and "our" say whose it is, which is the app's audience only for an app
// that looks inward (my clients, our pipeline): "my shop" and "our workshops" are a business
// with customers. A word for a group that works together says more.
const ME = set("i my me mine myself");
const OURS = set("our we us");
const TEAM = set(`team staff colleague office club society family internal crew department
  employee coworker band`);
// People outside. With a word for doing something themselves they sign up and add their own;
// with a word for looking they are visitors, which makes what they look at open.
const PEOPLE = set(`member neighbor neighbour customer anyone people everybody everyone resident
  visitor folk guest user patient tenant parent volunteer supporter fan donor subscriber
  applicant buyer seller participant client`);
// (Words that are as often a thing as a doing, "order", "report", "review", are not here.)
const CONTRIBUTE = set(`post sell lend borrow offer claim book pick register apply upload
  submit swap themselves suggest vote rent buy pay reserve sign-up`);
const LOOK = set("check browse see look view read follow find");
// What the app must do beyond keeping records (T846): mail or messages out, other programs
// asking it, checks on a schedule, tracking. Never generic: a build without them misses a
// capability (mail, API access, a timer), so each is left over for the builder or asked.
const DOES = set(`send mail email notify remind reminder alert text sms slack post-to query api
  sync export import integrate webhook track tracking monitor ping`);
// A kind word that is also the record people keep (T846): it settles the kind and stays a
// thing. Words that only name the shape (chatbot, assistant) are not here.
const KIND_THINGS = set("session lesson slot menu dish listing case incident outage recipe");
// Whose records a look is at: the lookers' own, which they sign in to see.
const OWN = set("their his her own");

/**
 * The words (by their place among the description's words) that are a look at the lookers' own
 * records: a possessive up to four words on, in the same clause (not past a comma, a full stop
 * or "and"), as in "our clients can see all of their invoices".
 */
function lookingAtOwn(description: string): Set<number> {
  const tokens = description.match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*|[,.;:!?]/gu) ?? [];
  const own = new Set<number>();
  let at = -1;
  tokens.forEach((token, i) => {
    if (!/^[\p{L}\p{N}]/u.test(token)) return;
    at++;
    if (!LOOK.has(stem(token))) return;
    for (const next of tokens.slice(i + 1, i + 5)) {
      const word = next.toLowerCase();
      if (!/^[\p{L}\p{N}]/u.test(next) || word === "and") return;
      if (OWN.has(word)) {
        own.add(at);
        return;
      }
    }
  });
  return own;
}
// What anyone may see.
const OPEN = set("public site website online");
const CLOSED = set("internal private");
const NOT = set("nothing not no never without nobody");
// Words for the people of a team are who uses it, never a thing it keeps.
const NOT_THINGS = set("team colleague staff member");
// Shapes that face outward: who signs in and what is seen are never taken from "my" or "our".
const OUTWARD = new Set<string>(["booking", "marketplace", "status", "restaurant"]);

// Things people keep records of, by the word they use (singular).
const THING = set(`customer client contact company lead deal follow-up invoice payment quote
  booking appointment class teacher instructor lesson pupil student stylist service tool item
  product ingredient supplier job application team player match talk speaker attendee ticket
  recipe incident outage maintenance update component album artist object fuel visit guest
  sighting species plot shoot project task note order member event habit check-in streak
  case request message reply
  household colleague neighbor translator freelancer schedule blog catalog catalogue line
  picture contact-form`);
// What a record holds.
const FIELD = set(`price cost fee amount photo picture image date time place location
  condition priority result score story description level quantity stock answer answered choice
  meal status seating plan waiting weekly monthly yearly daily planned free`);
// Clauses that say what a record holds: "who handles them", "what I paid".
const CLAUSE: [RegExp, string][] = [
  [/\bwho (handles?|follows? up|has|saw|is responsible)\b/, "who (a person)"],
  [/\bwhat (i|we|they|it) (paid|cost|costs|quoted|owe)\b/, "an amount"],
  [/\bwhat is (still )?(unpaid|paid|open|done|down)\b/, "a state"],
  [/\bwho has answered\b/, "a state"],
  [/\bwhen it is back\b/, "a time"],
  [/\bwhat each one practi[sc]es\b/, "a text"],
  [/\bwho they are\b/, "a name"],
  [/\bwhich \w+ work\b/, "a state"],
];
const NUMBER = set("one two three four five six seven eight nine ten dozen");

/** A word as the lists hold it: lower case, singular, without a possessive. */
export function stem(word: string): string {
  let w = word.toLowerCase().replace(/[’']s$/, "");
  if (/^(species|series|news|status|business|address|class|access)$/.test(w)) return w;
  if (w.length > 4 && w.endsWith("ies")) w = `${w.slice(0, -3)}y`;
  else if (/(ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  return w;
}

// Short words of English that any sentence about an app has a few of (language.ts's test).
const ENGLISH = set(`a an the and or but of to for in on at by with from as is are be can may
  should will who what when where which that this these those our we us you your my i it its
  their they them so one each every all any some no not`);

// Two words that are one thing, joined before the words are read.
const PHRASES: [RegExp, string][] = [
  [/\bcontact forms?\b/gi, "contact-form"],
  [/\bsigns? up\b/gi, "sign-up"],
  [/\bfront page\b/gi, "front-page"],
  [/\bsecond hand\b/gi, "second-hand"],
  [/\bhelp ?desk\b/gi, "help-desk"],
  [/\bstatus pages?\b/gi, "status-page"],
  // Phrases whose small words carry the meaning (T846): a reminder, a capacity, a link between
  // two people, a schedule.
  [/\bfollow(?:s|ing)? ?ups?\b/gi, "follow-up"],
  // The capacity joined, the record it counts kept as its own word (it may settle the kind).
  [/\bat most (\w+) per (\w+)\b/gi, "at-most-$1-per $2"],
  [/\bwho((?:\s+\w+){0,4})\s+owes\s+whom\b/gi, "who-owes-whom$1"],
  // Other programs asking the app (an API).
  [/\bother (programs|systems|apps|tools)\b/gi, "other-$1"],
  [/\bevery (minute|hour|day|morning|evening|night|week|month)\b/gi, "every-$1"],
  [/\bposts? (?=(?:\w+ ){0,3}to (?:slack|teams|discord|email|mail)\b)/gi, "post-to "],
];
// A check on a schedule ("checks our servers every minute") is something the app does.
const SCHEDULE =
  /\bevery-(minute|hour|day|morning|evening|night|week|month)\b|\b(hourly|daily|nightly|weekly)\b/i;

const AUDIENCE = {
  question: "Who will sign in to it?",
  options: { "Only me": "me", "People I invite": "team", "Anyone who signs up": "members" },
} as const;
const VISITORS = {
  question: "Should people see anything without signing in?",
  options: ["No, nothing", "Yes, they can look", "Yes, and they can send a form"],
};

/** A description as `describedWith` folds it: the person's own words, and each answer with its question. */
function answersIn(given: string): {
  own: string;
  answers: { question: string; answer: string }[];
} {
  const [own = "", ...rest] = given.split("\n\nAnswers:\n");
  const answers = rest
    .join("\n")
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const [, question, answer] = /^- (\(\d+\)|[^?]*\?) (.*)$/.exec(line) ?? [];
      return { question: question ?? "", answer: answer ?? line.replace(/^- /, "") };
    });
  return { own, answers };
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.toLowerCase();
const NO = /^(no|nope|not|nobody|nothing|none|never|nej|ingen|inget|ei)(?!\p{L})/iu;
const YES = /^(yes|yeah|yep|sure|ja|kyllä)(?!\p{L})/iu;

const has = (text: string, ...sets: Set<string>[]) =>
  (text.match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu) ?? []).some((w) =>
    sets.some((words) => words.has(stem(w))),
  );
/**
 * What the answers settle, and the words left to read for the rest: a question's words count only
 * with a yes. What visitors see is never read from the words of a question or an answer (T4951): it
 * is `open` by one thing alone, our own question answered with one of its own yes choices.
 */
function heard(given: string): {
  own: string;
  said: string;
  audience?: Reading["audience"];
  answered: boolean;
  open: boolean;
} {
  const { own, answers } = answersIn(given);
  const said = [own];
  let audience: Reading["audience"];
  let open = false;
  for (const { question, answer } of answers) {
    if (same(question, VISITORS.question)) {
      open = VISITORS.options.some((option) => YES.test(option) && same(answer, option));
      continue;
    }
    const numbered = /^\(\d+\)$/.test(question);
    const signsIn = Object.entries(AUDIENCE.options).find(([option]) => same(answer, option));
    if (signsIn && (numbered || same(question, AUDIENCE.question))) audience = signsIn[1];
    else if (YES.test(answer) && !numbered) said.push(`${question} ${answer}`);
    else said.push(answer.replace(NO, ""));
  }
  const answered = answers.length > 0;
  return { own, said: said.join("\n"), ...(audience ? { audience } : {}), answered, open };
}

/** The person's own words: the description and what they answered, without what they were asked. */
export function ownWords(given: string): string {
  return heard(given).said;
}

/**
 * Reads a description, with the answers folded into it (`describedWith`) read as answers. Once
 * something was answered, visitors see nothing unless our own question was answered yes, whatever
 * else is said: closed by mistake costs its owner a click, open by mistake shows people's records.
 */
export function readDescription(given: string): Reading {
  const { own, said, audience, answered, open } = heard(given);
  if (!answered) return readWords(given);
  const kept = !open || readWords(own, { visitors: "read" }).visitors !== "read";
  const settled = {
    ...(audience ? { audience } : {}),
    visitors: kept ? "nothing" : "read",
  } as const;
  return { ...readWords(said, settled), visitors: settled.visitors, answered };
}

// Who may look, said in the passive: "can be viewed by registered members". It closes unless it is
// plainly anyone, so that an audience no list knows closes too; "viewed by week" names none.
const SEEN_BY =
  /\b(?:seen|viewed|viewable|browsed|read|readable|looked at|visible|shown|accessed|shared|restricted) (?:only )?(?:by|to|for|with) /gi;
const OPEN_TO = /\b(?:available|accessible|open|limited|reserved) (?:only )?(?:to|for) /gi;
const SEEN_ONCE = /\b(?:visible|viewable|shown|accessible) (?:only )?(?:after|once|when|if)\b/i;
/** Whether the next few words name people. */
const names = (whom: string) =>
  has(whom.split(/\s+/, 4).join(" "), PEOPLE, TEAM, ME) && !PLAINLY_ANYONE.test(whom);
const PLAIN_END =
  "(?=$|[.,;:!?)\\n]| (?:and|or|online|to (?:see|view|browse|read|look)|who (?:wants?|visits?)|on the (?:internet|web)|without|at any time)\\b)";
const PLAINLY_ANYONE = new RegExp(
  `^(?:all )?(?:the )?(?:anyone|anybody|everyone|everybody|people|visitors?|(?:general )?public|whole world|world|all)${PLAIN_END}`,
  "i",
);
const NOT_WHO = new RegExp(
  `^(?:the )?(?:category|date|day|week|month|year|name|type|price|place|area|topic)${PLAIN_END}`,
  "i",
);
const after = (text: string, form: RegExp) =>
  [...text.matchAll(form)].map((found) => text.slice(found.index + found[0].length));
const passiveLimit = (text: string) =>
  SEEN_ONCE.test(text) ||
  after(text, SEEN_BY).some((whom) => !PLAINLY_ANYONE.test(whom) && !NOT_WHO.test(whom)) ||
  // "Open for lunch", "available to rent": it closes where it names people, or a "the" or "our".
  after(text, OPEN_TO).some(
    (whom) =>
      names(whom) || (/^(?:the|our|my|its|their) /i.test(whom) && !PLAINLY_ANYONE.test(whom)),
  );
/** "Only for registered members", "members only": people named within the next few words. */
const onlyFor = (text: string) =>
  after(text, /\bonly (?:by|to|for) /gi).some(names) ||
  [...text.matchAll(/\b([a-z]+)[- ]only\b(?! (?:see|view|browse|read|look)\b)/gi)].some(
    ([, whom = ""]) => has(whom, PEOPLE, TEAM, ME),
  );
/** "Registered members can view it": people let in, not anyone. */
const LET_IN =
  /\b(?:registered|approved|invited|verified|paying|selected|authori[sz]ed|trusted|signed[- ]in|logged[- ]in) [a-z-]+ (?:can |may |will )?(?:see|view|browse|read|look)\b/i;
const SIGNED_IN_TO_LOOK =
  /\b(?:sign|log)(?:s|ed|ging|ing)?[- ](?:in|up) to (?:see|view|browse|read|look)\b|\b(?:after|once|when|by) (?:they |you )?(?:are |have )?(?:sign|log)(?:s|ed|ged|ging|ing)?[- ](?:in|up)\b/i;
// "People I invite can see it", "visible to anyone with an account".
const CHOSEN =
  "(?:people|anyone|anybody|everyone|everybody|those|visitors) (?:(?:i|we) (?:invite|choose|pick|let in)|who (?:signs?|logs?)[- ](?:in|up)|(?:with|who (?:has|have)) an? (?:account|login|password|invitation)|(?:in|from|at|of) (?:our|my) [a-z-]+)";
const CHOSEN_LOOK = new RegExp(
  `\\b(?:by|to|for) ${CHOSEN}|\\b${CHOSEN} (?:can |may |will )?(?:see|view|browse|read|look)\\b`,
  "i",
);
const toSome = (text: string) =>
  SIGNED_IN_TO_LOOK.test(text) ||
  CHOSEN_LOOK.test(text) ||
  LET_IN.test(text) ||
  passiveLimit(text) ||
  onlyFor(text);

/** Whether the words before a look keep it to some people: "only people I invite can". */
function onlySome(before: string[]): boolean {
  const at = before.findLastIndex(
    (w, i) => w.toLowerCase() === "only" && before[i - 1]?.toLowerCase() !== "not",
  );
  // Up to this look, not an earlier one's: "members only see their own; staff see all".
  const whom = before.slice(at + 1).join(" ");
  return at !== -1 && has(whom, PEOPLE, TEAM, ME) && !has(whom, LOOK);
}

function readWords(given: string, settled: Pick<Reading, "audience" | "visitors"> = {}): Reading {
  const description = PHRASES.reduce((text, [phrase, as]) => text.replace(phrase, as), given);
  const words = description.match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu) ?? [];
  const ownLooks = lookingAtOwn(description);
  const reading: Reading = {
    read: false,
    things: [],
    maybe: [],
    fields: [],
    leftover: [],
    questions: [],
    trace: [],
    ...settled,
  };
  // English by the description as written, before its phrases were joined.
  const written = given.match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu) ?? [];
  const english =
    written.length >= 4 &&
    written.filter((w) => ENGLISH.has(w.toLowerCase())).length / written.length >= 0.15;
  if (!english) return reading;
  reading.read = true;

  const text = description.toLowerCase();
  const cateringTruck = /\bfood[- ]truck\b/.test(text) && /\bcater(?:ing)?\b/.test(text);
  const votes = new Map<Kind, number>();
  const who = { me: 0, ours: 0, team: 0, people: 0, contribute: 0, look: 0 };
  let open = 0;
  let closed = 0;
  let limited = toSome(text);
  // Clauses first: their words are accounted for together.
  const inClause = new Set<number>();
  for (const [pattern, holds] of CLAUSE) {
    const found = pattern.exec(text);
    if (!found) continue;
    reading.fields.push(holds);
    let at = 0;
    words.forEach((w, i) => {
      const start = text.indexOf(w.toLowerCase(), at);
      at = start + w.length;
      if (start >= found.index && start < found.index + found[0].length) inClause.add(i);
    });
  }
  words.forEach((word, i) => {
    const w = stem(word);
    const as: string[] = [];
    if (
      cateringTruck &&
      ((w === "food" && /^truck$/i.test(words[i + 1] ?? "")) || /^cater(?:ing)?$/.test(w))
    )
      as.push("generic");
    if (inClause.has(i)) as.push("clause");
    // "Books" are things one reads; "book" and "booking" are what one does.
    const cues = /^books$/i.test(word) ? [] : (KIND[w] ?? []);
    for (const [kind, weight] of cues) {
      votes.set(kind, (votes.get(kind) ?? 0) + weight);
      as.push(`${kind} +${weight}`);
    }
    if (ME.has(w)) {
      who.me++;
      as.push("me");
    }
    if (OURS.has(w)) {
      who.ours++;
      as.push("ours");
    }
    if (TEAM.has(w) || /-person$/.test(w)) {
      who.team++;
      as.push("team");
    }
    // Sending, other programs, a check on a schedule, tracking: done by the app, left over.
    const does =
      DOES.has(w) ||
      // A check with its schedule in the words after it: "checks our servers every minute".
      (w === "check" && SCHEDULE.test(words.slice(i, i + 8).join(" "))) ||
      /^(every|at-most|who-owes|other)-/.test(w);
    if (does) as.push("does");
    // Looking at their own ("our clients see their invoices"): people who sign in, not visitors.
    if (does) {
      // not a look
    } else if (LOOK.has(w) && ownLooks.has(i)) as.push("own");
    else if (
      LOOK.has(w) &&
      words
        .slice(Math.max(0, i - 4), i)
        .some(
          (x, j, near) =>
            (NOT.has(x.toLowerCase()) || x.toLowerCase() === "cannot" || /n[’']t$/i.test(x)) &&
            near[j + 1]?.toLowerCase() !== "only",
        )
    ) {
      // "Must not see", "can't view", "cannot be able to see": a look said not to happen is a word
      // for closed (T2452); "not only see … but" is no denial.
      closed++;
      as.push("closed");
    } else if (LOOK.has(w) && onlySome(words.slice(Math.max(0, i - 8), i))) {
      // "Only members can see the recipes": some may, so not anyone (T4951).
      limited = true;
      as.push("closed");
    } else if (LOOK.has(w)) {
      who.look++;
      as.push("looks");
    }
    if (PEOPLE.has(w)) {
      who.people++;
      as.push("people");
    }
    if (CONTRIBUTE.has(w)) {
      who.contribute++;
      as.push("adds");
    }
    if (OPEN.has(w)) {
      // "Nothing public", "not online": said to be closed.
      const before = words.slice(Math.max(0, i - 2), i).map((x) => x.toLowerCase());
      if (before.some((x) => NOT.has(x))) {
        closed++;
        as.push("closed");
      } else {
        open++;
        as.push("open");
      }
    }
    if (CLOSED.has(w)) {
      closed++;
      as.push("closed");
    }
    if (
      (THING.has(w) || KIND_THINGS.has(w) || (cateringTruck && w === "stop")) &&
      !NOT_THINGS.has(w)
    ) {
      if (!reading.things.includes(w)) reading.things.push(w);
      as.push("thing");
    }
    if (FIELD.has(w)) {
      if (!reading.fields.includes(w)) reading.fields.push(w);
      as.push("field");
    }
    // A word in capitals as written (IT, HR) is a name, never a stop word (T846).
    const capitals = word.length > 1 && word === word.toUpperCase() && /\p{Lu}/u.test(word);
    // AI says nothing of the app however it is written.
    if (
      !as.length &&
      ((!capitals && (STOP.has(w) || STOP.has(word.toLowerCase()) || NOT.has(w))) || w === "ai")
    )
      as.push("stop");
    if (!as.length && !capitals && (GENERIC.has(w) || NUMBER.has(w) || /^\d+$/.test(w)))
      as.push("generic");
    if (!as.length || does) reading.leftover.push(word.toLowerCase());
    reading.trace.push({ word, as: as.join(", ") || "?" });
  });

  // An item of the list after ":" or "with" that no word list knows may be a thing to keep or
  // a wish ("shopping lists", "SMS reminders"): noted as it was written, and still left over.
  const colon = text.indexOf(":");
  const withAt = text.indexOf(" with ");
  const starts = [colon, withAt === -1 ? -1 : withAt + " with ".length - 1].filter((i) => i !== -1);
  const listed = starts.length ? text.slice(Math.min(...starts) + 1) : "";
  for (const item of listed.split(/,|;|\.|\band\b|\bor\b/)) {
    const parts = (item.match(/[\p{L}\p{N}][\p{L}\p{N}’'-]*/gu) ?? []).filter(
      (w) => !STOP.has(w) && !STOP.has(stem(w)),
    );
    if (parts.length === 0 || parts.length > 3) continue;
    if (parts.some((w) => reading.leftover.includes(w)))
      reading.maybe.push(parts.map(stem).join(" "));
  }

  // The shape: the kind with the most evidence, when it is clearly ahead.
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  const [first, second] = ranked;
  if (first && first[1] >= 2 && (!second || first[1] >= second[1] + 2)) reading.kind = first[0];
  // "A status page for our API": the API is what it reports on, not what it is.
  if (votes.get("api")) {
    const rest = ranked.filter(([k]) => k !== "api");
    if ((votes.get("api") ?? 0) >= 3) {
      reading.api = true;
      reading.kind = "api";
    } else if (rest[0]) reading.kind = rest[0][0];
  }
  // Things to keep and no real evidence for any other shape (a single weak word is none): the
  // plain one, a list of records.
  if (!reading.kind && (first?.[1] ?? 0) < 2 && reading.things.length > 0) reading.kind = "records";
  if (!reading.kind)
    reading.questions.push({
      about: "kind",
      question: "What is the app mostly for?",
      options: [
        "Taking bookings",
        "Customers and sales",
        "Sending invoices",
        "People posting things for others",
        "Showing whether something works",
        "Keeping a collection or a log",
        "Records for a program or an AI assistant",
      ],
    });

  // People posting for each other is what a marketplace is. The same words about a team
  // (a crew that lends out its equipment) may be a plain log: asked, not guessed.
  const outsiders = who.people > 0 && who.contribute > 0;
  if (
    reading.kind === "marketplace" &&
    who.people === 0 &&
    who.team + who.ours + who.me > 0 &&
    !text.includes("marketplace")
  ) {
    reading.kind = undefined;
    reading.questions.push({
      about: "kind",
      question: "Do people offer things to each other in it, or is it a list you keep?",
      options: ["People offer things to each other", "A list we keep"],
    });
  }

  // What anyone may see. A word for closed wins; a word for open, or people from outside who
  // look at it, make it open.
  // Both said ("a public calendar … rehearsal notes stay private"): about different things,
  // perhaps, so asked rather than one word winning (T2505, row 30 of T2510).
  const both = closed > 0 && open > 0;
  if (limited) reading.visitors = "nothing";
  // A yes opens nothing where the description itself says something stays private.
  else if (settled.visitors) reading.visitors = closed ? "nothing" : settled.visitors;
  else if (!both && closed) reading.visitors = "nothing";
  else if (!both && (open || (who.people > 0 && who.look > 0))) reading.visitors = "read";

  // Who signs in. People from outside who do something themselves sign up; a group that works
  // together is invited; a status page is written by its team. "My" and "our" count only for a
  // shape that looks inward.
  const outward =
    reading.kind === undefined ||
    OUTWARD.has(reading.kind) ||
    (reading.kind === "kiosk" && cateringTruck);
  if (settled.audience) reading.audience = settled.audience;
  else if (outsiders) reading.audience = "members";
  else if (who.team) reading.audience = "team";
  else if (reading.kind === "status") reading.audience = "team";
  else if (!outward && who.ours) reading.audience = "team";
  else if (!outward && who.me) reading.audience = "me";
  else if (reading.kind === "booking" && reading.visitors === "read") reading.audience = "members";
  if (reading.api && !reading.audience) reading.audience = "me";

  // Nothing said about being seen: closed, when it looks inward or a group that works together
  // uses it. A status page may be either, and a place to book or to post is for others: asked.
  if (
    reading.visitors === undefined &&
    !both &&
    reading.kind !== undefined &&
    reading.kind !== "status"
  ) {
    if (reading.api || (!outward && reading.audience) || (who.team > 0 && !outsiders))
      reading.visitors = "nothing";
  }

  if (!reading.audience && reading.kind !== undefined)
    reading.questions.push({
      about: "audience",
      question: AUDIENCE.question,
      options: Object.keys(AUDIENCE.options),
    });
  if (reading.visitors === undefined && (reading.kind !== undefined || both))
    reading.questions.push({
      about: "visitors",
      question: VISITORS.question,
      options: [...VISITORS.options],
    });
  // A language named, but not two together ("for our Swedish customers", "in Swedish"): which
  // the app is in is asked (languages.md §6 step 6). Two named together the draft settles, and
  // an answer naming two ("Swedish and English") is read the same way.
  if (LANGUAGE_WORD.test(given) && !TWO_LANGUAGES.test(given))
    reading.questions.push({
      about: "languages",
      question: "Which languages should the app be in?",
      options: ["English", "Swedish", "Swedish and English", "English and Swedish"],
    });
  return reading;
}

// Words that open a description but name nothing: "A small app: …", "My shop – …".
const NOT_A_NAME = set(`a an my our this that its their your app apps application tool system
  idea plan website site page`);

/**
 * The app's name when the description gives one (T826), by its shape only: a short name in
 * capitals before a colon or a dash ("Northside FC: a members app"), or after "called", "named" or
 * "for" ("a booking app for Studio Nord"). Undefined when none is given: no name is invented.
 */
export function nameFrom(description: string): string | undefined {
  const name =
    "([\\p{Lu}0-9][\\p{L}\\p{N}’'&.-]*(?:\\s+(?:[\\p{Lu}0-9][\\p{L}\\p{N}’'&.-]*|of|and|&)){0,4})";
  const tidy = (found: string | undefined) => {
    const words =
      found
        ?.trim()
        .replace(/[.’']+$/u, "")
        .split(/\s+/) ?? [];
    while (words.length && /^(of|and|&)$/.test(words.at(-1) ?? "")) words.pop();
    if (!words.length || NOT_A_NAME.has((words[0] ?? "").toLowerCase())) return undefined;
    return words.join(" ");
  };
  const lead = new RegExp(`^\\s*${name}\\s*(?::|\\s[-–—])\\s+\\S`, "u").exec(description);
  if (lead) {
    const found = tidy(lead[1]);
    if (found) return found;
  }
  const called = new RegExp(`\\b(?:called|named)\\s+["“”']?${name}`, "u").exec(description);
  if (called) return tidy(called[1]);
  const forWhom = new RegExp(`\\bfor\\s+(?:the\\s+)?${name}`, "u").exec(description);
  // After "for", a name of two words or more (Studio Nord): one word is as often a platform or a
  // team (for Android, for HR) as a name.
  const after = forWhom ? tidy(forWhom[1]) : undefined;
  return after && after.split(/\s+/).length >= 2 ? after : undefined;
}

/**
 * Whether the people who sign in share the described records or each keeps their own (T2505),
 * read without a model and never from a field's or a role's name. The rule: own when the
 * description says a record is its writer's alone ("their own", "only the writer", "visible only
 * to its author", "for me alone", "personal", "confidential", "never share", "not visible to
 * other …"); shared when it says, and nothing says that, that several people read or work on the
 * same records ("shares", "the same entry", "used by every", or "one", "single", "whole" beside
 * "both", "every", "all", "among", "two", "shifts"); undefined, which is asked and never guessed,
 * when it says neither, or says "share" beside a writer's own (two kinds of record, perhaps).
 * Only to tell when the question is worth asking: "shared" from words never makes records shared;
 * only a person's answer does (packages/cli/src/new.ts, keptOwn).
 */
export function readSharing(given: string): "shared" | "own" | undefined {
  const { own, sharedOutright, sharedByCount } = sharingWords(given);
  if (own) return sharedOutright ? undefined : "own";
  return sharedOutright || sharedByCount ? "shared" : undefined;
}

/**
 * Whether the description says both (T3269): some records a writer's own and some read by all
 * ("customers only see their own requests; staff see all requests"), which is a rule per role,
 * not one of the two answers. Read from the same words as readSharing, never from a role's name.
 */
export function readsBothSharings(given: string): boolean {
  const { own, sharedOutright } = sharingWords(given);
  return own && sharedOutright;
}

function sharingWords(given: string) {
  const text = given.toLowerCase();
  const own = [
    /\bown\b/,
    /\bonly (?:i|me|the writer|its writer|the author|its author|the person who)\b/,
    /\bonly (?:to|by) (?:its|the|their|his|her) (?:writer|author|owner|maker|creator)\b/,
    /\bbelongs? to (?:its|the|their|his|her) (?:writer|author|owner|maker|creator)\b/,
    /\b(?:just |only )?for me\b/,
    /\bme alone\b/,
    /\bone-person\b/,
    /\bprivate to\b/,
    /\b(?:personal|individual|confidential)\b/,
    /\b(?:never|not|n't|no one may|nobody may) share\b/,
    /\bnot (?:be )?(?:visible|shown|readable) to (?:the )?other\b/,
    /\bno other \w+ (?:can|may|sees?)\b/,
    /\beach \w+ (?:keeps|has|writes|gets)\b/,
  ].some((r) => r.test(text));
  // Said outright: several people on the same records.
  const sharedOutright = [
    /(?<!never |not |n't )\bshares?\b/,
    /\bshared (?:among|by|between|with)\b/,
    /\bused by (?:every|all|both)\b/,
    /\bevery \w+ uses\b/,
    /\bsees? (?:all|every)\b/,
  ].some((r) => r.test(text));
  // Said by a count beside several people: one log, both clerks.
  const several = /\b(?:both|every|everyone|all|among|two|shifts?|turns|together)\b/.test(text);
  const sharedByCount =
    /\bthe same (?:entry|entries|record|records|ticket|tickets|list|log|chart|register)\b/.test(
      text,
    ) ||
    (several && /\b(?:one|single|whole|same)\b(?!-)/.test(text));
  return { own, sharedOutright, sharedByCount };
}
