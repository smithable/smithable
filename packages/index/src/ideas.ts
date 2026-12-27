// Ideas for an app: a prepared change it could do without, found by rule and tried in memory before
// it is offered. A rule reads the spec's shape (types, references, pages, access), never what a
// record or a field is called: a name is only repeated to the person. A note (core's advice.ts)
// says that something is half done; an idea is something new.
import {
  type ActionIR,
  type AuthIR,
  applyOperations,
  type Condition,
  type ContentIR,
  camel,
  type DashboardItem,
  DUE_WITHIN,
  emptyContent,
  type FieldIR,
  type ModelIR,
  modelAccess,
  type PageIR,
  type ProjectFiles,
  pascal,
  plural,
  type SpecIR,
  titleField,
  USER_MODEL,
} from "@smithable/core";
import { wordsFor } from "./summary.js";

/** Every idea by rule, in the order they are offered. */
export const IDEAS = [
  "calendar",
  "due",
  "monday-mail",
  "chart",
  "copy",
  "trash",
  "saved",
  "window",
] as const;
export type IdeaId = (typeof IDEAS)[number];

export interface IdeaStep {
  op: string;
  args: Record<string, unknown>;
}

export interface Idea {
  id: IdeaId;
  /** What it is, to go after "I have an idea for this app:". */
  offer: string;
  /** What it adds, in one sentence. */
  what: string;
  /** What in the app made Smith think of it, in one sentence. */
  why: string;
  /** Asked before it is added, when it needs one thing said; its answers come from the spec. */
  question?: string;
  /** What adding it does: one change of these steps, one per answer when it asks. */
  choices: IdeaChoice[];
  /** What the change does to this app, as Changes will say it. */
  changes: string[];
}

export interface IdeaChoice {
  /** The answer, when the idea asks. */
  label?: string;
  steps: IdeaStep[];
}

/** An idea as its rule makes it, before it is tried. */
type Draft = Omit<Idea, "id" | "changes">;

interface App {
  ir: SpecIR;
  auth: AuthIR;
  words: ReturnType<typeof wordsFor>;
  models: ModelIR[];
}

/** More answers than this are no quick question. */
const MOST_ANSWERS = 8;

const lists = (app: App, model: ModelIR) =>
  app.ir.pages.filter((p) => p.pattern.kind === "crud" && p.pattern.model === model.name);
const dashboards = (app: App) =>
  app.ir.pages.flatMap((p) =>
    p.pattern.kind === "dashboard" ? [{ page: p, items: p.pattern.items }] : [],
  );
const isScalar = (f: FieldIR, ...names: string[]) =>
  f.type.kind === "scalar" && names.includes(f.type.name);
/** A field a person fills in, and that is stored. */
const filled = (f: FieldIR) => !f.formula && !f.byApp && !f.sequence;
const dates = (m: ModelIR) => m.fields.filter((f) => isScalar(f, "date", "datetime") && filled(f));
/** The one date people give a record, when there is exactly one: two would need a question. */
const theDate = (m: ModelIR) => (dates(m).length === 1 ? dates(m)[0] : undefined);
/** The same, when it is a plan: one that is filled in with today or now says when something was. */
const planned = (m: ModelIR) => {
  const date = theDate(m);
  return date?.defaultFormula ? undefined : date;
};
const hasPicture = (m: ModelIR) =>
  m.fields.some((f) => isScalar(f, "picture", "pictures") && filled(f));
/** The references to `model` from other kinds of record, or from its own. */
const pointing = (app: App, model: ModelIR) =>
  app.models.flatMap((from) =>
    from.fields.flatMap((field) =>
      field.type.kind === "relation" && !field.type.many && field.type.model === model.name
        ? [{ from, field }]
        : [],
    ),
  );

/** `wanted`, or the same with a number when the app has it already. */
function free(wanted: string, taken: string[]): string {
  let name = wanted;
  for (let n = 2; taken.includes(name); n++) name = `${wanted}${n}`;
  return name;
}

/** The first of the app's kinds of record that the rule has an idea for. */
function firstOf(app: App, rule: (model: ModelIR) => Draft | undefined): Draft | undefined {
  for (const model of app.models) {
    const draft = rule(model);
    if (draft) return draft;
  }
  return undefined;
}

const RULES: Record<IdeaId, (app: App) => Draft | undefined> = {
  calendar: (app) =>
    firstOf(app, (model) => {
      const date = planned(model);
      if (!date || !lists(app, model).length) return undefined;
      // An article's date is when it was written.
      const shown = (p: PageIR) =>
        (p.pattern.kind === "calendar" || p.pattern.kind === "articles") &&
        p.pattern.model === model.name;
      if (app.ir.pages.some(shown)) return undefined;
      const many = app.words.many(model);
      const page = free(
        `${camel(plural(model.name))}Calendar`,
        app.ir.pages.map((p) => p.id),
      );
      return {
        offer: `a calendar of the ${many}`,
        what: `A page that shows the ${many} in a week or a month.`,
        why: `Each of the ${many} has a date (${app.words.fieldLabel(model, date)}), and they are only shown as a list.`,
        choices: [{ steps: [{ op: "addCalendarPage", args: { page, model: model.name } }] }],
      };
    }),

  due: (app) => {
    const [board] = dashboards(app);
    if (!board || dashboards(app).some((d) => d.items.some((i) => i.kind === "list" && i.when)))
      return undefined;
    return firstOf(app, (model) => {
      const date = planned(model);
      if (!date) return undefined;
      const states = model.fields.filter(
        (f) => f.type.kind === "choice" || (isScalar(f, "bool") && !f.formula),
      );
      const many = app.words.many(model);
      const tile = free(
        `${camel(plural(model.name))}Due`,
        board.items.map((i) => i.name),
      );
      const list = (where: Condition) => ({
        op: "addTile",
        args: {
          page: board.page.id,
          tile,
          measure: "list",
          of: model.name,
          when: date.name,
          where,
        },
      });
      const choices = states.flatMap((f) => {
        const name = app.words.fieldLabel(model, f);
        // Which of a field's values means finished cannot be read from its name: it is asked.
        if (f.type.kind !== "choice")
          return [true, false].map((done) => ({
            label: `${name}: ${done ? "yes" : "no"}`,
            steps: [list({ [f.name]: !done })],
          }));
        const { values } = f.type;
        return values.length < 2
          ? []
          : values.map((v) => ({
              label: `${name}: ${app.words.choice(model, f, v)}`,
              steps: [list({ [f.name]: values.filter((other) => other !== v) })],
            }));
      });
      if (!choices.length || choices.length > MOST_ANSWERS) return undefined;
      return {
        offer: `a list of the ${many} that are due`,
        what: `A list on the dashboard of the ${many} whose date is near or past, the oldest first.`,
        why: `Each of the ${many} has a date and says how far it has come, and nothing shows what is waiting.`,
        question: `When is one of the ${many} finished?`,
        choices,
      };
    });
  },

  "monday-mail": (app) => {
    if (app.auth.signIn === "none") return undefined;
    if (app.ir.timers.some((t) => t.schedule.kind !== "record")) return undefined;
    const due = dashboards(app)
      .flatMap((d) => d.items)
      .find((i): i is DashboardItem & { when: string } => i.kind === "list" && !!i.when);
    const model = due && app.models.find((m) => m.name === due.model);
    if (!due || !model || due.query) return undefined;
    const many = app.words.many(model);
    const timer = free(
      "mondayList",
      app.ir.timers.map((t) => t.name),
    );
    const outgoing = free(
      "mondayMail",
      app.ir.outgoing.map((o) => o.name),
    );
    const { amount, unit } = due.within ?? DUE_WITHIN;
    const title = titleField(model);
    return {
      offer: "a mail every Monday with what is due",
      what: `Every Monday at 08:00 the app's administrators get a mail with the ${many} that are due.`,
      why: `The dashboard has a list of the ${many} that are due, and nobody is told when they do not open it.`,
      choices: [
        {
          steps: [
            { op: "addTimer", args: { name: timer, every: "monday", at: "08:00" } },
            {
              op: "addOutgoing",
              args: {
                outgoing,
                when: timer,
                to: "mail",
                // The role that is always there and does everything, whatever the app's others are.
                recipient: app.auth.roles[0]?.name ?? "admin",
                list: model.name,
                date: due.when,
                within: `${amount} ${unit}${amount === 1 ? "" : "s"}`,
                columns: [...(title && title !== due.when ? [title] : []), due.when],
                ...(due.where ? { where: due.where } : {}),
              },
            },
          ],
        },
      ],
    };
  },

  chart: (app) => {
    const [board] = dashboards(app);
    if (!board || dashboards(app).some((d) => d.items.some((i) => i.kind === "chart")))
      return undefined;
    return firstOf(app, (model) => {
      const date = theDate(model);
      const stored = model.fields.filter((f) => !f.formula && !f.sequence);
      const number =
        stored.find((f) => isScalar(f, "money")) ??
        stored.find((f) => isScalar(f, "decimal")) ??
        stored.find((f) => isScalar(f, "int"));
      if (!date || !number) return undefined;
      const name = app.words.fieldLabel(model, number);
      const many = app.words.many(model);
      const tile = free(
        camel(`${number.name} by month`),
        board.items.map((i) => i.name),
      );
      return {
        offer: `a chart of the ${name} by month`,
        what: `A chart on the dashboard that adds up the ${name} of the ${many}, month by month.`,
        why: `Each of the ${many} has a number and a date, and the dashboard has no chart.`,
        choices: [
          {
            steps: [
              {
                op: "addTile",
                args: {
                  page: board.page.id,
                  tile,
                  measure: "sum",
                  of: `${model.name}.${number.name}`,
                  by: date.name,
                },
              },
            ],
          },
        ],
      };
    });
  },

  copy: (app) =>
    firstOf(app, (model) => {
      if (!lists(app, model).length) return undefined;
      const copies = (a: ActionIR) => !a.custom && a.on === model.name && !!a.copy;
      if (app.ir.actions.some(copies)) return undefined;
      // Its lines: records that say how many or how much, cannot be without it, have no page of
      // their own and that nothing else points to. A customer's orders are not a part of the
      // customer, and what was written in a case is not a part of the next one.
      const lines = model.fields.filter((f) => {
        const { type } = f;
        if (type.kind !== "relation" || !type.many || type.model === model.name) return false;
        const line = app.models.find((m) => m.name === type.model);
        return (
          !!line &&
          line.fields.some((n) => isScalar(n, "int", "decimal", "money") && filled(n)) &&
          !lists(app, line).length &&
          !pointing(app, line).length &&
          pointing(app, model).some((p) => p.from === line && p.field.required)
        );
      });
      const [first] = lines;
      if (!first) return undefined;
      const one = app.words.one(model);
      const action = free(
        `copy${pascal(model.name)}`,
        app.ir.actions.map((a) => a.name),
      );
      // A value only one record may have is asked for: the copy cannot take it along.
      const asked = model.fields.filter((f) => f.unique && filled(f)).map((f) => [f.name, ""]);
      return {
        offer: `a button that copies a ${one}`.replace(/ a ([aeiou])/i, " an $1"),
        what: `A Copy button on each ${one}, which makes a new one with the same ${app.words.fieldLabel(model, first)}.`,
        why: `Each ${one} has its own ${app.words.fieldLabel(model, first)}, which are entered again for every new one.`,
        choices: [
          {
            steps: [
              {
                op: "addAction",
                args: {
                  action,
                  on: model.name,
                  copy: Object.fromEntries(asked),
                  with: lines.map((f) => f.name),
                },
              },
            ],
          },
        ],
      };
    }),

  trash: (app) =>
    firstOf(app, (model) => {
      if (model.trash || !pointing(app, model).some((p) => p.from !== model)) return undefined;
      const { roles, owner } = modelAccess(model, app.auth).delete;
      if (!roles.length && !owner) return undefined;
      // What cannot be without it goes to the trash with it, or it could not go there itself.
      const together = [model];
      for (const of of together)
        for (const { from, field } of pointing(app, of))
          if (field.required && !from.trash && !together.includes(from)) together.push(from);
      const many = app.words.many(model);
      const others = together.slice(1).map(app.words.many);
      return {
        offer: `a trash for the ${many}`,
        what: `Deleted ${many} stay in a trash for thirty days and can be brought back${others.length ? `, with their ${others.join(" and ")}` : ""}.`,
        why: `Other records point to the ${many}, and one deleted by mistake is gone at once.`,
        choices: [
          {
            steps: together.map((m) => ({ op: "setTrash", args: { model: m.name, trash: true } })),
          },
        ],
      };
    }),

  saved: (app) =>
    firstOf(app, (model) => {
      if (app.auth.signIn === "none" || !hasPicture(model)) return undefined;
      const pages = lists(app, model);
      if (pages.some((p) => p.favorites)) return undefined;
      const access = modelAccess(model, app.auth);
      // People who read them and do not keep them: visitors, or a role that may not change them.
      const readers =
        access.read.public || access.read.roles.some((r) => !access.write.roles.includes(r));
      const page = pages.find((p: PageIR) => !p.mine);
      if (!page || !readers) return undefined;
      const many = app.words.many(model);
      return {
        offer: `hearts on the ${many}`,
        what: `A heart on each of the ${many}, and a view of the ones a person has saved.`,
        why: `People look through the ${many} and their pictures, and cannot keep the ones they like.`,
        choices: [{ steps: [{ op: "setFavorites", args: { page: page.id } }] }],
      };
    }),

  window: (app) =>
    firstOf(app, (model) => {
      if (model.window || !hasPicture(model)) return undefined;
      const access = modelAccess(model, app.auth);
      if (!access.read.public || access.create.public) return undefined;
      const many = app.words.many(model);
      return {
        offer: `a time for the ${many} to appear and to go`,
        what: `Each of the ${many} can have a time when it appears and a time when it goes. Without one it is shown as today.`,
        why: `Visitors see the ${many} as soon as they are added, and until somebody takes them away.`,
        choices: [{ steps: [{ op: "setWindow", args: { model: model.name, window: true } }] }],
      };
    }),
};

/**
 * The ideas that fit an app now, among `wanted`, in order. Each is tried on the files in memory
 * when its turn comes, so what is offered can be added: take the first, and no more are tried.
 */
export function* ideas(
  files: ProjectFiles,
  ir: SpecIR,
  auth: AuthIR,
  content: ContentIR = emptyContent(),
  wanted: readonly IdeaId[] = IDEAS,
): Generator<Idea, void> {
  const app: App = {
    ir,
    auth,
    words: wordsFor(ir, content),
    models: ir.models.filter((m) => m.name !== USER_MODEL),
  };
  for (const id of IDEAS) {
    const draft = wanted.includes(id) ? RULES[id](app) : undefined;
    // The answers differ in a value only, so the first stands for them.
    const steps = draft?.choices[0]?.steps;
    if (!draft || !steps) continue;
    const tried = applyOperations(files, steps);
    if (tried.ok && !tried.destructive)
      yield { id, ...draft, changes: tried.description.split("; ") };
  }
}
