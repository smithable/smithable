// The order page (docs/design/orders.md §3): the menu as visitors may read it, and an order
// placed in one write through the order model's create, which reads each chosen record and its
// price on the server and adds the lines. Opening hours are checked on the server too.
import {
  type FieldIR,
  kebab,
  type ModelIR,
  type PageIR,
  type PatternOf,
  pageAccess,
  titleField,
} from "@smithable/core";
import { fieldUi, listArguments } from "../data.js";
import { payToCreate } from "../payments.js";
import type { GenContext } from "../shared.js";
import {
  closedToVisitors,
  code,
  dataKey,
  guard,
  HEADER,
  importList,
  indexPath,
  literal,
  names,
  said,
  scalarField,
  tableRef,
} from "../shared.js";
import { listOrder, siteContact } from "./landing.js";

/** The most of one thing in an order, when the lines' own field does not say. */
const MOST = 99;

/** The decisions and messages that hold now or lie ahead, as `rows`; for staff returned, with who made each. */
export function openingRows(
  opening: NonNullable<PatternOf<"order">["opening"]>,
  source: ModelIR,
  named = false,
): string {
  const live = `or(isNull(records.${opening.until}), gt(records.${opening.until}, now))`;
  return `  const records = ${tableRef(source)};
  ${named ? "return" : "const rows ="} q.select({
    id: records.id, state: records.${opening.state}, from: records.${opening.from},
    until: records.${opening.until}, note: records.${opening.note},${named ? " who: schema.user.name," : ""}
  }).from(records)${named ? ".leftJoin(schema.user, eq(schema.user.id, records.ownerId))" : ""}.where(${source.trash ? `and(isNull(records.deletedAt), ${live})` : live}).all();`;
}

export function orderRoute(
  page: PageIR & { pattern: PatternOf<"order"> },
  ctx: GenContext,
): string {
  const { ir, t, ux } = ctx;
  const p = page.pattern;
  const from = ir.models.find((m) => m.name === p.from) as ModelIR;
  const into = ir.models.find((m) => m.name === p.into) as ModelIR;
  const nf = names(from, t);
  const ni = names(into, t);
  const pays = payToCreate(ir, into);
  const title = titleField(from);
  const description = scalarField(from, "text", "markdown");
  const picture = scalarField(from, "picture");
  const section = from.fields.find((f) => f.name === p.group);
  const sections = section
    ? (fieldUi(from, section, t, ir, ux).choices ?? []).map((c) => [
        c.value,
        code(said(t, c.label)),
      ])
    : [];
  // A line as it is stored: its order, what was chosen, how many and the price then.
  const line = ir.models.find((m) => m.name === p.line) as ModelIR;
  const nl = names(line, t);
  const lineKey = (test: (f: FieldIR) => boolean) => dataKey(line.fields.find(test) as FieldIR);
  const back = lineKey(
    (f) => f.type.kind === "relation" && !f.type.many && f.type.model === into.name,
  );
  const item = lineKey((f) => f.name === p.item);
  // How many of one thing: as the line's field takes them; without one, one of each.
  const quantity = line.fields.find((f) => f.name === p.quantity);
  const least = Math.max(1, Math.ceil(quantity?.min ?? 1));
  const most = quantity ? Math.floor(quantity.max ?? MOST) : 1;
  // Visitors order here about themselves; whoever signs in may be taking another's order.
  const visitors = pageAccess(page, ctx.auth).public;
  // In the order of the model's own list.
  const listed = ir.pages.find(
    (x) => x.pattern.kind === "crud" && x.pattern.model === from.name && ux.pages[x.id]?.sort,
  );
  const order = listOrder(ux, listed?.id, from, t);
  const args = order?.sql
    ? [
        "undefined",
        ...listArguments(from, ir).map((a) => (a === "order" ? order.sql : "undefined")),
      ]
    : [];
  while (args.at(-1) === "undefined") args.pop();
  const opening = p.opening;
  const source = ir.models.find((m) => m.name === opening?.model);
  const checkPage = opening ? `\n  check(pageAccess[${JSON.stringify(page.id)}], viewer);` : "";
  const imports = importList()
    .add("@tanstack/react-router", "createFileRoute")
    .add("@tanstack/react-start", "createServerFn")
    .add("@tanstack/react-start/server", "getRequestHeaders")
    .add("zod", "z")
    .add("drizzle-orm", "asc", "eq", ...(order?.sql ? ["sql"] : []))
    .add("#/db", "db")
    .add("#/db/schema", "* as schema")
    .add("#/generated/app", "app")
    .add("#/generated/pages", "pageAccess")
    .add(`#/generated/${kebab(from.name)}.server`, nf.data)
    .add(`#/generated/${kebab(into.name)}.server`, ni.data)
    .add(`#/generated/${kebab(into.name)}`, ni.ui, `type ${ni.values}`)
    .add(`#/generated/${kebab(into.name)}.schema`, ni.schema)
    .add("#/kit/page-guard", "guardPage")
    .add(
      "#/kit/hours",
      "type Hours",
      ...(opening ? [] : ["nextOpening", "openAt"]),
      ...(!opening && p.wanted ? ["earliestWanted", "wantedRefusal"] : []),
    )
    .add("#/kit/limit", "writeAllowed")
    .add("#/kit/once.server", "once")
    .add("#/kit/OrderPage", "type Menu", "OrderPage")
    .add("#/kit/params", "count", "optional", "type Search")
    .add("#/kit/refusal", "BadInput")
    .add("#/lib/viewer.server", "currentViewer");
  // Where the order is fetched: what the site says of it, or the firm's own details.
  const address = siteContact(ir, ctx.auth, t).address ?? t.business?.address;
  const shop = address
    ? `\n      shop={{ name: ${said(t, t.business?.name ?? ir.app.name)}, address: ${said(t, address)} }}`
    : "";
  let decisions = "";
  if (opening && source) {
    imports
      .add("#/kit/order-opening", "ordering")
      .add("#/kit/access", "check")
      .add("drizzle-orm", "gt", "or", "isNull", ...(source.trash ? ["and"] : []));
    decisions = `
/** Private records. Only the effective status and current customer message leave the server. */
function takingOrders(q: Pick<typeof db, "select">) {
  const now = new Date();
${openingRows(opening, source)}
  return ordering(rows, HOURS, now, app.timeZone${p.wanted ? ", LEAD" : ""});
}
`;
  }
  const row = (key: string) => `r.${key}`;
  return `${HEADER}${imports.render()}
/** When orders are taken, in the app's time zone; none means always. */
const HOURS: Hours | undefined = ${p.hours ? literal(p.hours) : "undefined"};
/** The fields the customer fills, in order. */
const ASK: string[] = ${literal(p.ask)};${
    p.wanted
      ? `
/** Minutes from now to the earliest time an order may be wanted for. */
const LEAD = ${p.lead ?? 0};`
      : ""
  }
/** The least and the most of one thing in an order. */
const LEAST = ${least};
const MOST = ${most};${decisions}

/** What can be chosen, as visitors may read it, and whether orders are taken now. */
const readMenu = createServerFn().handler(async (): Promise<Menu> => {
  const viewer = await currentViewer();${checkPage}
  const rows = await ${nf.data}.list(${["viewer", ...args].join(", ")})${order?.code ? `.then((all) => all.sort(${order.code}))` : ""};${opening ? "" : "\n  const now = new Date();"}
  return {
    choices: rows.map((r) => ({
      id: r.id,
      name: String(${title && title !== "id" ? row(title) : "r.id"} ?? ""),
      price: Number(${row(p.price)} ?? 0),${section ? `\n      section: ${row(section.name)} ?? null,` : ""}${description ? `\n      description: ${row(description.name)} ?? null,` : ""}${
        picture
          ? `\n      picture: ${row(picture.name)} ? { src: \`/files/${kebab(from.name)}/\${r.id}/${picture.name}?v=\${${row(picture.name)}.file.slice(-29, -5)}\`, alt: ${row(picture.name)}.alt, generated: ${row(picture.name)}.generated === true, kind: ${row(picture.name)}.kind } : null,`
          : ""
      }
      available: ${p.available ? `${row(p.available)} !== false` : "true"},
    })),${
      opening
        ? `
    ...takingOrders(db).menu(${!!p.wanted}),`
        : `
    open: HOURS ? openAt(HOURS, now, app.timeZone) : true,
    opens: HOURS && !openAt(HOURS, now, app.timeZone) ? (nextOpening(HOURS, now, app.timeZone)?.toISOString() ?? null) : null,${
      p.wanted
        ? "\n    earliest: earliestWanted(HOURS, now, app.timeZone, LEAD)?.toISOString() ?? null,"
        : ""
    }`
    }
  };
});

/** What the customer sends: their details and the chosen ids and quantities, never a price. */
const sent = ${ni.schema}.pick(${literal(Object.fromEntries(p.ask.map((a) => [a, true])))});
const placeOrder = createServerFn({ method: "POST" })
  .validator((data: unknown) =>
    z
      .object({
        values: sent,
        lines: z.array(z.object({ id: z.number().int(), quantity: z.number().int().min(LEAST).max(MOST) })).min(1).max(50),
      })
      .parse(data),
  )
  .handler(async ({ data }) => {
    const viewer = await currentViewer();${checkPage.replace("\n  ", "\n    ")}
    writeAllowed(viewer, getRequestHeaders());
    // Sent again after a lost answer, it is the order already placed (kit/once.server.ts).
    const placed = await once(viewer, "order", data, async () => {${
      opening
        ? ""
        : `
      const now = new Date();
      if (HOURS && !openAt(HOURS, now, app.timeZone)) throw new BadInput("order-closed");${
        p.wanted
          ? `
      const wanted = data.values.${p.wanted};
      const refused = wanted && wantedRefusal(${JSON.stringify(p.wanted)}, wanted, HOURS, now, app.timeZone, LEAD);
      if (refused) throw new BadInput(refused);`
          : ""
      }`
    }
      const made = await ${ni.data}.create(viewer, data.values as ${ni.values}, data.lines${pays ? ", true" : ""}${
        opening
          ? `, (tx) => {
        const refused = takingOrders(tx).refusal(${p.wanted ? `${JSON.stringify(p.wanted)}, data.values.${p.wanted}` : ""});
        if (refused) throw new BadInput(refused);
      }`
          : ""
      });${
        pays
          ? `
      // Paid to be placed (payments.md §4.1): the order waits, held, while its payer is at the provider's page.
      const { payFor } = await import("#/kit/payments.server");
      const pay = made.payHeldAt ? await payFor(${JSON.stringify(pays.name)}, made.id) : undefined;
      return { number: made.${p.number}, id: made.id, pay };`
          : `
      return { number: made.${p.number}, id: made.id };`
      }
    });
    // The lines as they were stored, at the prices of the moment: what the customer is told.
    const lines = db
      .select({ name: ${title && title !== "id" ? `${nf.table}.${title}` : `${nf.table}.id`}, ${quantity ? `quantity: ${nl.table}.${dataKey(quantity)}, ` : ""}price: ${nl.table}.${lineKey((f) => f.name === p.unitPrice)} })
      .from(${nl.table})
      .innerJoin(${nf.table}, eq(${nf.table}.id, ${nl.table}.${item}))
      .where(eq(${nl.table}.${back}, placed.id))
      .orderBy(asc(${nl.table}.id))
      .all()
      .map((r) => ({ name: String(r.name ?? ""), quantity: ${quantity ? "r.quantity ?? 1" : "1"}, price: Number(r.price ?? 0) }));
    return { ...placed, lines };
  });

export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`, closedToVisitors(page, from, ctx.auth))}${t.head(page)}  validateSearch: (s: Search) => optional({ from: count(s.from) }),
  loader: () => readMenu(),
  component: OrderRoute,
});

function OrderRoute() {
  const menu = Route.useLoaderData();${visitors ? "\n  const { viewer } = Route.useRouteContext();" : ""}
  return (
    <OrderPage
      title={${t.pageTitleOf(page.id)}}
      menu={menu}
      sections={${literal(sections)}}
      app={app}
      ui={{ ...${ni.ui}, fields: ${ni.ui}.fields.filter((f) => ASK.includes(f.name)) }}
      schema={sent}
      least={LEAST}
      most={MOST}${p.wanted ? `\n      wanted=${JSON.stringify(p.wanted)}` : ""}${p.wanted && p.hours ? "\n      hours={HOURS}" : ""}${shop}
      place={(values, lines, once) => placeOrder({ data: { values, lines }, headers: once })}${pays ? "\n      pays" : ""}${visitors ? "\n      ownDetails={!viewer}" : ""}
    />
  );
}
`;
}
