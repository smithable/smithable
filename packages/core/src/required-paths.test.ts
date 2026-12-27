import { expect, test } from "vitest";
import { readProject } from "./read-project.js";
import { requiredPaths } from "./required-paths.js";

const spec = `smithable: 0.1
app: { name: Desk }
models:
  Ticket:
    fields:
      title: string!
      stage: { type: draft | sent | done, by: app, default: draft }
      reason: { type: string, locked: { stage: sent }, required: { stage: done } }
actions:
  submit: { on: Ticket, when: { stage: draft }, set: { stage: sent } }
  finish: { on: Ticket, when: { stage: sent }, set: { stage: done } }
pages:
  desk: { crud: Ticket, actions: [submit] }
  checks: { crud: Ticket, actions: [finish] }
navigation: [desk, checks]
`;
const auth = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  clerk: { pages: [desk], create: [Ticket], actions: [submit] }
  manager: { pages: [checks], read: [Ticket], actions: [finish] }
defaultRole: clerk
`;

function check(text = spec, limit?: number) {
  const project = readProject({ spec: text, auth });
  const findings = project.files.flatMap((f) => f.diagnostics);
  expect(findings.filter((d) => d.severity === "error")).toEqual([]);
  if (!project.ir || !project.auth) throw new Error("Missing project");
  const paths = requiredPaths(project.ir, project.auth, limit);
  return { paths, warnings: findings.filter((d) => d.code === "required-path") };
}

test("a reachable change asks for an empty locked field across roles and pages", () => {
  const { paths, warnings } = check();
  expect(paths[0]).toMatchObject({
    verdict: "blocked",
    steps: [
      { role: "clerk", page: "desk", value: "draft" },
      { role: "clerk", page: "desk", action: "submit", value: "sent" },
      { role: "manager", page: "checks", action: "finish", value: "done" },
    ],
  });
  expect(warnings).toMatchObject([
    {
      severity: "warning",
      file: "smithable.yml",
      line: 8,
      message: expect.stringContaining("finish"),
    },
  ]);
  expect(warnings[0]?.message).toContain("line 10");
});

test("explicit set frees a lock, an earlier value survives, and a lock on the destination is too late", () => {
  for (const text of [
    spec.replace("set: { stage: done }", "set: { stage: done, reason: }"),
    spec.replace("set: { stage: sent }", "set: { stage: sent, reason: ok }"),
    spec.replace("locked: { stage: sent }", "locked: { stage: done }"),
  ])
    expect(check(text).paths[0]?.verdict).toBe("holds");
});

test("two paths to the same status keep the empty one and cycles end", () => {
  const text = spec
    .replace("set: { stage: sent }", "set: { stage: sent, reason: ok }")
    .replace(
      "  finish:",
      `  retry: { on: Ticket, when: { stage: sent }, set: { stage: draft } }
  skip: { on: Ticket, when: { stage: draft }, set: { stage: sent } }
  finish:`,
    )
    .replace("[submit]", "[submit, retry, skip]");
  expect(check(text).paths[0]?.steps.map((s) => s.action)).toEqual(["create", "skip", "finish"]);
});

test("a cut-off search, an unreachable status or a condition it cannot decide never earns a pass", () => {
  expect(check(spec, 1).paths[0]?.verdict).toBe("unknown");
  expect(check(spec.replace(", actions: [submit]", "")).paths[0]?.verdict).toBe("unknown");
  const computed = spec
    .replace("      reason:", "      big: { type: bool, formula: '1 > 0' }\n      reason:")
    .replace("required: { stage: done }", "required: { big: true }");
  expect(check(computed).paths[0]?.verdict).toBe("unknown");
});

const examples = import.meta.glob("../../../examples/*/smithable*.yml", {
  eager: true,
  query: "?raw",
  import: "default",
}) as Record<string, string>;
test("no example receives a blocked path, including Support's required assignee", () => {
  const checked: string[] = [];
  for (const [name, text] of Object.entries(examples)) {
    if (!name.endsWith("/smithable.yml")) continue;
    const project = readProject({
      spec: text,
      auth: examples[name.replace("smithable.yml", "smithable.auth.yml")],
    });
    expect(project.ir, name).toBeDefined();
    expect(project.auth, name).toBeDefined();
    expect(
      project.files.flatMap((f) => f.diagnostics).filter((d) => d.code === "required-path"),
      name,
    ).toEqual([]);
    checked.push(name);
  }
  expect(checked.some((n) => n.includes("/support/"))).toBe(true);
});

test("a required app field needs a source on creation", () => {
  const text = spec.replace(
    "locked: { stage: sent }, required: { stage: done }",
    "by: app, required: { stage: draft }",
  );
  expect(check(text).paths[0]).toMatchObject({ verdict: "blocked", steps: [{ action: "create" }] });
  expect(
    check(text.replace("by: app, required:", "by: app, default: ok, required:")).paths[0]?.verdict,
  ).toBe("holds");
});

test("a person may clear an earlier action's value before a later lock", () => {
  const text = spec
    .replace("draft | sent | done", "draft | sent | held | done")
    .replace("locked: { stage: sent }", "locked: { stage: held }")
    .replace("set: { stage: sent }", "set: { stage: sent, reason: ok }")
    .replace(
      "  finish: { on: Ticket, when: { stage: sent }",
      `  hold: { on: Ticket, when: { stage: sent }, set: { stage: held } }
  finish: { on: Ticket, when: { stage: held }`,
    )
    .replace("[finish]", "[hold, finish]");
  expect(check(text).paths[0]).toMatchObject({
    verdict: "unknown",
    reason: expect.stringContaining("clear reason"),
  });
  const locked = text.replace("locked: { stage: held }", "locked: { stage: [sent, held] }");
  expect(check(locked).paths[0]?.verdict).toBe("holds");
});
