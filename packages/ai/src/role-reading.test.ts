import { type ProjectFiles, readAccess, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { proposeByRule } from "./propose.js";
import { readingQuestions } from "./role-reading.js";

const spec = `smithable: 0.1
app: { name: Tool library }
models:
  Tool: { fields: { name: string! } }
  Loan: { fields: { tool: Tool!, day: date! } }
pages:
  tools: { crud: Tool }
  loans: { crud: Loan }
  team: { users: manage }
`;
const app = (roles: string, rest = "", join = "", access = "private"): ProjectFiles => ({
  spec,
  auth: `smithableAuth: 0.1
signIn: { providers: [email]${join} }
defaultAccess: ${access}
roles:
  admin: all
  member: { pages: all, create: [Loan] }
${roles}
defaultRole: member
admins: [owner@example.com]
${rest}`,
});
/** Who reads everyone's records of each kind. */
const readers = (files: ProjectFiles) => {
  const { ir } = validateSpec({ path: "smithable.yml", text: files.spec });
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: files.auth ?? "" }, ir).auth;
  if (!ir || !auth) throw Error("not valid");
  return Object.fromEntries(ir.models.map((m) => [m.name, readAccess(m, ir.models, auth).roles]));
};
/** What pressing the only answer to question `n` proposes. */
const press = (files: ProjectFiles, n = 0) => {
  const asked = readingQuestions(files)[n];
  return proposeByRule({ request: `${asked?.question} ${asked?.options[0]}`, files });
};

test("a role that changes what it does not see is asked about, and the yes opens just that", () => {
  const files = app("  staff: { pages: all, write: [Loan] }");
  expect(readingQuestions(files)).toEqual([
    {
      part: "roles",
      question: "May staff see everyone's Loan records?",
      chosen: "No, only their own, though they may change or delete everyone's.",
      options: ["Yes, staff sees everyone's Loan records"],
    },
  ]);
  const plan = press(files);
  if (plan?.kind !== "change") throw Error(`no change: ${JSON.stringify(plan)}`);
  expect(plan.operations.map(({ op, args }) => ({ op, args }))).toEqual([
    { op: "grant", args: { role: "staff", what: "read", names: ["Loan"] } },
  ]);
  expect(readers(files)).toEqual({ Tool: ["admin"], Loan: ["admin"] });
  expect(readers(plan.files)).toEqual({ Tool: ["admin"], Loan: ["admin", "staff"] });
  // Given, it is not asked again.
  expect(readingQuestions(plan.files)).toEqual([]);
});

test("each role is a question of its own, and one answered leaves the other's yes as good", () => {
  const files = app(
    "  staff: { pages: all, write: [Loan] }\n  keeper: { pages: all, read: [Loan], delete: [Tool] }",
  );
  expect(readingQuestions(files).map((a) => a.question)).toEqual([
    "May staff see everyone's Loan records?",
    "May keeper see everyone's Tool records?",
  ]);
  const second = readingQuestions(files)[1];
  const first = press(files);
  if (first?.kind !== "change") throw Error("no change");
  const then = proposeByRule({
    request: `${second?.question} ${second?.options[0]}`,
    files: first.files,
  });
  if (then?.kind !== "change") throw Error("no change");
  // What the keeper read already is kept.
  expect(readers(then.files)).toEqual({
    Tool: ["admin", "keeper"],
    Loan: ["admin", "staff", "keeper"],
  });
});

test("a role that changes every kind is offered every kind, and the lists where it opens no page", () => {
  const all = app("  staff: { pages: all, write: all }");
  expect(readingQuestions(all)[0]?.options).toEqual([
    "Yes, staff sees everyone's records, of every kind",
  ]);
  const plan = press(all);
  expect(plan?.kind === "change" && plan.operations[0]?.args.names).toEqual(["all"]);
  const shut = app("  staff: { write: [Loan] }");
  expect(readingQuestions(shut)[0]?.options).toEqual([
    "Yes, staff sees everyone's Loan records and opens loans",
  ]);
  const opened = press(shut);
  expect(opened?.kind === "change" && opened.operations.map((o) => o.args)).toEqual([
    { role: "staff", what: "read", names: ["Loan"] },
    { role: "staff", what: "pages", names: ["loans"] },
  ]);
});

test("where no role sees everyone's, one that changes nothing is asked about; where one does, not", () => {
  const lone = app("  staff: { pages: all }");
  expect(readingQuestions(lone).map((a) => [a.question, a.chosen])).toEqual([
    ["May staff see everyone's Tool, Loan records?", "No, only their own."],
  ]);
  expect(readingQuestions(app("  staff: { pages: all }\n  boss: { read: all }"))).toEqual([]);
});

test("the role people get by signing up themselves is never offered the others' records", () => {
  const change = (join: string) =>
    app("", "", join).auth?.replace("create: [Loan]", "write: [Loan]");
  const open = { spec, auth: change("") };
  expect(readingQuestions(open)).toEqual([]);
  const invited = { spec, auth: change(", selfSignUp: false") };
  const [asked] = readingQuestions(invited);
  expect(asked?.options).toEqual([
    "Yes, member sees everyone's Loan records. Everyone who joins is member",
  ]);
  // Sign-up opened since it was asked: the same words grant nothing by rule.
  const said = `${asked?.question} ${asked?.options[0]}`;
  expect(proposeByRule({ request: said, files: invited })?.kind).toBe("change");
  expect(proposeByRule({ request: said, files: open })?.kind).not.toBe("change");
});

test("only the offered words, on a private app, are the answer", () => {
  const files = app("  staff: { pages: all, write: [Loan] }");
  const asked = readingQuestions(files)[0];
  for (const said of [
    `${asked?.question} No, only their own`,
    `${asked?.question} ${asked?.chosen}`,
    `${asked?.question} ${asked?.options[0]} and Tool`,
    `Never: ${asked?.question} ${asked?.options[0]}`,
    `${asked?.question}`,
  ])
    expect(proposeByRule({ request: said, files })?.kind, said).not.toBe("change");
  const shared = app("  staff: { pages: all, write: [Loan] }", "", "", "shared");
  expect(readingQuestions(shared)).toEqual([]);
  // What visitors read, everyone does.
  const shown = app("  staff: { pages: all, write: [Loan] }", "public: { read: [Loan] }\n");
  expect(readingQuestions(shown).some((a) => a.question.includes("Loan"))).toBe(false);
});
