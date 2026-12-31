// The Who can tab's reading of smithable.auth.yml (docs/design/who-can.md §3): what a cell
// shows, the list a tick writes, and the warnings it shows in place. Pure, so it is tested
// alone; the validator keeps its own copy of the same rules, with line numbers.
import {
  type ActionIR,
  type AuthIR,
  actionAccess,
  article,
  GRANT_KEYS,
  type GrantKey,
  type GrantNames,
  humanize,
  type PageIR,
  type PersonalField,
  patternInfo,
  plural,
  publicPersonal,
  type RoleGrants,
  type SpecIR,
  type StandardActionIR,
  USER_MODEL,
  validateAuth,
  visitorsReadAll,
} from "@smithable/core";

/** A page a pattern keeps for administrators (users, data): `pages: all` leaves it out. */
export const adminPage = (page: PageIR) => patternInfo(page).access !== undefined;

/** The names a grant of this kind chooses from, in the spec's order. */
export function grantChoices(ir: SpecIR, key: GrantKey): string[] {
  if (key === "pages") return ir.pages.map((p) => p.id);
  if (key === "actions") return ir.actions.filter((a) => a.custom).map((a) => a.name);
  if (key === "review") return ir.models.filter((m) => m.review?.length).map((m) => m.name);
  return ir.models.map((m) => m.name);
}

/** What `all` covers today: every name, but for pages not the administrators'. */
function allOf(ir: SpecIR, key: GrantKey): string[] {
  const names = grantChoices(ir, key);
  return key === "pages" ? names.filter((n) => !isAdminPage(ir, n)) : names;
}

const isAdminPage = (ir: SpecIR, id: string) => {
  const page = ir.pages.find((p) => p.id === id);
  return page ? adminPage(page) : false;
};

/**
 * Whether a role's grants include this name; with shared, whether the role has it at all, the
 * record rule included: under shared access everyone who signs in sees every record (T3260).
 */
export function granted(
  ir: SpecIR,
  grants: "all" | RoleGrants,
  key: GrantKey,
  name: string,
  shared = false,
): boolean {
  if (grants === "all" || (shared && key === "read")) return true;
  const names = grants[key];
  if (names === "all") return key !== "pages" || !isAdminPage(ir, name);
  return names?.includes(name) ?? false;
}

/**
 * The grant's names after one tick: written whole, in the spec's order; under `all` an untick
 * writes the rest, and `["none"]` stands for nothing.
 */
export function ticked(
  ir: SpecIR,
  names: GrantNames | undefined,
  key: GrantKey,
  name: string,
  on: boolean,
): string[] {
  const now = names === "all" ? allOf(ir, key) : (names ?? []);
  const next = grantChoices(ir, key).filter((n) => (n === name ? on : now.includes(n)));
  return next.length ? next : ["none"];
}

/**
 * The "all" header of a group: `all` (also ones added later), `every` (each one ticked by hand,
 * not ones added later: a dash), or `some`.
 */
export function headerState(
  ir: SpecIR,
  names: GrantNames | undefined,
  key: GrantKey,
): "all" | "every" | "some" {
  if (names === "all") return "all";
  const every = allOf(ir, key);
  return every.length > 0 && every.every((n) => names?.includes(n)) ? "every" : "some";
}

const VERBS: Record<GrantKey, string> = {
  pages: "open",
  read: "see everyone's",
  create: "add",
  write: "change everyone's",
  delete: "delete everyone's",
  actions: "run",
  review: "approve the files of",
};

/** A role's name inside a sentence: "supportAgent" → "support agent". */
export const roleWords = (role: string) => humanize(role).toLowerCase();

// Words English has no several of: "everyone's time off", never "time offs".
const UNCOUNTED = /\b(time off|feedback|equipment|information|staff)$/;

/** A kind or a role in several, inside a sentence: "customers", "time off". */
const several = (name: string) => {
  const one = humanize(name).toLowerCase();
  return UNCOUNTED.test(one) ? one : humanize(plural(name)).toLowerCase();
};

/** Kinds of record inside a sentence: "customers", "support cases". */
const kinds = (models: string[], and = "and") => listed(models.map(several), and);

/** The sentence a cell says on hover, as the summary would word it. */
export function cellSentence(who: string, key: GrantKey, name: string, on: boolean): string {
  const thing =
    key === "pages"
      ? `the ${humanize(name).toLowerCase()} page`
      : key === "actions"
        ? humanize(name).toLowerCase()
        : several(name);
  return `${who} ${on ? "may" : "may not"} ${VERBS[key]} ${thing}`;
}

export type GridWarning =
  | { kind: "write-without-read"; role: string; key: "write" | "delete"; model: string }
  | { kind: "write-all-without-read-all"; role: string; key: "write" | "delete" }
  | { kind: "role-opens-nothing"; role: string }
  | { kind: "open-sign-up-reads-all"; role: string }
  | { kind: "public-personal-data"; model: string; fields: PersonalField[] }
  | { kind: "public-page-closed-records"; page: string; models: string[] };

/**
 * The warnings the grid shows beside its cells (the validator's write-without-read,
 * role-opens-nothing, public-personal-data, public-page-closed-records and open-shared-access,
 * the last at the role anyone may sign up as), read from the files.
 */
export function gridWarnings(ir: SpecIR, auth: AuthIR): GridWarning[] {
  const warnings: GridWarning[] = [];
  const models = ir.models.map((m) => m.name);
  const offered = !auth.api
    ? []
    : auth.api.models === "all"
      ? models.filter((m) => !auth.api?.except.includes(m))
      : auth.api.models;
  const closed = ir.pages.some((p) => !auth.public.pages.includes(p.id));
  for (const role of auth.roles) {
    if (role.name === "admin" || role.grants === "all") continue;
    const grants = role.grants;
    if (auth.defaultAccess === "private")
      for (const key of ["write", "delete"] as const) {
        // `all` reaches the kinds added later too, which a list of what they see never does.
        if (grants[key] === "all" && grants.read !== "all")
          warnings.push({ kind: "write-all-without-read-all", role: role.name, key });
        for (const model of models)
          if (
            granted(ir, grants, key, model) &&
            !granted(ir, grants, "read", model) &&
            !visitorsReadAll(auth, model)
          )
            warnings.push({ kind: "write-without-read", role: role.name, key, model });
      }
    // A role for keys (granted something on a model the API offers) needs no page.
    const keyed = (["read", "create", "write", "delete"] as const).some((k) =>
      offered.some((m) => granted(ir, grants, k, m)),
    );
    const opens = grants.pages === "all" || (grants.pages?.length ?? 0) > 0;
    if (auth.signIn !== "none" && closed && !opens && !keyed)
      warnings.push({ kind: "role-opens-nothing", role: role.name });
  }
  // Anyone may sign up, as the default role, and shared access shows them every record: the
  // validator's open-shared-access, said at the role it concerns (T3260).
  const signIn = auth.signIn;
  if (
    signIn !== "none" &&
    signIn.selfSignUp &&
    !signIn.allowedDomains &&
    auth.defaultAccess === "shared" &&
    auth.defaultRole !== "admin" &&
    auth.roles.some((r) => r.name === auth.defaultRole)
  )
    warnings.push({ kind: "open-sign-up-reads-all", role: auth.defaultRole });
  for (const name of auth.public.read) {
    const model = ir.models.find((m) => m.name === name);
    const fields = model ? publicPersonal(model, ir.models) : [];
    if (fields.length) warnings.push({ kind: "public-personal-data", model: name, fields });
  }
  for (const id of auth.public.pages) {
    const page = ir.pages.find((p) => p.id === id);
    if (!page || page.mine) continue;
    const shut = [...new Set(patternInfo(page).models())].filter(
      (m) => m !== USER_MODEL && !auth.public.read.includes(m),
    );
    if (shut.length) warnings.push({ kind: "public-page-closed-records", page: id, models: shut });
  }
  return warnings;
}

const CHANGES = { write: "change", delete: "delete" } as const;

/** A warning in the tab's words, with what to do. */
export function warningText(w: GridWarning): string {
  switch (w.kind) {
    case "write-without-read":
      return `Tick See too, or ${roleWords(w.role)} cannot open the ${kinds([w.model])} they may ${CHANGES[w.key]}.`;
    case "write-all-without-read-all":
      return `${humanize(w.role)} may ${CHANGES[w.key]} every kind of record, also ones added later, but not see them all: tick See for every kind of record too.`;
    case "role-opens-nothing":
      return `${humanize(w.role)} opens no page yet: tick the pages they use.`;
    case "open-sign-up-reads-all":
      return `Anyone may sign up as ${roleWords(w.role)} and see every record: choose who may sign up, the email domains, or that everyone sees only their own records.`;
    case "public-personal-data":
      return `Anyone on the internet can read ${listed(w.fields.map(personalWords))}.`;
    case "public-page-closed-records":
      return `Anyone may open this page but not read ${kinds(w.models, "or")}, so it shows them none.`;
  }
}

/** "email", or for a value a formula takes from another record "last signup (a signup's email)". */
const personalWords = ({ field, from }: PersonalField) => {
  const words = (name: string) => humanize(name).toLowerCase();
  const taken = from.map((f) => `${article(words(f.model))}'s ${words(f.field)}`);
  return taken.length ? `${words(field)} (${listed(taken)})` : words(field);
};

/** Names as a list in words: "customers, orders and invoices". */
const listed = (names: string[], and = "and") =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} ${and} ${names.at(-1)}` : (names[0] ?? "");

/**
 * A role's warnings as the simple view says them beside its sentence (T3272): the kinds of record
 * of one grant in one line, and no kind alone where the grant is every kind.
 */
export function roleWarnings(warnings: GridWarning[], role: string): string[] {
  const own = warnings.filter((w) => "role" in w && w.role === role);
  const everyKind = own.flatMap((w) => (w.kind === "write-all-without-read-all" ? [w.key] : []));
  const unseen = (["write", "delete"] as const).flatMap((key) => {
    const models = own.flatMap((w) =>
      w.kind === "write-without-read" && w.key === key ? [w.model] : [],
    );
    return models.length && !everyKind.includes(key)
      ? [
          `${humanize(role)} may ${CHANGES[key]} everyone's ${kinds(models)} but not see them: tick See too.`,
        ]
      : [];
  });
  return [...own.filter((w) => w.kind !== "write-without-read").map(warningText), ...unseen];
}

/**
 * What another record rule changes, in words, before it is applied (T3272): the kinds of record
 * each role sees of everyone's through the shared rule alone, which `private` takes away and
 * `shared` gives. A kind granted to the role, or open to anyone without a condition, stays seen;
 * of one open to anyone with a condition, the records that meet it do.
 */
export function ruleChange(ir: SpecIR, auth: AuthIR, to: AuthIR["defaultAccess"]): string[] {
  if (to === auth.defaultAccess || auth.signIn === "none") return [];
  return auth.roles.flatMap((role) => {
    const { grants } = role;
    if (role.name === "admin" || grants === "all") return [];
    const models = ir.models
      .map((m) => m.name)
      .filter(
        (m) =>
          !granted(ir, grants, "read", m) &&
          !(auth.public.read.includes(m) && !auth.public.readWhere[m]),
      );
    if (!models.length) return [];
    const own = models.some((m) => auth.public.read.includes(m))
      ? "their own and those anyone may read"
      : "their own";
    const what = models.length === ir.models.length ? "records of any kind" : kinds(models);
    return [
      to === "private"
        ? `${humanize(role.name)} will no longer see everyone's ${what}, only ${own}.`
        : `${humanize(role.name)} will see everyone's ${what}, not only ${own}.`,
    ];
  });
}

/** One tick: the names its grant (or, with no role, its public list) gets, from those it has. */
export interface GrantEdit {
  role?: string;
  key: GrantKey;
  change: (now: GrantNames | undefined) => string[];
}

/** The names a grant or a public list has now; undefined for a role that may do everything. */
function namesOf(auth: AuthIR, { role, key }: GrantEdit): GrantNames | undefined {
  if (role === undefined) return auth.public[key as "pages" | "read" | "create"];
  const grants = auth.roles.find((r) => r.name === role)?.grants;
  return grants === "all" ? "all" : grants?.[key];
}

/** The auth file with a grant's names put in, as the operations write them. */
function withNames(
  auth: AuthIR,
  { role, key }: Pick<GrantEdit, "role" | "key">,
  names: string[] | undefined,
): AuthIR {
  const next: GrantNames = names?.[0] === "all" ? "all" : (names ?? []).filter((n) => n !== "none");
  if (role === undefined) return { ...auth, public: { ...auth.public, [key]: next } };
  return {
    ...auth,
    roles: auth.roles.map((r) => {
      if (r.name !== role || r.grants === "all") return r;
      const { actionsNone, ...rest } = r;
      // Without names the key is taken away, which is not none.
      const none =
        key === "actions" ? names && (names.length === 0 || names[0] === "none") : actionsNone;
      return {
        ...rest,
        ...(none ? { actionsNone: true as const } : {}),
        grants: { ...r.grants, [key]: next },
      };
    }),
  };
}

/** The auth file as the boxes show it: with the ticks not answered yet, in their order (T3272). */
export const withEdits = (auth: AuthIR, edits: readonly GrantEdit[]): AuthIR =>
  edits.reduce((now, edit) => withNames(now, edit, edit.change(namesOf(now, edit))), auth);

/**
 * Sends ticks one after the other, each worked out when its turn comes from what was accepted
 * before it: a refused tick is never sent again inside the next one (T3272). `read` takes up the
 * file as it was last read, which counts from then on. `write` is given that state too, so what it
 * asks is about the grant the tick changes, not the one the screen showed (T3527).
 */
export function grantQueue(written: AuthIR) {
  let accepted = written;
  let turn: Promise<unknown> = Promise.resolve();
  return {
    read(next: AuthIR) {
      accepted = next;
    },
    send(
      edit: GrantEdit,
      write: (names: string[], now: AuthIR) => Promise<boolean>,
    ): Promise<boolean> {
      const mine = turn.then(async () => {
        const names = edit.change(namesOf(accepted, edit));
        const ok = await write(names, accepted);
        if (ok) accepted = withNames(accepted, edit, names);
        return ok;
      });
      turn = mine.catch(() => undefined);
      return mine;
    },
  };
}

const queues = new Map<string, ReturnType<typeof grantQueue>>();

/**
 * A project's one queue, kept outside the grid: one closed and opened again while a tick is being
 * sent waits for it too, and does not write over it (T3272).
 */
export function grantQueueOf(scope: string, written: AuthIR) {
  const queue = queues.get(scope) ?? grantQueue(written);
  queues.set(scope, queue);
  return queue;
}

/** The things a grant names, in words: pages, actions or kinds of record. */
const things = (key: GrantKey, names: string[]) =>
  key === "pages"
    ? `the ${listed(names.map((n) => humanize(n).toLowerCase()))} page${names.length > 1 ? "s" : ""}`
    : listed(names.map((n) => (key === "actions" ? humanize(n).toLowerCase() : several(n))));

/**
 * What a role may do, in one sentence: Who can's simple view (A 166). With shared access it says
 * what the grid ticks: every record the role sees, by the record rule too (T3260).
 */
export function roleSentence(ir: SpecIR, grants: "all" | RoleGrants, shared = false): string {
  if (grants === "all") return "May do everything.";
  const parts = GRANT_KEYS.flatMap((key) => {
    const names = grantChoices(ir, key).filter((n) => granted(ir, grants, key, n, shared));
    return names.length ? [`${VERBS[key]} ${things(key, names)}`] : [];
  });
  return parts.length ? `May ${parts.join("; ")}.` : "May do nothing beyond their own records.";
}

/**
 * The actions a role runs: `own`, only on the records it owns, by the owner's rule and not by a
 * grant, and `granted`, the others (T3527). What the role may add today says nothing about the
 * records it has: ones from before that, or from another role, stay its own.
 */
export function roleActions(
  ir: SpecIR,
  auth: AuthIR,
  role: string,
): { own: StandardActionIR[]; granted: ActionIR[] } {
  const own: StandardActionIR[] = [];
  const granted: ActionIR[] = [];
  for (const action of ir.actions) {
    const may = actionAccess(action, auth, ir.models);
    if (may.roles.includes(role)) granted.push(action);
    else if (!action.custom && may.owner && (may.among?.includes(role) ?? true)) own.push(action);
  }
  return { own, granted };
}

const actionWords = (actions: ActionIR[], and = "and") =>
  listed(
    actions.map((a) => humanize(a.name).toLowerCase()),
    and,
  );

/** What a role runs on its own records, in one sentence; nothing to say where it is none by grant. */
export function ownActionsSentence(ir: SpecIR, auth: AuthIR, role: string): string | undefined {
  if (auth.roles.find((r) => r.name === role)?.actionsNone)
    return "Run no action, not on their own records either.";
  const { own } = roleActions(ir, auth, role);
  const models = [...new Set(own.map((a) => a.on))];
  if (!models.length) return undefined;
  return `On any records of their own they may also run: ${models
    .map((m) => `${actionWords(own.filter((a) => a.on === m))} (${kinds([m])})`)
    .join("; ")}.`;
}

/**
 * What a new `actions` grant changes beyond the actions the person ticks or unticks (`theirs`),
 * asked before it is written (T3527). `actions: none` is every action of the role, its own records
 * included; any other grant in its place gives back what the owner's rule and the write grant let
 * the role run; no names, the key taken away. Undefined where nothing else changes.
 */
export function actionsQuestion(
  ir: SpecIR,
  auth: AuthIR,
  role: string,
  names: string[] | undefined,
  theirs: string[] = [],
): string | undefined {
  const next = withNames(auth, { role, key: "actions" }, names);
  const none = (rules: AuthIR) => Boolean(rules.roles.find((r) => r.name === role)?.actionsNone);
  if (none(auth) === none(next)) return undefined;
  const { own, granted } = roleActions(ir, none(next) ? auth : next, role);
  const others = granted.filter((a) => !theirs.includes(a.name));
  if (!own.length && !others.length) return undefined;
  const said = (and: string) => [
    own.length && `${actionWords(own, and)} on their own records`,
    others.length && `${actionWords(others, and)} on any record`,
  ];
  const who = humanize(several(role));
  return none(next)
    ? `${who} will run no action at all: no longer ${said("or").filter(Boolean).join(", nor ")}, and no action added later. They still see, change and delete the records they could before, so a field an action sets may still be theirs to edit. Undo puts it back.`
    : `${who} run no action today, not on their own records either. This ends that: they may also run ${said("and").filter(Boolean).join(", and ")} again. Undo puts it back.`;
}

/**
 * The same question for the key as a form writes it: all, none, the names, or taken away (T5767).
 * None is asked also where the role runs nothing today: it holds for the actions added later.
 */
export function actionsKeyQuestion(
  ir: SpecIR,
  text: string | undefined,
  path: (string | number)[],
  value: unknown,
): string | undefined {
  const [roles, role, key] = path;
  if (roles !== "roles" || key !== "actions" || path.length !== 3) return undefined;
  const { auth } = validateAuth({ path: "smithable.auth.yml", text: text ?? "" }, ir);
  const names = typeof value === "string" ? [value] : (value as string[] | undefined);
  if (!auth) return undefined;
  const asked = actionsQuestion(ir, auth, String(role), names?.length ? names : undefined, names);
  if (asked || value !== "none") return asked;
  return auth.roles.find((r) => r.name === role)?.actionsNone
    ? undefined
    : `${humanize(several(String(role)))} run no action today. With none they will run no action added later either, not on their own records. Undo puts it back.`;
}

/** What a visitor who has not signed in may do, in one sentence. */
export function visitorSentence(auth: AuthIR): string {
  const { pages, read, create } = auth.public;
  const parts = [
    pages.length > 0 && `open ${things("pages", pages)}`,
    read.length > 0 && `see ${things("read", read)}`,
    create.length > 0 && `add ${things("create", create)}`,
  ].filter(Boolean);
  return parts.length ? `May ${parts.join("; ")}.` : "Nothing without signing in.";
}

/** The email domains a typed text names, as setDomains saves them; "none" or no text is none. */
export const domainsIn = (text: string) => [
  ...new Set(
    text
      .toLowerCase()
      .split(/[\s,]+/)
      .filter((domain) => domain && domain !== "none"),
  ),
];

/** The saved domains typed another way (capitals, spaces, one twice) are the same domains. */
export const sameDomains = (text: string, shown: string) =>
  text === shown || domainsIn(text).join(", ") === shown;
