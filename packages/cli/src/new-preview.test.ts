import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const model = vi.hoisted(() => ({
  clarify: vi.fn(),
  draft: vi.fn(),
  samples: vi.fn(),
  generate: vi.fn(),
  providers: vi.fn(),
}));

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

vi.mock("@smithable/ai", async (original) => ({
  ...(await original<typeof import("@smithable/ai")>()),
  clarifyProject: model.clarify,
  draftProjectByOperations: model.draft,
  draftSamples: model.samples,
}));
vi.mock("./ask.js", async (original) => ({
  ...(await original<typeof import("./ask.js")>()),
  providersFor: model.providers,
}));
vi.mock("./generate.js", () => ({ generate: model.generate }));
vi.mock("./git.js", async (original) => ({
  ...(await original<typeof import("./git.js")>()),
  ensureRepository: vi.fn(),
}));
vi.mock("./io.js", async (original) => ({
  ...(await original<typeof import("./io.js")>()),
  exec: () => 0,
}));

const description = "An archive of artifacts recovered by a lunar survey";
const previewName = "Lunar Survey Archive";
const draft = (name: string) => ({
  kind: "draft",
  usage: [],
  files: {
    "smithable.yml": `smithable: 0.1
app:
  name: ${name}
  description: Tracks artifacts found on a survey.
models:
  Artifact: { fields: { name: string! } }
pages:
  artifacts: { crud: Artifact }
`,
    "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\n",
  },
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("XDG_CACHE_HOME", tempDir("smithable-new-preview-cache-"));
  vi.stubEnv("SMITHABLE_DRAFT", "");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  vi.stubEnv("SMITHABLE_NO_SAMPLES", "");
  model.providers.mockReturnValue([{ name: "fixture" }]);
  model.clarify.mockResolvedValue({ starter: "records", questions: [], usage: [] });
  model.draft.mockResolvedValue(draft(previewName));
  model.samples.mockResolvedValue({ samples: { Artifact: [{ name: "Survey flask" }] }, usage: [] });
  model.generate.mockReset().mockResolvedValue(0);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

test("new --yes applies exactly the shown draft and samples without any model calls", async () => {
  const dir = join(tempDir(), "project");
  const args = ["new", dir, "--describe", description, "--starter", "records"];
  const first = captureIo();
  expect(await run(args, first)).toBe(1);
  expect(first.stdout).toContain(previewName);
  expect(first.stderr).toContain("Run again with --yes");
  expect(existsSync(dir)).toBe(false);
  expect(model.generate).not.toHaveBeenCalled();
  expect(model.clarify).toHaveBeenCalledTimes(1);
  expect(model.draft).toHaveBeenCalledTimes(1);
  expect(model.samples).toHaveBeenCalledTimes(1);

  const storage = join(process.env.XDG_CACHE_HOME ?? "", "smithable", "new-previews");
  const [entry] = readdirSync(storage);
  expect(entry).toMatch(/^[a-f0-9]{64}\.json$/);
  expect(statSync(join(storage, entry ?? "")).mode & 0o777).toBe(0o600);

  model.draft.mockResolvedValue(draft("A different app"));
  model.generate.mockResolvedValueOnce(1);
  expect(await run([...args, "--yes"], captureIo())).toBe(1);
  expect(readdirSync(storage)).toEqual([entry]);
  const second = captureIo();
  expect(await run([...args, "--yes"], second)).toBe(0);
  expect(second.stdout).toContain("Using the saved draft");
  expect(model.clarify).toHaveBeenCalledTimes(1);
  expect(model.draft).toHaveBeenCalledTimes(1);
  expect(model.samples).toHaveBeenCalledTimes(1);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain(previewName);
  expect(readFileSync(join(dir, "samples", "Artifact.yml"), "utf8")).toContain("Survey flask");
  expect(readdirSync(storage)).toEqual([]);
});

test("new --yes adapts the app when a model was set up after a no-model preview", async () => {
  const dir = join(tempDir(), "project");
  const args = ["new", dir, "--describe", description, "--starter", "records"];
  model.providers.mockReturnValue([]);
  const preview = captureIo();
  expect(await run(args, preview)).toBe(1);
  expect(preview.stdout).toContain("No model is set up");
  expect(preview.stderr).toContain("Run again with --yes");
  expect(model.draft).not.toHaveBeenCalled();

  model.providers.mockReturnValue([{ name: "fixture" }]);
  const confirmed = captureIo();
  expect(await run([...args, "--yes"], confirmed), confirmed.stderr).toBe(0);
  expect(confirmed.stdout).toContain("Starting from the records starter.");
  expect(confirmed.stdout).not.toContain("Using the saved draft");
  expect(model.draft).toHaveBeenCalledTimes(1);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain(previewName);
});

test("new --yes redrafts after the description or an option changes", async () => {
  for (const [confirmedDescription, flags] of [
    ["An archive of volcanic instruments", []],
    [description, ["--timezone", "Europe/Mariehamn"]],
  ] as const) {
    const dir = join(tempDir(), "project");
    model.draft.mockResolvedValue(draft(previewName));
    const args = ["new", dir, "--starter", "records", "--describe"];
    expect(await run([...args, description], captureIo())).toBe(1);
    model.draft.mockResolvedValue(draft("The replacement draft"));
    const output = captureIo();
    expect(
      await run([...args, confirmedDescription, "--yes", ...flags], output),
      output.stderr,
    ).toBe(0);
    expect(output.stdout).not.toContain("Using the saved draft");
    expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain("The replacement draft");
  }
  expect(model.draft).toHaveBeenCalledTimes(4);
});

test("new --yes drafts again when the kept preview is gone", async () => {
  const dir = join(tempDir(), "project");
  const args = ["new", dir, "--describe", description, "--starter", "records"];
  expect(await run(args, captureIo())).toBe(1);
  const storage = join(process.env.XDG_CACHE_HOME ?? "", "smithable", "new-previews");
  rmSync(storage, { recursive: true });

  model.draft.mockResolvedValue(draft("A fresh draft"));
  const output = captureIo();
  expect(await run([...args, "--yes"], output), output.stderr).toBe(0);
  expect(model.draft).toHaveBeenCalledTimes(2);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain("A fresh draft");
});

test("a failed same-key replacement leaves no older draft for --yes", async () => {
  const dir = join(tempDir(), "project");
  const args = ["new", dir, "--describe", description, "--starter", "records"];
  const first = captureIo();
  expect(await run(args, first)).toBe(1);
  expect(first.stdout).toContain(previewName);
  const storage = join(process.env.XDG_CACHE_HOME ?? "", "smithable", "new-previews");
  expect(readdirSync(storage)).toHaveLength(1);

  model.draft.mockResolvedValue(draft("The unsaved replacement"));
  vi.mocked(renameSync).mockImplementationOnce(() => {
    throw new Error("Preview rename failed");
  });
  const failed = captureIo();
  expect(await run(args, failed)).toBe(1);
  expect(failed.stderr).toContain("Could not save this preview");
  expect(failed.stderr).not.toContain("Draft saved");
  expect(failed.stdout).not.toContain("The unsaved replacement");
  expect(readdirSync(storage)).toEqual([]);

  model.draft.mockResolvedValue(draft("A fresh draft"));
  const confirmed = captureIo();
  expect(await run([...args, "--yes"], confirmed), confirmed.stderr).toBe(0);
  expect(confirmed.stdout).not.toContain("Using the saved draft");
  expect(model.draft).toHaveBeenCalledTimes(3);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain("A fresh draft");
});
