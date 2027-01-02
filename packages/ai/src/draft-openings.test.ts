import {
  applyOperation,
  applyOperations,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { expect, test } from "vitest";
import { checkSpecFiles, draftProject, type SpecFiles, toProject } from "./draft.js";
import { closesSomeDays } from "./draft-openings.js";
import { draftProjectByOperations } from "./draft-operations.js";
import { proposeChange } from "./propose.js";
import type { Provider } from "./provider.js";

/** The bakery of T7330, as a new person described it. */
const BAKERY =
  "Hi! I run a small bakery called Kringlan. I want people to order bread, buns and cakes online and come and pick them up in the shop, they pay when they come. We are closed on Sundays and Mondays and I also need to be able to close a day when I'm ill or away.";

const op = (name: string, args: Record<string, unknown>) => ({ op: name, args });
/** Its draft as the model made it: a model of closings, if any, that the order page does not name. */
const bakery = (opening: object | undefined, read: string[]) => [
  op("setApp", { name: "Kringlan", currency: "SEK", timezone: "Europe/Stockholm" }),
  op("addModel", { model: "Product", fields: { name: "string!", price: "money!" } }),
  op("addModel", {
    model: "Order",
    fields: { number: "int!", name: "string!", wanted: "datetime!" },
  }),
  op("setFieldRules", { model: "Order", field: "number", sequence: true }),
  op("addModel", {
    model: "OrderLine",
    fields: { order: "Order!", product: "Product!", quantity: "int! = 1", unitPrice: "money!" },
  }),
  op("addField", { model: "Order", field: "lines", type: "OrderLine[]" }),
  ...(opening
    ? [
        op("addModel", { model: "Opening", fields: opening }),
        op("addPage", { page: "openings", model: "Opening" }),
      ]
    : []),
  op("addPage", { page: "orders", model: "Order" }),
  op("addOrderPage", { page: "order", from: "Product", into: "Order", ask: ["name", "wanted"] }),
  op("setOrder", { page: "order", hours: "tue-sat 07:00-17:00", lead: 60 }),
  op("setPublic", { pages: ["order"], read, create: ["Order"] }),
  op("addUsersPage", {}),
  op("setSignUp", { who: "invited" }),
];

async function drafted(operations: object[], description = BAKERY, assumptions: object[] = []) {
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 0, output: 0 },
    async complete() {
      const text = JSON.stringify({ operations, assumptions });
      operations = [];
      return { text, model: "fake", inputTokens: 1, outputTokens: 1 };
    },
  };
  const draft = await draftProjectByOperations({ description, providers: [provider] });
  if (draft.kind !== "draft") throw new Error(draft.message);
  return draft;
}
/** The same app, with `steps` applied, drafted as whole files (draftProject). */
async function written(files: SpecFiles, ...steps: ReturnType<typeof op>[]) {
  const made: SpecFiles = { ...files };
  for (const { op: name, args } of steps) {
    const result = applyOperation(toProject(made), name, args);
    if (!result.ok) throw new Error("not applied");
    if (result.files.spec) made["smithable.yml"] = result.files.spec;
    if (result.files.auth) made["smithable.auth.yml"] = result.files.auth;
  }
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 0, output: 0 },
    async complete() {
      return { text: JSON.stringify(made), model: "fake", inputTokens: 1, outputTokens: 1 };
    },
  };
  const draft = await draftProject({ description: BAKERY, starter: files, providers: [provider] });
  if (draft.kind !== "draft") throw new Error(draft.message);
  return draft;
}
function read(files: SpecFiles) {
  expect(checkSpecFiles(files)).toEqual([]);
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  if (!ir) throw new Error("no spec");
  const pattern = ir.pages.find((p) => p.id === "order")?.pattern;
  const text = files["smithable.auth.yml"] ?? "";
  return {
    opening: pattern?.kind === "order" ? pattern.opening : undefined,
    models: ir.models.map((m) => m.name),
    visitors: validateAuth({ path: "smithable.auth.yml", text }, ir).auth?.public.read,
  };
}
const parts = { state: "state", from: "from", until: "until", note: "note" };

test("a draft's own closed days are connected to its order page, and visitors do not read them", async () => {
  const { files } = await drafted(
    bakery({ state: "closed | open", from: "datetime!", until: "datetime", note: "text" }, [
      "Product",
      "Opening",
    ]),
  );
  expect(read(files)).toMatchObject({
    opening: { model: "Opening", ...parts },
    visitors: ["Product"],
  });
});

test("days written as dates are fitted: the draft has no records yet", async () => {
  const { files } = await drafted(
    bakery({ state: "closed | open", from: "date!", until: "date!", note: "string" }, ["Product"]),
  );
  expect(read(files).opening).toEqual({ model: "Opening", ...parts });
});

test("a shop that says it closes on some days gets the staff's sign when the draft forgot it", async () => {
  const { files } = await drafted(bakery(undefined, ["Product"]));
  expect(read(files).opening).toEqual({ model: "Opening", ...parts });
  // One that says nothing of it does not.
  const plain = await drafted(
    bakery(undefined, ["Product"]),
    "A bakery where people order bread. We are closed on Sundays and Mondays.",
  );
  expect(read(plain.files)).toMatchObject({ opening: undefined });
  expect(read(plain.files).models).not.toContain("Opening");
});

test("a model of the same shape is not connected on its shape alone", async () => {
  const log = { state: "open | closed", from: "datetime!", until: "datetime", note: "text" };
  const shop =
    "A bakery where people order bread. Staff close private incidents after a few days, in a log of their own.";
  const { files } = await drafted(bakery(log, ["Product"]), shop);
  expect(read(files)).toMatchObject({ opening: undefined, visitors: ["Product"] });
  // One whose field says more than its kind is not rewritten.
  const own = { ...log, from: "date!", note: { type: "string", max: 80 } };
  const kept = await drafted(bakery(own, ["Product"]));
  expect(read(kept.files).opening).toBeUndefined();
  expect(kept.files["smithable.yml"]).toContain("max: 80");
});

test("a shop that closes and keeps a log of the same shape does not get the log on its sign", async () => {
  const fields = { state: "open | closed", from: "datetime!", until: "datetime", note: "text" };
  const { files } = await drafted([
    ...bakery(undefined, ["Product"]),
    op("addModel", { model: "Incident", fields }),
    op("addPage", { page: "incidents", model: "Incident" }),
  ]);
  expect(read(files).opening).toBeUndefined();
  // Beside the staff's own model it changes nothing.
  const both = await drafted([
    ...bakery(fields, ["Product"]),
    op("addModel", { model: "Incident", fields }),
    op("addPage", { page: "incidents", model: "Incident" }),
  ]);
  expect(read(both.files).opening).toEqual({ model: "Opening", ...parts });
});

test("where anyone who signs up could close the shop, no draft is connected, and the person is told", async () => {
  const days = { state: "closed | open", from: "datetime!", until: "datetime", note: "text" };
  const told = [
    {
      part: "pages",
      question: "Do the shop's closed days stop orders?",
      chosen: "Not yet, since anyone who signs up could then close the shop.",
      options: ["Let only staff add closed days, and let those stop orders"],
    },
  ];
  const anyone = op("setSignUp", { who: "anyone" });
  const itself = op("setOrder", { page: "order", opening: "Opening" });
  const notes = (files: SpecFiles) =>
    validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).diagnostics.map(
      (d) => d.code,
    );
  // Connected by rule to the draft's model or to a new one, or by the model itself, whether sign-up
  // was opened before or after.
  for (const steps of [
    [...bakery(days, ["Product"]), anyone],
    [...bakery(undefined, ["Product"]), anyone],
    [...bakery(days, ["Product"]), anyone, itself],
    [...bakery(undefined, ["Product"]), itself, anyone],
  ]) {
    const made = await drafted(steps);
    expect(read(made.files).opening).toBeUndefined();
    expect(made.assumptions).toEqual(told);
    // The way out is there: the offer to connect them.
    expect(notes(made.files)).toContain("opening-unconnected");
    // Its steps made again give the same draft.
    expect(made.operations?.at(-1)).toEqual(op("setOrder", { page: "order", opening: "none" }));
    // Written as files in place of steps.
    const whole = await written(made.files, itself);
    expect(read(whole.files).opening).toBeUndefined();
    expect(whole.assumptions).toEqual(told);
  }
  // The model's own choice that closed days stop orders is not said beside it.
  const chosen = { part: "pages", question: "How do closed days work?", options: [] };
  const claims = await drafted([...bakery(days, ["Product"]), anyone, itself], BAKERY, [
    { ...chosen, chosen: "No orders on closed days." },
  ]);
  expect(claims.assumptions).toEqual(told);
  // Nothing of closed days was asked for or made: nothing is said of them.
  const plain = await drafted([...bakery(undefined, ["Product"]), anyone], "A bakery's orders.");
  expect(plain.assumptions).toBeUndefined();
  // Only staff sign in, or only staff may add them: connected, and nothing to tell.
  const named = ["Product", "Order", "OrderLine"];
  const staffOnly = op("grant", { role: "member", what: "create", names: named });
  for (const steps of [
    bakery(days, ["Product"]),
    [...bakery(days, ["Product"]), itself],
    [...bakery(days, ["Product"]), anyone, staffOnly],
  ]) {
    const staff = await drafted(steps);
    expect(read(staff.files).opening).toEqual({ model: "Opening", ...parts });
    expect(staff.assumptions).toBeUndefined();
    const whole = await written(staff.files);
    expect(read(whole.files).opening).toEqual({ model: "Opening", ...parts });
    expect(whole.assumptions).toBeUndefined();
  }
});

test("closed days visitors could add in the draft are closed to them before they count", async () => {
  const days = { state: "closed | open", from: "datetime!", until: "datetime", note: "text" };
  const { files } = await drafted([
    ...bakery(days, ["Product"]),
    op("setPublic", { create: ["Order", "Opening"] }),
  ]);
  expect(read(files).opening).toEqual({ model: "Opening", ...parts });
  expect(files["smithable.auth.yml"]).not.toMatch(/create:.*Opening/);
});

test("what the draft went with about closed days is kept by the app, or not said", async () => {
  const assumption = {
    part: "pages",
    question: "How do you close a day?",
    chosen:
      "Add a closed period on the Openings page; the order page then stops taking orders for it",
    options: ["Write it on the front page"],
  };
  const plain = "A bakery where people order bread.";
  const made = await drafted(bakery(undefined, ["Product"]), plain, [assumption]);
  expect(read(made.files).opening).toEqual({ model: "Opening", ...parts });
  // Staff write it at the sign: a page of closings is named only where there is one.
  expect(made.assumptions).toBeUndefined();
  const sign = {
    ...assumption,
    chosen: "Close a day above the orders; the order page then stops orders",
  };
  const said = await drafted(bakery(undefined, ["Product"]), plain, [sign]);
  expect(said.assumptions).toMatchObject([{ chosen: sign.chosen }]);
  const days = { state: "closed | open", from: "datetime!", until: "datetime", note: "text" };
  const paged = await drafted(bakery(days, ["Product"]), plain, [assumption]);
  expect(paged.assumptions).toMatchObject([{ chosen: assumption.chosen }]);
  // With no order page no order is stopped, and an app that takes none may still close on some days.
  const records = bakery(undefined, ["Product"]).filter(
    ({ op }) => !/^(addOrderPage|setOrder|setPublic)$/.test(op),
  );
  const visits = {
    ...assumption,
    question: "When can people come?",
    chosen: "Any weekday; the shop closes on some days",
  };
  const worded = [
    "The order page rejects orders on days we are closed",
    "While the bakery is shut, customers cannot place an order",
    "Beställningar tas inte emot när det är stängt",
  ].map((chosen) => ({ ...assumption, chosen }));
  const none = await drafted(records, plain, [assumption, visits, ...worded]);
  expect(none.assumptions).toMatchObject([{ chosen: visits.chosen }]);
  // A model of that name that is something else: nothing can be connected, so nothing is claimed.
  const taken = await drafted(bakery({ title: "string!", applyBy: "date" }, ["Product"]), plain, [
    assumption,
  ]);
  expect(read(taken.files).opening).toBeUndefined();
  expect(taken.assumptions).toBeUndefined();
});

test("asked later, Smith connects the closed days there are, and the person is asked at once", async () => {
  const { files } = await drafted(bakery(undefined, ["Product"]));
  // As the walk of T7330 had it: the choice always set, visitors reading it, and no page going by it.
  const before = applyOperations(toProject(files), [
    op("setOrder", { page: "order", opening: "none" }),
    op("setFieldDefault", { model: "Opening", field: "state", remove: true }),
    op("setPublic", { read: ["Product", "Opening"] }),
  ]);
  if (!before.ok) throw new Error(before.message);
  const ir = validateSpec({ path: "smithable.yml", text: before.files.spec }).ir as SpecIR;
  const request =
    "we are closed on 6 January but people can still order for that day. Make the order page say no on days we are closed";
  const asked: string[] = [];
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 0, output: 0 },
    async complete({ system, user }) {
      asked.push(`${system}\n${user}`);
      const operations = [op("setOrder", { page: "order", opening: "Opening" })];
      const text = JSON.stringify({ kind: "operations", operations, leaves: [] });
      return { text, model: "fake", inputTokens: 1, outputTokens: 1 };
    },
  };
  const index = buildIndex({ ir, generated: {}, custom: [] });
  const result = await proposeChange({
    request,
    files: before.files,
    context: buildContext(index, request),
    providers: [provider],
  });
  // Once: what visitors lose is what the plan is for, so the model is not told to keep it.
  expect(asked).toHaveLength(1);
  expect(asked[0]).toContain("no record or page of closed days stops an order");
  expect(asked[0]).toContain("opening: none, so no record of a closed day stops an order");
  expect(asked[0]).toMatch(/- setOrder \{[^\n]*opening\?:/);
  expect(result).toMatchObject({
    kind: "question",
    question: expect.stringContaining("visitors can no longer read Opening records"),
  });
});

test.each([
  ["I also need to be able to close a day when I'm ill", true],
  ["The bakery closes on some days", true],
  ["Sometimes we shut for holidays.", true],
  ["No orders on closed days, please", true],
  ["I want to stop taking orders when the bread is gone", true],
  ["Vi behöver kunna stänga enstaka dagar", true],
  ["Det är stängt när jag är sjuk", true],
  ["Jag vill kunna pausa beställningarna", true],
  ["We sometimes close the shop for a day", true],
  ["The café is closed when we're on vacation", true],
  ["Staff need to be able to close some days", true],
  ["Vi har öppet mån-fre 11-14 men har stängt vissa dagar, till exempel när vi är sjuka", true],
  ["The order page then stops taking orders for it", true],
  ["The order page rejects orders on days we are closed", true],
  ["Inga beställningar på dagar då butiken är stängd", true],
  // Something else that is closed: its records are not the shop's sign.
  ["Staff close private incidents after a few days", false],
  ["We log incidents that are closed for some days", false],
  ["Tickets are closed on certain dates", false],
  ["We close tickets when the customer is away", false],
  ["A private log of incidents with their closed dates", false],
  ["Ärenden stängs efter några dagar", false],
  ["We are closed on Sundays and Mondays", false],
  ["Vi har stängt på söndagar", false],
  ["Orders close a day before pickup", false],
  ["We are never closed on holidays", false],
  ["A cafe close to the harbour, open every day", false],
])("closed on some days: %s is %s", (text, says) => {
  expect(closesSomeDays(text)).toBe(says);
});
