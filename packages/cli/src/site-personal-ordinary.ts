// Which capitalised words of a site are its ordinary words and not people (T3668). A picture's
// label "Theory Test" has a person's shape; the same site writes "book your theory test" and "a
// test" in its sentences, as no site writes "a berglund".

import { canonical, escapePattern, normalizeSitePersonalText } from "./site-personal-text.js";

/**
 * First names that are words too, in English, Swedish and Finnish: the site's sentences prove
 * nothing about them ("a rose", "en sten"), so a name that holds one stays a person's.
 */
const FIRST_NAMES = new Set(
  (
    "amber angel april art asher ash august autumn basil bay bell bill bishop blue bob brook brooke buck bud carol " +
    "chance charity chase cherry chip chuck clay cliff cole colt cooper coral crystal daisy dale dan dawn dean " +
    "destiny dick dolly don drew duke earl eden ember eve faith fern flora ford forest forrest frank gene ginger " +
    "glen grace grant guy harmony harry haven hazel heather holly honor hope hunter iris ivory ivy jack jade " +
    "jasmine jay jean jewel jimmy joy june justice king lance lane laurel lee liberty lily logan lot major mark " +
    "marina mark mason max may mel melody mercy merry miles misty myrtle nick norm olive opal page paige pat patience " +
    "pearl penny pepper peg pierce poppy porter rain ray red reed rich river rob robin rocky rod rose rowan ruby rusty " +
    "sage sandy savannah scarlet scout shepherd skip sky skye sonny stella sterling stone storm sue summer sunny " +
    "tanner taylor tom tracy trinity tucker tyler ty victor victory viola violet wade walker ward warren wayne will " +
    "willow winter woody wren " +
    "alf alva ask björn bo bror dag disa folke frej gull hjalmar liv love my orvar rut saga signe siv sol sten stig tage " +
    "tor ulf vide viva viking ylva åke örn " +
    "aamu aarre aino anna armas helmi ilma ilo ilta impi into kaino kauko kerttu kirsi kukka kuutti lahja laina lauri lempi " +
    "lumi meri mielikki oiva oma onni orvokki otso outi paju pilvi pinja rauha raita sade satu säde sini sisu suvi taimi " +
    "taisto tarmo tuisku toivo tuuli tyyne urho usko uljas vanamo varma veli vesa vieno viljo virva voitto väinö"
  ).split(/\s+/u),
);

const words = (name: string) =>
  normalizeSitePersonalText(name)
    .split(/[\s.-]+/u)
    .filter(Boolean)
    .map((word) => word.toLowerCase());

/**
 * The words of `names` that the sentences of `texts` use as ordinary ones: in lowercase, in a
 * sentence that does use capitals (one written without any says nothing), and not where the whole
 * name is written so ("anna berglund teaches"), nor in an address or a file's name.
 */
export function ordinaryWords(names: string[], texts: string[]): Set<string> {
  const found = new Set<string>();
  const wanted = new Set(names.flatMap(words).filter((word) => !FIRST_NAMES.has(word)));
  if (!wanted.size) return found;
  const whole = [...new Set(names.map((name) => words(name).map(escapePattern).join("[\\s._-]+")))]
    .sort((a, b) => b.length - a.length)
    .join("|");
  const together = new RegExp(`(?<![\\p{L}\\p{N}])(?:${whole})(?![\\p{L}\\p{N}])`, "gu");
  for (const text of texts)
    for (const sentence of text.split(/[\n.!?]+(?=\s|$)|\n/u)) {
      if (!/\p{Lu}/u.test(sentence)) continue;
      const rest = normalizeSitePersonalText(sentence).replace(together, " , ");
      for (const [word] of rest.matchAll(
        /(?<![\p{L}\p{N}@/._#-]|[’'])\p{Ll}[\p{L}\p{M}’'-]*(?![\p{L}\p{N}@/_-]|\.\p{L})/gu,
      ))
        if (wanted.has(word)) found.add(word);
    }
  return found;
}

/** Whether every word of `name` is one of `ordinary`: then a label alone makes no person of it. */
export const allOrdinary = (name: string, ordinary: ReadonlySet<string>) =>
  words(name).every((word) => ordinary.has(word));

/** The ordinary words of names only a label shows; one a known person's name holds stays theirs. */
export function loneOrdinary(ordinary: ReadonlySet<string>, persons: string[]): string[] {
  const kept = new Set(persons.flatMap(words));
  return [...ordinary].filter((word) => !kept.has(canonical(word))).sort();
}
