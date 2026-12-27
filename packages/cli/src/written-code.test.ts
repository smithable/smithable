import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { type OperationArgs, validateAuth, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { CUSTOM_CODE } from "./custom-code.js";
import { generate } from "./generate.js";
import { git } from "./git.js";
import { mcpServer } from "./mcp.js";
import { runOperation } from "./op.js";
import type { OpFlags } from "./op-flags.js";
import { redo } from "./redo.js";
import { projectIndex, RULE_BASELINE, recordRules } from "./rules.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";
import { renamedCode, writtenCode } from "./written-code.js";

vi.mock("./generate.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./generate.js")>();
  return {
    ...actual,
    generate: (
      dir: string,
      io: Parameters<typeof actual.generate>[1],
      flags: Parameters<typeof actual.generate>[2],
    ) => actual.generate(dir, io, { ...flags, tools: false }),
  };
});

const code = "src/custom/actions/schedule-follow-ups.ts";
const tests = "src/custom/actions/schedule-follow-ups.test.ts";
const now = "src/custom/actions/plan-calls.ts";

/** The CRM, whose action scheduleFollowUps is written with a test beside it, with its history. */
async function project() {
  const dir = tempDir("smithable-written-code-");
  cpSync(fileURLToPath(new URL("../../../examples/crm", import.meta.url)), dir, {
    recursive: true,
  });
  const specPath = join(dir, "smithable.yml");
  // The CRM without its saved query, timer and mail: these tests add their own.
  writeFileSync(
    specPath,
    readFileSync(specPath, "utf8")
      .replace(/^queries:\n[\s\S]*?(?=^pages:)/m, "")
      .replace(/^ {6}quiet: .*\n/m, ""),
  );
  rmSync(join(dir, "src/custom/queries"), { recursive: true, force: true });
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  for (const args of [
    ["init", "-q"],
    ["config", "user.name", "Integration Test"],
    ["config", "user.email", "test@example.invalid"],
    ["add", "-A"],
    ["commit", "--quiet", "-m", "smithable: Test project"],
  ]) {
    const result = git(dir, args);
    expect(result.ok, result.out).toBe(true);
  }
  const read = (path: string) => readFileSync(join(dir, path), "utf8");
  return {
    dir,
    read,
    has: (path: string) => existsSync(join(dir, path)),
    write(path: string, text: string) {
      writeFileSync(join(dir, path), text);
      expect(git(dir, ["commit", "-qam", "Write code"]).ok).toBe(true);
    },
    async op(name: string, args: OperationArgs, flags: Partial<OpFlags> = {}) {
      const said = captureIo();
      return { code: await runOperation(dir, said, name, args, { yes: false, ...flags }), said };
    },
    /** The project as it is generates. */
    async generates() {
      const said = captureIo();
      expect(await generate(dir, said, { tools: false, force: false }), said.stderr).toBe(0);
      expect(git(dir, ["status", "--short"]).out).toBe("");
    },
  };
}

test("removing a written action is refused, naming its files and how to confirm", async () => {
  const app = await project();
  const before = app.read("smithable.yml");
  expect(writtenCode(app.dir)).toEqual([tests, code]);
  for (const [flags, how] of [
    [{}, "--yes"],
    [{ mcp: true }, "confirm: true"],
  ] as const) {
    const refused = await app.op("removeAction", { action: "scheduleFollowUps" }, flags);
    expect(refused.code).toBe(1);
    expect(refused.said.stderr).toContain(`deletes the code written for it, ${code} and ${tests}`);
    expect(refused.said.stderr).toContain(how);
  }
  expect(app.read("smithable.yml")).toBe(before);
  expect(app.has(code)).toBe(true);
  expect(git(app.dir, ["status", "--short"]).out).toBe("");
});

test("an agent and Studio are asked the same, and go on with the confirmation", async () => {
  const app = await project();
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([mcpServer(app.dir).connect(far), client.connect(near)]);
  const call = async (args: Record<string, unknown>) => {
    const result = await client.callTool({ name: "smithable_remove_action", arguments: args });
    return { failed: result.isError, says: (result.content as { text: string }[])[0]?.text ?? "" };
  };
  const asked = await call({ action: "scheduleFollowUps" });
  expect(asked.failed).toBe(true);
  expect(asked.says).toContain(code);
  const plan = asked.says.match(/confirm: true and plan: "([0-9a-f]{12})"/)?.[1];
  expect(plan).toBeDefined();

  // Studio shows what the operation offers, and sends its digest back.
  let offered = { digest: "", impact: "" };
  const confirmation = {
    project: "project",
    mediaChoice: false,
    offer: (digest: string, impact: string) => {
      offered = { digest, impact };
    },
  };
  const args = { action: "scheduleFollowUps" };
  expect((await app.op("removeAction", args, { confirmation })).code).toBe(1);
  expect(offered.impact).toContain(`deletes the code written for it, ${code} and ${tests}`);
  expect(app.has(code)).toBe(true);
  const sent = { yes: true, confirmation: { ...confirmation, digest: offered.digest } };
  const removed = await app.op("removeAction", args, sent);
  expect(removed.code, removed.said.stderr).toBe(0);
  expect(app.has(code)).toBe(false);

  expect(await undoLatest(app.dir, captureIo())).toBe(0);
  // A yes counts for what was shown: not without its plan, nor with one from before the project moved.
  for (const seen of [{}, { plan }]) {
    const again = await call({ ...args, confirm: true, ...seen });
    expect(again.failed).toBe(true);
    expect(again.says.includes(`not what plan ${plan} was shown for`)).toBe("plan" in seen);
    expect(app.has(code)).toBe(true);
  }
  const now = (await call(args)).says.match(/plan: "([0-9a-f]{12})"/)?.[1];
  const confirmed = await call({ ...args, confirm: true, plan: now });
  expect(confirmed.failed, confirmed.says).toBe(false);
  expect(confirmed.says).toContain(`${code} and ${tests} went with it`);
  expect(confirmed.says).not.toContain("No custom code is affected");
  await app.generates();
});

test("an agent is told no custom code is affected only where that was looked for", async () => {
  const app = await project();
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([mcpServer(app.dir).connect(far), client.connect(near)]);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const says = (result.content as { text: string }[])[0]?.text ?? "";
    expect(result.isError, says).toBe(false);
    return says;
  };
  const none = "No custom code is affected.";
  const renamed = { model: "Customer", from: "notes", to: "remarks" };
  expect(await call("smithable_rename_field", renamed)).toContain(none);
  // Nothing is looked up for these.
  const model = { from: "FollowUp", to: "Reminder" };
  expect(await call("smithable_rename_model", model)).not.toMatch(/custom code/i);
  const field = { model: "Customer", field: "linkedin", type: "url" };
  expect(await call("smithable_add_field", field)).not.toMatch(/custom code/i);
});

test("confirmed, its files go in the same change, which undo and redo take as one", async () => {
  const app = await project();
  const original = app.read(code);
  const removed = await app.op("removeAction", { action: "scheduleFollowUps" }, { yes: true });
  expect(removed.code, removed.said.stderr).toBe(0);
  expect(removed.said.stdout).toContain(`${code} and ${tests} went with it`);
  for (const path of [code, tests, "src/generated/actions/schedule-follow-ups.ts"])
    expect(app.has(path), path).toBe(false);
  await app.generates();

  let io = captureIo();
  expect(await undoLatest(app.dir, io), io.stderr).toBe(0);
  expect(app.read(code)).toBe(original);
  expect(app.has(tests)).toBe(true);
  await app.generates();

  io = captureIo();
  // The code may be another since: it asks again.
  expect(await redo(app.dir, io)).toBe(1);
  expect(io.stderr).toContain("this deletes the code written for it");
  io = captureIo();
  expect(await redo(app.dir, io, { yes: true }), io.stderr).toBe(0);
  expect(app.has(code)).toBe(false);
  await app.generates();
});

test("a rename moves the code and its test, their names and imports, and undo puts them back", async () => {
  const app = await project();
  const original = app.read(code);
  const args = { from: "scheduleFollowUps", to: "planCalls" };
  const renamed = await app.op("renameAction", args);
  expect(renamed.code, renamed.said.stderr).toBe(0);
  expect(renamed.said.stdout).toContain(`${code} is now ${now}`);
  expect([app.has(code), app.has(tests)]).toEqual([false, false]);
  const text = app.read(now);
  expect(text).toContain('} from "#/generated/actions/plan-calls";');
  expect(text).toContain("export async function planCalls(");
  expect(text).toContain("): Promise<PlanCallsOutput> {");
  expect(text).toContain('the "planCalls" action in smithable.yml');
  expect(text).not.toMatch(/scheduleFollowUps/i);
  const beside = app.read("src/custom/actions/plan-calls.test.ts");
  expect(beside).toContain('import { planCalls } from "./plan-calls";');
  expect(beside).toContain("await planCalls(plan, admin)");
  // The server function calls the code by the new name.
  expect(app.read("src/generated/actions/plan-calls.server.ts")).toContain(
    '"#/custom/actions/plan-calls"',
  );
  await app.generates();

  const io = captureIo();
  expect(await undoLatest(app.dir, io), io.stderr).toBe(0);
  expect(app.read(code)).toBe(original);
  expect(app.has(now)).toBe(false);
  await app.generates();
});

test("a stub nobody wrote in goes and is renamed without asking", async () => {
  const app = await project();
  expect((await app.op("addQuery", { query: "lately", returns: "Order" })).code).toBe(0);
  expect((await app.op("renameQuery", { from: "lately", to: "newest" })).code).toBe(0);
  expect(app.has("src/custom/queries/lately.ts")).toBe(false);
  expect(app.read("src/custom/queries/newest.ts")).toContain("function newest(");
  expect((await app.op("removeQuery", { query: "newest" })).code).toBe(0);
  expect(app.has("src/custom/queries/newest.ts")).toBe(false);
  await app.generates();
});

test("a written query is renamed and removed as an action is, and a file that uses it is named", async () => {
  const app = await project();
  expect((await app.op("addQuery", { query: "lately", returns: "Order" })).code).toBe(0);
  const path = "src/custom/queries/lately.ts";
  app.write(path, `${app.read(path)}// Written by hand.\n`);
  app.write(
    code,
    `import { lately } from "#/custom/queries/lately";\n${app.read(code)}\nlately;\n`,
  );
  const renamed = await app.op("renameQuery", { from: "lately", to: "newest" });
  expect(renamed.code, renamed.said.stderr).toBe(0);
  expect(renamed.said.stdout).toContain(`${code} uses what changes and may need updating.`);
  const text = app.read("src/custom/queries/newest.ts");
  expect(text).toContain('import type { NewestRows } from "#/generated/queries/newest";');
  expect(text).toContain("// Written by hand.");
  await app.generates();
  expect((await app.op("removeQuery", { query: "newest" })).code).toBe(1);
  expect((await app.op("removeQuery", { query: "newest" }, { yes: true })).code).toBe(0);
  expect(app.has("src/custom/queries/newest.ts")).toBe(false);
  await app.generates();
});

test("own code that reads through the generated functions is named when a field it uses is renamed", async () => {
  const app = await project();
  expect((await app.op("addQuery", { query: "quiet", returns: "Customer" })).code).toBe(0);
  const query = "src/custom/queries/quiet.ts";
  const hooks = "src/custom/hooks.ts";
  // A record holds the reference's id, a condition names the reference; a type is enough too.
  app.write(
    query,
    `import { orders } from "#/generated/use/order.server";\n${app.read(query)}\norders.list(null).then((all) => all.map((o) => o.customerId));\n`,
  );
  app.write(
    code,
    `import { orders } from "#/generated/use/order.server";\n${app.read(code)}\norders.list(null, { where: { customer: 1 } });\n`,
  );
  app.write(
    hooks,
    `import type { OrderRecord } from "#/generated/use/order.server";\n${app.read(hooks)}\nexport const cost = (o: OrderRecord) => o.shippingCost;\n`,
  );
  let named: string[] = [];
  const renamed = await app.op(
    "renameField",
    { model: "Order", from: "customer", to: "buyer" },
    {
      onResult: (r) => {
        const all = r.verification?.consequences ?? [];
        named = all.filter((c) => c.about === "custom-code").map((c) => c.says);
      },
    },
  );
  expect(renamed.code, renamed.said.stderr).toBe(0);
  for (const file of [query, code])
    expect(named).toContain(`${file} uses what changes and may need updating.`);

  // An agent hears which files use the very field. A computed one is in the record too.
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([mcpServer(app.dir).connect(far), client.connect(near)]);
  const call = async (from: string, to: string) => {
    const args = { model: "Order", from, to };
    const result = await client.callTool({ name: "smithable_rename_field", arguments: args });
    return (result.content as { text: string }[])[0]?.text ?? "";
  };
  expect(await call("shippingCost", "freight")).toContain(
    `Custom code that uses the changed field may need updating: ${hooks}.`,
  );
  expect(await call("placedAt", "orderedAt")).toContain("No custom code is affected.");
});

test("what the code had from outside the surface before moves with it; the owner's own file stays", async () => {
  const app = await project();
  app.write(code, `import { db } from "#/db";\n${app.read(code)}\ndb;\n`);
  const list = { version: 1, outside: { [code]: ["#/db db"] } };
  app.write(CUSTOM_CODE, `${JSON.stringify(list, null, 2)}\n`);
  const args = { from: "scheduleFollowUps", to: "planCalls" };
  const renamed = await app.op("renameAction", args);
  expect(renamed.code, renamed.said.stderr).toBe(0);
  expect(JSON.parse(app.read(CUSTOM_CODE)).outside).toEqual({ [now]: ["#/db db"] });

  app.write(CUSTOM_CODE, `${JSON.stringify({ version: 1, own: [now], outside: {} }, null, 2)}\n`);
  const own = await app.op("renameAction", { from: "planCalls", to: "callAgain" });
  expect(own.code).toBe(1);
  expect(own.said.stderr).toContain(`smithable own --back ${now}`);
  expect(app.has(now)).toBe(true);
  expect(git(app.dir, ["status", "--short"]).out).toBe("");
});

test("a rule's recorded text follows a rename, so a later change of the rule is noticed", async () => {
  const app = await project();
  const done = async (name: string, args: OperationArgs) => {
    const { code, said } = await app.op(name, args);
    expect(code, said.stderr).toBe(0);
  };
  const recorded = () => Object.keys(JSON.parse(app.read(RULE_BASELINE)));
  const status = () => {
    const ir = validateSpec({ path: "smithable.yml", text: app.read("smithable.yml") }).ir;
    if (!ir) throw new Error("smithable.yml has errors");
    const text = app.read("smithable.auth.yml");
    const { auth } = validateAuth({ path: "smithable.auth.yml", text }, ir);
    if (!auth) throw new Error("smithable.auth.yml has errors");
    return projectIndex(app.dir, ir, auth)
      .concepts.find((c) => c.concept === "action:planCalls")
      ?.rules.find((r) => r.id === "planCalls.spread")?.status;
  };
  await done("setRuleId", { concept: "action:scheduleFollowUps", number: "1", id: "spread" });
  app.write(code, `// implements rule scheduleFollowUps.spread\n${app.read(code)}`);
  const before = app.read(RULE_BASELINE);

  await done("renameAction", { from: "scheduleFollowUps", to: "planCalls" });
  expect(recorded()).toEqual(["planCalls.spread"]);
  expect(status()).toBe("untested");
  await app.generates();
  await done("editSpec", {
    file: "smithable.yml",
    path: ["actions", "planCalls", "rules", 0, "rule"],
    value: "The first note is due tomorrow.",
  });
  expect(status()).toBe("changed");

  expect(await undoLatest(app.dir, captureIo())).toBe(0);
  expect(await undoLatest(app.dir, captureIo())).toBe(0);
  expect(app.read(RULE_BASELINE)).toBe(before);
});

test("each kind of rename takes its own rules' records, one after the other, and no other's", () => {
  const dir = tempDir("smithable-rule-records-");
  const spec = (query: string) => {
    const text = `smithable: 0.1
app: { name: Shop }
models:
  Client:
    rules: [{ id: known, rule: A client is known. }]
    fields:
      name: string!
      mobile: { type: string, rules: [{ id: reachable, rule: It is answered. }] }
queries:
  ${query}: { custom: true, returns: "Client[]", rules: [{ id: recent, rule: This year only. }] }
pages:
  late: { crud: Client, rules: [{ id: recent, rule: Shown first. }] }
`;
    const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text });
    if (!ir) throw new Error(JSON.stringify(diagnostics));
    return ir;
  };
  const recorded = () => JSON.parse(readFileSync(join(dir, RULE_BASELINE), "utf8"));
  const identified = (rule: string) => ({ kind: "rule-identified", rule, text: rule }) as const;
  recordRules(
    dir,
    ["Customer.known", "Customer.phone.reachable", "CustomerNote.kept", "late.recent"].map(
      identified,
    ),
    spec("late"),
  );
  const was = recorded();
  recordRules(
    dir,
    [
      { kind: "rename-field", model: "Customer", from: "phone", to: "mobile", storage: "value" },
      { kind: "rename-model", from: "Customer", to: "Client" },
      { kind: "rename-query", from: "late", to: "slow" },
      { kind: "rename-query", from: "slow", to: "overdue" },
    ],
    spec("overdue"),
  );
  expect(recorded()).toEqual({
    "Client.known": was["Customer.known"],
    "Client.mobile.reachable": was["Customer.phone.reachable"],
    "CustomerNote.kept": was["CustomerNote.kept"],
    // The page of the query's old name has the same id: its record stays.
    "late.recent": was["late.recent"],
    "overdue.recent": was["late.recent"],
  });
});

test("only the name itself changes in the code: not a member, a key, a word or another module's", () => {
  const rename = { kind: "rename-action", from: "close", to: "archive" } as const;
  const path = "src/custom/actions/close.ts";
  const text = [
    'import type { CloseInput as In, CloseOutput } from "../../generated/actions/close.ts";',
    'import { close as shut } from "#/custom/lib/door";',
    "// implements rule close.once",
    "const close = async (input: In): Promise<CloseOutput> => {",
    '  shut.close({ close: 1 }, "close");',
    "  return { close };",
    "};",
    "export { close };",
    "",
  ].join("\n");
  expect(renamedCode(path, text, rename)).toBe(
    [
      'import type { ArchiveInput as In, ArchiveOutput } from "../../generated/actions/archive.ts";',
      'import { close as shut } from "#/custom/lib/door";',
      "// implements rule archive.once",
      "const archive = async (input: In): Promise<ArchiveOutput> => {",
      '  shut.close({ close: 1 }, "close");',
      "  return { close: archive };",
      "};",
      "export { archive };",
      "",
    ].join("\n"),
  );
  // Given out from another file: that file's name stays.
  expect(renamedCode(path, 'export { close } from "../lib/door";\n', rename)).toBe(
    'export { close as archive } from "../lib/door";\n',
  );
  // A name the code has already, or code that cannot be read, is not guessed at.
  expect(renamedCode(path, "const archive = 1;\nexport function close() {}\n", rename)).toBe(
    undefined,
  );
  expect(renamedCode(path, "export function close( {\n", rename)).toBe(undefined);
});
