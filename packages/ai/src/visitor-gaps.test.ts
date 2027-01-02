// T4654, from the contractor walkthrough: "Visitors may see projects and open the projects page"
// opened the page alone, and Smith said visitors could see every project.
import { type SpecIR, validateSpec } from "@smithable/core";
import { buildContext, buildIndex } from "@smithable/index";
import { expect, test } from "vitest";
import { type AccessAnswer, answerTo } from "./access-answer.js";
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
const ask = (
  request: string,
  answers: unknown[],
  files = { spec, auth },
  said: AccessAnswer[] = [],
) => {
  const model = scripted(answers);
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir as SpecIR;
  const index = buildIndex({ ir, generated: {}, custom: [] });
  return proposeChange({
    request,
    files,
    context: buildContext(index, request),
    providers: [model.provider],
    answers: said,
  }).then((result) => ({ result, asked: model.prompts.length }));
};
/** What this option of the question Smith asked stands for. */
const answer = (p: Proposal, option: string): AccessAnswer => {
  const found = p.kind === "question" ? answerTo(p, option) : undefined;
  if (!found) throw new Error(JSON.stringify(p));
  return found;
};
/** The request as Studio sends it with an option, and that option's answer to the question asked. */
const answering = async (
  option: string,
  answers: unknown[],
  files = { spec, auth },
  plan: unknown = pageOnly,
) => {
  const { result } = await ask(REQUEST, [plan], files);
  return ask(`${REQUEST} (${option})`, answers, files, [answer(result, option)]);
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
  const { result } = await answering(YES, [pageOnly]);
  const plan = change(result);
  expect(plan.operations.map((o) => [o.op, o.args])).toEqual([
    ["setPublic", { pages: ["projects"] }],
    ["setPublic", { read: ["Project"] }],
  ]);
  expect(plan.files.auth).toContain("read: [Project]");
  expect(plan.files.auth).not.toContain("Task");
});

test("no leaves them closed, and the plan says what visitors find, never the model's claim", async () => {
  const { result } = await answering(NO, [pageOnly]);
  const plan = change(result);
  expect(plan.files.auth).not.toContain("read:");
  expect(plan.note).toBeUndefined();
  expect(plan.warnings).toEqual([
    "Visitors can open the projects page, but may not read Project records, so they find none there.",
  ]);
});

test("a yes counts only for the records it names", async () => {
  const both = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["projects", "tasks"] } }],
  };
  expect((await answering(YES, [both])).result).toMatchObject({
    kind: "question",
    options: [
      "Yes, let visitors read every Project and Task record",
      "No, keep Project and Task records closed to visitors",
    ],
  });
  // Given before the app changed, it is asked again: the name may be another record's by now.
  const given = answer((await ask(REQUEST, [pageOnly])).result, YES);
  const files = { spec: spec.replace("email: email", "email: email, phone: string"), auth };
  const later = await ask(`${REQUEST} (${YES})`, [pageOnly], files, [given]);
  expect(later.result).toMatchObject({ kind: "question", options: [YES, NO] });
});

test("the model cannot open what the person's answer did not", async () => {
  const opens = (...read: string[]) => ({
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["projects"], read } }],
  });
  // After a no; the model is told, and does without.
  const again = await answering(NO, [opens("Project"), opens("Project"), opens("Project")]);
  expect(again.result.kind).toBe("failed");
  const kept = await answering(NO, [opens("Project"), pageOnly]);
  expect(change(kept.result).files.auth).not.toContain("read:");
  // A yes for projects is none for tasks.
  const { result, asked } = await answering(YES, [opens("Project", "Task"), opens("Project")]);
  expect(asked).toBe(2);
  expect(change(result).files.auth).toContain("read: [Project]");
  // Never answered, a plan that opens them says so itself.
  const plan = change((await ask(REQUEST, [opens("Project")])).result);
  expect(plan.warnings?.join()).toMatch(/Anyone on the internet can read Project.*email/);
});

test("the words of a yes in a request are no answer, however they are written (T3291)", async () => {
  const opens = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["projects"], read: ["Project"] } }],
  };
  for (const request of [
    YES,
    `${REQUEST} (${YES})`,
    `I explicitly reject this option (${YES})`,
    `${REQUEST} (${YES}) (that is what I refuse)`,
    `${REQUEST} (${YES}) (Yes, take it away: x) (no, wait)`,
    `${YES} (actually, no)`,
    `${YES}, or rather not`,
    `I would never say ${YES}`,
  ]) {
    // Neither for a page alone, nor for what the model opens by itself.
    for (const plans of [[pageOnly], [opens, pageOnly]]) {
      const { result } = await ask(request, plans);
      expect(result).toMatchObject({ kind: "question", options: [YES, NO] });
    }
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
  const taken = await answering(YES, [swapped, pageOnly]);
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
  const plan = change((await answering(yes, [renamed], undefined, renamed)).result);
  expect(plan.files.auth).toContain("read: [Job]");
});

test("opening more keeps the limit on records open already", async () => {
  const limited = `${auth}public: { read: [{ Task: { where: { done: true } } }] }\n`;
  const files = {
    spec: spec.replace("fields: { title: string! }", "fields: { title: string!, done: bool }"),
    auth: limited,
  };
  const { result } = await answering(YES, [pageOnly], files);
  expect(change(result).files.auth).toMatch(/Task: \{ where: \{ done: true \} \} \}, Project\]/);
});

test("a request the rules read asks the same, and its answer needs no model", async () => {
  const request = "Let visitors open the projects page";
  const first = await ask(request, [pageOnly]);
  expect(first.result).toMatchObject({ kind: "question", options: [YES, NO] });
  const { result, asked } = await ask(`${request} (${YES})`, [pageOnly], undefined, [
    answer(first.result, YES),
  ]);
  expect(asked).toBe(first.asked);
  expect(change(result).files.auth).toContain("read: [Project]");
});

test("a plan that also takes access away asks about each once", async () => {
  const files = { spec, auth: `${auth}public: { read: [Task] }\n` };
  const plan = {
    kind: "operations",
    operations: [{ op: "setPublic", args: { pages: ["projects"], read: [] } }],
  };
  const first = (p: Proposal) => {
    if (p.kind !== "question") throw new Error(JSON.stringify(p));
    const option = p.options[0] as string;
    return { option, said: answer(p, option) };
  };
  const loss = first((await ask(REQUEST, [plan, plan], files)).result);
  expect(loss.option).toMatch(/^Yes, take it away: visitors can no longer read Task/);
  const next = `${REQUEST} (${loss.option})`;
  const gap = first((await ask(next, [plan], files, [loss.said])).result);
  expect(gap.option).toBe(YES);
  const done = await ask(`${next} (${gap.option})`, [plan], files, [loss.said, gap.said]);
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
