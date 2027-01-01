// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).
import {
  type AuthIR,
  camel,
  type DashboardItem,
  DUE_WITHIN,
  humanize,
  kebab,
  type ModelIR,
  type PageIR,
  pascal,
  plural,
  type SpecIR,
  type UxIR,
} from "@smithable/core";
import { listArguments } from "../data.js";
import {
  adminPage,
  askedPage,
  askPage,
  attr,
  type Called,
  closedToVisitors,
  composedName,
  doorTo,
  guard,
  HEADER,
  importedAs,
  importList,
  indexPath,
  join,
  keyOf,
  kindOfDate,
  leadsTo,
  literal,
  longTitle,
  makesNone,
  modelNamed,
  names,
  opensAsked,
  opensAt,
  recordPages,
  said,
  saidAttr,
  shownRowTitle,
  type Texts,
  withOwnNames,
} from "../shared.js";
import {
  addsComputed,
  allOf,
  chartParts,
  numberOf,
  queryImports,
  tallyCall,
  tileKind,
  tileWhere,
  whereRows,
} from "./charts.js";

/**
 * A dashboard: its numbers are added up in the query over the records the viewer may read
 * (T5263), so they follow the same access rules as the lists. A computed field is no column: the
 * records of a tile that adds one up, or lists what is due by one, are read and worked out here.
 */
export const dashboardParts = (
  page: PageIR,
  items: DashboardItem[],
  ir: SpecIR,
  t: Texts,
  ux: UxIR,
  auth?: AuthIR,
) =>
  withOwnNames(
    items.flatMap((item) => item.query ?? []),
    "query",
    (called) => writeDashboard(called, page, items, ir, t, ux, auth),
    (p) => [p.route.render(), p.view.render(), p.serverFn, p.routeDef, p.body].join("\n"),
  );

function writeDashboard(
  called: Called,
  page: PageIR,
  items: DashboardItem[],
  ir: SpecIR,
  t: Texts,
  ux: UxIR,
  auth?: AuthIR,
) {
  const component = `${pascal(page.id)}Page`;
  const fn = `get${pascal(page.id)}`;
  const route = importList()
    .add("@tanstack/react-router", "createFileRoute")
    .add("@tanstack/react-start", "createServerFn")
    .add("#/generated/pages", "pageAccess")
    .add("#/kit/page-guard", "guardPage")
    .add("#/lib/viewer.server", "currentViewer");
  const view = importList()
    .add("#/generated/app", "app")
    .add("#/generated/pages", "pageUi")
    .add("#/kit/AppShell", "PageHeader");
  const rowsOf = (model: string) => camel(plural(model));
  // The latest changes need the activity, kept where people sign in (the team page has it).
  const team = adminPage(ir);
  items = items.filter((i) => i.kind !== "activity" || team);
  // A query reads its own records.
  const models = [
    ...new Set(items.filter((i) => !i.query && i.kind !== "activity").map((i) => i.model)),
  ];
  for (const name of models) {
    const n = names(modelNamed(ir, name), t);
    route.add(`#/generated/${kebab(name)}.server`, n.data);
  }
  // Models visitors may not read on a page they may open: their tiles are left out for them, never
  // shown as none. When that is every tile, the page refuses them (a query may give visitors what
  // it chooses, so a page with one stays).
  const unread = (name: string) => closedToVisitors(page, modelNamed(ir, name), auth);
  const closed = models.length > 0 && models.every(unread) && !items.some((i) => i.query);
  const refusable = (name: string) => !closed && unread(name);
  if (items.some((i) => i.kind !== "activity" && refusable(i.model)))
    route.add("#/kit/access", "unlessRefused");
  // Nor for whoever reads only what they made and may make none, unless they have one all the same.
  const none = (name: string) => `no${pascal(plural(name))}`;
  const barren = new Map(
    models.flatMap((name) => {
      const roles = makesNone(page, modelNamed(ir, name), ir.models, auth);
      return roles.length ? [[name, roles] as const] : [];
    }),
  );
  // A period (reports.md §2.4): the rows inside it beside all of them; what is due and whether
  // there is anything at all look at all of them.
  const period = page.period;
  const within = (model: string) => (period?.[model] ? `${rowsOf(model)}Within` : rowsOf(model));
  const inPeriod = (model: string) => (period?.[model] ? `${rowsOf(model)}In` : undefined);
  const computedDue = (i: DashboardItem) =>
    Boolean(i.when && modelNamed(ir, i.model).fields.find((f) => f.name === i.when)?.formula);
  /** Whether a tile needs its model's records themselves, all of them. */
  const needsRows = (i: DashboardItem) =>
    i.kind !== "activity" && !i.query && (addsComputed(i, ir) || computedDue(i));
  const listed = (model: string) => items.some((i) => i.model === model && needsRows(i));
  /** Whether the viewer reads none of the model's records at all. */
  const isEmpty = (name: string) =>
    listed(name)
      ? `${rowsOf(name)}${refusable(name) ? "?" : ""}.length === 0`
      : `${rowsOf(name)}${refusable(name) ? "?." : ""}[0]?.records === 0`;
  if (period)
    route
      .add("#/db/schema", "* as schema")
      .add("#/generated/app", "app")
      .add("#/kit/filter", "inRange")
      .add("#/kit/params", "optional", "text", "type Search")
      .add("#/kit/person-time.server", "personZone");
  if (period)
    view
      .add("#/kit/Filters", "Filters")
      .add("#/kit/words", "w")
      .add("@tanstack/react-router", "useNavigate");
  const values: string[] = [];
  // Where a model's records open from here; where that depends on who is looking, pageFor says.
  const asked = new Map<string, ModelIR>();
  const visited = Boolean(auth?.public.pages.includes(page.id));
  const opening = (model: ModelIR) => {
    const to = doorTo(model.name, ir, auth, page);
    if (to === "asked") {
      asked.set(model.name, model);
      view.add("#/generated/pages", "pageFor");
    }
    return to;
  };
  const tileOf = (item: DashboardItem) => {
    if (item.kind === "activity") {
      // The app's latest changes, described as the Activity page does, for administrators;
      // for anyone else there is no tile at all (look-gap §4).
      route
        .add("drizzle-orm", "desc")
        .add("#/db", "db")
        .add("#/db/schema", "auditLog")
        .add("#/generated/activity.server", "describeActivity");
      view.add("#/kit/Dashboard", "RecentChanges");
      values.push(
        `${item.name}: viewer?.role === "admin" ? describeActivity(db.select().from(auditLog).orderBy(desc(auditLog.id)).limit(${item.limit ?? 8}).all()).lines.map(({ id, at, who, action, record }) => ({ id, at, who, action, record })) : null`,
      );
      const label = t.section(page.id, item.name).label ?? humanize(item.name);
      return {
        block: "panel",
        code: `{data.${item.name} && (
          <RecentChanges label=${saidAttr(t, label)} lines={data.${item.name}} all=${attr(`${team?.route ?? ""}/activity`.replace("//", "/"))} />
        )}`,
      };
    }
    const model = modelNamed(ir, item.model);
    const n = names(model, t);
    const whole = needsRows(item);
    const filtered = whereRows(item.when ? rowsOf(item.model) : within(item.model), item.where);
    const where = tileWhere(item, ir, t, item.when ? undefined : inPeriod(item.model));
    /** The first records of the model that fit, by `order` (else the newest first). */
    const first = (condition: string | undefined, limit?: number, order?: string) => {
      const args = [
        condition,
        ...listArguments(model, ir).map((a) => (a === "order" ? order : limit?.toString())),
      ];
      while (args.length && args.at(-1) === undefined) args.pop();
      return `await ${n.data}.list(${["viewer", ...args.map(String)].join(", ")})`;
    };
    const value = numberOf(item, ir);
    const kind = tileKind(item, ir);
    const label = t.section(page.id, item.name).label ?? humanize(item.name);
    if (item.kind === "list" && item.when) {
      // What is due: the records whose date falls before the end of the span, the overdue
      // first and marked, linked to their pages; with nothing due, one line says so.
      route.add("#/kit/aggregate", "due");
      view.add("#/kit/Dashboard", "DueList");
      const span = `${literal(item.within ?? DUE_WITHIN)}, ${JSON.stringify(ir.app.timezone ?? "UTC")}`;
      // The query settles the order and the first few; `due` leaves out what is after the span.
      const column = `${n.table}.${item.when}`;
      const found = whole
        ? filtered
        : first(allOf([where, `isNotNull(${column})`]), item.limit ?? 5, `asc(${column})`);
      if (!composedName(model) && longTitle(model)) route.add("#/kit/format", "titleOf");
      const target = opening(model);
      values.push(
        `${item.name}: due(${found}, (row) => row.${item.when}, ${span}).slice(0, ${item.limit ?? 5}).map(({ row, day, overdue }) => ({ id: row.id, title: ${shownRowTitle(model, "row")}, day, overdue }))`,
      );
      return {
        block: "panel",
        code: `<DueList label=${saidAttr(t, label)} rows={data.${item.name}}${target === "asked" ? ` href={${askedPage(model)} && \`\${${askedPage(model)}}\\\${id}\`}` : target ? ` href=${attr(join(target.route, "${id}"))}` : ""} />`,
      };
    }
    if (item.kind === "list") {
      if (item.query)
        route
          .add(`#/custom/queries/${kebab(item.query)}`, importedAs(item.query, called))
          .add("#/kit/caller.server", "asCaller");
      view
        .add("@tanstack/react-router", "useNavigate")
        .add(n.module, n.ui)
        .add("#/kit/ModelTable", "ModelTable");
      values.push(
        item.query
          ? `${item.name}: (await ${refusable(item.model) ? `Promise.resolve().then(() => asCaller(viewer, ${called(item.query)})).catch(unlessRefused))?` : `asCaller(viewer, ${called(item.query)}))`}.slice(0, ${item.limit ?? 5})`
          : `${item.name}: ${first(where, item.limit ?? 5)}`,
      );
      const target = opening(model);
      // The same columns as the model's own list page.
      const own = target === "asked" ? recordPages(model.name, ir)[0] : target;
      const columns = own && ux.pages[own.id]?.columns?.map((name) => keyOf(model, name));
      return {
        block: "list",
        code: `<section aria-labelledby=${attr(`${item.name}-title`)} className="space-y-3">
        <h2 id=${attr(`${item.name}-title`)} className="font-semibold">{${said(t, label)}}</h2>
        <ModelTable
          ui={${n.ui}}
          app={app}${columns ? `\n          columns={${literal(columns)}}` : ""}
          rows={data.${item.name}}${
            target
              ? `
          ${(target === "asked" ? opensAsked("row", model, visited) : opensAt(target.route, "row", model, auth, [page, target])).join("\n          ")}`
              : ""
          }
        />
      </section>`,
      };
    }
    if (item.kind === "chart") {
      const chart = chartParts(item, whole ? { rows: filtered } : { where }, ir, t, route, view, {
        label,
        kind,
        inside: period?.[item.model] ? "Boolean(data.period)" : undefined,
      });
      values.push(`${item.name}: ${chart.value}`);
      return { block: "chart", code: chart.code(`data.${item.name}`) };
    }
    view.add("#/kit/Dashboard", "StatCard", "formatNumber");
    if (item.measure === "count")
      values.push(
        `${item.name}: ${n.data}.count(${["viewer", ...(where ? [where] : [])].join(", ")}) ?? 0`,
      );
    else if (whole) {
      route.add("#/kit/aggregate", item.measure === "sum" ? "sum" : "average");
      values.push(
        `${item.name}: ${item.measure === "sum" ? "sum" : "average"}(${filtered}, ${value})`,
      );
    } else
      values.push(
        `${item.name}: await ${tallyCall(item, ir, t, where)}.then(([all]) => ${item.measure === "sum" ? "all?.total ?? 0" : "(all?.count ? all.total / all.count : null)"})`,
      );
    return {
      block: "stat",
      code: `<StatCard label=${saidAttr(t, label)} value={formatNumber("${kind}", data.${item.name}, app)} />`,
    };
  };
  const tiles = items.map((item) => {
    const tile = tileOf(item);
    if (item.kind === "activity") return tile;
    const left = !item.query && barren.has(item.model);
    if (!left && !refusable(item.model)) return tile;
    const name = item.name;
    // The value is the tile's own expression, after its name (a query's says it itself).
    if (!item.query) {
      let value = (values.at(-1) as string).slice(name.length + 2);
      if (refusable(item.model))
        value = `${needsRows(item) ? within(item.model) : rowsOf(item.model)} && (${value})`;
      if (left) value = `${none(item.model)} ? undefined : (${value})`;
      values[values.length - 1] = `${name}: ${value}`;
    }
    const drawn = tile.code.startsWith("{") ? `<>${tile.code}</>` : tile.code;
    return { ...tile, code: `{data.${name} !== undefined && (${drawn})}` };
  });
  // Numbers side by side (a run of them shares a grid); charts and lists take the full width.
  const groups: { stat: boolean; codes: string[] }[] = [];
  for (const tile of tiles) {
    const last = groups.at(-1);
    if (tile.block === "stat" && last?.stat) last.codes.push(tile.code);
    else groups.push({ stat: tile.block === "stat", codes: [tile.code] });
  }
  const blocks = groups.map((g) =>
    g.stat
      ? `<div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">\n        ${g.codes.join("\n        ")}\n      </div>`
      : (g.codes[0] as string),
  );
  const navigate = Boolean(period) || tiles.some((tile) => tile.block === "list");
  const serverFn = `const ${fn} = createServerFn()${
    period
      ? `
  .validator((data: { period?: unknown }) => ({ period: typeof data?.period === "string" && data.period ? data.period.slice(0, 40) : undefined }))
  .handler(async ({ data }) => {`
      : ".handler(async () => {"
  }
  const viewer = await currentViewer();
${models.map((name) => `  const ${rowsOf(name)} = await ${names(modelNamed(ir, name), t).data}.${listed(name) ? "list" : "tally"}(viewer)${refusable(name) ? ".catch(unlessRefused)" : ""};`).join("\n")}${models
  .filter((name) => period?.[name])
  .map((name) => {
    const n = names(modelNamed(ir, name), t);
    const field = period?.[name] as string;
    const said = `\n  const ${inPeriod(name)} = data.period ? inRange(${n.table}.${field}, data.period, "${kindOfDate(modelNamed(ir, name), field)}", 1, personZone(app.timeZone)) : undefined;`;
    return listed(name)
      ? `${said}\n  const ${within(name)} = ${inPeriod(name)}${refusable(name) ? ` && ${rowsOf(name)}` : ""} ? await ${n.data}.list(viewer, ${inPeriod(name)}) : ${rowsOf(name)};`
      : said;
  })
  .join("")}${[...barren]
  .map(
    ([name, roles]) =>
      `\n  // They read only what they made and may make none: without any, no tile over them.\n  const ${none(name)} = ${JSON.stringify(roles)}.includes(viewer?.role ?? "") && ${isEmpty(name)};`,
  )
  .join("")}
  return {
${values.map((v) => `    ${v},`).join("\n")}${models.length ? `\n    empty: ${models.map(isEmpty).join(" && ")},` : ""}
  };
});`;

  queryImports(route, values.join("\n"));

  const routeDef = `export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`, closed)}${t.head(page)}${
  period
    ? `  validateSearch: (s: Search) => optional({ period: text(s.period) }),
  loaderDeps: ({ search }) => ({ period: search.period }),
  loader: ({ deps }) => ${fn}({ data: { period: deps.period } }),`
    : `  loader: () => ${fn}(),`
}
  component: ${component},
});`;

  // Over no records at all (records a visitor may not read are not none), a quiet page: a sentence and the way to the first list (look-gap §4).
  const ways = ir.pages.filter(
    (p) => p.pattern.kind === "crud" && ir.navigation.some((m) => m.pages.includes(p.id)),
  );
  const way = models.length ? leadsTo(ways, auth, page) : undefined;
  if (way) view.add("#/kit/Dashboard", "QuietDashboard");
  if (way === "asked") view.add("#/kit/access", "allows").add("#/generated/pages", "pageAccess");
  const looking =
    asked.size || way === "asked" ? "\n  const { viewer } = Route.useRouteContext();" : "";
  const body = `function ${component}() {
  const data = Route.useLoaderData();${looking}${navigate ? "\n  const navigate = useNavigate();" : ""}${period ? "\n  const { period } = Route.useSearch();" : ""}${[...asked.values()].map((m) => `\n  ${askPage(m)}`).join("")}${
    way === "asked"
      ? `\n  // The first list the viewer may open.\n  const way = ([${ways.map((p) => `{ page: ${JSON.stringify(p.id)}, to: ${JSON.stringify(p.route)} }`).join(", ")}] as const).find((p) => allows(pageAccess[p.page], viewer));`
      : ""
  }
  return (
    <>
      <PageHeader page=${attr(page.id)} ${t.pageHeader(page.id)} />${
        period
          ? `
      <Filters
        filters={[{ name: "period", label: w.period, kind: "range", input: "date", relative: ["thisWeek", "thisMonth", "lastMonth", "thisYear"] }]}
        values={{ period }}
        timeZone={app.timeZone}
        inView
        onChange={(next) => navigate({ to: ${JSON.stringify(page.route)}, search: { period: next.period } })}
      />`
          : ""
      }${
        way === "asked"
          ? `
      {data.empty && way ? (
        <QuietDashboard href={way.to} label={pageUi[way.page].title} />
      ) : (`
          : way
            ? `
      {data.empty ? (
        <QuietDashboard href=${attr(way.route)} label={pageUi[${JSON.stringify(way.id)}]?.title ?? ${attr(humanize(way.id))}} />
      ) : (`
            : ""
      }
      <div data-kit="dashboard" className="space-y-6">
      ${blocks.join("\n      ")}
      </div>${way ? "\n      )}" : ""}
    </>
  );
}`;

  return { component, path: indexPath(page.route), route, view, serverFn, routeDef, body };
}

export function dashboardRoute(
  page: PageIR,
  items: DashboardItem[],
  ir: SpecIR,
  t: Texts,
  ux: UxIR,
  custom = false,
  auth?: AuthIR,
): string {
  const p = dashboardParts(page, items, ir, t, ux, auth);
  if (custom) {
    p.route.add(`#/custom/pages/${page.id}`, p.component);
    return `${HEADER}// The page itself is src/custom/pages/${page.id}.tsx, which is yours.
${p.route.render()}
${p.serverFn}

${p.routeDef}
`;
  }

  return `${HEADER}${p.route.merge(p.view).render()}
${p.serverFn}

${p.routeDef}

${p.body}
`;
}
