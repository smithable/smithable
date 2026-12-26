// Which fields of a record show an email address or a phone number to whoever reads it: its own,
// and the texts a formula takes from the newest or oldest record of a list (LAST, FIRST).
import { modelAccess, ownedThrough, readAccess, roleMay } from "./access.js";
import type { AuthIR } from "./auth.js";
import type { Expr } from "./formula.js";
import { type FieldIR, type ModelIR, USER_MODEL } from "./ir.js";

const PERSONAL_TYPES = ["email", "phone"];

const isPersonal = (f: FieldIR) => f.type.kind === "scalar" && PERSONAL_TYPES.includes(f.type.name);

export interface FieldOf {
  model: string;
  field: string;
}

export interface PersonalField {
  field: string;
  /** The fields of other records its formula takes the value from; none for a field of its own. */
  from: FieldOf[];
}

/** The fields whose value, and not a count of or a comparison with it, an expression may give. */
function given(expr: Expr): { list?: string; field: string }[] {
  switch (expr.kind) {
    case "field":
      return [{ field: expr.name }];
    case "binary":
      return expr.op === "&" ? [...given(expr.left), ...given(expr.right)] : [];
    case "call":
      if (expr.name === "IF") return expr.args.slice(1).flatMap(given);
      return expr.name === "CONCAT" ? expr.args.flatMap(given) : [];
    case "aggregate":
      return (expr.name === "LAST" || expr.name === "FIRST") && expr.field
        ? [{ list: expr.list, field: expr.field }]
        : [];
    default:
      return [];
  }
}

/** The personal fields of other records that `field` gives, through computed fields to any depth. */
function takenFrom(field: FieldIR, model: ModelIR, models: readonly ModelIR[]): FieldOf[] {
  const found = new Map<string, FieldOf>();
  const seen = new Set<string>();
  const follow = (f: FieldIR, of: ModelIR, away: boolean) => {
    const key = `${of.name}.${f.name}`;
    if (seen.has(`${key} ${away}`)) return;
    seen.add(`${key} ${away}`);
    if (away && isPersonal(f) && !f.formula) found.set(key, { model: of.name, field: f.name });
    for (const { list, field: name } of f.formula ? given(f.formula) : []) {
      const type = list && of.fields.find((x) => x.name === list)?.type;
      const next = list
        ? models.find((m) => type && type.kind === "relation" && m.name === type.model)
        : of;
      const read = next?.fields.find((x) => x.name === name);
      if (next && read) follow(read, next, away || list !== undefined);
    }
  };
  follow(field, model, false);
  return [...found.values()];
}

/** The fields of a model that show an email address or a phone number, in their order. */
export const personalReads = (model: ModelIR, models: readonly ModelIR[]): PersonalField[] =>
  model.fields.flatMap((f) => {
    const from = takenFrom(f, model, models);
    return from.length || isPersonal(f) ? [{ field: f.name, from }] : [];
  });

/** The same for what visitors read, where a reference to a person is one too. */
export const publicPersonal = (model: ModelIR, models: readonly ModelIR[]): PersonalField[] => {
  const shown = new Map(personalReads(model, models).map((f) => [f.field, f]));
  return model.fields.flatMap((f) => {
    const person = f.type.kind === "relation" && f.type.model === USER_MODEL;
    return shown.get(f.name) ?? (person ? [{ field: f.name, from: [] }] : []);
  });
};

/** "email, lastSignup (from Signup.email)". */
export const personalNames = (fields: PersonalField[]): string =>
  fields
    .map(({ field, from }) =>
      from.length
        ? `${field} (from ${from.map((f) => `${f.model}.${f.field}`).join(" and ")})`
        : field,
    )
    .join(", ");

export interface TakenFromClosed extends FieldOf {
  from: FieldOf;
  /** Those who may read this record, and not every record the value is taken from. */
  roles: string[];
}

/**
 * The values a formula shows to people who sign in and may not read the record they come from. A
 * model visitors read is left to the warning about visitors.
 */
export function takenFromClosed(models: ModelIR[], auth: AuthIR): TakenFromClosed[] {
  if (auth.signIn === "none") return [];
  return models.flatMap((model) => {
    const read = readAccess(model, models, auth);
    if (read.public) return [];
    return personalReads(model, models).flatMap(({ field, from }) =>
      from.flatMap((source) => {
        const other = models.find((m) => m.name === source.model);
        // A record owned through this one is read by whoever reads this one.
        if (!other || other === model || ownedThrough(other, models) === model) return [];
        const open = modelAccess(other, auth).read;
        if (open.public && !open.where) return [];
        const readers = readAccess(other, models, auth).roles;
        const roles = auth.roles
          .map((r) => r.name)
          .filter((r) => roleMay(read, r) && !readers.includes(r));
        return roles.length ? [{ model: model.name, field, from: source, roles }] : [];
      }),
    );
  });
}
