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
import { settledChoosing } from "./role-choosing.js";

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
