// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).
import {
  type AnalyticsSetting,
  type AuthIR,
  type ContentIR,
  camel,
  closedLists,
  type DrawingIR,
  type FieldContent,
  type FieldIR,
  humanize,
  kebab,
  type ModelIR,
  type NumberFormat,
  type PageIR,
  type PersonIR,
  pageAccess,
  pascal,
  plural,
  type SamplesIR,
  type SectionContent,
  type SpecIR,
  type SpecPlugin,
  several,
  snake,
  type ThemeIR,
  type UxIR,
  uniqueScope,
} from "@smithable/core";
import "./auth.js";
import {
  composedName,
  dataKey,
  keyOf,
  longTitle,
  modelNamed,
  references,
  userFields,
} from "./ir-queries.js";
import { momentCode } from "./moments.js";
import { addressOwned, addressOwnedForm, closedToVisitors, ownerKey } from "./owners.js";
import { attr, literal, templateText } from "./text.js";

export {
  addable,
  adminPage,
  appStart,
  composedName,
  crudModel,
  dataKey,
  groupsLateNotices,
  hasChoices,
  hasFavorites,
  inlineLists,
  keyOf,
  kindOfDate,
  lists,
  longTitle,
  mergeActions,
  modelNamed,
  parentRefs,
  recordPages,
  references,
  relatedTitle,
  scalarField,
  shownFields,
  shownTitleKey,
  splitActions,
  standardActions,
  storedFields,
  threadLists,
  trashedLists,
  unsaidLists,
  userFields,
} from "./ir-queries.js";
export {
  activityRule,
  addressFrom,
  addressOwned,
  addressOwnedForm,
  askedPage,
  askPage,
  closedToVisitors,
  creatorOwned,
  doorTo,
  firstOpen,
  guard,
  leadsTo,
  makesNone,
  mineCondition,
  opensAsked,
  ownCondition,
  ownerArg,
  ownerExpr,
  ownerInsert,
  ownerKey,
  ownerNamed,
  ownerNamedBySome,
  ownerOf,
  severalPages,
  withOwner,
} from "./owners.js";
export {
  attr,
  type Called,
  code,
  commentText,
  dropUnused,
  dropUnusedImports,
  Getter,
  importedAs,
  importList,
  indent,
  inert,
  literal,
  paramsUsed,
  quotedText,
  sqlText,
  templateText,
  withOwnNames,
  withoutComments,
} from "./text.js";

/**
 * Who owns a file (ARCHITECTURE §6.4). "scaffold" files are created once and then belong
 * to the project and its tools, e.g. pnpm adds supply-chain exceptions to pnpm-workspace.yaml.
 */
export type Zone = "generated" | "kit" | "scaffold" | "custom";

export interface GeneratedFile {
  path: string;
  content: string;
  zone: Zone;
}

/** What every generator gets: the IR, its texts, sign-in, presentation and the options. */
export interface GenContext {
  /** The spec page behind each route and its supporting modules. */
  pageOf?: Map<string, PageIR>;
  ir: SpecIR;
  t: Texts;
  auth: AuthIR;
  ux: UxIR;
  options: GenerateOptions;
}

/**
 * The files one part of the spec generates (ARCHITECTURE §5.1), like a section registers its
 * schema and operations: generateApp runs each and adds app-wide files around them.
 */
export interface SectionGenerator {
  /** Kit parts selected by the spec, or by the app's imports if there is no spec predicate. */
  kit?: { files: string[]; used?: (ctx: GenContext) => boolean }[];
  files(ctx: GenContext): GeneratedFile[];
}

export interface GenerateOptions {
  /** The Smithable version recorded in smithable.lock. */
  smithableVersion: string;
  /** Template inventory fingerprint supplied by the host; absent in older generated projects. */
  kitRevision?: string;
  /** Fingerprint of the generator's own built code, supplied by the host like the kit's. */
  generatorRevision?: string;
  /** The ids of the fixes the engine carries (fixes/README.md), supplied by the host. */
  fixes?: string[];
  /** Visible text from smithable.content.yml; anything missing is derived from names. */
  content?: ContentIR;
  auth: AuthIR;
  /** Pages with a custom component in src/custom/pages/ (found by the host). */
  customPages?: string[];
  /** Kit module paths imported by the app's existing custom code (found by the host). */
  customKitModules?: readonly string[];
  /** The project's newest migration has the payments' tables: they stay without an entry. */
  keepsPayments?: boolean;
  /** Sections of the project's own with a load file beside their component (found by the host). */
  sectionLoads?: string[];
  /** Pages of the project's own with one, by component (found by the host). */
  pageLoads?: string[];
  /**
   * The spec files in their order (smithable.yml, auth, ux, content, context, languages), for the
   * app card's version and AI policy (docs/design/app-card.md); the host reads them.
   */
  cardFiles?: { name: string; text: string }[];
  /** Presentation from smithable.ux.yml: theme, table columns, form field order. */
  ux?: UxIR;
  /** The project's own themes (themes/<name>.yml), which the ux file's preset may name. */
  themes?: ThemeIR[];
  /** The project's drawings (drawings/<name>.yml), which a section's look may name. */
  drawings?: DrawingIR[];
  /** Project plugins: their extra files (ARCHITECTURE §5.1). */
  plugins?: SpecPlugin[];
  /** Libraries for custom code, from smithable.context.yml: name → exact version. */
  packages?: Record<string, string>;
  /** The counter of visits smithable.context.yml names (docs/design/analytics.md). */
  analytics?: AnalyticsSetting;
  /** The payment provider smithable.context.yml names (docs/design/payments.md §3.5); the fake unsaid. */
  paymentProvider?: "stripe" | "mollie" | "fake";
  /** The project's sample records (samples/<Model>.yml), seeded instead of generated ones. */
  samples?: SamplesIR;
  /** The project's sample users (samples/people.yml): development users the door acts as. */
  people?: PersonIR[];
}

export const HEADER =
  "// Generated by Smithable from smithable.yml. Do not edit: this file is overwritten on every change.\n";

/**
 * A page's title as the app shows it: its own in smithable.content.yml, else its name in words.
 * Exported for tools that check an app against its files (sampleusers' derive), so they read the
 * rule here instead of repeating it.
 */
export const pageTitle = (content: ContentIR, id: string): string =>
  content.pages[id]?.title ?? humanize(id);

/** Visible text: from smithable.content.yml when given there, otherwise derived from names. */
export function texts(content: ContentIR) {
  return {
    /** The app is in other languages too: its texts are read in the language now (languages.md §4). */
    translated: Boolean(content.languages?.length),
    /** The app's language: the kit's words and the page's `lang` follow it. */
    language: content.language,
    /** The app's mark as a prop of the shell or the landing frame (its file's address), or nothing. */
    logoSrc: content.logo ? `/${content.logo.src}` : undefined,
    logo: content.logo ? ` logo=${attr(`/${content.logo.src}`)}` : "",
    /** The tab's icon: the app's mark when it has one, else the generated one with its initial. */
    icon: content.logo
      ? { rel: "icon", href: `/${content.logo.src}` }
      : { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    /** The firm's own details (`business`), when the content file has them. */
    business: content.business,
    /** An action's button and page title: its label, else its name in words. */
    action: (action: { name: string }) =>
      content.actions[action.name]?.label ?? humanize(action.name),
    /** What an action does, in the app's words: its button's tooltip and its dialog's line. */
    actionHelp: (action: { name: string }) => content.actions[action.name]?.help,
    /** What an action that asks first asks (record-documents.md §6), with its placeholders. */
    actionConfirm: (action: { name: string }) => content.actions[action.name]?.confirm,
    modelLabel: (model: ModelIR) => content.models[model.name]?.label ?? humanize(model.name),
    modelPluralLabel: (model: ModelIR) => {
      const own = content.models[model.name];
      return own?.pluralLabel ?? several(own?.label ?? humanize(model.name));
    },
    field: (model: ModelIR, field: FieldIR): FieldContent =>
      content.models[model.name]?.fields[field.name] ?? {},
    /** The reservation block's words for a model with a capacity, as props: only those given. */
    reserve: (model: ModelIR) =>
      Object.entries(content.models[model.name]?.reserve ?? {})
        .map(([key, text]) => ` ${key}Label=${attr(text)}`)
        .join(""),
    /**
     * The maker's word for From, as windowMark's last argument: read from the model's ui, in the
     * language now; nothing when the kit's word stands (show-window.md §9).
     */
    windowFrom: (model: ModelIR, ui: string) =>
      content.models[model.name]?.window?.from
        ? `, undefined, ${ui}.fields.find((f) => f.name === "windowFrom")?.label`
        : "",
    /** A show window's words the maker gave (show-window.md §9): title, from, until; the kit's otherwise. */
    window: (model: ModelIR): { title?: string; from?: string; until?: string } =>
      content.models[model.name]?.window ?? {},
    pageTitle: (id: string) => pageTitle(content, id),
    /** A page's words as src/generated/pages.ts has them (`pageUi`), only those given. */
    page: (id: string) => {
      const own = content.pages[id];
      return {
        title: pageTitle(content, id),
        ...(own?.subtitle ? { subtitle: own.subtitle } : {}),
        ...(own?.description ? { description: own.description } : {}),
      };
    },
    /** A page's title in a generated file: read from `pageUi`, which has it once. */
    pageTitleOf: (id: string) => `pageUi[${JSON.stringify(id)}].title`,
    /** A route's head: its tab title and description, made by src/generated/pages.ts. */
    head: (page: PageIR) => `  head: () => pageHead(${JSON.stringify(page.id)}),\n`,
    /** A page header's title and subtitle props, read from `pageUi`. */
    pageHeader(id: string, indent = 8) {
      return `title={${this.pageTitleOf(id)}}${this.pageSubtitle(id, indent)}`;
    },
    /** The subtitle prop of a page's header on its own line (indented so), or nothing. */
    pageSubtitle: (id: string, indent = 8) =>
      content.pages[id]?.subtitle
        ? `\n${" ".repeat(indent)}subtitle={pageUi[${JSON.stringify(id)}].subtitle}`
        : "",
    /** A landing section's or dashboard tile's texts. */
    section: (page: string, name: string): SectionContent =>
      content.pages[page]?.sections?.[name] ?? {},
    /** A form section's heading, from smithable.content.yml (pages.<page>.form.sections.<name>). */
    formSection: (page: string, name: string) => content.pages[page]?.formSections?.[name] ?? {},
    /** A crud page's document's words (record-documents.md §4.1): only those given. */
    document: (page: string) => content.pages[page]?.document ?? {},
    /** A privacy page's facts only the maker knows (legal-page.md §6.2). */
    privacy: (page: string) => content.pages[page]?.privacy ?? {},
    /** A calculator field's label and help: the page's, or a landing section's. */
    calculatorField: (page: string, field: string, section?: string): FieldContent =>
      (section
        ? content.pages[page]?.sections?.[section]?.fields?.[field]
        : content.pages[page]?.fields?.[field]) ?? {},
    /** A link to a section in the site's menu: its own short words, else the section's name in words. */
    sectionLinkLabel: (page: string, section: string) =>
      content.pages[page]?.sections?.[section]?.menu ?? humanize(section),
    /** A menu's label as its author wrote it; menuLabel makes one of its name without. */
    ownMenuLabel: (name: string) => content.menus[name]?.label,
    menuLabel: (name: string) =>
      content.menus[name]?.label ?? (name === "main" ? undefined : humanize(name)),
  };
}

export type Texts = ReturnType<typeof texts>;

/** A text of the maker's as an expression: read in the language now where the app has several. */
export const said = (t: Texts, text: string): string =>
  t.translated ? `tx(${JSON.stringify(text)})` : JSON.stringify(text);

/** A text as a JSX attribute or inside a generated template literal. */
export const saidAttr = (t: Texts, text: string) =>
  t.translated ? `{${said(t, text)}}` : attr(text);

export const saidInTemplate = (t: Texts, text: string) =>
  t.translated ? `\${${said(t, text)}}` : templateText(text);

/** The model's Drizzle table variable and SQL table name. */
export function tableNames(model: ModelIR) {
  const pluralName = plural(model.name);
  return { table: camel(pluralName), sqlTable: snake(pluralName) };
}

/**
 * How generated code refers to a model's table: through the schema namespace
 * (`import * as schema from "#/db/schema"`), so no local can shadow it, whatever the model is
 * called (a model named Row has the table rows).
 */
export const tableRef = (model: ModelIR) => `schema.${tableNames(model).table}`;

/** Whether a field holds a calendar date or an instant. */
export const isDated = (field: FieldIR) =>
  field.type.kind === "scalar" && (field.type.name === "date" || field.type.name === "datetime");

/** The namespace import that tableRef needs. */
export const SCHEMA_IMPORT = 'import * as schema from "#/db/schema";';

// Names derived from a model, used consistently across files.
export function names(model: ModelIR, t: Texts) {
  const pluralName = plural(model.name);
  const own = camel(model.name);
  const { table, sqlTable } = tableNames(model);
  return {
    /** The table as generated code refers to it; `tableKey` is its name, e.g. for db.query. */
    table: `schema.${table}`,
    sqlTable,
    tableKey: table,
    ui: `${own}Ui`,
    schema: `${own}Schema`,
    /** The record's settable values: what a form sends plus what the app fills (an action's set). */
    settable: `${own}Settable`,
    list: `list${pascal(pluralName)}`,
    get: `get${model.name}`,
    create: `create${model.name}`,
    update: `update${model.name}`,
    remove: `delete${model.name}`,
    removeMany: `delete${pascal(pluralName)}`,
    /** What would show no record once they are deleted (docs/design/delete-together.md). */
    cleared: `clearedWith${pascal(pluralName)}`,
    deleteRule: `${own}DeleteRule`,
    module: `#/generated/${kebab(model.name)}`,
    options: `${own}Options`,
    formOptions: `${own}FormOptions`,
    ownerOptions: `${own}OwnerOptions`,
    /** The people its User fields can hold, for whom may see them (T3261). */
    userOptions: `${own}UserOptions`,
    windowOptions: `${own}WindowOptions`,
    access: `${own}Access`,
    /** The roles that write on our side of a conversation of its records (support-portal-path.md §4). */
    ours: `${own}Ours`,
    data: `${own}Data`,
    values: `${model.name}Values`,
    settableValues: `${model.name}Settable`,
    label: t.modelLabel(model),
    pluralLabel: t.modelPluralLabel(model),
  };
}

/**
 * Conditions, as code, for the records of a model that are there: not in the trash (trash.md), and
 * not waiting for their payment (payments.md §3.2). What each reader may read comes on top.
 */
export const there = (model: ModelIR, table: string): string[] => [
  ...(model.trash ? [`isNull(${table}.deletedAt)`] : []),
  ...(model.heldByPayment ? [`isNull(${table}.payHeldAt)`] : []),
];

/** How a field's number is written: as it says, and a number counting up plain, since it names its record. */
export const numberFormatOf = (field: FieldIR): NumberFormat | undefined =>
  field.numberFormat ?? (field.sequence ? "plain" : undefined);

/** Several conditions as one, as code. */
export const allOf = (conditions: string[]): string =>
  conditions.length > 1 ? `and(${conditions.join(", ")})` : (conditions[0] ?? "undefined");

/**
 * A literal as code, as the app stores it: an amount in cents, a date and time as a Date (on the
 * app's clock, `timeZone`; its file then needs momentImports), else JSON.
 */
export function storedLiteral(
  field: FieldIR,
  value: unknown,
  timeZone: string | undefined,
): string {
  const scalar = field.type.kind === "scalar" ? field.type.name : undefined;
  if (scalar === "money") return String(Math.round(Number(value) * 100));
  if (scalar === "datetime") return momentCode(String(value), timeZone);
  return JSON.stringify(value);
}

/**
 * A crud page's routes drawn inside a data page (an admin view of every model): the list's
 * heading is the model's, its links stay inside the page, and its list shows the newest
 * `LIMIT` records. Absent for ordinary crud pages, whose files do not change.
 */
export interface Within {
  /** The data page's route, e.g. /admin. */
  base: string;
  /** The models the data page shows. */
  models: string[];
}

/** How many records a data page's list shows: the newest; a note says when there are more. */
export const DATA_LIMIT = 500;

/** Where a model's records live inside a data page, e.g. /admin/order-lines. */
export function dataRoute(within: Within, model: string): string {
  return join(within.base, kebab(plural(model)));
}

/** A record's title as generated code shows it: a long one cut by the kit's titleOf. */
export function shownTitle(model: ModelIR, expr: string): string {
  return longTitle(model) ? `titleOf(${expr})` : `String(${expr})`;
}

/** A name from a displayed row, where the data functions have already resolved its parts. */
export function shownRowTitle(model: ModelIR, row: string): string {
  const title = titleField(model);
  const name = composedName(model)
    ? `("$name" in ${row} && typeof ${row}.$name === "string" ? ${row}.$name.trim() : "")`
    : longTitle(model)
      ? `titleOf(${row}.${title})`
      : `${row}.${title}?.toString().trim()`;
  return `${name} || String(${row}.id)`;
}

import { titleField } from "@smithable/core";

export { titleField };

/**
 * How a table's rows open their records at `route`: by its onOpen and, where visitors may open both
 * the page that shows the table and the record's own (`pages`; a data page has none), by a real
 * link too (ModelTable's href).
 */
export function opensAt(
  route: string,
  row: string,
  model: ModelIR,
  auth: AuthIR | undefined,
  pages: PageIR[] | undefined,
): string[] {
  const visitors = pages?.every(
    (p) => !auth || (pageAccess(p, auth).public && !closedToVisitors(p, model, auth)),
  );
  return [
    `onOpen={(${row}) => navigate({ to: ${JSON.stringify(join(route, "$id"))}, params: { id: String(${row}.id) } })}`,
    ...(visitors ? [`href={(${row}) => \`${templateText(join(route, ""))}\${${row}.id}\`}`] : []),
  ];
}

/**
 * The props of a page's form from smithable.ux.yml, or nothing: the field order, the sections
 * (with their headings from smithable.content.yml), the columns and the controls.
 */
export function fieldOrder(page: PageIR, model: ModelIR, ux: UxIR, t?: Texts): string {
  const own = ux.pages[page.id];
  if (!own) return "";
  const key = (name: string) => keyOf(model, name);
  const props: string[] = [];
  if (own.fieldOrder) props.push(`fieldOrder={${literal(own.fieldOrder.map(key))}}`);
  if (own.sections?.length)
    props.push(
      `sections={${literal(
        own.sections.map((s) => ({
          name: s.name,
          title: t?.formSection(page.id, s.name).title ?? humanize(s.name),
          fields: s.fields.map(key),
        })),
      )}}`,
    );
  if (own.formColumns === 2) props.push("formColumns={2}");
  if (own.control && Object.keys(own.control).length)
    props.push(
      `control={${literal(Object.fromEntries(Object.entries(own.control).map(([f, c]) => [key(f), c])))}}`,
    );
  return props.map((p) => `\n        ${p}`).join("");
}

/** From this many readable records, forms and list filters search on the server. */
export const PICK_SEARCH_FROM = 200;

/** The loader carries only data. Attach the server call when rendering the field. */
export function referenceOptions(
  ir: SpecIR,
  model: ModelIR,
  ref: FieldIR,
  fn: string,
  id?: string,
) {
  const list = closedLists(ir).find((c) => c.child.name === model.name && c.back.name === ref.name);
  const scope = list ? `list: ${JSON.stringify(`${model.name}.${dataKey(ref)}`)}` : "";
  const args = [scope, id && `id: ${id}`].filter(Boolean).join(", ");
  const key = dataKey(ref);
  return {
    entry: `${key}: await ${fn}(${args ? `{ data: { ${args} } }` : ""})`,
    bind: (options: string) =>
      `${key}: { ...${options}.${key}, find: (query) => ${fn}({ data: { ...query${scope ? `, ${scope}` : ""} } }) }`,
  };
}

export function optionsFor(
  model: ModelIR,
  t: Texts,
  ir: SpecIR,
  auth: AuthIR | undefined,
  selected: (ref: FieldIR) => string | undefined,
) {
  const modules = new Map<string, string[]>();
  const refs = references(model).map((ref) => {
    const target = names(modelNamed(ir, ref.type.model), t);
    const list = modules.get(target.module) ?? [];
    if (!list.includes(target.formOptions)) list.push(target.formOptions);
    modules.set(target.module, list);
    return referenceOptions(ir, model, ref, target.formOptions, selected(ref));
  });
  const entries = refs.map((r) => r.entry);
  // The people a User field can hold, only for a role that may change everyone's (null leaves
  // the field out of anyone else's form; whose record it is is chosen the same way, below).
  const users = userFields(model).filter((f) => f.name !== model.ownedBy);
  if (users.length) {
    const n = names(model, t);
    modules.set(n.module, [...(modules.get(n.module) ?? []), n.userOptions]);
    for (const f of users) entries.push(`${dataKey(f)}: await ${n.userOptions}()`);
  }
  const owner =
    (model.ownedBy && userFields(model).find((f) => f.name === model.ownedBy)) ||
    (auth && addressOwnedForm(model, auth));
  if (owner) {
    const n = names(model, t);
    modules.set(n.module, [...(modules.get(n.module) ?? []), n.ownerOptions]);
    // An address owner's answer is null (left out) or undefined (written in): Options holds
    // choices or null, so the key is there only when it is null (T2727).
    entries.push(
      addressOwned(model)
        ? `...((await ${n.ownerOptions}()) === null ? { ${dataKey(owner)}: null } : {})`
        : `${dataKey(owner)}: await ${n.ownerOptions}()`,
    );
  }
  // A show window only for someone who may change the record once made (show-window.md §4).
  if (model.window) {
    const n = names(model, t);
    modules.set(n.module, [...(modules.get(n.module) ?? []), n.windowOptions]);
    entries.push(
      `...((await ${n.windowOptions}()) === null ? { windowFrom: null, windowUntil: null } : {})`,
    );
  }
  return {
    imports: [...modules].map(([module, fns]) => `import { ${fns.join(", ")} } from "${module}";`),
    names: [...modules.values()].flat(),
    expr: `{ ${entries.join(", ")} }`,
    prop: refs.length
      ? `options={options && { ...options, ${refs.map((r) => r.bind("options")).join(", ")} }}`
      : "options={options}",
  };
}

export function indexPath(route: string): string {
  return route === "/" ? "/" : `${route}/`;
}

export function join(route: string, segment: string): string {
  return route === "/" ? `/${segment}` : `${route}/${segment}`;
}

/**
 * A new record's numbers counting up (`sequence: true`, orders.md §4), as entries of its insert:
 * each from its counter through the kit's nextInSequence, in the change's transaction (`tx`), kept
 * ahead of the records' highest; one counter per owner where unique fields are per owner, `owner`
 * being the code of the record's owner. The module needs sequenceDrizzle()'s names from drizzle-orm
 * and nextInSequence from the kit when the list is not empty.
 */
export function sequenceEntries(
  model: ModelIR,
  auth: AuthIR,
  table: string,
  owner: string,
): string[] {
  return model.fields
    .filter((f) => f.sequence)
    .map((f) => {
      // The counter's scope is the field's uniqueness scope (docs/design/uniqueness.md).
      const perOwner = uniqueScope(f.unique || true, model, auth) === "owner";
      const key = perOwner
        ? `\`${model.name}.${f.name}:\${${owner}}\``
        : JSON.stringify(`${model.name}.${f.name}`);
      // The owner may be nobody (a visitor's record, an address not given): NULL never equals,
      // so those records are counted with isNull, and the types take a possibly-null owner (T2727).
      const col = `${table}.${ownerKey(model)}`;
      const top = `tx.select({ n: max(${table}.${dataKey(f)}) }).from(${table})${perOwner ? `.where(((o) => (o == null ? isNull(${col}) : eq(${col}, o)))(${owner}))` : ""}.get()?.n ?? 0`;
      return `${dataKey(f)}: nextInSequence(tx, ${key}, ${top})`;
    });
}

/** What sequenceEntries()'s code for these models uses from drizzle-orm. */
export function sequenceDrizzle(models: ModelIR[], auth: AuthIR): string[] {
  const counted = models.flatMap((m) =>
    m.fields.filter((f) => f.sequence).map((f) => uniqueScope(f.unique || true, m, auth)),
  );
  return [
    ...(counted.length ? ["max"] : []),
    ...(counted.includes("owner") ? ["eq", "isNull"] : []),
  ];
}

/** A value with the keys of its objects sorted, so the same facts always write the same JSON. */
export const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === "object"
      ? Object.fromEntries(
          Object.keys(value as object)
            .sort()
            .map((k) => [k, sorted((value as Record<string, unknown>)[k])]),
        )
      : value;
