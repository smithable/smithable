import {
  type AuthIR,
  apiOffers,
  article,
  type CapacityIR,
  type ContentIR,
  capitalize,
  emptyContent,
  type FieldIR,
  type GrantNames,
  hoursText,
  humanize,
  incomingText,
  type LandingSection,
  listed,
  lowerLabel,
  type ModelIR,
  outgoingText,
  type PageIR,
  type PatternKind,
  type PatternOf,
  pageAccess,
  pageModel,
  partSections,
  paymentText,
  type RoleIR,
  type Said,
  type SpecIR,
  type SpecPlugin,
  type StandardActionIR,
  several,
  timerText,
  USER_MODEL,
  type UxIR,
  uniqueScope,
  type Voice,
} from "@smithable/core";
import { formulaInWords } from "./formula-words.js";

/** One part of the plain-language summary, e.g. a model or the pages. */
export interface SummarySection {
  /** The concept it describes, e.g. "model:Customer", for linking to it. */
  concept: string;
  title: string;
  sentences: string[];
  /** A model's list of fields, item by item ("a phone (a phone number)"), and their fields. */
  fields?: { field: string; label: string; text: string }[];
}

/** What a field holds, where its name does not say it; plain text needs no note. */
export const KINDS: Record<string, string> = {
  markdown: "formatted text",
  picture: "picture",
  pictures: "pictures",
  file: "a document",
  files: "documents",
  sound: "a sound",
  int: "a whole number",
  decimal: "a number",
  money: "an amount",
  bool: "yes or no",
  date: "a date",
  datetime: "a date and time",
  email: "an email address",
  phone: "a phone number",
  url: "a web address",
};

/** The fields every record has, as a list's search, filters and sort say them. */
const AUTOMATIC: Record<string, string> = {
  createdAt: "date added",
  updatedAt: "last change",
  owner: "owner",
};

/**
 * The spec in plain language for the Builder (ARCHITECTURE §10.1): what the app stores, who
 * may do what, its pages and sign-in. Deterministic and free: no AI involved.
 */
/** How the assistant answers, in the summary's words (docs/design/ask-defaults.md §2). */
const VOICE_WORDS: Record<Voice, string> = {
  plain: "It answers plainly.",
  friendly: "It answers in a friendly voice.",
  formal: "It answers formally.",
};

export function summarize(
  ir: SpecIR,
  auth?: AuthIR,
  content: ContentIR = emptyContent(),
  plugins: readonly SpecPlugin[] = [],
  /** smithable.ux.yml, for the assistant's voice and a record's conversations; plain without it. */
  ux?: Pick<UxIR, "assistant"> & Partial<Pick<UxIR, "pages">>,
): SummarySection[] {
  const {
    pluralLabel,
    one,
    many,
    fieldLabel,
    thing,
    shown: labelOf,
    named,
    choice,
    modelNamed,
    words,
    item,
    condition,
    said,
  } = wordsFor(ir, content, auth);

  const sections: SummarySection[] = [];
  // The app's languages (docs/design/languages.md §2): its own, and the others people choose.
  const language = (code: string) =>
    new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  const languages = content.languages?.length
    ? `The app is in ${language(content.language)}, and in ${listed(content.languages.map(language))} for those who choose ${content.languages.length > 1 ? "them" : "it"}.`
    : undefined;
  if (ir.app.description || languages) {
    sections.push({
      concept: "app",
      title: ir.app.name,
      sentences: [
        ...(ir.app.description ? [ir.app.description] : []),
        ...(languages ? [languages] : []),
      ],
    });
  }

  // The pages first: they are the app as people see it.
  if (ir.pages.length) {
    // The home page first, then the others in the spec's order.
    const ordered = [...ir.pages].sort((a, b) => Number(b.route === "/") - Number(a.route === "/"));
    const pages = ordered.map((p) => {
      const crud = pageModel(p);
      const model = crud === undefined ? undefined : modelNamed(crud);
      const title = pageTitle(ir, content, p.id);
      const labels = (names: string[] | undefined) =>
        (names ?? []).map((name) => {
          const field = model?.fields.find((f) => f.name === name);
          if (model && field) return thing(model, field);
          // "session.startsAt" is the session's start, under the names both have.
          return AUTOMATIC[name] ?? named(model?.name ?? "", name.split("."));
        });
      const searched = labels(p.search);
      const filtered = labels(p.filters);
      const sorted = labels(p.sortable);
      // A page only some roles open may list records visitors still see elsewhere: say where.
      const opens = auth ? pageAccess(p, auth).roles : [];
      const narrowed = auth !== undefined && opens.length < auth.roles.length;
      const shown =
        model && narrowed && auth?.public.read.includes(model.name)
          ? ir.pages.filter(
              (o) =>
                o.pattern.kind === "landing" &&
                auth.public.pages.includes(o.id) &&
                o.pattern.sections.some((x) => x.model === model.name),
            )
          : [];
      const notes = [
        model ? `a list of ${many(model)}` : "",
        p.pattern.kind === "landing"
          ? `${p.route === "/" ? "a front page" : "a landing page"} with ${listed(landingWords(p.pattern.sections))}`
          : p.pattern.kind === "sections"
            ? `a page of parts: ${listed(landingWords(partSections(p)))}`
            : (PATTERN_WORDS[p.pattern.kind] as (p: PageIR["pattern"]) => string)(p.pattern),
        p.pattern.kind !== "landing" && p.pattern.kind !== "sections" && partSections(p).length
          ? `also on the page: ${listed(landingWords(partSections(p)))}`
          : "",
        searched.length ? `search by ${listed(searched, "or")}` : "",
        filtered.length ? `filter by ${listed(filtered, "or")}` : "",
        sorted.length ? `sort by ${listed(sorted, "or")}` : "",
        p.mine ? "each person sees only their own" : "",
        p.favorites === "only"
          ? "each person sees only what they have saved"
          : p.favorites
            ? "records can be saved as favorites"
            : "",
        p.contact
          ? contactWords(p.contact, model, fieldLabel, (name) => {
              const kept = modelNamed(name);
              return kept ? many(kept) : several(humanize(name)).toLowerCase();
            })
          : "",
        // A record printed or saved as PDF (record-documents.md §4).
        p.document && model
          ? `${article(one(model))} can be printed or saved as PDF, with its ${listed(
              [
                ...p.document.show,
                ...(p.document.lines ? [p.document.lines.list] : []),
                ...(p.document.totals ?? []),
              ].flatMap((name) => {
                const f = model.fields.find((x) => x.name === name);
                return f ? [thing(model, f)] : [];
              }),
            )}`
          : "",
        // A list on the record page as a conversation (conversation.md §2).
        ...Object.entries(ux?.pages?.[p.id]?.lists ?? {}).flatMap(([name, look]) => {
          const field = model?.fields.find((f) => f.name === name);
          return model && field && look === "thread"
            ? [
                `${article(one(model))}'s ${fieldLabel(model, field)} shown as a conversation with a reply box`,
              ]
            : [];
        }),
        p.actions?.length
          ? `buttons: ${listed(p.actions.map((a) => `“${content.actions[a]?.label ?? humanize(a)}”`))}`
          : "",
        narrowed ? `only for ${who(opens)}` : "",
        shown.length && model
          ? `visitors see ${many(model)} on the ${listed(shown.map((o) => content.pages[o.id]?.title ?? humanize(o.id)))} page`
          : "",
      ].filter(Boolean);
      return `${title}: ${notes.map((note, i) => (i ? capitalize(note) : note)).join(". ")}.`;
    });
    sections.push({ concept: "pages", title: "Pages", sentences: pages.map((p) => `- ${p}`) });
  }

  /** "Barbers are booked by their time: Mon–Fri 09:00–17:00, a break 12:00–12:30, …" */
  function scheduleWords(model: ModelIR, schedule: NonNullable<ModelIR["schedule"]>): string {
    const clock = (m: number) =>
      `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const breaks = schedule.breaks.map(([a, b]) => `${clock(a)}–${clock(b)}`);
    const away = schedule.away && modelNamed(schedule.away.model);
    const parts = [
      hoursText(schedule.hours) || "never open",
      breaks.length ? `${breaks.length > 1 ? "breaks" : "a break"} ${listed(breaks)}` : "",
      schedule.gap ? `${schedule.gap} minutes kept free after each booking` : "",
      away && schedule.away ? `away during their ${many(away)}` : "",
    ].filter(Boolean);
    return `${capitalize(many(model))} are booked by their time: ${parts.join(", ")}.`;
  }

  /** "An appointment takes its barber's time for its service's minutes while …; …" */
  function occupiesWords(model: ModelIR, o: NonNullable<ModelIR["occupies"]>): string {
    const field = (name: string) => {
      const f = model.fields.find((x) => x.name === name);
      return f ? thing(model, f) : humanize(name).toLowerCase();
    };
    const [first = "", second] = o.duration.split(".");
    const length =
      second === undefined
        ? `its ${field(first)}`
        : `its ${field(first)}'s ${humanize(second).toLowerCase()}`;
    const unit = { m: "minute", h: "hour", d: "day" }[o.cancelUntil?.slice(-1) ?? "m"];
    const amount = Number(o.cancelUntil?.slice(0, -1));
    const cancel = o.cancel
      ? `. Whoever made it can cancel it ${o.cancelUntil ? `until ${amount} ${unit}${amount === 1 ? "" : "s"} before` : "until it starts"}${
          o.closesChanges
            ? ", and from then on cannot move or delete it either"
            : o.cancelUntil
              ? ", but can still move or delete it after that"
              : ""
        }`
      : "";
    const holds = o.while ? ` while ${condition(model, o.while)}` : "";
    return `${capitalize(article(one(model)))} books its ${field(o.resource)}'s time from its ${field(o.starts)}, for the number of minutes in ${length}${holds}${cancel}.`;
  }

  /** A landing page's sections in words: what a records section shows, and the footer last. */
  function landingWords(sections: LandingSection[]): string[] {
    // A section named as its kind is said for what it shows; a name of its own is kept.
    const PART: Partial<Record<LandingSection["kind"], string>> = {
      hero: "a top banner",
      faq: "questions and answers",
      callToAction: "a button to act on",
      footer: "a footer",
    };
    const ordered = [...sections].sort(
      (a, b) => Number(a.kind === "footer") - Number(b.kind === "footer"),
    );
    return ordered.map((x) => {
      const shownModel = x.kind === "records" && x.model ? modelNamed(x.model) : undefined;
      if (!shownModel) return (x.name === x.kind && PART[x.kind]) || humanize(x.name).toLowerCase();
      const only = x.where ? ` where ${condition(shownModel, x.where)}` : "";
      return `${many(shownModel)}${only}`;
    });
  }

  for (const model of ir.models) {
    const isOwnValue = (f: FieldIR) =>
      !f.formula && !(f.type.kind === "relation" && (f.type.many || f.type.model === USER_MODEL));
    const own = model.fields.filter(isOwnValue);
    const parts = own.map((f) => item(model, f));
    const single = one(model);
    // The fields as a list, one per line, which is also how they are edited.
    const sentences = parts.length
      ? [`${pluralLabel(model)} have:`, ...parts.map((p) => `- ${p}`)]
      : [];
    for (const f of model.fields) {
      if (f.type.kind === "relation" && f.type.model === USER_MODEL) {
        sentences.push(
          `Each ${single} can name ${labelled(fieldLabel(model, f), labelOf(model, f))}, one of the people who use the app${((n) => (n.length ? ` (${n.join(", ")})` : ""))(ruleNotes(f, (w) => condition(model, w)))}.`,
        );
      } else if (f.type.kind === "relation" && f.type.many) {
        const target = modelNamed(f.type.model);
        if (target) sentences.push(`On each ${single} you see its ${many(target)}.`);
        // Closed by its record (closed-lines.md §6), in the words of validate's --explain.
        if (f.locked && f.locked !== true)
          sentences.push(
            `While its ${condition(model, f.locked)}, nobody can add, change, move or delete its ${fieldLabel(model, f)}; only an action that says it does so may.`,
          );
      } else if (f.formula) {
        sentences.push(`${capitalize(fieldLabel(model, f))}: ${words(model, f.formula)}.`);
      }
    }
    const owner = model.fields.find((f) => f.name === model.ownedBy);
    if (owner) {
      const by =
        owner.type.kind === "relation"
          ? `its ${fieldLabel(model, owner)}`
          : `the person with its ${fieldLabel(model, owner)}`;
      sentences.push(`${capitalize(article(single))} belongs to ${by}.`);
    }
    if (model.capacity) {
      const per = model.fields.find((f) => f.name === model.capacity?.per);
      const target = per?.type.kind === "relation" ? per.type.model : model.capacity.per;
      // The deadlines (booking.md §6): "until 2 hours before the session's start".
      const targetModel = ir.models.find((m) => m.name === target);
      const whole = targetModel ? one(targetModel) : humanize(target).toLowerCase();
      const max = model.capacity.max;
      const counted = model.capacity.where ? condition(model, model.capacity.where) : "";
      const counting = counted ? ` (counting those where ${counted})` : "";
      sentences.push(
        typeof max === "number"
          ? `At most ${max} ${many(model)} per ${whole}${counting}.`
          : `${capitalize(article(whole))} takes no more ${many(model)} than its ${named(target, [max.split(".")[1] ?? ""])}${counting}.`,
      );
      const untilWords = (deadline: NonNullable<CapacityIR["closes"]>) => {
        const name = deadline.field.split(".")[1] ?? "";
        const field = targetModel?.fields.find((f) => f.name === name);
        const own = field && targetModel ? fieldLabel(targetModel, field) : humanize(name);
        // A quoted label keeps its letters.
        const label = own.startsWith("“") ? own : own.toLowerCase();
        // "until the session starts", where the field is named by what happens then.
        const happens = /^(starts|ends|begins|opens|closes)( at| on)?$/.exec(label)?.[1];
        const when = happens
          ? `the ${whole} ${happens}`
          : `${label}${whole}`.includes("“")
            ? `the ${label} of the ${whole}`
            : `the ${whole}'s ${field && targetModel ? thing(targetModel, field) : label}`;
        if (!deadline.before) return when;
        const { amount, unit } = deadline.before;
        return `${amount} ${amount === 1 ? unit.slice(0, -1) : unit} before ${when}`;
      };
      if (model.capacity.closes)
        sentences.push(
          `${capitalize(many(model))} can be made until ${untilWords(model.capacity.closes)}.`,
        );
      if (model.capacity.cancelUntil)
        sentences.push(
          `${model.ownedBy ? `Whoever ${article(single)} is for` : "Whoever booked"} can cancel ${model.ownedBy ? "it " : ""}until ${untilWords(model.capacity.cancelUntil)}${
            model.capacity.closesChanges
              ? `, and from then on cannot move it to another ${whole} either`
              : per?.locked === true
                ? ""
                : `, but can still move it to another ${whole} after that`
          }.`,
        );
    }
    if (model.schedule) sentences.push(scheduleWords(model, model.schedule));
    if (model.occupies) sentences.push(occupiesWords(model, model.occupies));
    if (model.trash)
      sentences.push(
        `Deleted ${many(model)} stay in the trash for thirty days, where they can be restored.`,
      );
    // A merge on it (intents.md §3): its own section says what it does.
    if (ir.actions.some((a) => !a.custom && a.merge?.into === "chosen" && a.on === model.name))
      sentences.push(`${capitalize(many(model))} can be merged.`);
    if (ir.actions.some((a) => !a.custom && a.merge?.into === "new" && a.on === model.name))
      sentences.push(`${capitalize(many(model))} can be combined into a new one.`);
    if (model.nameParts?.length) {
      // "its class type", "its class type's name", "its start" (record-names.md §5).
      const words = model.nameParts.flatMap((p) => {
        const f = model.fields.find((x) => x.name === (p.through ?? p.field));
        if (!f) return [];
        if (!p.through) return [`its ${thing(model, f)}`];
        const other = ir.models.find((m) => m.name === (f.type as { model?: string }).model);
        const far = other?.fields.find((x) => x.name === p.field);
        return [
          `its ${fieldLabel(model, f)}'s ${far && other ? thing(other, far) : humanize(p.field).toLowerCase()}`,
        ];
      });
      if (words.length)
        sentences.push(`${capitalize(article(one(model)))} is shown by ${listed(words)}.`);
    }
    if (model.thread) {
      const t = model.thread;
      const label = (name?: string) => {
        const f = name ? model.fields.find((x) => x.name === name) : undefined;
        return f ? fieldLabel(model, f) : undefined;
      };
      const side = model.fields.find((x) => x.name === t.side?.field);
      const ours =
        t.side && side
          ? choice(model, side, t.side.ours)
          : humanize(t.side?.ours ?? "").toLowerCase();
      const parts = [
        label(t.body) && `the ${label(t.body)} is the message`,
        label(t.author) && `the ${label(t.author)} wrote it`,
        t.side && `those whose ${label(t.side.field) ?? t.side.field} is ${ours} are on our side`,
      ].filter((p): p is string => Boolean(p));
      if (parts.length) sentences.push(`Shown as a conversation: ${listed(parts)}.`);
    }
    for (const u of model.unique ?? []) {
      const same = u.fields.map((n) => {
        const f = model.fields.find((x) => x.name === n);
        return f ? thing(model, f) : humanize(n).toLowerCase();
      });
      const where =
        u.scope === "owner" ? " for one owner" : u.scope === "app" ? " in the whole app" : "";
      sentences.push(`No two ${many(model)} have the same ${listed(same)}${where}.`);
    }
    if (model.review) {
      // "Photos of listings are reviewed before others see them; a listing waits until its photo is."
      const reviewed = model.review.flatMap((n) => model.fields.find((f) => f.name === n) ?? []);
      const word = (f: FieldIR) => humanize(f.name).toLowerCase();
      const plain = listed(reviewed.map((f) => (/s$/.test(f.name) ? word(f) : several(word(f)))));
      const holding = reviewed.filter((f) => f.required);
      sentences.push(
        `${capitalize(plain)} of ${many(model)} are reviewed before others see them${
          holding.length
            ? `; others see ${article(one(model))} only once its ${listed(holding.map(word))} ${holding.length > 1 || /s$/.test(holding[0]?.name ?? "") ? "are" : "is"} approved`
            : ""
        }.`,
      );
    }
    for (const rule of model.rules ?? []) sentences.push(`Rule: ${rule.text}`);
    sections.push({
      concept: `model:${model.name}`,
      title: pluralLabel(model),
      sentences,
      fields: own.map((f, i) => ({
        field: f.name,
        label: fieldLabel(model, f),
        text: parts[i] as string,
      })),
    });
  }

  // "For an incident that is investigating, identified or monitoring; sets status to resolved
  // and resolved at to now." Then what it is for, if said.
  const standard = (action: StandardActionIR): string[] => {
    const model = modelNamed(action.on);
    if (!model) return [];
    const field = (name: string) => model.fields.find((f) => f.name === name);
    // Whose it must be ("not ME()") is said after what it must be: "whose assignee is not you".
    const whose: string[] = [];
    const when = Object.entries(action.when ?? {}).flatMap(([name, wanted]) => {
      const f = field(name);
      if (wanted === "ME()" || wanted === "not ME()") {
        const said = f ? fieldLabel(model, f) : name;
        whose.push(`whose ${said} is ${wanted === "ME()" ? "you" : "not you"}`);
        return [];
      }
      if (!f) return [name];
      if (typeof wanted === "boolean") return [`${wanted ? "" : "not "}${fieldLabel(model, f)}`];
      return [
        listed(
          [wanted].flat().map((v) => choice(model, f, v)),
          "or",
        ),
      ];
    });
    const only = [...(when.length ? [`that is ${listed(when)}`] : []), ...whose].join(" and ");
    // A label that ends in "on" or "at" is quoted, so the "to" after it does not run into it.
    const changed = (name: string, shown: string) =>
      /\b(at|on|by|from|to|until|since|in)$/.test(name) ? `“${shown}”` : `the ${name}`;
    // A value in words, on the model it is written to: "status to resolved", "the cancel reason".
    const valueWords = (target: ModelIR, v: StandardActionIR["set"][number]) => {
      const f = target.fields.find((x) => x.name === v.field);
      const name = f ? thing(target, f) : v.field;
      const shown = f ? labelOf(target, f) : v.field;
      if ("asked" in v) return { asked: name, shown };
      if ("me" in v)
        return {
          set: `${changed(name, shown)} to whoever presses it`,
          pair: `${name}: whoever presses it`,
        };
      const value =
        "formula" in v
          ? words(model, v.formula)
          : f?.type.kind === "choice"
            ? choice(target, f, String(v.value))
            : typeof v.value === "boolean"
              ? v.value
                ? "yes"
                : "no"
              : typeof v.value === "string"
                ? `“${v.value}”`
                : String(v.value);
      const what = f?.type.kind === "scalar" && f.type.name === "bool" ? `“${shown}”` : "";
      return { set: `${what || changed(name, shown)} to ${value}`, pair: `${name}: ${value}` };
    };
    const own = action.set.map((v) => valueWords(model, v));
    const sets = own.flatMap((w) => ("set" in w && w.set ? [w.set] : []));
    const asked = [
      ...own.flatMap((w) => ("asked" in w && w.asked ? [`“${w.shown}”`] : [])),
      ...(action.add ?? []).flatMap((a) => {
        const target = modelNamed(a.model);
        return target
          ? a.values.flatMap((v) => {
              const w = valueWords(target, v);
              return "asked" in w && w.asked ? [`the ${one(target)}'s ${w.asked}`] : [];
            })
          : [];
      }),
    ];
    const adds = (action.add ?? []).flatMap((a) => {
      const target = modelNamed(a.model);
      if (!target) return [];
      const given = a.values.flatMap((v) => {
        const w = valueWords(target, v);
        return "pair" in w && w.pair ? [w.pair] : [];
      });
      return [`${article(one(target))}${given.length ? ` (${given.join(", ")})` : ""}`];
    });
    const item = one(model);
    // A split (intents.md §4): "Split an order: the picked lines go to a new order with the same
    // customer; the order number is new."
    if (action.split) {
      const listField = field(action.split.move);
      const moved = listField ? fieldLabel(model, listField) : action.split.move;
      const copied = action.split.copy.flatMap((name) => {
        const f = field(name);
        return f ? [fieldLabel(model, f)] : [];
      });
      const counted = model.fields.filter((f) => f.sequence).map((f) => fieldLabel(model, f));
      return [
        `Split ${article(item)}: the picked ${moved} go to a new ${item}${copied.length ? ` with the same ${listed(copied)}` : ""}${counted.length ? `; the ${listed(counted)} ${counted.length === 1 ? "is" : "are"} new` : ""}.`,
        ...(action.intent ? [action.intent] : []),
      ];
    }
    // A merge (intents.md §3): "Merge two customers: the other's orders and follow ups move to the
    // kept one, which keeps its values; the other goes to the trash."
    if (action.merge) {
      const pointing = [
        ...new Set(
          ir.models
            .filter(
              (m) =>
                m.name !== model.name &&
                m.fields.some(
                  (f) => f.type.kind === "relation" && !f.type.many && f.type.model === model.name,
                ),
            )
            .map((m) => many(m)),
        ),
      ];
      const stays = "the kept one";
      const rule = {
        keep: [] as string[],
        other: [] as string[],
        add: [] as string[],
        append: [] as string[],
      };
      for (const [name, r] of Object.entries(action.merge.fields ?? {})) {
        const f = field(name);
        if (f && r !== "ask") rule[r].push(fieldLabel(model, f));
      }
      const rules = [
        ...(rule.keep.length
          ? [
              `${listed(rule.keep)} from ${action.merge.into === "new" ? "the first picked" : stays}`,
            ]
          : []),
        ...(rule.other.length ? [`${listed(rule.other)} from the others`] : []),
        ...(rule.add.length ? [`${listed(rule.add)} added up`] : []),
        ...(rule.append.length ? [`${listed(rule.append)} written one after the other`] : []),
      ];
      if (action.merge.into === "new")
        return [
          `Combine two or more ${many(model)} into a new one: its values come from the picked ones, which stay, and where details differ you choose${rules.length ? `, except ${listed(rules)}` : ""}.`,
          ...(action.intent ? [action.intent] : []),
        ];
      return [
        `Merge two or more ${many(model)}. You pick which one to keep; ${pointing.length ? `the others' ${listed(pointing)} move to it, and ` : ""}where details differ you choose${rules.length ? `, except ${listed(rules)}` : ""}. The others ${model.trash ? "go to the trash" : "are deleted"}.`,
        ...(action.intent ? [action.intent] : []),
      ];
    }
    // A copy: "Copies an invoice and its lines. On the copy, sets the status to draft. Asks you for “Number”."
    if (action.copy) {
      const words = action.copy.map((v) => valueWords(model, v));
      const given = words.flatMap((w) => ("set" in w && w.set ? [w.set] : []));
      const askedOf = words.flatMap((w) => ("asked" in w && w.asked ? [`“${w.shown}”`] : []));
      const lists = (action.with ?? []).map((l) => {
        const f = field(l);
        return f ? fieldLabel(model, f) : l;
      });
      return [
        `Copies ${article(item)}${lists.length ? ` and its ${listed(lists)}` : ""}.${given.length ? ` On the copy, sets ${listed(given)}.` : ""}${askedOf.length ? ` Asks you for ${listed(askedOf)}.` : ""}${only ? ` Possible for ${article(item)} ${only}.` : ""}`,
        ...(action.intent ? [action.intent] : []),
      ];
    }
    const does = [
      ...(sets.length ? [`changes ${listed(sets)}`] : []),
      ...(asked.length ? [`asks you for ${listed(asked)}`] : []),
      ...(adds.length ? [`adds ${listed(adds)}`] : []),
    ].join("; ");
    return [
      `${capitalize(does)}.${only ? ` Possible for ${article(item)} ${only}.` : ""}`,
      ...(action.intent ? [action.intent] : []),
    ];
  };
  // A custom action's contract (intents.md §6): "Reads invoices and payments, writes payments and
  // an invoice's status, may send paymentBooked."
  const contractWords = (action: (typeof ir.actions)[number]): string[] => {
    if (!action.custom || (!action.touches && !action.triggers?.length)) return [];
    const reads = (action.touches?.reads ?? []).map((name) => {
      const m = modelNamed(name);
      return m ? many(m) : humanize(several(name)).toLowerCase();
    });
    const writes = (action.touches?.writes ?? []).map((w) => {
      const m = modelNamed(w.model);
      if (!m) return w.model;
      if (!w.fields?.length) return many(m);
      const fields = w.fields.map((name) => {
        const f = m.fields.find((x) => x.name === name);
        return f ? thing(m, f) : name;
      });
      return `${article(one(m))}'s ${listed(fields)}`;
    });
    const parts = [
      ...(action.touches ? [reads.length ? `reads ${listed(reads)}` : "reads nothing"] : []),
      ...(action.touches ? [writes.length ? `writes ${listed(writes)}` : "writes nothing"] : []),
      ...(action.triggers?.length ? [`may send ${listed(action.triggers)}`] : []),
    ];
    const text = parts.join(", ");
    return [`${text.charAt(0).toUpperCase()}${text.slice(1)}.`];
  };
  for (const action of ir.actions) {
    sections.push({
      concept: `action:${action.name}`,
      title: humanize(action.name),
      sentences: [
        ...(action.custom
          ? [action.intent ?? action.description ?? "Custom code.", ...contractWords(action)]
          : standard(action)),
        ...(action.rules ?? []).map((r) => `Rule: ${r.text}`),
      ],
    });
  }

  // Who is told when something happens to a record: one line each, in the content file's words.
  for (const o of ir.outgoing) {
    const subject = content.outgoing[o.name]?.subject;
    sections.push({
      concept: `outgoing:${o.name}`,
      title: humanize(o.name),
      sentences: [
        outgoingText(
          o,
          (name) => {
            const model = modelNamed(name);
            return model ? one(model) : humanize(name).toLowerCase();
          },
          ir.timers,
          said,
        ),
        // What is filled in when it is sent stands in brackets: "Your booking: [session]".
        ...(subject
          ? [`The mail's subject is “${subject.replace(/\{([^{}]*)\}/g, "[$1]")}”.`]
          : []),
      ],
    });
  }

  // What the app does on a clock: one sentence each.
  for (const t of ir.timers) {
    sections.push({
      concept: `timer:${t.name}`,
      title: humanize(t.name),
      sentences: [
        timerText(
          t,
          (name) => {
            const model = modelNamed(name);
            return model ? one(model) : humanize(name).toLowerCase();
          },
          said,
        ),
      ],
    });
  }

  // What a record is paid for (payments.md §3.6): one sentence or two each.
  for (const p of ir.payments ?? []) {
    sections.push({
      concept: `payment:${p.name}`,
      title: humanize(p.name),
      sentences: [
        paymentText(
          p,
          ir.models,
          (name) => {
            const model = modelNamed(name);
            return model ? one(model) : humanize(name).toLowerCase();
          },
          said,
        ),
      ],
    });
  }

  // What other services may call, and what a call does.
  for (const incoming of ir.incoming) {
    sections.push({
      concept: `incoming:${incoming.name}`,
      title: humanize(incoming.name),
      sentences: [
        incomingText(
          incoming,
          (name) => {
            const model = modelNamed(name);
            return model ? one(model) : humanize(name).toLowerCase();
          },
          said,
        ),
      ],
    });
  }

  for (const query of ir.queries) {
    const model = modelNamed(query.returns);
    sections.push({
      concept: `query:${query.name}`,
      title: humanize(query.name),
      sentences: [
        `Shows ${model ? many(model) : query.returns}. ${query.intent ?? query.description ?? "Chosen by custom code."}`,
        ...(query.rules ?? []).map((r) => `Rule: ${r.text}`),
      ],
    });
  }

  // A plugin's section, in its own words.
  for (const plugin of plugins) {
    const value = ir.extensions?.[plugin.key];
    const sentences = value === undefined ? [] : (plugin.summarize?.(value) ?? []);
    if (sentences.length)
      sections.push({ concept: `plugin:${plugin.key}`, title: humanize(plugin.key), sentences });
  }

  if (auth) {
    // What other programs may reach with a key (docs/design/integrations.md §2).
    const offered = apiOffers(auth, ir);
    const everything = auth.api?.models === "all" && auth.api.except.length === 0;
    const records = everything
      ? "every kind of record, also ones added later,"
      : listed(
          offered.models.flatMap((name) => {
            const model = modelNamed(name);
            return model ? [many(model)] : [];
          }),
        );
    const run = offered.actions.length
      ? `, and can use ${listed(offered.actions.map((a) => `“${content.actions[a]?.label ?? humanize(a)}”`))}`
      : "";
    const api =
      auth.api && (everything || offered.models.length)
        ? [
            `Other programs can read and change ${records} with a secret key${run}.${auth.api.assistants ? " AI assistants can use it too." : ""}`,
          ]
        : [];
    // "Ask", the assistant in the app (docs/design/assistant.md §6).
    const ask = auth.assistant;
    const asking = ask
      ? [
          `${
            ask.for === "anyone"
              ? "Anyone, visitors too,"
              : ask.for === "signed-in"
                ? "Everyone who signs in"
                : capitalize(listed(ask.for.map((r) => several(humanize(r).toLowerCase()))))
          } can ask the app questions${content.assistant?.name ? ` as ${content.assistant.name}` : ""}; ${ask.may === "change" ? "it may also add and change records and run actions, each confirmed by the person" : "the answers never change anything"}.${ask.for === "anyone" ? " Visitors are answered without a model, over what is public." : ""} ${VOICE_WORDS[ux?.assistant.voice ?? "plain"]}`,
        ]
      : [];
    sections.push({
      concept: "auth",
      title: "Sign-in and access",
      sentences: [...access(ir, auth, content), ...api, ...asking],
    });
  }
  return sections;
}

/** The summary's words for models and fields, with the labels from the content file. */
export function wordsFor(ir: SpecIR, content: ContentIR = emptyContent(), auth?: AuthIR) {
  // In another language the English sentences quote the app's own texts as they are ("a field
  // “Rubrik” (required)"), never bending them by English rules ("a rubrik", "newses").
  const foreign = content.language !== "en";
  const quote = (text: string) => `“${text}”`;
  const label = (m: ModelIR) => content.models[m.name]?.label ?? humanize(m.name);
  const pluralLabel = (m: ModelIR) => {
    const own = content.models[m.name];
    return (
      own?.pluralLabel ??
      (own?.label ? (foreign ? own.label : several(own.label)) : several(humanize(m.name)))
    );
  };
  /** A model inside a sentence, one and several. */
  const one = (m: ModelIR) => (foreign ? quote(label(m)) : label(m).toLowerCase());
  const many = (m: ModelIR) => (foreign ? quote(pluralLabel(m)) : pluralLabel(m).toLowerCase());
  const fieldLabel = (m: ModelIR, f: FieldIR) => {
    const own = content.models[m.name]?.fields[f.name]?.label;
    return foreign && own ? quote(own) : lowerLabel(own ?? humanize(f.name));
  };
  /** A field's label as the app shows it, with its own letters, to stand in quotation marks. */
  const shown = (m: ModelIR, f: FieldIR) =>
    content.models[m.name]?.fields[f.name]?.label ?? humanize(f.name);
  /** A field as a thing inside a sentence: a date "due on" is its "due date". */
  const thing = (m: ModelIR, f: FieldIR) => dateWord(fieldLabel(m, f), f);
  const choice = (m: ModelIR, f: FieldIR, value: string) => {
    const own = content.models[m.name]?.fields[f.name]?.values?.[value];
    return foreign && own ? quote(own) : (own ?? humanize(value)).toLowerCase();
  };
  const modelNamed = (name: string) => ir.models.find((m) => m.name === name);
  // A condition with the app's own words for the field and its choices.
  const condition = (model: ModelIR, where: Where) =>
    conditionWords(where, (name, value) => {
      const f = model.fields.find((x) => x.name === name);
      return {
        field: f && fieldLabel(model, f),
        value:
          f?.type.kind === "choice" && value !== undefined ? choice(model, f, value) : undefined,
      };
    });
  // A formula's field in words: this model's own, or one of a related model's.
  const words = (model: ModelIR, expr: Parameters<typeof formulaInWords>[0]) =>
    formulaInWords(
      expr,
      (name) => {
        const own = model.fields.find((f) => f.name === name);
        if (own) return thing(model, own);
        for (const m of ir.models) {
          const f = m.fields.find((x) => x.name === name);
          if (f) return thing(m, f);
        }
        return humanize(name).toLowerCase();
      },
      (name) => model.fields.find((f) => f.name === name)?.type,
    );
  /** A field as one line of its model's list, e.g. "a phone (a phone number, required)". */
  const item = (model: ModelIR, f: FieldIR) => {
    const name = fieldLabel(model, f);
    const notes: string[] = [];
    if (f.type.kind === "choice") {
      notes.push(
        listed(
          f.type.values.map((v) => choice(model, f, v)),
          "or",
        ),
      );
      if (f.default !== undefined) notes.push(`${choice(model, f, String(f.default))} by default`);
    } else if (f.type.kind === "relation") {
      const target = modelNamed(f.type.model);
      // "a project (required)": the field's name has said which kind it is.
      if (target && one(target) !== name) notes.push(article(one(target)));
    } else if (KINDS[f.type.name] && !name.includes(f.type.name)) {
      notes.push(KINDS[f.type.name] as string);
    }
    if (f.required && f.type.kind !== "choice") notes.push("required");
    // Among whom no two are the same; `unique` alone follows who may see the records.
    const scope = auth
      ? uniqueScope(f.unique, model, auth)
      : f.unique === true
        ? undefined
        : f.unique;
    const target = f.type.kind === "relation" ? modelNamed(f.type.model) : undefined;
    if (scope === "owner")
      notes.push(
        target ? `one per person for each ${one(target)}` : "no two the same for one person",
      );
    else if (scope === "app") notes.push("no two the same");
    else if (f.unique) notes.push("unique");
    if (f.default !== undefined && f.type.kind !== "choice")
      notes.push(
        `${typeof f.default === "boolean" ? (f.default ? "yes" : "no") : f.default} by default`,
      );
    if (f.defaultFormula) notes.push(`${words(model, f.defaultFormula)} by default`);
    notes.push(...ruleNotes(f, (where) => condition(model, where)));
    // A field named by a bare preposition ("at", "on", "from") is said by what it holds:
    // "a date and time (at, required)", not "an at (a date and time, required)".
    const kind = f.type.kind === "scalar" ? KINDS[f.type.name] : undefined;
    if (kind && /^(at|on|by|from|to|until|since|in)$/.test(name)) {
      const rest = [kind.replace(/^an? /, ""), ...notes.filter((n) => n !== kind)];
      return `${name} (${rest.join(", ")})`;
    }
    // "notes" and "issued on" read better without "a"; a date named by a verb ("added",
    // "created", "due", "sent") reads "the date added", not "an added".
    const dated =
      f.type.kind === "scalar" && (f.type.name === "date" || f.type.name === "datetime");
    const verbNamed = /^(?:[a-z]+(?:ed|en)|due|sent|paid|born)$/.test(name) && dated;
    if (verbNamed) {
      const rest = notes.filter((n) => n !== kind);
      return `the ${(kind ?? "date").replace(/^an? /, "")} ${name}${rest.length ? ` (${rest.join(", ")})` : ""}`;
    }
    // No "a" before a plural, a yes/no field ("available", "paid": a state, not a thing) or a
    // label that is a question word or preposition ("about", "where").
    const bare =
      /s$| (on|at)$/.test(name) ||
      (f.type.kind === "scalar" && f.type.name === "bool") ||
      /^(about|where|when|who|what|how|why|with|for|after|before)$/.test(name);
    const named = name.startsWith("“")
      ? `a field ${name}`
      : asked(name) || (!bare && labelled(name, name) === `“${name}”`)
        ? `“${shown(model, f)}”`
        : bare
          ? name
          : article(name);
    return notes.length ? `${named} (${notes.join(", ")})` : named;
  };
  /** A path of fields, each by its label: "session's starts at"; the last one as `last` says it. */
  const along =
    (last: typeof fieldLabel, takes = (words: string[]) => words) =>
    (name: string, path: string[]) => {
      let model = modelNamed(name);
      const words = path.map((part, i) => {
        const f = model?.fields.find((x) => x.name === part);
        const say = i === path.length - 1 ? last : fieldLabel;
        const word = model && f ? say(model, f) : humanize(part).toLowerCase();
        model = f?.type.kind === "relation" ? modelNamed(f.type.model) : undefined;
        return word;
      });
      // A quoted label takes no "'s": "“Datum” of the “Pass”".
      return takes(words).some((w) => w.startsWith("“"))
        ? words.reverse().join(" of the ")
        : words.join("'s ");
    };
  const named = along(thing);
  // The same words for the sentences core makes (when a mail goes, a timer comes, a payment).
  const said: Said = {
    many: (name) => {
      const model = modelNamed(name);
      return model ? many(model) : several(humanize(name)).toLowerCase();
    },
    condition: (name, where) => {
      const model = modelNamed(name);
      return model ? condition(model, where) : conditionWords(where);
    },
    field: along(fieldLabel),
    thing: named,
    name: along(
      (m, f) => quote(shown(m, f)),
      (words) => words.slice(0, -1),
    ),
    value: (name, field, value) => {
      const model = modelNamed(name);
      const f = model?.fields.find((x) => x.name === field);
      return model && f ? choice(model, f, value) : humanize(value).toLowerCase();
    },
  };
  return {
    label,
    pluralLabel,
    one,
    many,
    fieldLabel,
    thing,
    shown,
    named,
    choice,
    modelNamed,
    words,
    item,
    condition,
    said,
  };
}

type Where = Record<string, string | boolean | string[]>;

/** A page's title as the app shows it. */
export function pageTitle(ir: SpecIR, content: ContentIR, id: string): string {
  const own = content.pages[id]?.title;
  if (own) return own;
  // A list's page without a title of its own is its records' label, with its letters.
  const page = ir.pages.find((p) => p.id === id);
  const crud = page && pageModel(page);
  const { modelNamed, pluralLabel } = wordsFor(ir, content);
  const model = crud === undefined ? undefined : modelNamed(crud);
  return model && content.language !== "en" ? pluralLabel(model) : humanize(id);
}

/** "the “Menu” page", "the pages “Menu” and “Where we are”". */
export function pagesNamed(titles: string[]): string {
  const quoted = titles.map((t) => (t.startsWith("“") ? t : `“${t}”`));
  return quoted.length === 1 ? `the ${quoted[0]} page` : `the pages ${listed(quoted)}`;
}

/**
 * An app with no sign-in, as its owner must hear it first (T769): it is not open, only what
 * `public` names is; nothing else can be used by anyone, its owner included, until it has sign-in.
 */
export function noSignIn(
  ir: SpecIR,
  auth: AuthIR,
  content: ContentIR = emptyContent(),
  /** The command that adds it, for who works in a terminal. */
  command = " (smithable op setProviders email)",
): string | undefined {
  if (auth.signIn !== "none") return undefined;
  const { many, modelNamed } = wordsFor(ir, content);
  const pages = ir.pages
    .filter((p) => auth.public.pages.includes(p.id))
    .map((p) => content.pages[p.id]?.title ?? humanize(p.id));
  const kinds = auth.public.read.flatMap((name) => {
    const model = modelNamed(name);
    return model ? [`${many(model)}${auth.public.readWhere[name] ? " (some of them)" : ""}`] : [];
  });
  const adds = auth.public.create.flatMap((name) => {
    const model = modelNamed(name);
    return model ? [many(model)] : [];
  });
  const open =
    pages.length || kinds.length || adds.length
      ? `Anyone with the address can ${[
          pages.length ? `use the ${listed(pages)} page${pages.length > 1 ? "s" : ""}` : "",
          kinds.length ? `read ${listed(kinds)}` : "",
          adds.length ? `add ${listed(adds)}` : "",
        ]
          .filter(Boolean)
          .join(", ")
          .replace(/, ([^,]*)$/, " and $1")}; nothing else`
      : "Nothing in it";
  return `This app has no sign-in. ${open} can be used by anyone, you included, until you add sign-in${command}.`;
}

/**
 * Whose records a person who signs in sees, changes and deletes, strictly: it names what says
 * otherwise, and a record owned by a field may have been added by someone else.
 */
function recordRule(ir: SpecIR, auth: AuthIR): string {
  const shared = auth.defaultAccess === "shared";
  const reach = shared
    ? (["write", "delete", "actions"] as const)
    : (["read", "write", "delete", "actions", "review"] as const);
  const roles = auth.roles.some((r) => {
    const { grants } = r;
    return r.name === "admin" || grants === "all" || reach.some((key) => grants[key]?.length);
  });
  const except = [
    ...(roles ? ["a role"] : []),
    ...(!shared && auth.public.read.length ? ["the public list"] : []),
  ];
  const unless = except.length ? `Unless ${listed(except, "or")} below says otherwise, ` : "";
  const theirs = ir.models.some((m) => m.ownedBy)
    ? "only what they added or what belongs to them"
    : "only what they added";
  if (!shared) return `${unless}${unless ? "people" : "People"} see, change and delete ${theirs}.`;
  return unless
    ? `Everyone who signs in sees all records. ${unless}they change and delete ${theirs}.`
    : `Everyone who signs in sees all records, and changes and deletes ${theirs}.`;
}

function access(ir: SpecIR, auth: AuthIR, content: ContentIR): string[] {
  const closed = noSignIn(ir, auth, content, "");
  const { many, modelNamed, condition } = wordsFor(ir, content);
  const kinds = (name: string) => {
    const model = modelNamed(name);
    return model ? many(model) : several(humanize(name)).toLowerCase();
  };
  const pages = (ids: string[]) => pagesNamed(ids.map((id) => pageTitle(ir, content, id)));
  const sentences: string[] = [];
  if (auth.signIn === "none") {
    sentences.push(closed ?? "Nobody signs in: only public pages can be used.");
  } else {
    const domains = auth.signIn.allowedDomains;
    sentences.push(
      `People sign in with ${listed(
        auth.signIn.providers.map((p) =>
          p === "email" ? "a code sent to their email" : humanize(p),
        ),
        "or",
      )}${domains ? `, only with ${listed(domains, "or")} ${auth.signIn.providers.every((p) => p === "email") ? "addresses" : "accounts"}` : ""}.`,
    );
    sentences.push(recordRule(ir, auth));
    sentences.push("Roles:");
    // One line for each thing, with the role's name: a change's list shows a line by itself.
    for (const r of auth.roles) {
      if (r.description) sentences.push(`- ${r.name}: ${r.description.replace(/\.$/, "")}.`);
      for (const part of grantParts(r, { pages, kinds })) sentences.push(`- ${r.name}: ${part}.`);
    }
    sentences.push(`New users get the ${auth.defaultRole} role.`);
  }
  const open = [
    ...auth.public.read.map((m) => {
      const model = modelNamed(m);
      const where = auth.public.readWhere[m] ?? {};
      const only = model && Object.keys(where).length ? ` where ${condition(model, where)}` : "";
      return `reading ${kinds(m)}${only}`;
    }),
    ...auth.public.create.map((m) => `adding ${kinds(m)}`),
  ];
  // With no sign-in, the sentence above says it all (T769).
  // The pages are a list of their own, so they are set apart from what may be read and added.
  const all = [...(auth.public.pages.length ? [pages(auth.public.pages)] : []), listed(open)];
  const said = all.filter(Boolean).join("; ");
  if (said && !closed) sentences.push(`Open to anyone without signing in: ${said}.`);
  return sentences;
}

/** What a role may do beyond the record rule, as a clause: "opens every page; adds bookings". */
export function grantWords(role: RoleIR, said: GrantSaid): string {
  return grantParts(role, said).join("; ");
}

type GrantSaid = { pages: (ids: string[]) => string; kinds: (model: string) => string };

/** The same, one thing at a time: "opens every page", "adds bookings". */
function grantParts(role: RoleIR, said: GrantSaid): string[] {
  if (role.name === "admin" || role.grants === "all") return ["everything"];
  const names = (g: GrantNames | undefined, one: (n: string) => string, every: string) =>
    g === "all" ? every : g?.length ? listed(g.map(one)) : undefined;
  const { kinds } = said;
  // What is done to the same records is said once: "sees, changes and deletes everyone's bookings".
  // Grouped by which records, not by their words: two kinds may share a label.
  const done = new Map<string, { what: string; verbs: string[] }>();
  for (const [verb, granted] of [
    ["sees", role.grants.read],
    ["changes", role.grants.write],
    ["deletes", role.grants.delete],
  ] as const) {
    const what = names(granted, kinds, "records");
    if (!what) continue;
    const key = JSON.stringify(granted);
    done.set(key, { what, verbs: [...(done.get(key)?.verbs ?? []), verb] });
  }
  const everyones = [...done.values()].map((d) => `${listed(d.verbs)} everyone's ${d.what}`);
  const opened = role.grants.pages;
  const parts = [
    ((p) => (p ? `opens ${p}` : undefined))(
      opened === "all" ? "every page" : opened?.length ? said.pages(opened) : undefined,
    ),
    ...everyones,
    ((m) => (m ? `adds ${m}` : undefined))(
      names(role.grants.create, kinds, "every kind of record"),
    ),
    ((a) => (a ? `runs ${a}` : undefined))(
      names(role.grants.actions, (a) => `“${humanize(a)}”`, "every custom action"),
    ),
  ].filter((p): p is string => p !== undefined);
  return parts.length ? parts : ["only their own records"];
}

/**
 * A role as people: "members", "assistants"; a role named for a department or a mass noun
 * ("sales", "staff", "support") stays "sales users".
 */
const MASS = new Set([
  "sales",
  "staff",
  "support",
  "hr",
  "it",
  "finance",
  "marketing",
  "management",
  "ops",
  "crew",
]);
export const roleWord = (r: string): string =>
  MASS.has(r.toLowerCase()) || several(r) === r ? `${r} users` : several(r);

/** Who a list of roles means; admins can always do everything, so they come last. */
export function who(roles: string[]): string {
  const others = roles
    .filter((r) => r !== "admin")
    .map((r) => (r === "owner" ? "the record's owner" : roleWord(r)));
  return listed([...others, "admins"]);
}

/** What each page pattern is, in the summary's words (a crud page says what it lists instead). */
const PATTERN_WORDS: { [K in PatternKind]: (pattern: PatternOf<K>) => string } = {
  custom: (p) => `a page of your own (${p.component}), written in code`,
  legal: () =>
    "a privacy page written from the app: who runs it, what it stores and why, cookies, email, what the server records, and your rights",
  crud: () => "",
  landing: (p) =>
    `a landing page: ${listed(p.sections.map((s) => humanize(s.name).toLowerCase()))}`,
  sections: () => "a page of sections",
  dashboard: (p) => `a dashboard: ${listed(p.items.map((i) => humanize(i.name).toLowerCase()))}`,
  settings: (p) => `where you edit your ${humanize(p.model).toLowerCase()}`,
  onboarding: (p) =>
    `a first-time setup of your ${humanize(p.model).toLowerCase()} in ${p.steps.length} steps`,
  users: () => "who has access: invite people, change roles, remove users",
  calendar: (p) => `a calendar of ${several(humanize(p.model)).toLowerCase()} by week or month`,
  order: (p) =>
    `where visitors choose ${several(humanize(p.from)).toLowerCase()} and send ${article(humanize(p.into).toLowerCase())}${p.hours ? `; open ${hoursText(p.hours)}` : ""}` +
    (p.opening
      ? `. Staff can open or close orders using ${p.opening.model}. A message without a decision leaves ordering unchanged`
      : ""),
  articles: (p) =>
    `${several(humanize(p.model)).toLowerCase()} as articles, newest first, each on its own page`,
  review: (p) =>
    `the pictures and files waiting for review${p.all ? "" : ` (${listed(p.models.map((m) => several(humanize(m)).toLowerCase()))})`}, to approve or reject`,
  data: (p) =>
    p.all
      ? "every kind of record, to find, open, change and delete"
      : `${listed(p.models.map((m) => several(humanize(m)).toLowerCase()))}, to find, open, change and delete`,
  calculator: (p) =>
    `a calculator: works out the ${listed(p.calculator.fields.filter((f) => f.formula).map((f) => humanize(f.name).toLowerCase()))} from the ${listed(p.calculator.fields.filter((f) => !f.formula).map((f) => humanize(f.name).toLowerCase()))}`,
};

/** "contact the owner by mail", or the user field's label; with where a copy is kept. */
function contactWords(
  contact: NonNullable<PageIR["contact"]>,
  model: ModelIR | undefined,
  fieldLabel: (model: ModelIR, field: FieldIR) => string,
  kept: (model: string) => string,
): string {
  if (!contact.to)
    return `people can send a question about one; it is saved under ${kept(contact.keep ?? "")}`;
  const field = model?.fields.find((f) => f.name === contact.to);
  const who =
    contact.to === "owner" || !model || !field
      ? "the owner"
      : `the ${fieldLabel(model, field).toLowerCase()}`;
  return `contact ${who} by email${contact.keep ? `; a copy is saved under ${kept(contact.keep)}` : ""}`;
}

/** A label that is a question or starts with a word no "a" goes before: "how it is priced". */
const asked = (name: string) =>
  /^(how|our|your|their|my|about|where|when|who|what|why|with|for|works)\b|^days? to\b/.test(name);
/**
 * A date's name as a thing inside a sentence: "starts at" is its "start time", "due on" its "due
 * date". By the field's type, so "based on" stays as it is; a quoted label is left alone.
 */
function dateWord(name: string, f: FieldIR): string {
  if (f.type.kind !== "scalar" || (f.type.name !== "date" && f.type.name !== "datetime"))
    return name;
  const said = /^(?:([^“]*) )?(at|on)$/.exec(name);
  if (!said) return name;
  // A date has no time of day, whatever its name ends in.
  const noun = said[2] === "at" && f.type.name === "datetime" ? "time" : "date";
  const first = said[1]?.replace(/^(start|end)s$/, "$1").replace(/^(open|clos)e?s$/, "$1ing");
  return first ? `${first} ${noun}` : noun;
}

/** "a delivery date"; a label that is no thing is quoted as the app shows it, "“How it is priced”". */
const labelled = (name: string, shown: string) =>
  asked(name) || name.startsWith("“") || /\b(at|on|by|from|to|until|since|in)$/.test(name)
    ? `“${shown}”`
    : article(name);

/** A field's rules on the record (record-rules.md) in words: who fills it, when it is fixed or required. */
function ruleNotes(f: FieldIR, condition: (where: Where) => string): string[] {
  return [
    ...(f.defaultMe
      ? [f.byApp ? "whoever adds it by default" : "whoever adds it, unless changed"]
      : []),
    ...(f.sequence ? ["numbered by the app, counting up"] : f.byApp ? ["not on the form"] : []),
    ...(f.locked === true
      ? ["cannot be changed later"]
      : f.locked
        ? [`cannot be changed when ${condition(f.locked)}`]
        : []),
    ...(f.requiredWhen ? [`required when ${condition(f.requiredWhen)}`] : []),
  ];
}

/** A condition in words: "status is published and pinned is yes". */
export function conditionWords(
  where: Where,
  own?: (
    field: string,
    value?: string,
  ) => { field?: string | undefined; value?: string | undefined },
): string {
  return Object.entries(where)
    .map(([k, v]) => {
      const value =
        typeof v === "boolean"
          ? valueWords(v)
          : v === "ME()"
            ? "you"
            : v === "not ME()"
              ? "not you"
              : listed(
                  [v].flat().map((x) => own?.(k, x).value ?? valueWords(x)),
                  "or",
                );
      return `${own?.(k).field ?? humanize(k).toLowerCase()} is ${value}`;
    })
    .join(" and ");
}

/** A condition's value in words: "yes", "published", "investigating or identified". */
function valueWords(v: string | boolean | string[]): string {
  if (typeof v === "boolean") return v ? "yes" : "no";
  return listed(
    (Array.isArray(v) ? v : [v]).map((x) => humanize(x).toLowerCase()),
    "or",
  );
}
