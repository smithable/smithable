// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).
import {
  type AuthIR,
  askedOf,
  type Condition,
  type ContentFilm,
  type ContentImage,
  camel,
  cardLine,
  cardSpan,
  type DashboardItem,
  datesBy,
  type FieldIR,
  fieldWashed,
  filmFiles,
  humanize,
  isPictures,
  kebab,
  type LandingSection,
  type ModelIR,
  modelAccess,
  type PageIR,
  pageAccess,
  pageIcon,
  pageModel,
  partSections,
  pascal,
  pictureAt,
  pictureBehind,
  pictureFile,
  plural,
  recordsPicture,
  SECTION_LOOKS,
  SITE_HEADER_PARTS,
  type SpecIR,
  siteButton,
  siteMenus,
  siteTarget,
  stagePage,
  storesPictures,
  type UxIR,
  weekBy,
} from "@smithable/core";
import { hasSignIn } from "../auth.js";
import { calculatorModel } from "../calculators.js";
import { fits } from "../data/helpers.js";
import { listArguments, looks } from "../data.js";
import { siteValue } from "../menu-rules.js";
import { nameFunction } from "../names.js";
import {
  attr,
  type Called,
  closedToVisitors,
  code,
  composedName,
  dataKey,
  firstOpen,
  guard,
  HEADER,
  importedAs,
  importList,
  indexPath,
  isDated,
  keyOf,
  literal,
  modelNamed,
  names,
  recordPages,
  said,
  saidAttr,
  type Texts,
  titleField,
  withOwnNames,
} from "../shared.js";
import {
  ASKED_PAGE_STAYS,
  askedCode,
  askedProps,
  askedValidator,
  byComponent,
  inAddress,
  refreshes,
} from "./asked.js";
import { calendarSections, sectionCalendar } from "./calendar.js";
import {
  addsComputed,
  allOf,
  chartParts,
  queryImports,
  tileKind,
  tileWhere,
  whereRows,
} from "./charts.js";
import { LUCIDE, workspaceEntries } from "./root.js";

/** A hero film's player: its file, or a stored film's renditions, and its own origin. */
const filmTag = (film: ContentFilm) => {
  const { src, smaller } = filmFiles(film);
  return `<Film src=${attr(`/${src}`)}${smaller ? ` smaller=${attr(`/${smaller}`)}` : ""}${film.generated ? " generated" : ""}${film.kind ? ` kind=${attr(film.kind)}` : ""} framed={framed} />`;
};

/** The one value a condition leaves a choice field, when it leaves only one. */
export function onlyChoiceValue(where: Condition | undefined, field: string): string | undefined {
  const wanted = where?.[field];
  const [value, more] = Array.isArray(wanted) ? wanted : [wanted];
  return typeof value === "string" && more === undefined ? value : undefined;
}

/** Whether a section of the app has a picture with a place of its own, beside its records or behind them. */
export const placesPictures = ({ ir, ux, t }: { ir: SpecIR; ux: UxIR; t: Texts }): boolean =>
  ir.pages.some((page) =>
    page.sections.some(
      (s) =>
        !s.own &&
        t.section(page.id, s.name).image &&
        recordsPicture(s, ux.pages[page.id]?.looks?.[s.name]),
    ),
  );

/** The presentation fields a records section's cards take from its model. */
export function landingCardFields(
  model: ModelIR,
  where: Condition | undefined,
  look: NonNullable<UxIR["pages"][string]["looks"]>[string] | undefined,
  titled: boolean,
) {
  const firstChoice = model.fields.find((field) => field.type.kind === "choice");
  // With a titled section and one possible choice, the badge would repeat the title.
  const choice =
    firstChoice && titled && onlyChoiceValue(where, firstChoice.name) ? undefined : firstChoice;
  const ledger = look?.layout === "ledger";
  const dates = look?.layout === "dates";
  const figure = ledger || dates ? look.figure : undefined;
  const named = cardLine(model, look?.line);
  const span = cardSpan(named);
  // An amount, or one of several values, on the line is not said again on the card.
  const said = (field: FieldIR) =>
    !span &&
    named?.includes(field) &&
    (named.length > 1 || (field.type.kind === "scalar" && field.type.name === "money"));
  const money =
    figure === false
      ? undefined
      : model.fields.find(
          (field) => field.type.kind === "scalar" && field.type.name === "money" && !said(field),
        );
  const count =
    // Among dates a bare number says nothing: it is shown with its unit, or not at all.
    !money && (ledger ? figure !== false : typeof figure === "string")
      ? model.fields.find(
          (field) =>
            field.type.kind === "scalar" &&
            (field.type.name === "int" || field.type.name === "decimal") &&
            !said(field),
        )
      : undefined;
  // Dates say when by themselves: a line of the same date (or its start and end) is not said twice.
  const when = dates ? datesBy(model, look) : undefined;
  const lineFields =
    when && span?.[0] === when.starts ? undefined : named?.filter((f) => f !== when?.starts);
  const text = model.fields.find(
    (field) => field.type.kind === "scalar" && field.type.name === "text",
  );
  const summary = text && !lineFields?.includes(text) ? text : undefined;
  return {
    choice: choice && said(choice) ? undefined : choice,
    money,
    count,
    lineFields,
    span,
    summary,
    picture: model.fields.find(storesPictures),
    figure,
  };
}

/** A picture's files by width for the browser to choose from: its copies, and itself when its width is known. */
const srcSetOf = (image: ContentImage) =>
  image.widths &&
  [
    ...image.widths.map((w) => [w, `/${pictureAt(image, w)}`] as const),
    ...(image.width ? [[image.width, `/${pictureFile(image)}`] as const] : []),
  ]
    .sort(([a], [b]) => a - b)
    .map(([w, file]) => `${file} ${w}w`)
    .join(", ");

/** A picture of the content file as the kit takes it: served from the site's root, its copies as a srcset. */
const picture = (image: ContentImage) => {
  const srcSet = srcSetOf(image);
  return {
    src: `/${pictureFile(image)}`,
    alt: image.alt,
    ...(image.generated ? { generated: true } : {}),
    ...(image.kind ? { kind: image.kind } : {}),
    ...(srcSet ? { srcSet } : {}),
  };
};

/**
 * A landing page: its sections in order, with texts from smithable.content.yml or derived ones.
 * A page of sections with no kind (docs/design/page-sections.md) is laid out the same way without
 * a frame of its own (framed false): the root gives it the page's frame. The parts beside a
 * kind's own page are a module of their own (framed "parts", partsModule).
 */
/**
 * An address's city, for a hero's line over its title: from its last part, the words that are
 * not a postcode (any word with a digit) or a state's short code ("IL"); "22100 Mariehamn" and
 * "Springfield, IL 62704" give Mariehamn and Springfield.
 */
function cityOf(address: string): string | undefined {
  const parts = address
    .trim()
    .split(/[\n,]/)
    .map((p) => p.trim())
    .filter(Boolean);
  for (const part of parts.reverse()) {
    const words = part.split(/\s+/).filter((w) => !/\d/.test(w));
    if (words.length === 0 || (words.length === 1 && /^[A-Z]{2,3}$/.test(words[0] as string)))
      continue;
    return words.join(" ");
  }
  return undefined;
}

/** The ids the kit gives these kinds of section when nothing else is said. */
const KIT_IDS: Partial<Record<LandingSection["kind"], string>> = {
  features: "features",
  pricing: "pricing",
  testimonials: "testimonials",
  faq: "faq",
  contact: "contact",
  gallery: "gallery",
};

/**
 * The id a section of these is rendered with, which a button that leads to it names: the kit's own
 * for the first of its kind (so /#contact goes on working), unless another section is named that;
 * else the section's name.
 */
function sectionAnchor(sections: LandingSection[], section: LandingSection): string {
  const kit = KIT_IDS[section.kind];
  return kit &&
    sections.find((s) => s.kind === section.kind)?.name === section.name &&
    !sections.some((s) => s.name === kit && s.name !== section.name)
    ? kit
    : section.name;
}

/** A landing page's route, or a page's sections: a section of the project's own keeps its name where that is free. */
export const landingRoute = (page: PageIR, sections: LandingSection[], ...rest: Rest): string =>
  withOwnNames(
    sections.flatMap((section) => section.component ?? []),
    "own",
    (called) => writeLanding(called, page, sections, ...rest),
    (code) => code,
  );
type Rest =
  Parameters<typeof writeLanding> extends [Called, PageIR, LandingSection[], ...infer R]
    ? R
    : never;

function writeLanding(
  called: Called,
  page: PageIR,
  sections: LandingSection[],
  ir: SpecIR,
  t: Texts,
  auth: AuthIR,
  ux: UxIR,
  framed: boolean | "parts" = true,
  /** The page's theme bands its sections (surfaces.sections: banded): every second one is muted. */
  banded = false,
  /** The components of the project's own sections that have a load file (calculator.md §4). */
  sectionLoads: readonly string[] = [],
): string {
  const text = (name: string) => t.section(page.id, name);
  const component = `${pascal(page.id)}Page`;
  const imports = importList();
  if (framed !== "parts")
    imports
      .add("@tanstack/react-router", "createFileRoute")
      .add("#/generated/pages", "pageAccess")
      .add("#/kit/page-guard", "guardPage");
  if (framed === true && hasSignIn(auth)) {
    imports
      .add("@tanstack/react-router", "useRouter")
      .add("#/lib/auth-client", "authClient")
      .add("#/kit/time-text", "rememberPerson");
    if (auth.assistant) imports.add("#/kit/Ask", "forgetAsked");
  }
  if (framed === true)
    imports
      .add("#/kit/Landing", "LandingLayout")
      .add("#/kit/words", "w")
      .add("#/generated/site", "site");
  const routeOf = (id: string | undefined) => ir.pages.find((p) => p.id === id)?.route;
  /** A model's list page: the first that visitors may open, else its first. */
  const listPageOf = (model: string): PageIR | undefined => {
    const pages = recordPages(model, ir);
    return firstOpen(pages, auth, null) ?? pages[0];
  };
  // Into the app: the first page in the navigation that is not a landing page.
  const appPage = ir.navigation
    .flatMap((m) => m.pages)
    .map((id) => ir.pages.find((p) => p.id === id))
    .find((p) => p && p.pattern.kind !== "landing");
  // A button that leads to a part of a page does not say where the app starts.
  const start =
    sections.map((s) => (s.buttonSection ? undefined : routeOf(s.button))).find(Boolean) ??
    appPage?.route;
  /** A link as a prop; the label is a literal, or an expression such as `w.openApp(app.name)`. */
  const link = (to: string | undefined, label: string, expression = false, hash?: string) =>
    to
      ? `{{ to: ${JSON.stringify(to)}${hash ? `, hash: ${JSON.stringify(hash)}` : ""}, label: ${expression ? label : JSON.stringify(label)} }}`
      : "{undefined}";
  // A public page whose hero would lead visitors to a page they cannot open (only sign-in), while
  // it holds a form they can send: the hero's button leads to that form instead (T2093). Read
  // from the spec's shape (which pages are public, which section holds a form), never from names.
  const startPage = ir.pages.find((p) => p.route === start);
  const visitorForm =
    hasSignIn(auth) &&
    auth.public.pages.includes(page.id) &&
    startPage !== undefined &&
    !auth.public.pages.includes(startPage.id) &&
    sections.some((s) => s.kind === "contact" && s.form);
  /** Where a button that names a section of a page leads: the page, the part's id and its title. */
  const partOf = (id: string | undefined, name: string | undefined) => {
    const target = ir.pages.find((p) => p.id === id);
    if (!target || !name) return undefined;
    const parts = partSections(target);
    const found = parts.find((s) => s.name === name);
    return found
      ? {
          page: target,
          hash: sectionAnchor(parts, found),
          title: t.section(target.id, name).title,
        }
      : undefined;
  };
  /** A hero's or call to action's button: its page or part, else the start, else (see above) the page's own form. */
  const heroLink = (section: LandingSection, label: string | undefined) => {
    const part = partOf(section.button, section.buttonSection);
    /** Its own label, else the app's words. */
    const to = (route: string | undefined, hash?: string) => {
      if (label !== undefined) return link(route, label, false, hash);
      imports.add("#/kit/words", "w");
      return link(route, "w.getStarted", true, hash);
    };
    if (part) return to(part.page.route, part.hash);
    const own = routeOf(section.button);
    if (own || !visitorForm) return to(own ?? start);
    const parts = partSections(page);
    const form = parts.find((s) => s.kind === "contact" && s.form);
    const hash = form ? sectionAnchor(parts, form) : "contact";
    if (label) return link(page.route, label, false, hash);
    imports.add("#/kit/words", "w");
    return link(page.route, "w.contactUs", true, hash);
  };
  /** A button that names its page, or a part of one; unsaid, it takes that part's title, else the page's. */
  const namedLink = (id: string, name: string | undefined, label: string | undefined): string => {
    const part = partOf(id, name);
    const text = label ?? part?.title;
    if (text !== undefined) return link(routeOf(id), text, false, part?.hash);
    imports.add("#/generated/pages", "pageUi");
    return link(routeOf(id), t.pageTitleOf(id), true, part?.hash);
  };
  // The parts a button leads to: one the kit gives no id of its own is given one then.
  const ledTo = new Set(
    ir.pages.flatMap((p) =>
      partSections(p).flatMap((s) => [
        ...(s.buttonSection ? [`${s.button}/${s.buttonSection}`] : []),
        ...(s.secondButtonSection ? [`${s.secondButton}/${s.secondButtonSection}`] : []),
      ]),
    ),
  );
  // And one the site's menu or its header's button leads to.
  for (const link of [...(ir.siteNavigation ?? []).flatMap((m) => m.pages), ir.siteButton ?? ""]) {
    const { page: id, section } = siteTarget(link);
    if (section) ledTo.add(`${id}/${section}`);
  }
  // A kind's own part (its list) is the kind's page, which loads its own records.
  const records = sections.filter((s) => s.model && !s.own);
  // The hero's facts (look-gap §4): how many records of each model the viewer may read.
  const hero = sections.find((s) => s.kind === "hero");
  const facts = (hero && ux.pages[page.id]?.looks?.[hero.name]?.facts) || [];
  // A stage hero (look-breadth §3): its list page's first six records in the list's own order.
  const heroLook = hero ? ux.pages[page.id]?.looks?.[hero.name] : undefined;
  const staged = heroLook?.layout === "stage" ? stagePage(ir, heroLook.stage) : undefined;
  const stagedModel = staged ? pageModel(staged) : undefined;
  // A public page's model visitors may not read (whoever signs in reads at least their own): its
  // section, figure or stage is left out for them, as a chart is (below), and the rest of the page
  // shows. The refusal stays the list's own.
  // Beside a kind's own part, a role that opens the page may not read the model: left out too.
  const refusable = (name: string) =>
    framed === "parts" || closedToVisitors(page, modelNamed(ir, name), auth);
  // What the page shows of its records is read by one server function (T5261): each section's own
  // rows, filtered, ordered and cut in the query, and the facts as counts. A loader also runs in
  // the browser, where a whole list read to be cut there would travel to every visitor.
  // A public page looked at another time is previewed as its visitors get it (show-window.md §6).
  const open = looks(ir) && auth.public.pages.includes(page.id);
  /** What narrows a model's rows beside the viewer's own read, if anything. */
  const narrowed = (name: string) => {
    const { data } = names(modelNamed(ir, name), t);
    // A reading page: what is on show now, for the crew too (show-window.md §5).
    if (modelNamed(ir, name).window) return `${data}.reading(viewer${open ? ", true" : ""})`;
    return open ? `${data}.previewed(viewer)` : undefined;
  };
  /** The first `limit` records that fit `where`, by `order` (else the newest first). */
  const rowsOf = (
    name: string,
    where: Condition | undefined,
    order: Order,
    limit: number,
    more?: string,
  ) => {
    const model = modelNamed(ir, name);
    const n = names(model, t);
    imports.add(`${n.module}.server`, n.data);
    if (order?.sql?.startsWith("dateOrder(")) imports.add("#/kit/date-order", "dateOrder");
    const condition = allOf([
      narrowed(name),
      more,
      ...Object.entries(where ?? {}).map((entry) => fits(n.table, entry, model)),
    ]);
    // An order by a computed field is not the query's: all are read and cut here, on the server.
    const args = [
      condition,
      ...listArguments(model, ir).map((a) =>
        a === "order" ? order?.sql : order?.code ? undefined : String(limit),
      ),
    ];
    while (args.length && args.at(-1) === undefined) args.pop();
    const list = `${n.data}.list(${["viewer", ...args.map(String)].join(", ")})`;
    const then = [
      ...(order?.code ? [`.then((rows) => rows.sort(${order.code}).slice(0, ${limit}))`] : []),
      ...(open ? [`.then((rows) => ${n.data}.asVisitors(viewer, rows))`] : []),
      ...(refusable(name) ? [".catch(unlessRefused)"] : []),
    ].join("");
    return `await ${list}${then}`;
  };
  /** The condition that a record's date is still to come. */
  const comingRange = (model: ModelIR, field: FieldIR) => {
    imports.add("#/kit/filter", "inRange").add("#/generated/app", "app");
    const kind = field.type.kind === "scalar" && field.type.name === "date" ? "date" : "instant";
    return `inRange(${names(model, t).table}.${field.name}, "upcoming", "${kind}", 1, app.timeZone)`;
  };
  // A calendar reads the range it shows by a function of its own (sectionCalendar).
  const dated = new Map(
    calendarSections(page).map((s) => {
      const model = modelNamed(ir, s.model as string);
      const where = Object.entries(s.where ?? {}).map((e) => fits(names(model, t).table, e, model));
      queryImports(imports, where.join(" "));
      return [s.name, sectionCalendar(page, s, where, { ir, t, auth, ux }, imports)] as const;
    }),
  );
  const calendars = [...dated.values()];
  const read = records
    .filter((s) => !dated.has(s.name))
    .map((s) => {
      const model = modelNamed(ir, s.model as string);
      // A week's records in their days' order (A 215), so its first days are the ones shown.
      const look = ux.pages[page.id]?.looks?.[s.name];
      const dates = look?.layout === "dates" ? datesBy(model, look) : undefined;
      const day = dates?.starts ?? (look?.layout === "week" ? weekBy(model, look.by) : undefined);
      // Else in an order of its own, or its list page's (T1945), as the list itself shows them.
      const listPage = listPageOf(s.model as string);
      const order = day
        ? day.formula
          ? { code: computedOrder(day.name, false) }
          : { sql: `dateOrder(${names(model, t).table}.${day.name}, false)` }
        : look?.sort
          ? sortOrder(look.sort, model, t)
          : listOrder(ux, listPage?.id, model, t);
      // Dates are those to come, asked for when the page is read: from this moment, or for a date
      // alone from today in the app's time zone. One with an end stays until it is over.
      const coming = [dates?.starts, dates?.ends].flatMap((f) =>
        f ? [comingRange(model, f)] : [],
      );
      // One without a start has no day to stand by, whatever its end.
      const more =
        dates && coming.length > 1
          ? allOf([
              dates.starts.required
                ? undefined
                : `isNotNull(${names(model, t).table}.${dates.starts.name})`,
              `or(${coming.join(", ")})`,
            ])
          : coming[0];
      return `${JSON.stringify(s.name)}: ${rowsOf(model.name, s.where, order, s.limit ?? 6, more)}`;
    });
  if (hero && facts.length) {
    const figures = facts.map((name) => {
      // The model's own label, as its module has it (each word written once).
      const n = names(modelNamed(ir, name), t);
      imports.add(n.module, n.ui).add(`${n.module}.server`, n.data);
      return `{ label: ${n.ui}.pluralLabel, value: ${n.data}.count(${["viewer", narrowed(name)].filter(Boolean).join(", ")}) }`;
    });
    // A figure of what the viewer may not read is left out.
    read.push(
      `${JSON.stringify(`${hero.name}Facts`)}: [${figures.join(", ")}].flatMap(({ label, value }) => (value === null ? [] : [{ label, value }]))`,
    );
  }
  if (hero && staged && stagedModel)
    read.push(
      `${JSON.stringify(`${hero.name}Stage`)}: ${rowsOf(stagedModel, undefined, listOrder(ux, staged.id, modelNamed(ir, stagedModel), t), 6)}`,
    );
  // What a section of the project's own loads, as the viewer; one refused is left out, as above.
  const ownLoad = (section: LandingSection) =>
    section.component && sectionLoads.includes(section.component)
      ? `load${section.component}`
      : undefined;
  const loadsSection = sections.some(ownLoad);
  if (loadsSection)
    imports.add("#/generated/pages", "pageAccess").add("#/kit/access", "check", "AccessDenied");
  for (const section of sections) {
    const load = ownLoad(section);
    if (!load) continue;
    imports
      .add(`#/custom/sections/${section.component}.load.server`, `load as ${load}`)
      .add("#/kit/caller.server", "asCaller");
    read.push(
      `${JSON.stringify(section.name)}: await asCaller(viewer, async (caller) => ({ data: await ${load}(caller${section.input ? `, { ${section.input.map((f) => `${f.name}: input.${f.name}`).join(", ")} }` : ""}) })).catch(unlessRefused)`,
    );
  }
  // What the sections are asked in the page's address: one value for a name two of them share.
  const given = askedOf({ ...page, input: undefined, sections });
  const askedFields = inAddress(given);
  const asksRows = sections.some((s) => s.input && ownLoad(s));
  /** What the rows are asked: a value only a component gives is no matter where nothing loads it. */
  const askedRows = asksRows ? given : [];
  const askedCheck = askedCode(given, imports, asksRows);
  const rowsByAddress = sections.some((s) => ownLoad(s) && inAddress(s.input ?? []).length);
  /** What is loaded depends on the address: a section may be asked what only its component reads. */
  const loadsByAddress = calendars.length > 0 || rowsByAddress;
  if (askedFields.length || byComponent(askedRows).length)
    imports.add("#/generated/custom", "type SectionInput");
  if (askedFields.length && framed !== "parts")
    imports.add("@tanstack/react-router", "useNavigate");
  const searched = [
    ...(askedFields.length ? ["...asked(s)"] : []),
    ...calendars.flatMap((c) => c.search),
  ];
  // What the loader gives: the rows, and the charts under a key of their own.
  let rows: string | undefined;
  /** The rows read again by a section's refresh, for what the address asks now. */
  let rowsAgain: ((argument: string) => string) | undefined;
  let charts: string | undefined;
  let rowsFn = "";
  if (read.length) {
    const fn = `get${pascal(page.id)}Rows`;
    const code = read.join(",\n    ");
    imports
      .add("@tanstack/react-start", "createServerFn")
      .add("#/lib/viewer.server", "currentViewer");
    queryImports(imports, code);
    if (code.includes("(unlessRefused)")) imports.add("#/kit/access", "unlessRefused");
    rowsFn = `
/** What the page shows of its records: each section's own rows and no more, as the viewer may read them. */
const ${fn} = createServerFn()${asksRows ? `\n  ${askedValidator(given)}\n  ` : ""}.handler(async (${asksRows ? "{ data: input }" : ""}) => {
  const viewer = await currentViewer();${loadsSection ? `\n  check(pageAccess[${JSON.stringify(page.id)}], viewer);` : ""}
  return {
    ${code},
  };
});
`;
    rows = `${fn}(${rowsByAddress ? "{ data: asked(deps) }" : asksRows ? "{ data: {} }" : ""})`;
    rowsAgain = (argument) => `${fn}(${argument})`;
  }
  // Charts (dashboard-and-section-charts.md §2): added up on the server over the records the
  // viewer may read, so the page gets only their numbers; a model they may not read, no chart.
  const charted = sections.filter((s) => s.chart);
  const chartCode = new Map<string, string>();
  let chartsFn = "";
  if (charted.length) {
    const fn = `get${pascal(page.id)}Charts`;
    imports
      .add("@tanstack/react-start", "createServerFn")
      .add("#/lib/viewer.server", "currentViewer")
      .add("#/kit/access", "AccessDenied")
      .add("#/generated/app", "app");
    // A computed field is no column: the records it is added up over are read once per model.
    const computed = (s: LandingSection) => addsComputed(s.chart as DashboardItem, ir);
    const models = [
      ...new Set(charted.filter(computed).map((s) => (s.chart as DashboardItem).model)),
    ];
    const chartedRows = (model: string) => `${camel(plural(model))}Charted`;
    const values = charted.map((s) => {
      const item = s.chart as DashboardItem;
      const label = t.section(page.id, s.name).title ?? humanize(s.name);
      imports.add(
        `#/generated/${kebab(item.model)}.server`,
        names(modelNamed(ir, item.model), t).data,
      );
      const rows = computed(s) ? whereRows(chartedRows(item.model), item.where) : undefined;
      const chart = chartParts(
        item,
        rows ? { rows } : { where: tileWhere(item, ir, t) },
        ir,
        t,
        imports,
        imports,
        {
          label,
          kind: tileKind(item, ir),
          texts: `pages.${page.id}.${s.name}`,
          denied: "denied",
        },
      );
      chartCode.set(s.name, chart.code(`data.charts[${JSON.stringify(s.name)}]`));
      return `    ${JSON.stringify(s.name)}: ${rows ? `${chartedRows(item.model)} === null ? null : ` : ""}${chart.value},`;
    });
    queryImports(imports, values.join("\n"));
    chartsFn = `
const ${fn} = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  const denied = (error: unknown) => {
    if (error instanceof AccessDenied) return null;
    throw error;
  };
${models
  .map((name) => {
    const n = names(modelNamed(ir, name), t);
    return `  const ${chartedRows(name)} = await ${n.data}.list(viewer).catch(denied);`;
  })
  .join("\n")}
  return {
${values.join("\n")}
  };
});
`;
    // Under a key of their own, so no chart's name meets another section's rows.
    charts = `charts: await ${fn}()`;
  }
  const loaded = Boolean(rows || charts || calendars.length);
  // The calendars' place in the address decides what is loaded; an open record loads nothing again.
  const opens = calendars.map((c, i) => `${c.open}: _open${i || ""}`);
  const rowsLoader = loaded
    ? `  loader: ${charts ? `async () => ({ ${rows ? `...(await ${rows}), ` : ""}${charts} })` : `() => ${rows}`},\n`
    : "";
  const dates = searched.length
    ? `  validateSearch: (s: Search) => optional({
    ${searched.join(",\n    ")},
  }),
${
  loaded && loadsByAddress
    ? `  loaderDeps: ({ search${opens.length ? `: { ${opens.join(", ")}, ...period }` : ""} }) => ${opens.length ? "period" : "search"},
  loader: async ({ deps }) => {
${calendars.map((c) => `    ${c.range}\n`).join("")}    return {
      ${[...(rows ? [`...(await ${rows})`] : []), ...(charts ? [charts] : []), ...calendars.map((c) => c.load)].join(",\n      ")},
    };
  },
${askedFields.length ? ASKED_PAGE_STAYS : ""}`
    : rowsLoader
}`
    : "";
  const useDates = searched.length
    ? `  const search = Route.useSearch();\n  const navigate = useNavigate({ from: ${JSON.stringify(indexPath(page.route))} });\n`
    : "";
  const datesFn = calendars.map((c) => `\n${c.code}`).join("");
  const loader = dates || rowsLoader;
  const items = (name: string, featurePictures = false) =>
    literal(
      (text(name).items ?? []).map((item) =>
        featurePictures && typeof item.image === "object" && !Array.isArray(item.image)
          ? { ...item, image: picture(item.image) }
          : item,
      ),
    );
  // A banded theme's sections: every second one that can have a band, counting from the first
  // after the hero (the footer and a custom section not counted), is muted unless it says its own.
  const alternate = new Set<string>();
  /** Where a visitor opens a record: its article, else its record on a list page visitors may open. */
  const opensAt = (model: ModelIR, listPage: PageIR | undefined): string | undefined => {
    const article = ir.pages.find(
      (p) =>
        p.pattern.kind === "articles" &&
        p.pattern.model === model.name &&
        auth.public.pages.includes(p.id),
    );
    const address = article?.pattern.kind === "articles" ? article.pattern.address : undefined;
    const under = (route: string) => (route === "/" ? "" : route);
    if (article)
      return `\`${under(article.route)}/\${encodeURIComponent(${address ? `row.${address} || ` : ""}String(row.id))}\``;
    return listPage && auth.public.pages.includes(listPage.id)
      ? `\`${under(listPage.route)}/\${row.id}\``
      : undefined;
  };
  /** Where a dated record without a page of its own opens: in a calendar of it visitors may open. */
  const opensInCalendar = (model: ModelIR, starts: FieldIR, day: string): string | undefined => {
    const shown = ir.pages.find(
      (p) =>
        p.pattern.kind === "calendar" &&
        p.pattern.model === model.name &&
        p.pattern.starts === starts.name &&
        auth.public.pages.includes(p.id),
    );
    if (!shown) return undefined;
    // A calendar of coming days begins on that day; a week's opens on the day's month.
    const view = ux.pages[shown.id]?.calendar?.view;
    const at =
      view === "days" || view === "agenda" ? `from=\${${day}}` : `month=\${${day}.slice(0, 7)}`;
    return `\`${shown.route}?${at}&open=\${row.id}\``;
  };
  const doorOf = (section: LandingSection, model: ModelIR, listed: PageIR | undefined) => {
    const listPage = listed && auth.public.pages.includes(listed.id) ? listed : undefined;
    const n = names(model, t);
    // A catalog's door (marketplace.md §2.5): the box and chips open the list page with the
    // same address state, offering only what that page reads (its search, its choice filters).
    const searchLabels = (listPage?.search ?? []).map((name) => {
      const f = model.fields.find((x) => x.name === name);
      return said(t, f ? (t.field(model, f).label ?? humanize(f.name)) : name);
    });
    const chips = (section.filters ?? []).flatMap((name) => {
      const f = model.fields.find((x) => x.name === name);
      if (f?.type.kind !== "choice" || !listPage?.filters?.includes(name)) return [];
      const valueLabels = t.field(model, f).values ?? {};
      return [
        {
          name,
          label: t.field(model, f).label ?? humanize(f.name),
          options: f.type.values.map((v) => ({
            value: v,
            label: valueLabels[v] ?? humanize(v),
          })),
        },
      ];
    });
    return listPage && ((section.search && searchLabels.length) || chips.length)
      ? {
          to: listPage.route,
          ...(section.search && searchLabels.length
            ? {
                search: {
                  label: code(`w.searchThe(${n.ui}.pluralLabel)`),
                  placeholder: code(`w.searchBy([${searchLabels.join(", ")}])`),
                },
              }
            : {}),
          ...(chips.length ? { chips } : {}),
        }
      : undefined;
  };
  /** A records section drawn as a table or a calendar (page-sections.md §2), in the cards' frame. */
  const drawnRecords = (
    section: LandingSection,
    model: ModelIR,
    listPage: PageIR | undefined,
    open: string,
    own: ReturnType<typeof text>,
  ): string[] => {
    const n = names(model, t);
    const calendar = dated.get(section.name);
    const door = doorOf(section, model, listPage);
    if (!own.title || door?.search || !calendar) imports.add(n.module, n.ui);
    if (door?.search) imports.add("#/kit/words", "w", ...(t.translated ? ["tx"] : []));
    const rows = `data[${JSON.stringify(section.name)}]`;
    const closed = refusable(model.name);
    let drawn = calendar?.element;
    if (!drawn) {
      imports.add("#/kit/ModelTable", "ModelTable").add("#/generated/app", "app");
      const href = opensAt(model, listPage);
      const columns = listPage && ux.pages[listPage.id]?.columns;
      // Without records there is no table, as there are no cards.
      drawn = `{${rows}.length > 0 && (
            <ModelTable
              ui={${n.ui}}
              app={app}
              rows={${rows}}${columns ? `\n              columns={${literal(columns.map((c) => keyOf(model, c)))}}` : ""}${href ? `\n              href={(row) => ${href}}` : ""}
            />
          )}`;
    }
    return [
      `${closed ? `{${rows} && (\n        ` : ""}${open}
          id=${attr(section.name)}${door ? `\n          door={${literal(door)}}` : ""}
          title=${own.title ? attr(own.title) : `{${n.ui}.pluralLabel}`}${own.text ? `\n          text=${attr(own.text)}` : ""}
        >
          ${drawn}
        </RecordCards>${closed ? "\n        )}" : ""}`,
    ];
  };
  const sectionParts = (section: LandingSection): string[] => {
    const own = text(section.name);
    // A section's component, opened with where its texts are kept, so the preview can change
    // them in place.
    // Its look from smithable.ux.yml (layout, image, columns, highlight, band), checked by its kind.
    const chosen = ux.pages[page.id]?.looks?.[section.name] ?? {};
    // A call to action's layout is what stands beside its words: said only where there is something.
    const call = section.kind === "callToAction" ? chosen.layout : undefined;
    const contacts = call === "contact" && Object.keys(siteContact(ir, auth, t)).length > 0;
    if (contacts) imports.add("#/generated/site", "site");
    const { layout: _none, ...alone } = chosen;
    const given: typeof chosen =
      call && !contacts && !(call === "picture" && own.image) ? alone : chosen;
    // A records section's picture has a place of its own; without one its look says nothing.
    const pictureAt = own.image && recordsPicture(section, given);
    const look = Object.entries(
      alternate.has(section.name) && given.band === undefined ? { ...given, band: "muted" } : given,
    )
      // A hero's facts and its line from the contact section are props of their own (below);
      // a records section's by, figure and line shape its records, never the component's props.
      .filter(
        ([key]) =>
          key !== "facts" &&
          key !== "eyebrow" &&
          key !== "stage" &&
          key !== "by" &&
          key !== "figure" &&
          key !== "line" &&
          key !== "sort" &&
          key !== "edge" &&
          key !== "rhythm" &&
          key !== "measure" &&
          key !== "mark" &&
          !(key === "image" && section.kind === "records") &&
          // Beside a picture the list has half the width, its heading over it.
          !(key === "heading" && pictureAt && pictureAt !== "behind"),
      )
      // The hero's "image" (which side) is imageSide: its image is the picture itself; "cards"
      // is cardLook, beside a records section's cards (its records).
      .map(
        ([key, value]) =>
          `\n          ${key === "image" ? "imageSide" : key === "cards" ? "cardLook" : key}=${typeof value === "number" ? `{${value}}` : attr(String(value))}`,
      )
      .join("");
    const background =
      own.image && pictureBehind(section.kind, given)
        ? `\n          background={${literal(picture(own.image))}}`
        : own.image && pictureAt
          ? `\n          picture={${literal({ ...picture(own.image), at: pictureAt })}}`
          : "";
    // The short line over a section's title: the content file's, else (a hero) one read from the
    // page's contact section, its city or the first line of its hours (look-gap §4).
    const contact = sections.find((s) => s.kind === "contact");
    const read =
      given.eyebrow && contact
        ? given.eyebrow === "address"
          ? cityOf(text(contact.name).address ?? "")
          : (text(contact.name).hours ?? "").trim().split("\n")[0]?.trim()
        : undefined;
    const line = own.eyebrow ?? (read || undefined);
    const eyebrow = line ? `\n          eyebrow=${attr(line)}` : "";
    // The id a button names this part by, where the component does not take the section's name.
    const anchor = sectionAnchor(partSections(page), section);
    const kitId = KIT_IDS[section.kind];
    const id = (
      kitId
        ? anchor !== kitId
        : (section.kind === "hero" || section.kind === "callToAction") &&
          ledTo.has(`${page.id}/${section.name}`)
    )
      ? `\n          id=${attr(anchor)}`
      : "";
    const open = (component: string) =>
      `<${component}\n          texts=${attr(`pages.${page.id}.${section.name}`)}${id}${look}${eyebrow}${background}`;
    switch (section.kind) {
      case "hero":
        imports.add("#/kit/Landing", "Hero");
        return [
          `${open("Hero")}
          title=${attr(own.title ?? ir.app.name)}${given.mark === "logo" && t.logoSrc ? `\n          logoMark=${attr(t.logoSrc)}` : ""}${
            (own.subtitle ?? ir.app.description)
              ? `
          subtitle=${attr((own.subtitle ?? ir.app.description) as string)}`
              : ""
          }${section.hideButton ? "" : `\n          link=${heroLink(section, own.button)}`}${
            section.secondButton
              ? `
          secondLink=${namedLink(section.secondButton, section.secondButtonSection, own.secondButton)}`
              : ""
          }${
            own.image
              ? `
          image={{ src: ${JSON.stringify(`/${pictureFile(own.image)}`)}, alt: ${JSON.stringify(own.image.alt)}${own.image.generated ? ", generated: true" : ""}${own.image.kind ? `, kind: ${JSON.stringify(own.image.kind)}` : ""}${srcSetOf(own.image) ? `, srcSet: ${JSON.stringify(srcSetOf(own.image))}` : ""}${own.image.library?.cutout ? ", cutout: true" : ""} }}${
            own.image.film
              ? (imports.add("#/kit/Film", "Film"),
                `
          film={(framed) => ${filmTag(own.image.film)}}`)
              : ""
          }`
              : ""
          }${
            section.shortcuts?.length
              ? `
          shortcuts={[${section.shortcuts
            .map((id) => {
              const target = ir.pages.find((p) => p.id === id) as PageIR;
              const icon = LUCIDE[pageIcon(ux, target)];
              imports.add("lucide-react", icon);
              // A tiles hero dresses each: the content file's label and picture, else the page's
              // title and, for a landing page, its own hero picture.
              const tiled = heroLook?.layout === "tiles";
              const dress = tiled ? own.tiles?.[id] : undefined;
              const borrowed =
                tiled && !dress?.image && target.pattern.kind === "landing"
                  ? t.section(
                      target.id,
                      target.pattern.sections.find((s) => s.kind === "hero")?.name ?? "hero",
                    ).image
                  : undefined;
              // Another page's hero picture lent to a tile is no foreground: a cut-out is drawn only by its own
              // split hero (picture-providers.md §4), never as a tile's picture.
              const picture = dress?.image ?? (borrowed?.library?.cutout ? undefined : borrowed);
              const shortcut = `{ to: ${JSON.stringify(target.route)}, label: ${dress?.label ? JSON.stringify(dress.label) : t.pageTitleOf(id)}, icon: ${icon}${picture ? `, image: { src: ${JSON.stringify(`/${pictureFile(picture)}`)}, alt: ${JSON.stringify(picture.alt)}${picture.generated ? ", generated: true" : ""}${picture.kind ? `, kind: ${JSON.stringify(picture.kind)}` : ""}${srcSetOf(picture) ? `, srcSet: ${JSON.stringify(srcSetOf(picture))}` : ""} }` : ""} }`;
              // A page behind sign-in is a shortcut only for those who may open it.
              if (!hasSignIn(auth) || auth.public.pages.includes(id)) return shortcut;
              imports.add("#/kit/access", "allows");
              // As const: the route stays its own literal, which a link's "to" takes.
              return `...(allows(pageAccess[${JSON.stringify(id)}], viewer) ? [${shortcut} as const] : [])`;
            })
            .join(", ")}]}`
              : ""
          }${
            sections.slice(sections.indexOf(section) + 1).some((s) => s.kind !== "footer")
              ? `
          more`
              : ""
          }${
            facts.length
              ? `
          facts={data[${JSON.stringify(`${section.name}Facts`)}]}`
              : ""
          }${
            staged && stagedModel
              ? (
                  () => {
                    const n = names(modelNamed(ir, stagedModel), t);
                    imports
                      .add(n.module, n.ui)
                      .add("#/generated/app", "app")
                      .add("#/generated/pages", "pageUi");
                    const columns = ux.pages[staged.id]?.columns;
                    const view = ux.pages[staged.id]?.view;
                    const rows = `data[${JSON.stringify(`${section.name}Stage`)}]`;
                    return `
          stage={${refusable(stagedModel) ? `${rows} && ` : ""}{ ui: ${n.ui}, app, rows: ${rows}, label: pageUi[${JSON.stringify(staged.id)}].title${columns ? `, columns: ${literal(columns.map((c) => keyOf(modelNamed(ir, stagedModel), c)))}` : ""}${view === "cards" ? ', view: "cards"' : ""} }}`;
                  }
                )()
              : ""
          }
        />`,
        ];
      case "records": {
        const model = modelNamed(ir, section.model as string);
        const n = names(model, t);
        const listPage = listPageOf(model.name);
        imports.add("#/kit/Landing", "RecordCards");
        if (section.view === "table" || dated.has(section.name))
          return drawnRecords(section, model, listPage, open("RecordCards"), own);
        const title = titleField(model);
        // A name made of parts (record-names.md) by its function, as the record page has it (T2586).
        const named = composedName(model);
        if (named) imports.add(`${n.module}.name`, nameFunction(model));
        const { choice, money, count, lineFields, span, summary, picture, figure } =
          landingCardFields(model, section.where, given, Boolean(own.title));
        // Every record visitors read has this value: said of the others only, which roles may see.
        const usual = choice && onlyChoiceValue(auth.public.readWhere[model.name], choice.name);
        // A week places each card under its day (A 215): `by`, else the model's first date.
        const sectionLook = ux.pages[page.id]?.looks?.[section.name];
        const dayField = sectionLook?.layout === "week" ? weekBy(model, sectionLook.by) : undefined;
        // Dates: each card's own, as the person's clock has it (else the app's), and its end.
        const dates = sectionLook?.layout === "dates" ? datesBy(model, sectionLook) : undefined;
        const wall = (f: FieldIR) => {
          const value = `row.${f.name}`;
          if (f.type.kind === "scalar" && f.type.name === "date")
            return f.required ? `String(${value})` : `${value} ? String(${value}) : undefined`;
          imports
            .add("#/kit/zoned", "wallTime")
            .add("#/kit/time-text", "shownZone")
            .add("#/generated/app", "app");
          const at = `wallTime(new Date(${value}), shownZone(app.timeZone))`;
          return f.required ? at : `${value} ? ${at} : undefined`;
        };
        const line = lineCode(model, lineFields, span, n, imports);
        if (dayField?.type.kind === "scalar" && dayField.type.name === "datetime")
          imports.add("#/kit/zoned", "wallTime").add("#/generated/app", "app");
        if (money) imports.add("#/generated/app", "app").add("#/kit/format", "moneyText");
        if (count?.numberFormat !== undefined)
          imports.add("#/kit/number-display", "fieldNumberText");
        else if (count) imports.add("#/kit/format", "numberText");
        // A card without a picture shows the icon of the model's own list page, when the model
        // has pictures at all.
        const icon = picture ? LUCIDE[listPage ? pageIcon(ux, listPage) : "list"] : undefined;
        if (icon) imports.add("lucide-react", icon);
        const door = doorOf(section, model, listPage);
        const href =
          opensAt(model, listPage) ??
          (dates &&
            opensInCalendar(
              model,
              dates.starts,
              dates.starts.required
                ? `${wall(dates.starts)}.slice(0, 10)`
                : `(${wall(dates.starts)} ?? "").slice(0, 10)`,
            ));
        // The badge's words and the plural title as the model's module has them.
        if (choice || !own.title || door?.search) imports.add(n.module, n.ui);
        if (door?.search) imports.add("#/kit/words", "w", ...(t.translated ? ["tx"] : []));
        // The badge's color by meaning, as in the model's tables.
        const tones =
          choice &&
          Object.fromEntries(
            Object.entries(ux.tones[`${model.name}.${choice.name}`] ?? {}).filter(
              ([, tone]) => tone !== "neutral",
            ),
          );
        // Outside its window (only a person who chose to see it is given one), the card's one badge
        // says so, over a choice's (show-window.md §5; Johan: one badge per record is enough).
        const fromWord = model.window ? t.windowFrom(model, n.ui) : "";
        const mark = model.window
          ? `windowMark(row.windowFrom, row.windowUntil, app.timeZone${fromWord})`
          : undefined;
        if (mark) imports.add("#/kit/show-window", "windowMark");
        if (fromWord) imports.add(n.module, n.ui);
        const choiceBadge = choice
          ? `${usual ? `row.${choice.name} === ${JSON.stringify(usual)} ? undefined : ` : ""}${n.ui}.fields.find((f) => f.name === ${JSON.stringify(choice.name)})?.choices?.find((c) => c.value === row.${choice.name})?.label`
          : undefined;
        const choiceTone =
          tones && Object.keys(tones).length
            ? `(${literal(tones)} as Record<string, "success" | "warning" | "danger">)[row.${choice?.name}]`
            : undefined;
        const badge = mark
          ? `${mark} ?? ${usual ? `(${choiceBadge})` : (choiceBadge ?? "undefined")}`
          : choiceBadge;
        const tone = mark ? `${mark} ? "warning" : ${choiceTone ?? "undefined"}` : choiceTone;
        const cards = `data[${JSON.stringify(section.name)}]`;
        const closed = refusable(model.name);
        return [
          `${closed ? `{${cards} && (\n        ` : ""}${open("RecordCards")}
          id=${attr(section.name)}${icon ? `\n          icon={${icon}}` : ""}${door ? `\n          door={${literal(door)}}` : ""}
          title=${own.title ? attr(own.title) : `{${n.ui}.pluralLabel}`}${
            own.text
              ? `
          text=${attr(own.text)}`
              : ""
          }
          cards={${cards}.map((row) => ({
            key: row.id,
            title: ${named ? `${nameFunction(model)}(row as Record<string, unknown>${dates ? `, ${JSON.stringify([dates.starts.name, ...(dates.ends ? [dates.ends.name] : [])])}` : ""})` : `String(row.${title})`},${
              line
                ? `
            line: ${line},`
                : ""
            }${
              href
                ? `
            href: ${href},`
                : ""
            }${
              picture
                ? `
            picture: ${
              isPictures(picture)
                ? // Several pictures: the cover, the first.
                  `row.${picture.name}?.[0] ? { src: \`/files/${kebab(model.name)}/\${row.id}/${picture.name}/0?v=\${row.${picture.name}[0].file.slice(-29, -5)}\`, alt: row.${picture.name}[0].alt, width: row.${picture.name}[0].width, height: row.${picture.name}[0].height, generated: row.${picture.name}[0].generated, kind: row.${picture.name}[0].kind } : undefined`
                : `row.${picture.name} ? { src: \`/files/${kebab(model.name)}/\${row.id}/${picture.name}?v=\${row.${picture.name}.file.slice(-29, -5)}\`, alt: row.${picture.name}.alt, width: row.${picture.name}.width, height: row.${picture.name}.height, generated: row.${picture.name}.generated, kind: row.${picture.name}.kind } : undefined`
            },`
                : ""
            }${
              summary
                ? `
            text: row.${summary.name} ?? undefined,`
                : ""
            }${
              badge
                ? `
            badge: ${badge},`
                : ""
            }${
              money
                ? `
            amount: row.${money.name} == null ? undefined : moneyText(row.${money.name}, app.currency),`
                : count
                  ? `
            amount: row.${count.name} == null ? undefined : ${count.numberFormat === undefined ? `numberText(row.${count.name})` : `fieldNumberText(row.${count.name}, ${JSON.stringify(count.numberFormat)})`}${figure ? ` + ${JSON.stringify(` ${figure}`)}` : ""},`
                  : ""
            }${
              dayField
                ? `
            day: ${dayField.type.kind === "scalar" && dayField.type.name === "datetime" ? `row.${dayField.name} ? wallTime(new Date(row.${dayField.name}), app.timeZone).slice(0, 10) : undefined` : `row.${dayField.name} ? String(row.${dayField.name}).slice(0, 10) : undefined`},`
                : ""
            }${
              dates
                ? `
            when: ${wall(dates.starts)},${dates.ends ? `\n            until: ${wall(dates.ends)},` : ""}`
                : ""
            }${
              tone
                ? `
            tone: ${tone},`
                : ""
            }
          }))}
        />${closed ? "\n        )}" : ""}`,
        ];
      }
      case "contact": {
        imports.add("#/kit/Landing", "Contact");
        const props = (["title", "text", "address", "phone", "email", "hours", "thanks"] as const)
          .filter((k) => own[k])
          .map((k) => `\n          ${k}=${attr(own[k] as string)}`)
          .join("");
        if (!section.form) return [`${open("Contact")}${props}\n        />`];
        // The model's own form; visitors send it, and the thanks replace it.
        const model = modelNamed(ir, section.form);
        const n = names(model, t);
        // Nor a reference: staff set it, or the form on a record's page (core refuses a required one).
        const unasked = [
          ...model.fields
            .filter((f) => f.type.kind === "relation" && !f.type.many && !f.formula)
            .map(dataKey),
          ...(model.window ? ["windowFrom", "windowUntil"] : []),
        ];
        imports.add(n.module, n.create).add(`${n.module}.schema`, n.schema).add(n.module, n.ui);
        imports.add("#/generated/app", "app").add("#/kit/ModelForm", "ModelForm");
        if (!own.button) imports.add("#/kit/words", "w");
        return [
          `${open("Contact")}${props}
          form={(sent, human) => (
            <ModelForm
              ui={${n.ui}}
              app={app}
              schema={${n.schema}}${
                // A visitor's form never sets when it is on show (show-window.md §4).
                unasked.length
                  ? `\n              options={{ ${unasked.map((key) => `${key}: null`).join(", ")} }}`
                  : ""
              }
              ownDetails
              stickyActions={false}
              submitLabel=${own.button ? saidAttr(t, own.button) : "{w.send}"}
              onSubmit={async (values, once) => {
                if (human()) await ${n.create}({ data: values, headers: once });
                sent();
              }}
            />
          )}
        />`,
        ];
      }
      case "gallery": {
        const pictures = (own.items ?? []).filter((i) => i.image);
        if (!pictures.length) return [];
        imports.add("#/kit/Landing", "Gallery");
        // Files in public/ are served from the site's root.
        const withRoot = (own.items ?? []).map((i) => {
          const image = i.image as ContentImage | undefined;
          return image ? { ...i, image: picture(image) } : i;
        });
        return [
          `${open("Gallery")}${own.title ? `\n          title=${attr(own.title)}` : ""}${own.text ? `\n          text=${attr(own.text)}` : ""}
          items={${literal(withRoot)}}
        />`,
        ];
      }
      case "mediaText": {
        const extra =
          given.layout === "collage"
            ? (own.items ?? []).flatMap(({ image }) =>
                typeof image === "object" && !Array.isArray(image)
                  ? [{ image: picture(image) }]
                  : [],
              )
            : [];
        if (!own.title && !own.text && !own.image && !extra.length) return [];
        imports.add("#/kit/Landing", "MediaText");
        return [
          `${open("MediaText")}
          id=${attr(section.name)}${own.title ? `\n          title=${attr(own.title)}` : ""}${own.text ? `\n          text=${attr(own.text)}` : ""}${own.caption ? `\n          caption=${attr(own.caption)}` : ""}${own.image ? `\n          image={${literal(picture(own.image))}}` : ""}${extra.length ? `\n          items={${literal(extra)}}` : ""}${section.button ? `\n          link=${namedLink(section.button, section.buttonSection, own.button)}` : ""}
        />`,
        ];
      }
      case "text": {
        // A heading and paragraphs; nothing until the content file gives it words.
        if (!own.title && !own.text) return [];
        imports.add("#/kit/Landing", "TextSection");
        return [
          `${open("TextSection")}
          id=${attr(section.name)}${own.title ? `\n          title=${attr(own.title)}` : ""}${own.text ? `\n          text=${attr(own.text)}` : ""}
        />`,
        ];
      }
      case "custom": {
        // The project's own component (src/custom/sections/), with the section's texts.
        if (!section.component) return [];
        const c = called(section.component);
        imports.add(
          `#/custom/sections/${section.component}`,
          importedAs(section.component, called),
        );
        const key = JSON.stringify(section.name);
        const loaded = ownLoad(section) && `data[${key}]`;
        // What it is asked, and how it asks for something else, as a list's search does.
        const type = `SectionInput[${JSON.stringify(`${page.id}.${section.name}`)}]`;
        const open = inAddress(section.input ?? []);
        const asking = open.length ? askedProps(open, type, page.route) : undefined;
        const again = refreshes(section.input ?? [], askedRows, type);
        // Reuse the page's read and its caller checks. A component that only takes data
        // still type-checks when the additional prop is passed in a spread.
        const records = loaded
          ? `\n          data={${loaded}.data}\n          {...{ ${asking ? `${asking}, ` : ""}refresh: async (${again.takes}) => {
            const result = (await ${rowsAgain?.(again.data)})[${key}];
            if (!result) throw new AccessDenied(false);
            return result.data;
          } }}`
          : asking
            ? `\n          {...{ ${asking} }}`
            : "";
        const drawn = `<${c}
          name=${attr(section.name)}
          texts=${attr(`pages.${page.id}.${section.name}`)}${own.title ? `\n          title=${attr(own.title)}` : ""}${own.text ? `\n          text=${attr(own.text)}` : ""}${records}
        />`;
        const element = loaded ? `{${loaded} && (\n        ${drawn}\n        )}` : drawn;
        // The project's own component takes no id: the part a button leads to is around it.
        return [
          ledTo.has(`${page.id}/${section.name}`)
            ? `<div id=${attr(section.name)}>\n        ${element}\n        </div>`
            : element,
        ];
      }
      // The footer is the layout's, wherever the section is listed.
      case "footer":
        return [];
      case "chart": {
        const code = chartCode.get(section.name);
        if (!code) return [];
        imports.add("#/kit/Landing", "Section").add("#/generated/app", "app");
        return [
          `{data.charts[${JSON.stringify(section.name)}] && (
        ${open("Section")}
          id=${attr(section.name)}${own.text ? `\n          text=${attr(own.text)}` : ""}
        >
          ${code}
        </Section>
        )}`,
        ];
      }
      case "calculator": {
        if (!section.calculator) return [];
        const model = calculatorModel(`${page.id}.${section.name}`, section.calculator);
        const ui = `${camel(model.name)}Ui`;
        imports.add("#/kit/Landing", "Section").add("#/kit/Calculator", "Calculator");
        imports.add(`#/generated/${kebab(model.name)}`, ui).add("#/generated/app", "app");
        const results = t.section(page.id, section.name).results;
        return [
          `${open("Section")}
          id=${attr(section.name)}${own.title ? `\n          title=${attr(own.title)}` : ""}${own.text ? `\n          text=${attr(own.text)}` : ""}
        >
          <Calculator ui={${ui}} app={app}${results ? ` resultsTitle=${attr(results)}` : ""} />
        </Section>`,
        ];
      }
      case "callToAction":
        imports.add("#/kit/Landing", "CallToAction");
        if (!own.title) imports.add("#/kit/words", "w");
        return [
          `${open("CallToAction")}
          title=${own.title ? attr(own.title) : "{w.readyToStart}"}${
            own.text
              ? `
          text=${attr(own.text)}`
              : ""
          }
          link=${heroLink(section, own.button)}${given.layout === "picture" && own.image ? `\n          image={${literal(picture(own.image))}}` : ""}${contacts ? "\n          contact={site.contact}" : ""}
        />`,
        ];
      default: {
        // Sections of items show nothing until smithable.content.yml gives them items.
        if (!own.items?.length) return [];
        const kit = (
          {
            features: "Features",
            pricing: "Pricing",
            testimonials: "Testimonials",
            faq: "Faq",
          } as Partial<Record<string, string>>
        )[section.kind];
        // A page kind's own part is the kind's page itself.
        if (!kit) return [];
        imports.add("#/kit/Landing", kit);
        if (kit === "Pricing") imports.add("#/kit/words", "w");
        const heading = own.title
          ? `
          title=${attr(own.title)}`
          : "";
        const lead = own.text
          ? `
          text=${attr(own.text)}`
          : "";
        return section.kind === "pricing"
          ? [
              `${open("Pricing")}${heading}${lead}
          plans={${items(section.name)}}
          link=${link(start, "w.getStarted", true)}
        />`,
            ]
          : [
              `${open(kit)}${heading}${section.kind === "features" ? lead : ""}
          items={${items(section.name, section.kind === "features")}}
        />`,
            ];
      }
    }
  };
  if (banded)
    sections
      .filter(
        (s) => !s.own && SECTION_LOOKS[s.kind]?.band !== undefined && sectionParts(s).length > 0,
      )
      .forEach((s, i) => {
        if (i % 2 === 1) alternate.add(s.name);
      });
  const presentedParts = (section: LandingSection): string[] => {
    const parts = sectionParts(section);
    // Nothing to show yet: its place is kept, so a button that leads to it still goes there.
    if (!parts.length && ledTo.has(`${page.id}/${section.name}`))
      return [`<div id=${attr(sectionAnchor(partSections(page), section))} />`];
    const look = ux.pages[page.id]?.looks?.[section.name];
    if (!parts.length || !look) return parts;
    if (look.rhythm || look.measure) {
      imports.add("#/kit/Landing", "SectionPresentation");
      parts.unshift(
        `<SectionPresentation${look.rhythm ? ` rhythm=${attr(look.rhythm)}` : ""}${look.measure ? ` measure=${attr(look.measure)}` : ""}>`,
      );
      parts.push("</SectionPresentation>");
    }
    // Keep the edge outside the presentation wrapper, next to the following section.
    return look.edge && look.edge !== "straight"
      ? [`<div className="contents" data-band-edge=${attr(look.edge)}>`, ...parts, "</div>"]
      : parts;
  };
  const footerSection = sections.find((s) => s.kind === "footer");
  const footerTexts = footerSection ? text(footerSection.name) : undefined;
  const contactBand = contactFooterEnabled(ir, auth, ux, t, page);
  const footer = footerSection
    ? ` footer={${literal({
        ...(footerTexts?.text ? { text: footerTexts.text } : {}),
        links: footerTexts?.items ?? [],
        texts: `pages.${page.id}.${footerSection.name}`,
        ...(contactBand ? { contactBand: true } : {}),
      })}}`
    : "";
  if (framed === "parts") {
    // Before the kind's own part, and after it.
    const at = sections.findIndex((s) => s.own);
    const before = sections.slice(0, Math.max(at, 0)).flatMap(presentedParts);
    const after = sections.slice(at + 1).flatMap(presentedParts);
    const all = [...before, ...after];
    if (all.some((p) => p.includes("pageAccess["))) imports.add("#/generated/pages", "pageAccess");
    const from = JSON.stringify(indexPath(page.route));
    // What the parts show is loaded by the route, before the page (pageRoutes), under one key.
    const hooks = (code: string) => {
      const used = (hook: string, line: string) => {
        imports.add("@tanstack/react-router", hook);
        return line;
      };
      return [
        /\bdata[.[]/.test(code)
          ? used("useRouteContext", `  const data = useRouteContext({ from: ${from} }).parts;\n`)
          : "",
        /\bsearch[.[]|asked\(search\)/.test(code)
          ? used("useSearch", `  const search = useSearch({ from: ${from} });\n`)
          : "",
        /\bnavigate\(/.test(code)
          ? used("useNavigate", `  const navigate = useNavigate({ from: ${from} });\n`)
          : "",
        code.includes("viewer)")
          ? used("useRouteContext", `  const { viewer } = useRouteContext({ from: "__root__" });\n`)
          : "",
      ].join("");
    };
    const part = (name: string, parts: string[]) => `
/** The page's parts ${name === "Before" ? "before" : "after"} its own. */
export function ${name}() {
${
  parts.length
    ? `${hooks(parts.join("\n"))}  return (
    <>
      ${parts.join("\n      ")}
    </>
  );`
    : "  return null;"
}
}
`;
    const search = searched.length
      ? `
/** The parts' own keys in the page's address. */
export const partsSearch = (s: Search) => optional({
  ${searched.join(",\n  ")},
});

/** The address without the parts' keys, for a list that takes every other key as its filter. */
export function pageSearch<S extends object>(search: S) {
  const { ${[...askedFields.map((f) => f.name), ...calendars.flatMap((c) => c.search)]
    .map((entry, i) => `${entry.split(": ")[0]}: _${i}`)
    .join(", ")}, ...own } = search as S & ReturnType<typeof partsSearch>;
  return own;
}
`
      : "";
    const values = [
      ...(rows ? [`...(await ${rows})`] : []),
      ...(charts ? [charts] : []),
      ...calendars.map((c) => c.load),
    ];
    const load = values.length
      ? `
/** What the parts show, loaded with the page. */
export async function loadParts(${loadsByAddress ? "deps: ReturnType<typeof partsSearch>" : ""}) {
  ${calendars.map((c) => `${c.range}\n  `).join("")}return {
    ${values.join(",\n    ")},
  };
}
`
      : "";
    const bodies = `${part("Before", before)}${part("After", after)}`;
    return `${HEADER}${imports.render()}${askedCheck}${rowsFn}${chartsFn}${datesFn}${search}${load}${bodies}`;
  }
  const parts = sections.flatMap(presentedParts);
  // A page of sections without a hero is headed by its title, as other pages are.
  const headed = !framed && !sections.some((s) => s.kind === "hero");
  if (headed) imports.add("#/kit/AppShell", "PageHeader").add("#/generated/pages", "pageUi");
  if (!framed)
    return `${HEADER}${imports.render()}${askedCheck}${rowsFn}${chartsFn}${datesFn}
export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}${t.head(page)}${loader}  component: ${component},
});

function ${component}() {
${loaded ? "  const data = Route.useLoaderData();\n" : ""}${useDates}${needsViewer(parts) ? "  const { viewer } = Route.useRouteContext();\n" : ""}  return (
    <div data-kit="sections">${headed ? `\n      <PageHeader page=${attr(page.id)} ${t.pageHeader(page.id, 8)} />` : ""}
      ${parts.join("\n      ")}
    </div>
  );
}
`;
  // With pages in the site's frame (page-sections.md §4), one signed in is offered the workspace
  // when they may open a page of it, as the site frame does; otherwise the app's first page.
  const sited = ir.pages.some((p) => ux.pages[p.id]?.frame === "site");
  const workspace = sited && hasSignIn(auth) ? workspaceEntries(ir, ux, auth) : [];
  if (workspace.length) imports.add("#/kit/access", "allows");
  const header = workspace.length
    ? `viewer ? ((page) => (page ? { to: page.to, label: w.workspace } : undefined))(([${workspace.join(", ")}] as const).find((p) => allows(p.access, viewer))) : { to: "/sign-in", label: w.signIn }`
    : hasSignIn(auth)
      ? `viewer ? ${link(appPage?.route, "w.openApp(app.name)", true).slice(1, -1)} : { to: "/sign-in", label: w.signIn }`
      : link(appPage?.route, "w.openApp(app.name)", true).slice(1, -1);
  imports.add("#/generated/app", "app");
  // The header's look from smithable.ux.yml (HEADER_LOOKS), e.g. kept at the top as the page scrolls.
  // Over the hero, the bar stands on the hero's own wash: its overlay, else brand on a cover and
  // dark on a photo (as the hero draws it).
  // "over: none" is the file's explicit choice (it masks a theme's over: hero) and draws nothing.
  const headerLook = Object.entries(ux.pages[page.id]?.header ?? {})
    .filter(([key, value]) => !(key === "over" && value === "none"))
    // A compact bar that never draws in, or a bar of its own surface, is drawn as nothing.
    .filter(([key, value]) => !((key === "compact" || key === "look") && value === "none"))
    .map(([key, value]) =>
      key === "over"
        ? [
            key,
            heroLook?.overlay ??
              (heroLook?.layout === "cover"
                ? "brand"
                : // A plain hero on its field: the bar on the field; on a washed one (the primary
                  // as the field, hero-shapes) the bar on the brand's wash, as over a cover.
                  heroLook?.field && heroLook.field !== "none"
                  ? fieldWashed(heroLook.field)
                    ? "brand"
                    : "field"
                  : "dark"),
          ]
        : [key, value],
    );
  // A public page without a hero is headed by its title for screen readers and the smoke test;
  // seen, its first section leads, as the page was laid out. A custom section first, in the
  // hero's place, brings its own heading.
  const unheaded = !sections.some((s) => s.kind === "hero") && sections[0]?.kind !== "custom";
  if (unheaded) imports.add("#/generated/pages", "pageUi").add("#/kit/words", "tx");
  const headerProp = headerLook.length
    ? ` header={{ ${headerLook.map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(", ")} }}`
    : "";
  const width = ux.pages[page.id]?.width;
  const widthProp = width ? ` width="${width}"` : "";
  return `${HEADER}${imports.render()}${askedCheck}${rowsFn}${chartsFn}${datesFn}
export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}${t.head(page)}${loader}  component: ${component},
});

function ${component}() {
${loaded ? "  const data = Route.useLoaderData();\n" : ""}${useDates}${
  hasSignIn(auth)
    ? `  const { viewer } = Route.useRouteContext();
  const router = useRouter();
  const signOut = async () => {
    await authClient.signOut();
    rememberPerson();${auth.assistant ? "\n    forgetAsked();" : ""}
    await router.invalidate();
  };
`
    : ""
}  return (
    <LandingLayout appName={app.name}${t.logo} page=${attr(page.id)} link={${header}}${headerProp}${widthProp}${footer} site={${siteValue(ux, page.id)}}${hasSignIn(auth) ? " viewer={viewer} onSignOut={viewer ? signOut : undefined}" : ""}>${unheaded ? `\n      <h1 className="sr-only">{tx(pageUi[${JSON.stringify(page.id)}].title)}</h1>` : ""}
      ${parts.join("\n      ")}
    </LandingLayout>
  );
}
`;
}

/**
 * The public site's frame, shared by its landing pages and public blogs: the menu (the pages
 * visitors may open, in the spec's order) and the contact details of the landing page's contact
 * section, for the header and the footer.
 */
function homeForSite(ir: SpecIR, auth: AuthIR) {
  const landings = ir.pages.filter((p) => p.pattern.kind === "landing");
  return publicLanding(ir, auth) ?? landings[0];
}

/**
 * The landing page visitors may open that the site's shared texts are taken from: the first listed
 * as public, or with no sign-in (every page open) the first of all. None when every landing is
 * open only to some.
 */
function publicLanding(ir: SpecIR, auth: AuthIR) {
  const landings = ir.pages.filter((p) => p.pattern.kind === "landing");
  return (
    landings.find((p) => auth.public.pages.includes(p.id)) ??
    (hasSignIn(auth) ? undefined : landings[0])
  );
}

/**
 * The contact details for the whole site's frame, which every public page carries: from a landing
 * visitors may open, never from one only some may (the menu's home link keeps its fallback). Its
 * contact section's, or without one the firm's own (`business`), which no part of the page shows.
 */
function siteContact(ir: SpecIR, auth: AuthIR, t: Texts) {
  const home = publicLanding(ir, auth);
  const section =
    home?.pattern.kind === "landing"
      ? home.pattern.sections.find((s) => s.kind === "contact")
      : undefined;
  const texts = home && (section ? t.section(home.id, section.name) : t.business);
  return Object.fromEntries(
    (["address", "phone", "email", "hours"] as const).flatMap((key) =>
      texts?.[key] ? [[key, texts[key] as string]] : [],
    ),
  );
}

function contactFooterEnabled(ir: SpecIR, auth: AuthIR, ux: UxIR, t: Texts, page: PageIR) {
  if (page.pattern.kind !== "landing") return false;
  const footer = page.sections.find((section) => section.kind === "footer");
  return (
    !!footer &&
    ux.pages[page.id]?.looks?.[footer.name]?.layout === "contactBand" &&
    Object.keys(siteContact(ir, auth, t)).length > 0
  );
}

export function siteModule(ir: SpecIR, t: Texts, auth: AuthIR, ux: UxIR): string {
  const home = homeForSite(ir, auth);
  // With the pages in the site frame (page-sections.md §4): one visitors may not open is in the
  // menu of those who may. The named groups each hold their links; main's stand alone.
  const link = (entry: string, said?: string) => {
    const { page: id, section } = siteTarget(entry);
    const page = ir.pages.find((p) => p.id === id);
    const parts = page ? partSections(page) : [];
    const part = parts.find((s) => s.name === section);
    return {
      to: page?.route ?? "/",
      ...(part ? { hash: sectionAnchor(parts, part) } : {}),
      label: said ?? (part ? t.sectionLinkLabel(id, part.name) : code(t.pageTitleOf(id))),
      // The menu's place of a page, for Studio to find it: a part of one has none.
      ...(part ? {} : { page: id }),
      ...(auth.public.pages.includes(id)
        ? {}
        : { access: code(`pageAccess[${JSON.stringify(id)}]`) }),
    };
  };
  const menus = siteMenus(ir, auth, ux);
  const menu = menus.flatMap((m): object[] =>
    m.name === "main"
      ? m.pages.map((entry) => link(entry))
      : [{ label: t.menuLabel(m.name) ?? m.name, items: m.pages.map((entry) => link(entry)) }],
  );
  const filled = siteButton(ir, auth, ux);
  const guarded = [...menus.flatMap((m) => m.pages), ...(filled ? [filled] : [])].some(
    (entry) => !auth.public.pages.includes(siteTarget(entry).page),
  );
  // The privacy page: a footer line, beside the cookie settings.
  const legal = ir.pages
    .filter((p) => p.pattern.kind === "legal" && auth.public.pages.includes(p.id))
    .map((p) => ({ to: p.route, label: code(t.pageTitleOf(p.id)) }));
  const contact = siteContact(ir, auth, t);
  const hidden = SITE_HEADER_PARTS.filter((part) => ux.header?.[part] === false);
  return `${HEADER}import type { LandingSite } from "#/kit/Landing";${guarded ? '\nimport { pageAccess } from "#/generated/pages";' : ""}

/** The public site's frame: the pages visitors may open, and how to reach the business. */
export const site: LandingSite = ${literal({
    ...(home ? { home: home.route } : {}),
    ...(hidden.length ? { hidden } : {}),
    menu,
    ...(filled ? { button: link(filled, t.ownMenuLabel("button")) } : {}),
    ...(legal.length ? { legal } : {}),
    ...(Object.keys(contact).length ? { contact } : {}),
    ...(ux.builtWith ? { builtWith: { name: "Smithable", href: "https://smithable.ai" } } : {}),
  })};
`;
}

/** An order in the query, or, by a computed field, which is no column, as a comparator of its rows. */
type Order = { sql: string; code?: undefined } | { code: string; sql?: undefined } | undefined;

const computedOrder = (key: string, down: boolean, date = true) =>
  `(a, b) => { const x = a.${key}; const y = b.${key}; const aEmpty = x == null${date ? ' || x === ""' : ""}; const bEmpty = y == null${date ? ' || y === ""' : ""}; if (aEmpty || bEmpty) return Number(aEmpty) - Number(bEmpty); return (x < y ? -1 : x > y ? 1 : 0) * ${down ? -1 : 1}; }`;

/**
 * A list page's own order: the ux file's sort, else none, the newest first. Records without a
 * value come last, whichever way the list runs.
 */
export function listOrder(ux: UxIR, pageId: string | undefined, model: ModelIR, t: Texts): Order {
  return sortOrder(pageId === undefined ? undefined : ux.pages[pageId]?.sort, model, t);
}

/** The order a sort names, a field or "-field", for a list page or a records section of its own. */
function sortOrder(sort: string | undefined, model: ModelIR, t: Texts): Order {
  const field = model.fields.find((f) => f.name === sort?.replace(/^-/, ""));
  // A list of other records has nothing to order by, as on the list page.
  if (!sort || !field || (field.type.kind === "relation" && field.type.many)) return undefined;
  const key = dataKey(field);
  const down = sort.startsWith("-");
  const dated = isDated(field);
  if (field.formula) return { code: computedOrder(key, down, dated) };
  if (dated) return { sql: `dateOrder(${names(model, t).table}.${key}, ${down})` };
  const column = `\${${names(model, t).table}.${key}}`;
  return { sql: `sql\`${column} is null, ${column}${down ? " desc" : ""}\`` };
}

/**
 * A card's second line from its row: a start and an end as a range, one value, or several with
 * " · " between. One the viewer may not read, or that is empty, goes with its mark.
 */
function lineCode(
  model: ModelIR,
  fields: FieldIR[] | undefined,
  span: [FieldIR, FieldIR] | undefined,
  n: ReturnType<typeof names>,
  imports: ReturnType<typeof importList>,
): string | undefined {
  const [field, ...more] = fields ?? [];
  if (!field) return undefined;
  if (span) {
    const days = isScalarOf(field, "date");
    imports.add("#/kit/format", "spanText");
    if (!days) imports.add("#/generated/app", "app");
    const [from, until] = span.map((f) => `row.${keyOf(model, f.name)}`);
    return `spanText(${from}, ${until}, ${days ? "true" : "false, app.timeZone"})`;
  }
  if (!more.length) return valueCode(model, field, n, imports);
  const values = [field, ...more].map((f) => valueCode(model, f, n, imports, true));
  return `[${values.join(", ")}].filter(Boolean).join(" · ")`;
}

const isScalarOf = (field: FieldIR, name: string) =>
  field.type.kind === "scalar" && field.type.name === name;

/**
 * One value of a card's line: a choice by its label, an amount in the app's currency, a date or a
 * number after its field's label, else the value as text. A whole number is not grouped: it may
 * be a year. Among `several` a label and its value stay on one row when the line wraps.
 */
function valueCode(
  model: ModelIR,
  field: FieldIR,
  n: ReturnType<typeof names>,
  imports: ReturnType<typeof importList>,
  several = false,
): string {
  const value = `row.${keyOf(model, field.name)}`;
  const own = `${n.ui}.fields.find((f) => f.name === ${JSON.stringify(field.name)})`;
  if (field.type.kind === "choice") {
    imports.add(n.module, n.ui);
    return `${own}?.choices?.find((c) => c.value === ${value})?.label`;
  }
  const type = field.type.kind === "scalar" ? field.type.name : undefined;
  const labelled = (said: string) =>
    `${value} == null ? undefined : [${own}?.label, ${said}].filter(Boolean).join("${several ? "\\u00a0" : " "}")`;
  if (type === "int" || type === "decimal") {
    imports.add(n.module, n.ui);
    if (field.numberFormat !== undefined) {
      imports.add("#/kit/number-display", "fieldNumberText");
      return labelled(`fieldNumberText(${value}, ${JSON.stringify(field.numberFormat)})`);
    }
    if (type === "decimal") imports.add("#/kit/format", "numberText");
    return labelled(type === "int" ? `String(${value})` : `numberText(${value})`);
  }
  if (type === "money") {
    imports.add("#/generated/app", "app").add("#/kit/format", "moneyText");
    return `${value} == null ? undefined : moneyText(${value}, app.currency)`;
  }
  if (type !== "date" && type !== "datetime")
    return `${value} == null ? undefined : String(${value})`;
  imports.add(n.module, n.ui).add("#/kit/format", type === "date" ? "dayText" : "instantText");
  if (type === "datetime") imports.add("#/generated/app", "app");
  return labelled(type === "date" ? `dayText(${value})` : `instantText(${value}, app.timeZone)`);
}

/** Whether the parts read the viewer (a shortcut shown only to those who may open its page). */
const needsViewer = (parts: string[]) => parts.some((p) => p.includes("viewer)"));
