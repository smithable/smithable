/**
 * Which occurrences of a word the compiler wrote itself (T3983). The compiler is run once more
 * with every held word its inputs hold swapped for a stand-in: where the output, stand-ins swapped
 * back, is the other pass's byte for byte, a held word still standing in it is the engine's own,
 * and a stand-in marks an inserted one. Anything that does not come back exactly proves nothing.
 *
 * A whole held name is the engine's only where each of its words is, right there in the output
 * ("still run. Daily jobs", T4982): one inserted word in it, or one of unsure origin, and it stops.
 */

const folded = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** `letters` in the capitals of `like`, position by position. */
const cased = (letters: string, like: string) =>
  [...letters]
    .map((c, i) => (like[i] && like[i] !== like[i]?.toLowerCase() ? c.toUpperCase() : c))
    .join("");

/** The inputs as text: what a Map or a Set holds too, which JSON alone leaves out. */
export const serialized = (value: unknown) =>
  JSON.stringify(value, (_key, v) => (v instanceof Map || v instanceof Set ? [...v] : v));

export function wordProbe(
  words: Iterable<string>,
  inputs: unknown,
  /** Which held words to swap: one left out still stands in the inputs, so it is never proven. */
  swaps: (word: string) => boolean = () => true,
) {
  const all = [...new Set([...words].map(folded))];
  const held = folded(serialized(inputs));
  // Longest first, so a word inside another is not taken out of it. Under three letters a stand-in
  // would hit too much of the spec: those are checked as ever.
  const swapped = all
    .filter((word) => /^[a-z]{3,}$/.test(word) && held.includes(word) && swaps(word))
    .sort((a, b) => b.length - a.length);
  // Same length and first letter, so that sorting and line wrapping stay as they were.
  const standIns = swapped.map((word, i) =>
    `${word[0]}q${"abcdefghijklmnoprstuvwxyz"[i % 25]}`.padEnd(word.length, "q"),
  );
  if (new Set(standIns).size !== standIns.length) return undefined;

  const swap = (text: string) => {
    // The text without accents and capitals, and where each of its letters stands in the text.
    let plain = "";
    const at: number[] = [];
    let offset = 0;
    for (const char of text) {
      for (const letter of folded(char)) {
        plain += letter;
        at.push(offset);
      }
      offset += char.length;
    }
    at.push(offset);
    const found: { start: number; end: number; word: number }[] = [];
    const taken = new Uint8Array(plain.length);
    swapped.forEach((word, index) => {
      for (let i = plain.indexOf(word); i >= 0; i = plain.indexOf(word, i + 1)) {
        if (taken.subarray(i, i + word.length).includes(1)) continue;
        taken.fill(1, i, i + word.length);
        found.push({ start: at[i] as number, end: at[i + word.length] as number, word: index });
      }
    });
    let out = "";
    let done = 0;
    for (const f of found.sort((a, b) => a.start - b.start)) {
      out += text.slice(done, f.start) + cased(standIns[f.word] as string, text.slice(f.start));
      done = f.end;
    }
    return out + text.slice(done);
  };
  /** Every string and key swapped. A value of an unknown kind could hide a word: it throws. */
  const copy = <T>(value: T): T => {
    if (typeof value === "string") return swap(value) as T;
    if (value === null || typeof value !== "object") {
      if (typeof value === "function" || typeof value === "symbol")
        throw new Error("The compiler's inputs could not be probed.");
      return value;
    }
    if (Array.isArray(value)) return value.map(copy) as T;
    if (value instanceof Map) return new Map([...value].map(([k, v]) => [copy(k), copy(v)])) as T;
    if (value instanceof Set) return new Set([...value].map(copy)) as T;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      throw new Error("The compiler's inputs could not be probed.");
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [swap(k), copy(v)])) as T;
  };
  const back = new RegExp(standIns.join("|"), "giu");
  // With no held word in the inputs there is nothing to swap, and the output is its own probe.
  const restore = (text: string) =>
    swapped.length
      ? text.replace(back, (match) =>
          cased(swapped[standIns.indexOf(match.toLowerCase())] as string, match),
        )
      : text;
  return {
    swapped,
    copy,
    restore,
    /** The words no probed input holds any more: where one stands, the engine wrote it. */
    proven(probed: unknown): Set<string> {
      const left = folded(serialized(probed));
      return new Set(all.filter((word) => !left.includes(word)));
    },
    /**
     * Whether a stretch of the probed output is made of words the engine wrote, each of them; a
     * name in code is read by its parts (runDaily is run and Daily). The compiler makes two kinds
     * of words out of its inputs. Names run together leave a capital inside, so "ShowIng" of
     * show_ing is never the word "showing". A plural ("stories" of Story) looks like any word: one
     * an input may be behind is of unsure origin, and is not the engine's.
     */
    ownWords(probed: unknown): (stretch: string) => boolean {
      const left = folded(serialized(probed));
      const plural = (word: string) =>
        [/s$/, /es$/].some((end) => end.test(word) && left.includes(word.replace(end, ""))) ||
        (word.endsWith("ies") && left.includes(`${word.slice(0, -3)}y`));
      const own = new Set([...this.proven(probed)].filter((word) => !plural(word)));
      const part = "\\p{L}\\p{Ll}+";
      const whole = new RegExp(`^${part}(?:(?:[\\s._-]+|(?=\\p{Lu}))${part})*$`, "u");
      return (stretch) =>
        whole.test(stretch) &&
        (stretch.match(new RegExp(part, "gu")) ?? []).every((word) => own.has(folded(word)));
    },
  };
}
