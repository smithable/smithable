// Personal text found and replaced by its samples, in text, markup and code.

import { TextNode } from "node-html-parser";
import {
  canonical,
  decodePercent,
  escapePattern,
  HTML_REFERENCE,
  nameToken,
  normalizeSitePersonalText,
  ORDINARY_NAMES,
  PERCENT_SCALAR,
  wellFormed,
} from "./site-personal-text.js";
import {
  MAX_ENTRIES,
  MAX_TEXT,
  type SitePersonalKind,
  type SitePersonalMap,
} from "./site-personal-types.js";
import { MARKS } from "./site-text-boundaries.js";

interface SearchText {
  text: string;
  starts: number[];
  ends: number[];
}
export function searchable(value: string, queryPlus = false): SearchText {
  wellFormed(value);
  if (/\\{9}/u.test(value)) throw new Error("Source text has excessive encoding layers.");
  let current: SearchText = {
    text: value,
    starts: Array.from({ length: value.length }, (_, i) => i),
    ends: Array.from({ length: value.length }, (_, i) => i + 1),
  };
  const transform = (regex: RegExp, decode: (value: string, index: number) => string) => {
    const changes: { at: number; length: number; next: string }[] = [];
    for (const match of current.text.matchAll(regex)) {
      const next = decode(match[0], match.index ?? 0);
      if (next !== match[0]) {
        changes.push({ at: match.index ?? 0, length: match[0].length, next });
        if (changes.length > 100000)
          throw new Error("Text normalization exceeds its fragment bound.");
      }
    }
    if (!changes.length) return;
    const text: string[] = [],
      starts: number[] = [],
      ends: number[] = [];
    let at = 0;
    for (const change of changes) {
      text.push(current.text.slice(at, change.at));
      for (let i = at; i < change.at; i++) {
        starts.push(current.starts[i] ?? i);
        ends.push(current.ends[i] ?? i + 1);
      }
      text.push(change.next);
      for (let i = 0; i < change.next.length; i++) {
        starts.push(current.starts[change.at] ?? change.at);
        ends.push(current.ends[change.at + change.length - 1] ?? change.at + change.length);
      }
      at = change.at + change.length;
    }
    text.push(current.text.slice(at));
    for (let i = at; i < current.text.length; i++) {
      starts.push(current.starts[i] ?? i);
      ends.push(current.ends[i] ?? i + 1);
    }
    current = { text: text.join(""), starts, ends };
  };
  for (let round = 0; round < 4; round++) {
    const before = current.text;
    if (current.text !== current.text.normalize("NFKC")) {
      // Grapheme boundaries preserve composed and decomposed names across scripts.
      const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" }),
        parts: string[] = [],
        starts: number[] = [],
        ends: number[] = [];
      for (const item of segmenter.segment(current.text)) {
        const next = item.segment.normalize("NFKC");
        parts.push(next);
        for (let i = 0; i < next.length; i++) {
          starts.push(current.starts[item.index] ?? item.index);
          ends.push(
            current.ends[item.index + item.segment.length - 1] ?? item.index + item.segment.length,
          );
        }
      }
      current = { text: parts.join(""), starts, ends };
    }
    transform(/\p{Cf}/gu, () => "");
    // A mark between a page's labels (site-text-boundaries) hides nothing that is held.
    transform(MARKS, () => "");
    transform(new RegExp(HTML_REFERENCE), (text) => new TextNode(text).text);
    transform(new RegExp(PERCENT_SCALAR), decodePercent);
    transform(
      /\\{1,8}u[dD][89aAbB][a-fA-F\d]{2}\\{1,8}u[dD][c-fC-F][a-fA-F\d]{2}|\\{1,8}u[a-fA-F\d]{4}/gu,
      (text) => JSON.parse(`"${text.replace(/\\{1,8}u/gi, "\\u")}"`) as string,
    );
    transform(/\\{1,8}[nrt]/g, (text) =>
      text.endsWith("n") ? "\n" : text.endsWith("r") ? "\r" : "\t",
    );
    transform(/\\{1,8}\//g, () => "/");
    wellFormed(current.text);
    if (current.text === before) {
      if (queryPlus && current.text.includes("+")) {
        const ranges: { start: number; end: number }[] = [];
        const fragments: { start: number; end: number }[] = [];
        for (const fragment of current.text.matchAll(/#[^\s<>"'`)\]}]*/gu)) {
          fragments.push({ start: fragment.index, end: fragment.index + fragment[0].length });
          if (fragments.length > 10000) throw new Error("Query normalization exceeds its bound.");
        }
        let examined = 0,
          fragmentIndex = 0;
        for (const match of current.text.matchAll(/\?/g)) {
          if (++examined > 10000) throw new Error("Query normalization exceeds its bound.");
          const start = match.index ?? 0;
          while (fragmentIndex < fragments.length && (fragments[fragmentIndex]?.end ?? 0) <= start)
            fragmentIndex++;
          const fragment = fragments[fragmentIndex];
          if (fragment && start >= fragment.start && start < fragment.end) continue;
          const tail = current.text.slice(start + 1, start + 4097),
            delimiter = tail.search(/[\s<>"'`)\]}#]/u),
            query = tail.slice(0, delimiter < 0 ? tail.length : delimiter);
          let offset = 0;
          for (const parameter of query.split("&")) {
            const equals = parameter.indexOf("=");
            if (equals >= 0 && equals + 1 < parameter.length) {
              ranges.push({
                start: start + 1 + offset + equals + 1,
                end: start + 1 + offset + parameter.length,
              });
              if (ranges.length > 10000) throw new Error("Query normalization exceeds its bound.");
            }
            offset += parameter.length + 1;
          }
        }
        ranges.sort((a, b) => a.start - b.start || a.end - b.end);
        let range = 0;
        transform(/\+/g, (part, index) => {
          while (range < ranges.length && (ranges[range]?.end ?? 0) <= index) range++;
          const active = ranges[range];
          if (
            !active ||
            index < active.start ||
            value.slice(current.starts[index], current.ends[index]) !== "+" ||
            (current.text[index - 1] === "=" && /\d/.test(current.text[index + 1] ?? ""))
          )
            return part;
          return " ";
        });
      }
      transform(/\s+/gu, () => " ");
      return current;
    }
  }
  throw new Error("Source text has excessive encoding layers.");
}
/** Search normalized text, splicing only matched source ranges. Single names are visible
 * text only; ordinary-word names also require a person context. Keys and code keep identifiers. */
export function replaceSitePersonalText(
  value: string,
  map: SitePersonalMap,
  options: SitePersonalOptions = {},
): string {
  return sitePersonalReplacer(map, options)(value);
}
type SitePersonalOptions = {
  preserveSamples?: boolean;
  context?: "text" | "value" | "name" | "key" | "code";
  /** For answers and generated files alone: the map's service words, in lower case, are kept. */
  serviceWords?: boolean;
};
/** replaceSitePersonalText with the map's patterns built once, for many texts checked against
 * one map that does not change meanwhile (every literal of a generated app's files). `spare` is
 * asked of each whole name found, by its place in the value: true leaves that one as it stands. */
export function sitePersonalReplacer(
  map: SitePersonalMap,
  options: SitePersonalOptions = {},
): (value: string, spare?: (start: number, end: number) => boolean) => string {
  const encodings = map.entries
    .map((entry) => Buffer.from(entry.original).toString("base64"))
    .filter((encoded) => encoded.length >= 8);
  type Row = {
    original: string;
    replacement: string;
    kind: SitePersonalKind | "url";
    ordinal: number;
    derived: boolean;
    normalized: string;
    key: string;
    single: boolean;
    pattern: string;
  };
  const selected = new Map<string, Row>();
  const visible = options.context !== "code" && options.context !== "key";
  const insert = (
    entry: {
      original: string;
      replacement: string;
      kind: SitePersonalKind | "url";
      ordinal: number;
    },
    derived = false,
  ) => {
    const normalized = normalizeSitePersonalText(entry.original);
    let key: string,
      pattern: string,
      single = false;
    const first = /^[\p{L}\p{N}]/u.test(normalized) ? "(?<![\\p{L}\\p{N}])" : "";
    const last = /[\p{L}\p{N}]$/u.test(normalized) ? "(?![\\p{L}\\p{N}])" : "";
    if (entry.kind === "url") {
      key = `url:${canonical(normalized)}`;
      pattern = `${escapePattern(normalized)}(?=$|[\\s<>"'\\x60)\\]}]|[.,;!?](?=$|[\\s<>"'\\x60)\\]}]))`;
    } else if (
      entry.kind === "phone" ||
      (/^\+?[\d\s().-]+$/.test(normalized) && normalized.replace(/\D/g, "").length >= 7)
    ) {
      const digits = normalized.replace(/\D/g, "");
      if (digits.length < 7) return;
      key = `phone:${digits}`;
      pattern = `(?<![\\p{L}\\p{N}])\\+?\\(?${digits.split("").map(escapePattern).join("[\\s().+-]*")}${normalized.endsWith(")") ? "\\)?" : ""}(?![\\p{L}\\p{N}])`;
    } else if (entry.kind === "identity" && !/\s/u.test(normalized)) {
      if (/^[\p{L}\p{M}]+$/u.test(normalized) && !visible) return;
      if (ORDINARY_NAMES.has(normalized.toLowerCase())) {
        if (!visible) return;
        single = true;
        key = `single:${canonical(normalized)}`;
      } else key = `literal:${canonical(normalized)}`;
      pattern = `${first}${escapePattern(normalized)}${last}`;
    } else if (entry.kind === "name" || entry.kind === "identity") {
      const tokens = normalized.split(/[\s._-]+/u).filter(Boolean);
      if (!tokens.length) return;
      if (!/\s/u.test(normalized)) {
        if (!visible || !nameToken(normalized, true)) return;
        single = true;
        key = `single:${canonical(normalized)}`;
      } else key = `name:${canonical(tokens.join(""))}`;
      pattern = single
        ? `${first}${escapePattern(normalized)}${last}`
        : `${first}${tokens.map(escapePattern).join("[\\s._-]*")}${last}`;
    } else {
      key = `literal:${canonical(normalized)}`;
      pattern = `${first}${escapePattern(normalized).replace(/ /g, "\\s+")}${last}`;
    }
    if (!selected.has(key))
      selected.set(key, { ...entry, derived, normalized, key, single, pattern });
  };
  const explicit = [...map.entries].sort((a, b) => a.ordinal - b.ordinal);
  for (const entry of explicit) insert(entry);
  for (const entry of explicit.filter(
    (entry) => entry.kind === "name" && entry.original.split(/\s+/u).length > 1,
  ))
    for (const original of entry.original.split(/[\s.-]+/u).filter((part) => nameToken(part, true)))
      insert({ ...entry, original }, true);
  for (const [ordinal, handle] of map.handles.entries())
    insert({ original: handle.original, replacement: handle.handle, kind: "url", ordinal });
  const rows = [...selected.values()].sort(
    (a, b) =>
      b.normalized.length - a.normalized.length ||
      Number(a.derived) - Number(b.derived) ||
      a.ordinal - b.ordinal,
  );
  const targets = [
    ...new Set([
      ...(options.preserveSamples !== false ? map.entries.map((entry) => entry.replacement) : []),
      ...map.handles.map((entry) => entry.handle),
      "https://source.invalid/omitted",
    ]),
  ]
    .sort((a, b) => b.length - a.length)
    .map(escapePattern)
    .join("|");
  if (targets.length > 400000) throw new Error("Sample text protection exceeds its bound.");
  const urlRows = rows.filter((row) => row.kind === "url");
  const hosts = new Set<string>();
  for (const handle of map.handles) {
    try {
      const url = new URL(handle.original);
      if (["http:", "https:"].includes(url.protocol) && url.hostname !== "source.invalid")
        hosts.add(url.hostname.replace(/^www\./, ""));
    } catch {
      /* Non-web handles are exact only. */
    }
  }
  const urlPatterns = urlRows.map((row) => row.pattern);
  if (hosts.size)
    urlPatterns.push(
      `https?:\\/\\/(?:www\\.)?(?:${[...hosts].map(escapePattern).join("|")})(?::[0-9]{1,5})?(?![\\p{L}\\p{N}-]|\\.[\\p{L}\\p{N}])(?:[/?#][^\\s<>"'\\x60)\\]\\}]*)?`,
    );
  return (value, spare) => {
    wellFormed(value);
    for (const match of value.matchAll(/data:/giu)) {
      const header = value.slice((match.index ?? 0) + 5, (match.index ?? 0) + 261),
        comma = header.indexOf(",");
      if (
        comma >= 0 &&
        !/\s/u.test(header.slice(0, comma)) &&
        /;base64$/iu.test(header.slice(0, comma))
      )
        throw new Error("Encoded source blobs are not model context.");
    }
    for (const encoded of encodings)
      if (value.includes(encoded))
        throw new Error("Encoded source identifiers are not model context.");
    const source = searchable(value),
      query = value.includes("+") && value.includes("?") ? searchable(value, true) : source;
    const protections: { start: number; end: number }[] = [];
    for (const match of source.text.matchAll(new RegExp(targets, "gu"))) {
      const at = match.index ?? 0;
      protections.push({
        start: source.starts[at] ?? at,
        end: source.ends[at + match[0].length - 1] ?? at + match[0].length,
      });
      if (protections.length > 10000) throw new Error("Too many sample text fragments.");
    }
    type Change = {
      start: number;
      end: number;
      text: string;
      length: number;
      priority: number;
      ordinal: number;
    };
    const changes: Change[] = [];
    const collect = (patterns: string[], input: SearchText, single: boolean, url = false) => {
      if (!patterns.length) return;
      const combined = patterns.join("|");
      if (combined.length > 128000)
        throw new Error("Source replacement patterns exceed their bound.");
      const regex = new RegExp(`(?=(${combined}))`, "giu");
      let attempts = 0;
      let protection = 0;
      for (const match of input.text.matchAll(regex)) {
        if (++attempts > 10000) throw new Error("Too many source text replacements.");
        const text = match[1] ?? "",
          at = match.index ?? 0;
        let row: Row | undefined,
          replacement: string | undefined,
          matched = text;
        const norm = normalizeSitePersonalText(text);
        if (url) {
          row = selected.get(`url:${canonical(norm)}`);
          if (row) replacement = row.replacement;
          else {
            matched = text.replace(/[.,;!?]+$/u, "");
            replacement = "https://source.invalid/omitted";
          }
        } else {
          row = single
            ? selected.get(`single:${canonical(norm)}`)
            : (selected.get(`literal:${canonical(norm)}`) ??
              selected.get(`name:${canonical(norm).replace(/[\s._-]/g, "")}`) ??
              selected.get(`phone:${norm.replace(/\D/g, "")}`));
          replacement = row?.replacement;
        }
        const service = Boolean(
          options.serviceWords && row?.single && map.serviceWords?.includes(norm),
        );
        if (
          row?.single &&
          (service || ORDINARY_NAMES.has(row.normalized.toLowerCase())) &&
          options.context !== "name"
        ) {
          const before = input.text.slice(Math.max(0, at - 40), at);
          const salutation =
            /(?:^|[^\p{L}\p{N}])(?:thanks|thank you|regards|dear|hello|hi|owner|founder|author|contact|tack|hälsningar)[\s,:!—-]*$/iu.test(
              before,
            );
          // Complete detected names already have their own longest-match row.
          const titled =
            service &&
            /(?:^|[^\p{L}\p{N}])(?:mr|mrs|ms|miss|dr|meet|called|named)[\s.:]*$/iu.test(before);
          if (!salutation && !titled) continue;
        }
        if (!replacement) throw new Error("A source replacement could not be resolved.");
        const start = input.starts[at] ?? at,
          end = input.ends[at + matched.length - 1] ?? at + matched.length;
        while (protection < protections.length && (protections[protection]?.end ?? 0) <= start)
          protection++;
        const protectedRange = protections[protection];
        if (protectedRange && start < protectedRange.end && end > protectedRange.start) continue;
        if (row?.kind === "name" && !row.single && !row.derived && spare?.(start, end)) continue;
        if (changes.length >= 10000) throw new Error("Too many source text replacements.");
        changes.push({
          start,
          end,
          text: replacement,
          length: matched.length,
          priority: url ? -1 : Number(row?.derived),
          ordinal: row?.ordinal ?? MAX_ENTRIES,
        });
      }
    };
    collect(urlPatterns, source, false, true);
    collect(
      rows.filter((row) => row.kind !== "url" && !row.single).map((row) => row.pattern),
      query,
      false,
    );
    collect(
      rows.filter((row) => row.single).map((row) => row.pattern),
      query,
      true,
    );
    changes.sort(
      (a, b) =>
        a.start - b.start ||
        b.length - a.length ||
        a.priority - b.priority ||
        a.ordinal - b.ordinal,
    );
    const merged: Change[] = [];
    for (const change of changes) {
      const previous = merged.at(-1);
      if (previous && change.start < previous.end)
        previous.end = Math.max(previous.end, change.end);
      else merged.push({ ...change });
    }
    const output: string[] = [];
    let at = 0;
    for (const change of merged) {
      output.push(value.slice(at, change.start), change.text);
      at = change.end;
    }
    output.push(value.slice(at));
    const result = output.join("");
    if (Buffer.byteLength(result) > MAX_TEXT) throw new Error("Replaced text exceeds its bound.");
    return result;
  };
}
