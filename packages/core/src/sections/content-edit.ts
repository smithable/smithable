import { LANGUAGES } from "../content.js";
import type { YamlEditor, YamlValue } from "../edit.js";
import { type Editors, OperationError } from "../operation.js";

/** The content file an edit in a language goes to: the app's own, or that translation's. */
export function contentIn(editors: Editors, language: string | undefined): YamlEditor {
  const main = (editors.content.get(["language"]) as string | undefined) ?? LANGUAGES[0];
  const content =
    language === undefined || language === main
      ? editors.content
      : editors.translations.get(language);
  if (!content)
    throw new OperationError(
      `The app is not in "${language}": add it first (smithable op addLanguage ${language}).`,
    );
  return content;
}

/** Sets a text (or a picture), creating missing parents (e.g. a page with no texts yet), but not list items. */
export function put(content: YamlEditor, path: string[], text: YamlValue) {
  if (!content.has(path)) {
    let found = path.slice(0, -1);
    while (found.length > 0 && !content.has(found)) found = found.slice(0, -1);
    if (Array.isArray(content.get(found)))
      throw new OperationError(`There is no ${path.join(".")}.`);
  }
  content.put(path, text);
}
