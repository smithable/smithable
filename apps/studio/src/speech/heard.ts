// Which request holds words the browser heard (T4186), so Smith can say so to the model.

/**
 * Whether a question still holds words that were dictated (T4186): one of the pieces heard is in
 * it, whatever else was typed around it. A question replaced, or set by a click, holds none.
 */
export function spokenIn(question: string, heard: string[]): boolean {
  const flat = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim();
  const asked = flat(question);
  return heard.some((words) => flat(words) !== "" && asked.includes(flat(words)));
}
