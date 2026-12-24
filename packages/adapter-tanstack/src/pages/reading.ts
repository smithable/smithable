// The reading view (docs/design/reading-view.md) as a page hands it on: what a screen shows and how
// the screens turn, the same for a record's parts and for a list's records.

import { kebab, type ListReadIR } from "@smithable/core";

export function readingProps(
  read: ListReadIR,
  /** The model whose pictures are shown; none when no picture is. */
  pictures: string | undefined,
  /** Who the page does not open in the view for (`opens: page`), as code. */
  worker: string,
  indent: number,
): string {
  return [
    ...(read.text ? [`text="${read.text}"`] : []),
    ...(read.picture ? [`picture="${read.picture}"`] : []),
    ...(pictures ? [`files="/files/${kebab(pictures)}"`] : []),
    ...(read.opens === "page" ? [`atOnce={!${worker}}`] : []),
    ...(read.turn === "timed" ? ["timed", `seconds={${read.seconds}}`] : []),
    ...(read.fade ? ["fade"] : []),
    ...(read.awake ? [] : ["awake={false}"]),
  ]
    .map((prop) => `\n${" ".repeat(indent)}${prop}`)
    .join("");
}
