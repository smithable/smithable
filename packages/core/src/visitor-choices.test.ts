import { expect, test } from "vitest";
import { validateAuth } from "./auth.js";
import { validateSpec } from "./spec.js";
import { visitorChoiceReads } from "./visitor-choices.js";

const spec = (status = "new | answered", extra = "") =>
  validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Florist }
models:
  Message:
    fields: { name: string!, email: email!, message: text!, topic: wedding | funeral, status: ${status} }
pages:
  home: { landing: { contact: { form: Message } } }
  messages: { crud: Message, filters: [topic] }
${extra}`,
  }).ir;
const ANSWER =
  "actions:\n  answer:\n    on: Message\n    when: { status: new }\n    set: { status: answered }\n";
const auth = (ir: ReturnType<typeof spec>, create = ", create: [Message]") =>
  validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [home]${create} }\n`,
    },
    ir,
  );

const readsOf = (ir: ReturnType<typeof spec>, create?: string) => {
  const auth_ = auth(ir, create).auth;
  if (!ir || !auth_) throw new Error("not valid");
  return visitorChoiceReads(ir, auth_, "Message");
};

test("a choice an action goes by is the app's stage; a topic only a list filters by stays the visitor's (T2459)", () => {
  const ir = spec(undefined, ANSWER);
  const read = auth(ir);
  const reads = readsOf(ir);
  expect(reads.get("status")).toBe("decides");
  expect(reads.get("topic")).toBe("lists");
  const codes = read.diagnostics.map((d) => `${d.severity} ${d.code}`);
  expect(codes).toContain("warning public-create-stage");
  expect(codes).toContain("note public-create-choice");
  const note = read.diagnostics.find((d) => d.code === "public-create-choice");
  expect(note?.fix).toEqual({
    op: "setFieldRules",
    args: { model: "Message", field: "topic", by: "person" },
  });
});

test("nothing is named for a model visitors may not create, or a choice by: app or by: person", () => {
  const ir = spec(undefined, ANSWER);
  expect(readsOf(ir, "").size).toBe(0);
  for (const status of [
    "{ type: new | answered, by: app }",
    "{ type: new | answered, by: person }",
  ]) {
    const next = spec(status, ANSWER);
    expect(readsOf(next).has("status")).toBe(false);
  }
});

test("a choice nothing reads is the visitor's and named nowhere", () => {
  const ir = spec();
  const reads = readsOf(ir);
  expect(reads.has("status")).toBe(false);
});

test("a timer that sets a field or sends on what it finds makes the choice it reads decide; a quiet one only lists (T2478)", () => {
  const TIMER = (run = "") =>
    `timers:\n  nudge: { on: Message, every: day, at: "08:00", where: { topic: wedding }${run} }\n`;
  expect(readsOf(spec(undefined, TIMER())).get("topic")).toBe("lists");
  // It runs an action that sets a field.
  expect(readsOf(spec(undefined, `${ANSWER}${TIMER(", run: answer")}`)).get("topic")).toBe(
    "decides",
  );
  // An outgoing entry goes out on it.
  expect(
    readsOf(
      spec(
        undefined,
        `${TIMER()}outgoing:\n  nudged: { when: nudge, to: mail, recipient: admin }\n`,
      ),
    ).get("topic"),
  ).toBe("decides");
});

test("a timer on a model cannot run a custom action, so a read-only custom action never decides a choice (T2508)", () => {
  const text = `smithable: 0.1\napp: { name: F }\nmodels:\n  Message:\n    fields: { name: string!, topic: wedding | funeral }\nactions:\n  check:\n    custom: true\n    input: { message: Message! }\ntimers:\n  nudge: { on: Message, every: day, at: "08:00", where: { topic: wedding }, run: check }\npages:\n  messages: { crud: Message }\n`;
  const result = validateSpec({ path: "smithable.yml", text });
  expect(result.ir).toBeUndefined();
  expect(result.diagnostics.map((d) => d.code)).toContain("invalid-timer");
});
