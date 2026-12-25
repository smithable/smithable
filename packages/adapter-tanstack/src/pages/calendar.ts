// A calendar page (`calendar: Session`): a model's records by week or month, in the app's time
// zone. The route loads only the records whose start falls in the range shown, through the
// model's data function, so visitors, members and staff each see what the model's access gives
// them; the kit's Calendar lays them out.
import {
  type FieldIR,
  type ModelIR,
  type PageIR,
  type PatternOf,
  pageModel,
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
  shownTitleKey,
  templateText,
  titleField,
} from "../shared.js";
import { filterCode } from "./list.js";

type CalendarPage = PageIR & { pattern: PatternOf<"calendar"> };

/** Where a model's records open and are made: its crud page, else a data page showing it. */
export function recordPages(model: string, ir: GenContext["ir"]): string | undefined {
  const crud = ir.pages.find((p) => pageModel(p) === model);
  if (crud) return crud.route;
  const data = ir.pages.find((p) => p.pattern.kind === "data" && p.pattern.models.includes(model));
  return data && dataRoute({ base: data.route, models: [] }, model);
}

/** The page that guards where records open (to check the viewer may open it). */
function recordPageId(model: string, ir: GenContext["ir"]): string | undefined {
  return (
    ir.pages.find((p) => pageModel(p) === model) ??
    ir.pages.find((p) => p.pattern.kind === "data" && p.pattern.models.includes(model))
  )?.id;
}

export function calendarRoute(page: CalendarPage, ctx: GenContext): string {
  // A public calendar looked at another time is previewed as visitors get it (show-window.md §6).
  const visitors = ctx.auth.public.pages.includes(page.id) ? ", true" : "";
  const { ir, t } = ctx;
  const { pattern } = page;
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
  const component = `${pascal(page.id)}Page`;
  const imports = importList()
    .add("@tanstack/react-router", "createFileRoute", "useNavigate")
    .add("@tanstack/react-start", "createServerFn")
    .add("drizzle-orm", "and", "gte", "lt")
    .add("zod", "z")
    .add("#/kit/params", "count", "optional", "type Search", "shaped")
    .add("#/db/schema", "* as schema")
    .add("#/generated/app", "app")
    .add("#/generated/pages", "pageAccess")
    .add(`${n.module}.server`, n.access, n.data)
    .add("#/kit/access", "allows")
    .add("#/kit/page-guard", "guardPage")
    .add("#/kit/AppShell", "PageHeader")
    .add("#/kit/Calendar", "Calendar", "calendarRange")
    .add("#/kit/words", "w");
  imports.add("#/lib/viewer.server", "currentViewer");
  // A record not on show now carries one badge, for a person who chose to see it (show-window.md §5).
  if (model.window) imports.add("#/kit/show-window", "windowMark");
  const fromWord = model.window ? t.windowFrom(model, n.ui) : "";
  if (fromWord) imports.add(n.module, n.ui);
  // Places on a record (a session's bookings): its panel lets people book one.
  const reserve = reserveElement(model, ctx, (m, ...ns) => imports.add(m, ...ns), "id");

  // Other records the calendar reads that visitors may not: left out for them, the rest stays. When
  // the calendar's own are such, the page refuses them before anything is read.
  const closed = closedToVisitors(page, model, ctx.auth);
  const refusable = (target: ModelIR) => {
    if (closed || !closedToVisitors(page, target, ctx.auth)) return false;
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
    return f.type.model === USER_MODEL || title !== "id"
      ? title === "$name"
        ? `String((row.${f.name} as { $name?: string } | null | undefined)?.$name ?? "")`
        : `String(row.${f.name}?.${title} ?? "")`
      : `\`#\${row.${f.name}Id}\``;
  };
  const own = titleField(model);
  // A name made of parts (record-names.md) by its function.
  if (!pattern.title && composedName(model)) imports.add(`${n.module}.name`, nameFunction(model));
  const title =
    titleOf(pattern.title ? field(pattern.title) : undefined) ??
    // Without the parts the calendar shows by where the record sits: its start and end.
    (composedName(model)
      ? `${nameFunction(model)}(row as Record<string, unknown>, ${JSON.stringify([starts.name, ...(pattern.ends ? [pattern.ends] : [])])})`
      : undefined) ??
    (own !== "id" ? titleOf(field(own)) : undefined) ??
    titleOf(model.fields.find((f) => f.required && f.type.kind === "relation" && !f.type.many)) ??
    `\`${templateText(n.label)} #\${row.id}\``;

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
  const look = ctx.ux.pages[page.id]?.calendar;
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
      colorItem = `\n        ...colorOf(${value}, ${literal(values)}, ${literal(tones)}),`;
      imports.add("#/kit/Calendar", "colorOf");
    }
  }
  const capacity = look?.capacity;
  // The page's own view and its time-of-day chips (A 215).
  const view = look?.view;
  const timeOfDay = look?.filters?.includes("timeOfDay");
  // The page's own filters (A 215 5b), as a list's: their conditions in getRange, their controls
  // over the calendar, their values in the address.
  const shownUx = ctx.ux.pages[page.id];
  const filtering = page.filters?.length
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
  const filterKeys = filtering?.names ?? [];
  if (timeOfDay) imports.add("#/kit/params", "oneOf");
  const capacityItem = capacity
    ? `\n        places: { left: Number(row.${capacity.left} ?? 0), of: Number(row.${capacity.of} ?? 0) },`
    : "";
  // The records' own page, when it has a path and a name to open them by.
  const path = recordPages(model.name, ir);
  const id = recordPageId(model.name, ir);
  const opens = path && id ? { path, id } : undefined;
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

  return `${HEADER}${imports.render()}
/** The ${inert(n.pluralLabel.toLowerCase())} whose start falls in the range shown, among those the viewer may read. */
const getRange = createServerFn()
  // A real range, and no longer than a month view needs: six weeks, a day before and two after
  // (a month starting on a Sunday spans six).
  .validator(
    z
      .object({ from: z.iso.datetime(), to: z.iso.datetime()${filtering ? ", f: z.record(z.string(), z.string().optional()).optional()" : ""} })
      .refine((r) => Date.parse(r.from) < Date.parse(r.to) && Date.parse(r.to) - Date.parse(r.from) <= 45 * 86_400_000, "The range is not a week or a month."),
  )
  .handler(async ({ data }) => {
    const viewer = await currentViewer();${filtering ? filtering.prelude.map((line) => `\n    ${line}`).join("") : ""}
    const rows = ${previewing ? `${n.data}.asVisitors(viewer, ` : ""}await ${n.data}.list(viewer, ${filtering || shown.length ? `and(${[range, ...shown, ...(filtering?.conditions ?? [])].join(", ")})` : range})${previewing ? ")" : ""};${lengths}${colorLoad}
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
      canCreate: allows(${n.access}.create, viewer) && allows(pageAccess[${JSON.stringify(opens.id)}], viewer),
      canOpen: allows(pageAccess[${JSON.stringify(opens.id)}], viewer),
`
    : ""
}    };
  });
${filtering ? filtering.picks.join("") : ""}
export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`, closed)}${ctx.t.head(page)}  validateSearch: (s: Search) => optional({${
    laneModel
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
  const { items${opens ? ", canCreate, canOpen" : ""}${laneModel ? ", lanes" : ""}${filtering?.options.length ? ", options" : ""} } = Route.useLoaderData();
  const search = Route.useSearch();
  // From this page: a next address built from the one in force is typed by this page's search.
  const navigate = useNavigate({ from: ${JSON.stringify(indexPath(page.route))} });
  return (
    <>
      <PageHeader page=${attr(page.id)} ${t.pageHeader(page.id)} />${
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
      <Calendar
        search={search}
        items={items}${capacity && capacity.look !== "number" ? `\n        places=${JSON.stringify(capacity.look)}` : ""}
        timeZone={app.timeZone}
        dateOnly={${dateOnly}}${view ? `\n        view=${JSON.stringify(view)}` : ""}${timeOfDay ? "\n        timeOfDay" : ""}${laneModel ? "\n        lanes={lanes}" : ""}
        newLabel={w.newOne(${JSON.stringify(n.label.toLowerCase())})}${
          reserve
            ? `
        details={(id) => ${reserve}}`
            : ""
        }
        onNavigate={(next, replace) => navigate({ to: ${JSON.stringify(page.route)}, search: next, replace })}${
          opens
            ? `
        onOpen={canOpen ? (id) => navigate({ to: ${JSON.stringify(join(opens.path, "$id"))}, params: { id: String(id) } }) : undefined}
        onCreate={
          canCreate
            ? (start) => navigate({ to: ${JSON.stringify(join(opens.path, "new"))}, search: { ${starts.name}: ${dateOnly ? "start.slice(0, 10)" : "start"} } })
            : undefined
        }`
            : ""
        }
      />
    </>
  );
}
`;
}

/** The field a calendar places records by, for a model on a calendar page (its new form takes it). */
export function calendarStart(model: ModelIR, ir: GenContext["ir"]): FieldIR | undefined {
  const page = ir.pages.find(
    (p) => p.pattern.kind === "calendar" && p.pattern.model === model.name,
  );
  const name = page?.pattern.kind === "calendar" ? page.pattern.starts : undefined;
  return name === undefined ? undefined : model.fields.find((f) => f.name === name);
}
