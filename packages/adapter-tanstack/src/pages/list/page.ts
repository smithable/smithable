// A list page: its route, its component and its route file.

import {
  type AuthIR,
  type CustomActionIR,
  cardCover,
  cardText,
  formForVisitors,
  humanize,
  importOffer,
  kebab,
  type ModelIR,
  modelCardText,
  orderOnly,
  type PageIR,
  pageIcon,
  pascal,
  plural,
  type SpecIR,
  storesPictures,
  titleField,
  type UxIR,
} from "@smithable/core";
import { actionNames, askedFields, askOptions, makesRecords } from "../../actions.js";
import { hasSignIn } from "../../auth.js";
import { clearsOf, savedToggle, trashNames } from "../../data.js";
import { importNames } from "../../import-module.js";
import { closing } from "../../occupies.js";
import {
  addressOwned,
  attr,
  closedToVisitors,
  code,
  DATA_LIMIT,
  dataKey,
  guard,
  HEADER,
  hasFavorites,
  importList,
  indexPath,
  inert,
  join,
  keyOf,
  literal,
  longTitle,
  mergeActions,
  names,
  opensAt,
  ownerArg,
  paramsUsed,
  quotedText,
  shownTitle,
  shownTitleKey,
  standardActions,
  type Texts,
  templateText,
  threadLists,
  type Within,
} from "../../shared.js";
import { readingProps, sortedByName } from "../reading.js";
import { actionButton } from "../record.js";
import { LUCIDE } from "../root.js";
import { fixedFor, keeping } from "./filters.js";
import { listed, PAGE, queryOf, READ_KEY } from "./rows.js";
import { searchCode } from "./search.js";

/**
 * A list page in two parts: the route (loading, search, access) and the component. Generated,
 * both go in one route file; customized (ARCHITECTURE §6.4), the component moves to
 * src/custom/pages/ and reads the route's data with getRouteApi.
 */
export function listParts(
  page: PageIR,
  model: ModelIR,
  t: Texts,
  ir: SpecIR,
  ux: UxIR,
  within?: Within,
  auth?: AuthIR,
  /** A page of the owner's own (src/custom/pages), which reads the route through getRouteApi. */
  owned = false,
) {
  const n = names(model, t);
  // Hearts and the viewer's saved records (marketplace.md §2.3), for apps with sign-in.
  const favorites = !within && auth && hasFavorites(model, ir, auth) ? page.favorites : undefined;
  // Inside a data page, one of many lists: named after its model too.
  const component = `${pascal(page.id)}${within ? pascal(plural(model.name)) : ""}Page`;
  const path = indexPath(page.route);
  const actions = (page.actions ?? []).flatMap((name) =>
    // One on the rows picked is in the selection bar, not a button of its own (A 171).
    ir.actions.filter((a) => a.name === name && a.custom && !a.rows),
  );
  // Import from a file (A 238, T1688): on a list of its own, for whom importOffer says.
  const offer = within ? undefined : importOffer(page, model, auth);
  const importing = offer && ("all" in offer || offer.roles.length > 0);
  const importRoles = importing && "roles" in offer ? offer.roles : undefined;
  // Only the viewer's own records (mine: true), for apps with sign-in.
  const ownOnly = Boolean(!within && auth && hasSignIn(auth) && page.mine);
  // A conversation on each record: its count column and the Unread toggle (conversation.md §1).
  const threadField =
    !within && auth && hasSignIn(auth)
      ? model.fields.find((f) => threadLists(model, ir, ux).includes(f.name))
      : undefined;
  const filtered =
    !within &&
    (page.filters?.length ||
      page.sortable?.length ||
      favorites ||
      ownOnly ||
      threadField ||
      model.window);
  // Its records read one after another (docs/design/reading-view.md §3.2). A page of the owner's own
  // cannot call the route's server function, so it has no button.
  const read = within ? undefined : ux.pages[page.id]?.listRead;
  // The ux file's order, in the query: a page of a longer list is the right fifty, not fifty
  // sorted (a computed field is not a column, so it stays sorted in the page only).
  const sorted = within ? undefined : ux.pages[page.id]?.sort;
  const sortField = model.fields.find((f) => f.name === sorted?.replace(/^-/, ""));
  const orderedColumn =
    sorted &&
    sortField &&
    !sortField.formula &&
    !(sortField.type.kind === "relation" && sortField.type.many)
      ? `${n.table}.${dataKey(sortField)}`
      : undefined;
  // Read one after another, the empty ones come last in the query too, as the page shows them: the
  // view then goes on as the list does.
  const byName = !within && sortedByName(model, ux.pages[page.id]);
  const emptyLast = Boolean(orderedColumn && read && !sorted?.startsWith("-"));
  const order = byName
    ? `{ by: ${JSON.stringify(keyOf(model, sorted?.replace(/^-/, "") ?? ""))}${sorted?.startsWith("-") ? ", descending: true" : ""} }`
    : orderedColumn &&
      (emptyLast
        ? `sql\`\${${orderedColumn}} is null, \${${orderedColumn}}\``
        : `${sorted?.startsWith("-") ? "desc" : "asc"}(${orderedColumn})`);
  // Another filter closes the view: the record it showed may not be in the new list.
  const again = `page: undefined${read ? ", _read: undefined" : ""}`;
  const search =
    page.search?.length || filtered
      ? searchCode(
          page,
          model,
          t,
          ir,
          within,
          favorites,
          ownOnly,
          order,
          Boolean(threadField),
          ux.pages[page.id]?.filtersShown,
          ux.pages[page.id]?.filterPick,
          ux.pages[page.id]?.filtersLook,
          sorted?.replace(/^-/, ""),
          auth,
          Boolean(read),
        )
      : undefined;
  const filtering = search && "filtering" in search ? search.filtering : undefined;
  const searchable = Boolean(page.search?.length);
  // The date filters whose upcoming and past order the list until the viewer sorts it.
  const periods = (search && "periods" in search ? search.periods : undefined) ?? [];
  // A filter on a field the read rule fixes for this viewer is not drawn: it has one answer.
  const fixed = fixedFor(model, within ? undefined : auth);
  const controls: Record<string, unknown>[] = (filtering?.controls ?? []).map((c) =>
    fixed.fields.includes(String(c.name)) ? { ...c, hidden: code(`!(${fixed.more})`) } : c,
  );
  const hiding = fixed.more !== "false" && controls.some((c) => "hidden" in c);
  // A data page shows each model as it is: the presentation belongs to the model's own page.
  const presentation = within ? undefined : ux.pages[page.id];
  const columns = presentation?.columns?.map((name) => keyOf(model, name));
  const key = (name: string) => keyOf(model, name);
  const phone = presentation?.phone;
  const phoneProps = phone && {
    ...(phone.fields && { fields: phone.fields.map(key) }),
    ...(phone.mark && { mark: phone.mark }),
  };
  const below = Object.entries(presentation?.below ?? {}).map(([c, f]) => [key(c), key(f)]);
  // The list's order until someone sorts it, and cards instead of a table on wide screens. A list
  // with a reading view shows its rows as they come: the order is the server's, for both.
  const sort =
    presentation?.sort && !read
      ? {
          field: key(presentation.sort.replace(/^-/, "")),
          descending: presentation.sort.startsWith("-"),
        }
      : undefined;
  const cards = presentation?.view === "cards";
  // The number that only sets the order: left out of a card (orderOnly, as validate --explain says).
  const sorter = orderOnly(model, presentation);
  const orderedBy = sorter && key(sorter.name);
  // The cards' cover, named or by rule (cardCover, as validate --explain says), and whether a
  // card's picture opens whole.
  const cover = cards ? cardCover(model, presentation) : undefined;
  const opens = cards && presentation?.open === "picture";
  // The text under a card's title, where this page says another than the model's cards elsewhere.
  const text = cardText(model, presentation).field;
  const ownText = text === modelCardText(ir, ux, model) ? undefined : text ? text.name : false;
  // A mark before each title, and every row action in a menu (the ux file's table, look-gap §4).
  const mark = presentation?.mark;
  const menu = presentation?.rowActions === "menu";
  // A model with pictures shows the page's icon where a record has none (cards, its column).
  const icon = model.fields.some(storesPictures) ? LUCIDE[pageIcon(ux, page)] : undefined;
  // Inside a data page without a search, the list still loads the newest records only.
  const capped = within && !search;

  const route = importList()
    .add("@tanstack/react-router", "createFileRoute")
    .add("#/generated/pages", "pageAccess")
    .add("#/kit/page-guard", "guardPage");
  if (search) {
    route
      .add("@tanstack/react-start", "createServerFn")
      .add(
        "#/db/schema",
        ...(search.fn.includes("schema.") ? ["* as schema"] : []),
        ...search.imports.related,
      )
      .add(`#/generated/${kebab(model.name)}.server`, n.access, n.data)
      .add("#/kit/access", "allows");
    if (search.imports.or) route.add("drizzle-orm", "or");
    if (search.imports.own) route.add("#/kit/search", "contains");
    if (search.imports.relation) route.add("#/kit/search", "relatedContains");
    if (search.imports.titled.length || filtering?.imports.lists)
      route.add("drizzle-orm", "inArray");
    if (filtering) route.add("drizzle-orm", "and");
    if (filtering?.imports.toggles || filtering?.imports.people) route.add("drizzle-orm", "eq");
    if (filtering?.imports.blanks) route.add("drizzle-orm", "or", "isNull");
    if (filtering?.imports.subSelects) route.add("#/db", "db");
    if (filtering?.imports.liveThrough) route.add("drizzle-orm", "isNull");
    if (filtering?.imports.own) route.add("drizzle-orm", "sql");
    // The people themselves come from the model's data, behind its rule (T3261).
    if (filtering?.imports.people) route.add("drizzle-orm", "or", "isNull");
    if (filtering?.imports.ranges) route.add("#/kit/filter", "inRange");
    if (filtering?.picks.length) route.add("#/kit/person-time.server", "asPerson");
    if (filtering?.imports.dated)
      route.add("#/generated/app", "app").add("#/kit/person-time.server", "personZone");
    if (filtering?.defaults) route.add("#/kit/params", "withDefaults");
    if (filtering?.imports.titles) route.add("#/kit/format", "titleOf");
    if ("ordered" in search && search.ordered) route.add("#/kit/filter", "orderOf");
    if (periods.length) route.add("#/kit/params", "periodSort");
    for (const t of search.imports.titled) route.add(t.module, t.data);
    route.add("#/lib/viewer.server", "currentViewer");
  } else {
    route
      .add("@tanstack/react-start", "createServerFn")
      .add(`#/generated/${kebab(model.name)}.server`, n.access, n.data)
      .add("#/kit/access", "allows")
      .add("#/lib/viewer.server", "currentViewer");
  }
  if (order && !byName)
    route
      .add("drizzle-orm", emptyLast ? "sql" : sorted?.startsWith("-") ? "desc" : "asc")
      .add("#/db/schema", "* as schema");
  const view = importList()
    .add("@tanstack/react-router", "Link", "useNavigate")
    .add("#/components/ui/button", "buttonVariants");
  for (const a of actions) view.add(actionNames(a).module, actionNames(a).access);
  // Standard actions: a button in each row they fit, for viewers who may run them.
  const offered = within ? [] : standardActions(page, ir);
  for (const a of offered)
    view.add(
      actionNames(a).module,
      actionNames(a).call,
      actionNames(a).access,
      actionNames(a).fits,
      ...(askedFields(a).length ? [actionNames(a).askUi, actionNames(a).asks] : []),
      ...(askOptions(a, ir, t) ? [actionNames(a).askOptions] : []),
      ...(a.confirm ? [actionNames(a).questionFn] : []),
    );
  if (offered.length)
    view
      .add("#/kit/ActionButton", "ActionButton")
      .add("#/kit/access", ...(model.ownerKind === "address" ? ["addressOwner"] : []), "allows");
  if (offered.length > 2 || (menu && offered.length)) view.add("#/kit/Overflow", "Overflow");
  // Chosen rows (actions.md §9): the page's actions that change records, and Delete, on several.
  const many = offered.filter((a) => !a.copy);
  // A merge: offered when exactly two are picked (intents.md §3).
  // One per page: the bar has one place for it.
  const merges = within ? [] : mergeActions(page, ir).slice(0, 2);
  // Custom actions on the rows picked (A 171): those the page lists whose list is of its records.
  const onRows = within
    ? []
    : (page.actions ?? []).flatMap((name) =>
        ir.actions.filter(
          (a): a is CustomActionIR => a.name === name && a.custom && a.rows?.model === model.name,
        ),
      );
  // The trash (docs/design/trash.md): Undo after Move to trash, and the way to the Trash page.
  const trash = Boolean(model.trash && !within);
  if (trash)
    view
      .add("@tanstack/react-router", "useRouter")
      .add("#/kit/Trash", "TrashNotice")
      .add(n.module, trashNames(model).restore);
  const selecting =
    !within &&
    (many.length > 0 || onRows.length > 0 || merges.length > 0 || Boolean(auth && hasSignIn(auth)));
  if (selecting && page.export !== false) view.add("#/kit/csv", "csvName", "csvOf", "download");
  if (importing)
    view
      .add("#/kit/ImportDialog", "ImportDialog")
      .add(importNames(model).module, importNames(model).run, importNames(model).undo);
  const clears = clearsOf(ir, model).deleted;
  if (selecting) {
    view
      .add("react", "useState")
      .add("@tanstack/react-router", "useRouter")
      .add("#/kit/SelectionBar", "SelectionBar")
      .add("#/kit/access", ...(addressOwned(model) ? ["addressOwner"] : []), "allows")
      .add(n.module, n.removeMany, ...(clears ? [n.cleared] : []), n.deleteRule);
    if (longTitle(model)) view.add("#/kit/format", "titleOf");
    for (const a of many) view.add(actionNames(a).module, actionNames(a).many);
    for (const a of merges)
      view
        .add(
          actionNames(a).module,
          actionNames(a).call,
          actionNames(a).access,
          actionNames(a).keep,
          actionNames(a).previewFn,
        )
        .add("#/kit/MergeDialog", "MergeButton");
    if (model.trash && merges.some((a) => a.merge?.into !== "new"))
      view.add("#/kit/Trash", "rememberTrashed");
    for (const a of onRows)
      view.add(
        actionNames(a).module,
        actionNames(a).call,
        actionNames(a).access,
        ...(a.input.length > 1 ? [actionNames(a).askUi, actionNames(a).asks] : []),
      );
  }
  const owner = ownerArg(Boolean(auth && hasSignIn(auth)), model, n);
  // Delete is not offered on a record closed to its owner (appointments.md §10).
  const closes = closing(model, ir, auth);
  const late = closes ? ` && !${closes.stops(n.deleteRule, "row")}` : "";
  if (closes && selecting) view.add(closes.module, closes.closed, closes.granted);
  const fits = (a: (typeof many)[number]) =>
    `allows(${actionNames(a).access}, viewer${owner}) && ${actionNames(a).fits}(row, viewer)`;
  view.add("#/generated/app", "app").add(n.module, n.ui).add("#/kit/words", "w");
  if (!within) view.add("#/generated/pages", "pageUi");
  if (actions.length)
    view.add("#/kit/access", ...(model.ownerKind === "address" ? ["addressOwner"] : []), "allows");
  view.add("#/kit/AppShell", "PageHeader").add("#/kit/ModelTable", "ModelTable");
  if (sort) view.add("#/kit/model", "sortRows");
  if (searchable) view.add("#/kit/SearchBox", "SearchBox");
  const toolbar = Boolean(controls.length || filtering?.sorts.length);
  if (toolbar) view.add("#/kit/Filters", "Filters");
  if (filtering?.sorts.length) view.add("#/kit/Filters", "bothWays");
  if (searchable && t.translated) view.add("#/kit/words", "tx");
  // In the component: the order a period gives, where the page shows or applies an order.
  const period = periods.length > 0 && Boolean(filtering?.sorts.length || sort);
  if (period) view.add("#/kit/params", "periodSort");
  const inside = toolbar ? "  " : "";
  const searchBox =
    searchable && search
      ? `<SearchBox
        ${inside}value={q ?? ""}
        ${inside}placeholder={${search.placeholder}}
        ${inside}onSearch={(text) => navigate({ to: ${JSON.stringify(page.route)}, search: ${filtering ? `(prev) => ({ ...prev, q: text || undefined, ${again} })` : "{ q: text || undefined }"}, replace: true, resetScroll: false })}
      ${inside}/>`
      : undefined;
  if (read && !owned) view.add("#/kit/Reading", "ListReading");
  if (favorites) view.add("@tanstack/react-router", "useRouter").add(n.module, savedToggle(model));
  if (favorites === "all") view.add("#/kit/Filters", "SavedTabs");
  if (icon) view.add("lucide-react", icon);

  const newest = `list${pascal(plural(model.name))}`;
  // The server function the route loads with: a gallery calls it again for more cards.
  const loading = search ? `search${pascal(plural(model.name))}` : newest;
  const loadArgs = filtering
    ? `{ q, sort, ${favorites === "all" ? "view, " : ""}f: values, page: next }`
    : searchable
      ? "{ q, page: next }"
      : "{ page: next }";
  // The whole list as it is filtered, for "Export CSV" (at most EXPORT_ROWS records), with how many
  // fit, so an export past the cap says what it left out.
  const exportArgs = filtering
    ? `{ q, sort, ${favorites === "all" ? "view, " : ""}f: values, all: true }`
    : searchable
      ? "{ q, all: true }"
      : "{ all: true }";
  // Visitors may add one and read none: the page is its form to them, and a list to who signs in.
  const asForm = !within && auth !== undefined && formForVisitors(page, auth);
  if (asForm) route.add("@tanstack/react-router", "redirect");
  const rule = `pageAccess[${JSON.stringify(page.id)}]`;
  const before = asForm
    ? `  // Visitors add one here and read none: the page is its form to them.
  beforeLoad: ({ context, location }) => {
    guardPage(${rule}, context.viewer, location.href);
    if (!context.viewer) throw redirect({ to: ${JSON.stringify(join(page.route, "new"))} });
  },
`
    : guard(rule, !within && closedToVisitors(page, model, auth));
  const options = `${before}${t.head(page)}${
    search
      ? search.options
      : capped
        ? `  loader: () => ${newest}(),\n`
        : `  validateSearch: (s: Search) => optional({ page: ${PAGE}${read ? READ_KEY : ""} }),
  loaderDeps: ({ search }) => ({ page: search.page }),
  loader: ({ deps }) => ${newest}({ data: { page: deps.page } }),
`
  }`;
  /** The component, reading the route's data through \`api\` (Route, or getRouteApi's result). */
  const body = (api: string) => {
    // Cards load more as the reader scrolls; a page of the owner's own, which cannot call the
    // route's server function, and a table, are paged instead (docs/design/paging.md).
    const scrolling = cards && !within && !owned;
    // A totals row (intents.md §5): the server's sums come with each page of the list.
    // A page of the owner's own loads elsewhere: no totals there.
    const own =
      !within && !owned ? (ux.pages[page.id]?.totals ?? []).map((f) => keyOf(model, f)) : [];
    const totalled = own.length > 0;
    const name = shownTitleKey(ir, model.name);
    const readArgs = filtering
      ? `q, sort, ${favorites === "all" ? "view, " : ""}f: values, `
      : searchable
        ? "q, "
        : "";
    const reading =
      read && !owned
        ? `<ListReading
          title={${t.pageTitleOf(page.id)}}
          ui={${n.ui}}
          load={async (id) => (await ${loading}({ data: { ${readArgs}around: true, at: id } })).reading}${name !== "id" && name !== read.text ? `\n          name=${attr(name)}` : ""}${readingProps(read, (read.picture || read.sound) && model.name, "canCreate", 10)}
        />`
        : "";
    return `function ${component}() {
  const { ${scrolling ? "rows: first" : "rows"}, canCreate${within ? ", more" : scrolling ? ", total, size" : ", total, page: at, size"}${totalled ? ", totals" : ""}${filtering?.options.length ? ", options" : ""}${favorites ? ", saved" : ""}${threadField ? ", threads" : ""} } = ${api}.useLoaderData();${filtering ? `\n  const { q, sort, ${favorites === "all" ? "view, " : ""}page: _page, ${read ? "_read, " : ""}...values } = ${api}.useSearch();${period ? `\n  const byPeriod = periodSort(${literal(periods)}, values${filtering.defaults ? `, ${literal(filtering.defaults)}` : ""});` : ""}` : searchable ? `\n  const { q } = ${api}.useSearch();` : ""}
${actions.length || offered.length || importRoles || selecting || filtering?.mine || filtering?.unread || hiding || favorites || trash ? `  const { viewer } = ${api}.useRouteContext();\n` : ""}  const navigate = useNavigate(${within ? "" : `{ from: ${JSON.stringify(path)} }`});${favorites || selecting || trash ? "\n  const router = useRouter();" : ""}${
      scrolling
        ? `
  // The cards loaded after the first page, as the reader scrolls; a new search starts again.
  const [extra, setExtra] = useState<typeof first>([]);
  useEffect(() => setExtra([]), [first]);
  const rows = [...first, ...extra];
  const loadMore = async () => {
    const next = Math.floor(rows.length / size) + 1;
    const found = await ${loading}({ data: ${loadArgs} });
    setExtra((shown) => [...shown, ...found.rows]);
  };`
        : ""
    }${
      selecting
        ? `
  // The chosen rows, offered when the viewer may do something to at least one row.
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const chosen = rows.filter((row) => selected.has(row.id));
  const selectable = rows.some(${owner || late || many.length ? "(row)" : "()"} => ${[...many.map(fits), `allows(${n.deleteRule}, viewer${owner})${late}`].join(" || ")});`
        : ""
    }${
      favorites
        ? `
  // A heart saves the record for the viewer; a visitor signs in first and comes back.
  const toggleSaved = async (id: number) => {
    if (!viewer) {
      await navigate({ to: "/sign-in", search: { redirect: location.pathname + location.search } });
      return;
    }
    await ${savedToggle(model)}({ data: id });
    await router.invalidate();
  };`
        : ""
    }
  const newButton = canCreate && (
    <Link to=${attr(join(page.route, "new"))} className={buttonVariants()}>
      {w.newOne(${JSON.stringify(n.label.toLowerCase())})}
    </Link>
  );${
    !importing
      ? ""
      : `
  // Import is for ${importRoles ? importRoles.join(", ") : "everyone who may add one"} (${offer?.byRule ? "by rule; say it with import" : "import"}).
  const importButton = canCreate${importRoles ? ` && viewer != null && ${JSON.stringify(importRoles)}.includes(viewer.role)` : ""} && (
    <ImportDialog ui={${n.ui}} run={(data) => ${importNames(model).run}({ data })} undo={(id) => ${importNames(model).undo}({ data: id })} />
  );`
  }${actions
    .map(
      (a) => `
  const ${actionNames(a).button} = allows(${actionNames(a).access}, viewer) && (
    <Link to=${attr(join(page.route, `actions/${kebab(a.name)}`))}${t.actionHelp(a) ? ` title=${attr(t.actionHelp(a) as string)}` : ""} className={buttonVariants({ variant: "outline" })}>
      {${JSON.stringify(t.action(a))}}
    </Link>
  );`,
    )
    .join("")}
  return (
    <>
      <PageHeader${within ? "" : `\n        page=${attr(page.id)}`}
        ${within ? `title={${n.ui}.pluralLabel}` : t.pageHeader(page.id)}
        actions={${actions.length || !within ? `<>${actions.map((a) => `{${actionNames(a).button}}`).join("")}${importing ? "{importButton}" : ""}${reading}{newButton}</>` : "newButton"}}
      />
${
  favorites === "all"
    ? `      {viewer && (
        <SavedTabs
          saved={view === "saved"}
          onChange={(saved) => navigate({ to: ${JSON.stringify(page.route)}, search: (prev) => ({ ...prev, view: saved ? "saved" : undefined, ${again} }), replace: true, resetScroll: false })}
        />
      )}
`
    : ""
}${
  toolbar && filtering
    ? `      <Filters
        filters={${literal(controls)}}
        values={values}${filtering.defaults ? `\n        defaults={${literal(filtering.defaults)}}` : ""}${filtering.mine || filtering.unread ? "\n        signedIn={Boolean(viewer)}" : ""}${filtering.windowed ? `\n        keeping={${keeping(model, auth)}}` : ""}${filtering.sorts.length ? `\n        sorts={[${filtering.sorts.join(", ")}]}\n        sort={sort}${period ? "\n        periodSort={byPeriod}" : ""}` : ""}
        count={total}
        noun={[${n.ui}.label, ${n.ui}.pluralLabel]}${controls.some((c) => c.input === "date") ? "\n        timeZone={app.timeZone}" : ""}
        onChange={(_, change) => navigate({ to: ${JSON.stringify(page.route)}, search: (now) => ({ ...now, ...change(now), ${again} }), replace: true, resetScroll: false })}
      ${
        searchBox
          ? `>
        ${searchBox}
      </Filters>`
          : "/>"
      }
`
    : searchBox
      ? `      ${searchBox}
`
      : ""
}${
  selecting
    ? `      {selectable && (
        <SelectionBar
          count={chosen.length}
          noun={${literal([n.label.toLowerCase(), n.pluralLabel.toLowerCase()])}}
          app={app}
          titleOf={(id) => ${shownTitle(model, `rows.find((row) => row.id === id)?.${titleField(model) === "id" ? "id" : keyOf(model, titleField(model))} ?? id`)}}
          actions={[${many
            .map(
              (a) => `
            {
              label: ${JSON.stringify(t.action(a))},${t.actionHelp(a) ? `\n              help: ${JSON.stringify(t.actionHelp(a))},` : ""}
              concept: "action:${a.name}",
              applies: chosen.filter((row) => ${fits(a)}).length,${a.confirm ? "\n              confirm: true," : ""}${askedFields(a).length ? `\n              ask: { ui: ${actionNames(a).askUi}, schema: ${actionNames(a).asks}${askOptions(a, ir, t) ? `, loadOptions: ${actionNames(a).askOptions}` : ""} },` : ""}
              run: (${makesRecords(a) ? `${askedFields(a).length ? "values" : "_"}, once` : askedFields(a).length ? "values" : ""}) => ${actionNames(a).many}({ data: { ids: chosen.map((row) => row.id)${askedFields(a).length ? ", values: values as never" : ""} }${makesRecords(a) ? ", headers: once" : ""} }),
            },`,
            )
            .join("")}${onRows
            .map(
              (a) => `
            {
              label: ${JSON.stringify(t.action(a))},${t.actionHelp(a) ? `\n              help: ${JSON.stringify(t.actionHelp(a))},` : ""}
              concept: "action:${a.name}",
              // Run once on every row picked, by whoever may run it.
              applies: allows(${actionNames(a).access}, viewer) ? chosen.length : 0,${a.input.length > 1 ? `\n              ask: { ui: ${actionNames(a).askUi}, schema: ${actionNames(a).asks} },` : ""}
              run: async (${a.input.length > 1 ? "values" : ""}) => {
                await ${actionNames(a).call}({ data: { ${a.input.length > 1 ? "...(values as object), " : ""}${a.rows?.field}: chosen.map((row) => row.id) } as never });
                return { changed: chosen.length, skipped: 0 };
              },
            },`,
            )
            .join("")}${many.length || onRows.length ? "\n          " : ""}]}
${merges.length ? "          extra={\n            <>\n" : ""}${merges
  .map(
    (a) => `            {chosen.length >= 2 && allows(${actionNames(a).access}, viewer) ? (
              <MergeButton
                label=${attr(t.action(a))}${
                  t.actionHelp(a)
                    ? `
                help=${attr(t.actionHelp(a) as string)}`
                    : ""
                }
                concept="action:${a.name}"
                ui={${n.ui}}
                app={app}
                model=${attr(model.name)}
                mode={${actionNames(a).keep}}
                sides={chosen.slice(0, 50).map((row) => ({ id: row.id, title: String(${shownTitle(model, `row.${titleField(model) === "id" ? "id" : keyOf(model, titleField(model))}`)}) }))}
                preview={(ids) => ${actionNames(a).previewFn}({ data: { ids } })}
                run={(ids, choices${a.merge?.into === "new" ? ", remove" : ""}) => ${actionNames(a).call}({ data: { ids, choices${a.merge?.into === "new" ? ", remove" : ""} } })}
                onDone={async (${a.merge?.into === "new" || model.trash ? "merged" : ""}) => {
                  setSelected(new Set());${
                    a.merge?.into === "new"
                      ? `
                  // The new record's page, which says what it was made from.
                  if (merged.made) await navigate({ to: ${JSON.stringify(join(page.route, "$id"))}, params: { id: String(merged.made) } });`
                      : model.trash
                        ? `
                  const [other] = merged.others;
                  if (merged.goes === "trash" && other && merged.others.length === 1) rememberTrashed(${JSON.stringify(model.name)}, other.id, other.title);`
                        : ""
                  }
                  await router.invalidate();
                }}
              />
            ) : null}
`,
  )
  .join(
    "",
  )}${merges.length ? "            </>\n          }\n" : ""}          deletable={chosen.filter(${owner || late ? "(row)" : "()"} => allows(${n.deleteRule}, viewer${owner})${late}).length}
          onDelete={(together) => ${n.removeMany}({ data: { ids: chosen.map((row) => row.id), together } })}${clears ? `\n          clears={() => ${n.cleared}({ data: chosen.map((row) => row.id) })}` : ""}${trash ? "\n          trash" : ""}
          onDone={async () => {
            setSelected(new Set());
            await router.invalidate();
          }}
${
  page.export === false
    ? ""
    : `          onExport={() => download(csvName(${JSON.stringify(page.id)}, app.timeZone), csvOf(${n.ui}, chosen, app.timeZone))}
`
}        />
      )}
`
    : ""
}${within ? `      {more && (\n        <p className="text-sm text-muted-foreground">{w.newestShown(${DATA_LIMIT}, ${Boolean(search)})}</p>\n      )}\n` : ""}${
  trash
    ? `      <TrashNotice
        model=${attr(model.name)}
        ui={${n.ui}}
        onUndo={async (id) => {
          await ${trashNames(model).restore}({ data: [id] });
          await router.invalidate();
        }}
      />
`
    : ""
}      <ModelTable
        ui={${n.ui}}${totalled ? `\n        totals={totals && { count: totals.count, sums: Object.fromEntries(Object.entries(totals.sums).filter(([key]) => ${literal(own)}.includes(key))) }}` : ""}${within ? "" : `\n        page=${attr(page.id)}\n        ${scrolling ? "more={{ total, load: loadMore }}" : `paging={{ page: at, size, total, to: (next) => navigate({ to: ${JSON.stringify(page.route)}, search: (prev) => ({ ...prev, page: next > 1 ? next : undefined${read ? ", _read: undefined" : ""} }) }) }}`}`}${columns ? `\n        columns={${literal(columns)}}` : ""}${below.length ? `\n        below={${literal(Object.fromEntries(below))}}` : ""}
        app={app}${phoneProps ? `\n        phone={${literal(phoneProps)}}` : ""}${
          within || capped || owned || page.export === false || cards
            ? ""
            : `
        exportRows={async () => (await ${loading}({ data: ${exportArgs} }))} exportName=${JSON.stringify(page.id)}`
        }
        rows={${(() => {
          const ordered = sort
            ? `sortRows(rows, ${JSON.stringify(sort.field)}${sort.descending ? ", true" : ""})`
            : "rows";
          // A visitor's own sort (from the address) before the page's.
          // The viewer's own sort is already the query's order, and so is a period's; the page's
          // applies otherwise.
          const queried = [
            ...(filtering?.sorts.length ? ["sort"] : []),
            ...(period ? ["byPeriod"] : []),
          ];
          return queried.length && ordered !== "rows"
            ? `${queried.join(" || ")} ? rows : ${ordered}`
            : ordered;
        })()}}${
          filtering && Object.keys(filtering.headers).length
            ? `\n        sorting={{ keys: ${literal(filtering.headers)}, value: ${period ? "sort ?? byPeriod" : "sort"}, onChange: (next) => navigate({ to: ${JSON.stringify(page.route)}, search: (prev) => ({ ...prev, sort: next, ${again} }), replace: true, resetScroll: false }) }}`
            : ""
        }${cards ? '\n        view="cards"' : ""}${orderedBy ? `\n        orderedBy=${attr(orderedBy)}` : ""}${cover ? `\n        cover=${attr(key(cover.field.name))}` : ""}${ownText === undefined ? "" : `\n        text=${ownText === false ? "{false}" : attr(ownText)}`}${opens ? '\n        opens="picture"' : ""}${mark ? `\n        mark=${attr(mark)}` : ""}${icon ? `\n        icon={${icon}}` : ""}${favorites ? "\n        saved={{ ids: saved, onToggle: toggleSaved }}" : ""}${threadField ? `\n        thread={{ label: ${JSON.stringify(t.field(model, threadField).label ?? humanize(threadField.name))}, counts: threads }}` : ""}${selecting ? "\n        selection={selectable ? { ids: selected, onChange: setSelected } : undefined}" : ""}${
          offered.length
            ? `
        rowActions={(row) => (
          ${menu ? "<Overflow inRow all>" : offered.length > 2 ? "<Overflow inRow>" : "<>"}
            ${offered
              .map(
                (
                  a,
                ) => `{allows(${actionNames(a).access}, viewer${owner}) && ${actionNames(a).fits}(row, viewer) && (
              ${actionButton(a, "row", page.route, t, ir)}
            )}`,
              )
              .join("\n            ")}
          ${menu || offered.length > 2 ? "</Overflow>" : "</>"}
        )}`
            : ""
        }${
          filtering
            ? `\n        emptyMessage={q || Object.values(values).some(Boolean) ? w.noneMatchFilters(${n.ui}.pluralLabel) : ${
                favorites === "only"
                  ? `w.noneSaved(${n.ui}.pluralLabel)`
                  : favorites
                    ? `view === "saved" ? w.noneSavedHeart(${n.ui}.pluralLabel) : undefined`
                    : "undefined"
              }}`
            : searchable
              ? `\n        emptyMessage={q ? w.noneMatch(${n.ui}.pluralLabel, q) : undefined}`
              : ""
        }
        emptyAction={newButton || undefined}
        ${opensAt(page.route, "row", model, auth, within ? undefined : [page]).join("\n        ")}
      />${
        trash
          ? `
      {viewer && (
        <p className="pt-2 text-right text-sm">
          <Link to=${attr(join(page.route, "trash"))} className="text-muted-foreground hover:underline">
            {w.trashView}
          </Link>
        </p>
      )}`
          : ""
      }
    </>
  );
}
`;
  };
  if (cards && !within && !owned) view.add("react", "useEffect", "useState");
  const serverFn =
    search?.fn ??
    (capped
      ? `
/** The newest ${inert(n.pluralLabel.toLowerCase())} the viewer may read. */
const ${newest} = createServerFn().handler(async () => {
  const viewer = await currentViewer();
  ${listed(n, "undefined", within)}
});
`
      : `
/** A page of the ${inert(n.pluralLabel.toLowerCase())} the viewer may read. */
const ${newest} = createServerFn()
  .validator(${queryOf(Boolean(read))})
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    ${listed(n, "undefined", undefined, order, Boolean(read))}
  });
`);
  return { component, path, route, view, serverFn, options, body };
}

/** The route file of a list page; with a custom page, it renders that instead. */
export function listRoute(
  page: PageIR,
  model: ModelIR,
  t: Texts,
  ir: SpecIR,
  custom: boolean,
  ux: UxIR,
  within?: Within,
  auth?: AuthIR,
): string {
  const p = listParts(page, model, t, ir, ux, within, auth);
  const checks = paramsUsed(`${p.serverFn}${p.options}`);
  if (checks.length) p.route.add("#/kit/params", ...checks);
  const head = `export const Route = createFileRoute(${JSON.stringify(p.path)})({
${p.options}  component: ${p.component},
});
`;
  if (custom) {
    p.route.add(`#/custom/pages/${page.id}`, p.component);
    return `${HEADER}// The page itself is src/custom/pages/${page.id}.tsx, which is yours.
${p.route.render()}${p.serverFn}
${head}`;
  }
  return `${HEADER}${p.route.merge(p.view).render()}${p.serverFn}
${head}
${p.body("Route")}`;
}
