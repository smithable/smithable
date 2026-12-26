import { YamlEditor } from "./edit.js";
import type { FieldIR, ModelIR, SpecIR } from "./ir.js";
import { cardText, cardTexts } from "./ux/fields.js";
import type { UxIR } from "./ux.js";

/**
 * The rule for a card's text before 2026-12-26 (docs/design/inference.md): a long text called
 * description or summary came first. Kept here only for `smithable upgrade`, which writes out what
 * it settled where today's rule would pick another field.
 */
function cardTextByName(model: ModelIR): FieldIR | undefined {
  const texts = cardTexts(model);
  return (
    texts.find((f) => ["description", "summary"].includes(f.name)) ?? texts.find((f) => f.required)
  );
}

/**
 * Writes `table.text` on every list page whose cards the old rule gave a text by a field's name
 * and today's rule would not, so an upgraded app's cards say what they said. Returns the ux file's
 * text unchanged when there is none.
 */
export function writeCardTexts(
  text: string,
  ir: SpecIR,
  ux: UxIR | undefined,
): { text: string; written: string[] } {
  const editor = new YamlEditor(text);
  const written: string[] = [];
  for (const page of ir.pages) {
    const { pattern } = page;
    if (pattern.kind !== "crud" || ux?.pages[page.id]?.cardText !== undefined) continue;
    const model = ir.models.find((m) => m.name === pattern.model);
    const named = model && cardTextByName(model);
    if (!named || named === cardText(model, undefined).field) continue;
    editor.put(["pages", page.id, "table", "text"], named.name);
    written.push(`${page.id}: text ${named.name}`);
  }
  return { text: written.length ? editor.text : text, written };
}
