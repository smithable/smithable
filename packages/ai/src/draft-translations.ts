import { type ProjectFiles, validateContent, validateSpec } from "@smithable/core";
import { LANGUAGE_NAMES } from "./language.js";

/**
 * In an app whose texts are not English, the texts that would still show an English name (a
 * model, field, choice value, action or page with no text of its own), as setText paths: one
 * language throughout, not Swedish labels beside "Resolve" and "new or handled".
 */
export function untranslated(
  files: ProjectFiles,
): { language: string; paths: string[] } | undefined {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  if (!ir) return undefined;
  const content = validateContent(
    { path: "smithable.content.yml", text: files.content ?? "" },
    ir,
  ).content;
  if (!content || content.language === "en") return undefined;
  const paths: string[] = [];
  for (const model of ir.models) {
    const own = content.models[model.name];
    if (!own?.label) paths.push(`models.${model.name}.label`);
    if (!own?.pluralLabel) paths.push(`models.${model.name}.pluralLabel`);
    for (const field of model.fields) {
      const texts = own?.fields[field.name];
      if (!texts?.label) paths.push(`models.${model.name}.fields.${field.name}.label`);
      if (field.type.kind === "choice")
        for (const value of field.type.values)
          if (!texts?.values?.[value])
            paths.push(`models.${model.name}.fields.${field.name}.values.${value}`);
    }
  }
  for (const action of ir.actions)
    if (!content.actions[action.name]?.label) paths.push(`actions.${action.name}.label`);
  for (const page of ir.pages)
    if (!content.pages[page.id]?.title) paths.push(`pages.${page.id}.title`);
  return paths.length ? { language: LANGUAGE_NAMES[content.language], paths } : undefined;
}
