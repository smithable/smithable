import { humanize, listed, plural, validateContent, validateSpec } from "@smithable/core";

/**
 * Kinds of record as a person reads them in a question: the app's own words for each, else its
 * name in plain words, listed in a sentence ("houses and issues").
 */
export function called(files: Record<string, string>, kinds: readonly string[]): string {
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  const text = files["smithable.content.yml"];
  const content =
    ir && text ? validateContent({ path: "smithable.content.yml", text }, ir).content : undefined;
  const label = (kind: string) =>
    (content?.models[kind]?.pluralLabel ?? humanize(plural(kind))).toLocaleLowerCase();
  // Two kinds the app calls the same are told apart by their own names: who sees what is no guess.
  const labels = (ir?.models ?? []).map((m) => label(m.name));
  return listed(
    kinds.map((kind) => {
      const own = label(kind);
      return labels.indexOf(own) === labels.lastIndexOf(own)
        ? own
        : `${own} (${humanize(kind).toLocaleLowerCase()})`;
    }),
  );
}
