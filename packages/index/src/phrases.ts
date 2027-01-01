// Tier 0 of the AI routing (ARCHITECTURE §9.2): requests worded like the everyday changes
// ("Customers should have a phone number", "Only admins may delete customers", "Show orders
// first in the menu") become operations without a model, in milliseconds and offline. The
// grammar is deliberately narrow: it answers only when every name in the request resolves
// to exactly one concept, and returns undefined for anything else, which a model then reads.
// Like every proposal, what it returns is dry-run and confirmed before it applies.
import {
  type AuthIR,
  identifier,
  isUpload,
  PEOPLE_MAX,
  plural,
  type SpecIR,
  THEME_PRESETS,
  USER_MODEL,
} from "@smithable/core";
import "./request-words.js";
import "./summary.js";

export { verbOf } from "./phrases/access.js";
export {
  fieldAnywhere,
  fieldFor,
  modelByVerb,
  modelFor,
  pageFor,
} from "./phrases/concepts.js";
export type { PhraseOperation } from "./phrases/rule.js";
export { dropArticles, normalize } from "./phrases/words.js";

import { ACCESS_RULES } from "./phrases/access.js";
import { BOOKING_RULES } from "./phrases/booking.js";
import { fieldAnywhere, fieldFor, modelFor, pageFor } from "./phrases/concepts.js";
import { FIELD_RULES } from "./phrases/field-changes.js";
import { HEADER_RULES } from "./phrases/header.js";
import { MENU_RULES } from "./phrases/menu.js";
import { MODEL_RULES } from "./phrases/models.js";
import { FEATURE_RULES } from "./phrases/page-features.js";
import { PAGE_RULES } from "./phrases/pages.js";
import type { PhraseOperation, Rule } from "./phrases/rule.js";
import { normalize, sentence, words } from "./phrases/words.js";

export interface PhraseMatch {
  operations: PhraseOperation[];
  /** Which wording matched, for the change trace and for tests. */
  rule: string;
}

/**
 * A request the rules read fully and cannot make as asked (the field is there already, no field
 * has that name): why, said to the person instead of sent to a model that would meet the same.
 */
export interface PhraseRefusal {
  refusal: string;
  rule: string;
}

/**
 * The operations a request means when it is worded like one of the common changes, or
 * undefined when it is not, or when a name in it does not resolve to exactly one concept.
 * `roles` are the roles of smithable.auth.yml (needed for access requests).
 */
export function matchRequest(
  ir: SpecIR,
  request: string,
  roles: string[] = [],
  auth?: AuthIR,
  /** The sample users' names (samples/people.yml), for "add three customers". */
  people: string[] = [],
): PhraseMatch | undefined {
  const read = readRequest(ir, request, roles, auth, people);
  return read && "operations" in read ? read : undefined;
}

/** Why a request the rules read cannot be made as asked, when that is so. */
export function refusalOf(
  ir: SpecIR,
  request: string,
  roles: string[] = [],
  auth?: AuthIR,
  people: string[] = [],
): PhraseRefusal | undefined {
  const read = readRequest(ir, request, roles, auth, people);
  return read && "refusal" in read ? read : undefined;
}

function readRequest(
  ir: SpecIR,
  request: string,
  roles: string[],
  auth?: AuthIR,
  people: string[] = [],
): PhraseMatch | PhraseRefusal | undefined {
  const text = normalize(request);
  if (!text) return undefined;
  for (const rule of RULES) {
    const result = rule.match(text, { ir, roles, auth, people, said: request });
    if (Array.isArray(result)) return { operations: result, rule: rule.name };
    // Read, and it cannot be done as asked: the reason, in words the person can act on.
    if (result) return { refusal: result.refusal, rule: rule.name };
    // The wording was this rule's, but a name in it did not resolve: a model should read it,
    // not a looser rule below.
    if (result === null) return undefined;
  }
  return undefined;
}

/** Names for sample users Smith adds, plain and in a few languages; the first ones not taken. */
const SAMPLE_NAMES = [
  "Maja Lindqvist",
  "Tomas Berg",
  "Sara Nyström",
  "Jonas Ek",
  "Elin Holm",
  "Oskar Lund",
  "Anna Sjöberg",
  "Leo Dahl",
  "Ida Wikström",
  "Noah Fors",
];

const COUNTS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

const RULES: Rule[] = [
  {
    name: "theme preset",
    match(text) {
      const m = /^(?:use|apply|switch to) (?:the |a )?(.+?) theme$/.exec(text);
      if (!m) return undefined;
      const preset = m[1] as string;
      return THEME_PRESETS.includes(preset as (typeof THEME_PRESETS)[number])
        ? [{ op: "setTheme", args: { preset } }]
        : null;
    },
  },
  {
    name: "remove favorites",
    match(text, scope) {
      const m =
        /^(?:turn off|remove|disable) favou?rites(?: (?:on|from) (?:the )?(.+?)(?: page)?)?$/.exec(
          text,
        );
      if (!m) return undefined;
      // A saved-only view consumes favorites; the page with hearts enables the feature.
      const candidates = scope.ir.pages.filter((p) => p.favorites === "all");
      const page = m[1]
        ? pageFor(scope.ir, m[1])
        : candidates.length === 1
          ? candidates[0]
          : undefined;
      if (!page) return null;
      return [{ op: "setFavorites", args: { page: page.id, mode: "off" } }];
    },
  },
  {
    // "add three customers who book over the week", "add two sample members", "add a visitor":
    // sample users of a role (sample-users.md §5), named from a list and described by the rest
    // of the sentence, or by the role's description when nothing follows.
    name: "sample users",
    match(text, scope) {
      const m =
        /^add (?<count>a|an|one|two|three|four|five|[1-5]) (?:more )?(?:sample )?(?<who>[a-z][a-z -]*?)(?: sample users?| as sample users?)?(?: who (?<what>.+))?$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const count = COUNTS[m.groups.count as string] ?? Number(m.groups.count);
      const who = (m.groups.who as string).trim();
      const roles = ["visitor", ...scope.roles];
      // A role by its name, one or several ("customers", "visitors").
      const role = roles.find((r) =>
        [r, `${r}s`, `${r}es`, r.replace(/y$/, "ies")].includes(who.replace(/ /g, "")),
      );
      if (!role) return undefined;
      const people = scope.people ?? [];
      if (people.length + count > PEOPLE_MAX)
        return {
          refusal: `A project has at most ${PEOPLE_MAX} sample users, and this one has ${people.length}: ${people.length < PEOPLE_MAX ? `add ${PEOPLE_MAX - people.length} or fewer, or ` : ""}remove one first.`,
        };
      const taken = new Set(people.map((p) => p.toLowerCase()));
      const names = SAMPLE_NAMES.filter((n) => !taken.has(n.toLowerCase())).slice(0, count);
      if (names.length < count) return null;
      // The description as typed ("on Monday mornings"), not as the rules read it.
      const what = m.groups.what
        ? (/\bwho\s+(.+?)[\s.!?]*$/i.exec(scope.said ?? "")?.[1] ?? m.groups.what).trim()
        : undefined;
      const persona = what
        ? // As said: "Customers who book over the week."
          `${who[0]?.toUpperCase()}${who.slice(1)} who ${what}.`
        : undefined;
      return names.map((name) => ({
        op: "addSampleUser",
        args: { name, role, ...(persona ? { persona } : {}) },
      }));
    },
  },
  ...HEADER_RULES,
  ...BOOKING_RULES,
  {
    // A show window (show-window.md): "show films from a date", "only show events between two
    // dates", "let dishes have a day", "give posts a time to appear and go". Just before the field
    // rules, which would read "let dishes have a day" as a field named day. Not "a specific day"
    // or a bare "window": those are as likely a list's filter or a field. Only these wordings,
    // about when records are shown, never a model's or a field's name (no name assumptions).
    name: "show window",
    match(text, scope) {
      const model =
        /^(?:only )?show (?<model>[a-z][a-z ]*?) (?:only )?(?:from|between|until|till) (?:a |two |set |certain )*(?:dates?|times?|date and time|(?:a )?start (?:date |time )?and (?:an )?end(?: date| time)?)$/.exec(
          text,
        )?.groups?.model ??
        /^(?:let|allow) (?<model>[a-z][a-z ]*?) (?:to )?have (?:a day|(?:a|their own|its own) (?:show window|time to (?:appear|show)(?: and (?:a time to )?(?:go|end|disappear))?))$/.exec(
          text,
        )?.groups?.model ??
        /^give (?:each |every )?(?<model>[a-z][a-z ]*?) (?:a|its own|their own) (?:show window|time to appear(?: and (?:a time to )?(?:go|end|disappear))?)$/.exec(
          text,
        )?.groups?.model;
      if (!model) return undefined;
      const found = modelFor(scope.ir, model);
      if (!found) return null;
      if (found.name === USER_MODEL)
        return { refusal: "The people who sign in have no time to appear and go." };
      if (found.window)
        return {
          refusal: `${sentence(plural(words(found.name)))} have a time to appear and go already.`,
        };
      return [{ op: "setWindow", args: { model: found.name, window: true } }];
    },
  },
  ...FIELD_RULES,
  {
    // "only invited people may sign in", "anyone can sign up"
    name: "sign-up",
    match(text, scope) {
      const invited =
        /^only invited (?:people|users|members|persons|colleagues|addresses) (?:may|can|should be able to|are allowed to) (?:sign in|sign up|log in|use (?:the app|it)|get in)$/.test(
          text,
        );
      const anyone =
        /^(?:let |allow )?(?:anyone|anybody|everyone) (?:with an account )?(?:may |can |should be able to |to )?(?:sign up|sign in|log in|create an account)$/.test(
          text,
        );
      if (!invited && !anyone) return undefined;
      const signIn = scope.auth?.signIn;
      if (!signIn || signIn === "none") return null;
      if (signIn.selfSignUp === anyone) return null;
      return [{ op: "setSignUp", args: { who: invited ? "invited" : "anyone" } }];
    },
  },
  {
    // "only administrators may change names", "people can change their own name"
    name: "name changes",
    match(text, scope) {
      const admins =
        /^only (?:admins|administrators|an administrator|the administrators) (?:may|can|should be able to|are allowed to|is allowed to) change (?:names|people's names|a person's name|users' names)$/.test(
          text,
        );
      const people =
        /^(?:let |allow )?(?:people|users|everyone|members) (?:may |can |should be able to |to )?change their (?:own )?names?$/.test(
          text,
        );
      if (!admins && !people) return undefined;
      const signIn = scope.auth?.signIn;
      if (!signIn || signIn === "none") return null;
      if (signIn.changeOwnName === people) return null;
      return [{ op: "setNameChange", args: { who: admins ? "admins" : "people" } }];
    },
  },
  ...PAGE_RULES,
  {
    // "add an action to merge customers": the name and what it is for; its input, output and
    // who may run it are the form's (or a model's) to fill in.
    name: "custom action",
    match(text, scope) {
      const what =
        /^add (?:a |an )?(?:new |custom )*action (?:to|that|which) (?<what>[a-z][a-z ]*)$/.exec(
          text,
        )?.groups?.what;
      if (!what) return undefined;
      const action = identifier(what);
      if (scope.ir.actions.some((a) => a.name === action)) return null;
      return [
        { op: "addAction", args: { action, intent: `${what[0]?.toUpperCase()}${what.slice(1)}.` } },
      ];
    },
  },
  {
    // "add an admin page", "add a page to manage all data", "add a data page for orders and customers"
    name: "data page",
    match(text, scope) {
      const every =
        /^add (?:a |an )?(?:admin|administration|data|database) page$/.test(text) ||
        /^add (?:a |an )?page (?:to|for|where (?:i|we|admins?) (?:can|may)) (?:manage|see|edit|browse|correct) (?:all )?(?:the |our )?(?:data|records)$/.test(
          text,
        );
      const some = /^add (?:a |an )?(?:admin|data) page for (?<list>.+)$/.exec(text)?.groups?.list;
      if (!every && !some) return undefined;
      if (scope.auth?.signIn === "none") return null;
      if (every) {
        if (scope.ir.pages.some((p) => p.pattern.kind === "data" && p.pattern.all)) return null;
        return [{ op: "addDataPage", args: {} }];
      }
      // Each named model must be one: anything else is for a model to read.
      const names = (some ?? "").split(/,\s*|\s+and\s+/).filter(Boolean);
      const models = names.map((n) => modelFor(scope.ir, n)?.name);
      if (!models.length || models.some((m) => !m)) return undefined;
      return [{ op: "addDataPage", args: { models } }];
    },
  },
  {
    // "review photos before they are shown", "moderate listing photos before others see them",
    // "check the contracts of tenants before anyone sees them": the field joins its model's
    // review, and a review page comes with it when none lists the model yet.
    name: "review files",
    match(text, scope) {
      const what =
        /^(?:review|moderate|check|approve) (?<what>.+?) before (?:they are|they're|it is|it's|others see (?:them|it)|anyone sees (?:them|it)|people see (?:them|it))(?: (?:shown|published|visible|seen))?(?: (?:to|by) (?:others|anyone|everyone))?$/.exec(
          text,
        )?.groups?.what;
      if (!what) return undefined;
      const of = /^(?<field>.+?) (?:of|on|in) (?<model>.+)$/.exec(what)?.groups;
      const lead = /^(?<model>\S+) (?<field>.+)$/.exec(what)?.groups;
      const within = (m?: string, f?: string) => {
        const model = m ? modelFor(scope.ir, m) : undefined;
        const field = model && f ? fieldFor(model, f) : undefined;
        return model && field ? { model, field } : undefined;
      };
      const found =
        (of && within(of.model, of.field)) ??
        (lead && within(lead.model, lead.field)) ??
        fieldAnywhere(scope.ir, what);
      if (!found || !isUpload(found.field)) return undefined;
      const { model, field } = found;
      const reviewed = model.review ?? [];
      if (reviewed.includes(field.name)) return null;
      const ops: PhraseOperation[] = [
        { op: "setReview", args: { model: model.name, fields: [...reviewed, field.name] } },
      ];
      const listed = scope.ir.pages.some(
        (p) =>
          p.pattern.kind === "review" && (p.pattern.all || p.pattern.models.includes(model.name)),
      );
      if (!listed && scope.auth?.signIn !== "none")
        ops.push({
          op: "addReviewPage",
          args: scope.ir.pages.some((p) => p.id === "review") ? { page: "file-review" } : {},
        });
      return ops;
    },
  },
  ...ACCESS_RULES,
  ...FEATURE_RULES,
  ...MENU_RULES,
  ...MODEL_RULES,
];
