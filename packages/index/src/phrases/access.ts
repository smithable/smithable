import { type AuthIR, patternInfo, type RoleGrants, USER_MODEL } from "@smithable/core";
import { modelFor, pageFor } from "./concepts.js";
import type { PhraseOperation, Rule, Scope } from "./rule.js";
import { dropArticles, plural, sentence, singular, words } from "./words.js";

const ROLE_VERBS: Record<string, "read" | "create" | "write" | "delete"> = {
  delete: "delete",
  remove: "delete",
  change: "write",
  edit: "write",
  update: "write",
  modify: "write",
  add: "create",
  create: "create",
  see: "read",
  view: "read",
  read: "read",
};

/** "delete", "deleting" and "deletion" are the same access operation. */
export function verbOf(word: string): "read" | "create" | "write" | "delete" | undefined {
  for (const form of [
    word,
    word.replace(/ing$/, ""),
    word.replace(/ing$/, "e"),
    word.replace(/ion$/, "e"),
  ]) {
    const verb = ROLE_VERBS[form];
    if (verb) return verb;
  }
  return undefined;
}

/** "admins", "admins and sales", "the owner" → role names, or undefined if one is unknown. */
/**
 * The grants that give `roles` the key on `name` and, with `only`, take it from every other
 * role: one operation per role whose list changes. A role's "all" is spelled out as the names
 * it keeps. Nothing when every list is as asked already.
 */
function grantsFor(
  scope: Scope,
  key: "pages" | "read" | "create" | "write" | "delete",
  name: string,
  roles: string[],
  only: boolean,
): PhraseOperation[] {
  const auth = scope.auth as AuthIR;
  const every =
    key === "pages"
      ? scope.ir.pages.filter((p) => !patternInfo(p).access).map((p) => p.id)
      : scope.ir.models.map((m) => m.name);
  const ops: PhraseOperation[] = [];
  for (const role of auth.roles) {
    if (role.name === "admin") continue;
    const wanted = roles.includes(role.name);
    if (!wanted && !only) continue;
    const whole = role.grants === "all" || role.grants[key] === "all";
    const now = whole ? every : [...((role.grants as RoleGrants)[key] ?? [])];
    const has = now.includes(name);
    if (has === wanted) continue;
    const next = wanted ? [...now, name] : now.filter((n) => n !== name);
    const names =
      next.length === every.length && every.every((n) => next.includes(n)) ? ["all"] : next;
    ops.push({ op: "grant", args: { role: role.name, what: key, names } });
  }
  return ops;
}

function rolesFor(phrase: string, scope: Scope): string[] | undefined {
  const names = dropArticles(phrase)
    .split(/,| and | or /)
    .map((r) =>
      dropArticles(r)
        .replace(/ users?$| roles?$/, "")
        .trim(),
    )
    .filter(Boolean);
  if (names.length === 0) return undefined;
  const out: string[] = [];
  for (const n of names) {
    if (n === "owner" || n === "owners" || n === "record owner") {
      out.push("owner");
      continue;
    }
    const role = scope.roles.find((r) => r.toLowerCase() === n || r.toLowerCase() === singular(n));
    if (!role) return undefined;
    out.push(role);
  }
  return out;
}

export const ACCESS_RULES: Rule[] = [
  {
    // "only admins may open the settings page"
    name: "page access",
    match(text, scope) {
      const m =
        /^only (?<roles>.+?) (?:may|can|should be able to|are allowed to) (?:open|see|view|use|access) (?<page>.+)$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const roles = rolesFor(m.groups.roles ?? "", scope);
      const page = pageFor(scope.ir, m.groups.page ?? "");
      if (!page) return undefined;
      if (!roles || roles.includes("owner") || !scope.auth) return null;
      const ops = grantsFor(scope, "pages", page.id, roles, true);
      return ops.length
        ? ops
        : {
            refusal: `Only ${roles.map(plural).join(" and ")} can open ${words(page.id)} already.`,
          };
    },
  },
  {
    // "only admins may delete customers", "deleting customers is only for admins"
    name: "access",
    match(text, scope) {
      const m =
        /^only (?<roles>.+?) (?:may|can|should|should be able to|are allowed to|is allowed to|are able to) (?<verb>[a-z]+) (?<target>.+)$/.exec(
          text,
        ) ??
        /^(?<verb>[a-z]+) (?:of )?(?<target>.+?) (?:is|should be) (?:only for|restricted to|limited to|reserved for) (?<roles>.+)$/.exec(
          text,
        ) ??
        /^(?<roles>.+?) (?:only|alone) (?:may|can|should) (?<verb>[a-z]+) (?<target>.+)$/.exec(
          text,
        );
      // "members should be able to add items", "let members add items": those roles too, beside
      // whoever may already (the stranger walk, 2026-10-07); "only" above restricts instead.
      const grant =
        m ??
        /^(?<roles>.+?) (?:should|must) (?:also )?be able to (?<verb>[a-z]+) (?<target>.+)$/.exec(
          text,
        ) ??
        /^(?:let|allow) (?<roles>.+?) (?:to )?(?<verb>[a-z]+) (?<target>.+)$/.exec(text);
      if (!grant?.groups) return undefined;
      const roles = rolesFor(grant.groups.roles ?? "", scope);
      const verb = verbOf(grant.groups.verb ?? "");
      // "let people filter customers": not a role, not an access verb: another rule's.
      if (!m && (!roles || !verb)) return undefined;
      if (!roles || !verb) return null;
      const target = dropArticles(grant.groups.target ?? "").replace(
        /^(?:records? of |entries of )/,
        "",
      );
      const model = modelFor(scope.ir, target);
      if (!model || model.name === USER_MODEL) return null;
      // Who may do what is granted per role in smithable.auth.yml: without it, nothing is guessed.
      if (!scope.auth) return null;
      const things = plural(words(model.name));
      const doing = verb === "write" ? "change" : verb === "create" ? "add" : verb;
      // Reading is the record rule's: under shared access everyone reads everything.
      if (verb === "read" && scope.auth.defaultAccess === "shared")
        return {
          refusal: `Everyone who signs in sees every record (shared access), so who sees ${things} is not a role's grant: make access private first (setDefaultAccess private).`,
        };
      // Each one works with their own records whatever the grants say: "only the owner" takes the
      // grant from every role, "only admins" too, and nobody loses their own.
      const wanted = roles.filter((r) => r !== "owner");
      const ops = grantsFor(scope, verb, model.name, wanted, m !== null && m !== undefined);
      if (ops.length) return ops;
      const who = roles.map((r) => (r === "owner" ? "the record's owner" : plural(r)));
      return {
        refusal: m
          ? `Only ${who.join(" and ")}${who.includes("the record's owner") ? "" : " and each one for their own"} can ${doing} ${things} already.`
          : `${sentence(who.join(" and "))} can ${doing} ${things} already.`,
      };
    },
  },
];
