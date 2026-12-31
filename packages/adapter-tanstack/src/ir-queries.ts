// Questions the generator asks of the IR.
import {
  type AuthIR,
  channelsOf,
  type FieldIR,
  type ModelIR,
  modelAccess,
  type PageIR,
  pageAccess,
  pageModel,
  roleMay,
  type SpecIR,
  type StandardActionIR,
  type TimerIR,
  titleField,
  USER_MODEL,
  type UxIR,
} from "@smithable/core";
import { hasSignIn } from "./auth.js";

/** Whether the timer's late notifications need one claim per recipient during recovery. */
export function groupsLateNotices(ir: SpecIR, timer: TimerIR): boolean {
  return (
    timer.schedule.kind === "record" &&
    timer.schedule.offset?.direction === "after" &&
    ir.outgoing.some(
      (entry) => "timer" in entry.when && entry.when.timer === timer.name && channelsOf(entry),
    )
  );
}

/** Fields that refer to a user, e.g. an account manager. */
export function userFields(fields: FieldIR[] | ModelIR): FieldIR[] {
  return (Array.isArray(fields) ? fields : fields.fields).filter(
    (f) => f.type.kind === "relation" && f.type.model === USER_MODEL,
  );
}

/** The model of a crud page; only crud pages have a list to customize. */
export function crudModel(ir: SpecIR, page: PageIR): ModelIR {
  const model = pageModel(page);
  if (!model)
    throw new Error(`Page ${page.id} is a ${page.pattern.kind} page, not a list of records.`);
  return modelNamed(ir, model);
}

export function modelNamed(ir: SpecIR, name: string): ModelIR {
  const model = ir.models.find((m) => m.name === name);
  if (!model) throw new Error(`Unknown model ${name}`);
  return model;
}

/** Fields stored on the model itself: not lists of related records, not computed fields. */
export function storedFields(model: ModelIR): FieldIR[] {
  return model.fields.filter((f) => !(f.type.kind === "relation" && f.type.many) && !f.formula);
}

/** Fields a person sees for a record: stored and computed ones. */
export function shownFields(model: ModelIR): FieldIR[] {
  return model.fields.filter((f) => !(f.type.kind === "relation" && f.type.many));
}

/** The references a model holds, e.g. Order.customer. */
export function references(
  model: ModelIR,
): (FieldIR & { type: { kind: "relation"; model: string } })[] {
  return model.fields.filter(
    (f): f is FieldIR & { type: { kind: "relation"; model: string; many: false } } =>
      f.type.kind === "relation" && !f.type.many && f.type.model !== USER_MODEL,
  );
}

/**
 * The pages a model's records open on, in the order they are tried: those of everyone's records
 * before one of the viewer's own (`mine`), or after it for who is told of their own (`own`).
 */
export function recordPages(model: string, ir: SpecIR, own = false): PageIR[] {
  const pages = ir.pages.filter((p) => p.pattern.kind === "crud" && pageModel(p) === model);
  const rank = (p: PageIR) => (p.mine ? (own ? 0 : 3) : p.favorites === "only" ? 2 : 1);
  return pages.sort((a, b) => rank(a) - rank(b));
}

/** The first of the pages that a role, or a visitor (null), may open. */
export function firstOpen(pages: PageIR[], auth: AuthIR, who: string | null): PageIR | undefined {
  return pages.find((p) => {
    const rule = pageAccess(p, auth);
    return who === null ? rule.public : roleMay(rule, who);
  });
}

/** Whether a model's records open on several pages of an app with sign-in, so who asks decides. */
export const severalPages = (model: string, ir: SpecIR, auth: AuthIR | undefined): boolean =>
  auth !== undefined && hasSignIn(auth) && recordPages(model, ir).length > 1;

/**
 * Where a link on `from` to a model's records leads: the page itself when everyone who opens
 * `from` gets the same one (none: no link), or "asked" when it depends on who they are, which the
 * generated pageFor answers when the page is shown.
 */
export function doorTo(
  model: string,
  ir: SpecIR,
  auth: AuthIR | undefined,
  from: PageIR,
): PageIR | "asked" | undefined {
  return leadsTo(recordPages(model, ir), auth, from);
}

/** doorTo's answer for any pages, in the order they are tried. */
export function leadsTo(
  pages: PageIR[],
  auth: AuthIR | undefined,
  from: PageIR,
): PageIR | "asked" | undefined {
  if (!auth || !hasSignIn(auth)) return pages[0];
  const rule = pageAccess(from, auth);
  const found = new Set(
    [...rule.roles, ...(rule.public ? [null] : [])].map((who) => firstOpen(pages, auth, who)),
  );
  return found.size > 1 ? "asked" : [...found][0];
}

/**
 * The models with a trash, each with its list page (the first crud page of it): the Team page's
 * Trash shows them all (docs/design/admin.md).
 */
export function trashedLists(ir: SpecIR): { model: ModelIR; page: PageIR }[] {
  return ir.models.flatMap((model) => {
    const [page] = recordPages(model.name, ir);
    return model.trash && page ? [{ model, page }] : [];
  });
}

/** The users page the navigation shows: with it, the menu ends with an Admin group. */
export function adminPage(ir: SpecIR): PageIR | undefined {
  return ir.pages.find(
    (p) => p.pattern.kind === "users" && ir.navigation.some((m) => m.pages.includes(p.id)),
  );
}

/**
 * The references of a new record that a record page's related list fills in ("Add line" on an
 * invoice): to a model whose record page lists this one, and which has a page of its own.
 */
export function parentRefs(model: ModelIR, ir: SpecIR) {
  return references(model).flatMap((field) => {
    const parent = modelNamed(ir, field.type.model);
    const route = recordPages(parent.name, ir)[0]?.route;
    return route && lists(parent).some((l) => l.type.model === model.name)
      ? [{ field, route }]
      : [];
  });
}

/**
 * The related lists of a record's page that offer "Add <child>": the child has a page of its
 * own, and its new form fills in the reference back to the record (parentRefs).
 */
export function addable(model: ModelIR, ir: SpecIR, threads: string[] = []) {
  return lists(model).flatMap((list) => {
    const target = modelNamed(ir, list.type.model);
    const route = recordPages(target.name, ir)[0]?.route;
    const ref = parentRefs(target, ir).find((p) => p.field.type.model === model.name)?.field;
    // A thread adds by its reply box, an inline list by its empty row: no page of the related
    // model needed.
    return (route || threads.includes(list.name)) && ref ? [{ list, target, ref, route }] : [];
  });
}

/**
 * The related lists that are left out of a record's page while they are empty, for a viewer who
 * neither reads every record of that kind nor may add one: an empty list would say that there are
 * none, which only who reads them all is told. Only the lists some viewer of the page is such a
 * one for.
 */
export function unsaidLists(model: ModelIR, ir: SpecIR, auth: AuthIR) {
  const opens = ir.pages.filter((p) => pageModel(p) === model.name).map((p) => pageAccess(p, auth));
  const visitors = opens.some((rule) => rule.public);
  return lists(model).flatMap((list) => {
    const target = modelNamed(ir, list.type.model);
    const { read, create } = modelAccess(target, auth);
    if ((read.public && !read.where) || create.public) return [];
    const told = [...read.roles, ...create.roles];
    return visitors || opens.some((rule) => rule.roles.some((role) => !told.includes(role)))
      ? [{ list, target }]
      : [];
  });
}

/** A model's lists that one of its pages edits in place (`record.lists` inline, A 215). */
export function inlineLists(model: ModelIR, ir: SpecIR, ux: UxIR): string[] {
  return lists(model)
    .map((f) => f.name)
    .filter((name) =>
      ir.pages.some(
        (p) => pageModel(p) === model.name && ux.pages[p.id]?.lists?.[name] === "inline",
      ),
    );
}

/** A model's lists that one of its pages shows as a conversation (docs/design/conversation.md). */
export function threadLists(model: ModelIR, ir: SpecIR, ux: UxIR): string[] {
  return lists(model)
    .map((f) => f.name)
    .filter((name) =>
      ir.pages.some(
        (p) => pageModel(p) === model.name && ux.pages[p.id]?.lists?.[name] === "thread",
      ),
    );
}

/** The lists of related records a model shows, e.g. Customer.orders. */
export function lists(model: ModelIR): (FieldIR & { type: { kind: "relation"; model: string } })[] {
  return model.fields.filter(
    (f): f is FieldIR & { type: { kind: "relation"; model: string; many: true } } =>
      f.type.kind === "relation" && f.type.many,
  );
}

/** The data key of a stored field: references are stored as <name>Id. */
export function dataKey(field: FieldIR): string {
  return field.type.kind === "relation" ? `${field.name}Id` : field.name;
}

/** Whether a date field is a day or a moment. */
export function kindOfDate(model: ModelIR, field: string | undefined): "date" | "instant" {
  const type = model.fields.find((f) => f.name === field)?.type;
  return type?.kind === "scalar" && type.name === "date" ? "date" : "instant";
}

/** A field's column key by the field's name in the spec (the spec has already checked it). */
export function keyOf(model: ModelIR, name: string): string {
  return dataKey(model.fields.find((f) => f.name === name) as FieldIR);
}

/**
 * Whether a model is named by a long text (it has no short one: a message, by its words): its
 * title is then shown cut to its first line by the kit's titleOf, the API keeping the whole value.
 */
export function longTitle(model: ModelIR): boolean {
  const f = model.fields.find((x) => x.name === titleField(model));
  return f?.type.kind === "scalar" && (f.type.name === "text" || f.type.name === "markdown");
}

/** The field that names a related record; users are named by their name. */
export function relatedTitle(ir: SpecIR, model: string): string {
  return model === USER_MODEL ? "name" : titleField(modelNamed(ir, model));
}

/**
 * The key the kit reads a record's name under: its title field, or for a name made of parts
 * (docs/design/record-names.md) "$name", which the data functions set on the rows they return.
 */
export function shownTitleKey(ir: SpecIR, model: string): string {
  if (model === USER_MODEL) return "name";
  const m = modelNamed(ir, model);
  return composedName(m) ? "$name" : titleField(m);
}

/** Whether a model's name is made of parts, not one stored text field (today's title column). */
export function composedName(model: ModelIR): boolean {
  const parts = model.nameParts;
  if (!parts?.length) return false;
  if (parts.length > 1 || parts[0]?.through) return true;
  const f = model.fields.find((x) => x.name === parts[0]?.field);
  return !(f?.type.kind === "scalar" && ["string", "text", "markdown"].includes(f.type.name));
}

/** The first page of the app itself: not a landing or onboarding page. */
export function appStart(ir: SpecIR): PageIR | undefined {
  const inApp = (p: PageIR | undefined) =>
    p && p.pattern.kind !== "landing" && p.pattern.kind !== "onboarding";
  return (
    ir.navigation
      .flatMap((m) => m.pages)
      .map((id) => ir.pages.find((p) => p.id === id))
      .find(inApp) ?? ir.pages.find(inApp)
  );
}

/** Whether a form needs choices loaded: for references to records or users. */
export function hasChoices(model: ModelIR): boolean {
  return references(model).length + userFields(model).length > 0;
}

/** Whether a model's records can be marked as favorites (a crud page says so; marks need sign-in). */
export function hasFavorites(model: ModelIR, ir: SpecIR, auth: AuthIR): boolean {
  return (
    hasSignIn(auth) &&
    ir.pages.some((p) => p.pattern.kind === "crud" && p.pattern.model === model.name && p.favorites)
  );
}

/** The standard actions a page offers (docs/design/actions.md): on its records' pages. */
export function standardActions(page: PageIR, ir: SpecIR): StandardActionIR[] {
  return (page.actions ?? []).flatMap((name) =>
    ir.actions.filter(
      (a): a is StandardActionIR => a.name === name && !a.custom && !a.merge && !a.split,
    ),
  );
}

/** The splits a page offers (docs/design/intents.md §4): "Split…" on its records' pages. */
export function splitActions(page: PageIR, ir: SpecIR): StandardActionIR[] {
  return (page.actions ?? []).flatMap((name) =>
    ir.actions.filter(
      (a): a is StandardActionIR => a.name === name && !a.custom && a.split !== undefined,
    ),
  );
}

/** The merges a page offers (docs/design/intents.md §3): two picked in its list, or "Merge into…". */
export function mergeActions(page: PageIR, ir: SpecIR): StandardActionIR[] {
  return (page.actions ?? []).flatMap((name) =>
    ir.actions.filter(
      (a): a is StandardActionIR => a.name === name && !a.custom && a.merge !== undefined,
    ),
  );
}

/** A model's first stored field of one of these scalar kinds (a picture, a text), if any. */
export const scalarField = (model: ModelIR, ...kinds: string[]) =>
  model.fields.find((f) => !f.formula && f.type.kind === "scalar" && kinds.includes(f.type.name));
