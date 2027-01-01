import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, realpathSync, rmdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { surfaceText } from "@smithable/adapter-tanstack";
import { allowedBy, costOf, type Location, type Usage, withoutOperations } from "@smithable/ai";
import type { SpecIR } from "@smithable/core";
import { buildContext } from "@smithable/index";
import { usageLine } from "./ask.js";
import { logBuild } from "./build-estimate.js";
import { ownedChild } from "./child-shutdown.js";
import { runClaude } from "./claude-code.js";
import {
  CUSTOM_CODE,
  customCodeText,
  customOutside,
  outsideBefore,
  outsideLines,
  ownFiles,
  ownTaken,
  withoutGone,
} from "./custom-code.js";
import { declaredPackages } from "./generate.js";
import { changeRefusal, git, gitRead, historyReady } from "./git.js";
import { exec, type Io } from "./io.js";
import { projectCommand } from "./project-command.js";
import { sayLongWork } from "./project-mutation.js";
import { projectPolicy } from "./project-policy.js";
import { projectRevision } from "./project-revision.js";
import { ProjectWrites, withProjectWrites } from "./project-writes.js";
import { projectIndex } from "./rules.js";
import { type UpdateFirst, updateFirst } from "./runtime-preflight.js";
import {
  childOptions,
  reopenScratchForCleanup,
  scratchDir,
  sealScratch,
  treeBytes,
  treeText,
} from "./secrets.js";
import { scratchPrefix } from "./stale-work.js";
import { copyCoderPackages, removeTree } from "./tree-files.js";
import { askSpec, loadSpec } from "./validate.js";

/**
 * Something that writes code in a project, given instructions: Claude Code, or a command
 * (for tests and other agents). It may try anything; Smithable checks what it changed.
 */
export interface Coder {
  name: string;
  /** Where the project goes when it runs: the AI policy decides whether it may. */
  location: Location;
  /**
   * Runs in `dir`; it should change files only in `area`, e.g. "src/custom", and may run the
   * type check. It runs nothing that executes the project's code (the tests would): Smithable
   * runs those itself afterwards, once the changes are checked.
   */
  run(dir: string, prompt: string, area: string): Promise<Usage>;
}

/** The coder from the environment: SMITHABLE_CODER=claude-code, or a command to run. */
export function coderFromEnv(env: NodeJS.ProcessEnv = process.env): Coder | undefined {
  if (env.SMITHABLE_CODER === "claude-code") return claudeCodeCoder(env.SMITHABLE_CODER_MODEL);
  if (env.SMITHABLE_CODER_COMMAND) return commandCoder(env.SMITHABLE_CODER_COMMAND);
  return undefined;
}

function run(
  command: string,
  args: string[],
  dir: string,
  input?: string,
  env?: Record<string, string>,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const { child } = ownedChild((detached) =>
      spawn(command, args, {
        cwd: dir,
        stdio: ["pipe", "pipe", "pipe"],
        ...childOptions({ ...process.env, ...env }),
        detached,
      }),
    );
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(out) : reject(new Error(out.trim()))));
    // It may end without reading its prompt: its exit says whether it failed.
    child.stdin.on("error", () => {});
    child.stdin.end(input ?? "");
  });
}

/** How long one run of Claude Code as the coder may take: it reads, writes and type-checks. */
const CODER_LIMIT = 1_800_000;

/**
 * Claude Code as the coder, headless in the project: it may read the project, edit only its
 * area, and run only the type check, the tests and the given commands. No MCP servers.
 */
export function claudeCodeCoder(model?: string, limit = CODER_LIMIT): Coder {
  return {
    name: "claude-code",
    location: "elsewhere",
    async run(dir, prompt, area) {
      const done = await runClaude(
        dir,
        prompt,
        [
          "--no-session-persistence",
          "--strict-mcp-config",
          // Only what is allowed below; acceptEdits would accept any edit in the project.
          "--permission-mode",
          "dontAsk",
          "--allowedTools",
          // Reading too stays in the project: plain "Read" would allow any file on the machine.
          "Read(./**)",
          "Glob(./**)",
          "Grep(./**)",
          `Edit(${area}/**)`,
          `Write(${area}/**)`,
          // The type check only: tests run the code the coder wrote, so Smithable runs them.
          "Bash(pnpm typecheck)",
        ],
        limit,
        model,
      );
      return {
        provider: "claude-code",
        model: done.model,
        tier: "frontier",
        inputTokens: done.inputTokens,
        outputTokens: done.outputTokens,
        ...(done.cost ? { cost: done.cost.amount } : {}),
        currency: "USD",
      };
    },
  };
}

/**
 * A command that gets the prompt on stdin and the folder it may change in
 * SMITHABLE_CODER_AREA: another agent, or a stand-in for tests.
 */
function commandCoder(command: string): Coder {
  return {
    name: command,
    // A command says where it runs; unsaid, it may send the project anywhere.
    location:
      (["local", "eu"] as const).find((l) => l === process.env.SMITHABLE_CODER_LOCATION) ??
      "elsewhere",
    async run(dir, prompt, area) {
      await run("sh", ["-c", command], dir, prompt, { SMITHABLE_CODER_AREA: area });
      return {
        provider: "command",
        model: command,
        tier: "frontier",
        inputTokens: 0,
        outputTokens: 0,
        currency: "USD",
      };
    },
  };
}

/** The custom file of a concept, e.g. query:churnRisk → src/custom/queries/churn-risk.ts. */
function customFile(concept: string, ir: SpecIR): string | undefined {
  const [kind, name = ""] = concept.split(":");
  const file = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  if (kind === "query") return `src/custom/queries/${file}.ts`;
  if (kind === "action") return `src/custom/actions/${file}.ts`;
  if (kind === "page") {
    // A page of the app's own has its component's name; a customized one keeps the page's.
    const pattern = ir.pages.find((p) => p.id === name)?.pattern;
    return `src/custom/pages/${pattern?.kind === "custom" ? pattern.component : name}.tsx`;
  }
  if (concept === "hooks") return "src/custom/hooks.ts";
  return undefined;
}

/**
 * Runs a coder in the project and checks what it did, never trusting it: every changed file
 * must be in `area`, or everything is undone. Then `after` (Smithable's own follow-up, e.g.
 * regenerating), the type check and the tests; any failure undoes everything. The result is
 * one commit that `smithable undo` reverts.
 */
interface CoderPart {
  prompt: string;
  /** The place's own file: a draft that ends without a change to it did not write the place. */
  file?: string;
  /**
   * What a draft has that it may not, a line each: it goes back to the coder once, and a second
   * time nothing is applied (custom-code-surface.md §4). Given the draft's folder and the files
   * it changed.
   */
  refuses?: (draft: string, files: string[]) => string[];
}

interface CoderTask {
  /** What the coder is asked, each in turn in the one draft, as the ones before left it. */
  parts: ((draft: string) => CoderPart)[];
  area: string;
  request: string;
  subject: string;
  /** The places for custom code it writes, for the commit and the estimates made from it. */
  places?: string[];
  /** Given when Smithable's own part regenerates the app: it is updated before the coder starts. */
  update?: UpdateFirst;
  /** Smithable's own part before the coder starts, in the draft alone. */
  prepare?: (draft: string) => Promise<void>;
  /**
   * Smithable's own part once the code is written, in `at`: in the copy first, then in the app, so
   * that what the type check reads is made as the app's own files are.
   */
  after?: (at: string, writes: ProjectWrites, io: Io) => number | Promise<number>;
  /** Nothing of it is checked in the copy: Smithable's own part runs the code the coder wrote. */
  appOnly?: true;
  /** Told what it took and the revision it left, once it is committed. */
  onBuilt?: (built: Built, revision: string) => void;
}

/** What a build took: a coder that reports no cost has none here, never zero. */
export interface Built {
  ms: number;
  cost?: { amount: number; currency: Usage["currency"] };
}

export function runCoder(
  dir: string,
  io: Io,
  coder: Coder | undefined,
  task: CoderTask,
): Promise<number> {
  return projectCommand(dir, io, (root) => runCoderLocked(root, io, coder, task));
}

/** Why no coder may write code here: none is set up, or the AI policy keeps the one there is. */
export function coderRefusal(coder: Coder | undefined, dir: string): string | undefined {
  if (!coder)
    return "No coder is set up: set SMITHABLE_CODER=claude-code (see docs/ai.md), or write the code yourself.";
  // The same policy as every model call: a coder elsewhere needs a policy that allows it.
  const policy = projectPolicy(dir);
  const as = { name: coder.name, location: coder.location } as Parameters<typeof allowedBy>[1];
  return allowedBy(policy, as)
    ? undefined
    : `The coder (${coder.name}) runs ${coder.location === "elsewhere" ? "outside the EU" : `on ${coder.location}`}, which the AI policy does not allow. Check ai.policy and SMITHABLE_AI_POLICY (docs/ai.md).`;
}

export async function runCoderLocked(
  dir: string,
  io: Io,
  coder: Coder | undefined,
  task: CoderTask,
): Promise<number> {
  const kept = coderRefusal(coder, dir);
  if (kept || !coder) {
    io.err(`${kept}\n`);
    return 1;
  }
  if (!historyReady(dir, io)) return 1;
  const refused = changeRefusal(dir);
  if (refused) {
    io.err(refused);
    return 1;
  }
  if (task.update && !(await updateFirst(dir, io, task.update))) return 1;
  const started = Date.now();
  sayLongWork(
    dir,
    `The coder has been writing ${task.places ? `the code of ${task.places.join(" and ")}` : `code (${task.subject})`}`,
  );
  const code = await withProjectWrites(dir, io, async (writes) => {
    const draft = await draftCode(dir, io, coder, task);
    io.out(`${usageLine(draft.usages)}\n`);
    if (draft.refused.length) {
      io.err(
        `The code was not applied: after a second try it still uses or changes what it may not.\n${draft.refused.map((l) => `  ${l}\n`).join("")}What custom code may use is listed in README.md.\n`,
      );
      return 1;
    }
    if (draft.idle) {
      io.err(
        `The coder changed nothing${task.places && task.places.length > 1 ? ` for ${task.places[draft.idle - 1]}` : ""}.\n`,
      );
      return 1;
    }
    // The app is as it was: what fails the type check never reaches it.
    if (draft.failed) {
      io.err(`${draft.failed} failed with the new code. Nothing was changed.\n`);
      return 1;
    }
    const names = draft.files.map(({ name }) => name);
    // Git's warnings apart: it has one for a folder that is not there yet, as for a first action.
    const touched = gitRead(dir, [
      "status",
      "--porcelain",
      "--untracked-files=normal",
      "--",
      ...names.map(literalPath),
    ]);
    if (!touched.ok || touched.out) {
      io.err("The files the coder prepared changed in the project. Its draft was not applied.\n");
      return 1;
    }
    writes.change([
      ...withoutGone(dir),
      ...draft.files.map(({ name, data, mode }) => ({
        path: join(dir, name),
        data,
        mode,
        setMode: true,
      })),
    ]);
    shortenCustomCode(dir, writes);
    const checks: [string, () => boolean | Promise<boolean>][] = [
      ...(task.after
        ? [
            ["Smithable", async () => (await task.after?.(dir, writes, io)) === 0] as [
              string,
              () => Promise<boolean>,
            ],
          ]
        : []),
      // Once more, of the app: another file of it may have been edited while the coder worked.
      ["The type check", () => exec("pnpm", ["typecheck"], dir) === 0],
      // In the app, not the copy: they run the code, with what only the app has (its settings, its data).
      ["The tests", () => exec("pnpm", ["test"], dir) === 0],
    ];
    for (const [what, check] of checks) {
      if (!(await check())) {
        io.err(`${what} failed with the new code.\n`);
        return 1;
      }
    }
    const [first, ...more] = draft.usages as [Usage, ...Usage[]];
    const usage = more.reduce(
      (sum, u) => ({
        ...sum,
        inputTokens: sum.inputTokens + u.inputTokens,
        outputTokens: sum.outputTokens + u.outputTokens,
      }),
      first,
    );
    const cost = draft.usages.every((u) => u.cost && u.currency === usage.currency)
      ? costOf(draft.usages)
      : undefined;
    const trailer = `Smithable-AI: ${JSON.stringify({
      request: task.request,
      tier: usage.tier,
      model: usage.model,
      tokens: usage.inputTokens + usage.outputTokens,
      // One run of several without a cost leaves the sum unknown, which is written as 0.
      cost: cost ? Number(cost.toFixed(6)) : 0,
      currency: usage.currency,
    })}`;
    const ms = Date.now() - started;
    const message = `smithable: ${task.subject}\n\nSmithable-Code: ${JSON.stringify({ files: names, ...(task.places ? { places: task.places } : {}) })}\nSmithable-Duration: ${ms} ms\n${trailer}\n`;
    const commit = writes.commit(message);
    if (!commit.ok) {
      io.err(`Could not commit: ${commit.out}\n`);
      return 1;
    }
    io.out(`Wrote ${names.join(", ")}; the type check and tests pass. Undo with: smithable undo\n`);
    task.onBuilt?.(
      { ms, ...(cost ? { cost: { amount: cost, currency: usage.currency } } : {}) },
      projectRevision(dir),
    );
    return 0;
  });
  if (task.places) logBuild(dir, task.places, code === 0, Date.now() - started);
  return code;
}

const literalPath = (name: string) => `:(top,literal)${name}`;

/** What a file no longer has is taken off the list of what was there before the check. */
function shortenCustomCode(dir: string, writes: ProjectWrites): void {
  if (!outsideBefore(dir)) return;
  const { ir, auth, content, ux } = loadSpec(dir, { out: () => {}, err: () => {} });
  if (!ir || !auth) return;
  const path = join(dir, CUSTOM_CODE);
  const data = customCodeText(dir, customOutside(dir, { ir, auth, content, ux }));
  if (treeText(path) !== data) writes.change([{ path, data }]);
}

/**
 * The coder works in a copy so its edits can be attributed, and type-checked, before touching the
 * live project.
 */
async function draftCode(dir: string, io: Io, coder: Coder, task: CoderTask) {
  const parent = scratchDir(scratchPrefix("smithable-coder-"), true);
  const draft = join(parent, "app");
  try {
    const head = git(dir, ["rev-parse", "HEAD"]).out;
    const clone = git(dir, ["clone", "-q", "--no-hardlinks", "--no-checkout", "--", dir, draft]);
    // The Git child creates app; the coder only needs write access inside it.
    sealScratch(parent);
    if (!clone.ok) throw new Error(clone.out);
    const isolated = git(draft, ["remote", "remove", "origin"]);
    if (!isolated.ok) throw new Error(isolated.out);
    const checkout = git(draft, ["checkout", "-q", "--detach", head]);
    if (!checkout.ok) throw new Error(checkout.out);
    const root = realpathSync(draft);
    const deps = join(dir, "node_modules");
    if (existsSync(deps)) copyCoderPackages(deps, join(draft, "node_modules"));
    let base = head;
    if (task.prepare) {
      await task.prepare(draft);
      git(draft, ["add", "-A"]);
      const ready = git(draft, ["commit", "-q", "--allow-empty", "-m", "prepared"]);
      if (!ready.ok) throw new Error(ready.out);
      base = git(draft, ["rev-parse", "HEAD"]).out;
    }
    const before = watched(draft);
    const usages: Usage[] = [];
    /** One run of the coder, and the files that differ from the project after it. */
    const attempt = async (prompt: string): Promise<string[]> => {
      usages.push(await coder.run(draft, prompt, task.area));
      return changedIn(draft, root, base, before, task.area);
    };
    /** What those files hold now, to tell whether a part of the task wrote anything. */
    const stamp = (files: string[]) =>
      files
        .map((name) => {
          const path = join(draft, name);
          return `${name} ${existsSync(path) ? createHash("sha256").update(treeBytes(path)).digest("hex") : "gone"}`;
        })
        .join("\n");
    let names: string[] = [];
    let refused: string[] = [];
    /** The part the coder changed nothing for, from 1; the ones after it are not asked. */
    let idle = 0;
    const files: (string | undefined)[] = [];
    for (const [i, read] of task.parts.entries()) {
      const part = read(draft);
      files.push(part.file);
      const was = stamp(names);
      names = await attempt(part.prompt);
      refused = part.refuses?.(draft, names) ?? [];
      if (refused.length) {
        names = await attempt(
          `${part.prompt}\n\nYour first version is in the files already. It was refused, because it uses or changes what it may not:\n${refused.map((l) => `- ${l}`).join("\n")}\nChange those files so that nothing of it is left, and keep the rest of what they do.`,
        );
        refused = part.refuses?.(draft, names) ?? [];
      }
      if (refused.length) break;
      if (stamp(names) === was) {
        idle = i + 1;
        break;
      }
    }
    // A later part may have put an earlier one's file back, or deleted it: all of them are written,
    // or none is.
    const isWritten = (file: string) =>
      names.includes(file) && lstatSync(join(draft, file), { throwIfNoEntry: false })?.isFile();
    if (!idle && !refused.length)
      idle = files.findIndex((file) => file !== undefined && !isWritten(file)) + 1;
    const contents = () =>
      names.map((name) => {
        const path = join(draft, name);
        const stat = lstatSync(path, { throwIfNoEntry: false });
        return { name, data: stat ? treeBytes(path) : null, mode: stat && stat.mode & 0o777 };
      });
    const written = contents();
    let failed =
      idle || refused.length || task.appOnly ? undefined : await failing(draft, io, task);
    // What the app would get is compared with what lies in the copy when the check is done. A file
    // changed and put back during the check is not seen here: the check in the app reads its own.
    if (!failed) {
      const held = contents();
      const same = written.every(({ data }, i) => {
        const now = held[i]?.data;
        return data && now ? data.equals(now) : data === now;
      });
      if (!same) {
        io.err("The code changed in the coder's copy while it was checked.\n");
        failed = "The type check";
      }
    }
    return { usages, refused, idle, failed, files: written };
  } catch (error) {
    throw new Error(`The coder failed: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    reopenScratchForCleanup(parent);
    removeTree(draft);
    rmdirSync(parent);
  }
}

/** What fails in the copy with the code written there, of Smithable's own part and the type check. */
async function failing(draft: string, io: Io, task: CoderTask): Promise<string | undefined> {
  if (task.after) {
    // Said only when it fails: it is done again, and told, in the app.
    let said = "";
    const err = (line: string) => {
      said += line;
    };
    const status = await task.after(draft, new ProjectWrites(draft), { out: () => {}, err });
    if (status !== 0) {
      io.err(said);
      return "Smithable";
    }
  }
  return exec("pnpm", ["typecheck"], draft) === 0 ? undefined : "The type check";
}

/** The files a coder changed in its copy; anything outside its area, or Git's history, is refused. */
function changedIn(
  draft: string,
  root: string,
  base: string,
  before: Map<string, string>,
  area: string,
): string[] {
  if (git(draft, ["rev-parse", "HEAD"]).out !== base)
    throw new Error("the coder changed Git history");
  const after = watched(draft);
  const touched = new Set([
    ...[...after].filter(([name, stamp]) => before.get(name) !== stamp).map(([name]) => name),
    ...[...before.keys()].filter((name) => !after.has(name)),
  ]);
  const result = git(draft, ["status", "--porcelain", "-z", "--no-renames", "-uall"]);
  if (!result.ok) throw new Error(result.out);
  const names = result.out
    .split("\0")
    .filter(Boolean)
    .map((line) => line.replace(/^\s*\S{1,2} /, ""));
  const areaRoot = resolve(root, area);
  for (const name of new Set([...names, ...touched])) {
    const file = join(root, name);
    const real = existsSync(file) ? realpathSync(file) : file;
    if (
      !name.startsWith(`${area}/`) ||
      !real.startsWith(`${areaRoot}${sep}`) ||
      lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()
    )
      throw new Error(`the coder changed a path outside its editable files: ${name}`);
  }
  return names;
}

/**
 * What the diff does not show, each with its modification time and size: ignored files (such
 * as .env), Git's hooks, and the installed packages, build output and dev database, which the
 * host's own type check and tests would run. Not the caches the preview's dev server writes
 * while the coder works, nor Smithable's snapshots and token log.
 */
function watched(dir: string): Map<string, string> {
  const ignored = git(dir, [
    "status",
    "--porcelain",
    "--ignored",
    "-uall",
    "--",
    ".",
    ":!node_modules",
    ":!data",
    ":!dist",
    ":!test-results",
  ])
    .out.split("\n")
    .filter((line) => line.startsWith("!! "))
    .map((line) => line.slice(3));
  const stamp = (path: string) => {
    if (!existsSync(path)) return "gone";
    const s = lstatSync(path);
    return `${s.mtimeMs}:${s.size}`;
  };
  const out = new Map(ignored.map((p) => [p, stamp(join(dir, p))]));
  for (const gitFile of [".git/config", ".git/info/attributes", ".git/info/exclude"]) {
    out.set(gitFile, stamp(join(dir, gitFile)));
  }
  const hooks = join(dir, ".git", "hooks");
  if (existsSync(hooks))
    for (const h of readdirSync(hooks)) out.set(`.git/hooks/${h}`, stamp(join(hooks, h)));
  const skip =
    /^(node_modules\/\.(vite|cache)|data\/\.smithable\/(snapshots|token-log\.jsonl))(\/|$)/;
  const walk = (rel: string) => {
    if (!existsSync(join(dir, rel))) return;
    for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const path = `${rel}/${entry.name}`;
      if (skip.test(path)) continue;
      if (entry.isDirectory()) walk(path);
      else out.set(path, stamp(join(dir, path)));
    }
  };
  for (const folder of ["node_modules", "dist", "data"]) walk(folder);
  return out;
}

/**
 * Has a coder write the custom code of a concept (ARCHITECTURE §9.1): only files in
 * src/custom/ may change, then the type check and the tests must pass.
 */
export function writeCode(
  dir: string,
  io: Io,
  concept: string,
  instructions: string,
  coder: Coder | undefined = coderFromEnv(),
  /** The revision it is to be written on, and told the one it left: nothing came in between. */
  on?: { revision: string; left: (revision: string) => void },
): Promise<number> {
  return projectCommand(dir, io, async (root) => {
    if (on && projectRevision(root) !== on.revision) {
      io.err(`The app changed meanwhile, so the code of ${concept} was not written.\n`);
      return 1;
    }
    return writeCodeLocked(root, io, concept, instructions, coder, on?.left);
  });
}

async function writeCodeLocked(
  dir: string,
  io: Io,
  concept: string,
  instructions: string,
  coder: Coder | undefined,
  left?: (revision: string) => void,
): Promise<number> {
  const part = codePart(dir, io, concept, instructions);
  if (!part) return 1;
  return runCoderLocked(dir, io, coder, {
    // One place that is there already: what it needs may be in a file it uses.
    parts: [() => ({ ...part, file: undefined })],
    area: "src/custom",
    request: instructions,
    subject: `Write the code of ${concept}`,
    places: [concept],
    onBuilt: (_took, revision) => left?.(revision),
  });
}

/** What a coder is asked for one place's code, and what its draft may not have. */
export function codePart(
  dir: string,
  io: Io,
  concept: string,
  instructions: string,
): CoderPart | undefined {
  const { ir, auth, content, ux } = askSpec(dir, io);
  if (!ir || !auth) return undefined;
  const packages = declaredPackages(dir);
  const already = new Set(
    customOutside(dir, { ir, auth, content, ux }).map((o) => `${o.file} ${o.what}`),
  );
  const file = customFile(concept, ir);
  if (concept.startsWith("action:")) {
    const action = ir.actions.find((a) => a.name === concept.slice("action:".length));
    if (!action?.custom) {
      io.err(
        action
          ? `${concept} is generated from the spec, so it has no code of yours to write. Only an action with custom: true has.\n`
          : `There is no concept "${concept}". Run smithable inspect for the list.\n`,
      );
      return undefined;
    }
  }
  if (!file || !existsSync(join(dir, file))) {
    io.err(
      `${concept} has no custom code to write. Queries, actions, customized pages and hooks do.\n`,
    );
    return undefined;
  }
  const own = ownFiles(dir);
  if (own.includes(file)) {
    io.err(
      `${file} is the owner's own file, so Smith does not write in it: it may use the database directly, and its access rules are the owner's to keep. The owner changes it, or gives it back first.\n`,
    );
    return undefined;
  }
  const taking = new Set(ownTaken(dir, own).map((t) => `${t.file} ${t.own}`));
  const index = projectIndex(dir, ir, auth);
  const info = index.concepts.find((c) => c.concept === concept);
  const paths =
    concept === "hooks"
      ? [file, "src/generated/hooks.ts"]
      : (info?.files ?? [])
          .filter((f) => f.role !== "generated" || f.path.startsWith("src/generated/queries/"))
          .map((f) => f.path);
  const code = paths
    .filter((path) => existsSync(join(dir, path)))
    .map((path) => ({ path, text: treeText(join(dir, path)) }));
  const context = buildContext(index, `${instructions} (${concept})`, { implementation: code });
  // A custom action's examples are the app's tests of it (docs/design/intents.md §6).
  const action = concept.startsWith("action:")
    ? ir.actions.find((a) => a.name === concept.slice("action:".length))
    : undefined;
  const examples = action?.custom ? (action.examples?.length ?? 0) : 0;
  const testFile = file.replace("src/custom/", "src/generated/").replace(/\.ts$/, ".test.ts");
  const examplesRule =
    examples && existsSync(join(dir, testFile))
      ? `- The ${examples === 1 ? "example" : `${examples} examples`} of the action in smithable.yml ${examples === 1 ? "is the test" : "are the tests"} in ${testFile}; Smithable runs them afterwards, and the code is not done until they pass.\n`
      : "";
  const prompt = `You write the custom code of one part of a Smithable app. Smithable generates the rest of the app from smithable.yml.

Task: ${instructions}
Part: ${concept}, implemented in ${file}.
${
  concept === "hooks"
    ? `Hooks run on the server after a record is created, changed or deleted (afterCreate, afterUpdate, afterDelete, by model) and once a day (daily); their types are in src/generated/hooks.ts. Add to the exported hooks object and keep the other hooks. To send mail, import { sendMail } from "#/kit/mail" ({ to, subject, text, html? }); in tests, outbox() from the same module lists what was sent. Put a Vitest test in src/custom/hooks.test.ts that calls the data function and checks what the hook did.
`
    : ""
}
Rules:
- Change only files in src/custom/. Everything else is generated or owned by Smithable, and changes there are undone.
- Import only what is listed under "What custom code may use" below, and the other files in src/custom/. Records are read and changed through the functions there, which keep the access rules; pass them the caller the function is given, or await currentCaller(). Never #/db, drizzle-orm, process.env or Node's modules. Smithable checks every file you change, all of it: what a file used from elsewhere before you came goes too.
- A page or section of the owner's own shows records through a <Component>.load.server.ts file beside it, which exports load(caller): the component gets what it returns as its data prop. To update it, await the refresh() prop. It returns fresh data for this page or section as the current viewer or throws. Handle errors locally and ignore late answers, as in the kiosk's UpcomingStops. When it is asked for a day, a search or a choice, the spec says so (input beside custom, the operation setPageInput): load(caller, input) is given the checked values from the page's address, each possibly undefined, and the component gets input and setInput({ … }). Show when nothing is chosen. A choice kept in the browser, which no link may make, is written { type: bool, address: false }: the address never gives it, and the component does, with refresh({ adults: true }) each time. The rule: what a page shows is load; what changes something is an action; a query is a choice of records for a tile or a mail; a list with search and filters comes first, since it needs no code.
- Keep the exported function's name and signature; its types come from src/generated/.
- For each rule of this part that you implement, put "// implements rule <id>" above the code, and a Vitest test named "rule <id>: …" in src/custom/ next to it.
${own.length ? `- These files are the owner's own: ${own.join(", ")}. Do not change them. A file that uses one already may go on using it; no other file may start to.\n` : ""}${examplesRule}- Finish when "pnpm typecheck" passes; Smithable runs the tests afterwards.

What custom code may use${concept.startsWith("page:") ? " (this file may also go on using what the generated page it started from imports)" : ""}:

${surfaceText(typeof packages === "string" ? [] : Object.keys(packages))}
${withoutOperations(context.text)}`;
  return {
    prompt,
    file,
    // Every file he changes ends on the surface, whole: what was there before is no excuse.
    // Nor may another file take what is new because of his (a glob that meets his test).
    // The owner's own files stay as they are, and none is used where it was not (§5).
    refuses: (draft, files) =>
      outsideLines([
        ...own
          .filter((path) => files.includes(path))
          .map((path) => ({
            file: path,
            line: 1,
            what: "own",
            says: "is the owner's own file. Put it back as it was.",
          })),
        ...ownTaken(draft, own)
          .filter((t) => !taking.has(`${t.file} ${t.own}`))
          .map((t) => ({
            file: t.file,
            line: t.line,
            what: t.own,
            says: `starts to use ${t.own}, which is the owner's own file. Only a file that used it before may.`,
          })),
        ...customOutside(draft, { ir, auth, content, ux }).filter(
          (o) =>
            !own.includes(o.file) &&
            (files.includes(o.file) || !already.has(`${o.file} ${o.what}`)),
        ),
      ]),
  };
}
