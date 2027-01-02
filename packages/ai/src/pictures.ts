// Pictures for a first build, chosen from the Smithable image library's index by its tags: a
// hero for the landing page, a mark for the app (docs/design/app-logo.md §4) and a few sample
// pictures for each model's records. Pure: the host fetches
// the index and the files (docs/design/showcase.md, the image library).
import {
  type ContentIR,
  humanize,
  type ModelIR,
  type SpecIR,
  storesPictures,
} from "@smithable/core";
import { cleanBusinessSubject } from "./draft-subject.js";

/** One entry of the library's index.json. */
export interface PictureEntry {
  id: string;
  kind: "hero" | "sample" | "logo" | string;
  url: string;
  alt: string;
  tags: string[];
  width?: number;
  height?: number;
  /** Made by an image model; absent in an index from before photographs (all made by one then). */
  generated?: boolean;
  /** A photograph's source and licence, for the app's public/images/CREDITS.md. */
  credit?: PictureCredit;
  /** What else a sample may serve as, judged by a person: `hero` (a calm area for text), `filler`. */
  uses?: string[];
  /** Enlarged copies of the picture, wider than its own `width`, narrowest first. */
  widths?: { width: number; height?: number; url: string; sha256?: string }[];
}

export interface PictureCredit {
  page: string;
  author: string;
  licence: string;
  licenceUrl?: string;
  fetched: string;
}

export interface PickedPictures {
  hero?: PictureEntry;
  /** A mark that fits, else none: the app's wordmark and tile are its identity (app-logo.md §4). */
  logo?: PictureEntry;
  /**
   * Sample pictures for each model that stores pictures, chosen by the model's own subject; a
   * model nothing in the library fits has none (no picture is better than a bicycle for a dish).
   */
  models: Record<string, PictureEntry[]>;
  /**
   * For a model whose records were given: each record's own picture, by its place, or none.
   */
  records?: Record<string, (PictureEntry | undefined)[]>;
  /** What no picture fitted: the hero, the mark, the models that have none. */
  misses: { hero: boolean; logo: boolean; models: string[] };
  /** Why each picked entry (by id): the tags of it that the app's words or a model's own say. */
  why?: Record<string, string[]>;
}

/** Tags that say little about the subject; they only break ties. */
const GENERIC = new Set([
  "hero",
  "sample",
  "logo",
  "mark",
  "indoor",
  "outdoor",
  "calm",
  "warm",
  "light",
  "dark",
  "people",
  "nature",
  "photo-real",
]);

// These words describe a business or what it does in general, rather than a picture's subject.
const GENERIC_OFFERING = new Set([
  "service",
  "product",
  "repair",
  "part",
  "work",
  "workshop",
  "business",
  "shop",
  "sale",
  "stock",
]);

/**
 * Whether a word is too general to say what a picture shows: every stock picture of a thing for
 * sale is tagged "product" (a bouquet and a case of spanners for a bakery's Product). A repair
 * and a workshop are trades of their own.
 */
const general = (word: string) =>
  GENERIC_OFFERING.has(word) && word !== "repair" && word !== "workshop";

/** These qualify a trade without saying what a picture should show. */
const BUSINESS_QUALIFIERS = new Set([
  "hire",
  "rental",
  "studio",
  "tour",
  "club",
  "salon",
  "company",
  "practice",
]);

/** Ordinary words in a brief with no trade or subject, such as “our weekly specials”. */
const BARE_DESCRIPTION = new Set([
  "about",
  "and",
  "app",
  "build",
  "for",
  "make",
  "new",
  "our",
  "page",
  "show",
  "site",
  "special",
  "the",
  "their",
  "them",
  "these",
  "this",
  "update",
  "weekly",
  "website",
  "with",
]);

/** A word without its plural "s". Words and tags both go through it, or "status" never meets "status". */
function singular(word: string): string {
  if (word === "loaves") return "loaf";
  return word.endsWith("s") && word.length > 3 ? word.slice(0, -1) : word;
}

/** The words of a text, lowercased, without accents, singular-ish ("cafés" matches "cafe"). */
export function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2)
    .map(singular);
}

/**
 * Words for how something is given, whatever it is: "driving lessons" is about driving. A hero
 * with only such a word is no fit (T3784); a mark may be (a calendar for bookings, a cap for a
 * course).
 */
const GENERAL = new Set(["lesson", "course", "class", "classes", "booking"].map(singular));

/**
 * A tag and its parts longer than three letters ("second-hand", "living-room"), singular; beside a
 * general word a short part is the subject ("art-class").
 */
function tagParts(tag: string): string[] {
  const split = tag.split("-");
  const general = split.some((p) => GENERAL.has(singular(p)));
  return [
    tag,
    ...split.filter((p) => p.length > 3 || general),
    ...(tag.startsWith("second-hand-") ? ["second-hand"] : []),
  ].map(singular);
}

/** More specific words for subjects the library already covers. */
const NEAR_SUBJECTS: Record<string, string[]> = {
  loaf: ["bread"],
  dentist: ["dental"],
  cycling: ["bicycle"],
  builder: ["construction"],
};

/** Words that mean a tag without saying it: a marketplace sells second-hand things. */
const SYNONYMS: Record<string, string[]> = {
  sell: ["second-hand", "marketplace"],
  sale: ["second-hand", "marketplace"],
  buy: ["second-hand", "marketplace"],
  marketplace: ["second-hand"],
  used: ["second-hand"],
  ...NEAR_SUBJECTS,
};

function synonyms(from: Iterable<string>, dictionary = SYNONYMS): string[] {
  return Array.from(from).flatMap(
    (word) => (Object.hasOwn(dictionary, word) ? dictionary[word] : []) ?? [],
  );
}

/** What the picker reads: what the person wrote, and what the app's spec names. */
interface Words {
  /** The words in the text being ranked, with how often each comes. */
  said: Map<string, number>;
  /** Model, field and choice names: they say less (every app with a Booking is not a yoga studio). */
  spec: Set<string>;
  /** For a hero: a tag that only a general word says ("lesson") does not count. */
  subjectsOnly?: true;
}

/**
 * How well an entry's tags fit. A subject tag the description says counts 1, and a little more
 * when it says it twice ("a tool library … lend each other tools" is about tools); one only the
 * spec names counts 0.3; a generic tag, or a `starter-…` tag (which names the starter a picture
 * was made for, not a subject), a tenth.
 */
function weights(entry: PictureEntry, w: Words): number[] {
  const meant = new Set(synonyms(w.said.keys()));
  const all: number[] = [];
  for (const tag of entry.tags) {
    const starter = tag.startsWith("starter-");
    const t = tag.replace(/^starter-/, "");
    const parts = tagParts(t).filter((p) => !(w.subjectsOnly && GENERAL.has(p)));
    const said = Math.max(0, ...parts.map((p) => w.said.get(p) ?? 0));
    const inSpec = parts.some((p) => w.spec.has(p));
    const implied = parts.some((p) => meant.has(p));
    if (!said && !inSpec && !implied) continue;
    if (starter || GENERIC.has(t)) all.push(0.1);
    else if (said || implied) all.push(1 + 0.25 * Math.min(2, Math.max(0, said - 1)));
    else all.push(0.3);
  }
  return all;
}
/** The tags `weights` counts, or that a model's own words say: why an entry was picked. */
function matched(entry: PictureEntry, w: Words, own?: ReadonlySet<string>): string[] {
  const meant = new Set(synonyms(w.said.keys()));
  return entry.tags.filter((tag) => {
    const t = tag.replace(/^starter-/, "");
    const parts = tagParts(t).filter((p) => !(w.subjectsOnly && GENERAL.has(p)));
    return (
      !tag.startsWith("starter-") &&
      !GENERIC.has(t) &&
      parts.some((p) => meant.has(p) || w.said.has(p) || w.spec.has(p) || own?.has(p))
    );
  });
}
const score = (entry: PictureEntry, w: Words) => weights(entry, w).reduce((a, b) => a + b, 0);

const byScore = (w: Words) => (a: PictureEntry, b: PictureEntry) => {
  const d = score(b, w) - score(a, w);
  return d !== 0 ? d : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** A small stable hash (FNV-1a) of a text: the same text gives the same number everywhere. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

/**
 * The hash's bits stirred (murmur3's finaliser). FNV-1a's low bits hear only the characters'
 * low bits, whatever their order, so a salt alone would make the mark's pick among two the
 * hero's pick among two; stirred, the two are independent. The hero keeps the plain hash, so
 * an app picks the hero it always did.
 */
function stir(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Whether a hero is as good a choice as the best one: it fits (a score of 1), comes close to the
 * best's score, and its strongest tag is as strong as the best's, so a picture of books (which
 * "library" says once) is not as good as one of tools for "a tool library … tools".
 */
function asGood(entry: PictureEntry, best: PictureEntry, w: Words): boolean {
  const top = score(best, w);
  return (
    score(entry, w) >= Math.max(1, top * 0.6) &&
    Math.max(0, ...weights(entry, w)) >= Math.max(0, ...weights(best, w))
  );
}

/** A tag that names a subject: not a generic one, nor the starter a picture was made for. */
const subject = (tag: string) => !tag.startsWith("starter-") && !GENERIC.has(tag);

/**
 * How many of an entry's subject tags a model's own words say: its name, labels and
 * description. Its fields and choices are not its subject (a court type's "kids" is no toy).
 */
function subjectFit(entry: PictureEntry, topics: ReadonlySet<string>): number {
  return entry.tags.filter((t) => subject(t) && tagParts(t).some((p) => topics.has(p))).length;
}

const modelWords = (model: ModelIR, content?: ContentIR) => {
  const texts = content?.models[model.name];
  const own = [
    ...words([humanize(model.name), texts?.label, texts?.pluralLabel].join(" ")),
    ...words(model.description ?? "").filter((word) => word !== "job"),
  ];
  return new Set(
    [...own.filter((word) => word !== "treatment"), ...synonyms(own, NEAR_SUBJECTS)].filter(
      (word) => !general(word),
    ),
  );
};

function wordCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of words(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return counts;
}

/**
 * Each record's own picture among those that fit the app: the one its name says, else its
 * choice, else what is written about it. A picture not yet given is taken before one that is.
 */
function byRecord(candidates: readonly PictureEntry[], records: readonly string[][]) {
  const given = new Set<string>();
  return records.map((record) => {
    const said = record.map((text) => {
      const own = words(text).filter((word) => !general(word));
      return new Set([...own, ...synonyms(own, NEAR_SUBJECTS)]);
    });
    // Between pictures tagged alike, what is said about each picture: a tray of cinnamon buns
    // before one of rolls for "Cinnamon Buns".
    const fit = (entry: PictureEntry) => {
      const tagged = said.reduce(
        (sum, set, i) => sum + subjectFit(entry, set) * 100 ** (said.length - i),
        0,
      );
      const shown = words(entry.alt).filter((word) => said[0]?.has(word)).length;
      return tagged && tagged + shown;
    };
    let best: PictureEntry | undefined;
    let top = 0;
    for (const entry of candidates) {
      const score = fit(entry);
      if (score > top || (score === top && best && given.has(best.id) && !given.has(entry.id))) {
        best = entry;
        top = score;
      }
    }
    if (best) given.add(best.id);
    return best;
  });
}

/** The drafted app name can be longer than the proper name used in the description. */
function withoutAppName(description: string, name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length < 2) return description;
  const fullName = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
  const withoutFullName = description.replace(
    new RegExp(`(?<![\\p{L}\\p{N}])${fullName}(?![\\p{L}\\p{N}])`, "giu"),
    (match, at: number) =>
      match === name.trim() || /\b(?:called|named)\s+$/i.test(description.slice(0, at))
        ? " "
        : match,
  );
  const pairs = new Set(parts.slice(1).map((part, i) => `${parts[i]} ${part}`.toLowerCase()));
  return withoutFullName.replace(
    /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}'-]*(?:[ \t]+\p{Lu}[\p{L}\p{N}'-]*)+/gu,
    (match) => {
      const title = match.split(/\s+/);
      return title
        .filter(
          (word, i) =>
            !pairs.has(`${title[i - 1]} ${word}`.toLowerCase()) &&
            !pairs.has(`${word} ${title[i + 1]}`.toLowerCase()),
        )
        .join(" ");
    },
  );
}

function businessWords(description: string): Map<string, number> {
  // Singular “book” needs noun context. A request to book something names the thing being booked.
  const withBooks = description.replace(/\bbook\b/gi, (word, at: number) => {
    const before = description.slice(0, at);
    const after = description.slice(at + word.length);
    const determiner =
      /\b(?:a|the|my|our|your|their|its|which|each|every|this|that|second[ -]hand)\s+$/i;
    const bookBusiness = /^\s+(?:club|shop|store|fair|swap)\b/i;
    return determiner.test(before) || bookBusiness.test(after) ? word : " ";
  });
  const described = wordCounts(
    withBooks
      .replace(/\brepair desk\b/gi, " ")
      .replace(/\bsports bar\b|\bfood[ -]truck(?: pickup)?\b/gi, " "),
  );
  // The truck is the subject of this phrase; a photo of a meal does not show a food truck.
  if (/\bfood[ -]truck\b/i.test(description)) described.set("food-truck", 1);
  if (/\bsecond[ -]hand\b/i.test(description)) described.set("second-hand", 1);
  return described;
}

type PictureOptions = {
  description: string;
  ir?: SpecIR;
  content?: ContentIR;
  count?: number;
  /** A sample website's observed offering: only its words choose the hero. Empty: no hero. */
  heroSubject?: string;
  /** The draft's business label, tried before the description where it fits. */
  businessSubject?: string;
  /**
   * A reload's number (Studio's content view, T2344): each one steps to the next picture that
   * fits, among the best and then the rest. None or 0 gives the initial draw.
   */
  seed?: number;
  /**
   * The records drafted for a model, each as its own words in the order they say what it is:
   * its name, its choices ("buns"), the rest of what is written about it.
   */
  records?: Record<string, string[][]>;
};

/** Candidates in rank order, before the deterministic first draw or a reload. */
export function eligiblePictures(index: readonly PictureEntry[], options: PictureOptions) {
  const name = options.ir?.app.name ?? "";
  const appDescription = options.ir?.app.description ?? "";
  const said = wordCounts([options.description, name, appDescription].join(" "));
  const description = withoutAppName(`${options.description}\n${appDescription}`, name);
  const described = businessWords(description);
  const spec = new Set(
    words(
      (
        options.ir?.models.flatMap((m) => [
          m.name,
          ...m.fields.flatMap((f) => [f.name, ...(f.type.kind === "choice" ? f.type.values : [])]),
        ]) ?? []
      ).join(" "),
    ),
  );
  const wordSet: Words = { said, spec };
  const descriptionWords: Words = { said: described, spec };
  const subjects = [...described.keys()].filter(
    (word) =>
      subject(word) && !GENERAL.has(word) && word !== "job" && word !== "rental" && !general(word),
  );
  const direct = new Set([...subjects, ...synonyms(subjects, NEAR_SUBJECTS)]);
  const implied = new Set(synonyms(described.keys()));
  // Places or goods mentioned by a second-hand marketplace describe what it sells. A lone
  // “sell” only helps when the library has no picture of what the business actually sells.
  const market =
    described.has("marketplace") ||
    described.has("second-hand") ||
    (described.has("used") && (described.has("sell") || described.has("buy")));
  const goods = new Set(
    [...description.matchAll(/\b(?:used|second[ -]hand)\s+(\p{L}+)(?:\s+and\s+(\p{L}+))?/giu)]
      .flatMap(([, first, next]) => words(`${first} ${next ?? ""}`))
      .filter(
        (word) => !GENERIC_OFFERING.has(word) && !["thing", "good", "stuff", "item"].includes(word),
      ),
  );
  const secondHand = new Set(["second-hand", "marketplace"]);
  const heroCandidates = index.filter((e) => e.kind === "hero" || e.uses?.includes("hero"));
  const samples = index.filter((e) => e.kind === "sample");
  const hasDirectSubject = [...heroCandidates, ...samples].some(
    (entry) => subjectFit(entry, direct) > 0,
  );
  const forDescription = (entries: PictureEntry[]) => {
    if (market) {
      const goodsPictures = entries.filter((entry) => subjectFit(entry, goods) > 0);
      if (goodsPictures.length) return goodsPictures;
      const marketPictures = entries.filter((entry) => subjectFit(entry, secondHand) > 0);
      if (marketPictures.length) return marketPictures;
    }
    return entries.filter((entry) => subjectFit(entry, hasDirectSubject ? direct : implied) > 0);
  };
  const text = `${options.description}\n${name}`;
  const fitting = (entries: PictureEntry[], ranking: Words) => {
    const all = entries.sort(byScore(ranking));
    const best = all[0];
    const good = best ? all.filter((e) => asGood(e, best, ranking)) : [];
    return { all, good };
  };
  const heroSubject = options.heroSubject;
  const primaryWords = new Set(
    words(heroSubject ?? "").filter((word) => subject(word) && !GENERIC_OFFERING.has(word)),
  );
  const describedHeroes = forDescription(heroCandidates);
  const describedSamples = forDescription(samples);
  const byDescription = describedHeroes.length > 0 || describedSamples.length > 0;
  const named = new Set(words(name));
  const nameHero =
    !byDescription && [...described.keys()].every((word) => BARE_DESCRIPTION.has(word));
  const heroChoices = nameHero
    ? heroCandidates.filter((entry) => subjectFit(entry, named) > 0)
    : describedHeroes;
  const business = businessWords(cleanBusinessSubject(options.businessSubject) ?? "");
  for (const word of business.keys()) {
    if (!subject(word) || GENERAL.has(word) || general(word) || BUSINESS_QUALIFIERS.has(word))
      business.delete(word);
  }
  // Each substantive word needs a match: traffic alone is no match for car repair.
  const businessTopics = [...business.keys()].map(
    (word) => new Set([word, ...synonyms([word], NEAR_SUBJECTS)]),
  );
  const forBusiness = (entries: PictureEntry[]) =>
    businessTopics.length && [...business.keys()].some((word) => !GENERIC_OFFERING.has(word))
      ? entries.filter((entry) => businessTopics.every((topic) => subjectFit(entry, topic) > 0))
      : [];
  const businessRanking: Words = { said: business, spec: new Set(), subjectsOnly: true };
  const businessHeroes = heroSubject === undefined ? forBusiness(heroCandidates) : [];
  const heroWords: Words = businessHeroes.length
    ? businessRanking
    : heroSubject === undefined
      ? { ...(nameHero ? wordSet : descriptionWords), subjectsOnly: true }
      : {
          said: new Map([...primaryWords].map((word) => [word, 1])),
          spec: new Set<string>(),
          subjectsOnly: true,
        };
  const heroes = fitting(
    businessHeroes.length
      ? businessHeroes
      : heroSubject === undefined
        ? heroChoices
        : heroCandidates.filter((entry) => subjectFit(entry, primaryWords) > 0),
    heroWords,
  );
  // A mark is the trade's: the draft's label first, then what the app says it is, and only then
  // every word typed ("I am not good with computers" gave a plumber a laptop).
  const markCandidates = () =>
    index.filter(
      (e) => (e.kind === "logo" || e.uses?.includes("logo")) && !e.tags.includes("monogram"),
    );
  const ofTrade = [
    businessRanking,
    { said: businessWords(withoutAppName(appDescription, name)), spec: new Set<string>() },
  ]
    .map((ranking) => ({ ranking, found: fitting(markCandidates(), ranking) }))
    .find(({ found }) => found.good.length);
  const marks = ofTrade?.found ?? fitting(markCandidates(), wordSet);
  const markWords = ofTrade?.ranking ?? wordSet;
  const appSamples = byDescription
    ? describedSamples
    : samples.filter((entry) => subjectFit(entry, named) > 0);
  return {
    heroes,
    marks,
    markWords,
    wordSet,
    descriptionWords,
    heroWords,
    samples,
    appSamples,
    businessSamples: forBusiness(samples),
    businessRanking,
    byDescription,
    text,
  };
}

/**
 * The hero and up to `count` sample pictures for each model with pictures that fit best;
 * deterministic for the same index and words. Among the heroes that are as good a choice as
 * the best one, the description and the app's name choose, so two yoga studios do not get the
 * same picture while the same app always gets the same. Without a fitting hero, none: the
 * landing page shows its plain hero (T3238; before, one picture stood in for every such app).
 */
export function pickPictures(
  index: readonly PictureEntry[],
  options: PictureOptions,
): PickedPictures {
  const count = options.count ?? 6;
  const seed = options.seed ?? 0;
  const {
    heroes,
    marks,
    markWords,
    wordSet,
    descriptionWords,
    heroWords,
    samples,
    appSamples,
    businessSamples,
    businessRanking,
    byDescription,
    text,
  } = eligiblePictures(index, options);
  // Reloads visit tied candidates from the first draw, then the rest in rank order.
  function choose({ all, good }: typeof heroes, n: number) {
    if (!good.length) return undefined;
    if (!seed) return good[n % good.length];
    const k = seed % all.length;
    return k < good.length
      ? good[(n + k) % good.length]
      : all.filter((e) => !good.includes(e))[k - good.length];
  }
  const hero = choose(heroes, hash(text));
  // Salt the mark separately so it does not follow the hero.
  const logo = choose(marks, stir(hash(`logo\n${text}`)));
  // Each model's samples by its own subject first (a Dish gets dishes, whatever "book a table"
  // in the description says), then the business label or the description. When neither points
  // to a picture in the library, the app's name can still help ("Harbour Café" for its Items).
  // The hero's picture is not a record's too: one photo would show twice in the app.
  const businessFallback = businessSamples.filter((entry) => entry.id !== hero?.id);
  const fallback = businessFallback.length
    ? businessFallback
    : appSamples.filter((entry) => entry.id !== hero?.id);
  const fallbackWords: Words = businessFallback.length
    ? businessRanking
    : { said: descriptionWords.said, spec: new Set() };
  const fallbackRanking = businessFallback.length
    ? businessRanking
    : byDescription
      ? descriptionWords
      : wordSet;
  const best =
    businessFallback.length || byDescription ? fallback.sort(byScore(fallbackWords))[0] : undefined;
  const relevantFallback = best
    ? fallback.filter((entry) => asGood(entry, best, fallbackWords))
    : fallback;
  const models: Record<string, PictureEntry[]> = {};
  const why: Record<string, string[]> = {};
  const records: Record<string, (PictureEntry | undefined)[]> = {};
  for (const model of options.ir?.models ?? []) {
    if (!model.fields.some(storesPictures)) continue;
    const own = modelWords(model, options.content);
    const ownSamples = samples.filter((e) => e.id !== hero?.id && subjectFit(e, own) > 0);
    const fitting = ownSamples.length ? ownSamples : relevantFallback;
    const ranking = ownSamples.length ? descriptionWords : fallbackRanking;
    const rank = (e: PictureEntry) => 2 * subjectFit(e, own) + 0.5 * score(e, ranking);
    const ranked = [...fitting].sort(
      (a, b) => rank(b) - rank(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );
    // A reload turns the ranked ones by one, round to the start: every slot shows another
    // picture, and in turn every one that fits.
    const at = ranked.length ? seed % ranked.length : 0;
    const turned = [...ranked.slice(at), ...ranked.slice(0, at)];
    models[model.name] = turned.slice(0, count);
    const rows = options.records?.[model.name];
    if (rows?.length) {
      // The model's own pictures first, then the trade's: only these are looked through.
      const candidates = [...new Set([...turned, ...fallback])].filter((e) => e.id !== hero?.id);
      const own = byRecord(candidates, rows);
      // One that names none takes a picture of the model's own subject (a Room's rooms), else
      // none: the trade alone gives a haircut to "Beard Trim" by its place.
      const named = own.some(Boolean);
      let next = 0;
      records[model.name] = own.map((picture) => {
        if (picture) return picture;
        if (!ownSamples.length) return undefined;
        const spare = named ? turned.filter((e) => !own.includes(e)) : turned;
        const list = spare.length ? spare : turned;
        return list[next++ % list.length];
      });
      models[model.name] = [...new Set(records[model.name]?.filter((e) => e !== undefined))];
    }
    // A picture two models get is there once, for what either says of it.
    for (const e of models[model.name] ?? []) {
      const tags = new Set([...(why[e.id] ?? []), ...matched(e, ranking, own)]);
      why[e.id] = e.tags.filter((t) => tags.has(t));
    }
  }
  if (hero) why[hero.id] = matched(hero, heroWords);
  if (logo) why[logo.id] = matched(logo, markWords);
  return {
    ...(hero ? { hero } : {}),
    ...(logo ? { logo } : {}),
    models,
    ...(options.records ? { records } : {}),
    misses: {
      hero: !hero,
      logo: !logo,
      models: Object.keys(models).filter((name) => !models[name]?.length),
    },
    why,
  };
}
