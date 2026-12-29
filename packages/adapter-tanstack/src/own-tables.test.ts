import { emptyContent, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { tableClash } from "./schema.js";

/** What generating an app says of these models beside its Order: the refusal, or undefined. */
function refusal(models: string[], { order = "", rest = "" } = {}): string | undefined {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop, currency: EUR }
models:
  Order: { ${order || "fields: { name: string!, dueAt: datetime }"} }
${models.map((m) => `  ${m}: { fields: { title: string!, order: Order } }\n`).join("")}pages:
  orders: { crud: Order }
${rest}`,
  });
  const { auth } = ir
    ? validateAuth(
        {
          path: "smithable.auth.yml",
          text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n",
        },
        ir,
      )
    : {};
  if (!ir || !auth) throw new Error(JSON.stringify(diagnostics));
  try {
    generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  } catch (error) {
    return (error as Error).message;
  }
}

test.each([
  [
    "FileReview",
    "fileReviews",
    { order: "review: [photo], fields: { name: string!, photo: picture }" },
  ],
  ["Upload", "uploads", { order: "fields: { name: string!, photo: picture }" }],
  [
    "Sequence",
    "sequences",
    { order: "fields: { name: string!, number: { type: int!, sequence: true } }" },
  ],
  ["TimerRun", "timerRuns", { rest: "timers:\n  remind: { on: Order, at: dueAt }\n" }],
  [
    "AppKey",
    "appKeys",
    { rest: "outgoing:\n  placed: { when: Order created, to: push, recipient: owner }\n" },
  ],
])("a model %s is refused where the app has a table %s, and only there", (name, table, where) => {
  expect(refusal([name], where)).toBe(
    `The model ${name} would make the table ${table}, which the app itself uses: give the model another name.`,
  );
  expect(refusal([name])).toBeUndefined();
  expect(refusal([], where)).toBeUndefined();
});

test("a model named as what the schema imports is refused, and two models with one table", () => {
  expect(refusal(["Relation"])).toBe(
    "The model Relation would make the table relations, which the app itself uses: give the model another name.",
  );
  expect(refusal(["Box", "Boxe"])).toBe(
    "The models Box and Boxe would both make the table boxes: give one another name.",
  );
});

test("an app that takes payments may have a model named Paid", () => {
  const rest = `payments:
  orderPaid: { on: Order, amount: total, when: { state: open }, paid: { set: { state: paid } } }
`;
  const order = "fields: { name: string!, total: money!, state: open | paid }";
  expect(refusal(["Paid"], { order, rest })).toBeUndefined();
});

test("a table with the name of another in the database alone is a clash too", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Order: { fields: { name: string! } }\npages:\n  orders: { crud: Order }\n",
  });
  const table = (name: string) => `export const ${name} = sqliteTable(\n  "orders", {});\n`;
  expect(tableClash(table("orders"), ir?.models ?? [])).toBeUndefined();
  expect(tableClash(table("orders") + table("placed"), ir?.models ?? [])).toContain(
    "The model Order would make the table orders",
  );
});
