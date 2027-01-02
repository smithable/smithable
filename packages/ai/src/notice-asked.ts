// A mail notice the person asked for that the app does not have (T4773), found by rule and with no
// model: "we get an e-mail for each enquiry" once gave an app that mailed nobody, and nobody was told.
//
// A limit to know: this is a rule over words, in English and Swedish, and will miss wordings. It
// falls on the side of saying nothing: an address, an "Email us" button or a mail a visitor sends is
// no notice, and an app that has a mail that may be the one asked for gets no line.
import { channelsOf, type OutgoingIR, type SpecIR } from "@smithable/core";

const MAIL = "(?:e-?mails?|mails?)";
/** What makes the word before it something other than a mail that is sent. */
const NOT_A_THING = "(?!\\s+(?:address|button|link|field|form|code|list|template|signature))";
const WHEN = "(?:when|whenever|each\\s+time|every\\s+time|as\\s+soon\\s+as|once|after|if)";
const KIND = "(?:notification|notice|alert|reminder|confirmation)s?";

/** A notice to the person who asks: "email me when …", "a form that emails us". */
const TO_ME = [
  `${MAIL}\\s+(?:me|us)\\s+(?:${WHEN}|each|every)`,
  "(?:e-?mails|mails|notifies|alerts)\\s+(?:me|us)",
  `please\\s+${MAIL}\\s+(?:me|us)`,
  `(?:notify|alert)\\s+(?:me|us)`,
  "(?:mejla|maila|meddela|avisera)\\s+(?:mig|oss)",
];
/** A notice to someone: whose it is comes from the words before it. */
const TO_SOMEONE = [
  `(?:get|gets|receive|receives)\\s+(?:an?\\s+|the\\s+)?(?:${KIND}|${MAIL}${NOT_A_THING})`,
  "(?:be|get|gets|is|am|are)\\s+(?:notified|alerted|e-?mailed|mailed)",
  `an?\\s+${MAIL}\\s+${WHEN}`,
  `${MAIL}\\s+(?:the|an?|each|every|our)\\s+[\\p{L}-]+\\s+${WHEN}`,
  `${MAIL}\\s+${KIND}`,
  `${KIND}\\s+${MAIL}${NOT_A_THING}`,
  `${KIND}\\s+(?:by|via|through)\\s+${MAIL}`,
  "(?:får?|fås)\\s+(?:ett\\s+)?(?:mejl|mail|e-post(?:meddelande)?|avisering(?:ar)?)(?!\\s*adress)",
  "(?:ett\\s+)?(?:mejl|mail)\\s+(?:när|varje\\s+gång|så\\s+fort)",
];
const words = (patterns: string[]) =>
  new RegExp(`(?<![\\p{L}\\p{N}-])(?:${patterns.join("|")})(?![\\p{L}\\p{N}])`, "giu");
const MINE = words(TO_ME);
const SOMEONE = words(TO_SOMEONE);

const NO =
  /(?<!\p{L})(?:no|not|never|without|stop|remove|disable|off|don['’]t|doesn['’]t|inga|inte|utan|sluta)(?!\p{L})/iu;
/** Mail as the way a notice comes: "by email", "via SMS or e-mail"; not an address someone changes. */
const BY_MAIL = new RegExp(
  `(?<!\\p{L})(?:by|via|through|per|med)\\s+(?:an?\\s+)?(?:\\p{L}+\\s+(?:and|or|och|eller)\\s+)?(?:${MAIL}|mejl|e-post)(?!\\p{L})${NOT_A_THING}`,
  "iu",
);
const OTHER_CHANNEL = /(?<!\p{L})(?:push|sms|text(?:\s+message)?s?|slack)(?!\p{L})/iu;
const WE = /(?<!\p{L})(?:i|we|jag|vi)(?!\p{L})/giu;
const THEY =
  /(?<!\p{L})(?:they|he|she|customers?|clients?|visitors?|guests?|members?|users?|people|everyone|someone|somebody|anyone|buyers?|kunder(?:na)?|besökare|medlemmar(?:na)?)(?!\p{L})/iu;
/** Someone else mails us: "visitors can email us when they …", "when a customer emails us". */
const THEIRS = new RegExp(
  `${THEY.source}(?:\\s+(?:can|may|could|will|should|to|kan|ska))*\\s+$`,
  "iu",
);
/**
 * Someone else sends the mail: "customers can send us an email when …", "tenants can write …"; not
 * where we come in between: "when a customer sends an enquiry we get an email".
 */
const THEY_SEND = new RegExp(
  `(?:${THEY.source}(?:\\s+(?:can|may|could|will|should|to|kan|ska|att))*|(?<!(?:app|site|website|system|it)\\s+)(?<!\\p{L})(?:can|may|could|kan))\\s+(?:send|sends|write|writes|skickar?|skriver?|skriva)(?:\\s+(?!(?:we|i|vi|jag)(?!\\p{L}))[\\p{L}'’-]+){0,3}\\s+$`,
  "iu",
);
/** The mail is what sets something off, not what is asked for: "when we get an email, make a …". */
const TRIGGER = new RegExp(`(?<!\\p{L})(?:${WHEN}|när|om)(?:\\s+[\\p{L}'’-]+){0,2}\\s+$`, "iu");

/** How far back the words before a mail are read: a text without a full stop stays quick to read. */
const BEFORE = 200;

interface Asked {
  /** Whether it is the person who asks that wants it, where the words say so. */
  mine: boolean;
  /** Whether a mail is named, or any notice will do. */
  mail: boolean;
}

/** Each notice a text asks for, with the sentence that does and where in it the words begin. */
export function noticesAsked(text: string): { asked: Asked; sentence: string; at: number }[] {
  const all: ReturnType<typeof noticesAsked> = [];
  // One mark, not a run of them: a run would be tried again from each mark in it ("!!!!…").
  for (const sentence of text.split(/[.!?;\n](?:\s|$)/u)) {
    const byMail = BY_MAIL.test(sentence);
    const otherWay = OTHER_CHANNEL.test(sentence);
    for (const [pattern, mine] of [
      [MINE, true],
      [SOMEONE, false],
    ] as const)
      for (const found of sentence.matchAll(pattern)) {
        const before = sentence.slice(Math.max(0, found.index - BEFORE), found.index);
        if (NO.test(before.split(",").at(-1) ?? "") || NO.test(found[0])) continue;
        if (TRIGGER.test(before) || (mine && THEIRS.test(before))) continue;
        if (!mine && THEY_SEND.test(before)) continue;
        const mail = byMail || /mail|mejl|e-post/iu.test(found[0]);
        if (!mail && otherWay) continue;
        // "We see the enquiries and get an e-mail": ours, with nobody else named in between.
        const we = [...before.matchAll(WE)].at(-1);
        const ours = we !== undefined && !THEY.test(before.slice(we.index));
        all.push({ asked: { mine: mine || ours, mail }, sentence, at: found.index });
      }
  }
  return all;
}

/** The notice a text asks for, or undefined when it asks for none. */
export function noticeAsked(text: string): Asked | undefined {
  const asked = noticesAsked(text).map((n) => n.asked);
  return asked.find((a) => a.mine) ?? asked[0];
}

/** Whether an entry may be the notice asked for. */
function fits(entry: OutgoingIR, asked: Asked): boolean {
  if (asked.mail && !channelsOf(entry)?.includes("mail")) return false;
  if (!asked.mine) return true;
  // Not to whoever made the record, nor to an address on it: that is the customer's own.
  const to = entry.recipient;
  const made = "event" in entry.when && entry.when.event === "created";
  return !(
    (to?.kind === "owner" && made) ||
    to?.kind === "list" ||
    (to?.kind === "field" && to.via !== "user")
  );
}

/** The notice the text asks for and the app does not have, or undefined. */
export function noticeMissing(text: string, ir: SpecIR): Asked | undefined {
  const asked = noticeAsked(text);
  return asked && !ir.outgoing.some((entry) => fits(entry, asked)) ? asked : undefined;
}
