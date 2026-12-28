import { describe, expect, test } from "vitest";
import { applyOperation, applyOperations, findOperation, parseOperationArgs } from "../apply.js";
import { validateSpec } from "../spec.js";

const raw = (files: Record<string, unknown>) => Object.values(files)[0] as string;
// The CRM without its saved query, timer and mail: these tests add their own.
const spec = raw(
  import.meta.glob("../../../../examples/crm/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
)
  .replace(/^queries:\n[\s\S]*?(?=^pages:)/m, "")
  .replace(/^ {6}quiet: .*\n/m, "");
const auth = raw(
  import.meta.glob("../../../../examples/crm/smithable.auth.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);
const actionOf = (text: string) =>
  validateSpec({ path: "smithable.yml", text }).ir?.actions.find(
    (a) => a.name === "scheduleFollowUps",
  );

describe("addAction", () => {
  test("the CRM's scheduleFollowUps, written from the operation's words, is the same action", () => {
    // The CRM without its custom action (and without the page's button that uses it).
    const without = spec
      .replace(/\n {2}scheduleFollowUps:\n(?: {4}.*\n| {6}.*\n)+/, "\n")
      .replace(
        "    actions: [mergeCustomers, scheduleFollowUps]\n",
        "    actions: [mergeCustomers]\n",
      );
    expect(actionOf(without)).toBeUndefined();
    const operation = findOperation("addAction");
    if (!operation) throw new Error("no addAction");
    const args = parseOperationArgs(operation, [
      "scheduleFollowUps",
      "customer=Customer!",
      "count=int!",
      "everyDays=int!",
      "--output",
      "created=int!",
      "--intent",
      "Plan a series of follow-up notes for a customer, one every so many days.",
    ]);
    const result = applyOperation({ spec: without, auth }, "addAction", args);
    if (!result.ok) throw new Error(result.message);
    const { rules: _, ...original } = actionOf(spec) as object & { rules?: unknown };
    const { rules: __, ...made } = actionOf(result.files.spec) as object & { rules?: unknown };
    expect(made).toEqual(original);
  });

  test("a name that exists or is not camelCase is refused", () => {
    expect(applyOperation({ spec, auth }, "addAction", { action: "mergeCustomers" })).toMatchObject(
      { ok: false },
    );
    expect(applyOperation({ spec, auth }, "addAction", { action: "Merge" })).toMatchObject({
      ok: false,
    });
  });

  test("who may run a custom action is granted in the auth file", () => {
    const granted = applyOperation({ spec, auth }, "grant", {
      role: "sales",
      what: "actions",
      names: ["mergeCustomers"],
    });
    if (!granted.ok) throw new Error(granted.message);
    expect(granted.files.auth).toContain("actions: [mergeCustomers]");
    expect(granted.description).toBe("sales may run merge customers");
    for (const args of [
      { role: "boss", what: "actions", names: ["mergeCustomers"] },
      { role: "sales", what: "actions", names: ["complete"] },
      { role: "admin", what: "write", names: ["Customer"] },
      { role: "sales", what: "edit", names: ["Customer"] },
    ])
      expect(applyOperation({ spec, auth }, "grant", args)).toMatchObject({ ok: false });
  });
});

const load = (files: Record<string, unknown>) => raw(files);
const status = {
  spec: load(
    import.meta.glob("../../../../examples/status/smithable.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ),
  auth: load(
    import.meta.glob("../../../../examples/status/smithable.auth.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  ),
};
const resolveOf = (text: string) => {
  const action = validateSpec({ path: "smithable.yml", text }).ir?.actions.find(
    (a) => a.name === "resolve",
  );
  if (!action || action.custom) throw new Error("no standard action resolve");
  return action;
};
const run = (files: { spec: string; auth: string }, name: string, words: string[]) => {
  const operation = findOperation(name);
  if (!operation) throw new Error(`no ${name}`);
  return applyOperation(files, name, parseOperationArgs(operation, words));
};

describe("setAction", () => {
  test("the intent is replaced, and removed by an empty one; the rest of the action stays", () => {
    const changed = run(status, "setAction", ["resolve", "--intent", " Close the incident. "]);
    if (!changed.ok) throw new Error(changed.message);
    expect(changed.description).toBe("Change the intent of the action resolve");
    expect(resolveOf(changed.files.spec)).toEqual({
      ...resolveOf(status.spec),
      intent: "Close the incident.",
    });
    const removed = run({ ...status, spec: changed.files.spec }, "setAction", [
      "resolve",
      "--intent",
      "",
    ]);
    if (!removed.ok) throw new Error(removed.message);
    expect(resolveOf(removed.files.spec).intent).toBeUndefined();
    // An action without one gets it.
    const again = run({ ...status, spec: removed.files.spec }, "setAction", [
      "resolve",
      "--intent",
      "Close it.",
    ]);
    if (!again.ok) throw new Error(again.message);
    expect(resolveOf(again.files.spec).intent).toBe("Close it.");
  });

  test("--when and --set replace the condition and the values; a bare --when removes the condition", () => {
    const changed = run(status, "setAction", [
      "resolve",
      "--when",
      "status=identified | monitoring",
      "--set",
      "status=resolved",
    ]);
    if (!changed.ok) throw new Error(changed.message);
    expect(changed.description).toBe("Change the condition and the values of the action resolve");
    const action = resolveOf(changed.files.spec);
    expect(action.when).toEqual({ status: ["identified", "monitoring"] });
    expect(action.set.map((v) => v.field)).toEqual(["status"]);
    // What it adds, who may run it and its intent are as they were.
    const { when: _, set: __, ...rest } = action;
    const { when: ___, set: ____, ...before } = resolveOf(status.spec);
    expect(rest).toEqual(before);
    const open = run(status, "setAction", ["resolve", "--when"]);
    if (!open.ok) throw new Error(open.message);
    expect(resolveOf(open.files.spec).when).toBeUndefined();
  });

  test("what does not fit is refused: no such action, nothing to change, a value the field lacks, a custom action's condition", () => {
    expect(run(status, "setAction", ["close", "--intent", "x"])).toMatchObject({
      ok: false,
      message: 'There is no action named "close".',
    });
    expect(run(status, "setAction", ["resolve"])).toMatchObject({
      ok: false,
      message:
        "Say what to change: --intent, --when, --set, --ask-first, --reads, --writes, --triggers or --touches none.",
    });
    expect(run(status, "setAction", ["resolve", "--set", "status=gone"])).toMatchObject({
      ok: false,
    });
    expect(
      run({ spec, auth }, "setAction", ["scheduleFollowUps", "--when", "name=x"]),
    ).toMatchObject({
      ok: false,
      message: expect.stringContaining("custom action"),
    });
    // A custom action's intent changes like any other.
    expect(
      run({ spec, auth }, "setAction", ["scheduleFollowUps", "--intent", "Plan."]),
    ).toMatchObject({ ok: true });
  });

  test("--ask-first asks before a standard action runs, and false removes it; custom code has its own", () => {
    const asked = run(status, "setAction", ["resolve", "--ask-first", "true"]);
    if (!asked.ok) throw new Error(asked.message);
    expect(asked.description).toBe("Change whether it asks first of the action resolve");
    expect(resolveOf(asked.files.spec)).toEqual({ ...resolveOf(status.spec), confirm: true });
    const back = run({ ...status, spec: asked.files.spec }, "setAction", [
      "resolve",
      "--ask-first",
      "false",
    ]);
    if (!back.ok) throw new Error(back.message);
    expect(back.files.spec).toBe(status.spec);
    expect(
      run({ spec, auth }, "setAction", ["scheduleFollowUps", "--ask-first", "true"]),
    ).toMatchObject({ ok: false, message: expect.stringContaining("own dialog") });
  });
});

describe("removeAction", () => {
  test("a standard action goes from the spec, its page and the list programs are offered", () => {
    const result = run(status, "removeAction", ["resolve"]);
    if (!result.ok) throw new Error(result.message);
    expect(result.description).toBe("Remove the action resolve; programs are no longer offered it");
    const ir = validateSpec({ path: "smithable.yml", text: result.files.spec }).ir;
    expect(ir?.actions.map((a) => a.name)).toEqual(["identified", "monitoring"]);
    expect(result.files.spec).toContain("    actions: [identified, monitoring]\n");
    // The only action the API named: the list goes, the rest of the block stays.
    expect(result.files.auth).not.toMatch(/^ {2}actions:/m);
    expect(result.files.auth).toContain("  models: [Component, Incident]");
  });

  test("the last action takes the page's list and the section with it", () => {
    const first = run({ spec, auth }, "removeAction", ["mergeCustomers"]);
    if (!first.ok) throw new Error(first.message);
    const result = run({ spec: first.files.spec, auth }, "removeAction", ["scheduleFollowUps"]);
    if (!result.ok) throw new Error(result.message);
    expect(result.description).toBe("Remove the action scheduleFollowUps");
    expect(result.files.spec).not.toMatch(/^actions:/m);
    expect(result.files.spec).not.toContain("actions: [");
    expect(validateSpec({ path: "smithable.yml", text: result.files.spec }).ir?.actions).toEqual(
      [],
    );
  });

  test("its label in the content file goes with it", () => {
    const labelled = applyOperation(status, "setText", {
      path: ["actions", "resolve", "label"],
      text: "Åtgärdad",
    });
    if (!labelled.ok) throw new Error(labelled.message);
    expect(labelled.files.content).toContain("actions:\n  resolve:\n    label: Åtgärdad\n");
    const result = applyOperation(labelled.files, "removeAction", { action: "resolve" });
    if (!result.ok) throw new Error(result.message);
    expect(result.files.content ?? "").not.toContain("resolve");
  });

  test("an action there is not is refused", () => {
    expect(run(status, "removeAction", ["close"])).toMatchObject({
      ok: false,
      message: 'There is no action named "close".',
    });
  });
});

describe("written code", () => {
  const code = "src/custom/actions/schedule-follow-ups.ts";
  const tests = "src/custom/actions/schedule-follow-ups.test.ts";
  const written = [code, tests, "src/custom/actions/other.ts"];

  test("a removal that takes written code asks first and names it; a stub's does not ask", () => {
    const result = applyOperation({ spec, auth, written }, "removeAction", {
      action: "scheduleFollowUps",
    });
    if (!result.ok) throw new Error(result.message);
    expect(result).toMatchObject({
      destructive: true,
      effects: [{ kind: "remove-action", action: "scheduleFollowUps", code: [code, tests] }],
    });
    expect(result.files.written).toEqual(["src/custom/actions/other.ts"]);
    const stub = applyOperation({ spec, auth, written: [] }, "removeAction", {
      action: "scheduleFollowUps",
    });
    expect(stub).toMatchObject({
      destructive: false,
      effects: [{ kind: "remove-action", action: "scheduleFollowUps" }],
    });
  });

  test("an action removed and added again in one change keeps its code", () => {
    const again = [
      { op: "removeAction", args: { action: "scheduleFollowUps" } },
      { op: "addAction", args: { action: "scheduleFollowUps", input: { count: "int!" } } },
    ];
    const result = applyOperations({ spec, auth, written }, again);
    if (!result.ok) throw new Error(result.message);
    expect(result.destructive).toBe(false);
    expect([...(result.files.written ?? [])].sort()).toEqual([...written].sort());
    // Renamed and then removed: the code that goes is the renamed one's.
    const both = applyOperations({ spec, auth, written }, [
      { op: "renameAction", args: { from: "scheduleFollowUps", to: "planCalls" } },
      { op: "removeAction", args: { action: "planCalls" } },
    ]);
    expect(both).toMatchObject({
      ok: true,
      destructive: true,
      effects: [
        { kind: "rename-action", code: [code, tests] },
        { code: ["src/custom/actions/plan-calls.ts", "src/custom/actions/plan-calls.test.ts"] },
      ],
    });
  });
});

describe("renameAction", () => {
  const rename = (
    files: { spec: string; auth: string; content?: string },
    to: string,
    from: string,
  ) => applyOperation(files, "renameAction", { from, to });

  test("the pages, timers, mails and texts that name it follow", () => {
    const timed = applyOperation(
      {
        spec: `${spec}timers:\n  nightly: { every: day, at: "02:00", run: tidyUp }\noutgoing:\n  tidied: { when: tidyUp, to: mail, recipient: admin }\n`.replace(
          "\nactions:\n",
          "\nactions:\n  tidyUp:\n    custom: true\n",
        ),
        auth,
        content: "smithableContent: 0.1\nactions:\n  tidyUp:\n    label: Tidy\n",
      },
      "renameAction",
      { from: "tidyUp", to: "sweep" },
    );
    if (!timed.ok) throw new Error(`${timed.message} ${JSON.stringify(timed.diagnostics)}`);
    expect(timed.files.spec).toContain("run: sweep");
    expect(timed.files.spec).toContain("when: sweep");
    expect(timed.files.spec).not.toContain("tidyUp");
    expect(timed.files.content).toContain("actions:\n  sweep:\n    label: Tidy\n");
    const page = rename({ spec, auth }, "planCalls", "scheduleFollowUps");
    if (!page.ok) throw new Error(page.message);
    expect(page.files.spec).toContain("actions: [mergeCustomers, planCalls]");
    expect(page.files.spec).not.toContain("scheduleFollowUps");
    expect(page.destructive).toBe(false);
  });

  test("a name that does not fit, is taken, or would cover another file is refused", () => {
    for (const to of ["PlanCalls", "mergeCustomers", "scheduleFollowUps", "scheduleFOLLOWUps"])
      expect(rename({ spec, auth }, to, "scheduleFollowUps")).toMatchObject({ ok: false });
    expect(rename({ spec, auth }, "planCalls", "nothing")).toMatchObject({
      ok: false,
      message: 'There is no action named "nothing".',
    });
    const there = "src/custom/actions/plan-calls.ts";
    expect(
      applyOperation({ spec, auth, written: [there] }, "renameAction", {
        from: "scheduleFollowUps",
        to: "planCalls",
      }),
    ).toMatchObject({ ok: false, message: expect.stringContaining(there) });
  });

  test("an action the access file names is not renamed, and the refusal says where", () => {
    const granted = applyOperation({ spec, auth }, "grant", {
      role: "sales",
      what: "actions",
      names: ["scheduleFollowUps"],
    });
    if (!granted.ok || !granted.files.auth) throw new Error("not granted");
    expect(
      rename({ spec, auth: granted.files.auth }, "planCalls", "scheduleFollowUps"),
    ).toMatchObject({ ok: false, message: expect.stringContaining('the role "sales"') });
    expect(rename(status, "close", "resolve")).toMatchObject({
      ok: false,
      message: expect.stringContaining('"api"'),
    });
  });
});

describe("removeQuery and renameQuery", () => {
  const added = applyOperation({ spec, auth }, "addQuery", { query: "lately", returns: "Order" });
  if (!added.ok) throw new Error(added.message);
  const file = "src/custom/queries/lately.ts";

  test("the last query takes the section with it, and written code asks first", () => {
    const files = { spec: added.files.spec, auth };
    const result = applyOperation({ ...files, written: [file] }, "removeQuery", {
      query: "lately",
    });
    expect(result).toMatchObject({
      ok: true,
      destructive: true,
      effects: [{ kind: "remove-query", query: "lately", code: [file] }],
    });
    expect(result.ok && result.files.spec).not.toMatch(/^queries:/m);
    expect(applyOperation(files, "removeQuery", { query: "often" })).toMatchObject({ ok: false });
  });

  test("a tile that shows it holds its removal and follows its rename", () => {
    const page = "  recent:\n    dashboard:\n      latest: { query: lately, limit: 5 }\n";
    const files = { spec: added.files.spec.replace("\npages:\n", `\npages:\n${page}`), auth };
    expect(applyOperation(files, "removeQuery", { query: "lately" })).toMatchObject({
      ok: false,
      message:
        'The "latest" tile of the recent page shows the query "lately"; change or remove it first.',
    });
    const renamed = applyOperation(files, "renameQuery", { from: "lately", to: "newest" });
    if (!renamed.ok) throw new Error(renamed.message);
    expect(renamed.files.spec).toContain("latest: { query: newest, limit: 5 }");
    expect(renamed.files.spec).toContain("queries:\n  newest:");
  });

  test("a mail that lists it holds its removal and follows its rename", () => {
    const mail =
      'timers:\n  morning: { every: day, at: "06:30" }\noutgoing:\n  latest:\n    when: morning\n    to: mail\n    recipient: admin\n    list: { query: lately, columns: [number] }\n';
    const files = { spec: `${added.files.spec.trimEnd()}\n${mail}`, auth };
    expect(applyOperation(files, "removeQuery", { query: "lately" })).toMatchObject({
      ok: false,
      message: '"latest" under outgoing lists the query "lately"; change or remove it first.',
    });
    const renamed = applyOperation(files, "renameQuery", { from: "lately", to: "newest" });
    if (!renamed.ok) throw new Error(renamed.message);
    expect(renamed.files.spec).toContain("list: { query: newest, columns: [number] }");
    expect(renamed.files.spec).not.toContain("lately");
  });
});

test("trash: true on a model is read, setTrash turns it on and off, and off asks first", () => {
  const files = {
    spec: "smithable: 0.1\napp:\n  name: X\nmodels:\n  Customer:\n    fields:\n      name: string!\n",
    auth: "smithableAuth: 0.1\nsignIn:\n  providers: [google]\ndefaultAccess: shared\n",
  };
  const on = applyOperation(files, "setTrash", { model: "Customer", trash: true });
  if (!on.ok) throw new Error(on.message);
  expect(on.files.spec).toContain(
    "  Customer:\n    fields:\n      name: string!\n    trash: true\n",
  );
  expect(on.destructive).toBe(false);
  expect(validateSpec({ path: "smithable.yml", text: on.files.spec }).ir?.models[0]?.trash).toBe(
    true,
  );
  const again = applyOperation(on.files, "setTrash", { model: "Customer", trash: true });
  expect(again.ok ? "" : again.message).toContain("has a trash already");
  const off = applyOperation(on.files, "setTrash", { model: "Customer", trash: false });
  if (!off.ok) throw new Error(off.message);
  expect(off.destructive).toBe(true);
  expect(off.files.spec).not.toContain("trash");
});

test("addAction lists a custom action on rows where a standard one goes: its model's single crud page (A 171)", () => {
  const made = applyOperation({ spec, auth }, "addAction", {
    action: "tagCustomers",
    input: { customers: "Customer[]", segment: "smb | enterprise" },
  });
  if (!made.ok) throw new Error(made.message);
  expect(made.files.spec).toContain("actions: [mergeCustomers, scheduleFollowUps, tagCustomers]");
  expect(made.files.spec).toContain("customers: Customer[]");
});
