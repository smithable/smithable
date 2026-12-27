// A change that lets visitors read records they did not asks first, on each of the three surfaces.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { OperationArgs } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { ensureRepository, git } from "./git.js";
import { mcpServer } from "./mcp.js";
import { runOperation } from "./op.js";
import type { AskedApart, OpFlags } from "./op-flags.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

/** An app whose visitors read the published posts. */
function project() {
  const dir = tempDir("smithable-opens-asks-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: News }\nmodels:\n  Post:\n    fields: { title: string!, status: draft | published }\npages:\n  posts: { crud: Post }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\nadmins: [ada@example.com]\ndefaultAccess: private\npublic:\n  pages: [posts]\n  read:\n    - Post: { where: { status: published } }\n",
  );
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  const state = () =>
    [
      git(dir, ["rev-parse", "HEAD"]).out,
      git(dir, ["status", "--short"]).out,
      ...["smithable.yml", "smithable.auth.yml"].map((f) => readFileSync(join(dir, f), "utf8")),
    ].join("\n");
  const op = async (name: string, args: OperationArgs, flags: Partial<OpFlags> = {}) => {
    const io = captureIo();
    return { code: await runOperation(dir, io, name, args, { yes: false, ...flags }), io };
  };
  return { dir, state, op };
}

const FOLD = {
  model: "Post",
  field: "status",
  type: "published | archived",
  renames: ["draft=published"],
};
const TITLE = { model: "Post", field: "title" };
const OPENS: [string, OperationArgs, string][] = [
  ["changeField", FOLD, "Visitors can now read the Post records whose status was draft."],
  [
    "setPublicWhere",
    { model: "Post", where: { status: "published | draft" } },
    "Visitors now read Post records where status is published or draft, no longer where status is published.",
  ],
  [
    "editSpec",
    { file: "smithable.auth.yml", path: ["public", "read"], value: ["Post"] },
    "Visitors can now read every Post record, not only where status is published.",
  ],
];

test.each(OPENS)("on the command line, %s asks and goes with --yes", async (name, args, says) => {
  const app = project();
  const was = app.state();
  const asked = await app.op(name, args);
  expect(asked.code).toBe(1);
  expect(asked.io.stderr).toContain(`${says}\nRun again with --yes to apply it.`);
  expect(app.state()).toBe(was);
  const done = await app.op(name, args, { yes: true });
  expect(done.code, done.io.stderr).toBe(0);
  expect(app.state()).not.toBe(was);
});

test("an agent is asked, and its yes counts with the plan", async () => {
  const app = project();
  const [near, far] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([mcpServer(app.dir).connect(far), client.connect(near)]);
  const call = async (args: Record<string, unknown>) => {
    const result = await client.callTool({ name: "smithable_change_field", arguments: args });
    return { failed: result.isError, says: (result.content as { text: string }[])[0]?.text ?? "" };
  };
  const was = app.state();
  const asked = await call(FOLD);
  expect(asked.failed).toBe(true);
  // Said once, in the question.
  expect(asked.says.split(OPENS[0]?.[2] ?? "")).toHaveLength(2);
  const plan = asked.says.match(/confirm: true and plan: "([0-9a-f]{12})"/)?.[1];
  expect((await call({ ...FOLD, confirm: true })).failed).toBe(true);
  expect(app.state()).toBe(was);
  const done = await call({ ...FOLD, confirm: true, plan });
  expect(done.failed, done.says).toBeFalsy();
  expect(app.state()).not.toBe(was);
});

test("Studio is offered the question, and applies it with its answer", async () => {
  const app = project();
  let offered = { digest: "", impact: "", opens: false, inNames: "" };
  const confirmation = {
    project: "project",
    mediaChoice: false,
    offer: (digest: string, impact: string, apart: AskedApart) => {
      offered = { digest, impact, ...apart };
    },
  };
  const was = app.state();
  expect((await app.op("changeField", FOLD, { confirmation })).code).toBe(1);
  expect(offered.impact).toContain(OPENS[0]?.[2]);
  // Told apart from a loss, for a host whose caller may agree to a loss alone.
  expect(offered.opens).toBe(true);
  expect(app.state()).toBe(was);
  expect((await app.op("removeField", TITLE, { confirmation })).code).toBe(1);
  expect(offered.opens).toBe(false);
  expect((await app.op("changeField", FOLD, { confirmation })).code).toBe(1);
  const sent = { yes: true, confirmation: { ...confirmation, digest: offered.digest } };
  const done = await app.op("changeField", FOLD, sent);
  expect(done.code, done.io.stderr).toBe(0);
  expect(app.state()).not.toBe(was);
});

test("a condition that only narrows asks nothing", async () => {
  const app = project();
  const wide = { model: "Post", where: { status: "published | draft" } };
  expect((await app.op("setPublicWhere", wide, { yes: true })).code).toBe(0);
  const back = await app.op("setPublicWhere", { model: "Post", where: { status: "published" } });
  expect(back.code, back.io.stderr).toBe(0);
});
