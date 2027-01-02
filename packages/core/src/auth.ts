import { isMap, isScalar, isSeq, LineCounter, type ParsedNode, parseDocument } from "yaml";
import {
  actionAccess,
  adminOnly,
  formForVisitors,
  listReaderProblem,
  modelAccess,
  pageAccess,
  readAccess,
  readingRoles,
  roleMay,
  runnerIn,
  uniqueScope,
} from "./access.js";
import { readCondition } from "./condition.js";
import {
  type At,
  checkKeys,
  type Entry,
  mapEntries,
  type NameReference,
  ParseContext,
  readBoolean,
  readNameList,
  readString,
  TAKEN_NAME,
} from "./context.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import {
  type Condition,
  channelsOf,
  conditionFits,
  type FieldIR,
  type ModelIR,
  type PageIR,
  type SpecIR,
  type StandardActionIR,
  USER_MODEL,
} from "./ir.js";
import { missingName } from "./plain.js";
import { rejectUnsafeText } from "./text-safety.js";

export type { Condition } from "./ir.js";

import { article, capitalize, plural } from "./naming.js";
import { pageModel, patternInfo } from "./patterns.js";
import { personalNames, personalReads, publicPersonal, takenFromClosed } from "./personal.js";
import {
  FIELD_NAME_PATTERN,
  nameRule,
  OWN_COLUMNS,
  ownFieldProblem,
  ownModelProblem,
} from "./sections/names.js";
import { didYouMean } from "./suggest.js";
import { visitorChoiceReads } from "./visitor-choices.js";
import { missedRecords } from "./visitor-warnings.js";

/**
 * Who signs in, the roles, the default access and everything public, from
 * smithable.auth.yml (ARCHITECTURE §3.1).
 */
export interface AuthIR {
  signIn: "none" | SignInIR;
  /** Meaningful only with sign-in. */
  defaultAccess: "shared" | "private";
  /** Always starts with "admin". */
  roles: RoleIR[];
  /** The role new users get. */
  defaultRole: string;
  /** Email addresses that become admins when they sign in (also one added later). */
  admins: string[];
  public: {
    pages: string[];
    read: string[];
    create: string[];
    /** For a model in `read`, the records visitors may read (`Post: { where: { status: published } }`). */
    readWhere: Record<string, Condition>;
  };
  /**
   * What other programs may reach with a key (docs/design/integrations.md §2); absent when the
   * app offers nothing. Listing is not granting: a key's role decides what it may do.
   */
  api?: ApiIR;
  /**
   * "Ask" in the app (docs/design/assistant.md §6): who gets it and whether it may change
   * things. Absent: the people who use the app do not get it.
   */
  assistant?: AssistantIR;
}

export interface AssistantIR {
  /**
   * The roles that get "Ask"; `signed-in` is everyone who signs in; `anyone` is visitors too,
   * who are answered by the wording rules only, never by a model.
   */
  for: "signed-in" | "anyone" | string[];
  /** `read` (the default): it finds and counts. `change`: it also adds, changes and runs actions, each confirmed. */
  may: "read" | "change";
}

export interface ApiIR {
  /** The models offered: all of them (also ones added later), or these. */
  models: "all" | string[];
  /** With `models: all`, the models left out. */
  except: string[];
  /** The standard actions offered: all whose model is offered, or these. */
  actions: "all" | string[];
  /** Offered to AI assistants as tools too; deleting only when it says so. */
  assistants?: { delete: boolean };
}

/** What an app's API offers a program: with a key, and to anyone without one. */
export interface ApiOffers {
  /** The models offered to a key, with `all` and `except` resolved; its role decides the rest. */
  models: string[];
  /** The standard actions offered to a key. */
  actions: string[];
  /** The custom actions on rows offered to a key: run on the ids given, with their other inputs. */
  rowsActions: string[];
  /**
   * What a call without a key may reach (docs/design/api-only.md §3.4): it is the visitor, so it
   * reads the offered models `public.read` lists (within their `where`) and adds the offered
   * ones `public.create` lists. It never changes, deletes or runs an action. The tools for
   * assistants follow the same rule.
   */
  visitors: { read: string[]; create: string[] };
}

/** The models and standard actions an app's `api` block offers, with `all` and `except` resolved. */
export function apiOffers(auth: AuthIR, ir: SpecIR): ApiOffers {
  const api = auth.api;
  if (!api) return { models: [], actions: [], rowsActions: [], visitors: { read: [], create: [] } };
  const known = ir.models.map((m) => m.name);
  const models =
    api.models === "all"
      ? known.filter((m) => !api.except.includes(m))
      : api.models.filter((m) => known.includes(m));
  // A merge or a split goes with its model like any standard action (docs/design/intents.md §3, §4).
  // One that says who runs it is a person's to run, never a key's.
  const standard = ir.actions.filter((a) => !a.custom && models.includes(a.on) && !runnerIn(a));
  const actions =
    api.actions === "all"
      ? standard.map((a) => a.name)
      : api.actions.filter((name) => standard.some((a) => a.name === name));
  // A custom action on rows of an offered model is offered too, run on the ids given.
  const onRows = ir.actions.filter((a) => a.custom && a.rows && models.includes(a.rows.model));
  const rowsActions =
    api.actions === "all"
      ? onRows.map((a) => a.name)
      : api.actions.filter((name) => onRows.some((a) => a.name === name));
  const visitors = {
    read: models.filter((m) => auth.public.read.includes(m)),
    create: models.filter((m) => auth.public.create.includes(m)),
  };
  return { models, actions, rowsActions, visitors };
}

export interface SignInIR {
  /** In button order. */
  providers: Provider[];
  /** Only email addresses in these domains may sign in. */
  allowedDomains?: string[];
  /** False: only invited addresses and the admins may sign in (needs a users page). */
  selfSignUp: boolean;
  /** False: only administrators change people's names, their own included (needs a users page). */
  changeOwnName: boolean;
}

/** Names a grant lists, or `all`. */
export type GrantNames = "all" | string[];
export const GRANT_KEYS = [
  "pages",
  "read",
  "create",
  "write",
  "delete",
  "actions",
  "review",
] as const;
export type GrantKey = (typeof GRANT_KEYS)[number];
/**
 * What a role may do beyond the record rule (docs/design/access-in-auth.md): the pages it opens,
 * the models it adds to, reads (with private access), changes and deletes for anyone, the
 * custom actions it runs, and the models whose waiting files it approves or rejects (review,
 * docs/design/file-review.md). `all` on the role is every grant; `all` in a grant is every name.
 */
export type RoleGrants = Partial<Record<GrantKey, GrantNames>>;

export interface RoleIR {
  name: string;
  description?: string;
  /** `all` for the whole app (always admin's), or the role's grants, each absent when nothing. */
  grants: "all" | RoleGrants;
  /**
   * The block wrote `actions: none`: the role runs no action at all, its own records included,
   * also where its write grant would let it (docs/design/support-portal-path.md §3). An empty
   * list is not this: it is the key as good as absent.
   */
  actionsNone?: true;
}

export const AUTH_VERSION = "0.1";
/** `email` is a one-time code sent to the person's address: no keys, the app's own mail settings. */
export const PROVIDERS = ["email", "google", "facebook"] as const;
export type Provider = (typeof PROVIDERS)[number];
const LATER_PROVIDERS = ["microsoft", "github", "apple", "magicLink"];
/** Domains nobody receives mail at (RFC 2606): an administrator there can never sign in. */
const RESERVED_DOMAIN = /(^|\.)(example|test|invalid|localhost)$|^example\.(com|org|net)$/;

/** A domain nobody has an address at (a starter's sample, like acme.example). */
export const reservedDomain = (domain: string) => RESERVED_DOMAIN.test(domain);

/**
 * Parses smithable.auth.yml. With the IR of smithable.yml, also checks what the public
 * section names and how the spec uses users and access.
 */
export function validateAuth(
  file: { path: string; text: string },
  ir?: SpecIR,
): { auth?: AuthIR; diagnostics: Diagnostic[]; references: NameReference[] } {
  const lines = new LineCounter();
  const doc = parseDocument(file.text, {
    lineCounter: lines,
    uniqueKeys: true,
    prettyErrors: false,
  });
  const ctx = new ParseContext(file.path, lines);
  const auth: AuthIR = {
    signIn: { providers: ["google"], selfSignUp: true, changeOwnName: true },
    defaultAccess: "private",
    roles: [{ name: "admin", grants: "all" }],
    defaultRole: "admin",
    admins: [],
    public: { pages: [], read: [], create: [], readWhere: {} },
  };
  const done = () => ({
    ...(hasErrors(ctx.diagnostics) ? {} : { auth }),
    diagnostics: [...ctx.diagnostics].sort((a, b) => a.line - b.line || a.column - b.column),
    references: ctx.nameReferences(),
  });

  for (const error of doc.errors) {
    ctx.errorAtOffset(
      error.pos[0],
      error.code === "DUPLICATE_KEY" ? "duplicate-key" : "yaml-syntax",
      error.message.split("\n")[0] ?? "",
    );
  }
  if (hasErrors(ctx.diagnostics)) return done();
  rejectUnsafeText(ctx, doc);

  const root = doc.contents as ParsedNode | null;
  const entries = mapEntries(ctx, root, "smithable.auth.yml") ?? [];
  const byKey = new Map(
    checkKeys(ctx, entries, "smithable.auth.yml", {
      allowed: [
        "smithableAuth",
        "signIn",
        "defaultAccess",
        "roles",
        "defaultRole",
        "admins",
        "public",
        "api",
        "assistant",
      ],
      later: ["user", "teams"],
    }).map((e) => [e.key, e]),
  );
  const version = byKey.get("smithableAuth");
  const versionText = isScalar(version?.value)
    ? (version.value.source ?? String(version.value.value))
    : undefined;
  if (versionText !== AUTH_VERSION) {
    ctx.error(
      version?.value ?? root,
      "invalid-version",
      `The auth file must start with "smithableAuth: ${AUTH_VERSION}".`,
    );
    return done();
  }

  const signIn = byKey.get("signIn");
  if (!signIn) {
    ctx.error(
      root,
      "missing-key",
      `smithable.auth.yml needs "signIn": the sign-in methods, or "none" for an app without sign-in.`,
    );
  } else if (isScalar(signIn.value) && signIn.value.value === "none") {
    auth.signIn = "none";
  } else {
    auth.signIn = readSignIn(ctx, signIn.value);
  }

  const defaultAccess = byKey.get("defaultAccess");
  if (defaultAccess) {
    const value = readString(ctx, defaultAccess.value, `"defaultAccess"`);
    if (value === "shared" || value === "private") auth.defaultAccess = value;
    else if (value !== undefined)
      ctx.error(
        defaultAccess.value,
        "invalid-value",
        `"defaultAccess" must be "shared" (signed-in users see all records) or "private" (users see their own records).`,
      );
  } else if (auth.signIn !== "none") {
    ctx.error(
      root,
      "missing-key",
      `smithable.auth.yml needs "defaultAccess": shared (signed-in users see all records) or private (users see only their own).`,
    );
  }

  const roles = byKey.get("roles");
  const roleNodes = new Map<string, At>();
  const grantNodes: { role: string; key: GrantKey; at: At; items: { name: string; at: At }[] }[] =
    [];
  if (roles) {
    for (const { key, keyNode, value } of mapEntries(ctx, roles.value, `"roles"`) ?? []) {
      roleNodes.set(key, keyNode);
      if (!FIELD_NAME_PATTERN.test(key) || key === "owner") {
        ctx.error(
          keyNode,
          "invalid-name",
          key === "owner"
            ? `"owner" is not a role: it means the owner of a record.`
            : nameRule("role", key),
        );
        continue;
      }
      // "admin" is there from the start, also when it is not listed.
      const alike = auth.roles.find(
        (r) => r.name !== key && r.name.toLowerCase() === key.toLowerCase(),
      );
      if (alike) {
        ctx.error(
          keyNode,
          "duplicate-name",
          `The roles "${alike.name}" and "${key}" differ only in capital letters; give one of them another name.`,
        );
        continue;
      }
      const role: RoleIR = { name: key, grants: key === "admin" ? "all" : {} };
      const where = `role "${key}"`;
      if (isScalar(value) && value.value === "all") {
        role.grants = "all";
      } else if (isScalar(value) && value.value !== null) {
        ctx.error(
          value,
          "invalid-value",
          `${capitalize(where)} is "all" (the whole app) or a block: description, pages, read, create, write, delete, actions, review.`,
        );
      } else if (value !== null && !isScalar(value)) {
        for (const entry of checkKeys(ctx, mapEntries(ctx, value, where) ?? [], where, {
          allowed: ["description", ...GRANT_KEYS],
        })) {
          if (entry.key === "description") {
            const description = readString(ctx, entry.value, `The description of ${where}`);
            if (description !== undefined) role.description = description;
            continue;
          }
          const grant = entry.key as GrantKey;
          if (key === "admin") {
            ctx.error(
              entry.keyNode,
              "invalid-key",
              `Administrators do everything: "admin" is "all", or a block with only a description.`,
            );
            continue;
          }
          const read = readGrant(ctx, entry.value, `"${grant}" of ${where}`, grant === "actions");
          if (!read) continue;
          (role.grants as RoleGrants)[grant] = read.names;
          if (read.none) role.actionsNone = true;
          grantNodes.push({ role: key, key: grant, at: entry.keyNode, items: read.items });
          // Names of the spec's things, for a rename to follow (checked by checkGrants).
          if (grant !== "actions")
            for (const item of read.items)
              ctx.reference(grant === "pages" ? "page" : "model", item.name, item.at);
        }
      }
      if (key === "admin") auth.roles[0] = role;
      else auth.roles.push(role);
    }
  }
  // "admin" always exists, and so does a role for everyone else: "member" when none is declared
  // (also when "roles" lists only admin, which would otherwise make every newcomer one).
  if (!auth.roles.some((r) => r.name !== "admin")) auth.roles.push({ name: "member", grants: {} });
  const roleNames = auth.roles.map((r) => r.name);

  const defaultRole = byKey.get("defaultRole");
  const others = roleNames.filter((r) => r !== "admin");
  if (defaultRole) {
    const name = readString(ctx, defaultRole.value, `"defaultRole"`);
    if (name !== undefined && !roleNames.includes(name)) {
      ctx.error(
        defaultRole.value,
        "unknown-role",
        `There is no role named "${name}".`,
        ...missingName("role", name, roleNames),
      );
    } else if (name === "admin") {
      ctx.error(
        defaultRole.value,
        "admin-default-role",
        `"defaultRole: admin" would make everyone who signs in an administrator.`,
        `Name another role, or list the administrators' addresses under "admins".`,
      );
      if (others.length === 1) auth.defaultRole = others[0] as string;
    } else if (name !== undefined) {
      auth.defaultRole = name;
    }
  } else if (others.length === 1) {
    auth.defaultRole = others[0] as string;
  } else if (others.length > 1 && auth.signIn !== "none") {
    ctx.error(
      roles?.keyNode ?? root,
      "missing-key",
      `With several roles, "defaultRole" says which one new users get.`,
    );
  }

  const admins = byKey.get("admins");
  if (admins) {
    auth.admins = readNameList(ctx, admins.value, `"admins"`).flatMap(({ name, at }) => {
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(name)) return [name.toLowerCase()];
      ctx.error(at, "invalid-email", `"${name}" in "admins" is not an email address.`);
      return [];
    });
  }

  const pub = byKey.get("public");
  const publicNodes: Partial<Record<keyof AuthIR["public"], { name: string; at: At }[]>> = {};
  if (pub) {
    const entries =
      isScalar(pub.value) && pub.value.value === null
        ? []
        : (mapEntries(ctx, pub.value, `"public"`) ?? []);
    for (const { key, value } of checkKeys(ctx, entries, `"public"`, {
      allowed: ["pages", "read", "create"],
      later: ["actions", "write", "delete"],
    })) {
      const k = key as "pages" | "read" | "create";
      publicNodes[k] =
        k === "read"
          ? readPublicRead(ctx, value, auth.public.readWhere)
          : readNameList(ctx, value, `"${key}" in "public"`);
      auth.public[k] = publicNodes[k].map((n) => n.name);
      for (const item of publicNodes[k])
        ctx.reference(k === "pages" ? "page" : "model", item.name, item.at);
    }
  }

  const api = byKey.get("api");
  const apiNodes = api ? readApi(ctx, api, auth) : undefined;
  if (api && auth.signIn === "none")
    ctx.error(
      api.keyNode,
      "invalid-api",
      `"api" needs sign-in: a key is made by an administrator in the app, and "signIn" is "none".`,
    );
  const assistant = byKey.get("assistant");
  if (assistant) readAssistant(ctx, assistant, auth, roleNames);
  // "models: all" also offers models added later. That is said where it is chosen (setApi's
  // confirmation, the summary), not as a warning on every later change.

  if (
    auth.signIn !== "none" &&
    auth.defaultAccess === "shared" &&
    !auth.signIn.allowedDomains &&
    auth.signIn.selfSignUp
  ) {
    ctx.warning(
      defaultAccess?.value,
      "open-shared-access",
      "With shared access and no allowedDomains, anyone with an account at the sign-in provider can sign up and read all records.",
      `Restrict sign-in with "allowedDomains" or "selfSignUp: false" under "signIn", or use "defaultAccess: private".`,
    );
  }
  if (auth.signIn !== "none") {
    // What the app has only with sign-in, or with the assistant, takes a few names of its own.
    const names = (ir?.models ?? []).map((m) => m.name);
    for (const model of ir?.models ?? []) {
      const fields = model.fields.map((f) => f.name);
      for (const problem of [
        ownModelProblem(model.name, "signIn", names),
        ...(auth.assistant ? [ownModelProblem(model.name, "assistant", names)] : []),
        ...Object.keys(OWN_COLUMNS.owner)
          .filter((f) => fields.includes(f))
          .map((f) => ownFieldProblem(f, model, fields, true))
          .map((p) => p && `${model.name}: ${p}`),
      ])
        if (problem) ctx.error(signIn?.keyNode ?? root, TAKEN_NAME, problem);
    }
    // Invited people and administrators only, and no administrator: nobody could ever sign in.
    if (!auth.signIn.selfSignUp && auth.admins.length === 0)
      ctx.warning(
        signIn?.keyNode ?? root,
        "no-admin",
        "Only invited people and administrators may sign in, and there is no administrator: nobody can sign in.",
        `Name one under "admins" (smithable op setAdmins you@your-domain).`,
      );
    // A domain nobody has: only administrators and invited people can ever sign in.
    const domains = auth.signIn.allowedDomains;
    const sample = domains?.filter(reservedDomain) ?? [];
    const allSample = sample.length > 0 && sample.length === domains?.length;
    if (sample.length)
      ctx.warning(
        signIn?.keyNode ?? root,
        "example-domain",
        allSample
          ? `Only ${sample.join(" and ")} accounts may sign up, and nobody has one: only administrators and invited people can sign in.`
          : `${sample.join(" and ")} in allowedDomains ${sample.length > 1 ? "are domains" : "is a domain"} nobody has an account at: remove ${sample.length > 1 ? "them" : "it"}.`,
        allSample
          ? `Change "allowedDomains" under "signIn" to your people's domains, or remove it.`
          : undefined,
      );
    // An admin outside allowedDomains may sign in (admins always can), but the domains were
    // likely a starter's and keep everyone else from the admin's own domain out.
    for (const address of auth.admins)
      if (domains && !allSample && !domains.includes(address.split("@")[1] ?? ""))
        ctx.warning(
          admins?.value ?? root,
          "admin-outside-domains",
          `${address} is an administrator outside allowedDomains (${domains.join(", ")}): they may sign in, but nobody else from their domain may.`,
          `Change "allowedDomains" under "signIn" to your people's domains, or remove it.`,
        );
    for (const address of auth.admins)
      if (reservedDomain(address.split("@")[1] ?? ""))
        ctx.warning(
          admins?.value ?? root,
          "example-admin",
          `Nobody receives mail at ${address}, so nobody can sign in as this administrator.`,
          "Replace it with a real address (smithable op setAdmins you@your-domain).",
        );
  }
  if (ir) {
    checkAgainstSpec(ctx, auth, ir, publicNodes, defaultAccess?.value ?? root);
    checkGrants(ctx, auth, ir, grantNodes, roleNodes, roles?.keyNode ?? root);
  }
  if (ir && apiNodes) checkApi(ctx, auth, ir, apiNodes);
  if (ir) checkExampleRoles(ctx, auth, ir, roles?.keyNode ?? root);
  if (ir) checkWindows(ctx, auth, ir, roles?.keyNode ?? root);
  if (ir)
    for (const check of [checkPeopleToChoose, checkRecordsToChoose])
      check(ctx, auth, ir, (role) => roleNodes.get(role) ?? roles?.keyNode ?? root);
  return done();
}

/**
 * A model's show window hides its records only from those who may read them but not change them
 * (docs/design/show-window.md §3): where nobody is such, visitors included, it hides nothing.
 */
function checkWindows(ctx: ParseContext, auth: AuthIR, ir: SpecIR, at: ParsedNode | null): void {
  for (const model of ir.models) {
    if (!model.window) continue;
    const access = modelAccess(model, auth);
    if (access.read.public) continue;
    if (access.read.roles.some((r) => !access.write.roles.includes(r))) continue;
    ctx.warning(
      at,
      "window-hides-nothing",
      `${model.name} records have a time to appear and go, but everyone who may read them may also change them: outside their times they would be hidden from nobody.`,
      `Let visitors or a role read ${model.name} without changing it, or turn the times off (smithable op setWindow ${model.name} false).`,
    );
  }
}

/** A role that opens no page meets no form: a program's, through the API. */
function opensPages(name: string, auth: AuthIR): boolean {
  const grants = auth.roles.find((r) => r.name === name)?.grants;
  return grants === "all" || grants?.pages === "all" || !!grants?.pages?.length;
}

/**
 * The references a record needs and a role can never fill in: each is chosen among the records the
 * role may read, and it can have none of these (T7335). One that may add the other chooses among
 * its own, and where a field says whose they are it may be given some: neither is here.
 */
export function shutReferences(
  model: ModelIR,
  ir: SpecIR,
  auth: AuthIR,
  role: string,
): { field: string; to: ModelIR }[] {
  return model.fields.flatMap((f) => {
    if (!f.required || f.byApp || f.type.kind !== "relation" || f.type.many) return [];
    const name = f.type.model;
    const to = ir.models.find((m) => m.name === name);
    if (!to || to.ownedBy || readingRoles(to, ir.models, auth).includes(role)) return [];
    const { read, create } = modelAccess(to, auth);
    return read.public || create.roles.includes(role) ? [] : [{ field: f.name, to }];
  });
}

/** A role that adds records it can never save, for want of something to choose, is told. */
function checkRecordsToChoose(
  ctx: ParseContext,
  auth: AuthIR,
  ir: SpecIR,
  at: (role: string) => At,
): void {
  for (const model of ir.models)
    for (const role of modelAccess(model, auth).create.roles.filter((r) => opensPages(r, auth))) {
      const shut = shutReferences(model, ir, auth, role);
      if (!shut.length) continue;
      const fields = shut.map((s) => s.field).join(" and ");
      const models = [...new Set(shut.map((s) => s.to.name))].join(" and ");
      ctx.warning(
        at(role),
        "record-not-to-choose",
        `${role} may add ${article(model.name)}, which needs ${fields}, but may not read any ${models}: there is nothing to choose, so the form can never be saved.`,
        `Grant ${role} "read" on ${models} (it opens the whole record, not only its name), let ${fields} be empty, or take "create" on ${model.name} from the role.`,
      );
    }
}

/**
 * The people a field may hold are given only to a role that may change everyone's records of its
 * model (docs/design/record-rules.md §6). A role that adds such records, or runs an action that asks
 * for the person, without that cannot fill the field in: its form is never saved.
 */
function checkPeopleToChoose(
  ctx: ParseContext,
  auth: AuthIR,
  ir: SpecIR,
  at: (role: string) => At,
): void {
  const person = (model: ModelIR | undefined, name: string) =>
    model?.fields.some(
      (f) =>
        f.name === name && f.type.kind === "relation" && !f.type.many && f.type.model === "User",
    );
  const say = (roles: string[], model: ModelIR, does: string, fields: string[], or: string) => {
    const write = modelAccess(model, auth).write.roles;
    for (const role of roles.filter((r) => !write.includes(r) && opensPages(r, auth)))
      ctx.warning(
        at(role),
        "person-not-to-choose",
        `${role} may ${does}, which needs ${fields.join(" and ")}, but may not choose the person: only a role that may change everyone's ${model.name} records is given the people.`,
        `Grant ${role} "write" on ${model.name}, or ${or}.`,
      );
  };
  for (const model of ir.models) {
    const needed = model.fields.filter(
      (f) => f.required && !f.byApp && f.name !== model.ownedBy && person(model, f.name),
    );
    if (needed.length)
      say(
        modelAccess(model, auth).create.roles,
        model,
        `add ${article(model.name)}`,
        needed.map((f) => f.name),
        `let the app fill ${needed.length > 1 ? "them" : "it"} ("by: app"), or let it be empty`,
      );
  }
  for (const action of ir.actions) {
    if (action.custom) continue;
    const asks = [
      ...[...action.set, ...(action.copy ?? [])].map((v) => ({ v, model: action.on })),
      ...(action.add ?? []).flatMap((a) => a.values.map((v) => ({ v, model: a.model }))),
    ].flatMap(({ v, model }) => ("asked" in v ? [{ model, field: v.field }] : []));
    for (const field of action.asksRequired ?? []) asks.push({ model: action.on, field });
    for (const { model: name, field } of asks) {
      const model = ir.models.find((m) => m.name === name);
      if (model && person(model, field))
        say(
          actionAccess(action, auth, ir.models).roles,
          model,
          `run "${action.name}"`,
          [field],
          "take the action from it",
        );
    }
    checkOwnerToGive(ctx, auth, ir, action, at);
  }
}

/**
 * An action a role is given and can never complete, for whose record it is (docs/design/actions.md,
 * Whose record it is after): it gives the record another owner by a formula, or asks only for the
 * address, which only a role that may change everyone's records may choose (a person asked for is
 * said above); or it runs only on records nobody owns, which the role may not read.
 */
function checkOwnerToGive(
  ctx: ParseContext,
  auth: AuthIR,
  ir: SpecIR,
  action: StandardActionIR,
  at: (role: string) => At,
): void {
  const { roles } = actionAccess(action, auth, ir.models);
  const named = [
    { on: action.on, values: action.set },
    { on: action.on, values: action.copy ?? [] },
    ...(action.add ?? []).map((a) => ({ on: a.model, values: a.values })),
  ];
  const asked = action.set.filter((v) => "asked" in v).length + (action.asksRequired?.length ?? 0);
  for (const { on, values } of named) {
    const model = ir.models.find((m) => m.name === on);
    const given = values.find((v) => v.field === model?.ownedBy);
    if (model?.ownerKind !== "address" || !given) continue;
    // Asked for beside other things, or for a new record, it may be left as it is and the rest is done.
    const only = values === action.set && !action.add && asked === 1;
    if (!("formula" in given) && !("asked" in given && only)) continue;
    const write = modelAccess(model, auth).write.roles;
    for (const role of roles.filter((r) => !write.includes(r)))
      ctx.warning(
        at(role),
        "owner-not-to-give",
        `${role} may run "${action.name}", which ${"asked" in given ? "asks" : "works out"} whose the ${model.name} is (${given.field}), but only a role that may change everyone's ${model.name} records may give it to someone else: it is refused.`,
        `Grant ${role} "write" on ${model.name}, write the address itself in the action, or take the action from it.`,
      );
  }
  const model = ir.models.find((m) => m.name === action.on);
  if (!model?.ownedBy || action.when?.[model.ownedBy] !== "none") return;
  const read = readAccess(model, ir.models, auth);
  if (read.public || read.through) return;
  for (const role of roles.filter((r) => !read.roles.includes(r)))
    ctx.warning(
      at(role),
      "action-never-fits",
      `${role} may run "${action.name}" only on a ${model.name} nobody owns (${model.ownedBy}: none), and may not read one: it can never run it.`,
      `Grant ${role} "read" on ${model.name}, or take the action from it.`,
    );
}

/** An example's `as` names a role written here (docs/design/intents.md §6). */
function checkExampleRoles(
  ctx: ParseContext,
  auth: AuthIR,
  ir: SpecIR,
  at: ParsedNode | null,
): void {
  const names = auth.roles.map((r) => r.name);
  for (const action of ir.actions) {
    if (!action.custom) continue;
    (action.examples ?? []).forEach((example, i) => {
      if (example.as !== undefined && !names.includes(example.as))
        ctx.error(
          at,
          "unknown-role",
          `Example ${i + 1} of the action ${action.name} runs as "${example.as}", which is not a role here.`,
          didYouMean(example.as, names),
        );
    });
  }
}

/** Where the `api` block's names are written, for errors about them. */
interface ApiNodes {
  models?: At;
  modelNames: { name: string; at: At }[];
  exceptNames: { name: string; at: At }[];
  exceptAt?: At;
  actionNames: { name: string; at: At }[];
  assistantsAt?: At;
}

/** "all", or a list of names. */
function readAllOrList(
  ctx: ParseContext,
  node: ParsedNode | null,
  what: string,
): "all" | { name: string; at: At }[] {
  if (isScalar(node) && node.value === "all") return "all";
  return readNameList(ctx, node, what);
}

/**
 * The `api` block: what other programs may reach with a key.
 * `{ models: all | [..], except: [..], actions: all | [..], assistants: true | { delete: true } }`.
 */
/** `assistant: { for: [admin, staff] | signed-in | anyone, may: read | change }`. */
function readAssistant(ctx: ParseContext, entry: Entry, auth: AuthIR, roleNames: string[]): void {
  const where = `"assistant"`;
  const byKey = new Map(
    checkKeys(ctx, mapEntries(ctx, entry.value, where) ?? [], where, {
      allowed: ["for", "may"],
    }).map((e) => [e.key, e]),
  );
  const who = byKey.get("for");
  if (!who) {
    ctx.error(
      entry.keyNode,
      "missing-key",
      `"assistant" needs "for": the roles that get it, like [admin, staff], or signed-in, or anyone.`,
    );
    return;
  }
  let whom: AssistantIR["for"];
  if (isScalar(who.value)) {
    const word = readString(ctx, who.value, `"for" in "assistant"`);
    if (word !== "signed-in" && word !== "anyone") {
      if (word !== undefined)
        ctx.error(
          who.value,
          "invalid-value",
          `"for" in "assistant" is a list of roles, like [admin], or signed-in (everyone who signs in), or anyone (visitors too).`,
        );
      return;
    }
    whom = word;
  } else {
    const roles = readNameList(ctx, who.value, `"for" in "assistant"`);
    for (const { name, at } of roles)
      if (!roleNames.includes(name))
        ctx.error(
          at,
          "unknown-role",
          `There is no role named "${name}".`,
          ...missingName("role", name, roleNames),
        );
    if (roles.length === 0) return;
    whom = roles.map((r) => r.name);
  }
  const mayEntry = byKey.get("may");
  const may = mayEntry ? readString(ctx, mayEntry.value, `"may" in "assistant"`) : "read";
  if (may !== "read" && may !== "change") {
    if (may !== undefined)
      ctx.error(
        mayEntry?.value ?? entry.keyNode,
        "invalid-value",
        `"may" in "assistant" is read (it finds and counts) or change (it also adds, changes and runs actions, each confirmed).`,
      );
    return;
  }
  if (auth.signIn === "none" && whom !== "anyone")
    ctx.error(
      who.value,
      "no-sign-in",
      `Nobody signs in to this app ("signIn" is "none"), so "Ask" can only be for anyone.`,
    );
  // Visitors are answered over what is public: with nothing public there is nothing to ask about.
  if (whom === "anyone" && auth.public.read.length === 0)
    ctx.warning(
      who.value,
      "assistant-nothing-public",
      `"Ask" is for anyone, but visitors may read nothing (public.read is empty), so it has nothing to answer them with.`,
    );
  auth.assistant = { for: whom, may };
}

function readApi(ctx: ParseContext, entry: Entry, auth: AuthIR): ApiNodes | undefined {
  const where = `"api"`;
  const nodes: ApiNodes = { modelNames: [], exceptNames: [], actionNames: [] };
  const byKey = new Map(
    checkKeys(ctx, mapEntries(ctx, entry.value, where) ?? [], where, {
      allowed: ["models", "except", "actions", "assistants"],
    }).map((e) => [e.key, e]),
  );
  const models = byKey.get("models");
  if (!models) {
    ctx.error(
      entry.keyNode,
      "missing-key",
      `"api" needs "models": all, or the models other programs may reach, like [Customer, Order].`,
    );
    return undefined;
  }
  nodes.models = models.value;
  const api: ApiIR = { models: [], except: [], actions: [] };
  const offered = readAllOrList(ctx, models.value, `"models" in "api"`);
  if (offered === "all") api.models = "all";
  else {
    nodes.modelNames = offered;
    api.models = offered.map((m) => m.name);
    for (const item of offered) ctx.reference("model", item.name, item.at);
  }
  const except = byKey.get("except");
  if (except) {
    nodes.exceptAt = except.keyNode;
    nodes.exceptNames = readNameList(ctx, except.value, `"except" in "api"`);
    api.except = nodes.exceptNames.map((m) => m.name);
    for (const item of nodes.exceptNames) ctx.reference("model", item.name, item.at);
    if (api.models !== "all")
      ctx.error(
        except.keyNode,
        "invalid-api",
        `"except" in "api" leaves models out of "models: all"; with a list, leave the model out of the list.`,
      );
  }
  const actions = byKey.get("actions");
  if (actions) {
    const listed = readAllOrList(ctx, actions.value, `"actions" in "api"`);
    if (listed === "all") api.actions = "all";
    else {
      nodes.actionNames = listed;
      api.actions = listed.map((a) => a.name);
    }
  }
  const assistants = byKey.get("assistants");
  if (assistants) {
    nodes.assistantsAt = assistants.keyNode;
    if (isMap(assistants.value)) {
      const what = `"assistants" in "api"`;
      let del = false;
      for (const { key, value } of checkKeys(
        ctx,
        mapEntries(ctx, assistants.value, what) ?? [],
        what,
        { allowed: ["delete"] },
      )) {
        if (key === "delete") del = readBoolean(ctx, value, `"delete" in ${what}`) === true;
      }
      api.assistants = { delete: del };
    } else if (readBoolean(ctx, assistants.value, `"assistants" in "api"`) === true) {
      api.assistants = { delete: false };
    }
  }
  auth.api = api;
  return nodes;
}

/** What the `api` block names must exist, and only standard actions of offered models can be run. */
function checkApi(ctx: ParseContext, auth: AuthIR, ir: SpecIR, nodes: ApiNodes): void {
  const known = ir.models.map((m) => m.name);
  for (const { name, at } of [...nodes.modelNames, ...nodes.exceptNames])
    if (!known.includes(name))
      ctx.error(
        at,
        "unknown-model",
        `There is no model named "${name}" in smithable.yml.`,
        ...missingName("model", name, known),
      );
  const there = auth.api?.assistants && ir.pages.find((p) => p.route === "/mcp");
  if (there && nodes.assistantsAt)
    ctx.error(
      nodes.assistantsAt,
      "reserved-route",
      `"assistants" in "api" needs the route /mcp, where AI assistants connect, and page "${there.id}" uses it.`,
      `Give the page another "route" in smithable.yml.`,
    );
  const offered = apiOffers(auth, ir).models;
  for (const { name, at } of nodes.actionNames) {
    const action = ir.actions.find((a) => a.name === name);
    if (!action)
      ctx.error(
        at,
        "unknown-action",
        `There is no action named "${name}" in smithable.yml.`,
        ...missingName(
          "action",
          name,
          ir.actions.map((a) => a.name),
        ),
      );
    else if (action.custom && !action.rows)
      ctx.error(
        at,
        "invalid-api",
        `"${name}" is a custom action with no list of records in its input: only standard actions (on, set) and custom actions on rows (an input like customers: Customer[]) can be offered to other programs.`,
      );
    else if (action.custom && action.rows && !offered.includes(action.rows.model))
      ctx.error(
        at,
        "invalid-api",
        `"${name}" runs on ${action.rows.model} rows, which "api" does not offer: add ${action.rows.model} to "models".`,
      );
    else if (!action.custom && !offered.includes(action.on))
      ctx.error(
        at,
        "invalid-api",
        `"${name}" changes ${article(action.on)}, which "api" does not offer: add ${action.on} to "models".`,
      );
  }
  // A key is a role and no person: an action that says who runs it is not offered to one.
  for (const action of ir.actions) {
    const runner = runnerIn(action);
    if (!runner || action.custom || !offered.includes(action.on)) continue;
    const named = nodes.actionNames.find((a) => a.name === action.name);
    if (!named && auth.api?.actions !== "all") continue;
    const says = [
      ...(runner.when.length ? [`its "when" has ${runner.when.join(" and ")}`] : []),
      ...(runner.sets.length ? [`it puts ME() in ${runner.sets.join(" and ")}`] : []),
    ];
    ctx.warning(
      named?.at ?? nodes.models,
      "key-no-person",
      `"${action.name}" is not offered to other programs: ${says.join(", and ")}, so a person must run it, and a key is no person.`,
      named
        ? `Leave "${action.name}" out of "actions" in "api"; people run it in the app.`
        : 'People run it in the app; "actions" in "api" may also name the ones offered.',
    );
  }
  // A key with a role that may read the model reads its personal data too.
  for (const name of offered) {
    const model = ir.models.find((m) => m.name === name);
    const personal = model && personalReads(model, ir.models);
    if (personal?.length)
      ctx.warning(
        nodes.modelNames.find((m) => m.name === name)?.at ?? nodes.models,
        "api-personal-data",
        `Anyone holding a key with a role that may read ${name} reads ${personalNames(personal)}.`,
      );
  }
}

function readSignIn(ctx: ParseContext, node: ParsedNode | null): SignInIR {
  const signIn: SignInIR = { providers: ["google"], selfSignUp: true, changeOwnName: true };
  if (!isMap(node)) {
    ctx.error(
      node,
      "expected-mapping",
      `"signIn" must be "none" or a mapping like { providers: [google] }.`,
    );
    return signIn;
  }
  const where = `"signIn"`;
  for (const { key, value } of checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, {
    allowed: ["providers", "allowedDomains", "selfSignUp", "changeOwnName"],
  })) {
    if (key === "providers") {
      const providers = readNameList(ctx, value, `"providers"`).flatMap(({ name, at }) => {
        if ((PROVIDERS as readonly string[]).includes(name)) return [name as Provider];
        if (LATER_PROVIDERS.includes(name))
          ctx.error(
            at,
            "not-yet-supported",
            `Sign-in with "${name}" is not available in version 0.1 yet.`,
          );
        else
          ctx.error(
            at,
            "unknown-provider",
            `Unknown sign-in provider "${name}".`,
            didYouMean(name, PROVIDERS) ?? `Available: ${PROVIDERS.join(", ")}.`,
          );
        return [];
      });
      if (providers.length === 0 && isMap(node))
        ctx.error(
          value,
          "missing-key",
          `"providers" needs at least one sign-in method, like [google].`,
        );
      else signIn.providers = [...new Set(providers)];
    } else if (key === "selfSignUp") {
      const allowed = readBoolean(ctx, value, `"selfSignUp"`);
      if (allowed !== undefined) signIn.selfSignUp = allowed;
    } else if (key === "changeOwnName") {
      const allowed = readBoolean(ctx, value, `"changeOwnName"`);
      if (allowed !== undefined) signIn.changeOwnName = allowed;
    } else {
      signIn.allowedDomains = readNameList(ctx, value, `"allowedDomains"`).flatMap(
        ({ name, at }) => {
          if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(name)) return [name];
          ctx.error(at, "invalid-domain", `"${name}" is not a domain like "acme.com".`);
          return [];
        },
      );
    }
  }
  return signIn;
}

/** A role's grant: `all`, or a list of names. */
function readGrant(
  ctx: ParseContext,
  node: At,
  what: string,
  /** `none` is a grant too: the actions grant, where it means no action at all, the role's own records included (support-portal-path.md §3). */
  none = false,
): { names: GrantNames; items: { name: string; at: At }[]; none?: true } | undefined {
  if (isScalar(node) && node.value === "all") return { names: "all", items: [] };
  if (none && isScalar(node) && node.value === "none") return { names: [], items: [], none: true };
  if (!isSeq(node)) {
    ctx.error(
      node,
      "expected-list",
      `${what} is "all"${none ? ', "none"' : ""} or a list of names, like [a, b].`,
    );
    return undefined;
  }
  const items = readNameList(ctx, node, what);
  return { names: items.map((i) => i.name), items };
}

/**
 * The models anyone may read: names, or a name with the records it is limited to,
 * `Post: { where: { status: published } }`.
 */
function readPublicRead(
  ctx: ParseContext,
  node: At,
  readWhere: Record<string, Condition>,
): { name: string; at: At }[] {
  const what = '"read" in "public"';
  if (!isSeq(node)) {
    ctx.error(node, "expected-list", `${what} must be a list, like [a, b].`);
    return [];
  }
  const names: { name: string; at: At }[] = [];
  // A kind listed twice is open by one entry and conditional by another: which wins is unclear.
  const add = (name: string, at: At) => {
    if (names.some((n) => n.name === name))
      ctx.error(at, "duplicate-name", `${name} is listed twice in ${what}; list it once.`);
    else names.push({ name, at });
  };
  for (const item of node.items as ParsedNode[]) {
    if (!isMap(item)) {
      const name = readString(ctx, item, `Each item in ${what}`);
      if (name !== undefined) add(name, item);
      continue;
    }
    const entries = mapEntries(ctx, item, what) ?? [];
    if (entries.length !== 1) {
      ctx.error(
        item,
        "invalid-value",
        `Each item in ${what} is a model, or one model with "where".`,
      );
      continue;
    }
    const [entry] = entries as [Entry];
    const options = checkKeys(
      ctx,
      mapEntries(ctx, entry.value, `"${entry.key}" in ${what}`) ?? [],
      `"${entry.key}" in ${what}`,
      { allowed: ["where"] },
    );
    const where = options.find((o) => o.key === "where");
    const condition = where
      ? readCondition(ctx, where.value, `"where" of "${entry.key}" in ${what}`)
      : undefined;
    // A mapping says the records are read only where a condition holds: without a real one
    // (none, or an empty one) it would open every record, which a plain name says plainly.
    const empty =
      (where && isMap(where.value) && !where.value.items.length) ||
      (condition && !Object.keys(condition).length);
    if (!where || empty)
      ctx.error(
        where?.value ?? entry.keyNode,
        "missing-key",
        `"${entry.key}" in ${what} needs a "where" that names a condition, like { where: { status: published } }; to let visitors read every ${entry.key}, list the name alone.`,
      );
    // A condition refused (said where it was read) or empty: the kind is not opened.
    if (!condition || !Object.keys(condition).length) continue;
    readWhere[entry.key] = condition;
    add(entry.key, entry.keyNode);
  }
  return names;
}

/**
 * A role's grants name what exists: pages, models and actions (a standard action is run by
 * whoever may change the record too, docs/design/actions.md). A role that can open no page is warned about, and so is
 * "read" under shared access, where everyone who signs in reads every record already.
 */
function checkGrants(
  ctx: ParseContext,
  auth: AuthIR,
  ir: SpecIR,
  grantNodes: { role: string; key: GrantKey; at: At; items: { name: string; at: At }[] }[],
  roleNodes: Map<string, At>,
  at: At,
): void {
  const pages = ir.pages.map((p) => p.id);
  const models = ir.models.map((m) => m.name);
  const actions = ir.actions.map((a) => a.name);
  // "actions: none" (support-portal-path.md §3): it wins over a write grant, and a form may still
  // write what the actions it bars would set, unless the field is locked.
  for (const role of auth.roles) {
    if (!role.actionsNone || role.grants === "all") continue;
    const at = grantNodes.find((g) => g.role === role.name && g.key === "actions")?.at;
    if (!at) continue;
    if (role.grants.write)
      ctx.warning(
        at,
        "actions-none-with-write",
        `${role.name} may change records (write) but runs no action (actions: none): none wins, so ${plural(role.name)} run no standard action on them either.`,
        `Drop one of the two, or name the actions ${plural(role.name)} may run.`,
      );
    for (const action of ir.actions) {
      if (action.custom) continue;
      const model = ir.models.find((m) => m.name === action.on);
      if (!model) continue;
      // A form of theirs writes it when they may add the records, or own one (its owner field may
      // name them without their adding it).
      const create = modelAccess(model, auth).create;
      if (!create.public && !create.roles.includes(role.name) && !model.ownedBy) continue;
      const open = action.set
        .map((v) => model.fields.find((f) => f.name === v.field))
        .filter((f) => f && !f.locked && !f.byApp && !f.formula)
        .map((f) => (f as { name: string }).name);
      if (open.length)
        ctx.warning(
          at,
          "actions-none-form-writes",
          `${plural(role.name)} cannot run ${action.name}, but a form can still write ${open.join(", ")}: lock ${open.length > 1 ? "them" : "it"} or let them run it.`,
          `Write "locked: true" on ${open.join(", ")} of ${model.name}, or name ${action.name} in ${role.name}'s actions.`,
        );
    }
  }
  for (const { role, key, at, items } of grantNodes) {
    const names = key === "pages" ? pages : key === "actions" ? actions : models;
    const kind = key === "pages" ? "page" : key === "actions" ? "action" : "model";
    for (const { name, at: itemAt } of items) {
      if (names.includes(name)) continue;
      ctx.error(
        itemAt,
        `unknown-${kind.replace(" ", "-")}`,
        `There is no ${kind} named "${name}" in smithable.yml.`,
        ...missingName(kind, name, names),
      );
    }
    // With private access a role reads only its own records unless granted "read", so "write" or
    // "delete" on records it cannot read is odd: nothing lets it open them. "create" without
    // "read" is fine (a form-only role), and so is a kind visitors read all of: everyone does.
    if ((key === "write" || key === "delete") && auth.defaultAccess === "private") {
      const grants = auth.roles.find((r) => r.name === role)?.grants;
      const read = grants && grants !== "all" ? grants.read : undefined;
      const wanted = items.length ? items.map((i) => i.name) : ["all"];
      const unread =
        read === "all"
          ? []
          : wanted.filter(
              (n) => n === "all" || !((read ?? []).includes(n) || visitorsReadAll(auth, n)),
            );
      if (unread.length)
        ctx.warning(
          at,
          "write-without-read",
          `${role} may ${key === "write" ? "change" : "delete"} ${unread.includes("all") ? "every record" : `others' ${unread.join(", ")}`} it cannot read: with private access a role reads only its own records unless granted "read".`,
          `Grant ${role} "read" on ${unread.includes("all") ? "all" : "them"} too, or drop the "${key}".`,
        );
    }
    if (key === "read" && auth.defaultAccess === "shared")
      ctx.warning(
        at,
        "read-with-shared",
        `Everyone who signs in reads every record under shared access, so "read" of ${role} says nothing.`,
        `Remove it, or use "defaultAccess: private" and grant reading to the roles that read everyone's records.`,
      );
  }
  if (auth.signIn === "none") return;
  // Only the users page gives a person, or a key, a role: without it nobody gets any but the
  // default one and the admins'. (Closed sign-up without the page is an error of its own, and so is
  // a default role that is missing or wrong, which leaves "admin" here.)
  const ungiven = auth.roles
    .map((r) => r.name)
    .filter((name) => name !== "admin" && name !== auth.defaultRole);
  const [first] = ungiven;
  const known = auth.signIn.selfSignUp && auth.defaultRole !== "admin";
  if (first && known && !ir.pages.some((p) => p.pattern.kind === "users"))
    ctx.warning(
      roleNodes.get(first) ?? at,
      "role-never-given",
      `Nobody can be given the role${ungiven.length > 1 ? "s" : ""} ${ungiven.join(", ")}: new users get ${auth.defaultRole}, and no page changes a person's role.`,
      "Add a users page, where an administrator gives roles: smithable op addUsersPage.",
    );
  // Whoever signs in for the first time is led to the onboarding.
  const onboarding = ir.pages.find((p) => p.pattern.kind === "onboarding");
  if (known && onboarding && !roleMay(pageAccess(onboarding, auth), auth.defaultRole))
    ctx.warning(
      roleNodes.get(auth.defaultRole) ?? at,
      "onboarding-not-open",
      `New users get the role ${auth.defaultRole}, which may not open the onboarding page ${onboarding.id}: they never see it.`,
      `Add ${onboarding.id} to the pages of ${auth.defaultRole}.`,
    );
  for (const role of rolesWithoutPages(ir, auth))
    ctx.warning(
      roleNodes.get(role.name) ?? at,
      "role-opens-nothing",
      `${role.name} can open no page: a role opens only the pages its "pages" lists.`,
      `Add "pages: all" (or a list of pages) under roles.${role.name} in smithable.auth.yml.`,
    );
}

/** Whether visitors read every record of a kind, so that every role does too. */
export const visitorsReadAll = (auth: AuthIR, model: string): boolean =>
  auth.public.read.includes(model) && !auth.public.readWhere[model];

/** The roles warned about by role-opens-nothing. A role for API keys needs no page. */
export function rolesWithoutPages(ir: SpecIR, auth: AuthIR): RoleIR[] {
  if (auth.signIn === "none" || ir.pages.every((p) => auth.public.pages.includes(p.id))) return [];
  const offered = !auth.api
    ? []
    : auth.api.models === "all"
      ? ir.models.map((m) => m.name).filter((m) => !auth.api?.except.includes(m))
      : auth.api.models;
  // A review grant opens the moderation page even without a pages grant.
  const reviewers = ir.pages.flatMap((p) =>
    p.pattern.kind === "review" ? pageAccess(p, auth).roles : [],
  );
  return auth.roles.filter(({ name, grants }) => {
    if (reviewers.includes(name)) return false;
    if (grants === "all" || grants.pages === "all" || grants.pages?.length) return false;
    return !(["read", "create", "write", "delete"] as const).some((key) => {
      const names = grants[key];
      return names === "all" ? offered.length > 0 : names?.some((name) => offered.includes(name));
    });
  });
}

/**
 * A short `unique` that is per owner, since some role reads only its own records, while a role
 * besides admin reads everyone's (docs/design/uniqueness.md): that role sees the same value twice.
 * Not the reference a capacity counts by: one per person is what `unique` is there for.
 * A number counting up is a warning instead: the app gives the numbers, so the same one comes
 * twice as soon as a second person adds a record, and nobody typed it.
 */
function uniqueReadByAll(ctx: ParseContext, auth: AuthIR, ir: SpecIR, at: At): void {
  for (const model of ir.models) {
    if (uniqueScope(true, model, auth) !== "owner") continue;
    const readers = modelAccess(model, auth).read.roles.filter((r) => r !== "admin");
    if (!readers.length) continue;
    const say = (what: string, are: string, same: string, op: string) =>
      ctx.note(
        at,
        "unique-per-owner",
        `${what} ${are} unique among one owner's records, not in the whole app, though ${readers.join(", ")} may read everyone's: two people can each have ${article(model.name)} with the same ${same}.`,
        undefined,
        `Say where outright: ${op} app for the whole app (look for duplicates first), or ${op} owner to keep it as it is.`,
      );
    for (const f of model.fields)
      if (f.sequence && (f.unique || true) === true)
        ctx.warning(
          at,
          "sequence-per-owner",
          `${model.name}.${f.name} counts up for each owner by itself, not once for the whole app, though ${readers.join(", ")} may read everyone's: two people can each have ${article(model.name)} with ${f.name} 1.`,
          `Say where outright: setFieldRules ${model.name} ${f.name} --unique app for one count in the whole app (look for duplicates first), or setFieldRules ${model.name} ${f.name} --unique owner to keep it as it is.`,
        );
      else if (f.unique === true && f.name !== model.capacity?.per)
        say(
          `${model.name}.${f.name}`,
          "is",
          f.name,
          `setFieldRules ${model.name} ${f.name} --unique`,
        );
    for (const u of model.unique ?? [])
      if (u.scope === true)
        say(
          `${model.name}'s ${u.fields.join(" and ")} together`,
          "are",
          u.fields.join(" and "),
          `setUnique ${model.name} ${u.fields.join(" ")} --scope`,
        );
  }
}

/** What the public section names must exist, and the spec must fit the sign-in setting. */
function checkAgainstSpec(
  ctx: ParseContext,
  auth: AuthIR,
  ir: SpecIR,
  publicNodes: Partial<Record<keyof AuthIR["public"], { name: string; at: At }[]>>,
  accessAt: At,
): void {
  // Only the effective status and current message may reach the customer.
  for (const { pattern } of ir.pages) {
    if (pattern.kind !== "order" || !pattern.opening) continue;
    const { model } = pattern.opening;
    if (
      auth.signIn === "none" ||
      auth.public.read.includes(model) ||
      auth.public.create.includes(model)
    )
      ctx.error(
        accessAt,
        "invalid-value",
        `${model} controls ordering. Require sign-in for its records and keep it out of public.read and public.create.`,
      );
    // Who opens and closes the shop is staff, not everyone with an account.
    const found = ir.models.find((m) => m.name === model);
    const open = auth.signIn !== "none" && auth.signIn.selfSignUp && !auth.signIn.allowedDomains;
    const may = found && open && modelAccess(found, auth);
    // Changing or deleting a colleague's record does it as well as adding one.
    if (
      may &&
      (roleMay(may.create, auth.defaultRole) ||
        may.write.roles.includes(auth.defaultRole) ||
        may.delete.roles.includes(auth.defaultRole))
    )
      ctx.warning(
        accessAt,
        "opening-open-access",
        `Anyone who signs up may add, change or delete ${model} records, and so open and close the shop for orders.`,
        `Let only staff sign in ("selfSignUp: false"), or leave ${model} out of what the role ${auth.defaultRole} may create, write and delete.`,
      );
  }
  // "unique: owner" is per owner, which an app without sign-in has none of.
  if (auth.signIn === "none")
    for (const model of ir.models) {
      const owned = [
        ...model.fields.filter((f) => f.unique === "owner").map((f) => `${model.name}.${f.name}`),
        ...(model.unique ?? [])
          .filter((u) => u.scope === "owner")
          .map((u) => `${model.name}'s ${u.fields.join(" and ")}`),
      ];
      if (owned.length)
        ctx.error(
          accessAt,
          "unique-owner-no-sign-in",
          `${owned.join(", ")} ${owned.length > 1 ? "are" : "is"} unique per owner, but nobody signs in to this app, so records have no owner. Write "unique: app" (or true), or let people sign in.`,
        );
    }
  // A capacity per a unique reference holds one record per referenced record when "unique" is
  // global (not per owner): a max above 1 is never reached. The default access decides which.
  for (const model of ir.models) {
    const capacity = model.capacity;
    const per = capacity && model.fields.find((f) => f.name === capacity.per);
    if (!capacity || !per?.unique || uniqueScope(per.unique, model, auth) !== "app") continue;
    if (typeof capacity.max === "number" && capacity.max <= 1) continue;
    const one = model.name.toLowerCase();
    ctx.warning(
      accessAt,
      "capacity-unique-shared",
      `${model.name}.${per.name} is unique, and ${model.name} records are not private to their owners, so that means one ${one} per ${per.name} in all: the capacity of ${capacity.max} is never reached. "unique" is one per person only when each person reads just their own records.`,
      `Remove "unique" from ${per.name}, or make the model's records private.`,
    );
  }
  uniqueReadByAll(ctx, auth, ir, accessAt);
  for (const { model, field, from, roles } of takenFromClosed(ir.models, auth))
    ctx.warning(
      accessAt,
      "computed-personal-data",
      `${model}.${field} shows ${from.model}.${from.field} to everyone who may read ${article(model)}, also to ${roles.join(", ")}, who may not read every ${from.model}.`,
      `Keep it if they should see it. Otherwise take ${from.model}.${from.field} out of the formula of ${field}.`,
    );
  const known = { pages: ir.pages.map((p) => p.id), read: ir.models.map((m) => m.name) };
  for (const key of ["pages", "read", "create"] as const) {
    const names = key === "pages" ? known.pages : known.read;
    for (const { name, at } of publicNodes[key] ?? []) {
      if (!names.includes(name)) {
        const kind = key === "pages" ? "page" : "model";
        ctx.error(
          at,
          `unknown-${kind}`,
          `There is no ${kind} named "${name}" in smithable.yml.`,
          ...missingName(kind, name, names),
        );
        continue;
      }
      const model = key === "read" ? ir.models.find((m) => m.name === name) : undefined;
      const where = model && auth.public.readWhere[model.name];
      if (model && where)
        for (const [field, wanted] of Object.entries(where))
          if (!conditionFits(model, field, wanted))
            ctx.error(
              at,
              "invalid-where",
              `"where" of ${name}: "${field}" must be a choice field of ${name} with one of its values (or a list of them), or a yes/no field with true or false.`,
            );
      const personal = model && publicPersonal(model, ir.models);
      if (personal?.length) {
        ctx.warning(
          at,
          "public-personal-data",
          `Anyone on the internet can read ${name}, including personal data in ${personalNames(personal)}.`,
        );
      }
    }
  }
  // The pages an administrator's work is done on (users, data, review) are never public: their
  // server functions would answer whoever opens them.
  for (const { name, at } of publicNodes.pages ?? []) {
    const page = ir.pages.find((p) => p.id === name);
    // (Without sign-in such a page is refused already, as needing it.)
    if (page && adminOnly(page) && auth.signIn !== "none")
      ctx.error(
        at,
        "invalid-value",
        `${name} is a ${page.pattern.kind} page, which only those granted it may open: take it out of public.pages.`,
      );
  }
  // A public page's contact form is sent by visitors: they must be allowed to add its records.
  for (const { name, at } of publicNodes.pages ?? []) {
    const page = ir.pages.find((p) => p.id === name);
    const what = page?.pattern.kind === "order" ? "order form" : "contact form";
    for (const form of page ? patternInfo(page).forms() : []) {
      if (!auth.public.create.includes(form))
        ctx.warning(
          at,
          "contact-form-closed",
          `The ${what} on the ${name} page adds ${article(form)}, but visitors may not add one, so nobody without an account can send it.`,
          `Add ${form} to "create" under "public".`,
        );
    }
  }
  // A model visitors may add needs a way for them to add it: a public page's form (a contact
  // section's, an order page's) or its own public page, or the API (T2587). Without one, its
  // record pages offer visitors no Add button, and nothing else does either.
  const unreached = unreachedCreates(ir, auth);
  if (auth.signIn !== "none")
    for (const { name, at } of publicNodes.create ?? []) {
      if (unreached.includes(name))
        ctx.warning(
          at,
          "public-create-unreached",
          `Visitors may add ${article(name)}, but no public page has a form for it, so they have nowhere to add one.`,
          `Add a contact section with "form: ${name}" or an order page into ${name} to a public page, or take ${name} out of "create".`,
        );
    }
  // What visitors add must reach somebody (T5349): else a customer's message is kept and never read.
  const unseen = unseenCreates(ir, auth);
  for (const { name, at } of publicNodes.create ?? []) {
    if (unseen.includes(name))
      ctx.warning(
        at,
        "public-create-unseen",
        `Visitors may add ${article(name)}, but the spec has no page that shows them and no message when one is added, so what visitors send may never be read.`,
        auth.signIn === "none"
          ? `Without sign-in no page can show them to you alone: turn on sign-in and add an administrators' page ("data: [${name}]"), send each new one to a service of yours with an "outgoing" entry, or give an e-mail address in place of the form.`
          : `Add a page only administrators open ("data: [${name}]"), or an "outgoing" entry that mails admin "when: ${name} created". Code of your own that shows them is not seen here.`,
      );
  }
  // A choice visitors pick that the app reads (T2459): one that decides what people may do is
  // the app's to set, one that only sorts lists is named.
  for (const { name, at } of publicNodes.create ?? []) {
    for (const [field, how] of visitorChoiceReads(ir, auth, name)) {
      const first = ir.models
        .find((m) => m.name === name)
        ?.fields.find((f) => f.name === field)?.type;
      const start = first?.kind === "choice" ? first.values[0] : undefined;
      const hand = `setFieldRules ${name} ${field} --by app and setFieldDefault ${name} ${field} ${start}`;
      const keep = `setFieldRules ${name} ${field} --by person`;
      if (how === "decides")
        ctx.warning(
          at,
          "public-create-stage",
          `Visitors pick ${name}.${field} when they add one, and the app decides by it what people may do (an action, a rule or what visitors may read).`,
          `Give it to the app, starting at ${start}: ${hand}. If the visitor really picks it: ${keep}.`,
        );
      else
        ctx.note(
          at,
          "public-create-choice",
          `Visitors pick ${name}.${field} when they add one, and lists, tiles or messages sort by it.`,
          { op: "setFieldRules", args: { model: name, field, by: "person" } },
          `Fine for a real choice (a topic); Apply keeps it asked and says so. If it is a stage staff move it through: ${hand}.`,
        );
    }
  }
  // An incoming call acts as its role (integrations.md §3): the role must exist, and a record it
  // adds goes through that role's create rule.
  for (const i of ir.incoming) {
    if (!auth.roles.some((r) => r.name === i.as)) {
      ctx.error(
        accessAt,
        "unknown-role",
        `Incoming call "${i.name}" acts as "${i.as}", which is no role in smithable.auth.yml.`,
        ...missingName(
          "role",
          i.as,
          auth.roles.map((r) => r.name),
        ),
      );
      continue;
    }
    const model = i.create ? ir.models.find((m) => m.name === i.create) : undefined;
    if (model && !modelAccess(model, auth).create.roles.includes(i.as))
      ctx.warning(
        accessAt,
        "incoming-cannot-create",
        `Incoming call "${i.name}" acts as ${i.as}, who may not add ${model.name} records: every call would be refused.`,
        `Grant ${i.as} create on ${model.name}, or let the call act as another role.`,
      );
    // What a reply changes on its record (then) is a change made as that role.
    if (model && i.reply?.update.length && !modelAccess(model, auth).write.roles.includes(i.as))
      ctx.warning(
        accessAt,
        "incoming-cannot-update",
        `Incoming call "${i.name}" acts as ${i.as}, who may not change ${model.name} records: a reply would be added but change nothing on its ${model.name.toLowerCase()}.`,
        `Grant ${i.as} write on ${model.name}, or let the call act as another role.`,
      );
    // A reply to one of its records (mail-threads.md §2) is added the same way.
    const reply = i.reply ? ir.models.find((m) => m.name === i.reply?.create) : undefined;
    if (reply && !modelAccess(reply, auth).create.roles.includes(i.as))
      ctx.warning(
        accessAt,
        "incoming-cannot-create",
        `Incoming call "${i.name}" acts as ${i.as}, who may not add ${reply.name} records: every reply would be refused.`,
        `Grant ${i.as} create on ${reply.name}, or let the call act as another role.`,
      );
  }
  // Outgoing mail, push and text (integrations.md §4.1b, notifications.md §5) meet the access
  // rules here. An address or number typed by a visitor is not sent to when the visitor's own
  // change sends it: the app would mail or text whoever a stranger names. On a standard action staff press (an order accepted, orders.md §4) it is the
  // staff's decision, and the mail goes. A role that may not read the record would be told what
  // it holds.
  for (const o of ir.outgoing) {
    const r = o.recipient;
    // A custom action's mail goes to a role and tells no record.
    const channels = channelsOf(o);
    if (!channels || !r || "custom" in o.when) continue;
    const on = o.when.model;
    const model = ir.models.find((m) => m.name === on);
    if (!model) continue;
    // A list mail is everyone's records (reports.md §2.2): its role reads every one of them.
    if (o.list) {
      const problem = r.kind === "role" ? listReaderProblem(r.role, model, auth) : undefined;
      if (problem)
        ctx.error(
          accessAt,
          "recipient-cannot-read",
          `"${o.name}" under outgoing: ${problem.message}`,
          problem.hint,
        );
      continue;
    }
    // The address or number is typed on the record itself, or on each record of a list of them.
    const typed =
      r.kind === "field" && r.via !== "user" && r.path.length === 1
        ? { field: r.path[0], on: model, via: r.via }
        : r.kind === "list" && r.each.kind === "field" && r.each.via !== "user"
          ? {
              field: r.each.field,
              on: ir.models.find((m) => m.name === r.model) ?? model,
              via: r.each.via,
            }
          : undefined;
    const createdByVisitors = typed && publicNodes.create?.find((n) => n.name === typed.on.name);
    if (typed && createdByVisitors && "event" in o.when) {
      const [what, verb] = typed.via === "phone" ? ["number", "text"] : ["address", "mail"];
      ctx.warning(
        createdByVisitors.at,
        "visitor-typed-recipient",
        `Visitors may add ${typed.on.name} records and type any ${what} in ${typed.field}, so the app does not send "${o.name}" to it: a stranger could make the app ${verb} anyone.`,
        `${verb === "mail" ? "Mail" : "Text"} the owner or a role instead, or take ${typed.on.name} out of "create" under "public".`,
      );
    }
    if (r.kind === "role") {
      const read = modelAccess(model, auth).read;
      // A list of fields chosen for a reader who may not see them is a mistake, not an oversight
      // (docs/design/outgoing-templates.md §4): an error where the default body is a warning.
      if (!(read.public && !read.where) && !read.roles.includes(r.role))
        (Array.isArray(o.show) ? ctx.error : ctx.warning).call(
          ctx,
          accessAt,
          "recipient-cannot-read",
          `"${o.name}" ${channels.includes("mail") ? "mails" : "tells"} every ${r.role} about ${model.name} records, which ${r.role} may not read: the ${channels.includes("mail") ? "mail" : "message"} would tell them what the record holds.`,
          `Let ${r.role} read ${model.name} (read: [${model.name}] under roles.${r.role} in smithable.auth.yml), or ${channels.includes("mail") ? "mail" : "tell"} another role.`,
        );
    }
  }
  // A public landing page's shortcuts are for visitors (one behind sign-in has none to mislead):
  // a shortcut to a page they cannot open meets sign-in.
  // (A hero's button into the app is often meant to: "Get started" leads to signing in.)
  for (const { name, at } of publicNodes.pages ?? []) {
    const page = ir.pages.find((p) => p.id === name);
    if (page?.pattern.kind !== "landing") continue;
    for (const target of page.pattern.sections.flatMap((s) => s.shortcuts ?? []))
      if (!auth.public.pages.includes(target))
        ctx.warning(
          at,
          "shortcut-closed",
          `Visitors can't open ${target} from the ${name} hero's shortcuts: list it under public.pages, or choose another page.`,
        );
  }
  // A public page shows a visitor only what visitors may read: records of a model that is not
  // under public.read are simply missing there (an empty catalogue, a landing section with no
  // cards), which looks broken rather than closed.
  const missed = missedRecords(ir, auth);
  for (const { name, at } of publicNodes.pages ?? []) {
    const page = ir.pages.find((p) => p.id === name);
    const closed = missed.find((m) => m.page === name)?.models ?? [];
    if (page && closed.length)
      ctx.warning(
        at,
        "public-page-closed-records",
        `Visitors can open ${name}, but may not read ${closed.join(" or ")}, so the page shows them none: add ${closed.length > 1 ? "them" : "it"} under public.read, or ${page.pattern.kind === "landing" ? `remove the section of ${name} that shows ${closed.length > 1 ? "them" : "it"}` : `take ${name} out of public.pages`}.`,
      );
  }
  // A page of the viewer's own records has nothing to show a visitor, who owns nothing.
  for (const { name, at } of publicNodes.pages ?? []) {
    const page = ir.pages.find((p) => p.id === name);
    if (page?.mine && !formForVisitors(page, auth))
      ctx.warning(
        at,
        "mine-public",
        `${name} lists only the viewer's own records, so a visitor sees nothing there: take it out of public.pages.`,
      );
  }
  // A public blog of a model with a draft state shows its drafts, unless a "where" keeps them.
  for (const { name, at } of publicNodes.pages ?? []) {
    const page = ir.pages.find((p) => p.id === name);
    if (page?.pattern.kind !== "articles") continue;
    const model = ir.models.find((m) => m.name === (page.pattern as { model: string }).model);
    const state = model?.fields.find(
      (f) => f.type.kind === "choice" || (f.type.kind === "scalar" && f.type.name === "bool"),
    );
    if (
      model &&
      state &&
      auth.public.read.includes(model.name) &&
      !auth.public.readWhere[model.name]
    )
      ctx.warning(
        at,
        "visitors-read-drafts",
        `Visitors can read every ${model.name} on the ${name} page, drafts too: ${model.name} has "${state.name}" but its public read has no "where".`,
        `Write "- ${model.name}: { where: { ${state.name}: ${state.type.kind === "choice" ? state.type.values.at(-1) : "true"} } }" under "public: read".`,
      );
  }
  const usersPage = ir.pages.find((p) => p.pattern.kind === "users");
  if (auth.signIn !== "none") {
    if (!auth.signIn.selfSignUp && !usersPage)
      ctx.error(
        null,
        "no-users-page",
        `With "selfSignUp: false" only invited people can sign in, but no page invites them.`,
        `Add a page with "users: manage" to smithable.yml.`,
      );
    if (!auth.signIn.changeOwnName && !usersPage)
      ctx.error(
        null,
        "no-users-page",
        `With "changeOwnName: false" only administrators change people's names, but no page lets them.`,
        `Add a page with "users: manage" to smithable.yml.`,
      );
    return;
  }
  if (usersPage)
    ctx.error(
      null,
      "no-sign-in",
      `The ${usersPage.id} page manages users, but "signIn" is "none".`,
    );
  // A data page shows and changes everyone's records: it is for signed-in administrators.
  for (const page of ir.pages.filter((p) => p.pattern.kind === "data"))
    ctx.error(
      null,
      "no-sign-in",
      `The ${page.id} page shows the app's data to administrators, but "signIn" is "none".`,
    );
  const usesUsers = ir.models.flatMap((m) =>
    m.fields
      .filter((f) => f.type.kind === "relation" && f.type.model === USER_MODEL)
      .map((f) => `${m.name}.${f.name}`),
  );
  if (usesUsers.length) {
    ctx.error(
      null,
      "no-sign-in",
      `smithable.yml refers to users (${usesUsers.join(", ")}), but "signIn" is "none".`,
    );
  }
  const unreachable = ir.pages.filter((p) => !auth.public.pages.includes(p.id)).map((p) => p.id);
  if (unreachable.length) {
    ctx.warning(
      null,
      "unreachable-page",
      `Without sign-in only public pages can be opened, so nobody can open ${unreachable.join(", ")}.`,
      `List them under "public: pages", or enable sign-in.`,
    );
  }
}

/** The models a page puts every new record of on the screen: not a number or a chart of them, nor some that code or a date picks. */
function recordsShown(page: PageIR, ir: SpecIR): string[] {
  const p = page.pattern;
  // A calendar has no place for a record without its date.
  const dated = (model: string, field: string | undefined) =>
    ir.models.find((m) => m.name === model)?.fields.some((f) => f.name === field && f.required);
  const parts = page.sections.flatMap((s) =>
    s.kind === "records" && s.model && (s.view !== "calendar" || dated(s.model, s.starts))
      ? [s.model]
      : [],
  );
  switch (p.kind) {
    case "crud":
      // What nobody signed in sent is on nobody's own list.
      return page.mine || page.favorites === "only" ? parts : [...parts, p.model];
    case "dashboard":
      return [
        ...parts,
        ...p.items.flatMap((i) => (i.kind === "list" && !i.query && !i.when ? [i.model] : [])),
      ];
    case "data":
      return [...parts, ...p.models];
    case "calendar":
      return dated(p.model, p.starts) ? [...parts, p.model] : parts;
    case "articles":
      return [...parts, p.model];
    default:
      return parts;
  }
}

/**
 * The models visitors may add whose records reach nobody, by the spec's shape (T5349): no page
 * somebody may open shows them, and no message or call tells of a new one. What code of the app's
 * own does with them is not in the spec, so it is not counted: the warning says what was looked for.
 */
export function unseenCreates(ir: SpecIR, auth: AuthIR): string[] {
  // Without sign-in the pages are the visitors', showing what visitors may read.
  const open = auth.signIn === "none";
  const pages = ir.pages.filter((p) => !open || auth.public.pages.includes(p.id));
  const shown = new Set(pages.flatMap((p) => recordsShown(p, ir)));
  const seen = (name: string) => {
    const model = ir.models.find((m) => m.name === name);
    const blocks = ir.pages.filter((p) => p.contact?.keep === name);
    // A record page's contact block fills the reference to its record; a form elsewhere, or a
    // program, may leave an optional one out, and then the record is in no other record's list.
    const alone =
      !blocks.length ||
      auth.api !== undefined ||
      ir.pages.some(({ contact: _, ...page }) => patternInfo(page).forms().includes(name));
    const linked = (field: FieldIR | undefined) =>
      field?.type.kind === "relation" && !field.type.many && (field.required || !alone);
    if (!open || auth.public.read.includes(name)) {
      if (shown.has(name)) return true;
      // A record's own page shows its lists, and a list needs the reference back.
      for (const { pattern } of pages) {
        if (pattern.kind !== "crud") continue;
        const lists = ir.models.find((m) => m.name === pattern.model)?.fields ?? [];
        if (
          lists.some(({ type }) => type.kind === "relation" && type.many && type.model === name) &&
          model?.fields.some(
            (f) => f.type.kind === "relation" && f.type.model === pattern.model && linked(f),
          )
        )
          return true;
      }
    }
    // The block mails a user, for what is sent by it alone.
    if (!alone && blocks.every((p) => p.contact?.to !== undefined)) return true;
    return ir.outgoing.some(({ when, recipient: to }) => {
      if (!("event" in when) || when.model !== name || when.event !== "created") return false;
      if (!to || to.kind === "role") return true;
      // An address on the record is the visitor's own (a receipt), a visitor's record has no
      // owner and a new one no lists: only a person by a reference that is filled is told.
      return to.kind === "field" && linked(model?.fields.find((f) => f.name === to.path[0]));
    });
  };
  return auth.public.create.filter((name) => !seen(name));
}

/** The models visitors may add with no public page, and no API, to add them by. */
export function unreachedCreates(ir: SpecIR, auth: AuthIR): string[] {
  if (auth.signIn === "none") return [];
  const publicPages = ir.pages.filter((p) => auth.public.pages.includes(p.id));
  // Offered by the API, the model is reached without a key too: a program with none is a visitor,
  // which adds what public.create allows (api in docs/spec/v0.1.md).
  const offered = (name: string) =>
    auth.api !== undefined &&
    (auth.api.models === "all" ? !auth.api.except.includes(name) : auth.api.models.includes(name));
  return auth.public.create.filter(
    (name) =>
      !offered(name) &&
      !publicPages.some((p) => patternInfo(p).forms().includes(name) || pageModel(p) === name),
  );
}
