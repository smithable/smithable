// The reading view (docs/design/reading-view.md) as a page hands it on: what a screen shows and how
// the screens turn, the same for a record's parts and for a list's records.

import { kebab, type ListReadIR, type ModelIR, type UxIR } from "@smithable/core";

/**
 * Whether a list read one record after another puts them in an order no query can: a text as people
 * sort it ("Part 2" before "Part 10"), or a computed value. The server then sorts the whole list, for
 * the table and the view alike.
 */
export function sortedByName(model: ModelIR, page: UxIR["pages"][string] | undefined): boolean {
  if (!page?.listRead || !page.sort) return false;
  const field = model.fields.find((f) => f.name === page.sort?.replace(/^-/, ""));
  if (!field) return false;
  return (
    Boolean(field.formula) ||
    (field.type.kind === "scalar" &&
      !["int", "decimal", "money", "bool", "date", "datetime"].includes(field.type.name))
  );
}

export function readingProps(
  read: ListReadIR,
  /** The model whose pictures are shown and sounds are played; none when neither is. */
  files: string | undefined,
  /** Who the page does not open in the view for (`opens: page`), as code. */
  worker: string,
  indent: number,
): string {
  return [
    ...(read.text ? [`text="${read.text}"`] : []),
    ...(read.picture ? [`picture="${read.picture}"`] : []),
    ...(read.sound ? [`sound="${read.sound}"`] : []),
    ...(files ? [`files="/files/${kebab(files)}"`] : []),
    ...(read.opens === "page" ? [`atOnce={!${worker}}`] : []),
    ...(read.turn === "timed" ? ["timed", `seconds={${read.seconds}}`] : []),
    ...(read.turn === "sound" ? ["bySound"] : []),
    ...(read.fade ? ["fade"] : []),
    ...(read.awake ? [] : ["awake={false}"]),
  ]
    .map((prop) => `\n${" ".repeat(indent)}${prop}`)
    .join("");
}
