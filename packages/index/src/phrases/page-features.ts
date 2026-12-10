import { type FieldIR, filterable, sortableBy, USER_MODEL } from "@smithable/core";
import { fieldFor, pageFor } from "./concepts.js";
import type { PhraseOperation, Rule, Scope } from "./rule.js";
import { list } from "./words.js";

/**
 * A list's filters or sort choice from a sentence: the page (a crud page, by its name or its
 * model's), then the fields; a field already listed adds nothing ("already done").
 */
function listKeyChange(
  scope: Scope,
  key: "filters" | "sortable",
  pageText: string,
  fieldsText: string,
): PhraseOperation[] | { refusal: string } | null {
  const page = pageFor(scope.ir, pageText);
  if (!page || page.pattern.kind !== "crud") return null;
  const model = scope.ir.models.find(
    (x) => page.pattern.kind === "crud" && x.name === page.pattern.model,
  );
  if (!model) return null;
  const fits = key === "filters" ? filterable : sortableBy;
  const fields: string[] = [];
  for (const phrase of list(fieldsText)) {
    const field = fieldFor(model, phrase);
    // A name the rule cannot resolve ("start time", "cheapest first") is the model's to read,
    // not a refusal: the rule may have matched the wrong words (T731).
    if (!field) return null;
    if (!fits(field)) return null;
    fields.push(field.name);
  }
  const current = page[key] ?? [];
  const added = fields.filter((f) => !current.includes(f));
  if (added.length === 0) return null;
  return [
    {
      op: key === "filters" ? "setFilters" : "setSortable",
      args: { page: page.id, fields: [...current, ...added] },
    },
  ];
}

const searchable = (field: FieldIR) =>
  (field.type.kind === "scalar" &&
    ["string", "text", "email", "phone", "url"].includes(field.type.name)) ||
  field.type.kind === "choice";

export const FEATURE_RULES: Rule[] = [
  {
    // "search customers by name on the customers page", "customers should be searchable by name and email"
    name: "search",
    match(text, scope) {
      const m =
        /^(?:allow (?:users |people )?to |let (?:users |people )?)?search(?:ing)? (?:for |through |in )?(?<target>.+?) by (?<fields>.+?)(?: on (?:the )?(?<page>.+?)(?: page)?)?$/.exec(
          text,
        ) ??
        /^(?:the )?(?<target>.+?) (?:should be|must be|are|is) searchable by (?<fields>.+)$/.exec(
          text,
        ) ??
        /^add (?:a )?search (?:by|on|for) (?<fields>.+?) (?:to|on) (?:the )?(?<page>.+?)(?: page)?$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const page = pageFor(scope.ir, m.groups.page ?? m.groups.target ?? "");
      if (!page || page.pattern.kind !== "crud") return null;
      const model = scope.ir.models.find(
        (x) => page.pattern.kind === "crud" && x.name === page.pattern.model,
      );
      if (!model) return null;
      const fields: string[] = [];
      for (const phrase of list(m.groups.fields ?? "")) {
        const field = fieldFor(model, phrase);
        if (!field || !searchable(field)) return null;
        fields.push(field.name);
      }
      const added = fields.filter((f) => !page.search?.includes(f));
      // Nothing new: a model says "already done"; the grammar never proposes a change that changes nothing.
      if (added.length === 0) return null;
      return [
        { op: "setSearch", args: { page: page.id, fields: [...(page.search ?? []), ...added] } },
      ];
    },
  },
  {
    // "let people filter items by category and price", "items can be filtered by category on the catalog page"
    name: "filters",
    match(text, scope) {
      const m =
        /^(?:allow (?:users |people |visitors )?to |let (?:users |people |visitors )?)?filter(?:ing)? (?:the )?(?<target>.+?) by (?<fields>.+?)(?: on (?:the )?(?<page>.+?)(?: page)?)?$/.exec(
          text,
        ) ??
        /^(?:the )?(?<target>.+?) (?:should be|must be|can be|are|is) filter(?:able|ed) by (?<fields>.+?)(?: on (?:the )?(?<page>.+?)(?: page)?)?$/.exec(
          text,
        ) ??
        /^add (?:a )?filters? (?:by|on|for) (?<fields>.+?) (?:to|on) (?:the )?(?<page>.+?)(?: page)?$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      return listKeyChange(
        scope,
        "filters",
        m.groups.page ?? m.groups.target ?? "",
        m.groups.fields ?? "",
      );
    },
  },
  {
    // "let visitors sort items by price", "orders should be sortable by total and date"
    name: "sortable",
    match(text, scope) {
      const m =
        /^(?:allow (?:users |people |visitors )?to |let (?:users |people |visitors )?)?sort(?:ing)? (?:the )?(?<target>.+?) by (?<fields>.+?)(?: on (?:the )?(?<page>.+?)(?: page)?)?$/.exec(
          text,
        ) ??
        /^(?:the )?(?<target>.+?) (?:should be|must be|can be|are|is) sort(?:able|ed) by (?<fields>.+?)(?: on (?:the )?(?<page>.+?)(?: page)?)?$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      return listKeyChange(
        scope,
        "sortable",
        m.groups.page ?? m.groups.target ?? "",
        m.groups.fields ?? "",
      );
    },
  },
  {
    // "let people see only their own orders on the orders page", "the my items page shows only my items"
    name: "mine",
    match(text, scope) {
      const m =
        /^(?:let (?:users |people |members )?)?(?:see|show|list) only (?:their|my|your) own (?<target>.+?)(?: on (?:the )?(?<page>.+?)(?: page)?)?$/.exec(
          text,
        ) ??
        /^(?:the )?(?<page>.+?) page (?:should )?(?:shows?|lists?) only (?:their|my|your) own (?<target>.+)$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const page = pageFor(scope.ir, m.groups.page ?? m.groups.target ?? "");
      if (!page || page.pattern.kind !== "crud" || page.mine) return null;
      return [{ op: "setMine", args: { page: page.id, mode: "on" } }];
    },
  },
  {
    // "let people save items", "items can be saved as favorites", "add favorites to the catalog page"
    name: "favorites",
    match(text, scope) {
      const m =
        /^(?:allow (?:users |people )?to |let (?:users |people )?)?(?:save|favou?rite|bookmark) (?:the )?(?<target>.+?)(?: as favou?rites)?(?: on (?:the )?(?<page>.+?)(?: page)?)?$/.exec(
          text,
        ) ??
        /^(?:the )?(?<target>.+?) (?:can|should|must) be (?:saved|favou?rited|bookmarked)(?: as favou?rites)?$/.exec(
          text,
        ) ??
        /^add favou?rites (?:to|on) (?:the )?(?<page>.+?)(?: page)?$/.exec(text);
      if (!m?.groups) return undefined;
      const page = pageFor(scope.ir, m.groups.page ?? m.groups.target ?? "");
      if (!page || page.pattern.kind !== "crud") return null;
      if (page.favorites) return null;
      return [{ op: "setFavorites", args: { page: page.id, mode: "on" } }];
    },
  },
  {
    // "let visitors contact the seller of an item", "let people contact the owner of a listing"
    name: "contact",
    match(text, scope) {
      const m =
        /^(?:allow (?:users |people |visitors )?to |let (?:users |people |visitors )?)?contact (?:the )?(?<who>.+?) (?:of|behind) (?:an? |the |each )?(?<target>.+?)(?: on (?:the )?(?<page>.+?)(?: page)?)?$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const page = pageFor(scope.ir, m.groups.page ?? m.groups.target ?? "");
      if (!page || page.pattern.kind !== "crud") return null;
      const model = scope.ir.models.find(
        (x) => page.pattern.kind === "crud" && x.name === page.pattern.model,
      );
      if (!model) return null;
      const who = (m.groups.who ?? "").trim();
      let to: string | undefined;
      if (/^(owner|creator|author|person who (?:added|created|made) it)$/i.test(who)) to = "owner";
      else {
        const field = fieldFor(model, who);
        if (field?.type.kind === "relation" && !field.type.many && field.type.model === USER_MODEL)
          to = field.name;
      }
      if (!to || page.contact?.to === to) return null;
      return [{ op: "setContact", args: { page: page.id, to } }];
    },
  },
];
