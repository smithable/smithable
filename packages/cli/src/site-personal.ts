// Deterministic local projection. The map is private source data, never model context.
import { randomBytes } from "node:crypto";
import { parse } from "node-html-parser";
import type { SiteImageContext } from "./image-context.js";
import type { SiteSourceCorpus } from "./site-bundle.js";
import {
  describeSiteFacts,
  isSiteBusinessType,
  type SiteFact,
  type SiteFacts,
  UNLABELED_CONTACT_ACTION,
} from "./site-facts.js";
import { separatedText, unmarked } from "./site-text-boundaries.js";

export { parseSitePersonalMap } from "./site-personal-map.js";
export { replaceSitePersonalText, sitePersonalReplacer } from "./site-personal-replace.js";
export { isSitePersonNameShape, normalizeSitePersonalText } from "./site-personal-text.js";
export {
  SITE_PERSONAL_SAMPLES,
  type SiteContentMode,
  type SiteModelProjection,
  type SitePersonalKind,
  type SitePersonalMap,
} from "./site-personal-types.js";

import { allocateSamples, legacySample, parseSitePersonalMap } from "./site-personal-map.js";
import { replaceSitePersonalText, searchable } from "./site-personal-replace.js";
import {
  CONTACT_US,
  isIconLabel,
  isServicePhrase,
  isServiceWord,
  saysWhich,
} from "./site-personal-service.js";
import {
  BUSINESS_WORD,
  canonical,
  isSitePersonNameShape,
  keyed,
  nameToken,
  normalizeSitePersonalText,
  wellFormed,
} from "./site-personal-text.js";
import {
  KINDS,
  MAX_ENTRIES,
  MAX_TEXT,
  type SiteContentMode,
  type SiteModelProjection,
  type SitePersonalKind,
  type SitePersonalMap,
} from "./site-personal-types.js";

export function projectSitePersonal(
  input: {
    facts: SiteFacts;
    images: SiteImageContext[];
    sourceCorpus: SiteSourceCorpus;
    pages?: { html: string; url: string; id: string }[];
  },
  options: {
    contentMode?: SiteContentMode;
    personalMap?: SitePersonalMap;
    personalKey?: string;
  } = {},
): { model: SiteModelProjection; personalMap: SitePersonalMap } {
  const mode = options.contentMode ?? "sample";
  if (!["sample", "full"].includes(mode)) throw new Error("Invalid website content mode.");
  const map: SitePersonalMap = options.personalMap
    ? parseSitePersonalMap(options.personalMap)
    : {
        version: 1 as const,
        key: options.personalKey ?? randomBytes(32).toString("hex"),
        entries: [],
        handles: [],
      };
  if (
    !/^[a-f\d]{64}$/.test(map.key) ||
    (options.personalKey !== undefined && options.personalKey !== map.key)
  )
    throw new Error("Invalid private source key.");
  const classification = map.classification ?? { business: false, person: false };
  map.classification = classification;
  const businessNames = new Set(
    input.facts.fields.filter((fact) => fact.kind === "name").map((fact) => canonical(fact.value)),
  );
  // These name locators are emitted only for the extractor's selected business entity.
  // Preserve that distinction when a saved input is replayed without its HTML.
  const structuredBusinessNames = new Set(
    input.facts.fields
      .filter(
        (fact) =>
          fact.kind === "name" &&
          ((fact.evidence.element.startsWith('script[type="application/ld+json"][') &&
            fact.evidence.element.endsWith(".name")) ||
            fact.evidence.element === '[itemscope] [itemprop="name"]'),
      )
      .map((fact) => canonical(fact.value)),
  );
  const counts = () =>
    Object.fromEntries(
      KINDS.map((kind) => [kind, map.entries.filter((entry) => entry.kind === kind).length]),
    ) as Record<SitePersonalKind, number>;
  if (mode === "full")
    return {
      model: {
        version: 1,
        contentMode: mode,
        facts: input.facts,
        images: input.images,
        description: describeSiteFacts(input.facts, mode),
        personal: { version: 1, counts: { name: 0, email: 0, phone: 0, address: 0, identity: 0 } },
      },
      personalMap: map,
    };
  const pending = new Map<string, { kind: SitePersonalKind; original: string }>();
  // Every word of a name that something other than a label gave.
  const evident = new Set<string>();
  let evidence = true;
  const known = new Set(map.entries.map((entry) => canonical(entry.original)));
  const add = (kind: SitePersonalKind, value: string) => {
    let original = normalizeSitePersonalText(value);
    if (kind === "email") {
      const email = original.match(
        /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/u,
      )?.[0];
      if (!email) return;
      original = email;
    }
    if (!original || /^[-–—.]+$|^(?:n\/a|none|null)$/iu.test(original)) return;
    if (kind === "phone" && !/^\+?[\d\s().-]+$/.test(original)) {
      const numbers = [...original.matchAll(/\+?[\d\s().-]{3,40}\d/g)].filter(
        (match) => match[0].replace(/\D/g, "").length >= 7,
      );
      if (!numbers.length) return;
      for (const number of numbers) add("phone", number[0]);
      return;
    }
    if (original.length > 1000) throw new Error("A source identifier exceeds its bound.");
    if (kind === "name" && evidence)
      for (const part of original.split(/[\s.-]+/u)) evident.add(canonical(part));
    if (kind === "phone" && original.replace(/\D/g, "").length < 7) return;
    if (
      !map.entries.some((entry) => canonical(entry.original) === canonical(original)) &&
      !pending.has(canonical(original))
    )
      pending.set(canonical(original), { kind, original });
    if (map.entries.length + pending.size > MAX_ENTRIES)
      throw new Error("Too many source identifiers.");
    const identity =
      (
        map.entries.find((entry) => canonical(entry.original) === canonical(original)) ??
        pending.get(canonical(original))
      )?.kind === "identity";
    if (kind === "name" && !identity)
      for (const part of original.split(/[\s.-]+/u))
        if (
          nameToken(part, true) &&
          !pending.has(canonical(part)) &&
          !map.entries.some((entry) => canonical(entry.original) === canonical(part))
        )
          pending.set(canonical(part), { kind, original: part });
  };
  /** As many capitalised words in a row as a role and a name of four have: more is a menu. */
  const MENU = 5;
  // Names only a picture's label or a word beside them speaks for, judged when all is read.
  const labels = new Set<string>();
  const scan = (value: string, names: false | "label" | "person" = false) => {
    const text =
      value.includes("?") && value.includes("+")
        ? searchable(value, true).text
        : normalizeSitePersonalText(value);
    // The marks only part the words of a name: everything else reads the page without them.
    const plain = unmarked(text);
    for (const match of plain.matchAll(
      /[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu,
    ))
      add("email", match[0]);
    const phoneText = plain.replace(
      /(?<!\d[ .-]?)\b(?:(?:\d{1,2}[.:]\d{2}|\d{4})\s*[-–]\s*(?:\d{1,2}[.:]\d{2}|\d{4})|[12]\d{3}[- ](?:0?[1-9]|1[0-2])[- ](?:0?[1-9]|[12]\d|3[01])|(?:0?[1-9]|[12]\d|3[01])[./ -](?:0?[1-9]|1[0-2])[./ -][12]\d{3}|(?:0?[1-9]|[12]\d|3[01])[./-](?:0?[1-9]|1[0-2])[./-]\d{2})\b(?![ .-]\d)/gu,
      (part) => " ".repeat(part.length),
    );
    const phonePatterns = [
      /(?<![\p{L}\p{N}])(?:\+\d|0\d)[\d\s().-]{5,35}\d(?![\p{L}\p{N}])/gu,
      /(?<![\p{L}\p{N}])\(?\d{2,4}\)?(?:[ .-]\d{2,7}){1,4}(?![\p{L}\p{N}])/gu,
      /(?<![\p{L}\p{N}])\d{7,15}(?![\p{L}\p{N}])/gu,
    ];
    for (const pattern of phonePatterns)
      for (const match of phoneText.matchAll(pattern))
        if (match[0].replace(/\D/g, "").length >= 7) {
          const at = match.index ?? 0,
            context = plain.slice(Math.max(0, at - 16), at + match[0].length + 16);
          if (
            !/[+().-]/u.test(match[0]) &&
            /(?:€|£|:-|\bkr\b|\bEUR\b|\bUSD\b|\$|\bSEK\b)/iu.test(context) &&
            !/\b(?:call|phone|tel)\b/iu.test(context)
          )
            continue;
          if (
            /^\d{7,15}$/u.test(match[0]) &&
            !/\b(?:call|phone|tel|telephone|mobile|ring|telefon|mobil)\b/iu.test(context)
          )
            continue;
          add("phone", match[0]);
        }
    for (const match of plain.matchAll(
      /(?<![\p{L}\p{N}])(?:\d{1,5}\s+\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*){0,3}\s+(?:Street|Road|Lane|Avenue|Way|Drive|St\.|Rd\.|Ave\.)|\p{Lu}[\p{L}'’-]*(?:\s+\p{Lu}[\p{L}'’-]*){0,2}\s+(?:Street|Road|Lane|Avenue|Way|Drive|St\.|Rd\.|Ave\.)\s+\d{1,5}[a-zA-Z]?|\p{Lu}[\p{L}'’-]*(?:gatan|vägen|tie|katu)\s+\d{1,5}[a-zA-Z]?)(?![\p{L}\p{N}])/gu,
    ))
      add("address", match[0]);
    const roleWords =
      "team|staff|owner|founder|director|manager|instructor|therapist|doctor|author|review|testimonial|contact|portrait|photo|medarbetare|ägare|personal|yrittäjä|henkilökunta";
    const beforeRole = new RegExp(`(?:${roleWords}|dr\\.|mr\\.|mrs\\.|ms\\.)[\\s:—,-]*$`, "iu"),
      afterRole = new RegExp(`^[\\s,:—(-]*(?:${roleWords})(?!\\p{L})`, "iu");
    // Beside one of these the capitals are a person's, whatever the words are.
    const persons =
      "owner|founder|director|manager|instructor|therapist|doctor|author|ägare|yrittäjä";
    const personBefore = new RegExp(
        `(?:(?<!\\p{L})(?:meet|${persons})|dr\\.|mr\\.|mrs\\.|ms\\.)[\\s:—,-]*$`,
        "iu",
      ),
      personAfter = new RegExp(
        `^[\\s,:—(–-]*(?:(?:our|the|your)\\s+)?(?:${persons})(?!\\p{L})`,
        "iu",
      );
    const stop = new Set([
      "our",
      "meet",
      "welcome",
      "dr",
      "mr",
      "mrs",
      "ms",
      ...roleWords.split("|"),
    ]);
    // A sentence that ends or goes on after the name is no menu, however many capitals come before.
    for (const match of plain.matchAll(
      new RegExp(
        `(?<!\\p{L})(?:${persons
          .split("|")
          .map((role) => `[${role[0]?.toUpperCase()}${role[0]}]${role.slice(1)}`)
          .join(
            "|",
          )})\\s+(\\p{Lu}[\\p{L}'’-]+(?:\\s+\\p{Lu}[\\p{L}'’-]+){1,3})(?=["'”’)]*[.!?,]|\\s+\\p{Ll})`,
        "gu",
      ),
    ))
      if (match[1]) add("name", match[1]);
    for (const match of text.matchAll(
      /(?<![\p{L}\p{N}])\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+){1,4}/gu,
    )) {
      const at = match.index ?? 0,
        parts = match[0].split(" ");
      let prefixed = false,
        person = names === "person";
      while (parts[0] && stop.has(parts[0].toLowerCase())) {
        const prefix = parts.shift()?.toLowerCase() ?? "";
        if (["meet", "dr", "mr", "mrs", "ms", ...roleWords.split("|")].includes(prefix))
          prefixed = true;
        if (["meet", "dr", "mr", "mrs", "ms", ...persons.split("|")].includes(prefix))
          person = true;
      }
      while (parts.at(-1) && stop.has(parts.at(-1)?.toLowerCase() ?? ""))
        if (persons.split("|").includes(parts.pop()?.toLowerCase() ?? "")) person = true;
      const before = unmarked(text.slice(Math.max(0, at - 240), at)).slice(-120),
        after = unmarked(text.slice(at + match[0].length, at + match[0].length + 240)).slice(
          0,
          120,
        );
      person ||= personBefore.test(before.slice(-30)) || personAfter.test(after.slice(0, 30));
      // A menu read as text is one long run of capitals ("Driver Instructor Training Motorway
      // Lessons Prices"): a role among them is an entry, not what the next words are.
      const run =
        parts.length +
        (/(?:\p{Lu}[\p{L}'’-]+\s+)+$/u.exec(before)?.[0].trim().split(/\s+/u).length ?? 0) +
        (/^(?:\s+\p{Lu}[\p{L}'’-]+)+/u.exec(after)?.[0].trim().split(/\s+/u).length ?? 0);
      if (run > MENU && names !== "person" && !/\b(?:dr|mr|mrs|ms)\.\s*$/iu.test(before))
        person = false;
      else {
        // "Ask Instructor Anna Berglund": the sentence's first word hides the role before the name.
        // Only a heading with an occupation ("Driver Instructor Training Booking Line") may be a menu's.
        const role = parts.findLastIndex((part) => persons.split("|").includes(part.toLowerCase()));
        if (role >= 0 && parts.length - role > 2) {
          const name = parts.slice(role + 1).join(" ");
          if (saysWhich(parts[role - 1] ?? "") && !/^(?:[\s"'”’)]*[.!?,]|\s+\p{Ll})/u.test(after))
            labels.add(name);
          else add("name", name);
        }
      }
      if (parts.length < 2 || parts.length > 4) continue;
      const name = parts.join(" ");
      if (person) add("name", name);
      else if (
        // After every sign of a person: a call to write is no label of one.
        !CONTACT_US.test(match[0]) &&
        (names ||
          prefixed ||
          beforeRole.test(before.slice(-30)) ||
          afterRole.test(after.slice(0, 30)))
      ) {
        labels.add(name);
      }
    }
  };
  const sourceTelephone = (value: string) => {
    const normalized = normalizeSitePersonalText(value);
    for (const match of normalized.matchAll(/\+?\d[\d\s().-]{1,38}\d/g))
      if (match[0].replace(/\D/g, "").length >= 7) add("phone", match[0]);
  };
  evidence = false;
  for (const entry of map.entries.filter((entry) => entry.kind === "name"))
    add("name", entry.original);
  evidence = true;
  const allFacts = [
    ...input.facts.fields,
    ...input.facts.navigation,
    ...input.facts.forms.flatMap((form) => form.fields),
  ];
  for (const fact of input.facts.fields.filter((fact) => fact.kind === "name"))
    add("identity", fact.value);
  for (const fact of allFacts) {
    if (fact.kind === "email" || fact.kind === "phone" || fact.kind === "address")
      add(fact.kind, fact.value);
    if (fact.kind === "location" && /\d/.test(fact.value)) add("address", fact.value);
    scan(fact.value);
    scan(fact.evidence.text);
  }
  let corpusBytes = 0;
  for (const page of input.sourceCorpus.pages) {
    corpusBytes += Buffer.byteLength(page.text);
    if (corpusBytes > MAX_TEXT) throw new Error("Source corpus exceeds its bound.");
    scan(page.text);
  }
  for (const image of input.images)
    for (const text of [
      image.alt,
      image.title,
      image.caption,
      ...image.nearbyHeadings,
      ...image.nearbyParagraphs,
      ...image.subject,
      image.evidence.text,
    ])
      scan(text, [image.alt, image.title, image.caption].includes(text) ? "label" : false);
  let nodes = 0;
  const visit = (value: unknown, depth = 0) => {
    if (++nodes > 100000 || depth > 30)
      throw new Error("Structured source data exceeds its bound.");
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (!value || typeof value !== "object") return;
    const item = value as Record<string, unknown>;
    if (Object.keys(item).some((key) => ["__proto__", "constructor", "prototype"].includes(key)))
      throw new Error("Invalid structured source key.");
    const types = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
    const declaredName =
      typeof item.name === "string"
        ? item.name
        : item.name && typeof item.name === "object"
          ? (item.name as { "@value"?: unknown })["@value"]
          : item.legalName;
    if (
      types.some((type) => typeof type === "string" && isSiteBusinessType(type)) &&
      typeof declaredName === "string" &&
      businessNames.has(canonical(declaredName))
    ) {
      classification.business = true;
      structuredBusinessNames.add(canonical(declaredName));
    }
    if (types.some((type) => typeof type === "string" && /(?:^|\/)Person$/.test(type))) {
      classification.person = true;
      for (const key of ["name", "alternateName"])
        if (typeof item[key] === "string") add("name", item[key] as string);
      if (typeof item.givenName === "string" && typeof item.familyName === "string")
        add("name", `${item.givenName} ${item.familyName}`);
    }
    for (const key of ["email", "telephone", "streetAddress", "postalCode"])
      if (typeof item[key] === "string") {
        if (key === "telephone") sourceTelephone(item[key] as string);
        else add(key === "email" ? "email" : "address", item[key] as string);
      }
    for (const [key, child] of Object.entries(item)) {
      if (
        ["author", "founder", "employee", "member"].includes(key) &&
        child &&
        typeof child === "object" &&
        !Array.isArray(child) &&
        typeof (child as { name?: unknown }).name === "string"
      )
        add("name", (child as { name: string }).name);
      if (typeof child === "object") visit(child, depth + 1);
    }
  };
  for (const page of input.pages ?? []) {
    wellFormed(page.html);
    const root = parse(page.html, { comment: false });
    if (root.querySelectorAll("*").length > 100000)
      throw new Error("Source page exceeds its element bound.");
    for (const element of root.querySelectorAll("[itemtype]")) {
      const types = (element.getAttribute("itemtype") ?? "").split(/\s+/u);
      if (types.some((type) => /(?:^|\/)Person$/.test(type))) classification.person = true;
      const name = element.querySelector('[itemprop="name"]');
      if (
        types.some(isSiteBusinessType) &&
        name &&
        businessNames.has(canonical(name.getAttribute("content") ?? name.text))
      ) {
        classification.business = true;
        structuredBusinessNames.add(canonical(name.getAttribute("content") ?? name.text));
      }
    }
    for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
      let value: unknown;
      try {
        value = JSON.parse(script.rawText);
      } catch {
        continue;
      }
      visit(value);
    }
    for (const element of root.querySelectorAll(
      '[itemtype$="/Person"], [itemprop="author"], [rel="author"], .author, .staff, .team, .person',
    ))
      scan(separatedText(element), "person");
    for (const element of root.querySelectorAll(
      '[itemprop="email"], [itemprop="telephone"], [itemprop="streetAddress"], address',
    )) {
      const value = element.getAttribute("content") ?? element.text,
        property = element.getAttribute("itemprop");
      if (value.trim()) {
        if (property === "telephone") sourceTelephone(element.getAttribute("href") ?? value);
        else
          add(
            property === "email" ? "email" : "address",
            property === "email" ? (element.getAttribute("href") ?? value) : value,
          );
      }
    }
  }
  // A refused personal site still receives a scrubbed projection. Keep persisted
  // identity IDs intact, but detect its personal components before allocation.
  if (
    input.facts.fields.some(
      (fact) => fact.kind === "name" && BUSINESS_WORD.test(normalizeSitePersonalText(fact.value)),
    )
  )
    classification.business = true;
  const personalTitle = input.facts.fields.some(
    (fact) =>
      fact.kind === "name" &&
      isSitePersonNameShape(fact.value) &&
      !structuredBusinessNames.has(canonical(fact.value)),
  );
  if (personalTitle) classification.person = true;
  // Person evidence remains relevant when a trade word also grants business eligibility.
  if (classification.person)
    for (const fact of input.facts.fields.filter(
      (fact) => fact.kind === "name" && !structuredBusinessNames.has(canonical(fact.value)),
    )) {
      const person = normalizeSitePersonalText(fact.value)
        .split(/\s+/u)
        .filter((part) => !BUSINESS_WORD.test(part))
        .join(" ");
      if (isSitePersonNameShape(person)) {
        add("name", person);
        for (const part of person.split(/[\s.-]+/u)) if (nameToken(part, true)) add("name", part);
      }
    }
  if (classification.person && !classification.business)
    for (const fact of input.facts.fields.filter((fact) => fact.kind === "name"))
      for (const part of normalizeSitePersonalText(fact.value).split(/[\s.-]+/u))
        if (nameToken(part, true)) add("name", part);
  evidence = false;
  for (const name of labels) if (!isServicePhrase(name) && !isIconLabel(name)) add("name", name);
  for (const { kind, original } of [...pending.values()].sort((a, b) =>
    keyed(map.key, a.kind, canonical(a.original)).localeCompare(
      keyed(map.key, b.kind, canonical(b.original)),
    ),
  )) {
    if (map.entries.length >= MAX_ENTRIES) throw new Error("Too many source identifiers.");
    const ordinal = Math.max(
      Math.max(
        -1,
        ...map.entries.filter((entry) => entry.kind === kind).map((entry) => entry.ordinal),
      ) + 1,
      kind === "phone" ? (map.nextPhoneOrdinal ?? 0) : 0,
    );
    if (ordinal > MAX_ENTRIES) throw new Error("Source allocation ordinals exceed their bound.");
    if (kind === "phone" && map.nextPhoneOrdinal !== undefined) map.nextPhoneOrdinal = ordinal + 1;
    map.entries.push({
      id: keyed(map.key, kind, canonical(original)),
      kind,
      ordinal,
      original,
      replacement: legacySample(kind, ordinal, original),
    });
  }
  map.entries = allocateSamples(map.entries);
  // A word held before this reading was judged with what was read then.
  const before = new Set(map.serviceWords);
  const serviceWords = map.entries
    .filter((entry) => entry.kind === "name")
    .map((entry) => canonical(entry.original))
    .filter(
      (word) => isServiceWord(word) && !evident.has(word) && (before.has(word) || !known.has(word)),
    );
  delete map.serviceWords;
  if (serviceWords.length) map.serviceWords = serviceWords.sort();
  const opaque = (value: string) => {
    wellFormed(value);
    if (value.length > 4096) throw new Error("A source URL exceeds its bound.");
    if (map.handles.some((entry) => entry.handle === value)) return value;
    const found = map.handles.find((entry) => entry.original === value);
    if (found) return found.handle;
    if (map.handles.length >= 5000) throw new Error("Too many source handles.");
    const handle = `https://source.invalid/ref/${map.handles.length + 1}`;
    map.handles.push({ id: keyed(map.key, "url", value), original: value, handle });
    return handle;
  };
  for (const page of input.pages ?? []) opaque(page.url);
  // A direct contact's label can be a person even without a name marker in the source.
  // Show an exact personal-map replacement when available; otherwise keep only the action.
  const replacements = new Map(
    map.entries.flatMap((entry) => [
      [canonical(entry.original), entry.replacement] as const,
      [canonical(entry.replacement), entry.replacement] as const,
    ]),
  );
  const contactLabels = new Map<string, string>();
  for (const fact of input.facts.fields) {
    if (
      fact.kind === "cta" &&
      (fact.action?.destination === "phone" ||
        fact.action?.destination === "email" ||
        /^(?:tel|mailto):/i.test(fact.url ?? ""))
    ) {
      const key = canonical(fact.value);
      contactLabels.set(key, replacements.get(key) ?? UNLABELED_CONTACT_ACTION);
    }
  }
  const replaced = (value: string) =>
    contactLabels.get(canonical(value)) ??
    replaceSitePersonalText(
      value.replace(
        /(?:tel:\+?[\d\s().-]{3,40}\d|https?:\/\/[^\s<>"'`)\]}]+|mailto:[^\s<>"'`)\]}]+)/giu,
        (token) => {
          const tail = /[.,;!?]+$/u.exec(token)?.[0] ?? "";
          return opaque(tail ? token.slice(0, -tail.length) : token) + tail;
        },
      ),
      map,
      { preserveSamples: false },
    );
  // What a model is given has no marks in it: they are for reading names only.
  const replace = (value: string) => unmarked(replaced(value));
  const projectFact = (fact: SiteFact, businessSlot = false): SiteFact => {
    const value = businessSlot && fact.kind === "name" ? fact.value : replace(fact.value);
    return {
      ...fact,
      value,
      evidence: {
        page: opaque(fact.evidence.page),
        element: "source-element",
        text: replace(fact.evidence.text),
      },
      ...(fact.url ? { url: opaque(fact.url) } : {}),
    };
  };
  const unstructuredPerson =
    !classification.business &&
    input.facts.fields.some((fact) => fact.kind === "name" && isSitePersonNameShape(fact.value));
  if (unstructuredPerson) classification.person = true;
  const personalOnly = classification.person && !classification.business;
  const facts: SiteFacts = {
    ...input.facts,
    ...(personalOnly ? { ambiguous: true } : {}),
    url: opaque(input.facts.url),
    fields: input.facts.fields
      .filter((fact) => !personalOnly || fact.kind !== "name")
      .map((fact) => projectFact(fact, true)),
    navigation: input.facts.navigation.map((fact) => projectFact(fact)),
    forms: input.facts.forms.map((form) => ({
      fields: form.fields.map((fact) => projectFact(fact)),
    })),
  };
  const images = input.images.map((image, index) => ({
    ...image,
    page: opaque(image.page),
    src: opaque(image.src),
    filename: `source-image-${index + 1}`,
    alt: replace(image.alt),
    title: replace(image.title),
    caption: replace(image.caption),
    nearbyHeadings: image.nearbyHeadings.map(replace),
    nearbyParagraphs: image.nearbyParagraphs.map(replace),
    parent: `source-section-${index + 1}`,
    subject: image.subject.map((value) =>
      map.entries.some(
        (entry) =>
          entry.kind === "name" &&
          nameToken(entry.original, true) &&
          canonical(entry.original) === canonical(value),
      )
        ? "person"
        : replace(value),
    ),
    evidence: {
      page: opaque(image.page),
      element: `source-image-${index + 1}`,
      text: replace(image.evidence.text),
    },
  }));
  return {
    model: {
      version: 1,
      contentMode: mode,
      facts,
      images,
      description: describeSiteFacts(facts),
      personal: { version: 1, counts: counts() },
    },
    personalMap: map,
  };
}
