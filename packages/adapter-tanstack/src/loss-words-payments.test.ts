// What is said when money does not go as asked (T5701): the kit's payments are run as they are,
// with Stripe's answers stood in for, and the page a payer comes back to is drawn from what they left.
// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and strips the types of generated code
import { stripTypeScriptTypes } from "node:module";
import { type AuthIR, validateAuth, validateSpec } from "@smithable/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

/** What the database answers, read by read, and what was written to it. */
const m = vi.hoisted(() => ({ answers: [] as unknown[], written: [] as object[] }));
vi.mock("#/db", () => {
  const db: unknown = new Proxy(() => {}, {
    get: (_, key) => {
      if (key === "transaction") return (run: (tx: unknown) => unknown) => run(db);
      if (key === "get" || key === "all") return () => m.answers.shift();
      if (key === "run") return () => ({ changes: 1 });
      if (key === "set")
        return (values: object) => {
          m.written.push(values);
          return db;
        };
      return db;
    },
    apply: () => db,
  });
  return { db };
});
vi.mock("#/db/schema", () => ({ appKeys: {}, incomingSeen: {}, paymentRefunds: {}, payments: {} }));
vi.mock("drizzle-orm", () => {
  const none = () => undefined;
  const names = "and count desc eq gt inArray isNull like lt notInArray or".split(" ");
  return Object.fromEntries(names.map((name) => [name, none]));
});
vi.mock("#/generated/app", () => ({ app: { name: "Paying", currency: "EUR" } }));
vi.mock("#/generated/payments.server", () => ({
  PAYMENT_ENTRIES: { fee: { model: "Fee", paid: () => true } },
  PAYMENTS_PROVIDER: "stripe",
}));
vi.mock("@tanstack/react-start/server", () => ({ getCookie: () => "", setCookie: () => {} }));
vi.mock("../templates/src/kit/audit.server.ts", () => ({ audit: () => {} }));
vi.mock("../templates/src/kit/log.server.ts", () => ({
  log: { info: () => {}, warn: () => {}, error: () => {} },
}));
vi.mock("react", () => ({
  useState: (initial: unknown) => [initial, () => {}],
  useRef: (current: unknown) => ({ current }),
  useEffect: () => {},
}));
const element = (type: unknown, props: object) => ({ type, props });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("lucide-react", () => ({ CircleCheck: "i", CircleX: "i", Clock: "i" }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));

const [paymentsPath, pagePath] = ["payments.server.ts", "PaymentBack.tsx"].map(
  (name) => `../templates/src/kit/${name}`,
) as [string, string];
const kit = (await import(paymentsPath)) as {
  refund(id: number, by: object): Promise<void>;
  applyEvent(event: object, from: object): string;
  paymentState(id: number): object;
};

const payment = {
  id: 1,
  entry: "fee",
  record: 7,
  amount: 2500,
  currency: "EUR",
  provider: "stripe",
  providerMode: "test",
  createdAt: new Date("2026-03-02T10:00:00Z"),
};

beforeEach(() => {
  m.answers.length = 0;
  m.written.length = 0;
  vi.stubEnv("PAYMENTS_SECRET_KEY", "sk_test_none");
  vi.stubEnv("PAYMENTS_WEBHOOK_SECRET", "none");
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test.each([
  [
    "refused",
    () => Promise.resolve(new Response('{"error":{"message":"No."}}', { status: 400 })),
    "The payment provider refused the refund. Try again later, or refund at the provider.",
  ],
  [
    "not answered",
    () => Promise.reject(new TypeError("fetch failed")),
    "The payment provider has not answered yet. The refund is asked again by itself.",
  ],
])("a refund the provider has %s says what comes of it", async (_, answer, said) => {
  vi.stubGlobal("fetch", answer);
  // The Payment, nothing refunded so far, the new refund line and the app's own id.
  m.answers.push({ ...payment, status: "paid", reference: "cs_1" }, [], { id: 5 }, { value: "x" });
  await expect(kit.refund(1, { id: "u1", role: "admin" })).rejects.toThrow(new Error(said));
  expect(m.answers).toEqual([]);
});

test("a payer whose payment was not the amount asked reads that nothing was ordered", async () => {
  const pending = { ...payment, status: "pending" };
  m.answers.push(pending);
  const paid = {
    id: "evt_1",
    payment: 1,
    kind: "paid",
    amount: 100,
    currency: "EUR",
    mode: "test",
  };
  expect(kit.applyEvent(paid, { name: "stripe" })).toBe("done");

  // The generated function the return page loads, on the Payment as the event left it.
  m.answers.push(Object.assign({}, pending, ...m.written));
  const read = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Paying, currency: EUR }
models:
  Fee: { fields: { name: string!, amount: { type: money!, min: 1, max: 10000 } } }
payments:
  fee: { on: Fee, when: created, amount: amount }
pages: { fees: { crud: Fee } }
`,
  });
  const signedOut = { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" };
  const auth = read.ir && (validateAuth(signedOut, read.ir).auth as AuthIR);
  const functions = read.ir
    ? generateApp(read.ir, {
        smithableVersion: "0.0.0",
        auth: auth as AuthIR,
        paymentProvider: "stripe",
      }).find((f) => f.path === "src/generated/payments.ts")?.content
    : undefined;
  const code =
    /\nasync function bound[\s\S]*?\nexport const paymentBack = [\s\S]*?\n {2}\}\);\n/.exec(
      functions ?? "",
    )?.[0];
  if (!code) throw new Error("no paymentBack");
  const createServerFn = () => ({
    validator: () => ({ handler: (run: unknown) => run }),
  });
  const paymentBack = new Function(
    "createServerFn",
    "id",
    "load",
    `${stripTypeScriptTypes(code)
      .replace(/^export /gm, "")
      .replace("await import(", "await load(")}
return paymentBack;`,
  )(createServerFn, null, () => ({ ...kit, boundBrowser: () => true })) as (at: {
    data: number;
  }) => Promise<object>;

  const { PaymentBack } = (await import(pagePath)) as {
    PaymentBack: (props: object) => unknown;
  };
  const drawn = PaymentBack({ payment: await paymentBack({ data: 1 }) });
  expect(JSON.stringify(drawn)).toContain(
    "The payment came, but not as asked, so nothing was ordered. It will be refunded.",
  );
});
