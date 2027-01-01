import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { checkOf, type Verification } from "@smithable/core";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { type Coder, writeCode } from "./code.js";
import { CUSTOM_CODE, customNew, ownFiles, withoutGone } from "./custom-code.js";
import { generate } from "./generate.js";
import { git } from "./git.js";
import { mcpServer } from "./mcp.js";
import { releaseReview } from "./release-review.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { loadSpec } from "./validate.js";
import { verify } from "./verify.js";

// An owner's own files (docs/design/custom-code-surface.md §5).
const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Order: { fields: { number: string! } }
actions:
  plan: { custom: true, input: { order: Order! }, intent: Plan it. }
  ship: { custom: true, input: { order: Order! }, intent: Ship it. }
pages:
  orders: { crud: Order, actions: [plan, ship] }
`;
const PLAN = "src/custom/actions/plan.ts";
const SHIP = "src/custom/actions/ship.ts";
const MERGE = "src/custom/merge.ts";
const DIRECT = 'import { db } from "#/db";\n\nexport const merge = () => db;\n';
const quiet = { out: () => {}, err: () => {} };

const put = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};
const read = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const commit = (dir: string) => {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: a step of the test"]);
};
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const make = (dir: string) => generate(dir, quiet, { tools: false, force: false });
const news = (dir: string, options?: { refusesOwn: boolean }) => {
  const { ir, auth } = loadSpec(dir, quiet);
  if (!ir || !auth) throw new Error("no spec");
  return customNew(dir, { ir, auth }, options)?.map((o) => `${o.file} ${o.what}`);
};
const call = async (...args: string[]) => {
  const io = captureIo();
  return { code: await run(args, io), out: io.stdout, err: io.stderr };
};
const own = (dir: string, ...args: string[]) => call("own", ...args, "--dir", dir);
const surface = (dir: string) => {
  const io = captureIo();
  verify(dir, io, { depth: "tests", json: true });
  return checkOf(JSON.parse(io.stdout) as Verification, "surface");
};

/** Scripts that pass by themselves: nothing is installed here. */
const plainScripts = (dir: string) => {
  const scripts = { typecheck: "node -v", test: "node -v" };
  put(dir, "package.json", JSON.stringify({ name: "shop", scripts }));
  commit(dir);
};

/** An app with a file that uses the database. */
async function app(): Promise<string> {
  const dir = tempDir("smithable-own-");
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  expect(await make(dir)).toBe(0);
  put(dir, MERGE, DIRECT);
  git(dir, ["init", "-q"]);
  commit(dir);
  expect(news(dir)).toEqual([`${MERGE} #/db db`]);
  return dir;
}

async function connected(dir: string) {
  const [client, server] = InMemoryTransport.createLinkedPair();
  await mcpServer(dir).connect(server);
  const mcp = new Client({ name: "test", version: "0" });
  await mcp.connect(client);
  return mcp;
}

test("the owner takes a file as their own, is told what it means first, and undo takes it back", async () => {
  const dir = await app();
  const start = head(dir);
  // Without a yes nothing is done, and what it means has been said.
  const asked = await own(dir, MERGE);
  expect(asked).toMatchObject({ code: 1, err: expect.stringContaining("--yes") });
  expect(asked.out).toContain("Its access rules are then yours to keep");
  expect(head(dir)).toBe(start);

  expect(await own(dir, `./${MERGE}`, "--yes")).toMatchObject({ code: 0, err: "" });
  expect(ownFiles(dir)).toEqual([MERGE]);
  expect(news(dir)).toEqual([]);
  expect(git(dir, ["diff", "--name-only", start, "HEAD"]).out).toBe(CUSTOM_CODE);
  expect(git(dir, ["rev-list", "--count", `${start}..HEAD`]).out).toBe("1");
  // Once is enough, and generating keeps it.
  const once = head(dir);
  expect((await own(dir, MERGE, "--yes")).out).toContain("already your own file");
  expect(await make(dir)).toBe(0);
  expect(ownFiles(dir)).toEqual([MERGE]);
  expect(head(dir)).toBe(once);

  // Named each time, and no reason to stop; a host that allows none asks for that.
  const says = `1 file is outside the approved surface by the owner's choice: ${MERGE}.`;
  expect(releaseReview(dir)).toMatchObject({ ownCode: [], ownFiles: [MERGE] });
  expect((await call("custom-code", dir)).code).toBe(0);
  expect(await call("custom-code", dir, "--no-own")).toMatchObject({
    code: 1,
    out: expect.stringContaining(`${MERGE}:1 uses #/db.`),
  });
  // The stand-in for package.json is the one thing verify finds: it is not as Smithable writes it.
  plainScripts(dir);
  expect(surface(dir)?.says).toMatch(
    /^package\.json:1 is not as [^\n]*\n1 file is outside [^\n]*$/,
  );
  expect(surface(dir)?.says).toContain(says);
  // Another file is held as before, and the own one is still named beside it.
  put(dir, PLAN, DIRECT);
  commit(dir);
  expect(news(dir)).toEqual([`${PLAN} #/db db`]);
  expect(surface(dir)).toMatchObject({ state: "failed", says: expect.stringContaining(says) });
  git(dir, ["reset", "-q", "--hard", once]);

  expect((await call("undo", "--dir", dir)).code).toBe(0);
  expect(ownFiles(dir)).toEqual([]);
  expect(news(dir)).toEqual([`${MERGE} #/db db`]);
});

test("a file given back is held to what it was before", async () => {
  const dir = await app();
  // What was there before the check stays let be; what came while it was the owner's own does not.
  rmSync(join(dir, CUSTOM_CODE));
  const made = captureIo();
  expect(await generate(dir, made, { tools: false, force: false }), made.stderr).toBe(0);
  commit(dir);
  const list = read(dir, CUSTOM_CODE);
  expect((await own(dir, MERGE, "--yes")).code).toBe(0);
  put(dir, MERGE, `${DIRECT}export const key = process.env.KEY;\n`);
  commit(dir);
  expect(news(dir)).toEqual([]);
  const back = await own(dir, MERGE, "--back");
  expect(back).toMatchObject({ code: 0, err: "" });
  expect(back.out).toContain(`${MERGE}:4 uses process.env.`);
  expect(back.out).not.toContain("uses #/db");
  expect(news(dir)).toEqual([`${MERGE} process.env`]);
  expect(read(dir, CUSTOM_CODE)).toBe(list);
  expect((await own(dir, MERGE, "--back")).out).toContain("not your own file");
});

test("what a file had before stays written down while it is the owner's own, used or not", async () => {
  const dir = await app();
  rmSync(join(dir, CUSTOM_CODE));
  expect(await make(dir)).toBe(0);
  commit(dir);
  const list = read(dir, CUSTOM_CODE);
  expect((await own(dir, MERGE, "--yes")).code).toBe(0);
  // Without the old use for a while, and generated then.
  put(dir, MERGE, "export const merge = () => 1;\n");
  expect(await make(dir)).toBe(0);
  put(dir, MERGE, `${DIRECT}export const key = process.env.KEY;\n`);
  commit(dir);
  expect((await own(dir, MERGE, "--back")).code).toBe(0);
  expect(read(dir, CUSTOM_CODE)).toBe(list);
  expect(news(dir)).toEqual([`${MERGE} process.env`]);
});

test("a mark is for the file that was there, not for a new one in its place", async () => {
  const dir = await app();
  plainScripts(dir);
  const aside = "src/custom/aside.ts";
  put(dir, aside, DIRECT);
  commit(dir);
  expect((await own(dir, aside, "--yes")).code).toBe(0);
  expect((await own(dir, MERGE, "--yes")).code).toBe(0);
  rmSync(join(dir, aside));
  commit(dir);
  // Smith writes one there again: held to the surface, and not the owner's own afterwards.
  const beside = (text: string) => (draft: string) => {
    put(draft, SHIP, `${read(dir, SHIP)}// Written.\n`);
    put(draft, aside, text);
  };
  const io = captureIo();
  const direct = scripted(beside(DIRECT), beside(DIRECT));
  expect(await writeCode(dir, io, "action:ship", "Ship it", direct)).toBe(1);
  expect(io.stderr).toContain(`${aside}:1 uses #/db`);
  const io2 = captureIo();
  const plain = scripted(beside("export const one = 1;\n"));
  expect(await writeCode(dir, io2, "action:ship", "Ship it", plain), io2.stderr).toBe(0);
  expect(ownFiles(dir)).toEqual([MERGE]);
  put(dir, aside, DIRECT);
  expect(news(dir)).toEqual([`${aside} #/db db`]);
});

test("a page customized in the place of an own file that is gone is held to the surface", async () => {
  const dir = await app();
  const page = "src/custom/pages/orders.tsx";
  put(dir, page, DIRECT);
  commit(dir);
  expect((await own(dir, page, "--yes")).code).toBe(0);
  rmSync(join(dir, page));
  commit(dir);
  expect(withoutGone(dir).map((c) => JSON.parse(c.data).own)).toEqual([undefined]);
  const customized = await call("customize", "page:orders", "--dir", dir);
  expect(customized.code, customized.err).toBe(0);
  expect(ownFiles(dir)).toEqual([]);
});

test("only a file of code that is held to the surface can be the owner's own", async () => {
  const dir = await app();
  put(dir, "src/custom/auth.ts", "export {};\n");
  put(dir, "src/custom/note.md", "x\n");
  symlinkSync(join(dir, PLAN), join(dir, "src/custom/linked.ts"));
  commit(dir);
  const start = head(dir);
  for (const path of [
    "src/custom/auth.ts",
    "src/custom/note.md",
    "src/custom/linked.ts",
    "src/custom/auth.ts/child.ts",
    "src/custom",
    "src/db/index.ts",
    "src/custom/../db/index.ts",
    join(dir, MERGE),
  ])
    expect(await own(dir, path, "--yes"), path).toMatchObject({
      code: 1,
      err: expect.stringContaining("cannot be your own file"),
    });
  expect(await own(dir, "src/custom/none.ts", "--yes")).toMatchObject({
    code: 1,
    err: "There is no file src/custom/none.ts.\n",
  });
  expect((await own(dir)).code).toBe(2);
  expect(head(dir)).toBe(start);
  // One that became a link, or a list with something else in it, excuses nothing.
  const files = ["src/custom/linked.ts", "src/custom/none.ts", 7];
  put(dir, CUSTOM_CODE, JSON.stringify({ version: 1, own: files, outside: {} }));
  expect(ownFiles(dir)).toEqual([]);
  expect(news(dir)).toContain("src/custom/linked.ts link");
  put(dir, CUSTOM_CODE, '{ "own": ');
  expect(news(dir)).toContain(`${MERGE} #/db db`);
});

/** A coder that makes the given changes, one step each time it is asked. */
function scripted(...steps: ((draft: string) => void)[]): Coder & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    name: "scripted",
    location: "local",
    prompts,
    async run(draft, prompt) {
      steps[prompts.length]?.(draft);
      prompts.push(prompt);
      return {
        provider: "scripted",
        model: "scripted",
        tier: "frontier",
        inputTokens: 1,
        outputTokens: 1,
        cost: 0,
        currency: "USD",
      };
    },
  };
}

test("Smith does not write in an owner's own file, and says why", async () => {
  const dir = await app();
  plainScripts(dir);
  expect((await own(dir, PLAN, "--yes")).code).toBe(0);
  const start = head(dir);
  const coder = scripted(() => {});
  const io = captureIo();
  expect(await writeCode(dir, io, "action:plan", "Plan it", coder)).toBe(1);
  expect(coder.prompts).toEqual([]);
  expect(io.stderr).toContain(`${PLAN} is the owner's own file, so Smith does not write in it`);

  // Asked for another file, he may not change, delete or replace it either.
  const good = (draft: string) => put(draft, SHIP, `${read(dir, SHIP)}// Written.\n`);
  for (const touch of [
    (draft: string) => put(draft, PLAN, "export {};\n"),
    (draft: string) => rmSync(join(draft, PLAN), { force: true }),
  ]) {
    const both = (draft: string) => {
      good(draft);
      touch(draft);
    };
    const refused = captureIo();
    const twice = scripted(both, both);
    expect(await writeCode(dir, refused, "action:ship", "Ship it", twice), refused.stderr).toBe(1);
    expect(refused.stderr).toContain("The code was not applied");
    expect(twice.prompts[0]).toContain(`These files are the owner's own: ${PLAN}.`);
    expect(twice.prompts[1]).toContain(`${PLAN}:1 is the owner's own file. Put it back`);
    expect(refused.stderr).toContain("The code was not applied");
    expect(head(dir)).toBe(start);
  }
  // Put back at the second try, the rest is applied.
  const put_back = scripted(
    (draft) => {
      good(draft);
      put(draft, PLAN, "export {};\n");
    },
    (draft) => put(draft, PLAN, read(dir, PLAN)),
  );
  const io2 = captureIo();
  expect(await writeCode(dir, io2, "action:ship", "Ship it", put_back), io2.stderr).toBe(0);
  expect(read(dir, SHIP)).toContain("// Written.");
  expect(ownFiles(dir)).toEqual([PLAN]);
});

test("Smith goes on using an owner's own file where it was used, and starts to nowhere", async () => {
  const dir = await app();
  plainScripts(dir);
  expect((await own(dir, MERGE, "--yes")).code).toBe(0);
  const stub = read(dir, SHIP);
  const starts = [
    'import { merge } from "../merge";\nvoid merge;\n',
    'export * from "#/custom/merge.ts";\n',
    'export const all = import.meta.glob("../*.ts");\n',
    'export type M = typeof import("../merge");\n',
  ];
  for (const text of starts) {
    const step = (draft: string) => put(draft, SHIP, `${stub}${text}`);
    const io = captureIo();
    expect(await writeCode(dir, io, "action:ship", "Ship it", scripted(step, step)), text).toBe(1);
    expect(io.stderr).toContain(`starts to use ${MERGE}, which is the owner's own file.`);
  }
  // Nor by way of a new file, or the sign-in's, which is not held to the list.
  for (const path of ["src/custom/aside.ts", "src/custom/auth.ts"]) {
    const aside = (draft: string) => {
      put(draft, SHIP, `${stub}// More.\n`);
      put(draft, path, 'export { merge } from "./merge";\n');
    };
    const io = captureIo();
    const twice = scripted(aside, aside);
    expect(await writeCode(dir, io, "action:ship", "Ship it", twice), path).toBe(1);
    expect(io.stderr).toContain(`${path}:1 starts to use ${MERGE}`);
  }
  // The owner's file that uses it already is changed, and uses it still.
  put(dir, SHIP, `${stub}${starts[0]}`);
  commit(dir);
  const io = captureIo();
  const more = scripted((draft) => put(draft, SHIP, `${stub}// More.\n${starts[0]}`));
  expect(await writeCode(dir, io, "action:ship", "Ship it", more), io.stderr).toBe(0);
  expect(read(dir, SHIP)).toContain("// More.");
});

test("no MCP client takes a file as the owner's own, nor brings one back by an undo", async () => {
  const dir = await app();
  const mcp = await connected(dir);
  const { tools } = await mcp.listTools();
  expect(tools.filter((t) => /_own(?:_|$)/.test(t.name))).toEqual([]);
  expect(JSON.stringify([tools, mcp.getInstructions()])).not.toMatch(
    /smithable own|custom-code\.json/,
  );
  const undo = async (args = {}) => {
    const result = await mcp.callTool({ name: "smithable_undo", arguments: args });
    return (result.content as { text: string }[])[0]?.text ?? "";
  };
  expect((await own(dir, MERGE, "--yes")).code).toBe(0);
  expect((await own(dir, MERGE, "--back")).code).toBe(0);
  const start = head(dir);
  expect(await undo()).toContain("only the owner undoes that");
  expect(await undo({ confirm: true })).toContain("only the owner undoes that");
  expect(head(dir)).toBe(start);
  expect(ownFiles(dir)).toEqual([]);
  // Nor two at once, where the first takes back the change above it.
  expect((await own(dir, PLAN, "--yes")).code).toBe(0);
  const both = await Promise.all([undo(), undo()]);
  expect(both[0]).toContain(`Undid: Make ${PLAN}`);
  expect(both[1]).toContain("only the owner undoes that");
  expect(ownFiles(dir)).toEqual([]);
  // The owner does.
  expect((await call("undo", "--dir", dir)).code).toBe(0);
  expect(ownFiles(dir)).toEqual([MERGE]);
  // To take the choice itself back only holds the file to more.
  await undo();
  expect(ownFiles(dir)).toEqual([]);
});
