// A calendar page (`calendar: Session`): a model's records by week or month, in the app's time
// zone. The route loads only the records whose start falls in the range shown, through the
// model's data function, so visitors, members and staff each see what the model's access gives
// them; the kit's Calendar lays them out.
import {
  camel,
  type FieldIR,
  type LandingSection,
  type ModelIR,
  type PageIR,
  type PatternOf,
  pageModel,
  partSections,
  pascal,
  USER_MODEL,
} from "@smithable/core";
import { looks, reserveElement } from "../data.js";
import { nameFunction } from "../names.js";
import {
  attr,
  closedToVisitors,
  composedName,
  dataKey,
  dataRoute,
  type GenContext,
  guard,
  HEADER,
  importList,
  indexPath,
  inert,
  join,
  literal,
  modelNamed,
  names,
  recordPages,
  said,
  saidInTemplate,
  severalPages,
  shownTitleKey,
  titleField,
} from "../shared.js";
import { filterCode } from "./list.js";

type CalendarPage = PageIR & { pattern: PatternOf<"calendar"> };

/** The words on a block, in the same order as the record's configured name and its fallbacks. */
export function calendarBlockName(model: ModelIR, title?: string) {
  const explicit = model.fields.find((field) => field.name === title);
  if (explicit) return { field: explicit, composed: false };
  if (composedName(model)) return { composed: true };
  const own = titleField(model);
  const field =
    (own !== "id" ? model.fields.find((field) => field.name === own) : undefined) ??
    model.fields.find(
      (field) => field.required && field.type.kind === "relation" && !field.type.many,
    );
  return { field, composed: false };
}

/** Where a model's records open and are made: its crud page, else a data page showing it. */
export function recordRoute(model: string, ir: GenContext["ir"]): string | undefined {
  const [crud] = recordPages(model, ir);
  if (crud) return crud.route;
  const data = ir.pages.find((p) => p.pattern.kind === "data" && p.pattern.models.includes(model));
  return data && dataRoute({ base: data.route, models: [] }, model);
}

/** The page that guards where records open (to check the viewer may open it). */
function recordPageId(model: string, ir: GenContext["ir"]): string | undefined {
  return (
    recordPages(model, ir)[0] ??
    ir.pages.find((p) => p.pattern.kind === "data" && p.pattern.models.includes(model))
  )?.id;
}

type Imports = ReturnType<typeof importList>;
type PageContext = Pick<GenContext, "ir" | "t" | "auth" | "ux">;

/** What a calendar shows: a calendar page's own, or a records section's drawn as one. */
interface CalendarShown {
  pattern: Omit<PatternOf<"calendar">, "kind">;
  /** The page whose look it has (smithable.ux.yml's calendar): colours, places, view. */
  look: string | undefined;
  /** The server function that reads the range shown. */
  fn: string;
  /** A page's section, with its own condition: no filters, and its place in the page's address. */
  section?: { name: string; where: string[]; key: string };
}

/** The code that reads a calendar's records, and the kit's Calendar that draws them. */
function calendarCode(
  page: PageIR,
  { pattern, look: lookPage, fn, section }: CalendarShown,
  ctx: PageContext,
  imports: Imports,
) {
  // A public calendar looked at another time is previewed as visitors get it (show-window.md §6).
  const visitors = ctx.auth.public.pages.includes(page.id) ? ", true" : "";
  const { ir, t } = ctx;
  const model = modelNamed(ir, pattern.model);
  const n = names(model, t);
  // A public calendar looked at another time is previewed as its visitors get it (show-window.md §6).
  const previewing = !!visitors && looks(ctx.ir);
  const shown = model.window
    ? [`${n.data}.reading(viewer${visitors})`]
    : previewing
      ? [`${n.data}.previewed(viewer)`]
      : [];
  const field = (name: string) => model.fields.find((f) => f.name === name) as FieldIR;
  const starts = field(pattern.starts);
  const dateOnly = starts.type.kind === "scalar" && starts.type.name === "date";
  // The records' own page, when it has a path and a name to open them by.
  const path = recordRoute(model.name, ir);
  const id = recordPageId(model.name, ir);
  const opens = path && id ? { path, id } : undefined;
  // On several pages: the one this viewer may open, its address given as canOpen.
  const several = severalPages(model.name, ir, ctx.auth);
  if (several) imports.add("#/generated/pages", "pageFor");
  if (!section) imports.add("@tanstack/react-router", "createFileRoute");
  imports
    .add("@tanstack/react-router", "useNavigate")
    .add("@tanstack/react-start", "createServerFn")
    .add("drizzle-orm", "and", "gte", "lt")
    .add("zod", "z")
    .add("#/kit/params", "count", "optional", "type Search", "shaped")
    .add("#/db/schema", "* as schema")
    .add("#/generated/app", "app");
  if (opens || !section)
    imports
      .add("#/generated/pages", "pageAccess")
      .add(`${n.module}.server`, n.access)
      .add("#/kit/access", "allows");
  imports.add(`${n.module}.server`, n.data);
  if (!section) imports.add("#/kit/page-guard", "guardPage").add("#/kit/AppShell", "PageHeader");
  imports.add("#/kit/Calendar", "Calendar", "calendarRange").add("#/kit/words", "w");
  imports.add("#/lib/viewer.server", "currentViewer");
  // A record not on show now carries one badge, for a person who chose to see it (show-window.md §5).
  if (model.window) imports.add("#/kit/show-window", "windowMark");
  const fromWord = model.window ? t.windowFrom(model, n.ui) : "";
  if (fromWord) imports.add(n.module, n.ui);
  // Places on a record (a session's bookings): its panel lets people book one.
  const reserve = reserveElement(model, ctx, (m, ...ns) => imports.add(m, ...ns), "id");

  // Other records the calendar reads that visitors may not: left out for them, the rest stays. When
  // the calendar's own are such, the page refuses them before anything is read.
  // A part beside a kind's own: a role that opens the page may not read what it shows.
  const beside = !!section && page.sections.some((s) => s.own);
  const closed = beside || closedToVisitors(page, model, ctx.auth);
  const refusable = (target: ModelIR) => {
    if (!beside && (closed || !closedToVisitors(page, target, ctx.auth))) return false;
    imports.add("#/kit/access", "unlessRefused");
    return true;
  };

  // How long a record lasts: its end, a duration here or one reference away, else an hour (or the day).
  let lengths = "";
  let end: string;
  if (pattern.ends)
    end = `row.${pattern.ends} ?? new Date(row.${starts.name}.getTime() + 3_600_000)`;
  else if (pattern.duration?.includes(".")) {
    const [ref, minutes] = pattern.duration.split(".") as [string, string];
    const target = modelNamed(ir, (field(ref).type as { model: string }).model);
    const tn = names(target, t);
    imports.add(`${tn.module}.server`, tn.data);
    lengths = `\n    // How long each ${target.name} lasts, among those the viewer may read.\n    const minutes = new Map((${refusable(target) ? `(await ${tn.data}.list(viewer).catch(unlessRefused)) ?? []` : `await ${tn.data}.list(viewer)`}).map((r) => [r.id, r.${minutes}]));`;
    end = `new Date(row.${starts.name}.getTime() + (minutes.get(row.${ref}Id) ?? 60) * 60_000)`;
  } else if (pattern.duration)
    end = `new Date(row.${starts.name}.getTime() + (row.${pattern.duration} ?? 60) * 60_000)`;
  else end = `new Date(row.${starts.name}.getTime() + 3_600_000)`;

  // What a block says: the given field or reference, the model's title field, or its first
  // required reference's title.
  const titleOf = (f: FieldIR | undefined): string | undefined => {
    if (!f) return undefined;
    if (f.type.kind !== "relation") return `String(row.${f.name} ?? "")`;
    const title = shownTitleKey(ir, f.type.model);
    if (f.type.model === USER_MODEL)
      return `(row.${f.name} ? row.${f.name}.${title} || w.noNameYet : "")`;
    return title !== "id"
      ? title === "$name"
        ? `String((row.${f.name} as { $name?: string } | null | undefined)?.$name ?? "")`
        : `String(row.${f.name}?.${title} ?? "")`
      : `\`#\${row.${f.name}Id}\``;
  };
  const block = calendarBlockName(model, pattern.title);
  // A name made of parts (record-names.md) by its function.
  if (block.composed) imports.add(`${n.module}.name`, nameFunction(model));
  const title =
    titleOf(block.field) ??
    // Without the parts the calendar shows by where the record sits: its start and end.
    (block.composed
      ? `${nameFunction(model)}(row as Record<string, unknown>, ${JSON.stringify([starts.name, ...(pattern.ends ? [pattern.ends] : [])])})`
      : undefined) ??
    `\`${saidInTemplate(t, n.label)} #\${row.id}\``;

  // Records that take someone's time (appointments.md §1): a day view with a column for each of them.
  const occupied = model.occupies;
  const laneRef = occupied && field(occupied.resource);
  const laneModel =
    laneRef?.type.kind === "relation" ? modelNamed(ir, laneRef.type.model) : undefined;
  let lanes = "";
  if (laneModel) {
    const ln = names(laneModel, t);
    const laneTitle = titleField(laneModel);
    imports.add(`${ln.module}.server`, ln.data);
    lanes = `
      // Whose time the records take, among those the viewer may read, in their order (as "anyone"
      // takes them): the day view's columns.
      lanes: ${refusable(laneModel) ? `(await ${ln.data}.list(viewer).catch(unlessRefused))?` : `(await ${ln.data}.list(viewer))`}.map((r) => ({ id: r.id, title: ${laneTitle === "id" ? `\`#\${r.id}\`` : `String(r.${laneTitle} ?? "")`} })).sort((a, b) => a.id - b.id),`;
  }

  // The blocks' colour and places left (the ux file's calendar, look-gap §4).
  const look = lookPage === undefined ? undefined : ctx.ux.pages[lookPage]?.calendar;
  const colorBy = look?.colorBy;
  let colorLoad = "";
  let colorItem = "";
  if (colorBy) {
    const reference = colorBy.kind === "record" ? colorBy.reference : colorBy.reference;
    const target = modelNamed(ir, colorBy.model);
    const refKey = reference ? `row.${dataKey(field(reference))}` : "";
    if (colorBy.kind === "record") {
      // Each referenced record its own hue, by its number: the same for everyone who looks.
      colorItem = `\n        hue: ${refKey} ?? undefined,`;
    } else {
      const through = reference !== undefined;
      if (through) {
        const tn = names(target, t);
        imports.add(`${tn.module}.server`, tn.data);
      }
      // A choice's value: its tone, or a hue by the value's place among the choice's.
      const field = target.fields.find((f) => f.name === colorBy.field);
      const values = field?.type.kind === "choice" ? field.type.values : [];
      const tones = ctx.ux.tones[`${target.name}.${colorBy.field}`] ?? {};
      const value = through ? `colors.get(${refKey} as number)` : `row.${colorBy.field}`;
      if (through)
        colorLoad = `\n    // Each ${target.name}'s ${colorBy.field}, for the blocks' colour (none where the viewer may not read them).\n    const colors = new Map((await ${names(target, t).data}.list(viewer).catch(() => [])).map((r) => [r.id, r.${colorBy.field}]));`;
      // The colour says a value: the block says it in words too, by the label the model's
      // description has (a label is written once, words-once.md).
      const words = names(target, t);
      imports.add(words.module, words.ui);
      colorItem = `\n        ...colorOf(${value}, ${literal(values)}, ${literal(tones)}),\n        said: ${words.ui}.fields.find((f) => f.name === ${JSON.stringify(colorBy.field)})?.choices?.find((c) => c.value === ${value})?.label,`;
      imports.add("#/kit/Calendar", "colorOf");
    }
  }
  const capacity = look?.capacity;
  // The page's own view and its time-of-day chips (A 215).
  const view = look?.view;
  const timeOfDay = !section && look?.filters?.includes("timeOfDay");
  // The page's own filters (A 215 5b), as a list's: their conditions in getRange, their controls
  // over the calendar, their values in the address.
  const shownUx = ctx.ux.pages[page.id];
  const filtering =
    !section && page.filters?.length
      ? filterCode(
          page,
          model,
          t,
          ir,
          undefined,
          undefined,
          undefined,
          shownUx?.filtersShown,
          shownUx?.filterPick,
          shownUx?.filtersLook,
          ctx.auth,
        )
      : undefined;
  if (filtering) {
    imports.add("#/kit/Filters", "Filters").add("#/kit/params", "text");
    if (filtering.imports.lists) imports.add("drizzle-orm", "inArray");
    if (filtering.imports.choices) imports.add(n.module, n.ui);
    if (filtering.imports.toggles || filtering.imports.people) imports.add("drizzle-orm", "eq");
    if (filtering.imports.blanks) imports.add("drizzle-orm", "or", "isNull");
    if (filtering.imports.people)
      imports.add("drizzle-orm", "or", "isNull", "asc").add("#/db", "db");
    if (filtering.imports.ranges) imports.add("#/kit/filter", "inRange");
    if (filtering.picks.length) imports.add("#/kit/person-time.server", "asPerson");
    if (filtering.imports.dated)
      imports.add("#/generated/app", "app").add("#/kit/person-time.server", "personZone");
    if (filtering.imports.titles) imports.add("#/kit/format", "titleOf");
    for (const m of filtering.modules) imports.add(m.module, m.data);
  }
  if (timeOfDay) imports.add("#/kit/params", "oneOf");
  const capacityItem = capacity
    ? `\n        places: { left: Number(row.${capacity.left} ?? 0), of: Number(row.${capacity.of} ?? 0) },`
    : "";
  const range = dateOnly
    ? `and(gte(${n.table}.${starts.name}, data.from.slice(0, 10)), lt(${n.table}.${starts.name}, data.to.slice(0, 10)))`
    : `and(gte(${n.table}.${starts.name}, new Date(data.from)), lt(${n.table}.${starts.name}, new Date(data.to)))`;
  const start = dateOnly ? `new Date(\`\${row.${starts.name}}T00:00:00Z\`)` : `row.${starts.name}`;
  // The range finds no record without a start; where one may be empty, the types are told so (T5321).
  const [eachRow, eachDone] =
    starts.required || dateOnly
      ? ["rows.map((row) => ({", "}))"]
      : [`rows.flatMap((row) => !row.${starts.name} ? [] : [{`, "}])"];
  const itemEnd = dateOnly ? `new Date(\`\${row.${starts.name}}T23:59:00Z\`)` : end;

  const list = `${n.data}.list(viewer, ${filtering || shown.length || section?.where.length ? `and(${[range, ...shown, ...(section?.where ?? []), ...(filtering?.conditions ?? [])].join(", ")})` : range})`;
  if (section && closed) imports.add("#/kit/access", "unlessRefused");
  const rows = !section
    ? `${previewing ? `${n.data}.asVisitors(viewer, ` : ""}await ${list}${previewing ? ")" : ""};`
    : `await ${list}${previewing ? `.then((rows) => ${n.data}.asVisitors(viewer, rows))` : ""}${closed ? ".catch(unlessRefused);\n    if (!rows) return null" : ""};`;
  // What the calendar keeps in the address: bare on its own page and for a page's first calendar,
  // else after its section's name (page-sections.md §2).
  const keys = [...(laneModel ? ["day"] : []), "week", "month", ...(view ? ["from"] : []), "open"];
  const inAddress = (k: string) => JSON.stringify(`${section?.key ?? ""}${k}`);
  const member = (k: string) => (section?.key ? `[${inAddress(k)}]` : `.${k}`);
  const from = section ? `data[${JSON.stringify(section.name)}].` : "";
  // A calendar among other parts keeps the page where it is.
  const to = `to: ${JSON.stringify(page.route)}`;
  const moves = !section
    ? `(next, replace) => navigate({ ${to}, search: next, replace })`
    : section.key
      ? `(next, replace) => navigate({ ${to}, search: (now) => { const at = next({ ${keys.map((k) => `${k}: now${member(k)}`).join(", ")} }); return { ...now, ${keys.map((k) => `${inAddress(k)}: at.${k}`).join(", ")} }; }, replace, resetScroll: false })`
      : `(next, replace) => navigate({ ${to}, search: next, replace, resetScroll: false })`;

  return {
    opens,
    closed,
    filtering,
    timeOfDay,
    view,
    lanes: laneModel !== undefined,
    keys,
    member,
    inAddress,
    code: `/** The ${inert(n.pluralLabel.toLowerCase())} whose start falls in the range shown, among those the viewer may read. */
const ${fn} = createServerFn()
  // A real range, and no longer than a month view needs: six weeks, a day before and two after
  // (a month starting on a Sunday spans six).
  .validator(
    z
      .object({ from: z.iso.datetime(), to: z.iso.datetime()${filtering ? ", f: z.record(z.string(), z.string().optional()).optional()" : ""} })
      .refine((r) => Date.parse(r.from) < Date.parse(r.to) && Date.parse(r.to) - Date.parse(r.from) <= 45 * 86_400_000, "The range is not a week or a month."),
  )
  .handler(async ({ data }) => {
    const viewer = await currentViewer();${filtering ? filtering.prelude.map((line) => `\n    ${line}`).join("") : ""}
    const rows = ${rows}${lengths}${colorLoad}
    return {
      items: ${eachRow}
        id: row.id,
        start: ${start},
        end: ${itemEnd},
        title: ${title},${colorItem}${capacityItem}${model.window ? `\n        badge: windowMark(row.windowFrom, row.windowUntil, app.timeZone${fromWord}),` : ""}${
          laneRef
            ? `
        lane: row.${dataKey(laneRef)},`
            : ""
        }
      ${eachDone},${lanes}
${filtering?.options.length ? `      options: { ${filtering.options.join(", ")} },\n` : ""}${
  // Without a page of their own its records are neither opened nor made from here.
  opens
    ? `      // Records are made on their page: the viewer must be able to open it, too.
      canCreate: allows(${n.access}.create, viewer) && ${several ? `pageFor(${JSON.stringify(model.name)}, viewer) !== undefined` : `allows(pageAccess[${JSON.stringify(opens.id)}], viewer)`},
      canOpen: ${several ? `pageFor(${JSON.stringify(model.name)}, viewer)` : `allows(pageAccess[${JSON.stringify(opens.id)}], viewer)`},
`
    : ""
}    };
  });
`,
    element: `<Calendar
        search={${section ? `{ ${keys.map((k) => `${k}: search${member(k)}`).join(", ")} }` : "search"}}
        items={${from}items}${capacity && capacity.look !== "number" ? `\n        places=${JSON.stringify(capacity.look)}` : ""}
        timeZone={app.timeZone}
        dateOnly={${dateOnly}}${view ? `\n        view=${JSON.stringify(view)}` : ""}${timeOfDay ? "\n        timeOfDay" : ""}${laneModel ? `\n        lanes={${from}lanes}` : ""}
        newLabel={w.newOne(${said(t, n.label.toLowerCase())})}${
          reserve
            ? `
        details={(id) => ${reserve}}`
            : ""
        }
        onNavigate={${moves}}${
          opens
            ? `
        onOpen={${from}canOpen ? (id) => navigate(${several ? `{ href: \`\${${from}canOpen}\${id}\` }` : `{ to: ${JSON.stringify(join(opens.path, "$id"))}, params: { id: String(id) } }`}) : undefined}
        onCreate={
          ${from}canCreate
            ? (start) => navigate(${several ? `{ href: \`\${${from}canOpen}new?${starts.name}=\${encodeURIComponent(${dateOnly ? "start.slice(0, 10)" : "start"})}\` }` : `{ to: ${JSON.stringify(join(opens.path, "new"))}, search: { ${starts.name}: ${dateOnly ? "start.slice(0, 10)" : "start"} } }`})
            : undefined
        }`
            : ""
        }
      />`,
  };
}

export function calendarRoute(page: CalendarPage, ctx: GenContext): string {
  const imports = importList();
  const { opens, closed, filtering, timeOfDay, view, lanes, code, element } = calendarCode(
    page,
    { pattern: page.pattern, look: page.id, fn: "getRange" },
    ctx,
    imports,
  );
  const filterKeys = filtering?.names ?? [];
  const component = `${pascal(page.id)}Page`;
  return `${HEADER}${imports.render()}
${code}${filtering ? filtering.picks.join("") : ""}
export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`, closed)}${ctx.t.head(page)}  validateSearch: (s: Search) => optional({${
    lanes
      ? `
    day: shaped(s.day, /^\\d{4}-\\d{2}-\\d{2}$/),`
      : ""
  }
    week: shaped(s.week, /^\\d{4}-W\\d{2}$/),
    month: shaped(s.month, /^\\d{4}-\\d{2}$/),${
      view
        ? `
    from: shaped(s.from, /^\\d{4}-\\d{2}-\\d{2}$/),`
        : ""
    }${
      timeOfDay
        ? `
    time: oneOf(s.time, ["morning", "afternoon", "evening"] as const),`
        : ""
    }
    // The record whose panel is open, so a sign-in or a link returns to it.
    open: count(s.open),${filterKeys.map((k) => `\n    ${k}: text(s.${k}),`).join("")}
  }),
  // The period shown decides what is loaded; opening a record's panel, or a time of day, loads
  // nothing again.
  loaderDeps: ({ search: { open: _open${timeOfDay ? ", time: _time" : ""}, ...period } }) => period,
  loader: ({ deps }) => {
    const range = calendarRange(deps, app.timeZone${view ? `, ${JSON.stringify(view)}` : ""});
    return getRange({ data: { from: range.from.toISOString(), to: range.to.toISOString()${filterKeys.length ? `, f: { ${filterKeys.map((k) => `${k}: deps.${k}`).join(", ")} } as Record<string, string>` : ""} } });
  },
  component: ${component},
});

function ${component}() {
  const { items${opens ? ", canCreate, canOpen" : ""}${lanes ? ", lanes" : ""}${filtering?.options.length ? ", options" : ""} } = Route.useLoaderData();
  const search = Route.useSearch();
  // From this page: a next address built from the one in force is typed by this page's search.
  const navigate = useNavigate({ from: ${JSON.stringify(indexPath(page.route))} });
  return (
    <>
      <PageHeader page=${attr(page.id)} ${ctx.t.pageHeader(page.id)} />${
        filtering
          ? `
      <Filters
        filters={${literal(filtering.controls)}}
        values={{ ${filterKeys.map((k) => `${k}: search.${k}`).join(", ")} }}
        timeZone={app.timeZone}
        onChange={(_, change) => navigate({ to: ${JSON.stringify(page.route)}, search: (now) => ({ ...now, ...change(now), open: undefined }), replace: true, resetScroll: false })}
      />`
          : ""
      }
      ${element}
    </>
  );
}
`;
}

/** The parts of a page drawn as a calendar. */
export const calendarSections = (page: PageIR): LandingSection[] =>
  partSections(page).filter((s) => s.model && s.view === "calendar" && s.starts);

/**
 * A records section drawn as a calendar (page-sections.md §2). A model with a calendar page placed
 * by the same date looks as it does there: how long a record lasts, its title, colours and places.
 */
export function sectionCalendar(
  page: PageIR,
  section: LandingSection,
  where: string[],
  ctx: PageContext,
  imports: Imports,
) {
  const model = section.model as string;
  const starts = section.starts as string;
  const like = ctx.ir.pages.find(
    (p) =>
      p.pattern.kind === "calendar" && p.pattern.model === model && p.pattern.starts === starts,
  );
  // Beside a kind's own part every calendar's keys carry its name, never to meet the kind's own.
  const first =
    !page.sections.some((s) => s.own) && calendarSections(page)[0]?.name === section.name;
  const fn = `get${pascal(page.id)}${pascal(section.name)}Range`;
  const { closed, view, keys, member, inAddress, code, element } = calendarCode(
    page,
    {
      pattern: like?.pattern.kind === "calendar" ? like.pattern : { model, starts },
      look: like?.id,
      fn,
      section: { name: section.name, where, key: first ? "" : `${section.name}.` },
    },
    ctx,
    imports,
  );
  const shape: Record<string, string> = {
    day: "/^\\d{4}-\\d{2}-\\d{2}$/",
    week: "/^\\d{4}-W\\d{2}$/",
    month: "/^\\d{4}-\\d{2}$/",
    from: "/^\\d{4}-\\d{2}-\\d{2}$/",
  };
  const period = keys.filter((k) => k !== "open");
  // Never the name of the kit's calendarRange, which a section named "calendar" would take.
  const range = `${camel(section.name)}Shown`;
  return {
    closed,
    code,
    element,
    /** Its keys in the page's address, checked. */
    search: keys.map((k) =>
      k === "open"
        ? `${inAddress(k)}: count(s${member(k)})`
        : `${inAddress(k)}: shaped(s${member(k)}, ${shape[k]})`,
    ),
    /** Its open record, which loads nothing again. */
    open: inAddress("open"),
    /** The range shown, before the loader's answer, and what the answer holds. */
    range: `const ${range} = calendarRange({ ${period.map((k) => `${k}: deps${member(k)}`).join(", ")} }, app.timeZone${view ? `, ${JSON.stringify(view)}` : ""});`,
    load: `${JSON.stringify(section.name)}: await ${fn}({ data: { from: ${range}.from.toISOString(), to: ${range}.to.toISOString() } })`,
  };
}

/**
 * The fields the app's calendars place a model's records by, each once, a calendar page's before a
 * section's: the model's new form takes any of them, from the calendar it was opened from.
 */
export function calendarStarts(model: ModelIR, ir: GenContext["ir"]): FieldIR[] {
  const names = [
    ...ir.pages.flatMap((p) =>
      p.pattern.kind === "calendar" && p.pattern.model === model.name ? [p.pattern.starts] : [],
    ),
    ...ir.pages
      .flatMap(calendarSections)
      .flatMap((s) => (s.model === model.name ? [s.starts] : [])),
  ];
  return [...new Set(names)].flatMap((name) => model.fields.filter((f) => f.name === name));
}
