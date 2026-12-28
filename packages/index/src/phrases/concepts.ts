import type { FieldIR, ModelIR, PageIR, SpecIR } from "@smithable/core";
import { KINDS } from "../summary.js";
import { key } from "./words.js";

/**
 * The model an app's own verb makes a record of: "book" a class is adding a Booking, "order" an
 * Order, "register" a Registration, "apply" an Application ("who can book a class?", the stranger
 * walk). The verb's stems against the models' names; undefined when none fits.
 */
export function modelByVerb(ir: SpecIR, verb: string): ModelIR | undefined {
  const v = verb.toLowerCase().replace(/ing$|ed$|s$/, "");
  const stems = [v, `${v}e`, v.replace(/e$/, ""), v.replace(/y$/, "i")];
  return ir.models.find((m) => {
    const k = key(m.name).replace(/ /g, "");
    return stems.some(
      (s) =>
        s.length >= 3 &&
        (k === s ||
          k.startsWith(`${s}ing`) ||
          k.startsWith(`${s}ation`) ||
          k.startsWith(`${s}ment`) ||
          k === `${s}er` ||
          k === `${s}r`),
    );
  });
}

/** The one model a phrase names ("customers", "each class type"), or undefined. */
export function modelFor(ir: SpecIR, phrase: string): ModelIR | undefined {
  const wanted = key(phrase.replace(/\b(?:record|records|entry|entries|model)$/, ""));
  if (!wanted) return undefined;
  const found = ir.models.filter((m) => key(m.name) === wanted);
  return found.length === 1 ? found[0] : undefined;
}

/** A field of `model` by name or by the words of its label: "phone number" finds `phone`. */
export function fieldFor(model: ModelIR, phrase: string): FieldIR | undefined {
  const wanted = key(phrase.replace(/ field$/, ""));
  if (!wanted) return undefined;
  const exact = model.fields.filter((f) => key(f.name) === wanted);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return undefined;
  // "phone number" is the phone field, "email address" the email; only when that is unique.
  const trimmed = wanted.replace(/ (?:number|address|field)$/, "");
  const loose = model.fields.filter(
    (f) =>
      key(f.name) === trimmed ||
      (f.type.kind === "scalar" && key(KINDS[f.type.name] ?? "") === wanted),
  );
  return loose.length === 1 ? loose[0] : undefined;
}

/** A field named without its model: the one field of that name across all models. */
export function fieldAnywhere(
  ir: SpecIR,
  phrase: string,
): { model: ModelIR; field: FieldIR } | undefined {
  const found = ir.models.flatMap((model) => {
    const field = fieldFor(model, phrase);
    return field ? [{ model, field }] : [];
  });
  return found.length === 1 ? found[0] : undefined;
}

/** A page by its name ("customers", "the class types page") or as the list of a model. */
export function pageFor(ir: SpecIR, phrase: string): PageIR | undefined {
  const wanted = key(phrase.replace(/ (?:page|list|screen)$/, ""));
  if (!wanted) return undefined;
  const byName = ir.pages.filter((p) => key(p.id) === wanted);
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) return undefined;
  const model = modelFor(ir, phrase.replace(/ (?:page|list|screen)$/, ""));
  const byModel = model
    ? ir.pages.filter((p) => p.pattern.kind === "crud" && p.pattern.model === model.name)
    : [];
  if (byModel.length <= 1) return byModel[0];
  // Several lists of the model (a catalog, my items, saved ones): the one at "/", else the
  // one named after the model, else the only one that is not the viewer's own or saved records.
  // key() is singular: "items" and "item" both name the Item model's page.
  const named = key(model?.name ?? "");
  const everyone = byModel.filter((p) => !p.mine && p.favorites !== "only");
  return (
    byModel.find((p) => p.route === "/") ??
    byModel.find((p) => key(p.id) === named) ??
    (everyone.length === 1 ? everyone[0] : undefined)
  );
}
