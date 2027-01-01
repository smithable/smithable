import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { checkOf, OPERATIONS, type Verification } from "@smithable/core";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { type Coder, writeCode } from "./code.js";
import { CUSTOM_CODE, customNew, customOutside, movedInList } from "./custom-code.js";
import { generate, hash } from "./generate.js";
import { git } from "./git.js";
import { mcpServer } from "./mcp.js";
import { releaseReview } from "./release-review.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { unlisted } from "./unlisted.js";
import { loadSpec, validate } from "./validate.js";
import { verify } from "./verify.js";

const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Order: { fields: { number: string!, status: open | closed } }
actions:
  plan: { custom: true, input: { order: Order! }, intent: Plan it. }
pages:
  orders: { crud: Order, actions: [plan] }
`;
const PLAN = "src/custom/actions/plan.ts";
const BAD = `import type { PlanInput } from "#/generated/actions/plan";
import type { Caller } from "#/generated/use/caller.server";
import { db } from "#/db";

export async function plan(_input: PlanInput, _viewer: Caller | null): Promise<void> {
  void db;
}
`;
const GOOD = BAD.replace(
  'import { db } from "#/db";',
  'import { orders } from "#/generated/use/order.server";',
).replace("void db;", "await orders.list(_viewer);");
const LINE = `${PLAN}:3 uses #/db. Custom code reads and changes records through #/generated/use/<model>.server, which keeps the access rules.`;
const quiet = { out: () => {}, err: () => {} };

const put = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const commit = (dir: string) => {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: a step of the test"]);
};
const list = (dir: string) => JSON.parse(readFileSync(join(dir, CUSTOM_CODE), "utf8")).outside;
const make = (dir: string) => generate(dir, quiet, { tools: false, force: false });
const news = (dir: string) => {
  const { ir, auth } = loadSpec(dir, quiet);
  if (!ir || !auth) throw new Error("no spec");
  return customNew(dir, { ir, auth })?.map((o) => o.what);
};

/** An app as this version makes it, with a type check and tests that pass by themselves. */
async function app(): Promise<string> {
  const dir = tempDir("smithable-surface-");
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  expect(await make(dir)).toBe(0);
  git(dir, ["init", "-q"]);
  commit(dir);
  return dir;
}
/** Its own scripts only, for a coder's run: nothing is installed here. */
const plainScripts = (dir: string) => {
  put(
    dir,
    "package.json",
    JSON.stringify({ name: "shop", scripts: { typecheck: "node -v", test: "node -v" } }),
  );
  commit(dir);
};

/** What a check says, apart from the package.json that `plainScripts` put in the place of the app's. */
const besidesScripts = (said = "") =>
  said.split("\n").filter((line) => line && !line.startsWith("package.json:1 is not as"));
const review = (dir: string) => besidesScripts(releaseReview(dir).ownCode?.join("\n"));

test("what was outside is written down once, and the list only gets shorter", async () => {
  const dir = await app();
  // A new app has nothing outside: every stub passes.
  expect(list(dir)).toEqual({});
  // An app from before the check: its code is let be, and an update turns nothing red.
  rmSync(join(dir, CUSTOM_CODE));
  put(dir, PLAN, BAD);
  expect(news(dir)).toBeUndefined();
  expect(await make(dir)).toBe(0);
  expect(list(dir)).toEqual({ [PLAN]: ["#/db db"] });
  expect(news(dir)).toEqual([]);
  // Another name, or the same in another file, is new, and generating does not excuse it.
  put(dir, "src/custom/other.ts", 'import { db } from "#/db";\nvoid db;\n');
  put(dir, PLAN, BAD.replace("import { db }", "import { db, dbFile }"));
  expect(await make(dir)).toBe(0);
  expect(news(dir)).toEqual(["#/db dbFile", "#/db db"]);
  expect(list(dir)).toEqual({ [PLAN]: ["#/db db"] });
  // What the file no longer has is taken off, and does not come back.
  rmSync(join(dir, "src/custom/other.ts"));
  put(dir, PLAN, GOOD);
  expect(await make(dir)).toBe(0);
  expect(list(dir)).toEqual({});
  put(dir, PLAN, BAD);
  expect(await make(dir)).toBe(0);
  expect(news(dir)).toEqual(["#/db db"]);
});

test("custom code written before the check, in every form it had, stays green", async () => {
  const dir = tempDir("smithable-surface-before-");
  cpSync(resolve(import.meta.dirname, "../../../scripts/fixtures/custom-code"), dir, {
    recursive: true,
  });
  expect(await make(dir)).toBe(0);
  expect(Object.keys(list(dir))).toContain("src/custom/queries/open-orders.ts");
  expect(news(dir)).toEqual([]);
});

test("the file of its own sign-in is not held to it", async () => {
  const dir = await app();
  put(dir, "src/custom/auth.ts", 'import { db } from "#/db";\nvoid db;\n');
  expect(news(dir)).toEqual([]);
});

test("verify fails the check, validate warns, and the release review says why it stops", async () => {
  const dir = await app();
  plainScripts(dir);
  put(dir, PLAN, BAD);
  commit(dir);
  const io = captureIo();
  verify(dir, io, { depth: "tests", json: true });
  const v = JSON.parse(io.stdout) as Verification;
  expect(checkOf(v, "surface")?.state).toBe("failed");
  expect(besidesScripts(checkOf(v, "surface")?.says)).toEqual([LINE]);
  // It blocks no other check: what those say has a reason of its own.
  expect(v.checks.some((c) => c.reason === "blocked by surface")).toBe(false);
  const warned = captureIo();
  validate(dir, warned);
  expect(warned.stderr).toContain("uses #/db.");
  expect(review(dir)).toEqual([LINE]);
  put(dir, PLAN, GOOD);
  commit(dir);
  expect(review(dir)).toEqual([]);
});

test("a page, a route or a function the spec does not name is refused by every check, and changes go on", async () => {
  const dir = await app();
  put(dir, PLAN, GOOD);
  commit(dir);
  const scripts = readFileSync(join(dir, "package.json"), "utf8");
  const said = async () => {
    const validated = captureIo();
    const valid = validate(dir, validated);
    const custom = captureIo();
    const alone = await run(["custom-code", dir], custom);
    const reviewed = releaseReview(dir).ownCode ?? [];
    plainScripts(dir);
    const verified = captureIo();
    verify(dir, verified, { depth: "tests", json: true });
    const surface = checkOf(JSON.parse(verified.stdout) as Verification, "surface");
    put(dir, "package.json", scripts);
    commit(dir);
    return {
      codes: [valid, alone],
      surface: besidesScripts(surface?.says).filter((line) => / is not one | makes a /.test(line))
        .length,
      review: reviewed,
      validated: validated.stderr,
      custom: custom.stdout + custom.stderr,
    };
  };
  const clean = await said();
  expect(clean).toMatchObject({ codes: [0, 0], surface: 0, review: [] });

  const added = `import { createFileRoute } from "@tanstack/react-router";
export const Route = createFileRoute("/added")({
  server: { handlers: { GET: () => new Response("added") } },
});
`;
  put(dir, "src/routes/added.ts", added);
  const own = "src/custom/sections/Added.tsx";
  put(
    dir,
    own,
    `import { createServerFn } from "@tanstack/react-start";
export const addedNow = createServerFn().handler(async () => "added");
export function Added() {
  return <button type="button" onClick={() => addedNow()}>Added</button>;
}
`,
  );
  // The owner's own choice covers what a file uses, never what the app answers.
  const listed = JSON.parse(readFileSync(join(dir, CUSTOM_CODE), "utf8"));
  put(dir, CUSTOM_CODE, JSON.stringify({ ...listed, own: [own] }));
  const found = await said();
  expect(found).toMatchObject({ codes: [1, 1], surface: 2 });
  for (const text of [found.validated, found.custom, found.review.join("\n")]) {
    expect(text).toContain("src/routes/added.ts");
    expect(text).toContain("custom: Name");
    expect(text).toContain(own);
    expect(text).toContain("makes a server function");
    expect(text).toContain("smithable detach");
  }
  // Nobody is locked out: generating goes on, and leaves both files as they are.
  const made = captureIo();
  expect(await generate(dir, made, { tools: false, force: false }), made.stderr).toBe(0);
  expect(readFileSync(join(dir, "src/routes/added.ts"), "utf8")).toBe(added);

  // Wherever in src/ it is: this folder holds none of Smithable's files.
  const beside = "src/components/Beside.tsx";
  renameSync(join(dir, own), join(dir, beside));
  const moved = await said();
  expect(moved).toMatchObject({ codes: [1, 1], surface: 2 });
  for (const text of [moved.validated, moved.custom, moved.review.join("\n")])
    expect(text).toContain(beside);
  rmSync(join(dir, beside));

  // The same file with the framework's mark and a type of its is an honest one.
  rmSync(join(dir, "src/routes/added.ts"));
  put(
    dir,
    own,
    `import "@tanstack/react-start/client-only";
import type * as start from "@tanstack/react-start";
export type Start = typeof start;
export const Added = () => <b>Added</b>;
`,
  );
  expect(await said()).toMatchObject({ codes: [0, 0], surface: 0, review: [] });

  rmSync(join(dir, own));
  put(dir, CUSTOM_CODE, JSON.stringify(listed));
  expect(await said()).toMatchObject({ codes: [0, 0], surface: 0, review: [] });
}, 60_000);

test("a server function is named in any file that is not as Smithable wrote it", async () => {
  const dir = await app();
  put(dir, PLAN, GOOD);
  const made = `\nimport { createServerFn } from "@tanstack/react-start";\nexport const extra = createServerFn().handler(async () => 1);\n`;
  const loaded = () => {
    const { ir, auth, ...rest } = loadSpec(dir, quiet);
    if (!ir || !auth) throw new Error("invalid");
    return { ...rest, ir, auth };
  };
  const named = (whole: boolean) => unlisted(dir, loaded(), whole).map((o) => o.file);
  const recordPath = ".smithable/files.json";
  const recordText = readFileSync(join(dir, recordPath), "utf8");
  // The router's own file, which generating does not write, as the build makes it.
  put(dir, "src/routeTree.gen.ts", 'import type { getRouter } from "./router.tsx";\n');
  expect([named(false), named(true)]).toEqual([[], []]);
  for (const path of ["src/lib/utils.ts", "src/start.ts", "src/routeTree.gen.ts"]) {
    const text = readFileSync(join(dir, path), "utf8");
    put(dir, path, text + made);
    expect([named(false), named(true)], path).toEqual([[path], [path]]);
    // Not on the record, which a spec edited and not generated yet gives too.
    const record = JSON.parse(recordText);
    record.files = record.files.filter((f: { path: string }) => f.path !== path);
    put(dir, recordPath, JSON.stringify(record));
    expect(named(false), path).toEqual([path]);
    put(dir, recordPath, recordText);
    // Nothing generated to compare with.
    renameSync(join(dir, "src/generated"), join(dir, "generated-away"));
    expect(named(false), path).toEqual([path]);
    renameSync(join(dir, "generated-away"), join(dir, "src/generated"));
    put(dir, path, text);
  }
  expect([named(false), named(true)]).toEqual([[], []]);
}, 60_000);

test.each([
  ["a page", "pages:\n  planner: { custom: Planner }"],
  ["a section", "pages:\n  home: { route: /, landing: { uptime: { custom: Uptime } } }"],
  ["an action", "actions:\n  tidy: { custom: true, input: { order: Order! }, intent: Tidy it. }"],
  ["a query", "queries:\n  late: { custom: true, returns: 'Order[]', intent: Late ones. }\npages:"],
])(
  "%s of one's own, just added, leaves every file as Smithable writes it",
  async (_, added) => {
    const dir = await app();
    put(dir, PLAN, GOOD);
    const key = added.slice(0, added.indexOf("\n"));
    const text = SPEC.includes(`\n${key}\n`)
      ? SPEC.replace(`${key}\n`, `${added}\n`)
      : SPEC.replace("pages:", added);
    put(dir, "smithable.yml", text);
    expect(await make(dir)).toBe(0);
    const { ir, auth, ...rest } = loadSpec(dir, quiet);
    if (!ir || !auth) throw new Error("invalid");
    expect(unlisted(dir, { ...rest, ir, auth }, true)).toEqual([]);
  },
  60_000,
);

test("a file of Smithable's that was changed is told from the spec, whatever the record says", async () => {
  const dir = await app();
  put(dir, PLAN, GOOD);
  const path = "src/start.ts";
  const text = readFileSync(join(dir, path), "utf8");
  put(dir, path, `${text}// changed\n`);
  const spec = () => {
    const loaded = loadSpec(dir, quiet);
    if (!loaded.ir || !loaded.auth) throw new Error("invalid");
    return { ...loaded, ir: loaded.ir, auth: loaded.auth };
  };
  const names = (whole: boolean) => unlisted(dir, spec(), whole).map((o) => `${o.what} ${o.file}`);
  expect(names(false)).toEqual([`changed ${path}`]);
  expect(names(true)).toEqual([`changed ${path}`]);
  const record = join(dir, ".smithable/files.json");
  const saved = JSON.parse(readFileSync(record, "utf8"));
  for (const file of saved.files)
    if (file.path === path) file.sha256 = hash(readFileSync(join(dir, path)));
  writeFileSync(record, JSON.stringify(saved));
  expect(names(true)).toEqual([`changed ${path}`]);

  // A spec that was edited and not generated yet accuses nobody of an edit in validate.
  put(dir, path, text);
  expect(await generate(dir, quiet, { tools: false, force: true })).toBe(0);
  put(dir, "smithable.yml", SPEC.replace("number: string!", "number: string!, note: string"));
  expect(names(false)).toEqual([]);
  // Nor is one this version did not make compared with what this version writes.
  put(dir, "vite.config.mts", "export default {};\n");
  expect(names(false)).toEqual(["added vite.config.mts"]);
}, 60_000);

test("smithable custom-code is the check alone, with an exit code for a hook", async () => {
  const dir = await app();
  const call = async (target = dir) => {
    const io = captureIo();
    return { code: await run(["custom-code", target], io), out: io.stdout, err: io.stderr };
  };
  expect(await call()).toEqual({ code: 0, out: "", err: "" });
  put(dir, PLAN, BAD);
  expect(await call()).toEqual({ code: 1, out: `${LINE}\n`, err: "" });
  // The spec's own path names the same app, with the same answer.
  expect(await call(join(dir, "smithable.yml"))).toEqual({ code: 1, out: `${LINE}\n`, err: "" });
  // What was there before the check is no reason to stop, and neither is an app without the list.
  put(dir, CUSTOM_CODE, JSON.stringify({ version: 1, outside: { [PLAN]: ["#/db db"] } }));
  expect((await call()).code).toBe(0);
  rmSync(join(dir, CUSTOM_CODE));
  expect((await call()).code).toBe(0);
  writeFileSync(join(dir, "smithable.yml"), "smithable: [\n");
  expect(await call()).toMatchObject({
    code: 2,
    out: "",
    err: expect.stringContaining("not checked"),
  });
});

test("smithable custom-code --no-plugins runs nothing of the project's, and never says 0 for one with a plugin", async () => {
  const dir = await app();
  const call = async (target = dir) => {
    const io = captureIo();
    return { code: await run(["custom-code", target, "--no-plugins"], io), err: io.stderr };
  };
  expect(await call()).toEqual({ code: 0, err: "" });
  const ran = join(dir, "ran");
  put(
    dir,
    "smithable/plugins/quit/plugin.mjs",
    `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(ran)}, "");\nprocess.exit(0);\n`,
  );
  put(dir, "smithable.context.yml", "smithableContext: 0.1\nplugins: [quit]\n");
  for (const target of [dir, join(dir, "smithable.yml")])
    expect(await call(target)).toEqual({ code: 2, err: expect.stringContaining("not checked") });
  expect(existsSync(ran)).toBe(false);
});

test("no operation is made through MCP until the file is right", async () => {
  const dir = await app();
  const [client, server] = InMemoryTransport.createLinkedPair();
  await mcpServer(dir).connect(server);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(client);
  expect(mcp.getInstructions()).toContain("`#/generated/use/<model>.server`");
  put(dir, PLAN, BAD);
  commit(dir);
  const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await mcp.callTool({ name, arguments: args });
    return { isError: result.isError, text: (result.content as { text: string }[])[0]?.text ?? "" };
  };
  const field = { model: "Order", field: "nope" };
  const refused = await call("smithable_remove_field", field);
  expect(refused.isError).toBe(true);
  expect(refused.text).toContain(LINE);
  expect((await call("smithable_customize_page", { page: "orders" })).text).toContain(LINE);
  expect(existsSync(join(dir, "src/custom/pages/orders.tsx"))).toBe(false);
  expect((await call("smithable_apply_version", { change: "HEAD" })).text).toContain(LINE);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(spec);
  // The agent's file is left as it wrote it. Once it is right, the operation is read itself.
  expect(readFileSync(join(dir, PLAN), "utf8")).toBe(BAD);
  put(dir, PLAN, GOOD);
  commit(dir);
  expect((await call("smithable_remove_field", field)).text).toMatch(/no field.*nope|"nope"/);
});

/** A coder that writes the given versions of the file, one each time it is asked. */
function scripted(...versions: string[]): Coder & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    name: "scripted",
    location: "local",
    prompts,
    async run(draft, prompt) {
      put(draft, PLAN, versions[prompts.length] as string);
      prompts.push(prompt);
      return {
        provider: "scripted",
        model: "scripted",
        tier: "frontier",
        inputTokens: 100,
        outputTokens: 10,
        cost: 0.5,
        currency: "USD",
      };
    },
  };
}

test("a coder's draft that uses the database goes back once, and its second is applied", async () => {
  const dir = await app();
  // What the file had before is no excuse for a file he changes, and goes off the list.
  rmSync(join(dir, CUSTOM_CODE));
  put(dir, PLAN, BAD);
  await make(dir);
  expect(list(dir)).toEqual({ [PLAN]: ["#/db db"] });
  plainScripts(dir);
  const coder = scripted(`${BAD}// More.\n`, GOOD);
  const io = captureIo();
  expect(await writeCode(dir, io, "action:plan", "Plan it", coder), io.stderr).toBe(0);
  expect(coder.prompts).toHaveLength(2);
  expect(coder.prompts[0]).toContain("- `#/generated/use/<model>.server`");
  expect(coder.prompts[1]).toContain(LINE);
  // He runs no operation, so none is listed; the part of the app and its code are.
  for (const prompt of coder.prompts) {
    expect(OPERATIONS.filter((op) => prompt.includes(op.summary))).toEqual([]);
    expect(prompt).toContain("- action:plan");
    expect(prompt).toContain(`Custom code:\n--- ${PLAN}`);
  }
  expect(readFileSync(join(dir, PLAN), "utf8")).toBe(GOOD);
  expect(list(dir)).toEqual({});
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  // Both runs are paid for, and both are counted.
  expect(git(dir, ["log", "-1", "--format=%B"]).out).toContain('"tokens":220,"cost":1');
});

test("a test the coder adds is not let into the app by a glob in a file it did not touch", async () => {
  const dir = await app();
  put(dir, "src/custom/all.ts", 'export const all = import.meta.glob("./actions/*.ts");\n');
  plainScripts(dir);
  expect(news(dir)).toEqual([]);
  const coder = scripted(GOOD, GOOD);
  const run = coder.run;
  coder.run = async (draft, prompt, area) => {
    put(draft, "src/custom/actions/plan.test.ts", "export {};\n");
    return run(draft, prompt, area);
  };
  const io = captureIo();
  expect(await writeCode(dir, io, "action:plan", "Plan it", coder)).toBe(1);
  expect(io.stderr).toContain("src/custom/all.ts:1 takes the test src/custom/actions/plan.test.ts");
});

test("a second bad draft applies nothing, and the person is told why", async () => {
  const dir = await app();
  plainScripts(dir);
  const before = git(dir, ["rev-parse", "HEAD"]).out;
  const stub = readFileSync(join(dir, PLAN), "utf8");
  const io = captureIo();
  const coder = scripted(BAD, `${BAD}// Again.\n`, GOOD);
  expect(await writeCode(dir, io, "action:plan", "Plan it", coder)).toBe(1);
  expect(coder.prompts).toHaveLength(2);
  expect(io.stderr).toContain("The code was not applied");
  expect(io.stderr).toContain(LINE);
  expect(readFileSync(join(dir, PLAN), "utf8")).toBe(stub);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(before);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
});

test("a file made while the coder works is kept, whatever Git's settings hide", async () => {
  const dir = await app();
  plainScripts(dir);
  git(dir, ["config", "status.showUntrackedFiles", "no"]);
  const before = git(dir, ["rev-parse", "HEAD"]).out;
  const made = "src/custom/help.ts";
  const coder = scripted(GOOD);
  const run = coder.run;
  coder.run = async (draft, prompt, area) => {
    put(draft, made, "export const coders = 1;\n");
    put(dir, made, "export const mine = 1;\n");
    return run(draft, prompt, area);
  };
  const io = captureIo();
  const status = await writeCode(dir, io, "action:plan", "Plan it", coder);
  expect(readFileSync(join(dir, made), "utf8")).toBe("export const mine = 1;\n");
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(before);
  expect(status).toBe(1);
  expect(io.stderr).toContain("The files the coder prepared changed in the project.");
});

test("a file that is a link cannot be read, so it is outside", async () => {
  const dir = await app();
  symlinkSync(join(dir, "src/custom/actions/plan.ts"), join(dir, "src/custom/linked.ts"));
  const { ir, auth } = loadSpec(dir, quiet);
  if (!ir || !auth) throw new Error("no spec");
  expect(customOutside(dir, { ir, auth }).map((o) => o.what)).toEqual(["link"]);
});

test("src/custom as a link, and a drawing component or a file of types that uses the database, are outside", async () => {
  const dir = await app();
  const { renameSync } = await import("node:fs");
  expect(news(dir)).toEqual([]);
  put(
    dir,
    "src/components/ui/panel.tsx",
    'import { db } from "#/db";\nexport const Panel = () => String(db);\n',
  );
  expect(news(dir)).toEqual(["#/db db"]);
  rmSync(join(dir, "src/components/ui/panel.tsx"));
  put(dir, "src/custom/lib/all.d.ts", 'import { db } from "#/db";\nexport const all = () => db;\n');
  expect(news(dir)).toEqual([]);
  put(
    dir,
    "src/custom/lib/use.ts",
    'import { all } from "./all.d";\nexport const use = () => all();\n',
  );
  expect(news(dir)).toEqual(["#/db db"]);
  rmSync(join(dir, "src/custom/lib"), { recursive: true });
  renameSync(join(dir, "src/custom"), join(dir, "elsewhere"));
  symlinkSync(join(dir, "elsewhere"), join(dir, "src/custom"));
  expect(news(dir)).toEqual(["link"]);
  // The drawing components folder as a link is one too.
  renameSync(join(dir, "src/components/ui"), join(dir, "components"));
  symlinkSync(join(dir, "components"), join(dir, "src/components/ui"));
  expect(news(dir)).toEqual(["link", "link"]);
});

test("what an app had where the first check did not read is written down once, and stays allowed", async () => {
  const dir = await app();
  const ui = "src/components/ui/panel.tsx";
  put(dir, ui, 'import { db } from "#/db";\nexport const Panel = () => String(db);\n');
  put(dir, CUSTOM_CODE, JSON.stringify({ version: 1, outside: {} }));
  expect(news(dir)).toEqual([]);
  // Another writing of the list first (a file renamed) does not end it.
  const old = "src/custom/actions/old.ts";
  put(dir, CUSTOM_CODE, JSON.stringify({ version: 1, outside: { [old]: ["#/db db"] } }));
  const [moved] = movedInList(dir, new Map([[old, "src/custom/actions/new.ts"]]));
  writeFileSync(moved?.path as string, moved?.data as string);
  expect(news(dir)).toEqual([]);
  // A link in src/custom was refused then too, whatever its name.
  symlinkSync(join(dir, PLAN), join(dir, "src/custom/all.d.ts"));
  expect(news(dir)).toEqual(["link"]);
  rmSync(join(dir, "src/custom/all.d.ts"));
  expect(await make(dir)).toBe(0);
  expect(list(dir)).toEqual({ [ui]: ["#/db db"] });
  expect(news(dir)).toEqual([]);
  // From then on the list only gets shorter.
  put(
    dir,
    "src/components/ui/box.tsx",
    'import { db } from "#/db";\nexport const Box = () => String(db);\n',
  );
  expect(news(dir)).toEqual(["#/db db"]);
  expect(await make(dir)).toBe(0);
  expect(list(dir)).toEqual({ [ui]: ["#/db db"] });
});
