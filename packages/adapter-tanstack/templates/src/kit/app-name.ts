// The app's name sized to the sidebar by a theme's brand face (theme.css): its widest word's letters.
import type { CSSProperties } from "react";

/** The name's widest word in capitals, small letters, digits and letters without case (a CJK one,
 *  counted at 1em), and the logo's room beside it: by them a theme with a brand face sizes the name
 *  to fit the sidebar (theme.css), with no measuring. Words end at a space the line may break at,
 *  never at a no-break space; a character counts once, whatever its UTF-16 length. */
export function nameLetters(name: string, logo: boolean): CSSProperties {
  const count = (word: string) => {
    const n = { upper: 0, lower: 0, digits: 0, wide: 0 };
    for (const c of word) {
      if (/\p{Nd}/u.test(c)) n.digits++;
      else if (c !== c.toLowerCase()) n.upper++;
      else if (/\p{L}/u.test(c) && c === c.toUpperCase()) n.wide++;
      else n.lower++;
    }
    return n;
  };
  // Capitals and wide letters weigh more than small ones in every hosted face.
  const weight = (n: ReturnType<typeof count>) =>
    n.upper * 1.3 + n.lower + n.digits * 1.1 + n.wide * 1.8;
  const n = name
    .split(/[ \t\n\r]+/)
    .map(count)
    .reduce((a, b) => (weight(b) > weight(a) ? b : a), count(""));
  return {
    "--name-upper": n.upper,
    "--name-lower": n.lower,
    "--name-digits": n.digits,
    "--name-wide": n.wide,
    ...(logo ? { "--name-logo": "2rem" } : {}),
  } as CSSProperties;
}
