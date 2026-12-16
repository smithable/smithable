// Which labels name a service of the site, and no person (T3668). "Theory Test" has a person's
// shape, and so has "Gale West". Only a phrase built as a service's name is one: words that say
// which, then what is sold or booked. Any other label is a person's, with every word of it.

/** Says which: "Theory", "Class Booking". None is a first name; in doubt a word is left out. */
const WHICH = new Set(
  (
    "appointment automatic beginner block-booking booking car class course customer delivery driving event exam " +
    "insurance intensive lesson membership motorway online order payment practical product project refresher " +
    "rental repair service student theory ticket training treatment vehicle workshop"
  ).split(" "),
);
/** What is sold or booked. None is a last name ("Register" and "Sessions" are, so neither is here). */
const WHAT = new Set(
  (
    "appointments availability booking bookings booking-line cancellations classes course courses discounts " +
    "enquiries equipment exam exams invoices lesson lessons membership offers orders packages payments prices " +
    "pricing products projects rentals repairs reservations services test tests tickets timetable training " +
    "tuition vouchers workshops"
  ).split(" "),
);

/**
 * The training for an occupation, whole ("Driver Instructor Training"): the only phrases with a
 * role word. With any other word before, between or after, the role stays part of a name.
 */
const OCCUPATION_TRAINING =
  /^(?:driver|driving|fitness|swimming|yoga) instructor (?:training|courses?)$/u;

/** Names of lessons and ways to pay that no rule builds, each whole and as it stands. */
const PHRASES = new Set(["pass plus", "pay as you learn", "show me tell me"]);

/** "Contact Us Before it is too late": a call to write, whose last two words are no name. */
export const CONTACT_US = /^contact us (?:before|now|today)$/iu;

/** Whether a word says which service: a role after it is an occupation's ("Driving Instructor"). */
export const saysWhich = (word: string) =>
  WHICH.has(word.toLowerCase()) || word.toLowerCase() === "driver";

/**
 * Whether a word alone is the trade's own, as running text writes it: "lessons", never "Lessons".
 * A label with it stays a person's whole; this only says what its one word means in lower case.
 */
export const isServiceWord = (word: string) =>
  WHICH.has(word) || WHAT.has(word) || word === "driver" || word === "school";

/** Whether a label of two words or more is a service's name as a whole. */
export function isServicePhrase(name: string): boolean {
  const phrase = name.toLowerCase().replace(/^(?:our|the|your) /u, "");
  if (OCCUPATION_TRAINING.test(phrase) || PHRASES.has(phrase)) return true;
  const words = phrase
    // "Block" and "Line" are last names: they count only in these two terms.
    .replace(/\bblock booking\b/u, "block-booking")
    .replace(/\bbooking line$/u, "booking-line")
    .split(/\s+/u);
  const what = words.pop() ?? "";
  return words.length > 0 && WHAT.has(what) && words.every((word) => WHICH.has(word));
}

/** A kind of service, as a model or a field names it: "LessonType", "drivingCourse". */
const SERVICE_KIND =
  /^(?:(?:block booking|driving|practical|theory|training) )?(?:class|course|lesson|service|training|treatment|workshop)(?: (?:category|kind|option|type))?$/;
/** A field that may hold a person, or how to reach one: its record is no plain service. */
const PERSON_FIELD =
  /(?:e-?mail|phone|mobile|\btel\b|contact|customer|client|member|student|learner|pupil|guest|patient|person|people|user|owner|author|instructor|teacher|trainer|coach|tutor|host|staff|therapist|first name|last name|full name|given name|family name|surname|signature)/;
const spaced = (name: string) =>
  name
    .replace(/(\p{Ll}|\d)(?=\p{Lu})/gu, "$1 ")
    .replace(/[_-]+/g, " ")
    .toLowerCase();

/** Whether a model's or a field's own name says a service, and nothing that may be a person. */
export const namesService = (name: string) => SERVICE_KIND.test(spaced(name));
/** Whether a record with these fields may be a person's. */
export const mayHoldPerson = (fields: string[]) =>
  fields.some((field) => PERSON_FIELD.test(spaced(field)));

/**
 * Whether `value`, all of it, is a service's name that only labels held: "Motorway Lesson", held
 * for a picture's "Motorway Refresher" (T3757). Every held word in it is on the map's list, so no
 * text, staff list or structured data named a person so, and no held name has it beside another
 * kind of word ("Anna Motorway"). The caller knows the place holds a service.
 */
export function isHeldService(
  value: string,
  map: { serviceWords?: string[]; entries: { kind: string; original: string }[] },
): boolean {
  if (!map.serviceWords?.length || !/^\p{L}+(?: \p{L}+)+$/u.test(value) || !isServicePhrase(value))
    return false;
  const words = value.toLowerCase().split(" ");
  const held = map.entries
    .filter((entry) => entry.kind === "name")
    .map(
      (entry) =>
        entry.original
          .normalize("NFKC")
          .toLowerCase()
          .match(/[\p{L}\p{M}]+/gu) ?? [],
    )
    .filter((name) => name.some((word) => words.includes(word)));
  return held.every(
    (name) =>
      name.join(" ") !== words.join(" ") &&
      (name.length === 1
        ? map.serviceWords?.includes(name[0] as string)
        : name.every((word) => isServiceWord(word))),
  );
}
