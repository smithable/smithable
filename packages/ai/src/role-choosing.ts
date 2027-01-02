// What a role of a first build needs to see to do its work, and who sees what is assigned (T7335).
// Two gaps a draft leaves without a word: a role adds records that need another it may not read, so
// its form has nothing to choose; and a record given to someone is not in that person's list, since
// it is its writer's own. `read` opens whole records, so nothing personal is opened by guessing:
// the role is asked about, and only the yes, in the very words offered here, grants it.
import {
  type ActionValueIR,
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
  /** An action's button, as it reads. */
  button: (action: string) => string;
}

interface Offer {
  question: string;
  chosen: string;
  yes: string;
  operations: Steps;
}

function appOf(files: ProjectFiles): App | undefined {
  const { ir } = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  );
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
  const button = (action: string) => content?.actions[action]?.label ?? humanize(action);
  return { ir, auth, word, button };
}

/** The roles between the administrators and nobody: those a grant changes anything for. */
const granted = ({ auth }: App) =>
  auth.roles.filter((r) => r.name !== "admin" && r.grants !== "all");
const grant = (role: string, what: string, names: string[]) => ({
  op: "grant",
  args: { role, what, names },
});
/** A role's names of a grant with more of them; undefined where it has them all. */
function more({ grants }: RoleIR, what: "read" | "create" | "actions", names: string[]) {
  const had = grants === "all" ? "all" : (grants[what] ?? []);
  return had === "all" || names.every((n) => had.includes(n))
    ? undefined
    : [...new Set([...had, ...names])];
}
const granting = (role: RoleIR, what: "read" | "create" | "actions", names: string[]): Steps => {
  const all = more(role, what, names);
  return all ? [grant(role.name, what, all)] : [];
};
/** Whether anyone at all gets the role by signing up. */
const joins = ({ auth }: App, { name }: RoleIR) => name === auth.defaultRole && anyoneJoins(auth);

/**
 * What a record shows beside a plain name; a name that is an e-mail or a long text is shown too. A
 * list on it holds records with a rule of their own.
 */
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

const standard = (ir: SpecIR, model: ModelIR): StandardActionIR[] =>
  ir.actions.filter((a): a is StandardActionIR => !a.custom && a.on === model.name);

const IS_TIME = /^(NOW|TODAY)\(\)$/;
const written = (value: unknown) =>
  typeof value === "string" ? lowerLabel(humanize(value)) : String(value);
/** What values an action puts in a record, in words: two that differ never read the same. */
const puts = ({ word }: App, model: ModelIR, values: ActionValueIR[]): string[] =>
  values.map((v) => {
    const its = `its ${word(model, v.field)}`;
    if ("me" in v) return `puts who pressed it as ${its}`;
    if ("asked" in v) return `asks for ${its}`;
    if ("text" in v)
      return IS_TIME.test(v.text) ? `sets ${its} to the time` : `works out ${its} as ${v.text}`;
    return `sets ${its} to ${written(v.value)}`;
  });
/** The values of a record an action adds, in words that stand after "with". */
const filled = ({ word }: App, model: ModelIR, values: ActionValueIR[]): string[] =>
  values.map((v) => {
    const said =
      "me" in v
        ? "whoever presses it"
        : "asked" in v
          ? "asked for"
          : "text" in v
            ? IS_TIME.test(v.text)
              ? "the time"
              : v.text
            : String(v.value);
    return `${word(model, v.field)} “${said}”`;
  });
/** What an action's button does to a record, in words. */
const does = (app: App, model: ModelIR, action: StandardActionIR): string[] => [
  ...puts(app, model, action.set),
  ...(action.asksRequired ?? []).map((field) => `asks for its ${app.word(model, field)}`),
  ...(action.add ?? []).flatMap((a) => {
    const added = app.ir.models.find((m) => m.name === a.model);
    if (!added) return [];
    const values = filled(app, added, a.values);
    return [`adds ${article(app.word(added))}${values.length ? ` with ${listed(values)}` : ""}`];
  }),
];

/** The buttons written in code that take a record of a kind: picked rows, or one of its inputs. */
const coded = (ir: SpecIR, model: ModelIR): string[] =>
  ir.actions.flatMap((a) =>
    a.custom &&
    (a.rows?.model === model.name ||
      a.input.some(({ type }) => type.kind === "relation" && type.model === model.name))
      ? [a.name]
      : [],
  );

/** What a role holds on everyone's records of a kind and can use once it sees them, in words. */
interface Held {
  words: string[];
  /** A button that copies, merges or splits records, or is code: no question says all it does. */
  more: boolean;
}
function held(app: App, { name, grants }: RoleIR, model: ModelIR, it = "it", but?: string): Held {
  const { ir, auth, button } = app;
  const access = modelAccess(model, auth);
  const buttons = standard(ir, model).filter(
    (a) => a.name !== but && actionAccess(a, auth, ir.models).roles.includes(name),
  );
  return {
    words: [
      ...(access.write.roles.includes(name) ? [`change ${it}`] : []),
      ...(access.delete.roles.includes(name) ? [`delete ${it}`] : []),
      ...buttons.map((a) => `use "${button(a.name)}" on ${it} (${listed(does(app, model, a))})`),
    ],
    more:
      buttons.some((a) => a.copy || a.merge || a.split) ||
      coded(ir, model).some(
        (a) => grants === "all" || grants.actions === "all" || grants.actions?.includes(a),
      ),
  };
}
const holds = ({ words, more }: Held) => more || words.length > 0;
/** More than three things beside the seeing is too much for one yes: it then opens the seeing alone. */
const tooMuch = ({ words, more }: Held) => more || words.length > 3;
/** The steps that leave a role none of that on these kinds: what it may do to its own stays. */
function seeingOnly({ ir }: App, { name, grants }: RoleIR, kinds: ModelIR[]): Steps {
  if (grants === "all" || !kinds.length) return [];
  const models = kinds.map((k) => k.name);
  const buttons = kinds.flatMap((k) => [...standard(ir, k).map((a) => a.name), ...coded(ir, k)]);
  const without = (
    what: "write" | "delete" | "actions",
    every: string[],
    gone: string[],
  ): Steps => {
    const had = grants[what];
    const names = had === "all" ? every : (had ?? []);
    const kept = names.filter((n) => !gone.includes(n));
    return kept.length === names.length
      ? []
      : [{ op: "grant", args: { role: name, what, names: kept } }];
  };
  const all = ir.models.map((m) => m.name);
  return [
    ...without("write", all, models),
    ...without("delete", all, models),
    ...without(
      "actions",
      ir.actions.map((a) => a.name),
      buttons,
    ),
  ];
}

/** What a role must see to add a record of `model`, asked; whether or not it may add one now. */
function choosing(
  app: App,
  role: RoleIR,
  model: ModelIR,
  kinds = [...new Set(shutReferences(model, app.ir, app.auth, role.name).map(({ to }) => to))],
): (Offer & { free: boolean }) | undefined {
  const { word } = app;
  if (!kinds.length) return undefined;
  const { name } = role;
  const one = article(word(model));
  const whole = kinds.map((kind) => {
    const fields = beside(kind).map((f) => word(kind, f.name));
    const then = held(app, role, kind);
    const may = tooMuch(then) ? ", and only sees it" : `, and may ${listed(then.words)}`;
    return `every ${word(kind)} whole${fields.length ? `, with its ${listed(fields)}` : ""}${holds(then) ? may : ""}`;
  });
  return {
    question: `To add ${one}, ${name} chooses ${listed(kinds.map((k) => article(word(k))))}, and so sees ${listed(whole)}. Is that fine?`,
    chosen: `Not until you say so: ${name} cannot add ${one} yet.`,
    yes: `Yes, ${name} sees them and may add ${one}${joins(app, role) ? `. Anyone who signs up is ${name}` : ""}`,
    operations: [
      ...granting(
        role,
        "read",
        kinds.map((k) => k.name),
      ),
      ...granting(role, "create", [model.name]),
      ...seeingOnly(
        app,
        role,
        kinds.filter((k) => tooMuch(held(app, role, k))),
      ),
    ],
    free: kinds.every((k) => harmless(k) && !holds(held(app, role, k))) && !joins(app, role),
  };
}

/** The choice a value is of, where an action puts one: whether it is the last of its stages. */
const stageOf = (model: ModelIR, value: ActionValueIR): "last" | "earlier" | undefined => {
  const type = model.fields.find((f) => f.name === value.field)?.type;
  if (type?.kind !== "choice" || !("value" in value)) return undefined;
  return value.value === type.values.at(-1) ? "last" : "earlier";
};

/**
 * Whether a model has someone responsible: a person chosen for a record, who neither owns it nor
 * is put there by the app. One an action fills with whoever presses it has done something (approved
 * it), unless they take on what is still to be done: what nobody has, or a stage before the last.
 */
const assigned = (ir: SpecIR, model: ModelIR): boolean =>
  model.fields.some(
    (f) =>
      f.type.kind === "relation" &&
      f.type.model === USER_MODEL &&
      !f.type.many &&
      !f.byApp &&
      f.name !== model.ownedBy &&
      !standard(ir, model).some(
        (a) =>
          a.set.some((v) => v.field === f.name && "me" in v && v.me) &&
          a.when?.[f.name] !== "none" &&
          !a.set.some((v) => stageOf(model, v) === "earlier"),
      ),
  );

/**
 * The action that brings a record to the last of its stages, in words. Only one that does no more
 * than is said: beside the stage it may put the time, or whoever presses it. Which stage is said
 * where the record has more choices than one: "done" may be its payment's.
 */
function finishing(app: App, model: ModelIR): { action: string; words: string } | undefined {
  for (const { name, set, add, asksRequired, merge, split, copy } of standard(app.ir, model)) {
    if (merge || split || copy || add?.length || asksRequired?.length) continue;
    const beside = set.filter((v) => "me" in v || ("text" in v && IS_TIME.test(v.text)));
    const [value, ...more] = set.filter((v) => !beside.includes(v));
    if (!value || more.length || !("value" in value)) continue;
    if (stageOf(model, value) !== "last") continue;
    const one = model.fields.filter((f) => f.type.kind === "choice").length === 1;
    const sets = puts(app, model, one ? beside : [value, ...beside]);
    const also = sets.length ? ` (${listed(sets)})` : "";
    return { action: name, words: `mark it as ${written(value.value)}${also}` };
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
function seeing(app: App, role: RoleIR, model: ModelIR): Offer | undefined {
  const { ir, auth, word } = app;
  const { name } = role;
  // Where anyone may sign up, those who join are its customers, and its own people do the work.
  if (joins(app, role) || !assigned(ir, model)) return undefined;
  const read = readAccess(model, ir.models, auth);
  if ((read.public && !read.where) || read.roles.includes(name)) return undefined;
  if (!ir.pages.some((p) => pageModels(p).includes(model.name) && roleOpens(p, auth, name)))
    return undefined;
  const ends = role.actionsNone ? undefined : finishing(app, model);
  const adds = modelAccess(model, auth).create.roles.includes(name);
  const belong = along(app, name, model);
  const more = belong.map((m) => `every ${word(m)} of it`);
  const all = [
    held(app, role, model, "it", ends?.action),
    ...belong.map((m) => held(app, role, m, `every ${word(m)} of it`)),
    { words: ends ? [ends.words] : [], more: false },
  ];
  const then = { words: all.flatMap((h) => h.words), more: all.some((h) => h.more) };
  const only = tooMuch(then);
  // A record of its own on everyone's: said whatever the count, since it is no button to take away.
  const adding = ir.models.filter(
    (m) =>
      m.name !== model.name &&
      modelAccess(m, auth).create.roles.includes(name) &&
      m.fields.some(
        ({ type, byApp }) =>
          type.kind === "relation" && !type.many && !byApp && type.model === model.name,
      ),
  );
  const may = [
    ...(only ? ["only see it"] : then.words.slice(0, ends ? -1 : undefined)),
    ...adding.map((m) => `add ${article(word(m))} to it`),
    ...(only || !ends ? [] : [ends.words]),
  ];
  const own = [...(adds ? ["those they added"] : []), ...(read.where ? ["those open to all"] : [])];
  return {
    question: more.length
      ? `May ${name} see every ${word(model)}, with ${listed(more)}${may.length ? `, and ${listed(may)}` : ""}?`
      : `May ${name} ${listed([`see every ${word(model)}`, ...may])}?`,
    chosen: `${own.length ? `Only ${listed(own)}` : "No"}: ${article(word(model))} that is only assigned to them is not in their list.`,
    yes: "Yes, all of them",
    operations: [
      ...granting(role, "read", [model.name]),
      ...(only
        ? seeingOnly(app, role, [model, ...belong])
        : ends
          ? granting(role, "actions", [ends.action])
          : []),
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
 * is harmless, it is given the reading; else the adding waits for the owner's yes. And who is given
 * a record by name and would not see it is asked about. `answered`: the person has said who sees
 * whose records, so no reading is added and that is not asked again. Never an app already made.
 */
export function settledChoosing(
  files: ProjectFiles,
  answered: boolean,
): { files: ProjectFiles; assumptions: Assumption[]; refused?: string } {
  const waiting: { name: string; kind: string }[] = [];
  let next = files;
  const first = appOf(files);
  const pairs = (first ? granted(first) : []).flatMap(({ name }) =>
    (first?.ir.models ?? []).map((m) => ({ name, kind: m.name })),
  );
  // Read again each time, and gone round until nothing changes: what one record's adding opened, or
  // lost, may be what another one needs. Each step adds a reading or takes an adding, so it ends.
  for (let before: ProjectFiles | undefined; before !== next; ) {
    before = next;
    for (const { name, kind } of pairs) {
      const app = appOf(next);
      const role = app?.auth.roles.find((r) => r.name === name);
      const model = app?.ir.models.find((m) => m.name === kind);
      if (!app || !role || !model || role.grants === "all") continue;
      const adding = modelAccess(model, app.auth).create;
      if (!adding.roles.includes(name)) continue;
      const offer = choosing(app, role, model);
      if (!offer) continue;
      const free = offer.free && !answered;
      // What visitors may add too is not the role's to lose: validate says what it lacks.
      if (!free && adding.public) continue;
      const { create } = role.grants;
      const kept = (create === "all" ? app.ir.models.map((m) => m.name) : (create ?? [])).filter(
        (m) => m !== kind,
      );
      const result = applyOperations(next, free ? offer.operations : [grant(name, "create", kept)]);
      if (!result.ok) return { files, assumptions: [], refused: result.message };
      next = result.files;
      if (!free) waiting.push({ name, kind });
    }
  }
  // Asked of the app as it ended: a reading given on the way is no longer what the question is about.
  const app = appOf(next);
  const offers: (Offer | undefined)[] = waiting.map(({ name, kind }) => {
    const role = app?.auth.roles.find((r) => r.name === name);
    const model = app?.ir.models.find((m) => m.name === kind);
    return app && role && model ? choosing(app, role, model) : undefined;
  });
  for (const role of app && !answered ? granted(app) : [])
    for (const model of app?.ir.models ?? []) offers.push(app && seeing(app, role, model));
  return { files: next, assumptions: offers.flatMap((offer) => (offer ? [asked(offer)] : [])) };
}

/**
 * The adding of a record a role may not add yet, asked of every set of kinds that names all it
 * still lacks: another yes may have opened some of them since the question was written, and one
 * that names more than it opens is still told whole.
 */
function choosings(app: App, role: RoleIR, model: ModelIR): (Offer | undefined)[] {
  if (modelAccess(model, app.auth).create.roles.includes(role.name))
    return [choosing(app, role, model)];
  const shut = new Set(shutReferences(model, app.ir, app.auth, role.name).map(({ to }) => to));
  const needed = app.ir.models.filter(
    (m) =>
      !m.ownedBy &&
      model.fields.some(
        (f) =>
          f.required &&
          !f.byApp &&
          f.type.kind === "relation" &&
          !f.type.many &&
          f.type.model === m.name,
      ),
  );
  // In the order the record names them, as the question does; a record needs a few kinds at most.
  const order = [
    ...new Set(
      model.fields.flatMap((f) =>
        needed.filter((m) => f.type.kind === "relation" && f.type.model === m.name),
      ),
    ),
  ].slice(0, 6);
  const sets = order.reduce<ModelIR[][]>(
    (all, kind) => [...(shut.has(kind) ? [] : all), ...all.map((set) => [...set, kind])],
    [[]],
  );
  return sets.map((kinds) => choosing(app, role, model, kinds));
}

/** The steps of a yes to one of them, said back whole, on the app as it is now. */
export function offeredChoosing(files: ProjectFiles, request: string): Steps | undefined {
  // Most requests are none: the app is read only for one that could be.
  const app = request.includes("? Yes, ") ? appOf(files) : undefined;
  if (!app) return undefined;
  const meant = granted(app)
    .flatMap((role) =>
      app.ir.models.flatMap((m) => [...choosings(app, role, m), seeing(app, role, m)]),
    )
    .filter((offer) => offer && request.trim() === `${offer.question} ${offer.yes}`);
  // Two kinds of the same name: which one was meant is not to be guessed.
  return meant.length === 1 ? meant[0]?.operations : undefined;
}
