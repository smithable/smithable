import { expect, test } from "vitest";
import { validateAuth } from "./auth.js";
import type { SpecIR } from "./ir.js";
import { validateSpec } from "./spec.js";

// The addresses an app has only with a part in use (T5355): a page there is refused, since one of
// the two would not answer; without the part the address is the page's.
const spec = (pages: string, rest = "") => `smithable: 0.1
app: { name: Yard, currency: EUR }
models:
  Order:
    fields: { number: string!, status: open | done, total: money, paid: bool }
pages:
${pages}
${rest}`;
const read = (text: string) => validateSpec({ path: "smithable.yml", text });
const refused = (text: string) =>
  read(text)
    .diagnostics.filter((d) => d.code === "reserved-route")
    .map((d) => d.message);

const pays = `payments:
  orderPayment: { on: Order, amount: total, when: created, paid: { set: { paid: true } } }
`;
const calls = "incoming:\n  orders: { custom: true, signed: sha256 }\n";
const page = (route: string) => `  mine: { crud: Order, route: ${route} }`;

test("a page may not stand where a part in use stands, and may without that part", () => {
  for (const [route, part, what] of [
    ["/payments", pays, "the list of payments"],
    ["/payments/fake", pays, "trying out a payment"],
    ["/p", pays, "the payment links in mails"],
    ["/incoming/orders", calls, 'the incoming call "orders"'],
  ] as const) {
    expect(refused(spec(page(route), part))).toEqual([
      `Page "mine" would use the route ${route}, which this app uses itself for ${what}.`,
    ]);
    expect(refused(spec(page(route)))).toEqual([]);
  }
  const document = "  orders: { crud: Order, document: { title: number } }\n";
  expect(refused(spec(document + page("/d")))).toEqual([
    'Page "mine" would use the route /d, which this app uses itself for the documents sent by mail.',
  ]);
  expect(refused(spec(page("/d")))).toEqual([]);
});

test("a page beside those addresses is left alone", () => {
  expect(refused(spec(page("/incoming"), calls))).toEqual([]);
  expect(refused(spec(page("/payments-made"), pays))).toEqual([]);
});

test("the API's tools for assistants need /mcp for themselves", () => {
  const ir = read(spec(page("/mcp"))).ir as SpecIR;
  const codes = (assistants: boolean) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { admin: all, member: { pages: all } }
api: { models: [Order], assistants: ${assistants} }
`,
      },
      ir,
    ).diagnostics.map((d) => [d.code, d.message]);
  expect(codes(true)).toEqual([
    [
      "reserved-route",
      '"assistants" in "api" needs the route /mcp, where AI assistants connect, and page "mine" uses it.',
    ],
  ]);
  expect(codes(false)).toEqual([]);
});
