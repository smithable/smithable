// The app's name sized to the sidebar by a theme's brand face (theme.css): its widest words' letters.
import type { CSSProperties } from "react";

/** How many of the name's words the theme's rule weighs, at most: more that may each be the widest
 *  is a name the size floor and the kit's last-resort wrap take care of. */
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
        else n[1]++;
      }
      return n;
    });
  const within = (a: number[], b: number[]) => a.every((x, i) => x <= (b[i] ?? 0));
  const words = counts
    .filter((a, i) => !counts.some((b, j) => j !== i && within(a, b) && (!within(b, a) || j < i)))
    // The longest first, when more than WORDS remain (ties all stay up to WORDS).
    .sort((a, b) => b.reduce((x, y) => x + y, 0) - a.reduce((x, y) => x + y, 0))
    .slice(0, WORDS);
  const vars: Record<string, string | number> = logo ? { "--name-logo": "2rem" } : {};
  for (let i = 0; i < WORDS; i++) {
    const n = words[i] ?? words[0] ?? [0, 0, 0, 0];
    for (const [k, kind] of ["upper", "lower", "digits", "wide"].entries())
      vars[`--name-${i + 1}-${kind}`] = n[k] ?? 0;
  }
  return vars as CSSProperties;
}
