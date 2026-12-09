import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { expect, test } from "vitest";
import { generationBudget } from "./generation-budget.js";
import {
  generationReceipt,
  hasGenerationReceipt,
  startGeneration,
  transientGenerationFailure,
} from "./generation-job.js";
import { ensureRepository, git } from "./git.js";
import { defaultAssumptions } from "./new.js";
import { ProjectBusyError, withProjectMutationSync } from "./project-mutation.js";
import { type replaceProject, sync } from "./replace.js";
import { extractSiteFacts } from "./site-facts.js";
import { tempDir } from "./test-dir.js";
import { undoableChanges } from "./undo.js";
import {
  digest,
  installWebsiteInputCommand,
  parseWebsiteGenerationOptions,
} from "./website-input.js";

const quiet = { out: () => {}, err: () => {} };
const setup = () => {
  const dir = tempDir("smithable-generation-");
  writeFileSync(join(dir, "smithable.yml"), "the starter");
  return dir;
};
const settled = async (dir: string, id = "job-1") => {
  await new Promise<void>((done) => setTimeout(done, 0));
  return generationReceipt(dir, id);
};
const make: typeof replaceProject = async (dir, _io, _to, _progress, control) => {
  control?.stage?.("drafting");
  control?.assumptions?.(
    defaultAssumptions("booking", [{ question: "Who uses it?", options: ["A team", "Anyone"] }]),
  );
  control?.usage?.({
    provider: "test",
    model: "test",
    tier: "local",
    inputTokens: 12,
    outputTokens: 3,
    cost: 0,
    currency: "EUR",
  });
  control?.stage?.("building");
  if (!control) throw new Error("Expected generation control");
  return control.arrive(async (paths) => {
    writeFileSync(join(dir, "smithable.yml"), "the generated app");
    paths.add("smithable.yml");
    return 0;
  });
};

test("a completed generation has a checkpoint; replay keeps later Studio edits", async () => {
  const dir = setup();
  expect(
    startGeneration(
      dir,
      "job-1",
      { describe: "A booking app" },
      true,
      quiet,
      false,
      undefined,
      make,
    ).status,
  ).toBe("running");
  const ready = await settled(dir);
  expect(ready).toMatchObject({ status: "ready", usage: { tokens: 15 } });
  expect(ready?.checkpoint).toMatch(/^[a-f0-9]{40}$/);
  expect(ready?.assumptions[0]).toContain("unconfirmed");
  writeFileSync(join(dir, "smithable.yml"), "Studio's edits");
  expect(
    startGeneration(
      dir,
      "job-1",
      { describe: "A booking app" },
      false,
      quiet,
      false,
      undefined,
      make,
    ).checkpoint,
  ).toBe(ready?.checkpoint);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("Studio's edits");
  expect(() => startGeneration(dir, "job-1", { describe: "Different input" }, true, quiet)).toThrow(
    "another generation",
  );
  expect(() => startGeneration(dir, "job-2", { describe: "A booking app" }, true, quiet)).toThrow(
    "another generation",
  );
});

test("failure before arrival retries only transient errors and preserves cumulative usage", async () => {
  const dir = setup();
  const fail: typeof replaceProject = async (_dir, io, _to, _progress, control) => {
    control?.usage?.({
      provider: "test",
      model: "test",
      tier: "local",
      inputTokens: 20,
      outputTokens: 0,
      cost: 0,
      currency: "EUR",
    });
    io.err("The model answered 503 busy");
    return 1;
  };
  startGeneration(dir, "job-1", { describe: "A booking app" }, true, quiet, false, undefined, fail);
  expect(await settled(dir)).toMatchObject({
    status: "failed",
    retryable: true,
    usage: { tokens: 20 },
  });
  startGeneration(dir, "job-1", { describe: "A booking app" }, false, quiet, true, undefined, make);
  expect(await settled(dir)).toMatchObject({ status: "ready", usage: { tokens: 35 } });
});

test("Studio changes while drafting prevent arrival without overwriting them", async () => {
  const dir = setup();
  const edit: typeof replaceProject = async (dir, _io, _to, _progress, control) => {
    writeFileSync(join(dir, "smithable.yml"), "The owner's edit");
    if (!control) throw new Error("Expected generation control");
    return control.arrive(async () => {
      throw new Error("must not arrive");
    });
  };
  startGeneration(dir, "job-1", { describe: "An app" }, true, quiet, false, undefined, edit);
  expect(await settled(dir)).toMatchObject({ status: "failed", retryable: false });
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("The owner's edit");
});

test("restart reconciles a committed checkpoint before a lost receipt update", async () => {
  const dir = setup();
  startGeneration(dir, "job-1", { describe: "An app" }, true, quiet, false, undefined, make);
  const ready = await settled(dir);
  const path = `${resolve(dir)}.generation.json`;
  const receipt = JSON.parse(readFileSync(path, "utf8"));
  delete receipt.checkpoint;
  Object.assign(receipt, { status: "running", stage: "committing" });
  writeFileSync(path, JSON.stringify(receipt));
  writeFileSync(join(dir, "smithable.yml"), "A later committed edit");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "The owner edits the app"]);
  writeFileSync(join(dir, "smithable.yml"), "A later edit");
  expect(generationReceipt(dir, "job-1")).toMatchObject({
    status: "ready",
    checkpoint: ready?.checkpoint,
  });
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("A later edit");
});

test("restart during arrival fails closed; before arrival is recoverable only on untouched base", async () => {
  for (const stage of ["drafting", "arriving"] as const) {
    const dir = setup();
    startGeneration(
      dir,
      "job-1",
      { describe: "An app" },
      true,
      quiet,
      false,
      undefined,
      async () => 1,
    );
    await settled(dir);
    const path = `${resolve(dir)}.generation.json`;
    const receipt = JSON.parse(readFileSync(path, "utf8"));
    Object.assign(receipt, { status: "running", stage });
    writeFileSync(path, JSON.stringify(receipt));
    expect(generationReceipt(dir, "job-1")).toMatchObject({
      status: "failed",
      retryable: stage === "drafting",
    });
  }
});

test("a new generation still requires a replaceable, clean workspace", () => {
  const dir = setup();
  expect(() => startGeneration(dir, "job-1", { describe: "An app" }, false, quiet)).toThrow(
    "not one that can be replaced",
  );
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "Start"]);
  writeFileSync(join(dir, "smithable.yml"), "An existing edit");
  expect(() => startGeneration(dir, "job-1", { describe: "An app" }, true, quiet)).toThrow(
    "has edits",
  );
});

test("a durable receipt remains a legacy-replacement barrier after restart, even if unreadable", async () => {
  const dir = setup();
  expect(hasGenerationReceipt(dir)).toBe(false);
  startGeneration(dir, "job-1", { describe: "An app" }, true, quiet, false, undefined, make);
  await settled(dir);
  expect(hasGenerationReceipt(dir)).toBe(true);
  writeFileSync(`${resolve(dir)}.generation.json`, "interrupted write");
  expect(hasGenerationReceipt(dir)).toBe(true);
});

test.each(["drafting", "unrelated-branch", "fingerprint", "tree", "parent"])(
  "restart rejects spoofed recovery evidence: %s",
  async (attack) => {
    const dir = setup();
    startGeneration(
      dir,
      "job-1",
      { describe: "An app" },
      true,
      quiet,
      false,
      undefined,
      async () => 1,
    );
    await settled(dir);
    const path = `${resolve(dir)}.generation.json`;
    const receipt = JSON.parse(readFileSync(path, "utf8"));
    const initialTree = git(dir, ["rev-parse", "HEAD^{tree}"]).out;
    const branch = git(dir, ["branch", "--show-current"]).out;
    if (attack === "unrelated-branch")
      expect(git(dir, ["checkout", "-q", "-b", "unrelated"]).ok).toBe(true);
    if (attack === "parent")
      expect(
        git(dir, ["commit", "-q", "--allow-empty", "-m", "An unrelated earlier change"]).ok,
      ).toBe(true);
    writeFileSync(join(dir, "smithable.yml"), "A commit that was not the completed generation");
    expect(git(dir, ["add", "-A"]).ok).toBe(true);
    const intendedTree = git(dir, ["write-tree"]).out;
    const fingerprint = attack === "fingerprint" ? "not-the-request" : receipt.fingerprint;
    expect(
      git(dir, [
        "commit",
        "-q",
        "-m",
        `An arbitrary matching trailer\n\nSmithable-Generation: job-1\nSmithable-Generation-Input: ${fingerprint}`,
      ]).ok,
    ).toBe(true);
    if (attack === "unrelated-branch") expect(git(dir, ["checkout", "-q", branch]).ok).toBe(true);
    Object.assign(receipt, {
      status: "running",
      stage: attack === "drafting" ? "drafting" : "committing",
      intendedTree: attack === "tree" ? initialTree : intendedTree,
    });
    writeFileSync(path, JSON.stringify(receipt));
    const before = readFileSync(join(dir, "smithable.yml"), "utf8");
    expect(generationReceipt(dir, "job-1")).toMatchObject({ status: "failed", retryable: false });
    expect(generationReceipt(dir, "job-1")?.checkpoint).toBeUndefined();
    expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(before);
  },
);

test.each([
  ["Earlier network log\nType error at line 512", false],
  ["The input has 500 characters", false],
  ["A network for busy teams", false],
  ["fixture answered 503: unavailable", true],
  ["HTTP 429 Too Many Requests", true],
  ["TypeError: fetch failed", true],
  ["Error: connect ECONNRESET", true],
  ["The model is busy.", true],
])("transient classification uses the terminal diagnostic: %s", (message, retryable) => {
  expect(transientGenerationFailure(message)).toBe(retryable);
});

test("real sync preserves the waiting history and generation is setup rather than an undoable owner change", async () => {
  const dir = setup();
  writeFileSync(join(dir, "old"), "the old file");
  const incoming = setup();
  mkdirSync(join(incoming, "old"));
  writeFileSync(join(incoming, "old", "new.txt"), "a generated file");
  writeFileSync(join(incoming, ".gitignore"), "private.txt\n");
  writeFileSync(join(incoming, "private.txt"), "an ignored file");
  ensureRepository(incoming);
  writeFileSync(join(incoming, "smithable.yml"), "The generated source");
  git(incoming, ["add", "-A"]);
  git(incoming, ["commit", "-q", "-m", "Incoming history must stay outside"]);
  let completed = 0;
  startGeneration(
    dir,
    "job-1",
    { describe: "An app" },
    true,
    quiet,
    false,
    () => completed++,
    async (dir, _io, _to, _progress, control) => {
      if (!control) throw new Error("Expected generation control");
      return control.arrive(async (paths) => {
        expect(() => withProjectMutationSync(dir, () => undefined)).toThrow(ProjectBusyError);
        for (const path of sync(incoming, dir)) paths.add(path);
        writeFileSync(join(dir, "generated-later.txt"), "output after the sync");
        paths.add("generated-later.txt");
        writeFileSync(join(dir, "old", "owner.txt"), "an unrelated edit");
        return 0;
      });
    },
  );
  const stored = JSON.parse(readFileSync(`${resolve(dir)}.generation.json`, "utf8"));
  const ready = await settled(dir);
  expect(ready?.status).toBe("ready");
  expect(git(dir, ["rev-parse", `${ready?.checkpoint}^`]).out).toBe(stored.base);
  expect(git(dir, ["ls-tree", "-r", "--name-only", "HEAD"]).out.split("\n")).toEqual([
    ".gitignore",
    "generated-later.txt",
    "old/new.txt",
    "smithable.yml",
  ]);
  expect(readFileSync(join(dir, "old", "owner.txt"), "utf8")).toBe("an unrelated edit");
  expect(readFileSync(join(dir, "private.txt"), "utf8")).toBe("an ignored file");
  expect(undoableChanges(dir)).toEqual([]);
  expect(completed).toBe(1);
  const failed = setup();
  startGeneration(
    failed,
    "job-1",
    { describe: "An app" },
    true,
    quiet,
    false,
    () => completed++,
    async () => 1,
  );
  expect((await settled(failed))?.status).toBe("failed");
  expect(completed).toBe(1);
});

const installWebsiteFixture = async (dir: string, id: string) => {
  const url = "https://business.example/";
  const text = "Our shop's phone is +3581812345.";
  const input = {
    version: 1,
    facts: extractSiteFacts(
      '<meta property="og:site_name" content="Harbour"><a href="tel:+3581812345">Call</a>',
      url,
    ),
    sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
    images: [],
    originals: [],
    authorization: { id: "auth", site: url, images: false },
  };
  const raw = JSON.stringify(input),
    sha256 = digest(raw);
  expect(await installWebsiteInputCommand(dir, id, sha256, quiet, Readable.from([raw]))).toBe(0);
  return { version: 1 as const, sha256 };
};

test("hosted generation cannot turn an installed sample input into full content", async () => {
  const dir = setup();
  const input = await installWebsiteFixture(dir, "mode-job");
  let called = false;
  startGeneration(
    dir,
    "mode-job",
    { website: { input, contentMode: "full" } },
    true,
    quiet,
    false,
    undefined,
    async (...args) => {
      called = true;
      return make(...args);
    },
  );
  const receipt = await settled(dir, "mode-job");
  expect(receipt?.status).toBe("failed");
  expect(receipt?.error).toContain("content mode");
  expect(called).toBe(false);
});

test.each(["maxCalls", "maxTokens"] as const)("website job validates %s", (field) => {
  const input = { version: 1, sha256: "a".repeat(64) };
  for (const value of [0, -1, 0.5, "2", Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => parseWebsiteGenerationOptions({ input, [field]: value })).toThrow(field);
  }
  expect(parseWebsiteGenerationOptions({ input, [field]: 2 })).toEqual({ input, [field]: 2 });
});

test.each(["calls", "tokens"] as const)(
  "website retry after a restart keeps usage and records the %s bound",
  async (bound) => {
    const dir = setup();
    const input = await installWebsiteFixture(dir, "job-1");
    const replacement = {
      website: {
        input,
        maxCalls: bound === "calls" ? 1 : 2,
        maxTokens: 5,
      },
    };
    let calls = 0;
    const run: typeof replaceProject = async (_dir, io, _to, _progress, control) => {
      const budget = generationBudget(
        [
          {
            name: "test",
            tier: "local",
            location: "local",
            price: { input: 0, output: 0 },
            async complete() {
              calls++;
              expect(generationReceipt(dir, "job-1")?.usage.calls).toBe(calls);
              return { model: "test", text: "{}", inputTokens: 2, outputTokens: 3 };
            },
          },
        ],
        {
          maxCalls: control?.maxCalls,
          maxTokens: control?.maxTokens,
          onCall: control?.onCall,
          onUsage: control?.usage,
        },
      );
      try {
        await budget.providers[0]?.complete({ system: "", user: "", schema: {} });
        io.err("The model answered 503 busy");
      } catch (error) {
        const failure = budget.failure();
        if (!failure) throw error;
        control?.onBudget?.(failure.bound);
      }
      return 1;
    };
    startGeneration(dir, "job-1", replacement, true, quiet, false, undefined, run);
    expect(await settled(dir)).toMatchObject({ retryable: true, usage: { calls: 1, tokens: 5 } });
    const path = `${resolve(dir)}.generation.json`;
    const saved = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...saved, status: "running", stage: "drafting" }));
    await installWebsiteFixture(dir, "job-1");
    startGeneration(dir, "job-1", replacement, false, quiet, true, undefined, run);
    expect(await settled(dir)).toMatchObject({
      status: "failed",
      code: "generation-budget-exhausted",
      budgetBound: bound,
      retryable: false,
      usage: { calls: 1, tokens: 5 },
    });
    expect(calls).toBe(1);
    expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("the starter");
  },
);
