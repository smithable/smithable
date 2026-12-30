import { readProject } from "@smithable/core";
import { expect, test } from "vitest";
import { checkedRules, mendRequest } from "./rules-checked";

const spec = `smithable: 0.1
app: { name: Desk }
models:
  Ticket:
    fields:
      title: string!
      stage: { type: draft | sent | done, by: app, default: draft }
      closeReason: { type: string, locked: { stage: sent }, required: { stage: done } }
actions:
  submit: { on: Ticket, when: { stage: draft }, set: { stage: sent } }
  finishIt: { on: Ticket, when: { stage: sent }, set: { stage: done } }
pages:
  desk: { crud: Ticket, actions: [submit] }
  checks: { crud: Ticket, actions: [finishIt] }
navigation: [desk, checks]
`;
const auth = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  clerk: { pages: [desk], create: [Ticket], actions: [submit] }
  manager: { pages: [checks], read: [Ticket], actions: [finishIt] }
defaultRole: clerk
`;

const rules = (text = spec) => {
  const project = readProject({ spec: text, auth });
  if (!project.ir || !project.auth) throw new Error("Missing project");
  return checkedRules(project.ir, project.auth, project.content);
};

test("a blocked rule says where a record gets stuck, and the way there", () => {
  const [rule] = rules() ?? [];
  expect(rule).toMatchObject({
    verdict: "blocked",
    text: "Ticket: a record can get stuck on the way to “Done”. Close reason must be filled in by then, and on this way nobody can fill it in.",
    steps: [
      "as Clerk, on Desk: a new record",
      "as Clerk, on Desk: Submit",
      "as Manager, on Checks: Finish it",
    ],
  });
  expect(mendRequest(rule as NonNullable<typeof rule>)).toContain("Close reason must be filled in");
});

test("a rule that holds is said with what it covers", () => {
  expect(rules(spec.replace("set: { stage: done }", "set: { stage: done, closeReason: }"))).toEqual(
    [
      {
        key: "Ticket.closeReason",
        verdict: "holds",
        text: "Ticket: a record can be made “Done”. Close reason can be filled in on the way.",
        steps: [],
      },
    ],
  );
});

test("a value emptied in the form is a step of the way, and an unsure rule says why", () => {
  const cleared = spec
    .replace("draft | sent | done", "draft | sent | held | done")
    .replace("locked: { stage: sent }", "locked: { stage: held }")
    .replace("set: { stage: sent }", "set: { stage: sent, closeReason: ok }")
    .replace(
      "  finishIt: { on: Ticket, when: { stage: sent }",
      `  holdIt: { on: Ticket, when: { stage: sent }, set: { stage: held } }
  finishIt: { on: Ticket, when: { stage: held }`,
    )
    .replace("[finishIt]", "[holdIt, finishIt]")
    .replace("actions: [finishIt] }\ndefaultRole", "actions: [holdIt, finishIt] }\ndefaultRole");
  const access = auth.replace("actions: [finishIt]", "actions: [holdIt, finishIt]");
  const check = (text: string) => {
    const project = readProject({ spec: text, auth: access });
    if (!project.ir || !project.auth) throw new Error("Missing project");
    return checkedRules(project.ir, project.auth)?.[0];
  };
  expect(check(cleared)?.steps).toContain("as Admin, on Desk: clear Close reason in the form");
  // A lock that reads another field too is not followed.
  const rule = check(
    cleared
      .replace("closeReason:", "urgent: bool\n      closeReason:")
      .replace("locked: { stage: held }", "locked: { stage: held, urgent: true }"),
  );
  expect(rule?.verdict).toBe("unknown");
  expect(rule?.text).toBe(
    "Ticket: it cannot be told whether Close reason can always be filled in before “Done”. A person may clear Close reason in the form before the next action.",
  );
});

test("a rule with more than one condition names them all", () => {
  const two = spec
    .replace("closeReason:", "urgent: bool\n      closeReason:")
    .replace("required: { stage: done }", "required: { stage: done, urgent: true }");
  const [rule] = rules(two) ?? [];
  expect(rule?.text).toContain("“Done”");
  expect(rule?.text).toContain("Close reason is required when Stage is “Done” and Urgent is yes.");
});

test("an app without such a rule has none, and a checker that throws has no answer", () => {
  expect(rules(spec.replace(", required: { stage: done }", ""))).toEqual([]);
  expect(checkedRules({} as never, {} as never)).toBeUndefined();
});
