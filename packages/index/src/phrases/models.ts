import { identifier, pageModel } from "@smithable/core";
import { KINDS } from "../summary.js";
import { modelFor } from "./concepts.js";
import type { Rule, Scope } from "./rule.js";
import { camel, dropArticles, key, list, plural, sentence, words } from "./words.js";

interface NewField {
  name: string;
  type: string;
}

/** What "a phone number", "a delivery date" or "a total amount" means as a new field. */
function newField(phrase: string, scope: Scope, requiredByDefault = false): NewField | undefined {
  let text = dropArticles(phrase.replace(/\((.*?)\)/g, " $1 ").replace(/\s+/g, " "));
  let required = requiredByDefault;
  const flag = (re: RegExp, value: boolean) => {
    if (re.test(text)) {
      text = text.replace(re, " ").replace(/\s+/g, " ").trim();
      required = value;
    }
  };
  flag(/\b(?:required|mandatory|which must be filled in|that must be filled in)\b/, true);
  flag(/\b(?:optional|not required)\b/, false);
  // "a VAT number field", "a status column": the word names what it is, not the field.
  text = dropArticles(text)
    .replace(/^(?:new )?(?:field|column) (?:called|named) /, "")
    .replace(/(\S)\s+(?:field|column)$/, "$1");
  if (!text) return undefined;
  // "belongs to a customer", "linked to a customer", "for a customer": a reference.
  const reference = /^(?:belongs to|linked to|refers to|references|assigned to|for|of) (.+)$/.exec(
    text,
  );
  if (reference?.[1]) {
    const target = modelFor(scope.ir, reference[1]);
    if (!target) return undefined;
    const name = identifier(key(reference[1]));
    return { name, type: `${target.name}${required ? "!" : ""}` };
  }
  const list = /^(?:a list of|many|several|its) (.+)$/.exec(text);
  if (list?.[1]) {
    const target = modelFor(scope.ir, list[1]);
    if (!target) return undefined;
    return { name: identifier(plural(key(list[1]))), type: `${target.name}[]` };
  }
  const kind = inferKind(text);
  if (!kind) return undefined;
  const name = identifier(kind.name);
  if (!name) return undefined;
  return { name, type: `${kind.type}${required ? "!" : ""}` };
}

/** The scalar type a phrase implies and the words that name the field. */
function inferKind(text: string): { type: string; name: string } | undefined {
  const exact = Object.entries(KINDS).find(
    ([type, phrase]) => type !== "decimal" && key(phrase) === key(text),
  );
  if (exact) {
    const [type] = exact;
    return { type, name: KIND_NAMES[type] ?? type };
  }
  const rules: [RegExp, string, (m: RegExpExecArray) => string][] = [
    [/^(.*?)\s*\b(?:e-?mail(?: address)?)$/, "email", (m) => (m[1] ? `${m[1]} email` : "email")],
    [
      /^(.*?)\s*\b(?:phone(?: number)?|telephone(?: number)?|mobile(?: number)?)$/,
      "phone",
      // "A mobile number" beside a phone is its own field, named as it was asked for.
      (m) => {
        const what = /mobile/.test(m[0]) ? "mobile" : "phone";
        return m[1] ? `${m[1]} ${what}` : what;
      },
    ],
    [
      /^(.*?)\s*\b(?:website|web address|url|homepage|home page|link)$/,
      "url",
      (m) => (m[1] ? `${m[1]} url` : "website"),
    ],
    [/^(.*?)\s*\b(?:date|day|deadline|birthday)$/, "date", (m) => m[0]],
    [
      /^(.*?)\s*\b(?:time|timestamp|date and time)$/,
      "datetime",
      (m) => m[0].replace("date and time", "at"),
    ],
    [
      /^(.*?)\s*\b(?:amount|price|cost|total|fee|salary|budget|balance|sum)$/,
      "money",
      (m) => (m[1] ? m[1] : m[0]),
    ],
    [/^(?:number of|count of|how many) (.+)$/, "int", (m) => `${m[1]} count`],
    // "number" alone ("an order number", "a VAT number") is an identifier, so a string below.
    [/^(.*?)\s*\b(?:count|quantity|age|capacity|year)$/, "int", (m) => m[0]],
    [
      /^(.*?)\s*\b(?:percentage|percent|rate|weight|height|length|width|score|rating)$/,
      "decimal",
      (m) => m[0],
    ],
    [
      /^(.*?)\s*\b(?:notes?|description|comments?|remarks?|summary|bio|details|text)$/,
      "text",
      (m) => m[0],
    ],
    // A grade with its usual steps; a status needs its own values (below).
    [/^(.*?)\s*\b(?:severity)$/, "low | medium | high", (m) => m[0]],
    [/^(.*?)\s*\b(?:priority)$/, "low | normal | high", (m) => m[0]],
    [/^(?:whether|if) (.+)$/, "bool", (m) => m[1] ?? m[0]],
    [/^(?:is|has) (.+)$/, "bool", (m) => m[0]],
    [/^(.*?)\s*\b(?:flag|yes or no)$/, "bool", (m) => m[1] || m[0] || ""],
  ];
  for (const [re, type, name] of rules) {
    const m = re.exec(text);
    if (m) {
      const n = name(m).trim();
      // "a total amount" is the money field `total`; "an amount" alone is `amount`.
      return { type, name: n || text };
    }
  }
  // A plain noun phrase is a short text: "a nickname", "a reference".
  return /^[a-z][a-z' -]*$/.test(text) && text.split(" ").length <= 3
    ? { type: "string", name: text }
    : undefined;
}

const KIND_NAMES: Record<string, string> = {
  int: "number",
  decimal: "value",
  money: "amount",
  bool: "flag",
  date: "date",
  datetime: "dateTime",
  email: "email",
  phone: "phone",
  url: "website",
};

export const MODEL_RULES: Rule[] = [
  {
    // "add orders: each order has a number, belongs to a customer and has a total amount"
    name: "add model",
    match(text, scope) {
      const m =
        /^(?:add|create|introduce|we (?:also )?have) (?<plural>[a-z][a-z ]*?)(?::|,|;| -| where| which| that) (?:each|every|an?|one) (?<singular>[a-z][a-z ]*?) (?:has|have|with|contains|holds|stores) (?<fields>.+)$/.exec(
          text,
        ) ??
        /^(?:add|create) (?:a |an )?(?<singular>[a-z][a-z ]*?) (?:model|record|table|entity) (?:with|having|that has) (?<fields>.+)$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const name = identifier(dropArticles(m.groups.singular ?? ""));
      if (!name) return null;
      const model = name[0]?.toUpperCase() + name.slice(1);
      if (scope.ir.models.some((x) => x.name === model || key(x.name) === key(model))) return null;
      const fields: Record<string, string> = {};
      for (let item of list(m.groups.fields ?? "")) {
        item = item.replace(/^(?:has|have|with|and) /, "").trim();
        const field = newField(item, scope, true);
        if (!field || fields[field.name]) return null;
        fields[field.name] = field.type;
      }
      if (Object.keys(fields).length === 0) return null;
      return [{ op: "addModel", args: { model, fields } }];
    },
  },
  {
    // "customers should have a phone number", "add a website to customers", "give each order a due date"
    name: "add field",
    match(text, scope) {
      const m =
        /^(?<model>.+?) (?:should|must|need to|needs to|ought to|will) (?:also )?(?:have|get|carry|store|record|include) (?<field>.+)$/.exec(
          text,
        ) ??
        /^(?<model>.+?) (?:need|needs|get|gets|have|has) (?:a |an )(?<field>.+)$/.exec(text) ??
        /^(?:add|store|record|track) (?<field>.+?) (?:to|on|for|in) (?<model>.+)$/.exec(text) ??
        /^give (?<model>.+?) (?<field>(?:a|an) .+)$/.exec(text);
      if (!m?.groups) return undefined;
      const model = modelFor(scope.ir, m.groups.model ?? "");
      if (!model) return null;
      const required =
        /\b(?:must|required|mandatory)\b/.test(text) && !/\b(?:optional|not required)\b/.test(text);
      // "a status: draft, sent or paid" names its values; "a status" alone cannot be guessed.
      const asked = m.groups.field ?? "";
      const status =
        /^(?:a |an |the )?(?<name>[a-z][a-z ]*?(?:status|state|stage))(?:\s*(?::|,|with (?:the )?values|which can be|one of|that is)\s*(?<values>.+))?$/.exec(
          asked.trim(),
        );
      if (status?.groups && !status.groups.values)
        return {
          refusal: `A ${status.groups.name} needs its values: say which, e.g. "${m.groups.model} should have a ${status.groups.name}: draft, sent or paid".`,
        };
      const field = status?.groups?.values
        ? {
            name: camel(status.groups.name ?? "status"),
            type: status.groups.values
              .split(/,| or | and /)
              .map((v) => camel(v.trim().replace(/^(?:a |an |the )/, "")))
              .filter(Boolean)
              .join(" | "),
          }
        : newField(asked, scope, required);
      if (!field) return null;
      const there = model.fields.find(
        (f) => f.name === field.name || key(f.name) === key(field.name),
      );
      if (there)
        return {
          refusal: `${sentence(plural(words(model.name)))} already have a field called "${words(there.name)}".`,
        };
      // Shown in the model's list as the Change form does by default: a starter names its list's
      // columns, and without this the preview showed no change at all (the stranger walk).
      const listed = scope.ir.pages.some(
        (p) => p.pattern.kind === "crud" && pageModel(p) === model.name,
      );
      return [
        {
          op: "addField",
          args: {
            model: model.name,
            field: field.name,
            type: field.type,
            ...(listed ? { list: true } : {}),
          },
        },
      ];
    },
  },
];
