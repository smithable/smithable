import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Work } from "@smithable/ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { builtText, estimateFor, estimateText } from "./build-estimate.js";
import { buildOffer, buildRest } from "./build-work.js";
import { type Coder, writeCode } from "./code.js";
import { generate } from "./generate.js";
import { git } from "./git.js";
import { exec } from "./io.js";
import { projectRevision } from "./project-revision.js";
import { redo } from "./redo.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undo } from "./undo.js";

// The app's type check and its tests: green unless a file they would run says "broken".
vi.mock("./io.js", async (original) => ({
  ...(await original<typeof import("./io.js")>()),
  exec: vi.fn((_command: string, args: string[], dir: string) =>
    args[0] === "test" &&
    existsSync(join(dir, PLANNER)) &&
    readFileSync(join(dir, PLANNER), "utf8").includes("broken")
      ? 1
      : 0,
  ),
}));

const SPEC = `smithable: 0.1
app: { name: Shop }
models:
  Order: { fields: { number: string!, status: open | closed } }
pages:
  orders: { crud: Order }
`;
const ROUTE = "src/custom/actions/plan-route.ts";
const PLANNER = "src/custom/pages/Planner.tsx";
const WORK: Work[] = [
  {
    does: "Orders the stops by a map service.",
    place: "action",
    at: "action:planRoute",
    steps: [{ op: "addAction", args: { action: "planRoute", intent: "Order the stops." } }],
  },
  {
    does: "Shows the stops on a map.",
    place: "page",
    at: "page:planner",
    steps: [{ op: "addCustomPage", args: { page: "planner", component: "Planner" } }],
  },
];
const ASK = "Plan the route and show it";

beforeEach(() => vi.stubEnv("SMITHABLE_AI_POLICY", "best-available"));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.mocked(exec).mockClear();
});

const put = (dir: string, path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
};

/** An app as this version makes it; its packages are not installed. */
async function app(): Promise<string> {
  const dir = tempDir("smithable-build-");
  put(dir, "smithable.yml", SPEC);
  put(dir, "smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  expect(
    await generate(dir, { out: () => {}, err: () => {} }, { tools: false, force: false }),
  ).toBe(0);
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: the app"]);
  return dir;
}

/** A coder that adds a line to the file the prompt names, and says what it cost. */
function coder(cost = 0.5, line: (path: string) => string = () => "// Written.\n") {
  const prompts: string[] = [];
  const saw: boolean[] = [];
  const it: Coder = {
    name: "stand-in",
    location: "local",
    async run(draft, prompt) {
      prompts.push(prompt);
      const path = /implemented in (\S+)\.\n/.exec(prompt)?.[1] ?? "";
      saw.push(existsSync(join(draft, path)));
      const more = line(path);
      if (more) put(draft, path, `${readFileSync(join(draft, path), "utf8")}${more}`);
      return {
        provider: "stand-in",
        model: "stand-in",
        tier: "frontier",
        inputTokens: 1,
        outputTokens: 1,
        cost,
        currency: "USD",
      };
    },
  };
  return { it, prompts, saw };
}
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const text = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");

test("two places and what adds them are one change, and one undo takes both back", async () => {
  const dir = await app();
  const before = head(dir);
  const { it, prompts, saw } = coder();
  const io = captureIo();
  expect(await buildRest(dir, io, ASK, WORK, projectRevision(dir), { coder: it }), io.stderr).toBe(
    0,
  );
  // Each is asked for by itself, in the copy where its place already is.
  expect(saw).toEqual([true, true]);
  expect(prompts[0]).toContain(`Part: action:planRoute, implemented in ${ROUTE}.`);
  expect(prompts[1]).toContain(`Part: page:planner, implemented in ${PLANNER}.`);
  expect(prompts[1]).toContain("Shows the stops on a map.");
  expect(git(dir, ["rev-list", "--count", `${before}..HEAD`]).out).toBe("1");
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(text(dir, "smithable.yml")).toContain("planRoute");
  expect(vi.mocked(exec).mock.calls.map(([, [what]]) => what)).toEqual([
    "typecheck",
    "typecheck",
    "test",
  ]);
  expect(io.stderr).toBe("");
  expect(text(dir, ROUTE)).toContain("// Written.");
  expect(text(dir, PLANNER)).toContain("// Written.");
  expect(io.stdout).toContain("It took 1 minute. It cost $1.00, as the coder reported it.");
  // Made again it would be the places without their code: that is refused, not done.
  expect(await undo(dir, captureIo())).toBe(0);
  expect(text(dir, "smithable.yml")).toBe(SPEC);
  expect(existsSync(join(dir, ROUTE))).toBe(false);
  expect(existsSync(join(dir, PLANNER))).toBe(false);
  const again = captureIo();
  expect(await redo(dir, again)).toBe(1);
  expect(again.stderr).toContain("make it again");
});

test("a second place that fails leaves nothing of the first", async () => {
  const dir = await app();
  const before = head(dir);
  const fails: [string, (path: string) => string][] = [
    ["The tests failed", (path) => (path === PLANNER ? "// broken\n" : "// Written.\n")],
    ["changed nothing for page:planner", (path) => (path === PLANNER ? "" : "// Written.\n")],
    [
      "uses or changes what it may not",
      (path) => (path === PLANNER ? 'import { db } from "#/db";\nvoid db;\n' : "// Written.\n"),
    ],
  ];
  for (const [says, line] of fails) {
    const io = captureIo();
    expect(
      await buildRest(dir, io, ASK, WORK, projectRevision(dir), { coder: coder(0.5, line).it }),
    ).toBe(1);
    expect(io.stderr).toContain(says);
    expect(head(dir)).toBe(before);
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
    expect(text(dir, "smithable.yml")).toBe(SPEC);
    expect(existsSync(join(dir, ROUTE))).toBe(false);
  }
});

test("code that fails the type check never reaches the app (T4896)", async () => {
  const dir = await app();
  const before = head(dir);
  const seen: [string, boolean, string][] = [];
  const say =
    (code: number) =>
    (_command: string, [what = ""]: string[], at: string) => {
      // What a preview would show at that moment.
      seen.push([
        `${what} in the ${at === dir ? "app" : "copy"}`,
        existsSync(join(at, ROUTE)),
        `${existsSync(join(dir, ROUTE))} ${git(dir, ["status", "--porcelain"]).out}`,
      ]);
      return what === "typecheck" ? code : 0;
    };
  vi.mocked(exec).mockImplementationOnce(say(2));
  const io = captureIo();
  const build = () => buildRest(dir, io, ASK, WORK, projectRevision(dir), { coder: coder().it });
  expect(await build()).toBe(1);
  expect(seen).toEqual([["typecheck in the copy", true, "false "]]);
  expect(io.stderr).toContain("The type check failed with the new code. Nothing was changed.");
  expect(head(dir)).toBe(before);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  // Nor does code that is another when the check is done than when it began.
  const swapped = (_command: string, _args: string[], at: string) => {
    put(at, ROUTE, "export const other = 1;\n");
    return 0;
  };
  vi.mocked(exec).mockImplementationOnce(swapped);
  expect(await build()).toBe(1);
  expect(io.stderr).toContain("The code changed in the coder's copy while it was checked.");
  expect(head(dir)).toBe(before);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  // A check that failed is what is told, also when the code cannot be read again after it.
  const unreadable = (_command: string, _args: string[], at: string) => {
    rmSync(join(at, ROUTE));
    mkdirSync(join(at, ROUTE));
    return 2;
  };
  vi.mocked(exec).mockImplementationOnce(unreadable);
  const failed = "The type check failed with the new code. Nothing was changed.";
  const told = io.stderr.split(failed).length;
  expect(await build()).toBe(1);
  expect(io.stderr.split(failed).length).toBe(told + 1);
  expect(head(dir)).toBe(before);
  // One that passes there is checked once more in the app, which has the copy's files to the byte,
  // the generated ones too, and is put back when the app has come to differ.
  const trees: string[] = [];
  const tree = (code: number) => (command: string, args: string[], at: string) => {
    git(at, ["add", "-A"]);
    // Its own list of files says which empty ones it wrote, and only the copy had any.
    const files = git(at, ["ls-files", "-s"]).out.split("\n");
    trees.push(files.filter((line) => !line.endsWith("\t.smithable/files.json")).join("\n"));
    git(at, ["reset", "-q"]);
    return say(code)(command, args, at);
  };
  vi.mocked(exec).mockImplementationOnce(tree(0)).mockImplementationOnce(tree(2));
  expect(await build()).toBe(1);
  expect(trees[0]).toContain("src/generated/");
  expect(trees[1]).toBe(trees[0]);
  expect(head(dir)).toBe(before);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  seen.length = 1;
  for (let i = 0; i < 3; i++) vi.mocked(exec).mockImplementationOnce(say(0));
  expect(await build(), io.stderr).toBe(0);
  expect(seen.slice(1).map(([where, there]) => [where, there])).toEqual([
    ["typecheck in the copy", true],
    ["typecheck in the app", true],
    ["test in the app", true],
  ]);
});

test("a later place that puts an earlier one's file back, or writes elsewhere, is no build", async () => {
  const dir = await app();
  const before = head(dir);
  const { it } = coder();
  const runs: [string, (draft: string) => void][] = [
    ["for action:planRoute", (draft) => git(draft, ["checkout", "-q", "HEAD", "--", ROUTE])],
    ["for action:planRoute", (draft) => rmSync(join(draft, ROUTE))],
    [
      "for page:planner",
      (draft) => {
        git(draft, ["checkout", "-q", "HEAD", "--", PLANNER]);
        put(draft, "src/custom/other.ts", "export const other = 1;\n");
      },
    ],
  ];
  for (const [says, then] of runs) {
    const back: Coder = {
      ...it,
      async run(draft, prompt, area) {
        const usage = await it.run(draft, prompt, area);
        if (prompt.includes("Part: page:planner")) then(draft);
        return usage;
      },
    };
    const io = captureIo();
    expect(await buildRest(dir, io, ASK, WORK, projectRevision(dir), { coder: back })).toBe(1);
    expect(io.stderr).toContain(`The coder changed nothing ${says}`);
    expect(head(dir)).toBe(before);
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  }
});

test("a cost only one of the runs reports is unknown, and a log that cannot be written ends nothing", async () => {
  const dir = await app();
  const { it } = coder();
  // The log's place is taken by a folder.
  mkdirSync(join(dir, "data/.smithable/builds.jsonl"), { recursive: true });
  const partly: Coder = {
    ...it,
    async run(draft, prompt, area) {
      const usage = await it.run(draft, prompt, area);
      return prompt.includes("Part: page:planner") ? { ...usage, cost: 0 } : usage;
    },
  };
  const io = captureIo();
  expect(
    await buildRest(dir, io, ASK, WORK, projectRevision(dir), { coder: partly }),
    io.stderr,
  ).toBe(0);
  expect(io.stdout).toContain("I don't know what it cost.");
  expect(git(dir, ["log", "-1", "--format=%b"]).out).toContain('"cost":0,');
});

test("code written on the way to the rest says what it left, and is not written on another app", async () => {
  const dir = await app();
  const { it, prompts } = coder();
  const add = [{ op: "addAction", args: { action: "planRoute", intent: "Orders the stops." } }];
  const one = [{ does: "It.", place: "action" as const, at: "action:planRoute", steps: add }];
  const first = captureIo();
  expect(
    await buildRest(dir, first, ASK, one, projectRevision(dir), { coder: it }),
    first.stderr,
  ).toBe(0);
  const left = vi.fn();
  const on = { revision: projectRevision(dir), left };
  const more = captureIo();
  expect(await writeCode(dir, more, "action:planRoute", "More", it, on), more.stderr).toBe(0);
  expect(left.mock.calls).toEqual([[projectRevision(dir)]]);
  const io = captureIo();
  expect(await writeCode(dir, io, "action:planRoute", "More", it, on)).toBe(1);
  expect(io.stderr).toContain("The app changed meanwhile");
  expect(prompts).toHaveLength(2);
});

test("a plan of another app than the one there now is not built", async () => {
  const dir = await app();
  const base = projectRevision(dir);
  put(dir, "note.txt", "x");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: another change"]);
  const { it, prompts } = coder();
  const io = captureIo();
  expect(await buildRest(dir, io, ASK, WORK, base, { coder: it })).toBe(1);
  expect(io.stderr).toContain("The app changed since this plan was made");
  expect(prompts).toEqual([]);
});

test("it is offered only where a coder may write it, with what it adds", async () => {
  const dir = await app();
  const { it } = coder();
  expect(buildOffer(dir, WORK, ASK, undefined)).toBeUndefined();
  expect(buildOffer(dir, [], ASK, it)).toBeUndefined();
  expect(buildOffer(dir, [{ does: "Something.", place: "action" }], ASK, it)).toBeUndefined();
  const offer = buildOffer(dir, WORK, ASK, it);
  expect(offer?.adds).toHaveLength(2);
  expect(offer?.estimate).toContain("too few earlier builds");
  vi.stubEnv("SMITHABLE_AI_POLICY", "local-only");
  expect(buildOffer(dir, WORK, ASK, { ...it, location: "elsewhere" })).toBeUndefined();
});

test("an estimate is this app's own builds of the same kinds: none from two, a range from three", async () => {
  const dir = await app();
  const build = (minutes: number, cost: number, places: string[]) =>
    git(dir, [
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      `smithable: Build custom code: it\n\nSmithable-Code: ${JSON.stringify({ files: [], places })}\nSmithable-Duration: ${minutes * 60_000} ms\nSmithable-AI: ${JSON.stringify({ tier: "frontier", cost, currency: "USD" })}\n`,
    ]);
  build(10, 0.4, ["action:a"]);
  build(25, 1.2, ["action:b"]);
  build(90, 9, ["page:c"]);
  build(80, 9, ["action:a", "page:c"]);
  expect(estimateFor(dir, ["action:new"])).toBeUndefined();
  build(12, 0.8, ["action:c"]);
  const three = estimateFor(dir, ["action:new"]);
  expect(three).toEqual({
    minutes: [10, 25],
    cost: { from: 0.4, to: 1.2, currency: "USD" },
    of: 3,
  });
  expect(estimateText(three)).toBe(
    "Estimate: 10 to 25 minutes, from 3 earlier builds like it in this app (failed ones are not counted). That is the build, not the time to read and try it afterwards. Cost: $0.40 to $1.20, as the coder reported it; a bill may differ.",
  );
  // What it took is said beside what was said before it, the cost too.
  expect(builtText({ ms: 30 * 60_000, cost: { amount: 2, currency: "USD" } }, three)).toBe(
    "It took 30 minutes (the estimate was 10 to 25 minutes). It cost $2.00, as the coder reported it (the estimate was $0.40 to $1.20).",
  );
  // One that reported no cost leaves it unknown, never zero; one that failed is said.
  build(11, 0, ["action:d"]);
  await buildRest(dir, captureIo(), ASK, WORK.slice(0, 1), projectRevision(dir), {
    coder: coder(0, () => "").it,
  });
  const four = estimateFor(dir, ["action:new"]);
  expect(four).toEqual({ minutes: [10, 25], of: 4, failed: 1 });
  expect(estimateText(four)).toContain("(1 more failed)");
  expect(estimateText(four)).toContain("I don't know what it costs.");
});
