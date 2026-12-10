import { type FieldIR, identifier, type ModelIR, USER_MODEL } from "@smithable/core";
import { fieldAnywhere, fieldFor, modelFor } from "./concepts.js";
import type { Rule, Scope } from "./rule.js";
import { dropArticles, plural, sentence, singular } from "./words.js";

/** The field's type as the spec writes it, or undefined for a field shorthand cannot express. */
function shorthand(
  field: FieldIR,
  changes: Partial<Pick<FieldIR, "required" | "unique">> = {},
): string | undefined {
  if (field.formula || field.defaultFormula) return undefined;
  const required = changes.required ?? field.required;
  const unique = changes.unique ?? field.unique;
  let type: string;
  // A choice is required by its default and a list of records is never required: a model
  // should read what "required" means for them.
  if (field.type.kind === "scalar") type = field.type.name;
  else if (field.type.kind === "relation" && !field.type.many) type = field.type.model;
  else return undefined;
  const value = field.default;
  const suffix =
    value === undefined
      ? ""
      : typeof value === "string" && !/^[\w-]+$/.test(value)
        ? undefined
        : ` = ${String(value)}`;
  if (suffix === undefined) return undefined;
  return `${type}${required ? "!" : ""}${unique ? " unique" : ""}${suffix}`;
}

/** "the customer email", "email of customers", "customers' phone", or a field named alone. */
function subjectField(
  subject: string,
  scope: Scope,
): { model: ModelIR; field: FieldIR } | undefined {
  const s = dropArticles(subject).replace(/ field$/, "");
  const forms = [
    /^(?<model>.+?)'s? (?<field>.+)$/.exec(s),
    /^(?<field>.+?) (?:of|on|in|for|from) (?<model>.+)$/.exec(s),
    /^(?<model>\S+) (?<field>.+)$/.exec(s),
    /^(?<model>.+) (?<field>\S+)$/.exec(s),
  ];
  for (const m of forms) {
    if (!m?.groups) continue;
    const model = modelFor(scope.ir, m.groups.model ?? "");
    const field = model && fieldFor(model, m.groups.field ?? "");
    if (model && field) return { model, field };
  }
  return fieldAnywhere(scope.ir, s);
}

export const FIELD_RULES: Rule[] = [
  {
    // "the customer email should be required", "make email unique", "phone is optional"
    name: "field flag",
    match(text, scope) {
      const flags: Record<string, Partial<Pick<FieldIR, "required" | "unique">>> = {
        required: { required: true },
        mandatory: { required: true },
        "always filled in": { required: true },
        optional: { required: false },
        "not required": { required: false },
        unique: { unique: true },
        "not unique": { unique: false },
      };
      const flagRe =
        "(required|mandatory|always filled in|optional|not required|unique|not unique)";
      const m =
        new RegExp(`^(?:make |set )(?:the )?(?<subject>.+?) (?:be )?${flagRe}$`).exec(text) ??
        // "make email required for customers": the field, then whose.
        new RegExp(
          `^(?:make |set )(?:the )?(?<field>.+?) (?:be )?${flagRe} (?:for|on|in) (?<model>.+)$`,
        ).exec(text) ??
        new RegExp(
          `^(?:the )?(?<subject>.+?) (?:should be|must be|has to be|needs to be|is|becomes|should become|should always be|must always be) ${flagRe}$`,
        ).exec(text);
      if (!m?.groups) return undefined;
      const flag = Object.keys(flags).find((f) => new RegExp(`\\b${f}\\b`).test(text));
      const change = flags[m[2] ?? ""] ?? (flag ? flags[flag] : undefined);
      if (!change) return null;
      const found = subjectField(
        m.groups.subject ?? `${m.groups.field ?? ""} of ${m.groups.model ?? ""}`,
        scope,
      );
      if (!found) return null;
      const type = shorthand(found.field, change);
      if (!type) return null;
      return [
        { op: "changeField", args: { model: found.model.name, field: found.field.name, type } },
      ];
    },
  },
  {
    // "rename the customer's phone to mobile", "rename phone to mobile on customers"
    name: "rename field",
    match(text, scope) {
      const m =
        /^rename (?:the )?(?<subject>.+?) (?:to|as|into) (?<to>[a-z][a-z0-9 ]*)$/.exec(text) ??
        /^call (?:the )?(?<subject>.+?) (?<to>[a-z][a-z0-9 ]*) (?:instead|from now on)$/.exec(text);
      if (!m?.groups) return undefined;
      // "Rename orders to jobs" names the kind of record, not a field: the operation that
      // calls its records by other names, which follows them into its pages' titles and the
      // fields that refer to it, all as texts (the names in the spec stay, so nothing else moves).
      // "Rename the follow ups page" is the page (its title or address), never what its records
      // are called: the model's to read (T731).
      if (/ page$/.test(m.groups.subject ?? "")) return null;
      const bare = dropArticles(m.groups.subject ?? "").replace(/ (?:list|records?)$/, "");
      const kind = / (?:of|on|in|for|from) |'s? /.test(bare) ? undefined : modelFor(scope.ir, bare);
      if (kind && kind.name !== USER_MODEL) {
        const many = sentence(plural(singular(dropArticles(m.groups.to ?? ""))));
        const one = sentence(singular(dropArticles(m.groups.to ?? "")));
        return [{ op: "nameRecords", args: { model: kind.name, one, several: many } }];
      }
      const found = subjectField(m.groups.subject ?? "", scope);
      if (!found) return null;
      const to = identifier(dropArticles(m.groups.to ?? ""));
      if (!to || found.model.fields.some((f) => f.name === to)) return null;
      return [{ op: "renameField", args: { model: found.model.name, from: found.field.name, to } }];
    },
  },
  {
    // "remove the phone from customers", "customers no longer need a fax number"
    name: "remove field",
    match(text, scope) {
      const m =
        /^(?:remove|delete|drop) (?:the )?(?<subject>.+?)(?: field)?$/.exec(text) ??
        /^(?:the )?(?<model>.+?) (?:no longer|don't|do not|doesn't|does not) (?:need|have|want)(?: a| an| the)? (?<field>.+)$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      // "delete Customer", "remove bookings": a kind of record (or its records), not the field that
      // points to it; a model reads it. "remove the customer field" is the field.
      const subject = m.groups.subject;
      if (subject && !/ field$/.test(subject) && modelFor(scope.ir, dropArticles(subject)))
        return null;
      const found = subject
        ? subjectField(subject, scope)
        : (() => {
            const model = modelFor(scope.ir, m.groups?.model ?? "");
            const field = model && fieldFor(model, m.groups?.field ?? "");
            return model && field ? { model, field } : undefined;
          })();
      if (!found) return null;
      return [{ op: "removeField", args: { model: found.model.name, field: found.field.name } }];
    },
  },
];
