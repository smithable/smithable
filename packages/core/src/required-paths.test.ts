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

function check(text = spec, limit?: number, access = auth) {
  const project = readProject({ spec: text, auth: access });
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

// The clerk fills the reason, the record is held (which locks it), and finish asks for it.
const held = spec
  .replace("draft | sent | done", "draft | sent | held | done")
  .replace("locked: { stage: sent }", "locked: { stage: held }")
  .replace("set: { stage: sent }", "set: { stage: sent, reason: ok }")
  .replace(
    "  finish: { on: Ticket, when: { stage: sent }",
    `  hold: { on: Ticket, when: { stage: sent }, set: { stage: held } }
  finish: { on: Ticket, when: { stage: held }`,
  )
  .replace("[finish]", "[hold, finish]");

test("a permitted edit that empties the field before a later lock is followed", () => {
  // Only the admin may edit another's record here.
  const { paths, warnings } = check(held);
  expect(paths[0]?.verdict).toBe("blocked");
  expect(paths[0]?.steps).toMatchObject([
    { role: "clerk", action: "create" },
    { role: "clerk", action: "submit", value: "sent" },
    { role: "admin", page: "desk", clears: true, value: "sent" },
    { role: "admin", action: "hold", value: "held" },
    { role: "manager", action: "finish", value: "done" },
  ]);
  const line = held.split("\n").findIndex((l) => l.startsWith("  desk:")) + 1;
  expect(warnings[0]?.message).toContain(
    `admin on desk (line ${line}): clears reason in the form, then`,
  );
});

test("a shorter way with no edit is the one shown", () => {
  const text = held
    .replace(
      "  hold:",
      "  skip: { on: Ticket, when: { stage: draft }, set: { stage: sent } }\n  hold:",
    )
    .replace("[submit] }", "[submit, skip] }")
    .replace("actions: [submit] }", "actions: [submit, skip] }");
  const access = auth.replace("actions: [submit] }", "actions: [submit, skip] }");
  const steps = check(text, undefined, access).paths[0]?.steps;
  expect(steps?.map((s) => s.action)).toEqual(["create", "skip", "hold", "finish"]);
});

test("a field that stays locked or is never locked needs no edit", () => {
  for (const lock of ["locked: { stage: [sent, held] }, ", "locked: true, ", ""])
    expect(check(held.replace("locked: { stage: held }, ", lock)).paths[0]?.verdict, lock).toBe(
      "holds",
    );
});

test("an edit that may not be open is neither followed nor ruled out", () => {
  // Everyone, the admin too, sees only their own records here, so an edit is the creator's own.
  const own = held
    .replace("actions: [submit] }", "actions: [submit, hold, finish], mine: true }")
    .replace("  checks: { crud: Ticket, actions: [hold, finish] }\n", "")
    .replace("[desk, checks]", "[desk]");
  const only = auth
    .replace("actions: [submit] }", "actions: [submit, hold, finish] }")
    .replace("  manager: { pages: [checks], read: [Ticket], actions: [finish] }\n", "");
  const unknown = { verdict: "unknown", reason: expect.stringContaining("clear reason") };
  expect(check(own, undefined, only).paths[0]).toMatchObject(unknown);
  // A lock that reads another field is not followed either.
  const other = held
    .replace("      reason:", "      urgent: bool\n      reason:")
    .replace("locked: { stage: held }", "locked: { stage: held, urgent: true }");
  expect(check(other).paths[0]).toMatchObject(unknown);
  expect(check(held, 4).paths[0]).toMatchObject({
    verdict: "unknown",
    reason: "The search reached its limit.",
  });
});
