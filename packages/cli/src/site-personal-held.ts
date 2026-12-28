// A service's own name in a site's sample records, kept where only labels held its words (T3757).

import { replaceSitePersonalText } from "./site-personal-replace.js";
import { isServicePhrase, isServiceWord } from "./site-personal-service.js";
import type { SitePersonalMap } from "./site-personal-types.js";

const folded = (text: string) => text.normalize("NFKC").toLowerCase();

/**
 * Whether `value`, all of it, is a service's name that nothing but labels held: "Motorway Lesson",
 * held for a picture's "Motorway Refresher". One of its words must be on the map's list, where no
 * text, staff list or structured data named a person so. Then the labels are taken out that are
 * service words alone and share only listed ones with it, and the rest of the map (people, the
 * business's own identity, its addresses) must leave the value as it is. A held label said in full
 * stays held. The caller knows that the place holds a service.
 */
export function isHeldService(value: string, map: SitePersonalMap): boolean {
  if (!/^\p{L}+(?: \p{L}+)+$/u.test(value) || !isServicePhrase(value)) return false;
  const listed = new Set(map.serviceWords);
  const text = folded(value);
  const words = text.split(" ");
  if (!words.some((word) => listed.has(word))) return false;
  const labels = map.entries.filter(
    (entry) =>
      entry.kind === "name" &&
      folded(entry.original)
        .split(/[\s._-]+/u)
        .every((word) => listed.has(word) || (isServiceWord(word) && !words.includes(word))),
  );
  if (labels.some(({ original }) => /\s/u.test(original.trim()) && text.includes(folded(original))))
    return false;
  const rest = { ...map, entries: map.entries.filter((entry) => !labels.includes(entry)) };
  return replaceSitePersonalText(value, rest, { context: "name" }) === value;
}
