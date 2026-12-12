// The app's name sized to the sidebar by a theme's brand face (theme.css): its widest words' letters.
import type { CSSProperties } from "react";

/** How many of the name's words the theme's rule weighs, at most: past that, one word of the most of
 *  each kind stands for them all. */
const WORDS = 6;

/** The name's words that may be its widest in some face, each in capitals, small letters, digits and
 *  letters without case (a CJK one, counted at 1em), and the logo's room beside them: the theme's
 *  rule fits the name to its widest under the brand face's widths (theme.css), with no measuring. A
 *  word no larger than another in every kind is never wider, so it is left out. Words end at a space
 *  the line may break at, never at a no-break space; a character counts once, whatever its UTF-16
 *  length. */
export function nameLetters(name: string, logo: boolean): CSSProperties {
  const counts = name
    .split(/[ \t\n\r]+/)
    .filter(Boolean)
    .map((word) => {
      const n = [0, 0, 0, 0]; // capitals, small letters, digits, letters without case
      for (const c of word) {
        if (/\p{Nd}/u.test(c)) n[2]++;
        else if (c !== c.toLowerCase()) n[0]++;
        else if (/\p{L}/u.test(c) && c === c.toUpperCase()) n[3]++;
        // A small letter that becomes more in capitals (ß as SS) counts as all of them: a theme may
        // set the name in capitals.
        else n[1] += [...c.toUpperCase()].length;
      }
      return n;
    });
  const within = (a: number[], b: number[]) => a.every((x, i) => x <= (b[i] ?? 0));
  const widest = counts.filter(
    (a, i) => !counts.some((b, j) => j !== i && within(a, b) && (!within(b, a) || j < i)),
  );
  // More than WORDS may each be the widest: one word of the most of each kind stands for them all,
  // wider than any of them in every face, so none is ever sized too large.
  const words =
    widest.length > WORDS
      ? [[0, 1, 2, 3].map((k) => Math.max(...widest.map((w) => w[k] ?? 0)))]
      : widest;
  const vars: Record<string, string | number> = logo ? { "--name-logo": "2rem" } : {};
  for (let i = 0; i < WORDS; i++) {
    const n = words[i] ?? words[0] ?? [0, 0, 0, 0];
    for (const [k, kind] of ["upper", "lower", "digits", "wide"].entries())
      vars[`--name-${i + 1}-${kind}`] = n[k] ?? 0;
  }
  return vars as CSSProperties;
}
