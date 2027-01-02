import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { create } from "./new.js";
import { previewPaths, readPreview } from "./new-preview.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { loadSpec } from "./validate.js";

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
  vi.unstubAllGlobals();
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

test("the preview and Apply use one saved business label for looks and pictures", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "");
  const project = draft(previewName);
  project.files["smithable.yml"] += "  home: { route: /, landing: { hero: {} } }\n";
  model.draft.mockResolvedValue({ ...project, businessSubject: "boat hire" });
  const library = ["boat", "lunar"].map((tag) => ({
    id: tag,
    kind: "hero",
    tags: [tag],
    alt: tag,
    url: `https://docs.smithable.ai/images/${tag}.webp`,
  }));
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith("/latest.json")) return Response.json({ version: "test" });
    if (url.endsWith("/versions/test.json"))
      return Response.json({ version: "test", entries: library, styles: [] });
    return new Response(url);
  });
  vi.stubGlobal("fetch", fetch);
  const dir = join(tempDir(), "project");
  const onBusinessSubject = vi.fn();
  const options = { describe: description, keepPreview: true, onBusinessSubject };
  expect(await create(dir, captureIo(), "records", options)).toBe(1);
  expect(onBusinessSubject.mock.calls).toEqual([["boat hire"]]);
  model.draft.mockResolvedValue({ ...project, businessSubject: "lunar survey" });
  const applied = captureIo();
  expect(await create(dir, applied, "records", { ...options, yes: true }), applied.stderr).toBe(0);
  expect(applied.stdout).toContain("Using the saved draft");
  expect(model.draft).toHaveBeenCalledOnce();
  expect(onBusinessSubject.mock.calls).toEqual([["boat hire"], ["boat hire"]]);
  expect(readFileSync(join(dir, "public/images/hero.webp"), "utf8")).toBe(library[0]?.url);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).not.toContain("businessSubject");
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

test("new --yes applies the last model-made preview after the model is removed", async () => {
  const dir = join(tempDir(), "project");
  const args = ["new", dir, "--describe", description, "--starter", "records"];
  model.providers.mockReturnValue([]);
  expect(await run(args, captureIo())).toBe(1);

  const syntheticCredential = "synthetic-preview-provider-credential";
  vi.stubEnv("OPENAI_API_KEY", syntheticCredential);
  model.providers.mockReturnValue([{ name: "fixture", apiKey: syntheticCredential }]);
  const preview = captureIo();
  expect(await run(args, preview)).toBe(1);
  expect(preview.stdout).toContain(previewName);

  const storage = join(process.env.XDG_CACHE_HOME ?? "", "smithable", "new-previews");
  const entries = readdirSync(storage);
  expect(entries).toHaveLength(1);
  const bytes = readFileSync(join(storage, entries[0] ?? ""), "utf8");
  expect(JSON.parse(bytes)).toHaveProperty("hasModel", true);
  expect(bytes).not.toContain(syntheticCredential);

  vi.clearAllMocks();
  vi.stubEnv("OPENAI_API_KEY", "");
  model.providers.mockReturnValue([]);
  const confirmed = captureIo();
  expect(await run([...args, "--yes"], confirmed), confirmed.stderr).toBe(0);
  expect(confirmed.stdout).toContain("Using the saved draft");
  expect(model.clarify).not.toHaveBeenCalled();
  expect(model.draft).not.toHaveBeenCalled();
  expect(model.samples).not.toHaveBeenCalled();
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain(previewName);
  expect(readFileSync(join(dir, "samples", "Artifact.yml"), "utf8")).toContain("Survey flask");
  expect(readdirSync(storage)).toEqual([]);
});

test("a legacy preview still uses the newest draft and its model availability", () => {
  const paths = previewPaths(join(tempDir(), "project"), { description }, { pictures: "1" });
  mkdirSync(dirname(paths.current), { recursive: true });
  const put = (path: string, app: string, time: number) => {
    writeFileSync(
      path,
      JSON.stringify({
        version: 1,
        name: "records",
        description,
        files: draft(app).files,
        samples: {},
      }),
      { mode: 0o600 },
    );
    utimesSync(path, time, time);
  };
  put(paths.withModel, previewName, 1000);
  expect(readPreview(paths, false)?.files["smithable.yml"]).toContain(previewName);
  expect(readPreview(paths, true)?.files["smithable.yml"]).toContain(previewName);

  const fallbackName = "Records Preview";
  put(paths.withoutModel, fallbackName, 1001);
  expect(readPreview(paths, false)?.files["smithable.yml"]).toContain(fallbackName);
  expect(readPreview(paths, true)).toBeUndefined();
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

// A drafted app that kept two of the booking starter's model names for another business (T3738).
const school = {
  kind: "draft",
  usage: [],
  files: {
    "smithable.yml": `smithable: 0.1
app:
  name: Harbour Driving
  description: Driving lessons by the harbour.
models:
  Instructor: { fields: { name: string!, photo: picture } }
  Session: { fields: { instructor: Instructor!, startsAt: datetime! } }
  Post:
    fields: { title: string!, body: markdown!, status: draft | published }
pages:
  instructors: { crud: Instructor }
  sessions: { crud: Session }
  posts: { crud: Post }
  blog: { articles: Post }
`,
    "smithable.auth.yml": `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { admin: all, member: { pages: all, read: [Post] } }
defaultRole: member
public:
  pages: [blog]
  read: [{ Post: { where: { status: published } } }]
admins: [owner@example.test]
`,
  },
};
const post = { title: "Roundabouts", body: "Look right, then go.", status: "published" };
const lesson = { instructor: "Greta", startsAt: "2026-12-14T09:00" };
const note = /^No example records could be written for .*$/gm;
const booked = (dir: string) => ["new", dir, "--describe", description, "--starter", "booking"];
const recordsOf = (dir: string) =>
  existsSync(join(dir, "samples")) ? readdirSync(join(dir, "samples")).sort() : [];
/** What a build of the app seeds. */
function seedOf(dir: string): string {
  const io = captureIo();
  const { ir, auth, samples, people } = loadSpec(dir, io);
  if (!ir || !auth) throw new Error(`invalid spec: ${io.stderr}`);
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    kitRevision: "test",
    auth,
    ...(samples ? { samples } : {}),
    ...(people ? { people } : {}),
  });
  return files.find((f) => f.path === "src/db/seed.ts")?.content ?? "";
}

test.each([
  ["failed or missing", {}, [], "this app, so it starts"],
  ["partial", { Post: [post] }, ["Post.yml"], "2 of its 3 kinds of records, so those start"],
  [
    "one that fits no model",
    { Instructor: [{ name: "Greta" }], Session: [lesson], Post: [{ title: "No body" }] },
    ["Instructor.yml", "Session.yml"],
    "1 of its 3 kinds of records, so that one starts",
  ],
  [
    "whole",
    { Instructor: [{ name: "Greta" }], Session: [lesson], Post: [post] },
    ["Instructor.yml", "Post.yml", "Session.yml"],
    undefined,
  ],
])(
  "a drafted app never has the starter's records: an answer that is %s (T3738)",
  async (_, samples, files, said) => {
    model.draft.mockResolvedValue(school);
    model.samples.mockResolvedValue({ samples, usage: [] });
    const saidOnce = (text: string) => {
      const found = text.match(note) ?? [];
      expect(found).toHaveLength(said ? 1 : 0);
      if (said) expect(found[0]).toContain(said);
      expect(found.join("")).not.toMatch(/Harbour|Instructor|Session|Post/);
    };
    // Made at once, and by way of a preview: the same app, and each says it once.
    const direct = join(tempDir(), "project");
    const made = captureIo();
    expect(await run([...booked(direct), "--yes"], made), made.stderr).toBe(0);
    saidOnce(made.stdout);
    const previewed = join(tempDir(), "project");
    const shown = captureIo();
    expect(await run(booked(previewed), shown)).toBe(1);
    saidOnce(shown.stdout);
    const confirmed = captureIo();
    expect(await run([...booked(previewed), "--yes"], confirmed), confirmed.stderr).toBe(0);
    expect(confirmed.stdout).toContain("Using the saved draft");
    saidOnce(confirmed.stdout);
    for (const dir of [direct, previewed]) {
      expect(recordsOf(dir)).toEqual(files);
      const seed = seedOf(dir);
      expect(seed).not.toMatch(/yoga|Vinyasa|Hatha|class/i);
      for (const table of ["instructor", "session", "post"])
        expect(seed).toMatch(new RegExp(`insert\\(schema\\.${table}s?\\)`));
      // Nor the starter's pictures, which a generated record with a picture would take.
      expect(existsSync(join(dir, "public/images/samples"))).toBe(false);
    }
  },
);

test("without sample data, or with none asked for, nothing is said and no record is the starter's (T3738)", async () => {
  model.draft.mockResolvedValue(school);
  const bare = join(tempDir(), "project");
  const io = captureIo();
  expect(await run([...booked(bare), "--yes", "--no-sample-data"], io), io.stderr).toBe(0);
  vi.stubEnv("SMITHABLE_NO_SAMPLES", "1");
  const quiet = join(tempDir(), "project");
  expect(await run([...booked(quiet), "--yes"], io), io.stderr).toBe(0);
  expect(model.samples).not.toHaveBeenCalled();
  expect([...recordsOf(bare), ...recordsOf(quiet)]).toEqual([]);
  expect(io.stdout).not.toMatch(note);
});

test("the starter itself keeps its records and pictures: plain, and without a model, previewed or not (T3738)", async () => {
  const plain = join(tempDir(), "project");
  const io = captureIo();
  expect(await run(["new", plain, "--starter", "booking"], io), io.stderr).toBe(0);
  model.providers.mockReturnValue([]);
  const direct = join(tempDir(), "project");
  expect(await run([...booked(direct), "--yes"], io), io.stderr).toBe(0);
  const previewed = join(tempDir(), "project");
  expect(await run(booked(previewed), captureIo())).toBe(1);
  expect(await run([...booked(previewed), "--yes"], io), io.stderr).toBe(0);
  expect(io.stdout).toContain("Using the saved draft");
  expect(io.stdout).not.toMatch(note);
  expect(recordsOf(plain)).toContain("people.yml");
  for (const dir of [direct, previewed]) {
    expect(recordsOf(dir)).toContain("Post.yml");
    expect(readFileSync(join(dir, "samples/Post.yml"), "utf8")).toContain("Vinyasa");
    expect(readdirSync(join(dir, "public/images/samples"))).toEqual(
      readdirSync(join(plain, "public/images/samples")),
    );
  }
  expect(recordsOf(previewed)).toEqual(recordsOf(direct));
});

test("a draft kept by a version that left it open is closed when it is applied (T4951)", async () => {
  const dir = join(tempDir(), "project");
  const args = ["new", dir, "--describe", description, "--starter", "records"];
  expect(await run(args, captureIo())).toBe(1);
  const storage = join(process.env.XDG_CACHE_HOME ?? "", "smithable", "new-previews");
  const path = join(storage, readdirSync(storage)[0] ?? "");
  const kept = JSON.parse(readFileSync(path, "utf8"));
  kept.files["smithable.auth.yml"] =
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: all }\nadmins: [owner@example.org]\npublic:\n  pages: [artifacts]\n  read: [Artifact]\n";
  writeFileSync(path, JSON.stringify(kept));
  const confirmed = captureIo();
  expect(await run([...args, "--yes"], confirmed), confirmed.stderr).toBe(0);
  expect(confirmed.stdout).toContain("Using the saved draft");
  expect(confirmed.stdout).toContain("kept private until you choose to show them");
  expect(readFileSync(join(dir, "smithable.auth.yml"), "utf8")).not.toContain("read: [Artifact]");
});
