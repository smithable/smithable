import {
  type AuthIR,
  type Condition,
  camel,
  type FieldIR,
  humanize,
  kebab,
  type ModelIR,
  type NamePartIR,
  type PaymentIR,
  type SpecIR,
  titleField,
  USER_MODEL,
  type UxIR,
} from "@smithable/core";
import { fieldUi, liveListWith, windowedLists } from "./data.js";
import {
  emptyAsNone,
  formulaCompiler,
  formulasName,
  lacksValue,
  listTree,
  mayLack,
  withFormulasName,
} from "./formulas.js";
import { momentImports } from "./moments.js";
import { composed, nameColumns, nameFunction } from "./names.js";
import { toldAbout } from "./outgoing.js";
import { recordHref } from "./review.js";
import {
  dataKey,
  guard,
  HEADER,
  inert,
  literal,
  modelNamed,
  names,
  SCHEMA_IMPORT,
  shownRowTitle,
  storedLiteral,
  type Texts,
  tableNames,
  tableRef,
  templateText,
} from "./shared.js";

/**
 * A payment's or its refund's condition as the kit's fits reads it on a record: a reference by its
 * stored key, which holds something (any) or nothing (none). A worked-out yes/no without a value is
 * neither: a wanted false is asked for by name, which an empty one does not have.
 */
const onRow = (condition: Condition, model: ModelIR, ir: SpecIR): Condition =>
  Object.fromEntries(
    Object.entries(condition).map(([name, wanted]) => {
      const field = model.fields.find((f) => f.name === name);
      if (field?.type.kind === "relation") return [dataKey(field), wanted === "any"];
      return [name, wanted === false && field && lacksValue(field, model, ir) ? ["false"] : wanted];
    }),
  );

/** Whether a formula works out a payment's amount, on reading or as its default: it may then give none. */
export const workedAmount = (amount: FieldIR): boolean =>
  Boolean(amount.formula || amount.defaultFormula);

/**
 * Payments (docs/design/payments.md): the app's own part of the kit's flow. For each payments
 * entry, what a successful payment does to its record (unholds it, applies `paid.set` as the app,
 * fires the record's waiting `created` entries and the entry's own outgoing ones) and how a held
 * record nobody paid for is released. The checkout, the provider's word and the hold timer are
 * the kit's (src/kit/payments.server.ts).
 */
export function paymentsServerModule(ir: SpecIR, provider: string, t: Texts): string {
  const formulas = new Set<ModelIR>();
  const withFormulas = new Set<ModelIR>();
  let usesF = false;
  let usesFits = false;
  let usesAsked = false;
  let usesTime = false;
  const told = new Set<string>();
  const entries = ir.payments.map((p) => {
    const model = modelNamed(ir, p.on);
    const table = tableRef(model);
    const created = p.when === "created";
    const compiler = formulaCompiler(model, ir);
    const { given, imports } = compiler;
    // What a formula may have no value for is worked out first: such a field is left as it was.
    const unsure: string[] = [];
    const set = (p.paid?.set ?? []).flatMap((v) => {
      const field = model.fields.find((f) => f.name === v.field) as FieldIR | undefined;
      if (!field || "asked" in v || "me" in v) return [];
      if (!("formula" in v))
        return [`${dataKey(field)}: ${storedLiteral(field, v.value, ir.app.timezone)}`];
      usesF = true;
      const key = dataKey(field);
      if (!mayLack(v.formula, model, ir)) return [`${key}: ${given(field, v.formula, "before")}`];
      const code = compiler.stored(field, compiler.compile(v.formula, model, "before"));
      // An empty text a formula gives is a value: it clears an optional date, as it always has.
      const moment = field.type.kind === "scalar" && field.type.name === "datetime";
      const blank = emptyAsNone(field, `sets.${key}`);
      const worked = moment || blank ? `F.t(${code})` : compiler.whole(field, code);
      unsure.push(`${key}: ${compiler.valued(v.formula, worked)}`);
      const keeps = `sets.${key} === null ? before.${key}`;
      if (moment) {
        const empty = field.required ? `before.${key}` : `${keeps} : null`;
        return [`${key}: sets.${key} ? new Date(sets.${key}) : ${empty}`];
      }
      return [blank ? `${key}: ${keeps} : ${blank}` : `${key}: sets.${key} ?? before.${key}`];
    });
    for (const m of imports) formulas.add(m);
    // The lists the set's formulas add up, themselves or through a computed field: the record is
    // then read with them, or every total would be 0 (T5293).
    const worksOut = (p.paid?.set ?? []).flatMap((v) => {
      const field = "formula" in v && model.fields.find((f) => f.name === v.field);
      return field ? [{ ...field, formula: v.formula }] : [];
    });
    const adds = Object.keys(listTree(model, ir, worksOut)).length > 0;
    const tells = toldAbout(ir, model.name);
    if (tells) told.add(model.name);
    // What points to a held record (an order's lines) goes with it when it is released.
    const children = ir.models.flatMap((m) =>
      m.fields
        .filter((f) => f.type.kind === "relation" && !f.type.many && f.type.model === model.name)
        .map(
          (f) => `tx.delete(${tableRef(m)}).where(eq(${tableRef(m)}.${dataKey(f)}, record)).run();`,
        ),
    );
    const changes = [...(model.heldByPayment ? ["payHeldAt: null"] : []), ...set];
    const amount = model.fields.find((f) => f.name === p.amount) as FieldIR;
    const when = p.when === "created" ? undefined : onRow(p.when, model, ir);
    const refund = p.refund && {
      ...p.refund,
      ...(p.refund.when ? { when: onRow(p.refund.when, model, ir) } : {}),
    };
    // A condition on a worked-out field is checked on the record with its formulas, as it was
    // offered; the stored row does not have it (T5079).
    const worked = (c: Condition | undefined) =>
      Object.keys(c ?? {}).some((name) => model.fields.find((f) => f.name === name)?.formula);
    // Paying for an existing record: it must still ask, for the amount paid (§4.3, §4.6).
    const computes = (when && amount.formula) || worked(when) || worked(refund?.when);
    const read = listTree(model, ir, [...model.fields, ...worksOut]);
    const lists = Object.entries(read).map(([list, under]) => liveListWith(model, list, ir, under));
    if (when) usesFits = true;
    const byFormula = workedAmount(amount);
    if (when && byFormula) usesAsked = true;
    if (computes) withFormulas.add(model);
    if ((computes || adds) && windowedLists(model, ir, read)) usesTime = true;
    const whole = `tx.query.${tableNames(model).table}.findFirst({ where: eq(${table}.id, record)${lists.length ? `, with: { ${lists.join(", ")} }` : ""} }).sync()`;
    // The record as it asks now, a worked-out amount or condition read with what it is worked out from.
    const asking = (row: string) =>
      amount.formula || worked(when) ? `${withFormulasName(model)}(${row})` : "before";
    const asks = when
      ? `
      const now = ${asking(adds ? "before" : `${whole} ?? before`)};
      if (!fits(${JSON.stringify(when)}, now)) return "the record no longer asks";
      if (Math.round(Number(now.${dataKey(amount)} ?? 0)) !== amount) return "amount differs";`
      : "";
    return `  ${p.name}: {
    model: ${JSON.stringify(model.name)},
    created: ${created},
    amount: ${JSON.stringify(dataKey(amount))},${byFormula ? `\n    worked: ${JSON.stringify(t.field(model, amount).label ?? humanize(amount.name))},` : ""}${when ? `\n    when: ${JSON.stringify(when)},` : ""}${refund ? `\n    refund: ${JSON.stringify(refund)},` : ""}
    paid(tx, record${when ? ", amount" : ""}) {
      const before = ${adds ? whole : `tx.select().from(${table}).where(eq(${table}.id, record)).get()`};
      if (!before) return "the record is gone";${asks}${unsure.length ? `\n      const sets = { ${unsure.join(", ")} };` : ""}
      ${
        changes.length
          ? `${tells ? "const row = " : ""}tx
        .update(${table})
        .set({ ${changes.join(", ")} })
        .where(eq(${table}.id, record))
        ${tells ? ".returning()\n        .get();" : ".run();"}`
          : tells
            ? "// Nothing to set: the Payment line says it is paid.\n      const row = before;"
            : ""
      }${
        tells
          ? `${created ? `\n      // Its own "created" was waiting for the payment (payments.md §3.2).\n      outgoingPaid(tx, APP, ${JSON.stringify(model.name)}, "created", row, before);` : ""}
      outgoingPaid(tx, APP, ${JSON.stringify(model.name)}, ${JSON.stringify(`payment:${p.name}`)}, row, before);`
          : ""
      }
      return ${unsure.length ? "!Object.values(sets).includes(null)" : "true"};
    },
    release(${created ? "tx, record" : "_tx, _record"}) {${
      created && model.heldByPayment
        ? `
      if (!tx.select({ id: ${table}.id }).from(${table}).where(and(eq(${table}.id, record), isNotNull(${table}.payHeldAt))).get()) return;${children.map((c) => `\n      ${c}`).join("")}
      tx.delete(${table}).where(eq(${table}.id, record)).run();`
        : ""
    }
    },
    read(tx, record) {
      ${
        worked(refund?.when)
          ? `const row = ${whole};
      return row && ${withFormulasName(model)}(row);`
          : `return tx.select().from(${table}).where(eq(${table}.id, record)).get();`
      }
    },${
      when
        ? `
    due(tx, record) {
      const before = tx.select().from(${table}).where(eq(${table}.id, record)).get();
      if (!before) return undefined;
      const now = ${asking(`${whole} ?? before`)};
      if (!fits(${JSON.stringify(when)}, now)) return undefined;
      return ${byFormula ? `amountAsked(now.${dataKey(amount)}, true)` : `Math.round(Number(now.${dataKey(amount)} ?? 0))`};
    },`
        : ""
    }${
      created && model.heldByPayment
        ? `
    async after(record) {
      // Its own afterCreate waited for the payment, as its "created" mail did.
      const row = db.select().from(${table}).where(eq(${table}.id, record)).get();
      if (row) await afterChange("afterCreate", ${JSON.stringify(model.name)}, row, APP);
    },`
        : ""
    }
  },`;
  });
  const formulaImports = [...new Set([...formulas, ...withFormulas])].map(
    (m) =>
      `import { ${[...(formulas.has(m) ? [formulasName(m)] : []), ...(withFormulas.has(m) ? [withFormulasName(m)] : [])].join(", ")} } from "./${kebab(m.name)}.formulas";`,
  );
  const releases = ir.payments.some(
    (p) => p.when === "created" && modelNamed(ir, p.on).heldByPayment,
  );
  return `${HEADER}import { ${releases ? "and, eq, isNotNull" : "eq"} } from "drizzle-orm";
${SCHEMA_IMPORT}
${releases ? 'import { db } from "#/db";\n' : ""}${told.size || releases ? 'import type { Viewer } from "#/kit/access";\n' : ""}${usesF ? 'import { F } from "#/kit/formula";\n' : ""}${usesFits ? `import { ${usesAsked ? "amountAsked, " : ""}fits } from "#/kit/model";\n` : ""}import type { PaymentEntry } from "#/kit/payments.server";
${usesTime ? 'import { requestNow } from "#/kit/trace.server";\n' : ""}${momentImports(entries.join("\n"))}${releases ? 'import { afterChange } from "./hooks";\n' : ""}${told.size ? 'import { outgoingPaid } from "./outgoing.server";\n' : ""}${formulaImports.join("\n")}${formulaImports.length ? "\n" : ""}
/** The provider the context file names; the fake when it names none (a release then takes no payments). */
export const PAYMENTS_PROVIDER = ${JSON.stringify(provider)};

${
  told.size || releases
    ? `/** The app itself, as a payment is recorded: no role's grants apply. */
const APP: Viewer = { id: "payments", name: "", email: "", role: "", system: true };
`
    : ""
}
export const PAYMENT_ENTRIES: Record<string, PaymentEntry> = {
${entries.join("\n")}
};
`;
}

/** The pay-to-create entry of a model, if its records are paid to be made. */
export const payToCreate = (ir: SpecIR, model: ModelIR): PaymentIR | undefined =>
  ir.payments.find((p) => p.on === model.name && p.when === "created");

/**
 * src/generated/payments.ts: the server functions of the return page and the fake provider's
 * page. Each answers the browser that started the payment only (a cookie bound to the Payment).
 */
export function paymentsFunctions(ir: SpecIR, t: Texts, auth: AuthIR, links = false): string {
  // Each entry's record, read as the viewer may (its access and its condition of reading).
  const readers = ir.payments.map((p) => {
    const model = modelNamed(ir, p.on);
    const n = names(model, t);
    return `  ${p.name}: async (viewer, id) => (await import("${n.module}.server")).${n.data}.get(viewer, id),`;
  });
  // What the Payments page calls the records, by model: read as the viewer may, with the first page of theirs.
  const named = [...new Set(ir.payments.map((p) => p.on))].map((on) => {
    const model = modelNamed(ir, on);
    const n = names(model, t);
    const staff = ir.payments.flatMap((p) => (p.on === on ? (p.refund?.by ?? []) : []));
    const href = recordHref(ir, model, auth, [...new Set(["admin", ...staff])]);
    return `  ${on}: {
    read: async (viewer, id) => {
      const row = await (await import("${n.module}.server")).${n.data}.get(viewer, id);
      return row ? ${titleField(model) === "id" ? `\`${templateText(n.label)} #\${row.id}\`` : shownRowTitle(model, "row")} : null;
    },
    href: ${href},
  },`;
  });
  const asked = named.some((entry) => entry.includes("pageFor("));
  return `${HEADER}// Payments (payments.md §4.1–4.2, §4.4): Pay and Refund, the return page and the fake provider's page.
import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { AccessDenied, type Viewer } from "#/kit/access";
import { ${links ? "viewAllowed, viewMissed, " : ""}writeAllowed } from "#/kit/limit";${links ? '\nimport { w } from "#/kit/words";' : ""}${asked ? '\nimport { pageFor } from "#/generated/pages";' : ""}${named.some((entry) => entry.includes("titleOf(")) ? '\nimport { titleOf } from "#/kit/format";' : ""}
import { currentViewer } from "#/lib/viewer.server";

const id = z.number().int().positive();

type Row = Record<string, unknown> & { id: number };
const READ: Record<string, (viewer: Viewer | null, id: number) => Promise<Row | null>> = {
${readers.join("\n")}
};

/** Each model's records on the Payments page: the title, for who may read the record, and where it opens for them. */
const NAMED: Record<
  string,
  {
    read: (viewer: Viewer | null, id: number) => Promise<string | null>;
    href: (id: number, viewer: Viewer | null) => string | undefined;
  }
> = {
${named.join("\n")}
};

async function writer() {
  const viewer = await currentViewer();
  writeAllowed(viewer, getRequestHeaders());
  return viewer;
}

/** Pay on an existing record that asks for it (§4.1): on to the provider's page. */
export const payRecord = createServerFn({ method: "POST" })
  .validator(z.object({ entry: z.string().max(80), id }))
  .handler(async ({ data }) => {
    const viewer = await writer();
    const read = READ[data.entry];
    const row = read && (await read(viewer, data.id));
    if (!row) throw new AccessDenied(viewer !== null);
    const { startPayment } = await import("#/kit/payments.server");
    const { describePayment } = await import("./payments.text.server");
    return startPayment(data.entry, row, describePayment[data.entry]?.(row) ?? "");
  });

${
  links
    ? `/**
 * What a pay link opens (§4.1), or null: the same for a wrong, an ended and a withdrawn link.
 * Whatever is sent reaches the limiter, cut short: only a 43-character token opens a link.
 */
export const payLinkPage = createServerFn()
  .validator((token: unknown) => (typeof token === "string" ? token.slice(0, 100) : ""))
  .handler(async ({ data: token }) => {
    const headers = getRequestHeaders();
    viewAllowed(headers, undefined, w.payLinkViews);
    const { payLinkShown } = await import("#/kit/pay-link.server");
    const { describePayment } = await import("./payments.text.server");
    const shown = payLinkShown(token, describePayment);
    if (!shown) viewMissed(headers);
    return shown;
  });

/** Pay through a pay link (§4.1): on to the provider's page, for whoever holds the link. */
export const payWithLink = createServerFn({ method: "POST" })
  .validator((token: unknown) => (typeof token === "string" ? token.slice(0, 100) : ""))
  .handler(async ({ data: token }) => {
    const headers = getRequestHeaders();
    writeAllowed(await currentViewer(), headers);
    viewAllowed(headers, undefined, w.payLinkViews);
    const { payByLink, payLinkShown } = await import("#/kit/pay-link.server");
    const { describePayment } = await import("./payments.text.server");
    if (!payLinkShown(token, describePayment)) {
      viewMissed(headers);
      throw new AccessDenied(false);
    }
    return payByLink(token, describePayment);
  });

`
    : ""
}/** The Payments page's rows, for admins and the refund roles (§3.3). */
export const listPayments = createServerFn()
  .validator(z.enum(["pending", "paid", "failed", "refunding", "refunded"]).optional())
  .handler(async ({ data: status }) => {
    const { allPayments } = await import("#/kit/payments.server");
    const viewer = await currentViewer();
    const rows = allPayments(viewer, status);
    if (!rows) throw new AccessDenied(viewer !== null);
    return Promise.all(
      rows.map(async (p) => {
        const title = (await NAMED[p.model]?.read(viewer, p.record)) ?? undefined;
        return { ...p, title, href: title && NAMED[p.model]?.href(p.record, viewer) };
      }),
    );
  });

/** Refund a paid payment in full (§4.4), for admins and the entry's refund roles. */
export const refundPayment = createServerFn({ method: "POST" })
  .validator(id)
  .handler(async ({ data }) => {
    const viewer = await writer();
    const { mayRefund, paymentRow, refund } = await import("#/kit/payments.server");
    const payment = paymentRow(data);
    // The record as the viewer may read it, for the entry's refund condition; money that came for
    // nothing may be refunded when the record is gone.
    const row = payment && (await READ[payment.entry]?.(viewer, payment.record));
    if (!payment || !mayRefund(viewer, payment, row ?? undefined)) throw new AccessDenied(viewer !== null);
    await refund(data, viewer);
  });

async function bound(payment: number) {
  const { boundBrowser, paymentState } = await import("#/kit/payments.server");
  const state = paymentState(payment);
  if (!state || !boundBrowser(payment)) throw new AccessDenied(false);
  return state;
}

/** The Payment's state as the app knows it, for the browser that started it. */
export const paymentBack = createServerFn()
  .validator(id)
  .handler(async ({ data }) => {
    const { status, amount, currency, heldUntil, description, note } = await bound(data);
    // Money that came for nothing (the wrong amount, after the hold): said so, not "paid".
    return { status, amount, currency, heldUntil, description, unmatched: status === "paid" && Boolean(note) };
  });

/** Pay again after coming back: the same checkout while it is open. */
export const payAgain = createServerFn({ method: "POST" })
  .validator(id)
  .handler(async ({ data }) => {
    writeAllowed(await currentViewer(), getRequestHeaders());
    await bound(data);
    const { checkout } = await import("#/kit/payments.server");
    return checkout(data);
  });

/** What the fake provider's page shows. */
export const fakeCheckout = createServerFn()
  .validator(id)
  .handler(async ({ data }) => {
    const { provider } = await import("#/kit/payments.server");
    if (provider()?.name !== "fake") throw new AccessDenied(false);
    const { status, amount, currency, description } = await bound(data);
    return { status, amount, currency, description };
  });

/** The fake provider's event for Approve or Decline, signed, which its page posts to the payments address. */
export const fakeEvent = createServerFn({ method: "POST" })
  .validator(z.object({ id, kind: z.enum(["paid", "failed"]) }))
  .handler(async ({ data }) => {
    writeAllowed(await currentViewer(), getRequestHeaders());
    const { fakeSign, provider } = await import("#/kit/payments.server");
    if (provider()?.name !== "fake") throw new AccessDenied(false);
    const state = await bound(data.id);
    const { randomUUID } = await import("node:crypto");
    const body = JSON.stringify({
      id: randomUUID(),
      payment: data.id,
      kind: data.kind,
      amount: state.amount,
      currency: state.currency,
      mode: "test",
      ...(data.kind === "failed" ? { reason: "declined" } : {}),
    });
    return { body, signature: fakeSign(body) };
  });
`;
}

/**
 * The page a pay link opens (§4.1): the description and the amount and a Pay button, for whoever
 * holds the link; kept out of search engines, caches and the next site's Referer.
 */
export function payLinkRoute(): string {
  return `${HEADER}import { createFileRoute, notFound } from "@tanstack/react-router";
import { app } from "#/generated/app";
import { payLinkPage, payWithLink } from "#/generated/payments";
import { PayLink } from "#/kit/PayLink";

export const Route = createFileRoute("/p/$token")({
  loader: async ({ params }) => {
    const shown = await payLinkPage({ data: params.token });
    if (!shown) throw notFound();
    return shown;
  },
  headers: () => ({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
  }),
  head: () => ({
    meta: [
      { title: app.name },
      { name: "robots", content: "noindex" },
      { name: "referrer", content: "no-referrer" },
    ],
  }),
  component: PayLinkRoute,
});

function PayLinkRoute() {
  const { token } = Route.useParams();
  return <PayLink shown={Route.useLoaderData()} pay={() => payWithLink({ data: token })} />;
}
`;
}

/** The routes: the return page, the fake provider's page, and the provider's address. */
export function paymentRoutes(
  provider: string,
  ir: SpecIR,
  signedIn: boolean,
): { path: string; content: string }[] {
  // Who opens the Payments page, as seesPayments (kit/payments.server.ts) says it.
  const staff = {
    public: false,
    roles: [...new Set(["admin", ...ir.payments.flatMap((p) => p.refund?.by ?? [])])],
    owner: false,
  };
  const pages = [
    {
      path: "src/routes/payments/index.tsx",
      content: `${HEADER}import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { app } from "#/generated/app";
import { listPayments, refundPayment } from "#/generated/payments";
import { guardPage } from "#/kit/page-guard";
import { PaymentsPage } from "#/kit/PaymentsPage";

type Status = "pending" | "paid" | "failed" | "refunding" | "refunded";
const STATES: string[] = ["pending", "paid", "failed", "refunding", "refunded"];

export const Route = createFileRoute("/payments/")({
  validateSearch: (search: Record<string, unknown>): { status?: Status } =>
    STATES.includes(String(search.status)) ? { status: search.status as Status } : {},
${guard(literal(staff), !signedIn)}  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => listPayments({ data: deps.status }),
  head: () => ({ meta: [{ name: "robots", content: "noindex" }] }),
  component: PaymentsRoute,
});

function PaymentsRoute() {
  const { status } = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  return (
    <PaymentsPage
      rows={Route.useLoaderData()}
      status={status}
      timeZone={app.timeZone}
      choose={(next) => navigate({ to: "/payments", search: next ? { status: next as Status } : {} })}
      refund={async (payment) => {
        await refundPayment({ data: payment });
        await router.invalidate();
      }}
    />
  );
}
`,
    },
    {
      path: "src/routes/payments/$id.back.tsx",
      content: `${HEADER}import { createFileRoute, notFound } from "@tanstack/react-router";
import { paymentBack, payAgain } from "#/generated/payments";
import { PaymentBack } from "#/kit/PaymentBack";

export const Route = createFileRoute("/payments/$id/back")({
  loader: ({ params }) => {
    const id = Number(params.id);
    if (!Number.isSafeInteger(id)) throw notFound();
    return paymentBack({ data: id });
  },
  component: BackRoute,
});

function BackRoute() {
  const { id } = Route.useParams();
  return (
    <PaymentBack
      payment={Route.useLoaderData()}
      refresh={() => paymentBack({ data: Number(id) })}
      payAgain={() => payAgain({ data: Number(id) })}
    />
  );
}
`,
    },
    {
      path: "src/routes/payments/fake.$id.tsx",
      content: `${HEADER}import { createFileRoute, notFound } from "@tanstack/react-router";
import { fakeCheckout, fakeEvent } from "#/generated/payments";
import { FakeCheckout } from "#/kit/FakeCheckout";

export const Route = createFileRoute("/payments/fake/$id")({
  head: () => ({ meta: [{ name: "robots", content: "noindex" }] }),
  loader: ({ params }) => {
    const id = Number(params.id);
    if (!Number.isSafeInteger(id)) throw notFound();
    return fakeCheckout({ data: id });
  },
  component: FakeRoute,
});

function FakeRoute() {
  const { id } = Route.useParams();
  return (
    <FakeCheckout
      id={Number(id)}
      payment={Route.useLoaderData()}
      sign={(kind) => fakeEvent({ data: { id: Number(id), kind } })}
    />
  );
}
`,
    },
  ];
  // The fake's page and address for every provider: a copy that reaches none (PAYMENTS_FAKE=on, a
  // staging copy) previews the flow with it; elsewhere they refuse (the fake is not ready there).
  const incoming = (name: string) => ({
    path: `src/routes/incoming/payments-${name}.ts`,
    content: `${HEADER}import { createFileRoute } from "@tanstack/react-router";
import { receive } from "#/kit/payments.server";

/** The payment provider's calls (payments.md §4.3): verified by its scheme, then applied once. */
export const Route = createFileRoute("/incoming/payments-${name}")({
  server: {
    handlers: {
      POST: ({ request }) => receive(request, ${JSON.stringify(name)}),
    },
  },
});
`,
  });
  return [...pages, ...[...new Set([provider, "fake"])].map(incoming)];
}

/**
 * src/generated/payments.text.server.ts: what the payer sees at the provider, by payments entry: its
 * text with the record's fields and those of a record one reference away, as their pages show them
 * (money with its currency, a choice by its label, a day as the app writes it), or the record's title.
 * Literal text is escaped, so a description cannot break the code.
 */
export function paymentTextModule(ir: SpecIR, t: Texts, ux: UxIR): string {
  // The models read for a text, each with the fields it needs beside its title.
  const read = new Map<ModelIR, NamePartIR[]>();
  const rowOf = (model: ModelIR, id: string, part?: NamePartIR) => {
    read.set(model, [...(read.get(model) ?? []), ...(part ? [part] : [])]);
    return `${camel(model.name)}Row(tx, ${id})`;
  };
  const title = (model: ModelIR, row: string) =>
    composed(model)
      ? `${nameFunction(model)}(${row})`
      : `String(${row}.${titleField(model)} ?? "")`;
  const named = new Set<ModelIR>();
  // A reference by its record's title; nothing for none, and for one in the trash.
  const refTitle = (field: FieldIR, row: string) => {
    if (field.type.kind !== "relation") return '""';
    if (field.type.model === USER_MODEL) return `${row}?.${field.name}?.name ?? ""`;
    const target = modelNamed(ir, field.type.model);
    if (composed(target)) named.add(target);
    const ref = `${row}?.${field.name}`;
    return `${ref}${target.trash ? ` && !${ref}.deletedAt` : ""} ? ${title(target, `${row}.${field.name}`)} : ""`;
  };
  const plain = ["string", "text", "markdown", "email", "url", "phone"];
  const scalar = (model: ModelIR, field: FieldIR, at: string) => {
    const { name, label, kind, choices, numberFormat } = fieldUi(model, field, t, ir, ux);
    if (plain.includes(kind)) return `String(${at} ?? "")`;
    const ui = {
      name,
      label,
      kind,
      required: false,
      ...(choices ? { choices: choices.map((c) => ({ value: c.value, label: c.label })) } : {}),
      ...(numberFormat === undefined ? {} : { numberFormat }),
    };
    return `shown(${literal(ui)}, ${at})`;
  };
  const entries = ir.payments.map((p) => {
    const model = modelNamed(ir, p.on);
    // The records the text reads, each once: this one with its references, then those.
    const lines = new Map<string, string>();
    const own = (part?: NamePartIR) => {
      lines.set("own", `const own = ${rowOf(model, "row.id", part)};`);
      return "own";
    };
    const ownTitle = () => {
      if (!composed(model)) return title(model, "row");
      named.add(model);
      return `${own()} ? ${title(model, "own")} : ""`;
    };
    const value = (first: string, second?: string): string | undefined => {
      if (first === "title" && !second) return ownTitle();
      const field = model.fields.find((f) => f.name === first);
      if (!field) return undefined;
      if (!second)
        return field.type.kind === "relation"
          ? refTitle(field, own({ field: first }))
          : scalar(model, field, `row.${dataKey(field)}`);
      if (field.type.kind !== "relation" || field.type.many) return undefined;
      if (field.type.model === USER_MODEL)
        // Their name alone: a text never tells the payer somebody's address.
        return second === "name"
          ? `${own({ through: first, field: second })}?.${first}?.name ?? ""`
          : undefined;
      const target = modelNamed(ir, field.type.model);
      const f = target.fields.find((x) => x.name === second);
      if (!f) return undefined;
      own({ field: first });
      const at = `${first}Record`;
      lines.set(at, `const ${at} = ${rowOf(target, `own?.${first}?.id`, { field: second })};`);
      return f.type.kind === "relation" ? refTitle(f, at) : scalar(target, f, `${at}?.${second}`);
    };
    const text = p.description
      ? `\`${p.description
          .replace(/[\\`$]/g, (c) => `\\${c}`)
          .replace(
            /\{\s*([A-Za-z][A-Za-z0-9]*)(?:\.([A-Za-z][A-Za-z0-9]*))?\s*\}/g,
            (all, first: string, second?: string) => {
              const code = value(first, second);
              return code ? `\${${code}}` : all;
            },
          )}\``
      : ownTitle();
    const reads = [...lines.values()];
    const given = reads.length ? "row, tx = db" : /\brow\./.test(text) ? "row" : "";
    return `  ${p.name}: (${given}) => ${reads.length ? `{\n    ${reads.join("\n    ")}\n    return ${text};\n  }` : text},`;
  });
  const rows = [...read].map(([model, parts]) => {
    const columns = nameColumns(ir, model, model.trash ? ", deletedAt: true" : "", parts);
    return `
/** What a text shows of one ${inert(t.modelLabel(model).toLowerCase())}${model.trash ? "; nothing of one in the trash" : ""}. */
function ${camel(model.name)}Row(tx: Tx, id: number | undefined) {
  if (id === undefined) return undefined;
  const row = tx.query.${names(model, t).tableKey}.findFirst({ where: (t, { eq }) => eq(t.id, id), ...${columns} }).sync();
  return ${model.trash ? "row?.deletedAt ? undefined : row" : "row"};
}
`;
  });
  const formats = entries.some((entry) => entry.includes("shown({"));
  return `${HEADER}// What the payer sees at the provider (payments.md §3.1), by payments entry.
import ${rows.length ? "" : "type "}{ db } from "#/db";
${
  formats
    ? `import { app } from "#/generated/app";
import { formatValue, isEmpty } from "#/kit/format";
import type { FieldUi } from "#/kit/model";
`
    : ""
}${[...named].map((m) => `import { ${nameFunction(m)} } from "./${kebab(m.name)}.name";\n`).join("")}
type Tx = Pick<typeof db, "query">;
${rows.join("")}${
  formats
    ? `
/** A value as its page shows it; nothing for an empty one. */
const shown = (field: FieldUi, value: unknown) => (isEmpty(value) ? "" : formatValue(field, value, app));
`
    : ""
}
/** \`row\` is the record as its data module reads it; \`tx\` the transaction it was made in, if any. */
// biome-ignore lint/suspicious/noExplicitAny: a record's fields, as its data module reads them
export const describePayment: Record<string, (row: any, tx?: Tx) => string> = {
${entries.join("\n")}
};
`;
}
