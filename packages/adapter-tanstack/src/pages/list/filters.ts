// A list's filters: each field's condition, its control and its choices, and whether the viewer
// keeps some of the records.

import {
  type AuthIR,
  filterThrough,
  humanize,
  kebab,
  type ModelIR,
  modelAccess,
  type PageIR,
  pascal,
  type SpecIR,
  titleField,
  USER_MODEL,
} from "@smithable/core";
import { hasSignIn } from "../../auth.js";
import { wantedSql } from "../../data/helpers.js";
import {
  addressOwned,
  closedToVisitors,
  code,
  dataKey,
  inert,
  literal,
  longTitle,
  mineCondition,
  modelNamed,
  names,
  ownerKey,
  PICK_SEARCH_FROM,
  relatedTitle,
  said,
  scalarField,
  shownTitle,
  type Texts,
} from "../../shared.js";

export type Favorites = PageIR["favorites"];

/** Fields every model has, which a list may be filtered or sorted by too; `label` an expression. */
const AUTOMATIC: Record<string, { key: string; label: string }> = {
  createdAt: { key: "createdAt", label: "w.addedAt" },
  updatedAt: { key: "updatedAt", label: "w.changedAt" },
};

/**
 * A list's filters (marketplace.md §2.2): each field's condition in the server function, its
 * control for the kit's Filters, and the choices a reference filter offers. References to
 * people who sign in (owner) are not filters yet: listing them would show every user's name.
 */
/**
 * Whether the viewer keeps some of a model's records, as the update rule says (show-window.md §5):
 * display only, for the window's filter; the server decides what each person is given.
 */
export function keeping(model: ModelIR, auth?: AuthIR): string {
  const write = auth && hasSignIn(auth) ? modelAccess(model, auth).write : undefined;
  if (!write) return "false";
  const roles = write.among ? write.roles.filter((r) => write.among?.includes(r)) : write.roles;
  if (write.owner)
    return write.among
      ? `viewer != null && ${JSON.stringify(write.among)}.includes(viewer.role)`
      : "viewer != null";
  return `viewer != null && ${JSON.stringify(roles)}.includes(viewer.role)`;
}

/**
 * The fields a filter has nothing to sort out by for some of a list's viewers, as the read rule gives
 * them one value only (`public: read: - Session: { where: { listed: true } }`), and who reads more:
 * the roles that read every record, and whoever may have records of their own.
 */
export function fixedFor(model: ModelIR, auth?: AuthIR): { fields: string[]; more: string } {
  if (!auth) return { fields: [], more: "false" };
  const { read, create } = modelAccess(model, auth);
  const fields = Object.entries(read.where ?? {}).flatMap(([name, want]) =>
    Array.isArray(want) && want.length > 1 ? [] : [name],
  );
  if (!hasSignIn(auth)) return { fields, more: "false" };
  if (read.owner && (model.ownerKind || create.public)) return { fields, more: "viewer != null" };
  const roles = auth.roles
    .map((r) => r.name)
    .filter((r) => read.roles.includes(r) || (read.owner && create.roles.includes(r)));
  return { fields, more: `viewer != null && ${JSON.stringify(roles)}.includes(viewer.role)` };
}

export function filterCode(
  page: PageIR,
  model: ModelIR,
  t: Texts,
  ir: SpecIR,
  favorites?: Favorites,
  ownOnly?: boolean,
  /** The records whose conversation has a message the viewer has not read (conversation.md §1). */
  unread?: boolean,
  /** The filters shown when the list is first reached (the ux file); the rest fold. */
  shown?: string[],
  /** How a filter on a reference is picked (the ux file's filters.pick); unsaid, by the count. */
  pick?: Record<string, "list" | "search">,
  /** Every choice and reference as chips, however many values (the ux file's filters.look). */
  look?: "chips",
  auth?: AuthIR,
) {
  const n = names(model, t);
  // A filter by records visitors may not read has no choices for them, and is not drawn; the page
  // itself refuses them when its own records are such.
  const unreadBy = (target: ModelIR) =>
    !closedToVisitors(page, model, auth) && closedToVisitors(page, target, auth);
  const forReaders = (target: ModelIR, choices: string) =>
    unreadBy(target) ? `viewer ? ${choices} : undefined` : choices;
  const hiddenFor = (target: ModelIR, option: string) =>
    unreadBy(target) ? { hidden: code(`!${option}`) } : {};
  const chips = look === "chips" ? { chips: true } : {};
  const conditions: string[] = [];
  // What the server function works out before its query (a filter's count and its chosen records),
  // and the server functions a filter's search calls (A 208).
  const prelude: string[] = [];
  const picks: string[] = [];
  const controls: Record<string, unknown>[] = [];
  // A date filter's relative values are read in the app's time zone.
  let dated = false;
  // The model's own dates among the filters: upcoming and past may order the list by one.
  const dates: string[] = [];
  const fold = (name: string) => (shown && !shown.includes(name) ? { folded: true } : {});
  const options: string[] = [];
  const modules: { module: string; data: string }[] = [];
  let ranges = false;
  // A related model titled by a long text: its names are cut by the kit's titleOf.
  let titles = false;
  // A field that refers to a person, as a filter.
  let people = false;
  let lists = false;
  // A chips filter on the model's own choice field: its labels come from the model's module.
  let choices = false;
  let subSelects = false;
  let liveThrough = false;
  let toggles = false;
  // A yes/no that may be left empty: No finds those too (wantedSql).
  let blanks = false;
  let own = false;
  let mine = false;
  // Whose a record is stands in a column of its own: else the model's data says it.
  const ownColumn = !addressOwned(model) && model.ownerKind !== "through";
  // The viewer's saved records (marketplace.md §2.3): always (only), or in the Saved view.
  if (favorites) {
    lists = true;
    const savedOnly = `inArray(${n.table}.id, saved)`;
    conditions.push(
      favorites === "only" ? savedOnly : `data.view === "saved" ? ${savedOnly} : undefined`,
    );
  }
  // A page of only the viewer's own records (mine: true): always, so no Mine toggle there.
  if (ownOnly) {
    // An address owner, and records owned through another: the model's own condition.
    if (!ownColumn) {
      own = true;
      conditions.push(`viewer ? ${mineCondition(model, n)} : sql\`false\``);
    } else {
      toggles = true;
      conditions.push(`eq(${n.table}.${ownerKey(model)}, viewer?.id ?? "")`);
    }
  }
  if (unread) {
    conditions.push(`data.f?.unread === "1" ? ${n.data}.unread(viewer) : undefined`);
    controls.push({ name: "unread", label: code("w.unread"), kind: "unread" });
  }
  // Where records stand in their show window, for those who keep them (show-window.md §5): a
  // visitor is only given what is on show, so the filter is not theirs.
  if (model.window) {
    const title = t.window(model).title;
    conditions.push(`data.f?.window ? ${n.data}.standing(data.f.window) : undefined`);
    controls.push({
      name: "window",
      label: code(title ? said(t, title) : "w.onShow"),
      kind: "chips",
      keepers: true,
      options: code(
        '[{ value: "shown", label: w.onShowNow }, { value: "coming", label: w.onShowComing }, { value: "ended", label: w.onShowEnded }]',
      ),
    });
  }
  for (const name of page.filters ?? []) {
    if (name === "owner" && ownOnly) continue;
    // One reference away (reports.md §2.1): the condition on the related table, as a sub-select,
    // so the list's own query stays as it is.
    if (name.includes(".")) {
      const away = filterThrough(model, name, ir.models);
      if ("problem" in away) continue;
      const tn = names(away.target, t);
      const value = `data.f?.[${JSON.stringify(name)}]`;
      const far = `${tn.table}.${dataKey(away.field)}`;
      // Only the related records this viewer may read, and not those in the trash.
      const through = (condition: string, when = value) =>
        `${when} ? inArray(${n.table}.${dataKey(away.through)}, db.select({ id: ${tn.table}.id }).from(${tn.table}).where(and(${condition}, ${tn.data}.readable(viewer)${away.target.trash ? `, isNull(${tn.table}.deletedAt)` : ""}))) : undefined`;
      modules.push({ module: `#/generated/${kebab(away.target.name)}.server`, data: tn.data });
      if (away.target.trash) liveThrough = true;
      const near = t.field(model, away.through).label ?? humanize(away.through.name);
      const farLabel = (
        t.field(away.target, away.field).label ?? humanize(away.field.name)
      ).toLowerCase();
      const label = t.translated
        ? code(`${said(t, near)} + ": " + ${said(t, farLabel)}`)
        : `${near}: ${farLabel}`;
      subSelects = true;
      lists = true;
      const type = away.field.type;
      if (type.kind === "choice") {
        conditions.push(
          through(
            `inArray(${far}, ${value}.split(",").filter((v) => ${literal(type.values)}.includes(v)) as (${type.values.map((v) => JSON.stringify(v)).join(" | ")})[])`,
          ),
        );
        controls.push({
          name,
          label,
          kind: "chips",
          ...chips,
          options: code(
            `${tn.ui}.fields.find((f) => f.name === ${JSON.stringify(dataKey(away.field))})?.choices`,
          ),
          ...fold(name),
        });
        modules.push({ module: tn.module, data: tn.ui });
      } else if (type.kind === "relation") {
        const related = modelNamed(ir, type.model);
        const rn = names(related, t);
        const title = relatedTitle(ir, related.name);
        if (longTitle(related)) titles = true;
        modules.push({ module: `#/generated/${kebab(related.name)}.server`, data: rn.data });
        conditions.push(
          through(`inArray(${far}, ${value}.split(",").map(Number).filter(Number.isInteger))`),
        );
        const option = `"${name}"`;
        options.push(
          `${option}: ${forReaders(related, `(await ${rn.data}.list(viewer)).map((r) => ({ value: String(r.id), label: ${shownTitle(related, `r.${title}`)} }))`)}`,
        );
        controls.push({
          name,
          label,
          kind: "chips",
          ...chips,
          options: code(`options[${option}]`),
          ...hiddenFor(related, `options[${option}]`),
          ...fold(name),
        });
      } else if (type.kind === "scalar" && type.name === "bool") {
        toggles = true;
        if (!away.field.required) blanks = true;
        conditions.push(
          through(
            `${value} === "true" ? ${wantedSql(far, true)} : ${wantedSql(far, false, away.field)}`,
            `(${value} === "true" || ${value} === "false")`,
          ),
        );
        controls.push({ name, label, kind: "toggle", ...fold(name) });
      } else if (type.kind === "scalar") {
        ranges = true;
        const kind = type.name;
        const when = kind === "date" || kind === "datetime";
        if (when) dated = true;
        const how = kind === "date" ? '"date"' : kind === "datetime" ? '"instant"' : '"number"';
        const range = `inRange(${far}, ${value}, ${how}${kind === "money" ? ", 100" : when ? ", 1, personZone(app.timeZone)" : ""})`;
        // A range the address cannot read, or All, is no condition: every record stays.
        conditions.push(through(range, `${value} && ${range}`));
        controls.push({
          name,
          label,
          kind: "range",
          input: when ? "date" : "number",
          ...(kind === "datetime" ? { moments: true } : {}),
          ...fold(name),
        });
      }
      continue;
    }
    // The owner: a "Mine" toggle for those signed in, never a list of people.
    if (name === "owner") {
      mine = true;
      if (ownColumn) toggles = true;
      conditions.push(
        `data.f?.owner === "mine" && viewer ? ${mineCondition(model, n)} : undefined`,
      );
      controls.push({ name, label: code("w.mine"), kind: "mine", ...fold(name) });
      continue;
    }
    const auto = AUTOMATIC[name];
    const field = model.fields.find((f) => f.name === name);
    const value = `data.f?.${name}`;
    if (auto) {
      ranges = true;
      dated = true;
      dates.push(name);
      conditions.push(
        `${value} ? inRange(${n.table}.${auto.key}, ${value}, "instant", 1, personZone(app.timeZone)) : undefined`,
      );
      controls.push({
        name,
        label: code(auto.label),
        kind: "range",
        input: "date",
        moments: true,
        ...fold(name),
      });
      continue;
    }
    if (!field) continue;
    const label = code(said(t, t.field(model, field).label ?? humanize(field.name)));
    if (field.type.kind === "choice") {
      lists = true;
      choices = true;
      const values = field.type.values;
      conditions.push(
        `${value} ? inArray(${n.table}.${dataKey(field)}, ${value}.split(",").filter((v) => ${literal(values)}.includes(v)) as (${values.map((v) => JSON.stringify(v)).join(" | ")})[]) : undefined`,
      );
      // The choices' labels as the model's module has them.
      controls.push({
        name,
        label,
        kind: "chips",
        ...chips,
        options: code(
          `${n.ui}.fields.find((f) => f.name === ${JSON.stringify(dataKey(field))})?.choices`,
        ),
        ...fold(name),
      });
    } else if (
      field.type.kind === "relation" &&
      !field.type.many &&
      field.type.model !== USER_MODEL
    ) {
      lists = true;
      const target = modelNamed(ir, field.type.model);
      const tn = names(target, t);
      const title = relatedTitle(ir, target.name);
      if (longTitle(target)) titles = true;
      modules.push({ module: `#/generated/${kebab(target.name)}.server`, data: tn.data });
      const column = `${n.table}.${dataKey(field)}`;
      const ids = `${value}.split(",").map(Number).filter(Number.isInteger)`;
      // The related records the viewer may read, by their names.
      // With chips, a related record's picture on its chip when its model has one.
      const picture = look === "chips" ? scalarField(target, "picture") : undefined;
      const hidden = hiddenFor(target, `options.${name}`);
      const all = `(await ${tn.data}.list(viewer)).map((r) => ({ value: String(r.id), label: ${shownTitle(target, "r." + title)}${picture ? `, picture: r.${dataKey(picture)} ? \`/files/${kebab(target.name)}/\${r.id}/${picture.name}?v=\${r.${dataKey(picture)}.file.slice(-29, -5)}\` : undefined, generated: r.${dataKey(picture)}?.generated === true, kind: r.${dataKey(picture)}?.kind` : ""} }))`;
      const how = pick?.[name];
      if (how === "list" || titleField(target) === "id") {
        // Said to be a list (the ux file's filters.pick), or titled by number: every related
        // record the viewer may read, as chips.
        conditions.push(`${value} ? inArray(${column}, ${ids}) : undefined`);
        options.push(`${name}: ${forReaders(target, all)}`);
        controls.push({
          name,
          label,
          kind: "chips",
          ...chips,
          options: code(`options.${name}`),
          ...hidden,
          ...fold(name),
        });
      } else {
        // Many related records (A 208): counted, not listed, and found as the person types; the
        // chosen ones named, each one the viewer may read (an id that is not one clears itself).
        const v = `pick${pascal(name)}`;
        prelude.push(
          `const ${v}Many = ${how === "search" ? "true" : `${tn.data}.pickCount(viewer) >= ${PICK_SEARCH_FROM}`};`,
          `const ${v}Chosen = ${v}Many && ${value} ? ${tn.data}.pick(viewer, "", ${ids}) : [];`,
        );
        conditions.push(
          `${v}Many ? (${v}Chosen.length ? inArray(${column}, ${v}Chosen.map((r) => Number(r.value))) : undefined) : ${value} ? inArray(${column}, ${ids}) : undefined`,
        );
        options.push(
          `${name}: ${forReaders(target, `${unreadBy(target) ? "(" : ""}${v}Many ? ${v}Chosen : ${all}${unreadBy(target) ? ")" : ""}`)}`,
          `${name}Search: ${v}Many`,
        );
        picks.push(`
/** The ${inert(tn.pluralLabel.toLowerCase())} the viewer may read whose name has the text, for the ${name} filter (a few). */
const ${v} = createServerFn()
  .validator((data: { text?: unknown }) => ({ text: String(data?.text ?? "").slice(0, 100) }))
  .handler(async ({ data }) => asPerson(async () => ${tn.data}.pick(await currentViewer(), data.text)));
`);
        controls.push({
          name,
          label,
          kind: "chips",
          ...chips,
          options: code(`options.${name}`),
          ...hidden,
          search: code(
            `options.${name}Search ? (text: string) => ${v}({ data: { text } }) : undefined`,
          ),
          ...fold(name),
        });
      }
    } else if (
      field.type.kind === "relation" &&
      !field.type.many &&
      field.type.model === USER_MODEL
    ) {
      // A person (record-rules.md §6): "me" is the viewer, "none" nobody, else a person; any of
      // them, as chips together.
      people = true;
      const column = `${n.table}.${dataKey(field)}`;
      conditions.push(
        `${value} ? or(...${value}.split(",").map((v) => (v === "me" ? eq(${column}, viewer?.id ?? "") : v === "none" ? isNull(${column}) : eq(${column}, v)))) : undefined`,
      );
      // The people by name, only for a role that may change everyone's (T3261): anyone else
      // gets Mine and Unassigned.
      options.push(`${name}: ${n.data}.people(viewer) ?? []`);
      controls.push({
        name,
        label,
        kind: "person",
        ...chips,
        options: code(`options.${name}`),
        ...fold(name),
      });
    } else if (field.type.kind === "scalar") {
      const kind = field.type.name;
      if (["int", "decimal", "money", "date", "datetime"].includes(kind)) {
        ranges = true;
        const how = kind === "date" ? '"date"' : kind === "datetime" ? '"instant"' : '"number"';
        if (kind === "date" || kind === "datetime") {
          dated = true;
          dates.push(name);
        }
        conditions.push(
          `${value} ? inRange(${n.table}.${dataKey(field)}, ${value}, ${how}${kind === "money" ? ", 100" : kind === "date" || kind === "datetime" ? ", 1, personZone(app.timeZone)" : ""}) : undefined`,
        );
        controls.push({
          name,
          label,
          kind: "range",
          input: kind === "date" || kind === "datetime" ? "date" : "number",
          ...(kind === "datetime" ? { moments: true } : {}),
          ...fold(name),
        });
      } else if (kind === "bool") {
        toggles = true;
        if (!field.required) blanks = true;
        const column = `${n.table}.${dataKey(field)}`;
        conditions.push(
          `${value} === "true" ? ${wantedSql(column, true)} : ${value} === "false" ? ${wantedSql(column, false, field)} : undefined`,
        );
        controls.push({ name, label, kind: "toggle", ...fold(name) });
      }
    }
  }
  // "Sort by": each field both ways, in words that fit its kind (the kit's bothWays).
  const sorts = (page.sortable ?? []).map((name) => {
    const auto = AUTOMATIC[name];
    const field = model.fields.find((f) => f.name === name);
    const label =
      auto?.label ?? said(t, field ? (t.field(model, field).label ?? humanize(field.name)) : name);
    const key = auto?.key ?? (field ? dataKey(field) : name);
    const kind = auto ? "date" : field?.type.kind === "scalar" ? field.type.name : "string";
    const way = ["int", "decimal", "money"].includes(kind)
      ? ', "number"'
      : ["date", "datetime"].includes(kind)
        ? ', "date"'
        : "";
    return `...bothWays(${JSON.stringify(key)}, ${label}${way})`;
  });
  return {
    conditions,
    controls,
    options,
    prelude,
    picks,
    modules,
    sorts,
    dates,
    // A table's sortable columns, by the field's name: their key in the address.
    headers: Object.fromEntries(
      (page.sortable ?? []).flatMap((name) => {
        const field = model.fields.find((f) => f.name === name);
        return field ? [[name, dataKey(field)]] : [];
      }),
    ) as Record<string, string>,
    names: [
      ...(unread ? ["unread"] : []),
      ...(model.window ? ["window"] : []),
      ...(page.filters ?? []).filter((name) => !(ownOnly && name === "owner")),
    ],
    columns: (page.sortable ?? []).map((name) => {
      const field = model.fields.find((f) => f.name === name);
      const key = AUTOMATIC[name]?.key ?? (field ? dataKey(field) : name);
      return `${key}: ${n.table}.${key}`;
    }),
    mine,
    unread,
    windowed: Boolean(model.window),
    favorites,
    defaults: page.defaultFilter,
    imports: {
      ranges,
      dated,
      lists,
      choices,
      subSelects,
      liveThrough,
      titles,
      people,
      toggles,
      blanks,
      own,
    },
  };
}
