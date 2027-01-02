// The staff's sign above their orders (docs/design/order-opening.md): a module for each order page
// with an opening model, and its place on the pages where staff look for the orders.
import {
  kebab,
  type ModelIR,
  type PageIR,
  type PatternOf,
  pascal,
  type SpecIR,
} from "@smithable/core";
import type { GenContext } from "../shared.js";
import { HEADER, importList, literal, names } from "../shared.js";
import { useModule } from "../use.js";
import { openingRows } from "./order.js";

type OrderPage = PageIR & { pattern: PatternOf<"order"> };

/** The order pages staff open and close, those into `model` only when it is given. */
const opened = (ir: SpecIR, model?: string) =>
  ir.pages.filter(
    (p): p is OrderPage =>
      p.pattern.kind === "order" &&
      p.pattern.opening !== undefined &&
      (!model || p.pattern.into === model),
  );

const moduleOf = (page: PageIR) => `#/generated/order-sign/${kebab(page.id)}`;
const signOf = (page: PageIR) => `${pascal(page.id)}Sign`;
const loadOf = (page: PageIR) => `load${pascal(page.id)}Sign`;

/** src/generated/order-sign/<page>.tsx: the sign of each order page that has an opening model. */
export function signModules({ ir, t }: GenContext): Record<string, string> {
  return Object.fromEntries(
    opened(ir).map((page) => [
      `${moduleOf(page).replace("#/", "src/")}.tsx`,
      signModule(page, ir, t),
    ]),
  );
}

function signModule(page: OrderPage, ir: SpecIR, t: GenContext["t"]): string {
  const { opening, hours } = page.pattern;
  if (!opening) return "";
  const model = ir.models.find((m) => m.name === opening.model) as ModelIR;
  const n = names(model, t);
  const fn = pascal(page.id);
  const imports = importList()
    .add("@tanstack/react-router", "useRouteContext")
    .add("@tanstack/react-start", "createServerFn")
    .add("@tanstack/react-start/server", "getRequestHeaders")
    .add("drizzle-orm", "eq", "gt", "isNull", "or", ...(model.trash ? ["and"] : []))
    .add("zod", "z")
    .add("#/db", "db")
    .add("#/db/schema", "* as schema")
    .add("#/generated/app", "app")
    .add(`#/generated/${kebab(model.name)}.schema`, n.schema)
    .add(`#/generated/${kebab(model.name)}.server`, n.access)
    .add("#/generated/use/caller.server", "currentCaller")
    .add(useModule(model), `${n.tableKey}Together`)
    .add("#/kit/access", "allows", "check", "type Viewer")
    .add("#/kit/hours", "type Hours")
    .add("#/kit/limit", "writeAllowed")
    .add("#/kit/OpeningSign", "OpeningSign")
    .add("#/kit/opening-text", "type Opened")
    .add("#/kit/opening-staff", "LENGTHS", "press", "sign")
    .add("#/kit/refusal", "BadInput")
    .add("#/kit/together.server", "allOrNothing", "reads")
    .add("#/lib/viewer.server", "currentViewer");
  return `${HEADER}// The sign above the orders of the page ${page.id}: whether customers can order, and how staff change it.
${imports.render()}
/** When orders are taken, in the app's time zone; none means always. */
const HOURS: Hours | undefined = ${hours ? literal(hours) : "undefined"};

/** The records that hold now or lie ahead, and who made each. */
function decisions(q: Pick<typeof db, "select">, now: Date) {
${openingRows(opening, model, true)}
}

/** What the sign shows: for whoever may read every record. They may press when they may add and change them. */
function shown(viewer: Viewer | null): Opened | null {
  if (!allows(${n.access}.read, viewer)) return null;
  const now = new Date();
  const rows = decisions(db, now);
  const seen = sign(rows, HOURS, now, app.timeZone);
  return {
    ...seen,
    who: rows.find((r) => r.id === seen.decision?.id)?.who ?? undefined,
    may: allows(${n.access}.create, viewer) && allows(${n.access}.write, viewer),
  };
}

const read${fn} = createServerFn().handler(async () => shown(await currentViewer()));

const note = ${n.schema}.shape.${opening.note}.optional();
const press${fn} = createServerFn({ method: "POST" })
  .validator(
    z
      .array(
        z.discriminatedUnion("to", [
          z.object({ to: z.enum(["open", "closed"]), length: z.enum(LENGTHS), note }),
          z.object({ to: z.literal("hours") }),
          z.object({ to: z.literal("message"), note }),
          z.object({ to: z.literal("plan"), from: z.date(), until: z.date(), note }),
          z.object({ to: z.literal("unplan"), id: z.number().int() }),
        ]),
      )
      .min(1)
      .max(2),
  )
  .handler(async ({ data }) => {
    const viewer = await currentViewer();
    writeAllowed(viewer, getRequestHeaders());
    check(${n.access}.create, viewer);
    check(${n.access}.write, viewer);
    // One transaction, on the records as they are by then: of two presses at once the last one holds.
    await allOrNothing(
      await currentCaller(),
      (run) => ({
        ...${n.tableKey}Together(run),
        decisions: (now: Date) => reads(run, (_viewer, tx) => decisions(tx, now)),
      }),
      (use) => {
        for (const asked of data) {
          const now = new Date();
          const written = press(use.decisions(now), HOURS, now, asked, app.timeZone);
          if (!written) throw new BadInput("This cannot be done now.");
          for (const { id, until, note } of written.change)
            use.update(id, { ...(until && { ${opening.until}: until }), ...(note !== undefined && { ${opening.note}: note }) });
          if (written.add) {
            const { state, from, until, note } = written.add;
            use.create({ ${[
              ["state", opening.state],
              ["from", opening.from],
              ["until", opening.until],
              ["note", opening.note],
            ]
              .map(([ours, theirs]) => (ours === theirs ? ours : `${theirs}: ${ours}`))
              .join(", ")} });
          }
        }
      },
      undefined,
    );
    return shown(viewer);
  });

/** Read before the page is shown, so that the sign is there with it. */
export const ${loadOf(page)} = () => read${fn}();

export function ${signOf(page)}() {
  const signs: { orderSigns?: { ${fn}?: Opened | null } } = useRouteContext({ strict: false });
  const opened = signs.orderSigns?.${fn};
  if (!opened) return null;
  return (
    <OpeningSign
      opened={opened}
      hours={HOURS}
      app={app}
      read={() => read${fn}()}
      press={(asked) => press${fn}({ data: asked })}
    />
  );
}
`;
}

/** The pages where staff look for a model's orders: its list, each record, a dashboard that shows them. */
function shownOn(page: PageIR, file: string): string[] {
  const { pattern } = page;
  if (pattern.kind === "crud")
    return file === "index.tsx" || file === "$id.tsx" ? [pattern.model] : [];
  if (pattern.kind === "dashboard" && file === "index.tsx")
    return pattern.items.map((item) => item.model);
  return [];
}

/** A page's routes, with the sign above those where staff look for the orders it opens and closes. */
export function withSigns(
  page: PageIR,
  files: Record<string, string>,
  ir: SpecIR,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([file, route]) => {
      const models = shownOn(page, file);
      const signs = opened(ir).filter((p) => models.includes(p.pattern.into));
      return [file, signs.length ? withSign(page, route, signs) : route];
    }),
  );
}

function withSign(page: PageIR, route: string, signs: OrderPage[]): string {
  /** The route with one piece replaced: a route of another shape is a fault, never left as it was. */
  const swap = (text: string, found: RegExp, to: (...match: string[]) => string) => {
    if (!found.test(text)) throw new Error(`The route of page "${page.id}" takes no sign.`);
    return text.replace(found, (...match) => to(...(match as string[])));
  };
  const shown = signs.map((p) => `<${signOf(p)} />`);
  const loads = `orderSigns: { ${signs.map((p) => `${pascal(p.id)}: await ${loadOf(p)}()`).join(", ")} }`;
  let out = swap(
    route,
    /\nexport const Route/,
    () =>
      `${signs.map((p) => `import { ${[loadOf(p), signOf(p)].join(", ")} } from "${moduleOf(p)}";\n`).join("")}\nexport const Route`,
  );
  // The page's own component alone, or with its parts around it (pages/index.ts withParts).
  out = /\n {2}component: \(\) => \(\n {4}<>\n/.test(out)
    ? swap(
        out,
        /\n {2}component: \(\) => \(\n {4}<>\n/,
        (found) => `${found}      ${shown.join("\n      ")}\n`,
      )
    : swap(
        out,
        /\n {2}component: (\w+),\n/,
        (_, own) =>
          `\n  component: () => (\n    <>\n      ${[...shown, `<${own} />`].join("\n      ")}\n    </>\n  ),\n`,
      );
  return /\n {4}return \{ parts: /.test(out)
    ? swap(
        out,
        /\n {4}return \{ (parts: .*) \};\n/,
        (_, parts) => `\n    return { ${parts}, ${loads} };\n`,
      )
    : swap(
        out,
        /\n {2}beforeLoad: \(\{ context, location \}\) => (guardPage\(.*\)),\n/,
        (_, guard) =>
          `\n  beforeLoad: async ({ context, location }) => {\n    ${guard};\n    return { ${loads} };\n  },\n`,
      );
}
