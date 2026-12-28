// The models' texts in the content file (../content.ts): a model's labels, its fields' labels,
// help and values, its reservation block's words, and its show window's.

import type { ParsedNode } from "yaml";
import type { ContentIR, FieldContent, ModelContent } from "../content.js";
import { checkKeys, mapEntries, type ParseContext, readString } from "../context.js";
import type { SpecIR } from "../ir.js";
import { capitalize } from "../naming.js";
import { called } from "../plain.js";
import { named, readTexts } from "./shared.js";

/** The reservation block's texts: the buttons, and what it says when full or booked. */
export const RESERVE_TEXTS = ["book", "cancel", "full", "booked"];

/** A show window's words (show-window.md §9): the form's group and filter, and its two times. */
export const WINDOW_TEXTS = ["title", "from", "until"];

export function readModels(
  ctx: ParseContext,
  node: ParsedNode | null,
  ir: SpecIR,
  content: ContentIR,
  modelKeys: Map<string, ParsedNode>,
): void {
  for (const model of named(
    ctx,
    node,
    `"models"`,
    ir.models.map((m) => m.name),
    "model",
  )) {
    modelKeys.set(model.key, model.keyNode);
    const spec = ir.models.find((m) => m.name === model.key);
    const where = `model "${model.key}"`;
    const entries = mapEntries(ctx, model.value, where) ?? [];
    const known = checkKeys(ctx, entries, where, {
      textsOf: called(model.key),
      allowed: ["label", "pluralLabel", "fields", "reserve", "window"],
    });
    const result: ModelContent = { fields: {} };
    for (const { key, value, keyNode } of known) {
      if (key === "label" || key === "pluralLabel") {
        const text = readString(ctx, value, `"${key}" of ${where}`);
        if (text !== undefined) result[key] = text;
      }
      if (key === "reserve") {
        if (spec && !spec.capacity)
          ctx.error(
            keyNode,
            "invalid-key",
            `${capitalize(where)} has no capacity, so nothing is reserved on it.`,
          );
        else result.reserve = readTexts(ctx, value, `"reserve" of ${where}`, RESERVE_TEXTS);
      }
      if (key === "window") {
        if (spec && !spec.window)
          ctx.error(
            keyNode,
            "invalid-key",
            `${capitalize(where)} has no show window, so it has no words for one.`,
          );
        else result.window = readTexts(ctx, value, `"window" of ${where}`, WINDOW_TEXTS);
      }
      if (key !== "fields" || !spec) continue;
      for (const field of named(
        ctx,
        value,
        `the fields of ${where}`,
        spec.fields.map((f) => f.name),
        "field",
        spec.name,
      )) {
        const fieldWhere = `field "${model.key}.${field.key}"`;
        const specField = spec.fields.find((f) => f.name === field.key);
        const fieldEntries = mapEntries(ctx, field.value, fieldWhere) ?? [];
        const fieldKnown = checkKeys(ctx, fieldEntries, fieldWhere, {
          textsOf: `The field ${called(field.key)}`,
          allowed: ["label", "help", "values"],
        });
        const texts: FieldContent = readTexts(
          ctx,
          null,
          fieldWhere,
          [],
          fieldKnown.filter((e) => e.key !== "values"),
        );
        const values = fieldKnown.find((e) => e.key === "values");
        if (values) {
          const choices = specField?.type.kind === "choice" ? specField.type.values : [];
          if (choices.length === 0) {
            ctx.error(
              values.keyNode,
              "invalid-key",
              `${capitalize(fieldWhere)} is not a choice field, so it has no values.`,
            );
          } else {
            texts.values = {};
            for (const choice of named(
              ctx,
              values.value,
              `the values of ${fieldWhere}`,
              choices,
              "value",
            )) {
              const text = readString(ctx, choice.value, `The text for "${choice.key}"`);
              if (text !== undefined) texts.values[choice.key] = text;
            }
          }
        }
        result.fields[field.key] = texts;
      }
    }
    content.models[model.key] = result;
  }
}
