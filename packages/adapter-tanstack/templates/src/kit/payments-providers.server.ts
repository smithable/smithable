// Smithable app kit: the payment providers (docs/design/payments.md §5): Stripe and Mollie, over
// their plain HTTPS APIs (no SDK in the app). Each makes a checkout on its own page, verifies the
// provider's word by the provider's own scheme (Stripe signs its calls; Mollie's carry only an id,
// so the payment is asked of Mollie with the app's key), refunds, and says how a checkout stands
// for the hold timer. The settings are PAYMENTS_SECRET_KEY and, for Stripe, PAYMENTS_WEBHOOK_SECRET;
// the app's own address is BETTER_AUTH_URL. Behind the hosted service's egress proxy fetch goes
// through it (NODE_USE_ENV_PROXY), which lets only the provider's hosts out.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { PaymentEvent, Provider } from "./payments.server";

/** A clear refusal by the provider (not an unanswered call, which is asked again with the same key). */
export class ProviderRefused extends Error {
  constructor(
    message: string,
    readonly status = 0,
  ) {
    super(message);
  }
}

const TIMEOUT = 20_000;
const MINUTE = 60_000;

/** The app's own address, which the provider sends the payer back to and calls. */
export const appAddress = () => (process.env.BETTER_AUTH_URL ?? "").replace(/\/$/, "");

/**
 * Stripe's currencies without decimals (its own list, not Intl's), and those it writes with two
 * that must be whole (ISK, HUF, TWD, UGX: Intl and Stripe disagree on them).
 */
const STRIPE_WHOLE = [
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
];
const STRIPE_WHOLE_IN_HUNDREDTHS = ["ISK", "HUF", "TWD", "UGX"];
/** Currencies of three decimals: the app stores hundredths, so it takes none of them (§3.4). */
const THREE_DECIMALS = ["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"];

const refuse = (hundredths: number, currency: string) =>
  new ProviderRefused(`an amount of ${hundredths / 100} cannot be paid in ${currency}`);

/** Hundredths (as the app stores money, §3.4) in Stripe's smallest unit for the currency. */
export function stripeMinor(hundredths: number, currency: string): number {
  const c = currency.toUpperCase();
  if (THREE_DECIMALS.includes(c)) throw refuse(hundredths, c);
  if (STRIPE_WHOLE.includes(c)) {
    if (hundredths % 100) throw refuse(hundredths, c);
    return hundredths / 100;
  }
  if (STRIPE_WHOLE_IN_HUNDREDTHS.includes(c) && hundredths % 100) throw refuse(hundredths, c);
  return hundredths;
}

/** Stripe's smallest unit back in hundredths. */
export const fromStripe = (minor: number, currency: string) =>
  STRIPE_WHOLE.includes(currency.toUpperCase()) ? minor * 100 : minor;

/**
 * Mollie's amount: the currency in capitals and the value as text with the decimals Mollie wants:
 * none for JPY, two for the rest, whole for ISK and TWD (written "10.00"), whatever Intl says.
 */
export function mollieAmount(hundredths: number, currency: string) {
  const c = currency.toUpperCase();
  if (THREE_DECIMALS.includes(c)) throw refuse(hundredths, c);
  if (c === "JPY") {
    if (hundredths % 100) throw refuse(hundredths, c);
    return { currency: c, value: String(hundredths / 100) };
  }
  if ((c === "ISK" || c === "TWD") && hundredths % 100) throw refuse(hundredths, c);
  return { currency: c, value: (hundredths / 100).toFixed(2) };
}
const fromMollie = (amount: { value: string; currency: string } | undefined) =>
  amount ? Math.round(Number(amount.value) * 100) : undefined;

const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

/** A call to a provider's API: its JSON, or a refusal (4xx, the provider's own message) or an error (no answer, 5xx). */
async function call(
  url: string,
  init: RequestInit & { idempotencyKey?: string },
): Promise<Record<string, unknown>> {
  const { idempotencyKey, ...rest } = init;
  const answer = await fetch(url, {
    ...rest,
    headers: {
      ...(rest.headers as Record<string, string>),
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    redirect: "manual",
    signal: AbortSignal.timeout(TIMEOUT),
  });
  const body = (await answer.json().catch(() => ({}))) as Record<string, unknown>;
  // A clear refusal (the request was wrong or not allowed): not asked again with the same key.
  if (answer.status >= 400 && answer.status < 500 && answer.status !== 409 && answer.status !== 429)
    throw new ProviderRefused(
      String(
        (body.error as { message?: string } | undefined)?.message ??
          body.detail ??
          `the provider answered ${answer.status}`,
      ),
      answer.status,
    );
  if (!answer.ok) throw new Error(`the provider answered ${answer.status}`);
  return body;
}

/** Form encoding as Stripe takes it: nested keys in brackets. */
function form(values: Record<string, unknown>, prefix = ""): string[] {
  return Object.entries(values).flatMap(([key, value]) => {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (value === undefined || value === null) return [];
    if (typeof value === "object") return form(value as Record<string, unknown>, name);
    return [`${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`];
  });
}

/** A whole number from an id in the provider's metadata, or NaN ("" is no id). */
const idOf = (value: unknown) => (/^\d+$/.test(String(value ?? "")) ? Number(value) : Number.NaN);

/** The id of an object a provider gives either as its id or expanded. */
const idIn = (value: unknown) =>
  typeof value === "object" && value !== null
    ? String((value as { id?: unknown }).id ?? "")
    : String(value ?? "");

/**
 * A checkout asked about that is paid, as the event the provider's call would be, from what the
 * provider says and never from what the app stored. While any of it is missing, or it names another
 * app, "unsaid": nothing is recorded from it.
 */
function askedPaid(
  found: Record<string, unknown>,
  app: string,
  amount: number | undefined,
  currency: unknown,
  mode: PaymentEvent["mode"] | undefined,
): PaymentEvent | "unsaid" {
  const metadata = (found.metadata ?? {}) as Record<string, unknown>;
  const payment = idOf(metadata.payment);
  const { id } = found;
  if (metadata.app !== app || !Number.isInteger(payment)) return "unsaid";
  if (!id || typeof id !== "string") return "unsaid";
  if (!amount || !Number.isInteger(amount) || !currency || !mode) return "unsaid";
  return {
    id: `asked:${id}`,
    payment,
    reference: id,
    kind: "paid",
    amount,
    currency: String(currency).toUpperCase(),
    mode,
  };
}

const stripeKey = () => process.env.PAYMENTS_SECRET_KEY ?? "";

async function stripe(
  method: "GET" | "POST",
  path: string,
  values?: Record<string, unknown>,
  idempotencyKey?: string,
) {
  return call(`https://api.stripe.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${stripeKey()}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    ...(values ? { body: form(values).join("&") } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

/**
 * Stripe: a Checkout Session of one line, the Payment's id and the app's own id in its metadata and
 * its payment intent's (an account may serve several apps). Its calls are signed (Stripe-Signature,
 * v1, five minutes); the refund events are read back from the payment intent's refunds, so a
 * refund made in the dashboard is a line too.
 */
export const stripeProvider: Provider = {
  name: "stripe",
  mode: () => (/^(sk|rk)_live_/.test(stripeKey()) ? "live" : "test"),
  ready: () =>
    /^(sk|rk)_(test|live)_/.test(stripeKey()) &&
    Boolean(process.env.PAYMENTS_WEBHOOK_SECRET) &&
    appAddress().startsWith("http"),
  async createCheckout({
    payment,
    app,
    amount,
    currency,
    description,
    back,
    createdAt,
    expiresAt,
    idempotencyKey,
  }) {
    // From the Payment's own time, so every try of one checkout asks the same (Stripe refuses a
    // key with other parameters); Stripe takes 30 minutes to 24 hours.
    // At least 31 minutes ahead (Stripe takes 30 minutes to 24 hours), in ten-minute steps: a try
    // soon after an earlier one asks the same, a much later one (the first answer lost) anew.
    const from = createdAt.getTime();
    const step = 10 * MINUTE;
    const expires = Math.min(
      Math.ceil(
        Math.max(expiresAt.getTime(), from + 31 * MINUTE, Date.now() + 31 * MINUTE) / step,
      ) * step,
      Date.now() + 23 * 60 * MINUTE,
    );
    const session = await stripe(
      "POST",
      "/v1/checkout/sessions",
      {
        mode: "payment",
        line_items: {
          0: {
            quantity: 1,
            price_data: {
              currency: currency.toLowerCase(),
              unit_amount: stripeMinor(amount, currency),
              product_data: { name: description.slice(0, 250) || "Payment" },
            },
          },
        },
        success_url: back,
        cancel_url: back,
        metadata: { payment, app },
        payment_intent_data: { metadata: { payment, app } },
        expires_at: Math.floor(expires / 1000),
      },
      // The key names the expiry: the same request under it each time.
      `${idempotencyKey}-${Math.floor(expires / 1000)}`,
    );
    return { reference: String(session.id), url: String(session.url) };
  },
  async verifyEvent(request, body, app) {
    const secret = process.env.PAYMENTS_WEBHOOK_SECRET ?? "";
    const header = request.headers.get("stripe-signature") ?? "";
    const parts = header.split(",").map((p) => {
      const at = p.indexOf("=");
      return [p.slice(0, at).trim(), p.slice(at + 1).trim()] as const;
    });
    const stamp = parts.find(([k]) => k === "t")?.[1] ?? "";
    const signed = parts.filter(([k]) => k === "v1").map(([, v]) => v);
    const expected = createHmac("sha256", secret).update(`${stamp}.${body}`).digest("hex");
    if (!secret || !signed.some((s) => same(s, expected))) return null;
    if (!/^\d+$/.test(stamp) || Math.abs(Date.now() / 1000 - Number(stamp)) > 300) return null;
    const event = JSON.parse(body) as {
      id: string;
      type: string;
      livemode: boolean;
      account?: string;
      data: { object: Record<string, unknown> };
    };
    const mode = event.livemode ? "live" : "test";
    const object = event.data.object;
    const metadata = (object.metadata ?? {}) as Record<string, string>;
    const payment = idOf(metadata.payment);
    // Another app's on the same account: not the app's.
    const ours = metadata.app === app;
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        // Paid now, or later by a method that settles after (then async_payment_succeeded says so).
        if (!ours || object.payment_status !== "paid" || !Number.isInteger(payment)) return [];
        return [
          {
            id: event.id,
            payment,
            reference: String(object.id),
            kind: "paid",
            amount: fromStripe(Number(object.amount_total), String(object.currency)),
            currency: String(object.currency).toUpperCase(),
            mode,
            ...(event.account ? { account: event.account } : {}),
          },
        ];
      case "checkout.session.expired":
      case "checkout.session.async_payment_failed":
        if (!ours || !Number.isInteger(payment)) return [];
        return [
          {
            id: event.id,
            payment,
            reference: String(object.id),
            kind: "failed",
            mode,
            reason: event.type === "checkout.session.expired" ? "not paid in time" : "declined",
          },
        ];
      case "charge.dispute.created": {
        // A dispute names its payment intent; the intent's metadata names the app and the Payment.
        const intent = idIn(object.payment_intent);
        if (!intent) return [];
        const found = await stripe("GET", `/v1/payment_intents/${encodeURIComponent(intent)}`);
        const meta = (found.metadata ?? {}) as Record<string, string>;
        const disputed = idOf(meta.payment);
        if (meta.app !== app || !Number.isInteger(disputed)) return [];
        return [
          {
            id: event.id,
            payment: disputed,
            kind: "disputed",
            mode,
            ...(object.reason ? { reason: String(object.reason) } : {}),
          },
        ];
      }
      case "charge.refunded":
      case "refund.created":
      case "refund.updated":
      case "refund.failed": {
        // Read back from the payment intent: its metadata names the app and the Payment, its
        // refunds are the lines.
        const intent = idIn(object.payment_intent);
        return intent ? refundsOf(intent, mode, app) : [];
      }
      default:
        return [];
    }
  },
  async status(reference, app) {
    const session = await stripe("GET", `/v1/checkout/sessions/${encodeURIComponent(reference)}`);
    if (session.payment_status === "paid") {
      const { amount_total: total, currency, livemode } = session;
      const amount = typeof total === "number" ? fromStripe(total, String(currency)) : undefined;
      const mode = livemode === true ? "live" : livemode === false ? "test" : undefined;
      return askedPaid(session, app, amount, currency, mode);
    }
    if (session.status === "open") return "open";
    // Complete but not yet paid: a method that settles later.
    return session.status === "complete" ? "processing" : "closed";
  },
  async close(reference) {
    await stripe("POST", `/v1/checkout/sessions/${encodeURIComponent(reference)}/expire`);
  },
  async refund({ reference, amount, currency, idempotencyKey }) {
    const session = await stripe("GET", `/v1/checkout/sessions/${encodeURIComponent(reference)}`);
    const intent = idIn(session.payment_intent);
    if (!intent) throw new ProviderRefused("the payment has no charge to refund");
    // One made by an earlier try (its answer lost): the same refund, never a second.
    const listed = await stripe(
      "GET",
      `/v1/refunds?payment_intent=${encodeURIComponent(intent)}&limit=100`,
    );
    const earlier = ((listed.data as Record<string, unknown>[]) ?? []).find(
      (r) => (r.metadata as Record<string, string> | undefined)?.key === idempotencyKey,
    );
    const made =
      earlier ??
      (await stripe(
        "POST",
        "/v1/refunds",
        {
          payment_intent: intent,
          amount: stripeMinor(amount, currency),
          metadata: { key: idempotencyKey },
        },
        idempotencyKey,
      ));
    if (made.status === "failed" || made.status === "canceled")
      throw new ProviderRefused(String(made.failure_reason ?? made.status));
    return { reference: String(made.id), done: made.status === "succeeded" };
  },
};

/** A Stripe payment intent's refunds as events: done ones and refused ones, each once. */
async function refundsOf(
  intent: string,
  mode: "test" | "live",
  app: string,
): Promise<PaymentEvent[]> {
  const found = await stripe("GET", `/v1/payment_intents/${encodeURIComponent(intent)}`);
  const metadata = (found.metadata ?? {}) as Record<string, string>;
  const payment = idOf(metadata.payment);
  if (metadata.app !== app || !Number.isInteger(payment)) return [];
  const currency = String(found.currency);
  const listed = await stripe(
    "GET",
    `/v1/refunds?payment_intent=${encodeURIComponent(intent)}&limit=100`,
  );
  return ((listed.data as Record<string, unknown>[]) ?? []).flatMap((r): PaymentEvent[] => {
    const status = String(r.status);
    if (status !== "succeeded" && status !== "failed" && status !== "canceled") return [];
    return [
      {
        id: `${r.id}:${status}`,
        payment,
        kind: status === "succeeded" ? "refunded" : "refund-refused",
        amount: fromStripe(Number(r.amount), currency),
        refund: String(r.id),
        mode,
        ...(status !== "succeeded" ? { reason: String(r.failure_reason ?? status) } : {}),
      },
    ];
  });
}

const mollieKey = () => process.env.PAYMENTS_SECRET_KEY ?? "";

async function mollie(
  method: "GET" | "POST" | "DELETE",
  path: string,
  values?: Record<string, unknown>,
  idempotencyKey?: string,
) {
  return call(`https://api.mollie.com/v2${path}`, {
    method,
    headers: { Authorization: `Bearer ${mollieKey()}`, "Content-Type": "application/json" },
    ...(values ? { body: JSON.stringify(values) } : {}),
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });
}

/**
 * Mollie: a payment with the Payment's id in its metadata. Its calls carry only the payment's id
 * (tr_…), unsigned, so the payment and its refunds are asked of Mollie with the app's key: the
 * answer, not the call, is what the app acts on (§4.3). Mollie keeps an idempotency key an hour, so
 * a refund asked again looks for the one an earlier try made before asking anew.
 */
export const mollieProvider: Provider = {
  name: "mollie",
  mode: () => (mollieKey().startsWith("live_") ? "live" : "test"),
  ready: () => /^(test|live)_/.test(mollieKey()) && appAddress().startsWith("https:"),
  async createCheckout({ payment, app, amount, currency, description, back, idempotencyKey }) {
    const made = await mollie(
      "POST",
      "/payments",
      {
        amount: mollieAmount(amount, currency),
        description: description.slice(0, 255) || "Payment",
        redirectUrl: back,
        cancelUrl: back,
        webhookUrl: `${appAddress()}/incoming/payments-mollie`,
        metadata: { payment, app },
      },
      idempotencyKey,
    );
    const links = made._links as { checkout?: { href?: string } } | undefined;
    if (!links?.checkout?.href) throw new Error("Mollie gave no checkout page");
    return { reference: String(made.id), url: links.checkout.href };
  },
  async verifyEvent(_request, body, app) {
    const id = new URLSearchParams(body).get("id") ?? "";
    // Only a payment's id; anything else is not the app's (answered 200, as Mollie asks).
    if (!/^tr_[A-Za-z0-9]+$/.test(id)) return [];
    let found: Record<string, unknown>;
    try {
      found = await mollie("GET", `/payments/${id}?embed=refunds,chargebacks`);
    } catch (error) {
      // Not a payment of this account: nothing to act on. A refused key is an error (Mollie calls again).
      if (error instanceof ProviderRefused && error.status === 404) return [];
      throw error;
    }
    const metadata = (found.metadata ?? {}) as Record<string, unknown>;
    const payment = idOf(metadata.payment);
    if (metadata.app !== app || !Number.isInteger(payment)) return [];
    const mode = found.mode === "live" ? "live" : "test";
    const status = String(found.status);
    const events: PaymentEvent[] = [];
    if (status === "paid")
      events.push({
        id: `${id}:paid`,
        payment,
        reference: id,
        kind: "paid",
        amount: fromMollie(found.amount as { value: string; currency: string }),
        currency: String((found.amount as { currency: string }).currency),
        mode,
      });
    if (status === "failed" || status === "canceled" || status === "expired")
      events.push({
        id: `${id}:${status}`,
        payment,
        reference: id,
        kind: "failed",
        mode,
        reason:
          status === "expired"
            ? "not paid in time"
            : status === "canceled"
              ? "cancelled"
              : "declined",
      });
    const refunds =
      (found._embedded as { refunds?: Record<string, unknown>[] } | undefined)?.refunds ?? [];
    for (const r of refunds) {
      const state = String(r.status);
      if (state !== "refunded" && state !== "failed" && state !== "canceled") continue;
      events.push({
        id: `${r.id}:${state}`,
        payment,
        reference: id,
        kind: state === "refunded" ? "refunded" : "refund-refused",
        amount: fromMollie(r.amount as { value: string; currency: string }),
        refund: String(r.id),
        mode,
        ...(state !== "refunded" ? { reason: state } : {}),
      });
    }
    // A chargeback (the payer's bank reversed it): noted once per chargeback.
    const chargebacks =
      (found._embedded as { chargebacks?: Record<string, unknown>[] } | undefined)?.chargebacks ??
      [];
    for (const c of chargebacks)
      events.push({
        id: `${c.id}:chargeback`,
        payment,
        reference: id,
        kind: "disputed",
        mode,
        ...((c.reason as { description?: string } | undefined)?.description
          ? { reason: String((c.reason as { description: string }).description) }
          : {}),
      });
    return events;
  },
  async status(reference, app) {
    const found = await mollie("GET", `/payments/${encodeURIComponent(reference)}`);
    const status = String(found.status);
    if (status === "paid") {
      const amount = found.amount as { value: string; currency: string } | undefined;
      const mode = found.mode === "live" || found.mode === "test" ? found.mode : undefined;
      return askedPaid(found, app, fromMollie(amount), amount?.currency, mode);
    }
    if (status === "pending" || status === "authorized") return "processing";
    return status === "open" ? "open" : "closed";
  },
  async close(reference) {
    await mollie("DELETE", `/payments/${encodeURIComponent(reference)}`);
  },
  async refund({ reference, amount, currency, idempotencyKey }) {
    // One made by an earlier try (its answer lost, and Mollie's key kept an hour only): that one.
    const listed = await mollie(
      "GET",
      `/payments/${encodeURIComponent(reference)}/refunds?limit=250`,
    );
    const earlier = (
      (listed._embedded as { refunds?: Record<string, unknown>[] } | undefined)?.refunds ?? []
    ).find((r) => (r.metadata as Record<string, unknown> | null)?.key === idempotencyKey);
    const made =
      earlier ??
      (await mollie(
        "POST",
        `/payments/${encodeURIComponent(reference)}/refunds`,
        { amount: mollieAmount(amount, currency), metadata: { key: idempotencyKey } },
        idempotencyKey,
      ));
    if (made.status === "failed" || made.status === "canceled")
      throw new ProviderRefused(String(made.status));
    return { reference: String(made.id), done: made.status === "refunded" };
  },
};
