// Smithable app kit: whether a drawing has room for the records a viewer is shown (DrawnRecords.tsx).

export type Words = "title" | "line" | "text" | "amount" | "badge";
type Part = Words | "picture";
type Card = { title: string; picture?: { src?: string } } & Partial<Record<Words, string>>;

/** The fewest records, the parts each must have, and the most characters in each of its words. */
export interface Fits {
  items: number;
  needs: readonly Part[];
  limits: Partial<Record<Words, number>>;
}

/** Characters as a person counts them: one for an emoji, or a letter and its accent. */
const lengthOf = (text: string) => [...new Intl.Segmenter().segment(text)].length;

/** How long an amount is, so that it stays on one line: the largest letters have two smaller sizes. */
export function long(amount: string): "some" | "more" | undefined {
  const length = lengthOf(amount);
  return length > 10 ? "more" : length > 9 ? "some" : undefined;
}

/** Why these records cannot be drawn, for the app's maker, or nothing when they can. `broken` is the
 * address of a picture that could not be loaded. */
export function misfit(cards: readonly Card[], fits: Fits, broken?: string): string | undefined {
  if (cards.length < fits.items)
    return `It shows ${cards.length} of at least ${fits.items} records.`;
  for (const card of cards) {
    const missing = fits.needs.find((part) => !card[part]);
    if (missing) return `"${card.title}" has no ${missing}.`;
    for (const [part, most] of Object.entries(fits.limits)) {
      const length = lengthOf(card[part as Words] ?? "");
      if (length > most)
        return `The ${part} of "${card.title}" is ${length} characters, over the ${most} there is room for.`;
    }
    if (broken && card.picture?.src === broken) return "A picture could not be loaded.";
  }
  return undefined;
}
