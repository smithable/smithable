// What a role of a first build needs to see to do its work, and who sees what is assigned (T7335).
// Two gaps a draft leaves without a word: a role adds records that need another it may not read, so
// its form has nothing to choose; and a record given to someone is not in that person's list, since
// it is its writer's own. `read` opens whole records, so nothing personal is opened by guessing:
// the role is asked about, and only the yes, in the very words offered here, grants it. A yes opens
// the seeing, and for a record given to someone the one button that finishes it. Nothing else a role
// holds may begin to work with it: a first build has taken that away before (`settledRoles` in the
// CLI), and where a role still holds something, no question is asked and no yes is taken.
import {
  type AuthIR,
  actionAccess,
  applyOperations,
  article,
  type FieldIR,
  humanize,
  listed,
  lowerLabel,
  type ModelIR,
  modelAccess,
  ownedThrough,
  type ProjectFiles,
  pageAccess,
  pageModels,
  type RoleIR,
  readAccess,
  type SpecIR,
  type StandardActionIR,
  shutReferences,
  titleField,
  USER_MODEL,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import type { Assumption } from "./draft.js";
import { anyoneJoins } from "./role-reading.js";

type Steps = Parameters<typeof applyOperations>[1];

interface App {
  ir: SpecIR;
  auth: AuthIR;
  /** A kind of record, and a field or a choice of it, in the words the app shows. */
  word: (model: ModelIR, field?: string) => string;
}

interface Offer {
  question: string;
  chosen: string;
  yes: string;
  operations: Steps;
}

const specOf = (files: ProjectFiles) =>
  validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  ).ir;
function appOf(files: ProjectFiles, ir = specOf(files)): App | undefined {
  if (!ir || !files.auth) return undefined;
  const { auth } = validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir);
  if (!auth || auth.signIn === "none" || auth.defaultAccess !== "private") return undefined;
  const { content } = validateContent(
    { path: "smithable.content.yml", text: files.content ?? "" },
    ir,
  );
  const word = (model: ModelIR, field?: string) => {
    const said = content?.models[model.name];
    const label = field ? said?.fields[field]?.label : said?.label;
    return lowerLabel(label ?? humanize(field ?? model.name));
  };
  return { ir, auth, word };
}

/** The roles between the administrators and nobody: those a grant changes anything for. */
const granted = ({ auth }: App) =>
  auth.roles.filter((r) => r.name !== "admin" && r.grants !== "all");
const grant = (role: string, what: string, names: string[]) => ({
  op: "grant",
  args: { role, what, names },
});
/** The step that adds names to a role's grant; none where it has them. */
function granting(role: RoleIR, what: "read" | "create" | "actions", names: string[]): Steps {
  const had = role.grants === "all" ? "all" : (role.grants[what] ?? []);
  return had === "all" || names.every((n) => had.includes(n))
    ? []
    : [grant(role.name, what, [...new Set([...had, ...names])])];
}
/** Whether anyone at all gets the role by signing up. */
const joins = ({ auth }: App, { name }: RoleIR) => name === auth.defaultRole && anyoneJoins(auth);
const mayAdd = ({ auth }: App, { name }: RoleIR, model: ModelIR) =>
  modelAccess(model, auth).create.roles.includes(name);

/** Whether a field holds one record of a kind, chosen by a person. */
const pointsAt = ({ type, byApp }: FieldIR, kind: string) =>
  !byApp && type.kind === "relation" && !type.many && type.model === kind;

/** What a record shows beside a name that is a short text; a list on it has rules of its own. */
const beside = (model: ModelIR): FieldIR[] =>
  model.fields.filter(
    ({ name, type }) =>
      !(type.kind === "relation" && type.many) &&
      !(name === titleField(model) && type.kind === "scalar" && type.name === "string"),
  );
const PLAIN = ["int", "decimal", "bool", "date", "datetime", "picture", "pictures"];
/**
 * Whether a role may see a kind of record whole without the owner being asked: a name, choices,
 * numbers, days and pictures. Told by the fields' types, never by what they are called: an address
 * has no type of its own, so any short text beside the name may be one.
 */
const harmless = (model: ModelIR): boolean =>
  beside(model).every(({ type }) =>
    type.kind === "scalar"
      ? PLAIN.includes(type.name)
      : type.kind === "choice" || (type.kind === "relation" && type.model !== USER_MODEL),
  );

/** Whether a role may change or delete everyone's records of a kind, or has a button for them. */
function holds({ ir, auth }: App, { name }: RoleIR, kind: ModelIR): boolean {
  const { write, delete: remove } = modelAccess(kind, auth);
  return (
    [...write.roles, ...remove.roles].includes(name) ||
    ir.actions.some(
      (a) =>
        (a.custom
          ? a.rows?.model === kind.name ||
            a.input.some(({ type }) => type.kind === "relation" && type.model === kind.name)
          : a.on === kind.name) && actionAccess(a, auth, ir.models).roles.includes(name),
    )
  );
}

/** Whether a role may add records of `added` that point at one of `kind`. */
type Adds = (added: ModelIR, kind: ModelIR) => boolean;
/** What a role may add to records once it sees them: it is no right on them, so it is said. */
const additions = ({ ir }: App, kinds: ModelIR[], adds: Adds, but?: ModelIR) =>
  kinds.flatMap((kind) =>
    ir.models
      .filter((m) => m !== but && m.fields.some((f) => pointsAt(f, kind.name)) && adds(m, kind))
      .map((added) => ({ added, kind })),
  );
const addition = ({ word }: App, { added, kind }: { added: ModelIR; kind: ModelIR }) =>
  `add ${article(word(added))} to any ${word(kind)}`;

/** The kinds a role cannot choose from, for a record of `model`. */
const shutKinds = ({ ir, auth }: App, role: RoleIR, model: ModelIR): ModelIR[] => [
  ...new Set(shutReferences(model, ir, auth, role.name).map(({ to }) => to)),
];

/** What a role must see to add a record of `model`, asked; whether or not it may add one now. */
function choosing(app: App, role: RoleIR, model: ModelIR, kinds: ModelIR[], adds: Adds): Offer {
  const { word } = app;
  const { name } = role;
  const one = article(word(model));
  const whole = kinds.map((kind) => {
    const fields = beside(kind).map((f) => word(kind, f.name));
    return `${seen(app, kind)}${fields.length ? `, with its ${listed(fields)}` : ""}`;
  });
  const more = additions(app, kinds, adds, model).map((a) => addition(app, a));
  return {
    question: `To add ${one}, ${name} chooses ${listed(kinds.map((k) => article(word(k))))}, and so sees ${listed(whole)}${more.length ? `, and may ${listed(more)}` : ""}. Is that fine?`,
    chosen: `Not until you say so: ${name} cannot add ${one} yet.`,
    yes: `Yes, ${name} sees them and may add ${one}${joins(app, role) ? `. Anyone who signs up is ${name}` : ""}`,
    operations: [
      ...granting(
        role,
        "read",
        kinds.map((k) => k.name),
      ),
      ...granting(role, "create", [model.name]),
    ],
  };
}
const seen = ({ word }: App, kind: ModelIR) => `every ${word(kind)} whole`;

const standard = (ir: SpecIR, model: ModelIR): StandardActionIR[] =>
  ir.actions.filter((a): a is StandardActionIR => !a.custom && a.on === model.name);

/** Where a value puts a choice: at the last of its stages, or before it. */
const stageOf = (model: ModelIR, value: ActionValue): "last" | "earlier" | undefined => {
  const type = model.fields.find((f) => f.name === value.field)?.type;
  if (type?.kind !== "choice" || !("value" in value)) return undefined;
  return value.value === type.values.at(-1) ? "last" : "earlier";
};
type ActionValue = StandardActionIR["set"][number];

/**
 * Whether a model has someone responsible: a person chosen for a record, who neither owns it nor
 * is put there by the app. One an action fills with whoever presses it has done something (approved
 * it), unless they take on what is still to be done: what nobody has, or a stage before the last.
 */
const assigned = (ir: SpecIR, model: ModelIR): boolean =>
  model.fields.some(
    (f) =>
      pointsAt(f, USER_MODEL) &&
      f.name !== model.ownedBy &&
      !standard(ir, model).some(
        (a) =>
          a.set.some((v) => v.field === f.name && "me" in v && v.me) &&
          a.when?.[f.name] !== "none" &&
          !a.set.some((v) => stageOf(model, v) === "earlier"),
      ),
  );

/** The action that brings a record to the last of its stages and does nothing else, in words. */
function finishing(
  { ir, word }: App,
  model: ModelIR,
): { action: string; words: string } | undefined {
  for (const { name, set, add, asksRequired, merge, split, copy } of standard(ir, model)) {
    const [value, ...more] = set;
    if (!value || more.length || add?.length || asksRequired?.length || merge || split || copy)
      continue;
    if (stageOf(model, value) !== "last" || !("value" in value)) continue;
    const stage = lowerLabel(humanize(String(value.value)));
    // "Done" may be its payment's: which one is said where there is more than one.
    const choices = model.fields.filter((f) => f.type.kind === "choice").length;
    return {
      action: name,
      words:
        choices > 1 ? `set its ${word(model, value.field)} to ${stage}` : `mark it as ${stage}`,
    };
  }
  return undefined;
}

/** The kinds that come along with the reading of one: those that belong to it, not read already. */
const along = ({ ir, auth }: App, role: string, kind: ModelIR): ModelIR[] =>
  ir.models.filter((m) => {
    const read = readAccess(m, ir.models, auth);
    const open = (read.public && !read.where) || read.roles.includes(role);
    return !open && ownedThrough(m, ir.models)?.name === kind.name;
  });

/** Whether a role that is not given everyone's records of a kind may see them all, asked. */
function seeing(app: App, role: RoleIR, model: ModelIR, adds: Adds): Offer | undefined {
  const { ir, auth, word } = app;
  const { name } = role;
  // Where anyone may sign up, those who join are its customers, and its own people do the work.
  if (joins(app, role) || !assigned(ir, model)) return undefined;
  const read = readAccess(model, ir.models, auth);
  if ((read.public && !read.where) || read.roles.includes(name)) return undefined;
  if (!ir.pages.some((p) => pageModels(p).includes(model.name) && roleOpens(p, auth, name)))
    return undefined;
  const belong = along(app, name, model);
  const opened = [model, ...belong];
  if (opened.some((kind) => holds(app, role, kind))) return undefined;
  const ends = role.actionsNone ? undefined : finishing(app, model);
  const may = [
    ...additions(app, opened, adds).map((a) => addition(app, a)),
    ...(ends ? [ends.words] : []),
  ];
  const own = [
    ...(mayAdd(app, role, model) ? ["those they added"] : []),
    ...(read.where ? ["those open to all"] : []),
  ];
  const every = `see every ${word(model)}`;
  return {
    question: belong.length
      ? `May ${name} ${every}, with ${listed(belong.map((m) => `every ${word(m)} of it`))}${may.length ? `, and ${listed(may)}` : ""}?`
      : `May ${name} ${listed([every, ...may])}?`,
    chosen: `${own.length ? `Only ${listed(own)}` : "No"}: ${article(word(model))} that is only assigned to them is not in their list.`,
    yes: "Yes, all of them",
    operations: [
      ...granting(role, "read", [model.name]),
      ...(ends ? granting(role, "actions", [ends.action]) : []),
    ],
  };
}
const roleOpens = (page: SpecIR["pages"][number], auth: AuthIR, role: string) =>
  pageAccess(page, auth).roles.includes(role);

const asked = ({ question, chosen, yes }: Offer): Assumption => ({
  part: "roles",
  question,
  chosen,
  options: [yes],
});

/**
 * A first build in which no role adds a record it can never save. Where all it has to choose from
 * is harmless, it is given the reading, and the presentation says so; else the adding waits for the
 * owner's yes. And who is given a record by name and would not see it is asked about. `answered`:
 * the person has said who sees whose records, so no reading is added and that is not asked again.
 * Never an app already made.
 */
export function settledChoosing(
  files: ProjectFiles,
  answered: boolean,
): { files: ProjectFiles; assumptions: Assumption[]; refused?: string } {
  const ir = specOf(files);
  const waiting: { name: string; kind: string }[] = [];
  let next = files;
  // Read again only when a step has changed it.
  let read = { files, app: appOf(files, ir) };
  const current = () => {
    if (read.files !== next) read = { files: next, app: appOf(next, ir) };
    return read.app;
  };
  const at = (name: string, kind: string) => {
    const app = current();
    const role = app?.auth.roles.find((r) => r.name === name);
    const model = app?.ir.models.find((m) => m.name === kind);
    return app && role && model ? { app, role, model } : undefined;
  };
  const first = current();
  const pairs = (first ? granted(first) : []).flatMap(({ name }) =>
    (first?.ir.models ?? []).map((m) => ({ name, kind: m.name })),
  );
  // Read again each time, and gone round until nothing changes: what one record's adding opened, or
  // lost, may be what another one needs. Each step adds a reading or takes an adding, so it ends.
  for (let before: ProjectFiles | undefined; before !== next; ) {
    before = next;
    for (const { name, kind } of pairs) {
      const now = at(name, kind);
      if (!now || now.role.grants === "all" || !mayAdd(now.app, now.role, now.model)) continue;
      const { app, role, model } = now;
      const shut = shutKinds(app, role, model);
      if (!shut.length) continue;
      const free =
        !answered && !joins(app, role) && shut.every((k) => harmless(k) && !holds(app, role, k));
      // What visitors may add too is not the role's to lose: validate says what it lacks.
      if (!free && modelAccess(model, app.auth).create.public) continue;
      const { create } = now.role.grants;
      const kept = (create === "all" ? app.ir.models.map((m) => m.name) : (create ?? [])).filter(
        (m) => m !== kind,
      );
      const result = applyOperations(
        next,
        free
          ? granting(
              role,
              "read",
              shut.map((k) => k.name),
            )
          : [grant(name, "create", kept)],
      );
      if (!result.ok) return { files, assumptions: [], refused: result.message };
      next = result.files;
      if (!free) waiting.push({ name, kind });
    }
  }
  // Written from the app as it ended. What waits for a yes of its own is counted as added: each
  // question holds whatever the others are answered.
  const soon =
    (app: App, role: RoleIR): Adds =>
    (added) =>
      mayAdd(app, role, added) ||
      waiting.some((w) => w.name === role.name && w.kind === added.name);
  const assumptions = waiting.flatMap(({ name, kind }): Assumption[] => {
    const now = at(name, kind);
    if (!now) return [];
    const { app, role, model } = now;
    const shut = shutKinds(app, role, model);
    const held = shut.filter((k) => holds(app, role, k)).map((k) => app.word(k));
    if (!held.length) return [asked(choosing(app, role, model, shut, soon(app, role)))];
    const one = article(app.word(model));
    return [
      {
        part: "roles",
        question: `May ${name} add ${one}?`,
        chosen: `Not yet: it needs ${listed(held.map((k) => article(k)))}, which ${name} may change but does not see. You settle that under Who can.`,
        options: [],
      },
    ];
  });
  const app = answered ? undefined : current();
  for (const role of app ? granted(app) : [])
    for (const model of app?.ir.models ?? []) {
      const offer = app && seeing(app, role, model, soon(app, role));
      if (offer) assumptions.push(asked(offer));
    }
  return { files: next, assumptions };
}

/**
 * The steps of a yes to one of them, said back whole, on the app as it is now. What a question names
 * is read from its own words, so that it still fits when another yes has opened part of it; but
 * everything the yes would open now must be among them, else it is a request like any other.
 */
export function offeredChoosing(files: ProjectFiles, request: string): Steps | undefined {
  // Most requests are none: the app is read only for one that could be.
  const app = request.includes("? Yes, ") ? appOf(files) : undefined;
  if (!app) return undefined;
  const named: Adds = (added, kind) => request.includes(addition(app, { added, kind }));
  const meant = granted(app).flatMap((role) =>
    app.ir.models.flatMap((model) => {
      const shut = shutKinds(app, role, model);
      const kinds = app.ir.models.filter(
        (k) =>
          !k.ownedBy &&
          model.fields.some((f) => f.required && pointsAt(f, k.name)) &&
          request.includes(seen(app, k)),
      );
      // In the order the record names them, as the question does.
      const at = (k: ModelIR) => model.fields.findIndex((f) => f.required && pointsAt(f, k.name));
      kinds.sort((a, b) => at(a) - at(b));
      const whole = (opened: ModelIR[], but?: ModelIR) =>
        additions(app, opened, (m) => mayAdd(app, role, m), but).every((a) =>
          named(a.added, a.kind),
        );
      const choose =
        kinds.length &&
        shut.every((k) => kinds.includes(k) && !holds(app, role, k)) &&
        whole(shut, model)
          ? [choosing(app, role, model, kinds, named)]
          : [];
      const see = whole([model, ...along(app, role.name, model)])
        ? [seeing(app, role, model, named)]
        : [];
      return [...choose, ...see].filter(
        (offer) => offer && request.trim() === `${offer.question} ${offer.yes}`,
      );
    }),
  );
  // Two kinds of the same name: which one was meant is not to be guessed.
  const steps = meant.length === 1 ? meant[0]?.operations : undefined;
  return steps?.length ? steps : undefined;
}
