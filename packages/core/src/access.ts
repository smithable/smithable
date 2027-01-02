import type { AuthIR, Condition, GrantKey } from "./auth.js";
import {
  ACCESS_OPERATIONS,
  type AccessOperation,
  type ActionIR,
  type FieldIR,
  isUpload,
  type ModelIR,
  type PageIR,
  type SpecIR,
  type UniqueScope,
  USER_MODEL,
} from "./ir.js";
import { patternInfo } from "./patterns.js";

/**
 * Who may do something: anyone (public), signed-in users with one of `roles`, and, for a
 * record, its owner. Admins are always in `roles` when there is sign-in.
 */
export interface Allowed {
  public: boolean;
  roles: string[];
  owner: boolean;
  /** Reading only: the records the public may read, when not all (`{ status: "published" }`). */
  where?: Condition;
  /**
   * A standard action only: the roles that run it at all, whichever way they qualify. The others
   * wrote `actions: none`, which is no action at all, their own records included and whatever
   * their write grant says (docs/design/support-portal-path.md §3).
   */
  among?: string[];
  /**
   * A standard action only: it says who runs it (runnerIn), so a person must, and an API key,
   * which is a role and no person, is refused whatever its role.
   */
  person?: true;
}

export type ModelAllowed = Record<AccessOperation, Allowed>;

/** Whether someone with the role may do it at all: by the role's grant, or on records of their own. */
export const roleMay = (allowed: Allowed, role: string): boolean =>
  allowed.public ||
  allowed.roles.includes(role) ||
  (allowed.owner && (allowed.among?.includes(role) ?? true));

/**
 * Whether "unique" on a model means unique per owner: its records are read by their owners
 * only (for some role), so two people may each have one with the same value. Otherwise it is
 * unique across the app. The adapter's unique indexes and validation use this one test.
 */
export function uniquePerOwner(model: ModelIR, auth: AuthIR): boolean {
  const read = modelAccess(model, auth).read;
  return (
    auth.signIn !== "none" &&
    read.owner &&
    !read.public &&
    auth.roles.some((r) => !read.roles.includes(r.name))
  );
}

/** The roles whose grant `key` names `name` (or everything), admin always, in declaration order. */
function granted(auth: AuthIR, key: GrantKey, name: string): string[] {
  return auth.roles
    .filter((r) => {
      if (r.name === "admin" || r.grants === "all") return true;
      const names = r.grants[key];
      return names === "all" || (names?.includes(name) ?? false);
    })
    .map((r) => r.name);
}

/**
 * The roles that approve or reject a model's waiting pictures and files (docs/design/file-review.md):
 * admin, and those whose `review` grant names the model or is `all`.
 */
export function reviewRoles(model: string, auth: AuthIR): string[] {
  return auth.signIn === "none" ? [] : granted(auth, "review", model);
}

/**
 * The effective access to a model (docs/design/access-in-auth.md): the record rule of
 * `defaultAccess` (shared: everyone reads every record; private: their own; everyone changes
 * and deletes their own), the roles whose grants name the model, and what the public section
 * opens (ARCHITECTURE §3.1).
 */
export function modelAccess(model: ModelIR, auth: AuthIR): ModelAllowed {
  const everyone = auth.roles.map((r) => r.name);
  const result = {} as ModelAllowed;
  for (const op of ACCESS_OPERATIONS) {
    const isPublic =
      (op === "read" && auth.public.read.includes(model.name)) ||
      (op === "create" && auth.public.create.includes(model.name));
    const where = op === "read" && isPublic ? auth.public.readWhere[model.name] : undefined;
    const shared = op === "read" && auth.defaultAccess === "shared";
    result[op] = {
      ...(auth.signIn === "none"
        ? { public: isPublic, roles: [], owner: false }
        : {
            public: isPublic,
            roles: shared ? everyone : granted(auth, op, model.name),
            owner: op !== "create" && !shared,
          }),
      ...(where ? { where } : {}),
    };
  }
  return result;
}

/**
 * Whether a list's page is its form to visitors: they may open it and add a record, and not read
 * any. Their way in is the New page, and what they sent is thanked for there.
 */
export function formForVisitors(page: PageIR, auth: AuthIR): boolean {
  const model = page.pattern.kind === "crud" ? page.pattern.model : undefined;
  return (
    model !== undefined &&
    auth.public.pages.includes(page.id) &&
    auth.public.create.includes(model) &&
    !auth.public.read.includes(model)
  );
}

/**
 * Who reads a model's records, those of a record owned through another included
 * (docs/design/support-portal-path.md §2): whoever signs in and may read that record reads what
 * belongs to it, so its readers are added to `roles`. Where only a condition opens that record to
 * everyone, `through` says it, by the reference's name. A visitor reads by the model's own rule alone.
 */
export function readAccess(
  model: ModelIR,
  models: ModelIR[],
  auth: AuthIR,
): Allowed & { through?: Condition } {
  const read = modelAccess(model, auth).read;
  const above = auth.signIn === "none" ? undefined : ownedThrough(model, models);
  if (!above) return read;
  const over = modelAccess(above, auth).read;
  const all = over.public && !over.where;
  const roles = auth.roles
    .map((r) => r.name)
    .filter((r) => all || read.roles.includes(r) || over.roles.includes(r));
  return {
    ...read,
    roles,
    ...(over.where && roles.length < auth.roles.length
      ? {
          through: Object.fromEntries(
            Object.entries(over.where).map(([k, v]) => [`${model.ownedBy}.${k}`, v]),
          ),
        }
      : {}),
  };
}

/** The model a record's owner is read from, one step away (`ownedBy` a reference to a record with an owner). */
export function ownedThrough(model: ModelIR, models: ModelIR[]): ModelIR | undefined {
  if (model.ownerKind !== "through") return undefined;
  const type = model.fields.find((f) => f.name === model.ownedBy)?.type;
  return type?.kind === "relation" ? models.find((m) => m.name === type.model) : undefined;
}

/** The roles that read records of others, all of them or only some: every role where a condition opens them. */
export function readingRoles(model: ModelIR, models: ModelIR[], auth: AuthIR): string[] {
  const read = readAccess(model, models, auth);
  return read.through ? auth.roles.map((r) => r.name) : read.roles;
}

/** Whether no file can fill a field: a person who signs in, a picture, a document or a sound. */
const notInAFile = (f: FieldIR) =>
  !f.formula && (isUpload(f) || (f.type.kind === "relation" && f.type.model === USER_MODEL));

/**
 * The fields every record needs that no import can give: neither the file nor a default. The
 * record's owner is given by whoever imports. `app`: neither are those the app itself fills when
 * a record is made there (ME(), and what `by: app` leaves to an action or the project's code).
 */
export function neverImported(model: ModelIR, by: "app" | "terminal"): FieldIR[] {
  return model.fields.filter(
    (f) =>
      f.required &&
      notInAFile(f) &&
      f.name !== model.ownedBy &&
      (by === "terminal" || !(f.defaultMe || f.byApp)),
  );
}

/**
 * Who a list page offers Import from a file to (T1688): `import: true` everyone who may create a
 * record (`all`), `false` nobody; unsaid, the roles that may create one and whose rule for the
 * list is not scoped to their own records (they read everyone's, by a grant or a public read with
 * no `where`, and the page is not `mine`) and who open the page, or everyone who may create when
 * the app has no sign-in. A visitor of an app with sign-in gets it
 * only from the key. Nobody where every record needs what no file can give (`needs`), whatever the
 * key says. The server checks each record's create as before: this is the offer.
 */
export function importOffer(
  page: PageIR,
  model: ModelIR,
  auth: AuthIR | undefined,
): { all: true; byRule: boolean } | { roles: string[]; byRule: boolean; needs?: FieldIR[] } {
  const needs = neverImported(model, "app");
  if (needs.length && page.import !== false) return { roles: [], byRule: true, needs };
  if (page.import !== undefined)
    return page.import ? { all: true, byRule: false } : { roles: [], byRule: false };
  if (!auth || auth.signIn === "none") return { all: true, byRule: true };
  if (page.mine) return { roles: [], byRule: true };
  const access = modelAccess(model, auth);
  const everyones = access.read.public && !access.read.where;
  const opens = pageAccess(page, auth).roles;
  return {
    roles: access.create.roles.filter(
      (r) => (everyones || access.read.roles.includes(r)) && opens.includes(r),
    ),
    byRule: true,
  };
}

/**
 * Pages need sign-in unless public, and a role opens the pages its `pages` grant names;
 * `all` is every page but those a pattern keeps for administrators (the users page, a data
 * page), which a role gets by naming them.
 */
/** A page of an administrator's work: users and data (reserved) and review; never public. */
export function adminOnly(page: PageIR): boolean {
  return patternInfo(page).access !== undefined || page.pattern.kind === "review";
}

export function pageAccess(page: PageIR, auth: AuthIR): Allowed {
  const reserved = patternInfo(page).access !== undefined;
  // The review page opens too for the roles granted review on any of its models.
  const reviewing = (r: AuthIR["roles"][number]) =>
    page.pattern.kind === "review" &&
    page.pattern.models.some((m) => reviewRoles(m, auth).includes(r.name));
  const roles = auth.roles
    .filter((r) => {
      if (r.name === "admin" || r.grants === "all") return true;
      const pages = r.grants.pages;
      if (reviewing(r)) return true;
      return pages === "all" ? !reserved : (pages?.includes(page.id) ?? false);
    })
    .map((r) => r.name);
  // An administrator's page (users, data, review) is never public, whatever public.pages says.
  const isPublic = !adminOnly(page) && auth.public.pages.includes(page.id);
  return {
    public: isPublic,
    roles: auth.signIn === "none" ? [] : isPublic ? auth.roles.map((r) => r.name) : roles,
    owner: false,
  };
}

/**
 * The pages to list for visitors on the app card and for search engines. A legal notice
 * alone doesn't make a public site. Its own route still follows pageAccess.
 */
export function publicSitePages(ir: SpecIR, auth: AuthIR): PageIR[] {
  const pages = ir.pages.filter((p) => pageAccess(p, auth).public);
  return pages.some((p) => p.pattern.kind !== "legal") ? pages : [];
}

/**
 * What a standard action says of the person who runs it: the fields its `when` compares with them
 * (`ME()`, `not ME()`) and those it sets, copies or adds as `ME()`; nothing for one that names nobody.
 */
export function runnerIn(action: ActionIR): { when: string[]; sets: string[] } | undefined {
  if (action.custom) return undefined;
  const when = Object.entries(action.when ?? {})
    .filter(([, wanted]) => wanted === "ME()" || wanted === "not ME()")
    .map(([field, wanted]) => `${field}: ${wanted}`);
  const sets = [
    ...[...action.set, ...(action.copy ?? [])].map((v) => ({ v, field: v.field })),
    ...(action.add ?? []).flatMap((a) =>
      a.values.map((v) => ({ v, field: `${a.model}.${v.field}` })),
    ),
  ]
    .filter(({ v }) => "me" in v)
    .map(({ field }) => field);
  return when.length || sets.length ? { when, sets } : undefined;
}

/**
 * Who runs an action (roleAccess), and whether it must be a person: one that says who runs it is
 * no key's to run.
 */
export function actionAccess(action: ActionIR, auth: AuthIR, models: ModelIR[] = []): Allowed {
  const allowed = roleAccess(action, auth, models);
  return auth.signIn !== "none" && runnerIn(action) ? { ...allowed, person: true } : allowed;
}

/**
 * A custom action is run by the roles whose `actions` grant names it. A standard action
 * follows its model's write access (ARCHITECTURE §3), by role or as the record's owner, and
 * is run too by the roles whose `actions` grant names it, as a page is opened by the roles whose
 * `pages` grant names it (docs/design/actions.md, 2026-10-21); one
 * that adds a related record also needs the right to create one (§7), and a copy that of its
 * lists' records (§8). A merge needs the action's grant and write on its model; a split the
 * grant and create on it.
 */
function roleAccess(action: ActionIR, auth: AuthIR, models: ModelIR[]): Allowed {
  if (auth.signIn === "none") return { public: false, roles: [], owner: false };
  const model = action.custom ? undefined : models.find((m) => m.name === action.on);
  if (!model || action.custom)
    return { public: false, roles: granted(auth, "actions", action.name), owner: false };
  // A merge into a new record (docs/design/intents.md §3): the action's grant, with create on
  // its model; the picked records are read, not changed.
  if (action.merge?.into === "new") {
    const create = modelAccess(model, auth).create;
    return {
      public: false,
      roles: granted(auth, "actions", action.name).filter(
        (r) => create.public || create.roles.includes(r),
      ),
      owner: false,
    };
  }
  // A merge (docs/design/intents.md §3): the action's grant, with write on its model, which the
  // generated server checks on the records themselves; delete on the others decides whether they
  // go to the trash or stay.
  if (action.merge) {
    const write = modelAccess(model, auth).write;
    return {
      public: false,
      roles: granted(auth, "actions", action.name).filter(
        (r) => write.owner || write.roles.includes(r),
      ),
      owner: false,
    };
  }
  // A split (intents.md §4): the action's grant, with create on its model; write on the records
  // that move is the generated server's check.
  if (action.split) {
    const create = modelAccess(model, auth).create;
    return {
      public: false,
      roles: granted(auth, "actions", action.name).filter(
        (r) => create.public || create.roles.includes(r),
      ),
      owner: false,
    };
  }
  const write = modelAccess(model, auth).write;
  const named = granted(auth, "actions", action.name);
  // A role whose block writes `actions: none` runs no action at all: not as owner, not by its
  // write grant, not a copy (support-portal-path.md §3); a list, or an empty one, keeps today's
  // meaning.
  const none = auth.roles.filter((r) => r.actionsNone).map((r) => r.name);
  // A copy changes nothing: it needs to read the record (its data function checks) and to
  // create one like it, not to write the original; the lists it copies are created too (below).
  const create = action.copy ? modelAccess(model, auth).create : undefined;
  let roles = auth.roles
    .map((r) => r.name)
    .filter((r) =>
      create
        ? create.public || create.roles.includes(r)
        : write.roles.includes(r) || named.includes(r),
    );
  const lists = (action.with ?? []).map(
    (l) => (model.fields.find((f) => f.name === l)?.type as { model?: string } | undefined)?.model,
  );
  for (const name of [...(action.add ?? []).map((a) => a.model), ...lists]) {
    const added = models.find((m) => m.name === name);
    const create = added && modelAccess(added, auth).create;
    if (!create || create.public) continue;
    roles = roles.filter((r) => create.roles.includes(r));
  }
  if (create) return { public: false, roles: roles.filter((r) => !none.includes(r)), owner: false };
  const among =
    write.owner && none.length
      ? auth.roles.map((r) => r.name).filter((r) => !none.includes(r))
      : undefined;
  return {
    public: false,
    roles: roles.filter((r) => !none.includes(r)),
    owner: write.owner,
    ...(among ? { among } : {}),
  };
}

/**
 * Where a unique field or a unique pair is unique (docs/design/uniqueness.md): `owner` (among one
 * owner's records) or `app` (in the whole app), as written, or for the short form `true` as
 * uniquePerOwner reads the access; nothing for a field that is not unique.
 */
export function uniqueScope(
  unique: boolean | UniqueScope | undefined,
  model: ModelIR,
  auth: AuthIR,
): UniqueScope | undefined {
  if (!unique) return undefined;
  if (unique === true) return uniquePerOwner(model, auth) ? "owner" : "app";
  return auth.signIn === "none" ? "app" : unique;
}

/**
 * Why a role cannot get a list mail of a model's records (docs/design/reports.md §2.2): the
 * list is everyone's, since a timer runs as the app, so the role must read every record, not
 * only its own. Nothing when it may.
 */
export function listReaderProblem(
  role: string,
  model: ModelIR,
  auth: AuthIR,
): { message: string; hint: string } | undefined {
  // A role's read grant names models (GrantNames), never a condition: a role in `roles` reads
  // every record. Only the public's read carries a `where`, so it counts only without one.
  const read = modelAccess(model, auth).read;
  if ((read.public && !read.where) || read.roles.includes(role)) return undefined;
  return {
    message: `every ${role} would get a list of ${model.name} records, which ${role} may not read${read.owner ? " beyond their own" : ""}: the mail would show them records they cannot open.`,
    hint: `Let ${role} read every ${model.name} (read: [${model.name}] under roles.${role} in smithable.auth.yml), or mail another role.`,
  };
}

/** What writing may be: adding, changing and deleting a record. */
export type WriteRight = "create" | "write" | "delete";

/**
 * What everyone who signs up by themselves may do to all of a model's records. Nothing where
 * nobody can: no sign-in, invited people only, or only people of the named domains. To change or
 * delete a record of their own takes a right to add one, which is said.
 */
export function signUpRights(model: string, auth: AuthIR): WriteRight[] {
  if (auth.signIn === "none" || !auth.signIn.selfSignUp || auth.signIn.allowedDomains) return [];
  return (["create", "write", "delete"] as const).filter((right) =>
    granted(auth, right, model).includes(auth.defaultRole),
  );
}

const RIGHTS = { create: "add", write: "change", delete: "delete" };
/** "add", "add and change", "add, change and delete". */
export const rightsText = (rights: readonly WriteRight[]): string =>
  rights
    .map((right) => RIGHTS[right])
    .join(", ")
    .replace(/, (\w+)$/, " and $1");
