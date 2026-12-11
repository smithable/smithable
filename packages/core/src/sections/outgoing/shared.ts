// What more than one part of the outgoing section uses (../outgoing.ts).

/** "a and b", "a, b and c". */
export const andList = (words: string[]) =>
  words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : (words[0] ?? "");

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
