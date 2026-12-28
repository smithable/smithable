// The personal map read from its source, with a sample allocated for each entry.

import { isServiceWord } from "./site-personal-service.js";
import {
  canonical,
  escapePattern,
  keyed,
  nameToken,
  normalizeSitePersonalText,
} from "./site-personal-text.js";
import {
  KINDS,
  MAX_ENTRIES,
  SITE_PERSONAL_SAMPLES,
  type SitePersonalKind,
  type SitePersonalMap,
} from "./site-personal-types.js";
import { integer, list, record, string } from "./site-validation.js";

export function legacySample(kind: SitePersonalKind, ordinal: number, original = ""): string {
  const n = ordinal + 1;
  const base =
    kind === "name"
      ? `${SITE_PERSONAL_SAMPLES.names[ordinal % 6]} (sample ${n})`
      : kind === "email"
        ? `sample-${n}@example.com`
        : kind === "phone"
          ? `+999 000 ${String(n).padStart(6, "0")}`
          : kind === "address"
            ? `Sample Street ${n}`
            : `Sample business ${n}`;
  if (canonical(original) !== canonical(base)) return base;
  return kind === "email"
    ? `sample-${n}-preview@example.com`
    : kind === "phone"
      ? `+999 001 ${String(n).padStart(6, "0")}`
      : `${base} (preview)`;
}
function sampleCandidate(entry: SitePersonalMap["entries"][number], value: string): boolean {
  const n = entry.ordinal + 1;
  if (value === legacySample(entry.kind, entry.ordinal, entry.original)) return true;
  if (
    entry.kind === "name" &&
    SITE_PERSONAL_SAMPLES.names.some((name) => value === `${name} (sample ${n})`)
  )
    return true;
  const match =
    entry.kind === "name"
      ? /^Person (\d+) \(sample\)$/.exec(value)
      : entry.kind === "email"
        ? /^sample-(\d+)@example\.com$/.exec(value)
        : entry.kind === "phone"
          ? /^\+999 000 (\d+)$/.exec(value)
          : entry.kind === "address"
            ? /^Sample Street (\d+)$/.exec(value)
            : /^Preview (\d+)$/.exec(value);
  if (!match) return false;
  const slot = Number(match[1]);
  return (
    Number.isSafeInteger(slot) &&
    slot >= n &&
    slot <= n + (MAX_ENTRIES + 1) * MAX_ENTRIES &&
    (slot - n) % MAX_ENTRIES === 0 &&
    (entry.kind !== "phone" || value === `+999 000 ${String(slot).padStart(6, "0")}`)
  );
}
/** Allocate against the whole detected set. Existing IDs/ordinals remain pinned; only a
 * newly colliding display value moves to the next deterministic candidate. */
export function allocateSamples(entries: SitePersonalMap["entries"]): SitePersonalMap["entries"] {
  const full = new Set(entries.map((entry) => canonical(entry.original)));
  const phone = new Set(
    entries
      .filter((entry) => entry.kind === "phone")
      .map((entry) => entry.original.replace(/\D/g, "")),
  );
  const phrases = entries.flatMap((entry) => {
    const text = normalizeSitePersonalText(entry.original);
    if (entry.kind === "name")
      return [
        ...(text.split(/\s+/u).length > 1 || nameToken(text) ? [text] : []),
        ...text.split(/[\s.-]+/u).filter((part) => nameToken(part, true)),
      ];
    if (entry.kind === "identity")
      return text.split(/\s+/u).length > 1 || nameToken(text) ? [text] : [];
    return entry.kind === "address" && /\p{L}/u.test(text) ? [text] : [];
  });
  const source = [...new Set(phrases)]
    .map((text) => {
      const first = /^[\p{L}\p{N}]/u.test(text) ? "(?<![\\p{L}\\p{N}])" : "";
      const last = /[\p{L}\p{N}]$/u.test(text) ? "(?![\\p{L}\\p{N}])" : "";
      return `${first}${escapePattern(text).replace(/ /g, "\\s+")}${last}`;
    })
    .join("|");
  if (source.length > 128000) throw new Error("Source sample guard exceeds its bound.");
  const blocked = source ? new RegExp(source, "iu") : undefined;
  const safe = (kind: SitePersonalKind, value: string) =>
    !full.has(canonical(value)) &&
    !blocked?.test(normalizeSitePersonalText(value)) &&
    !(kind === "phone" && [...phone].some((digits) => value.replace(/\D/g, "").includes(digits)));
  return entries.map((entry) => {
    const n = entry.ordinal + 1;
    if (sampleCandidate(entry, entry.replacement) && safe(entry.kind, entry.replacement))
      return entry;
    const candidates: string[] = [];
    if (entry.kind === "name") {
      for (let offset = 0; offset < SITE_PERSONAL_SAMPLES.names.length; offset++)
        candidates.push(
          `${SITE_PERSONAL_SAMPLES.names[((entry.ordinal % 6) + offset) % SITE_PERSONAL_SAMPLES.names.length]} (sample ${n})`,
        );
    } else candidates.push(legacySample(entry.kind, entry.ordinal, entry.original));
    for (const replacement of candidates)
      if (safe(entry.kind, replacement)) return { ...entry, replacement };
    for (let offset = 1; offset <= MAX_ENTRIES + 1; offset++) {
      const slot = n + offset * MAX_ENTRIES;
      const replacement =
        entry.kind === "name"
          ? `Person ${slot} (sample)`
          : entry.kind === "email"
            ? `sample-${slot}@example.com`
            : entry.kind === "phone"
              ? `+999 000 ${String(slot).padStart(6, "0")}`
              : entry.kind === "address"
                ? `Sample Street ${slot}`
                : `Preview ${slot}`;
      if (safe(entry.kind, replacement)) return { ...entry, replacement };
    }
    throw new Error("No safe sample value fits the bounded source context.");
  });
}
export function parseSitePersonalMap(value: unknown): SitePersonalMap {
  const item = record(value, [
    "version",
    "key",
    "entries",
    "handles",
    "classification",
    "nextPhoneOrdinal",
    "serviceWords",
  ]);
  if (item.version !== 1 || typeof item.key !== "string" || !/^[a-f\d]{64}$/.test(item.key))
    throw new Error("Invalid private source map.");
  const key = item.key,
    ids = new Set<string>(),
    seen = new Set<string>(),
    ordinals = new Map<string, number>();
  const entries = list(item.entries, MAX_ENTRIES).map((value) => {
    const entry = record(value, ["id", "kind", "ordinal", "original", "replacement"]);
    if (!KINDS.includes(entry.kind as SitePersonalKind))
      throw new Error("Invalid source replacement kind.");
    const kind = entry.kind as SitePersonalKind,
      original = string(entry.original, 1000),
      ordinal = integer(entry.ordinal, MAX_ENTRIES),
      id = keyed(key, kind, canonical(original));
    if (!canonical(original)) throw new Error("An identifier has no searchable characters.");
    if (
      kind === "phone" &&
      (!/^\+?[\d\s().-]+$/.test(original) || original.replace(/\D/g, "").length < 1)
    )
      throw new Error("Invalid source phone identifier.");
    if (
      entry.id !== id ||
      ids.has(id) ||
      seen.has(canonical(original)) ||
      (kind === "phone"
        ? ordinal < (ordinals.get(kind) ?? 0)
        : ordinal !== (ordinals.get(kind) ?? 0))
    )
      throw new Error("Invalid source replacement mapping.");
    if (kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(original))
      throw new Error("Invalid source email identifier.");
    ids.add(id);
    seen.add(canonical(original));
    ordinals.set(kind, ordinal + 1);
    return { id, kind, ordinal, original, replacement: string(entry.replacement, 1000) };
  });
  const handles = list(item.handles, 5000).map((value, index) => {
    const entry = record(value, ["id", "original", "handle"]),
      original = string(entry.original, 4096),
      id = keyed(key, "url", original),
      handle = `https://source.invalid/ref/${index + 1}`;
    if (entry.id !== id || entry.handle !== handle || ids.has(id))
      throw new Error("Invalid opaque source handle.");
    ids.add(id);
    return { id, original, handle };
  });
  const serviceWords = item.serviceWords === undefined ? [] : list(item.serviceWords, MAX_ENTRIES);
  for (const word of serviceWords)
    if (typeof word !== "string" || !isServiceWord(word) || !seen.has(word))
      throw new Error("Invalid source service word.");
  const classification =
    item.classification === undefined
      ? { business: false, person: false }
      : record(item.classification, ["business", "person"]);
  if (typeof classification.business !== "boolean" || typeof classification.person !== "boolean")
    throw new Error("Invalid private source classification.");
  for (const entry of entries)
    if (!sampleCandidate(entry, entry.replacement))
      throw new Error("Invalid source replacement mapping.");
  const historicalNext =
    Math.max(
      -1,
      ...entries.filter((entry) => entry.kind === "phone").map((entry) => entry.ordinal),
    ) + 1;
  const nextPhoneOrdinal =
    item.nextPhoneOrdinal === undefined
      ? historicalNext
      : integer(item.nextPhoneOrdinal, MAX_ENTRIES + 1);
  if (nextPhoneOrdinal < historicalNext)
    throw new Error("Invalid source phone allocation watermark.");
  const retiredPhones = entries.some(
    (entry) => entry.kind === "phone" && entry.original.replace(/\D/g, "").length < 7,
  );
  const allocated = allocateSamples(
    entries.filter(
      (entry) => entry.kind !== "phone" || entry.original.replace(/\D/g, "").length >= 7,
    ),
  );
  return {
    version: 1,
    key,
    entries: allocated,
    handles,
    ...(retiredPhones || item.nextPhoneOrdinal !== undefined ? { nextPhoneOrdinal } : {}),
    classification: { business: classification.business, person: classification.person },
    ...(serviceWords.length ? { serviceWords: serviceWords as string[] } : {}),
  };
}
