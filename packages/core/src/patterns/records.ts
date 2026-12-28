// Pages of a model's records: the list and its pages, the admin's data view, the review queue.

import { isScalar as isScalarNode, isSeq } from "yaml";
import { readNameList, readString } from "../context.js";
import { kebab, plural } from "../naming.js";
import type { PagePattern } from "../patterns.js";
import { followDocument } from "../sections/document.js";
import { crudOperations, dataOperations, reviewOperations } from "../sections/page-operations.js";
import { fieldEffect, followInList } from "./shared.js";

export const crud: PagePattern<"crud"> = {
  kind: "crud",
  schema: { type: "string", description: "A model to list, view, create, edit and delete." },
  example: "crud: <Model>",
  parse(ctx, value, where) {
    const model = readString(ctx, value, `"crud" in ${where}`);
    if (model === undefined) return undefined;
    ctx.reference("model", model, value);
    return { kind: "crud", model };
  },
  models: (p) => [p.model],
  manages: (p) => p.model,
  inMenu: true,
  operations: crudOperations,
  follow(spec, page, effect, ir) {
    // The page's search, filters and sort follow a renamed field, or lose a removed one.
    const f = fieldEffect(effect);
    // A filter one reference away (reports.md §2.1) follows either side of its dot.
    if (f) {
      const own = ir?.models.find((m) => m.name === page.pattern.model);
      for (const name of page.filters ?? []) {
        const [through, far] = name.split(".");
        if (!through || !far) continue;
        const reference = own?.fields.find((x) => x.name === through);
        const near = page.pattern.model === f.model && through === f.from;
        const away =
          reference?.type.kind === "relation" && reference.type.model === f.model && far === f.from;
        if (!near && !away) continue;
        const to = f.to && `${near ? f.to : through}.${away ? f.to : far}`;
        followInList(spec, ["pages", page.id, "filters"], name, to, 3);
        const defaulted = ["pages", page.id, "defaultFilter", name];
        if (spec.has(defaulted)) {
          if (to) spec.renameKey(defaulted, to);
          else spec.removeAndPrune(defaulted, 3);
        }
      }
    }
    if (f && page.pattern.model === f.model) {
      for (const key of ["search", "filters", "sortable"])
        followInList(spec, ["pages", page.id, key], f.from, f.to, 3);
      // The field's default filter follows its name, and goes with the field.
      const defaulted = ["pages", page.id, "defaultFilter", f.from];
      if (spec.has(defaulted)) {
        if (f.to) spec.renameKey(defaulted, f.to);
        else spec.removeAndPrune(defaulted, 3);
      }
    }
    // A choice's renamed values follow into its default filter; values that are gone leave it,
    // and a default with none left goes.
    if (
      effect.kind === "change-field" &&
      page.pattern.model === effect.model &&
      page.defaultFilter?.[effect.field] !== undefined
    ) {
      const path = ["pages", page.id, "defaultFilter", effect.field];
      const kept = [
        ...new Set(
          (page.defaultFilter[effect.field] as string)
            .split(",")
            .map((v) => effect.renamed?.[v.trim()] ?? v.trim())
            .filter((v) => !effect.choices || effect.choices.includes(v)),
        ),
      ];
      if (!kept.length) spec.removeAndPrune(path, 3);
      else spec.set(path, kept.length > 1 ? kept : (kept[0] as string));
    }
    // The record's document follows the fields its blocks name (record-documents.md §4.1).
    if (f && ir) {
      const refused = followDocument(spec, page, f, ir);
      if (refused) return refused;
    }
    // The contact block's user field follows a rename; when the field goes, it mails the owner.
    if (f && page.pattern.model === f.model && page.contact && page.contact.to === f.from) {
      const short = ["pages", page.id, "contact"];
      const long = [...short, "to"];
      if (spec.has(long)) spec.set(long, f.to ?? "owner");
      else if (spec.has(short)) spec.set(short, f.to ?? "owner");
    }
    return undefined;
  },
};

/** An admin view of every model (or some): each one's records, found, opened, changed. */
export const data: PagePattern<"data"> = {
  kind: "data",
  schema: {
    oneOf: [
      { type: "string", enum: ["all"] },
      { type: "array", items: { type: "string" }, minItems: 1 },
    ],
    description:
      "An administrator's view of the app's data: all (every model) or a list of models, each with its records to find, open, change and delete. For admins, unless the page's access says otherwise.",
  },
  example: "data: all",
  parse(ctx, value, where, parsed) {
    if (isScalarNode(value)) {
      if (readString(ctx, value, `"data" in ${where}`) !== "all") {
        ctx.error(value, "invalid-value", `"data" in ${where} is "all" or a list of models.`);
        return undefined;
      }
      return { kind: "data", models: (parsed.models ?? []).map((m) => m.name), all: true };
    }
    const models = readNameList(ctx, value, `"data" in ${where}`);
    // An empty list would make the page vanish without a word.
    if (!models.length) {
      if (isSeq(value))
        ctx.error(
          value,
          "invalid-value",
          `"data" in ${where} is "all" or a list of at least one model.`,
        );
      return undefined;
    }
    for (const { name, at } of models) ctx.reference("model", name, at);
    return { kind: "data", models: models.map((m) => m.name), all: false };
  },
  models: (p) => p.models,
  // Each model's list lives under the page, e.g. /admin/order-lines.
  routes: (route, p) => p.models.map((m) => `${route === "/" ? "" : route}/${kebab(plural(m))}`),
  icon: "layers",
  inMenu: true,
  access: ["admin"],
  operations: dataOperations,
};

export const review: PagePattern<"review"> = {
  kind: "review",
  schema: {
    oneOf: [
      { type: "string", enum: ["all"] },
      { type: "array", items: { type: "string" }, minItems: 1 },
    ],
    description:
      "The pictures and files waiting for review, to approve or reject with a reason: all (every model with review) or a list of models. For admins and the roles granted review in smithable.auth.yml.",
  },
  example: "review: all",
  parse(ctx, value, where, parsed) {
    const reviewed = (parsed.models ?? []).filter((m) => m.review);
    if (isScalarNode(value)) {
      if (readString(ctx, value, `"review" in ${where}`) !== "all") {
        ctx.error(value, "invalid-value", `"review" in ${where} is "all" or a list of models.`);
        return undefined;
      }
      if (!reviewed.length)
        ctx.warning(
          value,
          "review-nothing",
          `No model has "review", so the page in ${where} has nothing to show.`,
          `Add "review: [<picture field>]" to a model, or remove the page.`,
        );
      return { kind: "review", models: reviewed.map((m) => m.name), all: true };
    }
    const models = readNameList(ctx, value, `"review" in ${where}`);
    if (!models.length) {
      if (isSeq(value))
        ctx.error(
          value,
          "invalid-value",
          `"review" in ${where} is "all" or a list of at least one model.`,
        );
      return undefined;
    }
    for (const { name, at } of models) {
      ctx.reference("model", name, at);
      const model = parsed.models?.find((m) => m.name === name);
      if (model && !model.review)
        ctx.warning(
          at,
          "review-nothing",
          `${name} has no "review", so none of its files wait here.`,
          `Add "review: [<picture field>]" to ${name}, or leave it out of the list.`,
        );
    }
    return { kind: "review", models: models.map((m) => m.name), all: false };
  },
  models: (p) => p.models,
  icon: "shield",
  inMenu: true,
  access: ["admin"],
  operations: reviewOperations,
};
