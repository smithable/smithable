import type { AuthIR, ContentIR, SpecIR, ThemeIR, UxIR } from "@smithable/core";
import { hashRule } from "./project-index.js";

/** When the app's shared presentation changes, each page displays that change too. */
export function previewPageVersions({
  ir,
  auth,
  content,
  ux,
  themes,
}: {
  ir?: SpecIR;
  auth?: AuthIR;
  content?: ContentIR;
  ux?: UxIR;
  themes?: ThemeIR[];
}): Map<string, string> {
  if (!ir) return new Map();
  const { pages, ...app } = ir;
  const { pages: copy, ...words } = content ?? {};
  const { pages: looks, inherited: _inherited, ...look } = ux ?? {};
  const shared = hashRule(
    JSON.stringify([
      app,
      auth,
      words,
      look,
      themes?.find((theme) => theme.name === ux?.theme.preset),
    ]),
  );
  return new Map(
    pages.map((page) => [
      page.id,
      hashRule(JSON.stringify([shared, page, copy?.[page.id], looks?.[page.id]])),
    ]),
  );
}
