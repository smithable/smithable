// What a role may do to everyone's records in a first build, once the draft's records are kept
// private (T7180). The draft wrote its grants while everybody could read; closing that left staff
// who may change and delete records they cannot see. Never an app that is already made.
import { type Assumption, anyoneJoins } from "@smithable/ai";
import {
  type AuthIR,
  applyOperations,
  GRANT_KEYS,
  listed,
  modelAccess,
  type ProjectFiles,
  type RoleIR,
  readAccess,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { type AccessChoice, SHARED_ANSWER } from "./new-access.js";

type Files = Record<string, string>;
type Steps = Parameters<typeof applyOperations>[1];

const read = (files: Files) => {
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  const text = files["smithable.auth.yml"] ?? "";
  return { ir, auth: ir && validateAuth({ path: "smithable.auth.yml", text }, ir).auth };
};

/** Said wherever a role lost something the draft had given it. */
const GIVEN_BACK = "You can give it back under Who can.";

/** The kinds of record a draft lets visitors read, all of each. */
export function publicReading(files: Files): string[] {
  const open = read(files).auth?.public;
  return open ? open.read.filter((model) => !open.readWhere[model]) : [];
}

/** The plain actions on a kind that a role runs on everyone's by its `actions` grant alone. */
const runs = (ir: SpecIR, { grants }: RoleIR, model: string) =>
  ir.actions
    .filter((a) => !a.custom && !a.merge && !a.split && !a.copy && a.on === model)
    .map((a) => a.name)
    .filter((a) => grants === "all" || grants.actions === "all" || grants.actions?.includes(a));

/** The kinds of which a role may change or delete everyone's records. */
const changes = (ir: SpecIR, auth: AuthIR, role: RoleIR): string[] =>
  ir.models
    .filter((model) => {
      const { write, delete: remove } = modelAccess(model, auth);
      return (
        [...write.roles, ...remove.roles].includes(role.name) || runs(ir, role, model.name).length
      );
    })
    .map((model) => model.name);

/** The kinds a role does not read everyone's of; `partly`: also those visitors read in part. */
const unread = (ir: SpecIR, auth: AuthIR, role: string, partly: boolean): string[] =>
  ir.models
    .filter((model) => {
      // One owned through another record is read with that one.
      const { public: open, roles, where } = readAccess(model, ir.models, auth);
      return !roles.includes(role) && !(open && !(partly && where));
    })
    .map((model) => model.name);

/**
 * What a role loses of the kinds it cannot see: changing, deleting, and their actions.
 * `first`: steps that go before every other. No action left is the key left out, which the grant
 * of nothing would write as `actions: none`, their own records' buttons included: so the role is
 * emptied and given the rest again.
 */
function without(
  ir: SpecIR,
  role: RoleIR,
  kinds: string[],
): { first: Steps; steps: Steps; back: string[] } {
  const { grants } = role;
  const first: Steps = [];
  const steps: Steps = [];
  const back: string[] = [];
  if (grants === "all") return { first, steps, back };
  const set = (what: "write" | "delete" | "actions", all: string[], gone: string[]) => {
    const had = grants[what];
    const lost = gone.filter((name) => had === "all" || had?.includes(name));
    if (!lost.length) return;
    const names = (had === "all" ? all : (had ?? [])).filter((name) => !lost.includes(name));
    if (what === "actions" && !names.length) {
      first.push({ op: "grant", args: { role: role.name, what: "none" } });
      for (const key of GRANT_KEYS) {
        const kept = grants[key];
        if (key !== "actions" && kept?.length)
          first.push({
            op: "grant",
            args: { role: role.name, what: key, names: kept === "all" ? ["all"] : kept },
          });
      }
    } else steps.push({ op: "grant", args: { role: role.name, what, names } });
    const verb = { write: "change", delete: "delete", actions: "run" }[what];
    back.push(`${verb} ${lost.join(", ")}`);
  };
  const models = ir.models.map((m) => m.name);
  set("write", models, kinds);
  set("delete", models, kinds);
  set(
    "actions",
    ir.actions.map((a) => a.name),
    kinds.flatMap((kind) => runs(ir, role, kind)),
  );
  return { first, steps, back };
}

/**
 * Whoever may change or delete everyone's records of a kind sees them, in a first build:
 * - a role someone is given (staff beside members) is granted the reading; a button alone is no
 *   reason to open them, so that is taken from it, and told;
 * - the default role is everyone who signs in: it gets back only the kinds the draft had let
 *   visitors read (`shown`), and of the others it changes and deletes only its own;
 * - and where anyone may sign up as a role that still changes everyone's, people join by
 *   invitation instead, until the owner says otherwise.
 * `answered`: the person said who sees whose records, so no reading is added; per role, what the
 * roles may do is left as they were told it (T3269). `sharing`: the question the draft asks of it.
 */
export function settledRoles(
  files: Files,
  shown: readonly string[],
  answered?: AccessChoice,
  sharing?: Assumption,
): {
  files: Files;
  assumptions: Assumption[];
  sharing?: Assumption | undefined;
  /** Sign-up was closed, so a public page's button may lead nowhere now. */
  closed?: true;
  refused?: string;
} {
  const { ir, auth } = read(files);
  const same = { files, assumptions: [], sharing };
  if (!ir || !auth || auth.signIn === "none") return same;
  const steps: Steps = [];
  const assumptions: Assumption[] = [];
  let asked = sharing;
  const sees = (role: RoleIR, kinds: string[]) => {
    if (role.grants === "all" || !kinds.length) return;
    // Every kind to change, those added later too: every kind to see. Never for the default role.
    const every =
      role.name !== auth.defaultRole && [role.grants.write, role.grants.delete].includes("all");
    const names = every ? ["all"] : [...(role.grants.read ?? []), ...kinds];
    steps.push({ op: "grant", args: { role: role.name, what: "read", names } });
    assumptions.push({
      part: "roles",
      question: `May ${role.name} see everyone's ${kinds.join(", ")} records?`,
      chosen: `Yes: ${role.name} may change or delete them, so they see them too.`,
      options: [
        `${role.name} may see, change and delete only their own ${kinds.join(", ")} records`,
      ],
    });
  };
  for (const role of auth.roles) {
    if (role.name === "admin" || role.grants === "all") continue;
    if (auth.defaultAccess !== "private" || answered === "roles") continue;
    const may = changes(ir, auth, role);
    if (role.name !== auth.defaultRole) {
      const { write, delete: remove } = role.grants;
      const granted = may.filter((kind) =>
        [write, remove].some((names) => names === "all" || names?.includes(kind)),
      );
      const blind = unread(ir, auth, role.name, true).filter((kind) => granted.includes(kind));
      if (answered === undefined) sees(role, blind);
      // What it still holds on records it does not see does nothing, and would begin to work with a
      // yes to seeing them (T7335).
      const still = unread(ir, auth, role.name, true).filter(
        (kind) => may.includes(kind) && !(answered === undefined && granted.includes(kind)),
      );
      const gone = without(ir, role, still);
      if (!gone.back.length) continue;
      steps.unshift(...gone.first);
      steps.push(...gone.steps);
      assumptions.push({
        part: "roles",
        question: `What may ${role.name} not do yet?`,
        chosen: `${role.name} may not ${listed(gone.back, "or")} for everyone, since they do not see those records. ${GIVEN_BACK}`,
        options: [],
      });
      continue;
    }
    const blind = unread(ir, auth, role.name, false).filter((kind) => may.includes(kind));
    const given = answered === undefined ? blind.filter((kind) => shown.includes(kind)) : [];
    const taken = blind.filter((kind) => !given.includes(kind));
    sees(role, given);
    const lost = without(ir, role, taken);
    if (!lost.back.length) continue;
    steps.unshift(...lost.first);
    steps.push(...lost.steps);
    // The answer that opens them says what comes back with it: what the draft had granted, no more.
    const only = `${role.name} may change and delete only their own ${taken.join(", ")} records`;
    const back = `and ${role.name} may ${lost.back.join(" and ")} for everyone`;
    if (asked)
      asked = {
        ...asked,
        chosen: `${asked.chosen} So ${only}. ${GIVEN_BACK}`,
        options: asked.options.map((o) => (o === SHARED_ANSWER ? `${o}, ${back}` : o)),
      };
    else
      assumptions.push({
        part: "roles",
        question: `May ${role.name} change everyone's ${taken.join(", ")} records?`,
        chosen: `No, since they do not see them: ${only}. ${GIVEN_BACK}`,
        options: [`${role.name} may see everyone's ${taken.join(", ")} records, ${back}`],
      });
  }
  let project: ProjectFiles = {
    spec: files["smithable.yml"] ?? "",
    auth: files["smithable.auth.yml"],
    content: files["smithable.content.yml"],
    ux: files["smithable.ux.yml"],
  };
  if (steps.length) {
    const settled = applyOperations(project, steps);
    if (!settled.ok) return { ...same, refused: settled.message };
    project = settled.files;
  }
  // Read again with that settled: only a role that still changes everyone's closes the sign-up.
  const now = read({ ...files, "smithable.auth.yml": project.auth ?? "" }).auth;
  const joining = now?.roles.find((r) => r.name === now.defaultRole);
  const power = now && joining && joining.name !== "admin" ? changes(ir, now, joining) : [];
  const closes = Boolean(now && power.length && anyoneJoins(now));
  if (closes && joining) {
    const invited = applyOperations(project, [
      ...(ir.pages.some((p) => p.pattern.kind === "users")
        ? []
        : [{ op: "addUsersPage", args: {} }]),
      { op: "setSignUp", args: { who: "invited" } },
    ]);
    if (!invited.ok) return { ...same, refused: invited.message };
    project = invited.files;
    assumptions.push({
      part: "signedIn",
      question: `Who may join as ${joining.name}?`,
      chosen: `Only people you invite, since ${joining.name} may change or delete everyone's ${power.join(", ")} records.`,
      options: [`Anyone who signs up may join as ${joining.name}`],
    });
  }
  if (!steps.length && !closes) return same;
  const { spec, auth: rules, content, ux } = project;
  return {
    files: {
      ...files,
      "smithable.yml": spec,
      ...(rules !== undefined ? { "smithable.auth.yml": rules } : {}),
      ...(content !== undefined ? { "smithable.content.yml": content } : {}),
      ...(ux !== undefined ? { "smithable.ux.yml": ux } : {}),
    },
    assumptions,
    sharing: asked,
    ...(closes ? { closed: true as const } : {}),
  };
}
