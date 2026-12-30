/**
 * The file's text with its anchor replaced by `to`, taken literally (`$` included). A missing
 * anchor throws: the file changed, and the app would otherwise come out without the edit. A text
 * anchor is replaced wherever it stands, a pattern where it first matches.
 */
export function edit(path: string, content: string, anchor: string | RegExp, to: string): string {
  if (typeof anchor === "string") {
    const parts = content.split(anchor);
    if (parts.length > 1) return parts.join(to);
  } else {
    const found = anchor.exec(content);
    if (found)
      return content.slice(0, found.index) + to + content.slice(found.index + found[0].length);
  }
  throw new Error(`${path} has changed, the anchor is gone: ${anchor}`);
}
