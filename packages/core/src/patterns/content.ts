// Pages of writing: articles from a model's records, and the privacy page written from the app.

import { isMap, type ParsedNode } from "yaml";
import { type At, checkKeys, mapEntries, type ParseContext, readString } from "../context.js";
import { type FieldIR, type PatternOf, type SpecIR, titleField, USER_MODEL } from "../ir.js";
import { capitalize } from "../naming.js";
import type { PagePattern } from "../patterns.js";
import { missingIn } from "../plain.js";
import { articlesOperations, legalOperations } from "../sections/page-operations.js";
import { DATES, fieldEffect } from "./shared.js";

/** The fields an articles page names, and what each must be (docs/design/articles.md). */
const ARTICLE_KEYS = ["title", "body", "picture", "date", "address", "summary", "author"] as const;

/** A model's records as articles: a list newest first, and a page per article. */
export const articles: PagePattern<"articles"> = {
  kind: "articles",
  schema: {
    oneOf: [
      {
        type: "string",
        description:
          "A model with a title and a markdown body; its other parts are read from the fields' types (docs/design/inference.md).",
      },
      {
        type: "object",
        required: ["model"],
        additionalProperties: false,
        properties: {
          model: { type: "string", description: "The model whose records are the articles." },
          title: { type: "string", description: "The article's title." },
          body: { type: "string", description: "A markdown field: the article itself." },
          picture: {
            type: "string",
            description: "A picture field shown with the article; none for no picture.",
          },
          date: {
            type: "string",
            description: "A date or date-time field: when it appeared; none for no date.",
          },
          address: {
            type: "string",
            description:
              "A unique string field: the article's address (/blog/<address>); none for the number.",
          },
          summary: {
            type: "string",
            description:
              "A string or text field shown in the list; none for the body's first paragraph.",
          },
          author: {
            type: "string",
            description:
              "A field that refers to the user who wrote it, shown with the article; none for no author.",
          },
        },
      },
    ],
    description: "A model's records as articles: a blog, news or a knowledge base.",
  },
  example: "articles: <Model>",
  parse: (ctx, value, where, parsed) => readArticles(ctx, value, where, parsed),
  models: (p) => [p.model],
  icon: "book",
  inMenu: true,
  operations: articlesOperations,
  follow(spec, page, effect) {
    // A renamed field is renamed where the page names it; a removal it relies on is refused.
    const f = fieldEffect(effect);
    const p = page.pattern;
    if (!f || f.model !== p.model) return undefined;
    const keys = ARTICLE_KEYS.filter((key) => p[key] === f.from);
    if (!keys.length) return undefined;
    if (!f.to)
      return {
        refusal: `The ${page.id} page shows ${f.model}.${f.from} in its articles; change or remove the page first.`,
      };
    const path = (key: string) => ["pages", page.id, "articles", key];
    for (const key of keys) if (spec.has(path(key))) spec.set(path(key), f.to);
    return undefined;
  },
};

export const legal: PagePattern<"legal"> = {
  kind: "legal",
  schema: {
    type: "string",
    enum: ["privacy"],
    description:
      "A privacy page written from the app itself: who runs it, what it stores and why, cookies, mail, logs, your rights. The operator's details are texts in smithable.content.yml (operator: name, address, email, country, hosting).",
  },
  example: "legal: privacy",
  parse(ctx, value, where) {
    const kind = readString(ctx, value, `"legal" in ${where}`);
    if (kind === undefined) return undefined;
    if (kind !== "privacy") {
      ctx.error(
        value,
        "invalid-value",
        `"legal" in ${where} is "privacy" (the only legal page so far).`,
      );
      return undefined;
    }
    return { kind: "legal", legal: "privacy" };
  },
  models: () => [],
  icon: "shield",
  // Linked from the site's footer and the consent bar, not a menu entry.
  inMenu: false,
  // The operator's details, and a part of the maker's own words under the generated text.
  parts: () => ({ operator: "operator", more: "custom" }),
  operations: legalOperations,
};

/**
 * An articles page, short (`articles: Post`) or long (`{ model, title, body, … }`). Each part
 * not named is inferred by type and name; one that cannot be, or is found twice, is an error.
 */
function readArticles(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  parsed: Partial<SpecIR>,
): PatternOf<"articles"> | undefined {
  const at = `the articles of ${where}`;
  let modelName: string | undefined;
  let modelAt: At = node;
  const given: Record<string, { value: string; at: At }> = {};
  if (isMap(node)) {
    for (const { key, value } of checkKeys(ctx, mapEntries(ctx, node, at) ?? [], at, {
      allowed: ["model", ...ARTICLE_KEYS],
    })) {
      const text = readString(ctx, value, `"${key}" in ${at}`);
      if (text === undefined) continue;
      if (key === "model") {
        modelName = text;
        modelAt = value;
      } else given[key] = { value: text, at: value };
    }
    if (modelName === undefined) {
      ctx.error(node, "missing-key", `${capitalize(at)} needs "model".`);
      return undefined;
    }
  } else modelName = readString(ctx, node, `"articles" in ${where}`);
  if (modelName === undefined) return undefined;
  ctx.reference("model", modelName, modelAt);
  const model = parsed.models?.find((m) => m.name === modelName);
  if (!model) return { kind: "articles", model: modelName, title: "", body: "" };
  const stored = model.fields.filter((f) => !f.formula);
  const kindOf = (f: FieldIR) =>
    f.type.kind === "relation" && f.type.model === USER_MODEL && !f.type.many
      ? "user"
      : f.type.kind === "scalar"
        ? f.type.name
        : f.type.kind;
  // What each part may be (docs/design/inference.md: by the fields' types, never their names).
  // Unnamed, a part is the one field of its kind not taken by another part; the title is the
  // record's title field. Named, the field must be of the kind; "none" leaves an optional part out.
  const rules: Record<
    (typeof ARTICLE_KEYS)[number],
    { kinds: string[]; infer?: string[]; words: string; unique?: boolean }
  > = {
    title: { kinds: ["string"], words: "string" },
    body: { kinds: ["markdown"], words: "markdown" },
    picture: { kinds: ["picture"], words: "picture" },
    date: { kinds: DATES, words: "date or datetime" },
    address: { kinds: ["string"], words: "unique string", unique: true },
    summary: { kinds: ["string", "text"], infer: ["text"], words: "string or text" },
    author: { kinds: ["user"], words: "User" },
  };
  const result: PatternOf<"articles"> = { kind: "articles", model: modelName, title: "", body: "" };
  // A field named for one part is no candidate for another.
  const taken = new Set(Object.values(given).map((g) => g.value));
  for (const key of ARTICLE_KEYS) {
    const rule = rules[key];
    const fits = (f: FieldIR, kinds = rule.kinds) =>
      kinds.includes(kindOf(f) ?? "") && (!rule.unique || Boolean(f.unique));
    const named = given[key];
    let found: string | undefined;
    if (named) {
      const f = model.fields.find((x) => x.name === named.value);
      const also = ARTICLE_KEYS.find((k) => k !== key && given[k]?.value === named.value);
      if (named.value === "none" && key !== "title" && key !== "body") continue;
      if (!f)
        ctx.error(
          named.at,
          "unknown-field",
          `${modelName} has no field named "${named.value}".`,
          ...missingIn(
            modelName,
            "field",
            named.value,
            model.fields.map((x) => x.name),
          ),
        );
      else if (also)
        ctx.error(
          named.at,
          "invalid-value",
          `"${named.value}" is both the ${also} and the ${key} of ${at}: a field is one part.`,
        );
      else if (!fits(f))
        ctx.error(
          named.at,
          "invalid-value",
          `"${named.value}" is the ${key} of ${at}: it must be a ${rule.words} field.`,
        );
      else found = f.name;
    } else if (key === "title") {
      const title = stored.find((f) => f.name === titleField(model));
      found = title && fits(title) && !taken.has(title.name) ? title.name : undefined;
    } else {
      const candidates = stored.filter((f) => fits(f, rule.infer) && !taken.has(f.name));
      if (candidates.length > 1)
        ctx.error(
          modelAt,
          "missing-key",
          `${modelName} has several ${rule.infer ? rule.infer.join(" or ") : rule.words} fields (${candidates.map((f) => f.name).join(", ")}): name the ${key} of ${at}, or "${key}: none".`,
          `Write "articles: { model: ${modelName}, ${key}: ${candidates[0]?.name} }".`,
        );
      else found = candidates[0]?.name;
    }
    if (found) {
      result[key] = found;
      taken.add(found);
    }
  }
  for (const key of ["title", "body"] as const)
    if (!result[key] && !given[key])
      ctx.error(
        modelAt,
        "missing-key",
        key === "body"
          ? `${modelName} has no markdown field for the body of ${at}.`
          : `${modelName} has no stored string field for the title of ${at} (its records are named by ${titleField(model)}).`,
        key === "body"
          ? `Add one, e.g. "body: markdown!", or name it with "body".`
          : `Name a string field with "title" (or "namedBy" on ${modelName}).`,
      );
  return result;
}
