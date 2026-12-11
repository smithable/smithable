import { kebab } from "@smithable/core";
import { modelFor } from "./concepts.js";
import type { Rule } from "./rule.js";
import { plural } from "./words.js";

export const PAGE_RULES: Rule[] = [
  {
    // "add a users page", "add a page to invite people"
    name: "users page",
    match(text, scope) {
      const m =
        /^add (?:a |an )?(?:users?|team|members?|people|staff|colleagues) page$/.test(text) ||
        /^add (?:a |an )?page (?:to|for|where (?:i|we|admins?) (?:can|may)) (?:invite|inviting|manage|managing) (?:people|users|colleagues|team members|members|staff|the team)$/.test(
          text,
        );
      if (!m) return undefined;
      if (scope.ir.pages.some((p) => p.pattern.kind === "users")) return null;
      return [{ op: "addUsersPage", args: {} }];
    },
  },
  {
    // "add a calendar for sessions", "show sessions in a calendar"
    name: "calendar page",
    match(text, scope) {
      const phrase =
        /^add (?:a |an )?calendar (?:for|of|with) (?<model>.+)$/.exec(text)?.groups?.model ??
        /^show (?<model>.+) (?:in|on) (?:a |the )?calendar$/.exec(text)?.groups?.model;
      if (!phrase) return undefined;
      const model = modelFor(scope.ir, phrase);
      if (!model) return null;
      const page = scope.ir.pages.some((p) => p.id === "calendar")
        ? `${kebab(plural(model.name))}-calendar`
        : "calendar";
      return [{ op: "addCalendarPage", args: { page, model: model.name } }];
    },
  },
  {
    // "add a blog for posts", "add a news page for articles", "show posts as articles"
    name: "articles page",
    match(text, scope) {
      const blog =
        /^add (?:a |an )?(?<kind>blog|news|news page|knowledge base) (?:for|of|with) (?<model>.+)$/.exec(
          text,
        )?.groups;
      const shown = /^show (?<model>.+) as (?:a blog|articles|news)$/.exec(text)?.groups?.model;
      const phrase = blog?.model ?? shown;
      if (!phrase) return undefined;
      const model = modelFor(scope.ir, phrase);
      if (!model) return null;
      const name =
        blog?.kind === "knowledge base"
          ? "knowledge-base"
          : blog?.kind?.startsWith("news")
            ? "news"
            : "blog";
      const page = scope.ir.pages.some((p) => p.id === name)
        ? `${kebab(plural(model.name))}-${name}`
        : name;
      return [{ op: "addArticlesPage", args: { page, model: model.name } }];
    },
  },
];
