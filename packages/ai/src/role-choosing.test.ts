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

test("the button that goes with the yes brings the record to its end, and does nothing else", () => {
  const plain = app("");
  const done = (set: string) =>
    settle({
      ...plain,
      spec: plain.spec
        .replace("set: { status: done }", `set: { ${set} }`)
        .replace("status: open |", "doneAt: datetime, status: open |"),
    }).asks;
  expect(done("status: done")).toEqual([ISSUES]);
  const only = ["May worker see every issue?"];
  expect(done("status: done, doneAt: NOW()")).toEqual(only);
  expect(done("status: done, title: Ready")).toEqual(only);
  expect(done("status: done, doneAt: ")).toEqual(only);
  // Two choices: which one is brought to its end is said.
  const paid = plain.spec
    .replace("set: { status: done }", "set: { payment: done }")
    .replace("status: open |", "payment: no | done, status: open |");
  expect(settle({ ...plain, spec: paid }).asks).toEqual([
    "May worker see every issue and set its payment to done?",
  ]);
});

test("where a role holds more on records it does not see, nothing is asked and no yes is taken", () => {
  for (const more of ["write: [Issue]", "delete: [Issue]", "actions: [reopen]"])
    expect(settle(app("", { worker: `pages: [issues], create: [Issue], ${more}` })).asks).toEqual(
      [],
    );
  const coded = app("", {
    worker: "pages: [issues], create: [Issue], actions: [send]",
    take: "  send: { custom: true, input: { issue: Issue! } }\n",
  });
  expect(settle(coded).asks).toEqual([]);
  // A house it may change: even a name alone is not opened, and the line says where it is settled.
  const files = app("", { worker: "pages: [issues], create: [Issue], write: [House]" });
  const { may: now, assumptions } = settle(files);
  expect(now).toMatchObject({ house: false, adds: false });
  expect(assumptions[0]).toEqual({
    part: "roles",
    question: "May worker add an issue?",
    chosen:
      "Not yet: it needs a house, which worker may change but does not see. You settle that under Who can.",
    options: [],
  });
  // An app already made: the same words, where the role has got more since.
  const made = settle(app("")).files;
  const auth = made.auth?.replace("create: [Issue]", "create: [Issue], write: [Issue]") ?? "";
  expect(auth).not.toBe(made.auth);
  expect(offeredChoosing(made, `${ISSUES} Yes, all of them`)).toHaveLength(2);
  expect(offeredChoosing({ ...made, auth }, `${ISSUES} Yes, all of them`)).toBeUndefined();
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

test("rights on records that come along count as rights on what is opened", () => {
  const files = app("", {
    person: "reporter: User, assignee: User",
    worker: "pages: [issues], create: [Issue], delete: [Note]",
  });
  const spec = files.spec
    .replace("Issue: { fields", "Issue: { ownedBy: reporter, fields")
    .replace(
      "pages:",
      "  Note: { ownedBy: issue, fields: { said: text!, issue: Issue! } }\npages:",
    );
  expect(settle({ ...files, spec }).asks).toEqual([]);
  const auth = files.auth?.replace("create: [Issue], delete: [Note]", "create: [Issue, Note]");
  expect(settle({ ...files, spec, auth }).asks).toEqual([
    "May worker see every issue, with every note of it, and add a note to any issue and mark it as done?",
  ]);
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

test("what the role may add to everyone's records is said, one that waits for its own yes included", () => {
  const files = app("address: string", { worker: "pages: [issues], create: [Issue, Remark]" });
  const spec = (remark: string) =>
    files.spec.replace(
      "pages:",
      `  Remark: { fields: { said: string!, house: House, issue: Issue${remark} } }\n  Estate: { fields: { name: string!, notes: text } }\npages:`,
    );
  const house =
    "To add an issue, worker chooses a house, and so sees every house whole, with its address, and may add a remark to any house. Is that fine?";
  const issue = "May worker see every issue, add a remark to any issue and mark it as done?";
  expect(settle({ ...files, spec: spec("") }).asks).toEqual([house, issue]);
  const { files: made, assumptions } = settle({ ...files, spec: spec(", estate: Estate!") });
  const remark =
    "To add a remark, worker chooses an estate, and so sees every estate whole, with its notes. Is that fine?";
  expect(assumptions.map((a) => a.question)).toEqual([house, remark, issue]);
  // Its own yes first: the other two still fit.
  let now = made;
  for (const at of [1, 0, 2]) {
    const request = `${assumptions[at]?.question} ${assumptions[at]?.options[0]}`;
    const result = proposeByRule({ request, files: now });
    if (result?.kind !== "change") throw Error(`no change: ${request}`);
    now = result.files;
  }
  expect(may(now)).toMatchObject({ adds: true, house: true, issue: true, finishes: true });
  // And a question that named no remark is not taken where the role may add one now.
  const plain = { ...settle(app("address: string")).files, spec: spec("") };
  const grown = plain.auth?.replace("pages: [issues]", "pages: [issues], create: [Remark]") ?? "";
  expect(grown).not.toBe(plain.auth);
  const yes = `${house.replace(", and may add a remark to any house", "")} ${assumptions[0]?.options[0]}`;
  expect(offeredChoosing(plain, yes)).toHaveLength(2);
  expect(offeredChoosing({ ...plain, auth: grown }, yes)).toBeUndefined();
});

test("a record that needs many others can be answered too", () => {
  const files = app("address: string");
  const names = ["A", "B", "C", "D", "E", "F", "G"];
  const spec = files.spec
    .replace("house: House!,", names.map((n) => `k${n}: Kind${n}!,`).join(" "))
    .replace(
      "pages:",
      `${names.map((n) => `  Kind${n}: { fields: { name: string!, notes: text } }\n`).join("")}pages:`,
    );
  const { files: made, assumptions } = settle({ ...files, spec });
  const [first] = assumptions;
  expect(offeredChoosing(made, `${first?.question} ${first?.options[0]}`)?.[0]?.args).toMatchObject(
    { names: names.map((n) => `Kind${n}`) },
  );
});
