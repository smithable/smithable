// T4654, from the contractor walkthrough: "Visitors may see projects and open the projects page"
// opened the page alone, and Smith said visitors could see every project.
import { type SpecIR, validateSpec } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { expect, test } from "vitest";
import { type Proposal, proposeChange } from "./propose.js";
import type { Provider } from "./provider.js";

const spec = `smithable: 0.1
app: { name: Joinery }
models:
  Project:
    fields: { title: string!, email: email }
  Task:
    fields: { title: string! }
pages:
  projects: { crud: Project }
  tasks: { crud: Task }
`;
const auth =
  "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {}, crew: {} }\ndefaultRole: crew\n";
const REQUEST = "Visitors may see projects and open the projects page";
const YES = "Yes, let visitors read every Project record";
const NO = "No, keep Project records closed to visitors";
const pageOnly = {
  kind: "operations",
  operations: [{ op: "setPublic", args: { pages: ["projects"] } }],
  note: "Visitors can now see all projects.",
};

function scripted(answers: unknown[]) {
  const prompts: string[] = [];
  const provider: Provider = {
    name: "scripted",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    async complete({ user }) {
      const answer = answers[prompts.push(user) - 1];
      if (answer === undefined) throw new Error("no more answers");
      return {
        text: JSON.stringify(answer),
        model: "stand-in",
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  };
  return { provider, prompts };
}
const ask = (request: string, answers: unknown[], files = { spec, auth }) => {
  const model = scripted(answers);
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir as SpecIR;
  const index = buildIndex({ ir, generated: {}, custom: [] });
  return proposeChange({
    request,
    files,
    context: buildContext(index, request),
    providers: [model.provider],
  }).then((result) => ({ result, asked: model.prompts.length }));
};
const change = (p: Proposal) => {
  if (p.kind !== "change") throw new Error(JSON.stringify(p));
  return p;
};

test("a page opened to visitors with its records closed is one question, not a change", async () => {
  const { result, asked } = await ask(REQUEST, [pageOnly]);
  expect(asked).toBe(1);
  expect(result).toMatchObject({ kind: "question", options: [YES, NO] });
  const { question } = result as { question: string };
  expect(question).toContain("Project records are closed to them");
  // Opening them would show an address: said before the yes.
  expect(question).toContain("If so: Anyone on the internet can read Project");
  expect(question).toContain("email");
});

test("yes adds exactly those records to the plan, whatever the model sends", async () => {
  const { result } = await ask(`${REQUEST} (${YES})`, [pageOnly]);
  const plan = change(result);
  expect(plan.operations.map((o) => [o.op, o.args])).toEqual([
    ["setPublic", { pages: ["projects"] }],
    ["setPublic", { read: ["Project"] }],
  ]);
  expect(plan.files.auth).toContain("read: [Project]");
  expect(plan.files.auth).not.toContain("Task");
});

test("no leaves them closed, and the plan says what visitors find, never the model's claim", async () => {
  const { result } = await ask(`${REQUEST} (${NO})`, [pageOnly]);
  const plan = change(result);
  expect(plan.files.auth).not.toContain("read:");
  expect(plan.note).toBeUndefined();
  expect(plan.warnings).toEqual([
    "Visitors can open the projects page, but may not read Project records, so they find none there.",
  ]);
});

test("a yes counts only for the records it names, and only as the request's answer", async () => {
  const both = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["projects", "tasks"] } }],
  };
  expect((await ask(`${REQUEST} (${YES})`, [both])).result).toMatchObject({
    kind: "question",
    options: [
      "Yes, let visitors read every Project and Task record",
      "No, keep Project and Task records closed to visitors",
    ],
  });
  expect((await ask(`${REQUEST} (${YES}) is what I would not say`, [pageOnly])).result.kind).toBe(
    "question",
  );
  // The answer to a loss may follow it; other words may take it back, and it is asked again.
  expect((await ask(`${REQUEST} (${YES}) (Yes, take it away: x)`, [pageOnly])).result.kind).toBe(
    "change",
  );
  expect((await ask(`${REQUEST} (${YES}) (that is what I refuse)`, [pageOnly])).result.kind).toBe(
    "question",
  );
});

test("the model cannot open what the person's answer did not", async () => {
  const opens = (...read: string[]) => ({
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["projects"], read } }],
  });
  // After a no, also when more is said after it; the model is told, and does without.
  for (const request of [`${REQUEST} (${NO})`, `${REQUEST} (${NO}) (with a nice title)`]) {
    const again = await ask(request, [opens("Project"), opens("Project"), opens("Project")]);
    expect(again.result.kind).toBe("failed");
  }
  const kept = await ask(`${REQUEST} (${NO})`, [opens("Project"), pageOnly]);
  expect(change(kept.result).files.auth).not.toContain("read:");
  // A yes for projects is none for tasks.
  const { result, asked } = await ask(`${REQUEST} (${YES})`, [
    opens("Project", "Task"),
    opens("Project"),
  ]);
  expect(asked).toBe(2);
  expect(change(result).files.auth).toContain("read: [Project]");
  // Never answered, a plan that opens them says so itself.
  const plan = change((await ask(REQUEST, [opens("Project")])).result);
  expect(plan.warnings?.join()).toMatch(/Anyone on the internet can read Project.*email/);
});

test("the answer alone counts, as the terminal or a chat may send it", async () => {
  const { result } = await ask(YES, [pageOnly]);
  expect(change(result).files.auth).toContain("read: [Project]");
});

test("words after a yes void it for what the model opens too", async () => {
  const opens = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["projects"], read: ["Project"] } }],
  };
  for (const request of [
    `${REQUEST} (${YES}) (that is what I refuse)`,
    `${REQUEST} (${YES}) (Yes, take it away: x) (no, wait)`,
    `${YES} (actually, no)`,
    `${YES}, or rather not`,
    `I would never say ${YES}`,
  ]) {
    const { result } = await ask(request, [opens, pageOnly]);
    expect(result).toMatchObject({ kind: "question", options: [YES, NO] });
  }
});

test("a yes stays with the records it was given for, through renames", async () => {
  const swapped = {
    kind: "operations",
    operations: [
      { op: "renameModel", args: { from: "Project", to: "Job" } },
      { op: "renameModel", args: { from: "Task", to: "Project" } },
      { op: "setPublic", args: { pages: ["tasks"], read: ["Project"] } },
    ],
  };
  const taken = await ask(`${REQUEST} (${YES})`, [swapped, pageOnly]);
  expect(taken.asked).toBe(2);
  expect(change(taken.result).files.auth).toContain("read: [Project]");
  // The question names a renamed kind with what it was, and its yes opens that one.
  const renamed = {
    kind: "operations",
    operations: [
      { op: "renameModel", args: { from: "Project", to: "Job" } },
      { op: "setPublic", args: { pages: ["projects"] } },
    ],
  };
  const asked = (await ask(REQUEST, [renamed])).result;
  const yes = "Yes, let visitors read every Job (was Project) record";
  expect(asked).toMatchObject({ kind: "question", options: [yes, expect.any(String)] });
  const plan = change((await ask(`${REQUEST} (${yes})`, [renamed])).result);
  expect(plan.files.auth).toContain("read: [Job]");
});

test("opening more keeps the limit on records open already", async () => {
  const limited = `${auth}public: { read: [{ Task: { where: { done: true } } }] }\n`;
  const files = {
    spec: spec.replace("fields: { title: string! }", "fields: { title: string!, done: bool }"),
    auth: limited,
  };
  const { result } = await ask(`${REQUEST} (${YES})`, [pageOnly], files);
  expect(change(result).files.auth).toMatch(/Task: \{ where: \{ done: true \} \} \}, Project\]/);
});

test("a request the rules read asks the same, and its answer needs no model", async () => {
  const request = "Let visitors open the projects page";
  const first = await ask(request, [pageOnly]);
  expect(first.result).toMatchObject({ kind: "question", options: [YES, NO] });
  const { result, asked } = await ask(`${request} (${YES})`, [pageOnly]);
  expect(asked).toBe(first.asked);
  expect(change(result).files.auth).toContain("read: [Project]");
});

test("a plan that also takes access away asks about each once", async () => {
  const files = { spec, auth: `${auth}public: { read: [Task] }\n` };
  const plan = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["projects"], read: [] } }],
  };
  const option = (p: Proposal) => {
    if (p.kind !== "question") throw new Error(JSON.stringify(p));
    return p.options[0] as string;
  };
  const loss = option((await ask(REQUEST, [plan, plan], files)).result);
  expect(loss).toMatch(/^Yes, take it away: visitors can no longer read Task/);
  const gap = option((await ask(`${REQUEST} (${loss})`, [plan], files)).result);
  expect(gap).toBe(YES);
  const done = await ask(`${REQUEST} (${loss}) (${gap})`, [plan], files);
  expect(done.asked).toBe(1);
  expect(change(done.result).files.auth).toContain("read: [Project]");
});

test("records open already, or closed before the change, ask nothing", async () => {
  const open = { spec, auth: `${auth}public: { read: [Project] }\n` };
  expect((await ask(REQUEST, [pageOnly], open)).result.kind).toBe("change");
  const was = { spec, auth: `${auth}public: { pages: [projects] }\n` };
  const rename = {
    kind: "operations",
    operations: [
      { op: "renameModel", args: { from: "Project", to: "Job" } },
      { op: "addField", args: { model: "Task", field: "due", type: "date" } },
    ],
  };
  const { result } = await ask(
    "Call projects jobs, with a due date on tasks please",
    [rename],
    was,
  );
  expect(result.kind).toBe("change");
});

test("a plan that leaves access alone keeps the model's assumption", async () => {
  const { result } = await ask("Tasks need somewhere for the day they are due", [
    {
      kind: "operations",
      operations: [{ op: "addField", args: { model: "Task", field: "due", type: "date" } }],
      note: "I used a date without a time.",
    },
  ]);
  expect(change(result).note).toBe("I used a date without a time.");
});
