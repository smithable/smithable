import {
  actionAccess,
  modelAccess,
  type ProjectFiles,
  readAccess,
  roleMay,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { proposeByRule } from "./propose.js";
import { offeredChoosing, settledChoosing } from "./role-choosing.js";

/** The walk's maintenance list, its houses with these fields beside the name. */
const app = (
  house = "address: string, notes: text",
  {
    worker = "pages: [issues], create: [Issue]",
    join = ", selfSignUp: false",
    person = "assignee: User",
    access = "private",
    take = "",
  } = {},
): ProjectFiles => ({
  spec: `smithable: 0.1
app: { name: House Repairs }
models:
  House: { fields: { name: string!${house ? `, ${house}` : ""} } }
  Issue: { fields: { title: string!, house: House!, ${person}, status: open | inProgress | done } }
pages:
  issues: { crud: Issue }
  houses: { crud: House }
  team: { users: manage }
actions:
  reopen: { on: Issue, when: { status: done }, set: { status: open } }
  markDone: { on: Issue, when: { status: [open, inProgress] }, set: { status: done } }
${take}`,
  auth: `smithableAuth: 0.1
signIn: { providers: [email]${join} }
defaultAccess: ${access}
roles:
  admin: all
  foreman: { pages: [issues, houses], create: all, read: all, write: all }
  worker: { ${worker} }
defaultRole: worker
admins: [owner@example.com]
`,
});

/** What a worker may do in an app, on everyone's records. */
function may(files: ProjectFiles) {
  const { ir } = validateSpec({ path: "smithable.yml", text: files.spec });
  const { auth, diagnostics } = validateAuth(
    { path: "smithable.auth.yml", text: files.auth ?? "" },
    ir,
  );
  if (!ir || !auth) throw Error(diagnostics.map((d) => d.message).join(" "));
  const on = (name: string) => ir.models.find((m) => m.name === name) as (typeof ir.models)[number];
  const reads = (name: string) => readAccess(on(name), ir.models, auth).roles.includes("worker");
  const done = ir.actions.find((a) => a.name === "markDone") as (typeof ir.actions)[number];
  return {
    house: reads("House"),
    issue: reads("Issue"),
    adds: roleMay(modelAccess(on("Issue"), auth).create, "worker"),
    finishes: actionAccess(done, auth, ir.models).roles.includes("worker"),
    told: diagnostics.some((d) => d.code === "record-not-to-choose"),
  };
}
const settle = (files: ProjectFiles, answered = false) => {
  const { files: next, assumptions, refused } = settledChoosing(files, answered);
  expect(refused).toBeUndefined();
  return { files: next, assumptions, may: may(next), asks: assumptions.map((a) => a.question) };
};
const press = (files: ProjectFiles, question: string, answer: string) => {
  const result = proposeByRule({ request: `${question} ${answer}`, files });
  if (result?.kind !== "change") throw Error(`no change: ${JSON.stringify(result)}`);
  return may(result.files);
};
const HOUSE =
  "To add an issue, worker chooses a house, and so sees every house whole, with its address and notes. Is that fine?";
const ISSUES = "May worker see every issue and mark it as done?";

test("a draft's role that could never report an issue: nothing personal is opened unasked", () => {
  expect(may(app())).toMatchObject({ adds: true, house: false, told: true });
  const { files, assumptions, may: now } = settle(app());
  expect(now).toEqual({ house: false, issue: false, adds: false, finishes: false, told: false });
  expect(assumptions).toEqual([
    {
      part: "roles",
      question: HOUSE,
      chosen: "Not until you say so: worker cannot add an issue yet.",
      options: ["Yes, worker sees them and may add an issue"],
    },
    {
      part: "roles",
      question: ISSUES,
      chosen: "No: an issue that is only assigned to them is not in their list.",
      options: ["Yes, all of them"],
    },
  ]);
  // Each yes gives what it says, and nothing of the other's.
  expect(press(files, HOUSE, assumptions[0]?.options[0] ?? "")).toEqual({
    house: true,
    issue: false,
    adds: true,
    finishes: false,
    told: false,
  });
  expect(press(files, ISSUES, "Yes, all of them")).toMatchObject({
    house: false,
    issue: true,
    finishes: true,
  });
});

test("only the words of the yes do: another answer, or another role's name, is no yes", () => {
  const { files } = settle(app());
  for (const said of [`${HOUSE} No`, HOUSE, `${ISSUES} Yes`, ISSUES.replace("worker", "foreman")])
    expect(proposeByRule({ request: said, files })?.kind ?? "none").not.toBe("change");
});

test("a record with a name, choices, numbers and days is opened without a question", () => {
  const plain = settle(app("floors: int, kind: flat | villa, built: date"));
  expect(plain.may).toMatchObject({ house: true, adds: true, issue: false, told: false });
  expect(plain.asks).toEqual([ISSUES]);
  // Who adds them already and sees none of the others' is told so.
  expect(plain.assumptions[0]?.chosen).toBe(
    "Only those they added: an issue that is only assigned to them is not in their list.",
  );
  expect(settle(app("")).may).toMatchObject({ house: true, adds: true });
});

test.each([
  "mail: email",
  "tel: phone",
  "rent: money",
  "keeper: User",
  "notes: text",
  // An address has no type of its own: any short text may be one, whatever it is called.
  "where: string",
  "plan: file",
])("one with %s beside its name is asked about", (field) => {
  const { may: now, asks } = settle(app(field));
  expect(now).toMatchObject({ house: false, adds: false });
  expect(asks[0]).toContain("Is that fine?");
});

test("a person who said who sees what gets no reading added, and is not asked that again", () => {
  const said = settle(app("floors: int"), true);
  expect(said.may).toMatchObject({ house: false, adds: false });
  expect(said.asks).toEqual([
    "To add an issue, worker chooses a house, and so sees every house whole, with its floors. Is that fine?",
  ]);
});

test("where anyone signs up as the role it is always asked, and never to see everyone's", () => {
  const { may: now, assumptions } = settle(app("floors: int", { join: "" }));
  expect(now).toMatchObject({ house: false, adds: false });
  expect(assumptions.map((a) => a.options)).toEqual([
    ["Yes, worker sees them and may add an issue. Anyone who signs up is worker"],
  ]);
});

test("nothing is asked where the work can be done, or nobody is assigned", () => {
  const sees = { worker: "pages: [issues], create: [Issue], read: [Issue, House]" };
  for (const fine of [app(undefined, sees), app(undefined, { access: "shared" })])
    expect(settle(fine)).toMatchObject({ files: fine, assumptions: [] });
  // No person on the issue, or one an action fills with who pressed it.
  expect(settle(app("", { person: "due: date" })).asks).toEqual([]);
  const approves = "  approve: { on: Issue, set: { approver: ME() } }\n";
  expect(settle(app("", { person: "approver: User", take: approves })).asks).toEqual([]);
  const takes = "  take: { on: Issue, when: { assignee: none }, set: { assignee: ME() } }\n";
  expect(settle(app("", { take: takes })).asks).toEqual([ISSUES]);
  // Taken on, a stage before the last: as the real models draft it. Put there at the last, it is who did it.
  const mine = (stage: string) =>
    `  take: { on: Issue, when: { status: open }, set: { status: ${stage}, assignee: ME() } }\n`;
  expect(settle(app("", { take: mine("inProgress") })).asks).toEqual([ISSUES]);
  expect(settle(app("", { take: mine("done") })).asks).toEqual([]);
});

test("records that belong to an issue come along with it, and the question names them", () => {
  const files = app("", { person: "reporter: User, assignee: User" });
  const spec = files.spec
    .replace("Issue: { fields", "Issue: { ownedBy: reporter, fields")
    .replace(
      "pages:",
      "  Note: { ownedBy: issue, fields: { said: text!, issue: Issue! } }\npages:",
    );
  expect(settle({ ...files, spec }).asks).toEqual([
    "May worker see every issue, with every note of it, and mark it as done?",
  ]);
});

test("the question names all that the yes opens, and a button that does more is not offered", () => {
  const asks = (files: ProjectFiles) => settle(files).asks;
  const plain = app("");
  const done = (set: string, more = "") => ({
    ...plain,
    spec: plain.spec
      .replace("set: { status: done }", `set: { status: done${set} }${more}`)
      .replace("status: open |", "payment: no | approved, doneAt: datetime, status: open |")
      .replace("pages:", "  Bill: { fields: { title: string!, issue: Issue } }\npages:"),
  });
  expect(asks(done(", doneAt: NOW()"))).toEqual([
    "May worker see every issue and mark it as done (sets its status to done and sets its done at to the time)?",
  ]);
  const only = ["May worker see every issue?"];
  expect(asks(done(", payment: approved"))).toEqual(only);
  // Two choices: which one is brought to its end is said.
  expect(asks(done(""))).toEqual([
    "May worker see every issue and mark it as done (sets its status to done)?",
  ]);
  expect(asks(done("", ", add: { Bill: { title: Repair } }"))).toEqual(only);
  // What the role holds already, and can use on everyone's once it sees them.
  const worker = "pages: [issues], create: [Issue], actions: [reopen]";
  expect(asks(app("", { worker }))).toEqual([
    'May worker see every issue, use "Reopen" on it (sets its status to open) and mark it as done?',
  ]);
  expect(asks(app("", { worker: "pages: [issues], create: [Issue], write: [House]" }))).toContain(
    "To add an issue, worker chooses a house, and so sees every house whole, and may change it. Is that fine?",
  );
});

test("a name that is a long text is shown too, so the question names it", () => {
  const files = app("notes: text!");
  const spec = files.spec.replace("House: { fields: { name: string!, ", "House: { fields: { ");
  expect(spec).not.toBe(files.spec);
  expect(settle({ ...files, spec }).asks[0]).toBe(
    "To add an issue, worker chooses a house, and so sees every house whole, with its notes. Is that fine?",
  );
});

test("an adding that is taken away is counted for what needed it, in whatever order they stand", () => {
  // Houses stand before issues, and issues need them: the other way round, and both are found too.
  for (const estateFirst of [true, false]) {
    const files = app("notes: text", { worker: "pages: [issues], create: [Issue, House]" });
    const estate = "  Estate: { fields: { name: string!, notes: text } }\n";
    const needs = files.spec.replace("notes: text }", "notes: text, estate: Estate! }");
    const [, house] = /^( {2}House: .*\n)/m.exec(needs) ?? [];
    const spec = estateFirst
      ? needs.replace("models:\n", `models:\n${estate}`)
      : needs.replace(house as string, "").replace("pages:", `${house}${estate}pages:`);
    const { may: now, asks } = settle({ ...files, spec });
    expect(now).toMatchObject({ adds: false, house: false, told: false });
    expect(asks.slice(0, 2)).toEqual([
      "To add a house, worker chooses an estate, and so sees every estate whole, with its notes. Is that fine?",
      "To add an issue, worker chooses a house, and so sees every house whole, with its notes and estate. Is that fine?",
    ]);
  }
});

test("records that are open to all only in part are still asked about", () => {
  const files = app("");
  const auth = `${files.auth}public: { pages: [issues], read: [House, Issue: { where: { status: done } }] }\n`;
  const { asks, assumptions } = settle({ ...files, auth });
  expect(asks).toEqual([ISSUES]);
  expect(assumptions[0]?.chosen).toMatch(/^Only those they added and those open to all: /);
});

test("a yes that two kinds of record fit is not guessed at", () => {
  const files = settle(app()).files;
  const spec = files.spec.replace(
    "pages:",
    "  Fault: { fields: { title: string!, house: House! } }\npages:",
  );
  const said = {
    ...files,
    spec,
    content: "smithableContent: 0.1\nmodels: { Fault: { label: Issue } }\n",
  };
  const request = `${HOUSE} Yes, worker sees them and may add an issue`;
  expect(offeredChoosing(files, request)).toHaveLength(2);
  expect(offeredChoosing(said, request)).toBeUndefined();
});

test("what a held button sets, asks for or adds is said", () => {
  const files = app("", { worker: "pages: [issues], create: [Issue], actions: [reopen]" });
  const spec = files.spec
    .replace(
      "set: { status: open } }",
      "set: { status: open, due: TODAY(), why: , reopener: ME() }, add: { Bill: { title: Repair } } }",
    )
    .replace("status: open |", "due: date, why: string, reopener: User, status: open |")
    .replace("pages:", "  Bill: { fields: { title: string!, issue: Issue } }\npages:");
  const auth = files.auth?.replace("create: [Issue]", "create: [Issue, Bill]") ?? "";
  expect(settle({ ...files, spec, auth }).asks).toEqual([
    'May worker see every issue, use "Reopen" on it (sets its status to open, sets its due to the time, asks for its why, puts who pressed it as its reopener and adds a bill with title “Repair”), add a bill to it and mark it as done?',
  ]);
});

test("a yes that would open more than three things opens the seeing alone", () => {
  const worker = "pages: [issues], create: [Issue], write: [Issue], delete: [Issue]";
  const { files, asks } = settle(app("", { worker }));
  expect(asks).toEqual(["May worker see every issue and only see it?"]);
  expect(press(files, asks[0] as string, "Yes, all of them")).toMatchObject({
    issue: true,
    finishes: false,
  });
  const auth = (offeredChoosing(files, `${asks[0]} Yes, all of them`) ?? []).map(
    ({ args }) => args,
  );
  expect(auth).toEqual([
    { role: "worker", what: "read", names: ["House", "Issue"] },
    { role: "worker", what: "write", names: [] },
    { role: "worker", what: "delete", names: [] },
  ]);
});

test("what the role may do to records that come along is said, and taken where it is too much", () => {
  const files = app("", {
    person: "reporter: User, assignee: User",
    worker: "pages: [issues], create: [Issue], write: [Note], delete: [Note]",
  });
  const spec = files.spec
    .replace("Issue: { fields", "Issue: { ownedBy: reporter, fields")
    .replace(
      "pages:",
      "  Note: { ownedBy: issue, fields: { said: text!, issue: Issue! } }\npages:",
    );
  expect(settle({ ...files, spec }).asks).toEqual([
    "May worker see every issue, with every note of it, and change every note of it, delete every note of it and mark it as done?",
  ]);
  const auth = files.auth?.replace("delete: [Note]", "delete: [Note], actions: [reopen]") ?? "";
  const { files: made, asks } = settle({ ...files, spec, auth });
  const only = "May worker see every issue, with every note of it, and only see it?";
  expect(asks).toEqual([only]);
  expect(offeredChoosing(made, `${only} Yes, all of them`)?.map(({ args }) => args)).toEqual([
    { role: "worker", what: "read", names: ["House", "Issue"] },
    { role: "worker", what: "write", names: [] },
    { role: "worker", what: "delete", names: [] },
    { role: "worker", what: "actions", names: [] },
  ]);
});

test("a button that copies a record is more than a question says: only the seeing is offered", () => {
  const files = app("", {
    worker: "pages: [issues], create: [Issue], actions: [again]",
    take: "  again: { on: Issue, copy: { status: open } }\n",
  });
  expect(settle(files).asks).toEqual(["May worker see every issue and only see it?"]);
});

test("each question can be answered, in any order, whatever the other yes opened", () => {
  const files = app("address: string", { worker: "pages: [issues], create: [Issue, Check]" });
  const spec = files.spec.replace(
    "pages:",
    "  Check: { fields: { title: string!, house: House! } }\npages:",
  );
  const { files: made, assumptions } = settle({ ...files, spec });
  const requests = assumptions
    .filter(({ question }) => question.startsWith("To add"))
    .map((a) => `${a.question} ${a.options[0]}`);
  expect(requests).toHaveLength(2);
  for (const order of [requests, [...requests].reverse()]) {
    let now = made;
    for (const request of order) {
      const result = proposeByRule({ request, files: now });
      if (result?.kind !== "change") throw Error(`no change: ${request}`);
      now = result.files;
    }
    expect(now.auth).toMatch(/create: \[(Issue, Check|Check, Issue)\]/);
    expect(may(now)).toMatchObject({ adds: true, house: true, told: false });
  }
});

test("a question is about the app as it ended, not as it was on the way", () => {
  // An issue needs a house and an estate, a check a house alone, which is opened for it unasked.
  const files = app("", { worker: "pages: [issues], create: [Issue, Check]" });
  const spec = files.spec
    .replace("house: House!,", "house: House!, estate: Estate!,")
    .replace(
      "pages:",
      "  Estate: { fields: { name: string!, notes: text } }\n  Check: { fields: { title: string!, house: House! } }\npages:",
    );
  const { files: made, assumptions } = settle({ ...files, spec });
  const [first] = assumptions;
  expect(first?.question).toBe(
    "To add an issue, worker chooses an estate, and so sees every estate whole, with its notes. Is that fine?",
  );
  expect(press(made, first?.question ?? "", first?.options[0] ?? "")).toMatchObject({
    adds: true,
    told: false,
  });
});

test("adding to everyone's records, and a button that is code, are not opened without a word", () => {
  const files = app("", { worker: "pages: [issues], create: [Issue, Remark], actions: [send]" });
  const spec = files.spec.replace(
    "pages:",
    "  Remark: { fields: { said: string!, issue: Issue } }\npages:",
  );
  const may = "May worker see every issue, add a remark to it and mark it as done?";
  expect(
    settle({ ...files, spec, auth: files.auth?.replace(", actions: [send]", "") }).asks,
  ).toEqual([may]);
  const coded = `${spec}  send: { custom: true, input: { issue: Issue! } }\n`;
  const { files: made, asks } = settle({ ...files, spec: coded });
  const only = "May worker see every issue, only see it and add a remark to it?";
  expect(asks).toEqual([only]);
  expect(offeredChoosing(made, `${only} Yes, all of them`)?.map(({ args }) => args)).toEqual([
    { role: "worker", what: "read", names: ["House", "Issue"] },
    { role: "worker", what: "actions", names: [] },
  ]);
});
