// Which capitalised words of a label are a site's services and menu, and no person's name (T3668).
// "Theory Test" has a person's shape, and so has "Gale West"; that a site also writes of a gale
// from the west proves nothing. So the words are a closed list, and any other stays a name's.

import { normalizeSitePersonalText } from "./site-personal-text.js";

/**
 * Words of services, shops, bookings and menus that are nobody's first or last name. One that is
 * also a name is left out on purpose, however common: block, book, case, cook, day, driver, gift,
 * guest, house, page, park, post, price, sessions, west. In doubt it is left out: then a label
 * that holds it is replaced, as every label was before.
 */
const NO_NAMES = new Set(
  // Menus and pages.
  (
    "about account accessibility answers blog brochure calendar careers checkout contact contacts cookies dashboard " +
    "directions download downloads enquiries enquiry faq faqs feedback gallery homepage homepages inquiries inquiry " +
    "location locations login menu menus newsletter newsletters overview policies policy privacy questions register " +
    "reviews search sitemap support terms testimonials timetable website " +
    // What is booked, bought and taught.
    "appointment appointments availability booking bookings cancellation cancellations certificate certificates class " +
    "classes consultation consultations course courses customer customers deals delivery deliveries discount " +
    "discounts equipment estimate estimates event events exam exams examination insurance invoice invoices lesson " +
    "lessons maintenance member members membership memberships offers order orders packages payment payments " +
    "portfolio prices pricing product products project projects quotation quotations quote quotes rental rentals " +
    "repair repairs reservation reservations schedule schedules service services session student students subscription " +
    "subscriptions ticket tickets training treatment treatments tuition vehicle vehicles voucher vouchers workshops " +
    "automatic beginner beginners car cars driving intensive learner learners learning lorry motorcycle motorway " +
    "practical refresher test tests theory instructor instructors school schools teacher teachers " +
    // The small words between them.
    "all and for from how our the their these this us we what when where which why with you your " +
    // The same in Swedish and Finnish.
    "bokning bokningar erbjudanden fakturor frågor kontakt kontakta kunder kurser körkort körlektioner lektioner " +
    "medlemskap nyheter omdömen prislista priser projekt recensioner referenser tjänster utbildning utbildningar " +
    "ajanvaraus asiakkaat hinnasto hinnat kurssit palvelut tarjoukset tuotteet uutiset varaukset yhteystiedot"
  ).split(" "),
);

const words = (name: string) =>
  normalizeSitePersonalText(name)
    .split(/[\s.-]+/u)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

/** Whether a word is on the list: all a saved map may hold as ordinary. */
export const isNoName = (word: string) => NO_NAMES.has(word);

/** Whether every word of `name` is on the list: then a label alone makes no person of it. */
export const allNoNames = (name: string) => words(name).every(isNoName);

/** The listed words of `names`, but for those that one of `persons` holds: they are theirs. */
export function ordinaryWords(names: string[], persons: string[]): string[] {
  const kept = new Set(persons.flatMap(words));
  return [...new Set(names.flatMap(words))].filter((word) => isNoName(word) && !kept.has(word));
}
