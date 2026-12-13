// Personal text made comparable: normalized, decoded, a name's tokens and shape.

import { createHmac } from "node:crypto";
import { TextNode } from "node-html-parser";
import { MAX_TEXT } from "./site-personal-types.js";

export const ORDINARY_NAMES = new Set(
  "a an and art as at be bill black blue brown business by call example code company contact data day field for from grace green hill home in is it june lane mark may model name of on or our page person private product public record red rose sample service shop source staff street studio team text the their they this to type us user was we white will with workshop you your".split(
    " ",
  ),
);
export function nameToken(value: string, allowOrdinary = false): boolean {
  const text = normalizeSitePersonalText(value);
  return (
    /^[\p{L}][\p{L}\p{M}’'-]+$/u.test(text) &&
    (/^\p{Lu}/u.test(text) || !/[\p{Lu}\p{Ll}]/u.test(text)) &&
    (allowOrdinary || !ORDINARY_NAMES.has(text.toLowerCase()))
  );
}

export const HTML_REFERENCE = /&(?:#x[\da-f]{1,8};?|#\d{1,8};?|[a-z][a-z\d]{0,31};?)/giu;
export const PERCENT_SCALAR =
  /%(?:[0-7][a-f\d]|[cd][a-f\d]%[89ab][a-f\d]|e[a-f\d](?:%[89ab][a-f\d]){2}|f[0-4](?:%[89ab][a-f\d]){3})/giu;
export const decodePercent = (part: string) => {
  try {
    const decoded = decodeURIComponent(part);
    // Encoded controls in otherwise ordinary text remain literal; raw controls still refuse.
    wellFormed(decoded);
    return decoded;
  } catch {
    return part;
  }
};

/** A bare person-shaped label is not, by itself, evidence of a trading name. */
export const BUSINESS_WORD =
  /(?<![\p{L}\p{N}])(?:photography|photographer|workshop|studio|salon|shop|store|cafe|café|bakery|cuts|repair|repairs|yoga|consulting|services|company|restaurant|hotel|harbour|harbor|ltd|llc|inc|ab|oy|frisör|salong|bageri|massage|verkstad|kiosk|butik|gård)(?![\p{L}\p{N}])/iu;
export function isSitePersonNameShape(value: string): boolean {
  const text = normalizeSitePersonalText(value);
  return (
    /^(?:\p{Lu}[\p{L}’'-]+\s+){1,3}\p{Lu}[\p{L}’'-]+$/u.test(text) && !BUSINESS_WORD.test(text)
  );
}
export const keyed = (key: string, kind: string, value: string) =>
  createHmac("sha256", Buffer.from(key, "hex")).update(`${kind}\0${value}`).digest("hex");
export function wellFormed(value: string): void {
  if (value.includes("\ufffd") || Buffer.byteLength(value) > MAX_TEXT)
    throw new Error("Source text cannot be normalized safely.");
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if ((code < 32 && ![9, 10, 13].includes(code)) || (code >= 127 && code <= 159))
      throw new Error("Malformed source text control character.");
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++i);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error("Malformed source text encoding.");
    } else if (code >= 0xdc00 && code <= 0xdfff) throw new Error("Malformed source text encoding.");
  }
}
/** Bounded canonical decoding also applies to output, repair messages, and metadata. */
export function normalizeSitePersonalText(value: string): string {
  wellFormed(value);
  if (/\\{9}/u.test(value)) throw new Error("Source text has excessive encoding layers.");
  let text = value;
  for (let round = 0; round < 4; round++) {
    const before = text;
    text = text.normalize("NFKC").replace(/\p{Cf}/gu, "");
    text = text.replace(new RegExp(HTML_REFERENCE), (part) => new TextNode(part).text);
    text = text.replace(new RegExp(PERCENT_SCALAR), decodePercent);
    text = text.replace(/(?:\\{1,8}u[a-fA-F\d]{4})+/gu, (match) => {
      try {
        return JSON.parse(`"${match.replace(/\\{1,8}u/gi, "\\u")}"`) as string;
      } catch {
        throw new Error("Malformed source text encoding.");
      }
    });
    text = text
      .replace(/\\{1,8}[nrt]/g, (part) =>
        part.endsWith("n") ? "\n" : part.endsWith("r") ? "\r" : "\t",
      )
      .replace(/\\{1,8}\//g, "/");
    wellFormed(text);
    if (text === before) return text.replace(/\s+/gu, " ").trim();
  }
  throw new Error("Source text has excessive encoding layers.");
}
export const canonical = (text: string) => normalizeSitePersonalText(text).toLowerCase();

export const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
