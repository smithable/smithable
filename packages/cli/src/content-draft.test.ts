import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { STARTER_TEXTS } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { DRAFT_DIR, readDraft, writeDraft } from "./content-draft.js";
import { buildDraft, create } from "./new.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

// The stash's way through the temporary folder: a parent that cannot be written, another disk.
const fsFails = vi.hoisted(() => ({ on: false, removal: false, made: [] as string[] }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    mkdtempSync: (prefix: string, ...rest: []) => {
      if (fsFails.on && prefix.endsWith(".content-draft-"))
        throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      const made = fs.mkdtempSync(prefix, ...rest);
      if (fsFails.on) fsFails.made.push(made);
      return made;
    },
    // A removal that takes one file and then fails, as a locked file would.
    rmSync: (path: string, options?: object) => {
      if (fsFails.removal && path.endsWith(join(".smithable", "content"))) {
        const first = fs.readdirSync(path)[0];
        if (first) fs.rmSync(join(path, first));
        throw Object.assign(new Error("EBUSY"), { code: "EBUSY" });
      }
      return fs.rmSync(path, options);
    },
    renameSync: (from: string, to: string) => {
      if (fsFails.on && (from.includes("content-draft") || to.includes("content-draft")))
        throw Object.assign(new Error("EXDEV"), { code: "EXDEV" });
      return fs.renameSync(from, to);
    },
  };
});

test("a temporary folder inside the project is refused, and the draft stays", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const dir = join(tempDir("smithable-parent-"), "app");
  expect(await create(dir, quiet, "crm", { admin: "owner@example.org", stopAt: "content" })).toBe(
    0,
  );
  const whole = tree(join(dir, DRAFT_DIR));
  vi.stubEnv("TMPDIR", dir);
  fsFails.on = true;
  try {
    await expect(buildDraft(dir, quiet)).rejects.toThrow("inside the project");
  } finally {
    fsFails.on = false;
    vi.unstubAllEnvs();
  }
  expect(tree(join(dir, DRAFT_DIR))).toEqual(whole);
  expect(readdirSync(dir).filter((f) => f.startsWith("smithable-content-draft-"))).toEqual([]);
});

test("a temporary folder reached through a link, or in a folder named ..cache, is inside the project too", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const parent = tempDir("smithable-parent-");
  const dir = join(parent, "app");
  expect(await create(dir, quiet, "crm", { admin: "owner@example.org", stopAt: "content" })).toBe(
    0,
  );
  const whole = tree(join(dir, DRAFT_DIR));
  mkdirSync(join(dir, "..cache"));
  symlinkSync(dir, join(parent, "alias"));
  fsFails.on = true;
  try {
    for (const temporary of [join(parent, "alias"), join(dir, "..cache")]) {
      vi.stubEnv("TMPDIR", temporary);
      await expect(buildDraft(dir, quiet)).rejects.toThrow("inside the project");
      expect(tree(join(dir, DRAFT_DIR))).toEqual(whole);
    }
  } finally {
    fsFails.on = false;
    vi.unstubAllEnvs();
  }
  expect(readdirSync(join(dir, "..cache"))).toEqual([]);
});

// The build's tools (install, compile, seed, Git) are not this test's: what they are given is.
const generated = vi.hoisted(() => ({ exit: 0, throws: false }));
vi.mock("./generate.js", async (original) => ({
  ...(await original<object>()),
  generate: async () => {
    if (generated.throws) throw new Error("generation broke");
    return generated.exit;
  },
}));
const committed = vi.hoisted(() => ({ draft: [] as boolean[] }));
vi.mock("./git.js", async (original) => ({
  ...(await original<object>()),
  // The first commit is made with what the folder holds then: never the draft.
  ensureRepository: (dir: string) => {
    committed.draft.push(existsSync(`${dir}/.smithable/content`));
  },
}));
const seed = vi.hoisted(() => vi.fn(() => 0));
vi.mock("./io.js", async (original) => ({
  ...(await original<object>()),
  exec: seed,
}));

const quiet = { out: () => {}, err: () => {} };

test.each([true, false])(
  "new writes and seeds sample data only when enabled (%s)",
  async (samples) => {
    const dir = join(tempDir(), "project");
    const io = captureIo();
    seed.mockClear();
    vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
    try {
      const flags = samples ? [] : ["--no-sample-data"];
      expect(await run(["new", dir, "--starter", "crm", ...flags], io), io.stderr).toBe(0);
      expect(existsSync(join(dir, "samples"))).toBe(samples);
      expect(seed).toHaveBeenCalledTimes(samples ? 1 : 0);
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

test("content --no-sample-data keeps samples disabled when the draft is built", async () => {
  const dir = join(tempDir(), "project");
  const io = captureIo();
  seed.mockClear();
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  try {
    const description = STARTER_TEXTS.crm?.text ?? "";
    expect(await run(["content", description, dir, "--no-sample-data"], io), io.stderr).toBe(0);
    expect(readDraft(dir)).toMatchObject({ sampleData: false });
    expect(existsSync(join(dir, "samples"))).toBe(false);
    expect(await run(["new", "--from-draft", dir], io), io.stderr).toBe(0);
    expect(existsSync(join(dir, "samples"))).toBe(false);
    expect(seed).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

const tree = (dir: string): Record<string, string> => {
  const files: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else files[relative(dir, path)] = readFileSync(path, "base64");
    }
  };
  walk(dir);
  return files;
};

test("a content draft stops before the build, and --from-draft gives the files new does (T2340)", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const options = { admin: "owner@example.org", timezone: "Europe/Mariehamn" };
  const made = tempDir("smithable-new-");
  expect(await create(made, quiet, "crm", options)).toBe(0);
  const drafted = tempDir("smithable-content-");
  const out: string[] = [];
  const said = { out: (s: string) => out.push(s), err: (s: string) => out.push(s) };
  expect(await create(drafted, said, "crm", { ...options, stopAt: "content" })).toBe(0);
  expect(out.join("")).toContain("nothing is built yet");
  expect(existsSync(join(drafted, DRAFT_DIR, "preview.html"))).toBe(true);
  expect(typeof readDraft(drafted)).toBe("object");
  committed.draft.length = 0;
  expect(await buildDraft(drafted, quiet)).toBe(0);
  expect(committed.draft).toEqual([false]);
  expect(existsSync(`${drafted}.content-draft`)).toBe(false);
  expect(tree(drafted)).toEqual(tree(made));
  // As asked of new: --no-sample-data stays so through the draft.
  const bare = tempDir("smithable-new-");
  expect(await create(bare, quiet, "crm", { ...options, sampleData: false })).toBe(0);
  const bareDraft = tempDir("smithable-content-");
  expect(
    await create(bareDraft, quiet, "crm", { ...options, sampleData: false, stopAt: "content" }),
  ).toBe(0);
  expect(await buildDraft(bareDraft, quiet)).toBe(0);
  expect(tree(bareDraft)).toEqual(tree(bare));
  vi.unstubAllEnvs();
});

test("a failed build keeps the draft to try again", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const dir = tempDir("smithable-content-");
  expect(await create(dir, quiet, "crm", { admin: "owner@example.org", stopAt: "content" })).toBe(
    0,
  );
  generated.exit = 1;
  try {
    expect(await buildDraft(dir, quiet)).not.toBe(0);
  } finally {
    generated.exit = 0;
    vi.unstubAllEnvs();
  }
  expect(typeof readDraft(dir)).toBe("object");
  expect(readFileSync(join(dir, DRAFT_DIR, "preview.html"), "utf8")).toContain(
    "The picture library was not looked in",
  );
});

test("a project whose parent cannot be written builds its draft all the same", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const parent = tempDir("smithable-parent-");
  const dir = join(parent, "app");
  expect(await create(dir, quiet, "crm", { admin: "owner@example.org", stopAt: "content" })).toBe(
    0,
  );
  const whole = tree(join(dir, DRAFT_DIR));
  fsFails.made = [];
  fsFails.on = true;
  try {
    // A failed build first: the draft comes back across the disks, every file.
    generated.exit = 1;
    expect(await buildDraft(dir, quiet)).not.toBe(0);
    expect(tree(join(dir, DRAFT_DIR))).toEqual(whole);
    generated.exit = 0;
    expect(await buildDraft(dir, quiet)).toBe(0);
  } finally {
    fsFails.on = false;
    generated.exit = 0;
    vi.unstubAllEnvs();
  }
  expect(existsSync(join(dir, DRAFT_DIR))).toBe(false);
  expect(readdirSync(parent)).toEqual(["app"]);
  expect(fsFails.made.length).toBeGreaterThan(0);
  expect(fsFails.made.filter((made) => existsSync(made))).toEqual([]);
});

test("a draft whose folder cannot be removed after its copy keeps the copy, and says where", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const parent = tempDir("smithable-parent-");
  const dir = join(parent, "app");
  expect(await create(dir, quiet, "crm", { admin: "owner@example.org", stopAt: "content" })).toBe(
    0,
  );
  const whole = tree(join(dir, DRAFT_DIR));
  fsFails.on = true;
  fsFails.removal = true;
  let kept = "";
  try {
    await buildDraft(dir, quiet).catch((error: { kept?: string }) => {
      kept = error.kept ?? "";
    });
  } finally {
    fsFails.on = false;
    fsFails.removal = false;
    vi.unstubAllEnvs();
  }
  expect(kept).not.toBe("");
  expect(tree(kept)).toEqual(whole);
  rmSync(dirname(kept), { recursive: true, force: true });
});

test("a build that throws keeps the draft, and a folder of that name beside the project is left alone", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const dir = tempDir("smithable-content-");
  expect(await create(dir, quiet, "crm", { admin: "owner@example.org", stopAt: "content" })).toBe(
    0,
  );
  const sibling = `${resolve(dir)}.content-draft`;
  mkdirSync(sibling, { recursive: true });
  writeFileSync(join(sibling, "mine.txt"), "keep");
  generated.throws = true;
  try {
    await expect(buildDraft(dir, quiet)).rejects.toThrow("generation broke");
  } finally {
    generated.throws = false;
    vi.unstubAllEnvs();
  }
  expect(typeof readDraft(dir)).toBe("object");
  expect(readFileSync(join(sibling, "mine.txt"), "utf8")).toBe("keep");
});

test("the preview shows each pick's why and what nothing fitted", () => {
  const dir = tempDir("smithable-preview-");
  const preview = writeDraft(dir, {
    version: 1,
    described: true,
    picks: [{ slot: "hero", file: "hero.webp", alt: "A <tool> wall", why: ["tool", "library"] }],
    misses: { hero: false, logo: true, models: ["Loan"] },
    looked: true,
    sampleData: true,
  });
  const html = readFileSync(preview, "utf8");
  expect(html).toContain("why: tool, library");
  expect(html).toContain("A &lt;tool&gt; wall");
  expect(html).toContain("Nothing fitted: the mark, Loan's records.");
});

test("--from-draft on a folder without a draft refuses", async () => {
  const errors: string[] = [];
  expect(await buildDraft(tempDir(), { out: () => {}, err: (s) => errors.push(s) })).toBe(1);
  expect(errors.join("")).toContain("no content draft");
});
