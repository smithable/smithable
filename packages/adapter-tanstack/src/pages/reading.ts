// The reading view (docs/design/reading-view.md) as a page hands it on: what a screen shows and how
// the screens turn, the same for a record's parts and for a list's records.

import { kebab, type ListReadIR, type ModelIR, type UxIR } from "@smithable/core";

/** Whether the whole list has to be sorted after its computed values are made. */
export function sortedAfterRead(model: ModelIR, page: UxIR["pages"][string] | undefined): boolean {
  const field = model.fields.find((f) => f.name === page?.sort?.replace(/^-/, ""));
  return Boolean(field?.formula);
}

/** The text order object that custom code could pass to a reading view before SQL sorting. */
export function acceptsTextOrder(model: ModelIR, page: UxIR["pages"][string] | undefined): boolean {
  if (!page?.listRead) return false;
  const field = model.fields.find((f) => f.name === page.sort?.replace(/^-/, ""));
  return (
    field?.type.kind === "scalar" &&
    !["int", "decimal", "money", "bool", "date", "datetime"].includes(field.type.name)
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
