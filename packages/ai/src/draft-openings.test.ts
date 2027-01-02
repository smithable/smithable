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

/** What the model was told, by the last draft. */
let guided = "";
async function drafted(operations: object[], description = BAKERY, assumptions: object[] = []) {
  const provider: Provider = {
    name: "fake",
    tier: "frontier",
    location: "eu",
    price: { input: 0, output: 0 },
    async complete({ system }) {
      guided = system;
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

const connect = op("setOrder", { page: "order", opening: "Opening" });
const anyone = op("setSignUp", { who: "anyone" });
/** What the member role, which everyone who signs up gets, may do to openings: these alone. */
const member = (...rights: string[]) =>
  ["create", "write", "delete"].map((what) =>
    op("grant", {
      role: "member",
      what,
      names: ["Product", "Order", "OrderLine", ...(rights.includes(what) ? ["Opening"] : [])],
    }),
  );
const fields = {
  state: "open | closed",
  from: "datetime!",
  until: "datetime",
  note: "text",
};
const notes = (files: SpecFiles) =>
  validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).diagnostics.map(
    (d) => d.code,
  );
const told = (why: string, option: string) => [
  {
    part: "pages",
    question: "Do closed days stop orders?",
    chosen: `Closed days do not stop orders on the page Order yet: ${why}.`,
    options: [option],
  },
];
const SHOWN = "their notes are then shown to every customer";
const LOG = "nobody has said that openings are the shop's closed days";
const CONNECT = `Connect openings to the page Order: ${SHOWN}`;

test("the model is told how closed days stop orders, and what it connects is kept", async () => {
  const made = await drafted([...bakery(undefined, ["Product"]), connect]);
  expect(read(made.files)).toMatchObject({
    opening: { model: "Opening", ...parts },
    visitors: ["Product"],
  });
  expect(made.assumptions).toBeUndefined();
  expect(made.operations?.at(-1)).toEqual(connect);
  expect(guided).toContain('setOrder { page: "order", opening: "Opening" }');
});

test("nothing is connected by code, whatever the description says", async () => {
  for (const model of [undefined, fields]) {
    const made = await drafted(bakery(model, ["Product"]));
    expect(read(made.files).opening).toBeUndefined();
    // A person is offered it where there is a model that could be the one.
    expect(made.assumptions).toEqual(model && told(LOG, CONNECT));
    expect(notes(made.files).includes("opening-unconnected")).toBe(model !== undefined);
  }
});

test.each([
  [["create"], "add"],
  [["write"], "change"],
  [["delete"], "delete"],
  [["create", "write", "delete"], "add, change and delete"],
])(
  "where anyone who signs up may %s openings, the page goes by none, and the person is told",
  async (rights, said) => {
    const shop = bakery(undefined, ["Product"]);
    // Sign-up opened after the connection or before it.
    for (const steps of [
      [...shop, connect, ...member(...rights), anyone],
      [...shop, anyone, connect, ...member(...rights)],
    ]) {
      const made = await drafted(steps);
      expect(read(made.files).opening).toBeUndefined();
      expect(made.assumptions).toEqual(
        told(
          `anyone who signs up may ${said} openings, and could then open or close the shop`,
          `Let only staff ${said} openings, then connect them to the page Order: ${SHOWN}`,
        ),
      );
      expect(notes(made.files)).toContain("opening-unconnected");
      // Its steps made again give the same draft.
      expect(made.operations?.at(-1)).toEqual(op("setOrder", { page: "order", opening: "none" }));
    }
    // Open sign-up, and only staff may write them.
    const staff = await drafted([...shop, connect, ...member(), anyone]);
    expect(read(staff.files).opening?.model).toBe("Opening");
    expect(staff.assumptions).toBeUndefined();
  },
);

const incident = op("addModel", { model: "Incident", fields });
const log = op("addModel", { model: "Opening", fields });
const page = op("addPage", { page: "log", model: "Opening" });
test.each([
  ["made by a step of its own", [log, connect]],
  ["with a page", [log, page, connect]],
  ["connected first and then given a page", [connect, page]],
  [
    "changed since",
    [connect, op("renameField", { model: "Opening", from: "note", to: "incident" })],
  ],
  ["renamed to it", [incident, op("renameModel", { from: "Incident", to: "Opening" }), connect]],
])("a log is not connected in a draft: %s", async (_, steps) => {
  const made = await drafted([...bakery(undefined, ["Product"]), ...steps]);
  // Every step but the refused connection was one that could be made.
  const given = steps.filter((s) => s.op !== "setOrder");
  expect(made.operations).toEqual(expect.arrayContaining(given));
  expect(read(made.files).opening).toBeUndefined();
  expect(made.assumptions).toEqual(told(LOG, CONNECT));
});

test("a log put in the place of the model setOrder made is not connected", async () => {
  const steps = [
    connect,
    op("setOrder", { page: "order", opening: "none" }),
    op("renameModel", { from: "Opening", to: "Old" }),
    incident,
    op("renameModel", { from: "Incident", to: "Opening" }),
    op("setOrder", { page: "order", opening: "Opening", lead: 30 }),
  ];
  const made = await drafted([...bakery(undefined, ["Product"]), ...steps]);
  expect(made.operations).toEqual(expect.arrayContaining(steps.filter((s) => s.op !== "setOrder")));
  expect(read(made.files).opening).toBeUndefined();
  // Both are there, and which is which is the person's to say.
  expect(made.assumptions?.[0]?.chosen).toContain("closed days: olds or openings.");
  expect(made.assumptions?.[0]?.options).toHaveLength(2);
});

test("a log of any other name is not connected in a draft either", async () => {
  const made = await drafted([
    ...bakery(undefined, ["Product"]),
    incident,
    op("setOrder", { page: "order", opening: "Incident", lead: 30 }),
  ]);
  expect(read(made.files).opening).toBeUndefined();
  expect(made.assumptions?.[0]?.chosen).toContain("nobody has said that incidents are");
  // The rest of the step is made.
  expect(made.operations?.at(-1)).toEqual(op("setOrder", { page: "order", lead: 30 }));
});

test("a log that is not connected stays as it was: its choice, and who reads it", async () => {
  // Its choice always holds a value, which connecting it would change.
  const shop = bakery(fields, ["Product", "Opening"]);
  const without = await drafted(shop);
  const made = await drafted([...shop, connect]);
  expect(made.assumptions).toEqual(told(LOG, CONNECT));
  expect(made.files).toEqual(without.files);
  expect(read(made.files).visitors).toEqual(["Product", "Opening"]);
});

test("the person is told by what stands in the finished draft, whatever was asked on the way", async () => {
  const shop = [...bakery(undefined, ["Product"]), log, connect];
  const renamed = op("renameModel", { from: "Opening", to: "Incident" });
  const made = await drafted([...shop, renamed]);
  expect(made.assumptions?.[0]?.chosen).toContain("nobody has said that incidents are");
  // Connected, taken off and connected again in the same words.
  const off = op("setOrder", { page: "order", opening: "none" });
  const again = await drafted([...bakery(undefined, ["Product"]), connect, off, connect]);
  expect(read(again.files).opening).toBeUndefined();
  expect(again.assumptions).toEqual(told(LOG, CONNECT));
  // Refused for its hours: there is no model, so nothing to choose.
  const wrong = op("setOrder", { page: "order", opening: "Opening", hours: "whenever" });
  const none = await drafted([...bakery(undefined, ["Product"]), wrong]);
  expect(none.operations).not.toContainEqual(wrong);
  expect(none.assumptions).toBeUndefined();
});

test("two order pages and two logs: each page is told of, and the person says which log", async () => {
  const made = await drafted([
    ...bakery(undefined, ["Product"]),
    op("addOrderPage", { page: "menu", from: "Product", into: "Order", ask: ["name", "wanted"] }),
    log,
    incident,
    op("setPublic", { pages: ["order", "menu"], create: ["Order", "Opening"] }),
    connect,
    op("setOrder", { page: "menu", opening: "Incident" }),
  ]);
  expect(made.files["smithable.yml"]).not.toContain("opening:");
  expect(made.operations).toContainEqual(incident);
  const page = (name: string) => ({
    part: "pages",
    question: "Do closed days stop orders?",
    chosen: `Closed days do not stop orders on the page ${name} yet: visitors may add openings, and could then open or close the shop, and nobody has said which are the shop's closed days: openings or incidents.`,
    options: [
      `Let only staff add openings, look through those already there, then connect them to the page ${name}: ${SHOWN}`,
      `Connect incidents to the page ${name}: ${SHOWN}`,
    ],
  });
  expect(made.assumptions).toHaveLength(2);
  expect(made.assumptions).toEqual(expect.arrayContaining([page("Order"), page("Menu")]));
  // One page with its own, and a log beside it: the other page is told of the log.
  const one = await drafted([
    ...bakery(undefined, ["Product"]),
    op("addOrderPage", { page: "menu", from: "Product", into: "Order", ask: ["name", "wanted"] }),
    connect,
    incident,
  ]);
  expect(read(one.files).opening?.model).toBe("Opening");
  expect(one.assumptions?.map((a) => a.chosen)).toEqual([
    "Closed days do not stop orders on the page Menu yet: nobody has said that incidents are the shop's closed days.",
  ]);
});

test("a name or a word like the model's is no use of it", async () => {
  const shop = bakery(undefined, ["Product"]);
  const made = await drafted([...shop, op("setApp", { name: "Opening" }), connect]);
  expect(made.files["smithable.yml"]).toContain("name: Opening");
  expect(read(made.files).opening?.model).toBe("Opening");
  expect(made.assumptions).toBeUndefined();
  // In a draft written as whole files too.
  const again = await written(made.files);
  expect(read(again.files).opening?.model).toBe("Opening");
});

test("without sign-in, turning it on comes first in the offer", async () => {
  const shop = bakery(fields, ["Product"]).filter((s) => !/^(addUsersPage|setSignUp)$/.test(s.op));
  const { files } = await drafted(shop);
  const auth = "smithableAuth: 0.1\nsignIn: none\n";
  const made = await written({
    "smithable.yml": files["smithable.yml"] ?? "",
    "smithable.auth.yml": auth,
  });
  expect(made.assumptions).toEqual(
    told(
      "nobody signs in to the app, and only staff may open and close the shop",
      `Turn on sign-in, let only staff add, change and delete openings, then connect them to the page Order: ${SHOWN}`,
    ),
  );
});

test("a log that visitors may add to is never offered as it is", async () => {
  const shop = bakery(undefined, ["Product"]);
  const visitors = op("setPublic", { create: ["Order", "Opening"] });
  const so = "openings, and could then open or close the shop";
  const made = await drafted([...shop, log, visitors, connect]);
  expect(made.operations).toContainEqual(visitors);
  expect(made.assumptions).toEqual(
    told(
      `visitors may add ${so}`,
      `Let only staff add openings, look through those already there, then connect them to the page Order: ${SHOWN}`,
    ),
  );
  const both = await drafted([...shop, log, visitors, connect, ...member("write"), anyone]);
  expect(both.assumptions).toEqual(
    told(
      `visitors may add ${so}, and anyone who signs up may change ${so}`,
      `Let only staff add and change openings, look through those already there, then connect them to the page Order: ${SHOWN}`,
    ),
  );
});

test("refused closed days go back to the model, and one that setOrder makes instead is kept", async () => {
  const shop = bakery(undefined, ["Product"]);
  const late = op("setOrder", { page: "order", opening: "Closing" });
  const made = await drafted([...shop, log, connect, late]);
  expect(read(made.files).opening?.model).toBe("Closing");
  expect(made.assumptions).toBeUndefined();
});

test("a log that anyone who signs up may write: the safe offer alone", async () => {
  const made = await drafted([
    ...bakery(fields, ["Product"]),
    connect,
    ...member("create"),
    anyone,
  ]);
  expect(read(made.files).opening).toBeUndefined();
  expect(made.assumptions).toEqual(
    told(
      "anyone who signs up may add openings, and could then open or close the shop",
      `Let only staff add openings, then connect them to the page Order: ${SHOWN}`,
    ),
  );
});

test("a page that was disconnected is not promised by the draft's own choices about pages", async () => {
  const choice = { question: "How do closed days work?", options: [] };
  const own = [
    { ...choice, part: "pages", chosen: "Closed days stop orders by themselves." },
    { ...choice, part: "app", question: "How do people pay?", chosen: "In the shop." },
  ];
  const shop = bakery(undefined, ["Product"]);
  const kept = await drafted([...shop, connect], BAKERY, own);
  expect(kept.assumptions).toEqual(own);
  const made = await drafted([...shop, connect, ...member("create"), anyone], BAKERY, own);
  expect(made.assumptions).toHaveLength(2);
  expect(made.assumptions?.[0]?.chosen).toMatch(
    /^Closed days do not stop orders on the page Order/,
  );
  expect(made.assumptions?.[1]).toEqual(own[1]);
});

test("visitors never come to write what opens and closes the shop, before or after connecting", async () => {
  const visitors = op("setPublic", { create: ["Order", "Opening"] });
  for (const steps of [
    [...bakery(undefined, ["Product"]), connect, visitors],
    [...bakery(fields, ["Product"]), visitors, connect],
  ]) {
    const { files } = await drafted(steps);
    const text = files["smithable.auth.yml"] ?? "";
    const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
    const open = validateAuth({ path: "smithable.auth.yml", text }, ir as SpecIR).auth?.public;
    expect(read(files).opening && open?.create.includes("Opening")).toBeFalsy();
  }
});

test("a draft written as whole files keeps only the connection its starter had", async () => {
  const shop = bakery(undefined, ["Product"]);
  const starter = (await drafted([...shop, connect])).files;
  const without = (await drafted(shop)).files;
  expect(read((await written(starter)).files).opening?.model).toBe("Opening");
  // The model wrote it: there is no step to show whose it is.
  const made = await written(without, connect);
  expect(read(made.files).opening).toBeUndefined();
  expect(made.assumptions).toEqual(told(LOG, CONNECT));
  // The starter's own, used as a log too, or by a page that did not go by it.
  for (const steps of [
    [page],
    [
      op("setOrder", { page: "order", opening: "none" }),
      op("addOrderPage", { page: "menu", from: "Product", into: "Order", ask: ["name", "wanted"] }),
      op("setOrder", { page: "menu", opening: "Opening" }),
    ],
  ]) {
    const other = await written(starter, ...steps);
    expect(other.files["smithable.yml"]).not.toMatch(/opening: Opening/);
    expect(other.assumptions?.[0]?.chosen).toContain(LOG);
  }
  // The starter's own, and sign-up opened to everyone.
  const open = await written(starter, ...member("write"), anyone);
  expect(read(open.files).opening).toBeUndefined();
  expect(open.assumptions?.[0]?.chosen).toContain("anyone who signs up may change openings");
});

test("asked later, Smith connects the closed days there are, and the person is asked at once", async () => {
  const { files } = await drafted([...bakery(undefined, ["Product"]), connect]);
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
