import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, test, vi } from "vitest";
import { DRAFT_DIR, readDraft, writeDraft } from "./content-draft.js";
import { buildDraft, create } from "./new.js";
import { tempDir } from "./test-dir.js";

// The build's tools (install, compile, seed, Git) are not this test's: what they are given is.
vi.mock("./generate.js", async (original) => ({
  ...(await original<object>()),
  generate: async () => 0,
}));
vi.mock("./git.js", async (original) => ({
  ...(await original<object>()),
  ensureRepository: () => {},
}));
vi.mock("./io.js", async (original) => ({
  ...(await original<object>()),
  exec: () => 0,
}));

const quiet = { out: () => {}, err: () => {} };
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
  expect(await buildDraft(drafted, quiet)).toBe(0);
  expect(tree(drafted)).toEqual(tree(made));
  vi.unstubAllEnvs();
});

test("the preview shows each pick's why and what nothing fitted", () => {
  const dir = tempDir("smithable-preview-");
  const preview = writeDraft(dir, {
    version: 1,
    described: true,
    picks: [{ slot: "hero", file: "hero.webp", alt: "A <tool> wall", why: ["tool", "library"] }],
    misses: { hero: false, logo: true, models: ["Loan"] },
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
