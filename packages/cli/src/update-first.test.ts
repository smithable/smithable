import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { delimiter, dirname, join } from "node:path";
import type { Work } from "@smithable/ai";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { buildRest } from "./build-work.js";
import type { Coder } from "./code.js";
import { customize } from "./customize.js";
import { generate, hashFile, readRecord } from "./generate.js";
import { git } from "./git.js";
import { runtimeDrift } from "./maintenance.js";
import type { RuntimeStage } from "./op-flags.js";
import { beginOp } from "./op-recovery.js";
import { type LibraryVersion, sha256, type VersionEntry } from "./picture-style.js";
import { libraryBase } from "./pictures.js";
import { withProjectMutationSync } from "./project-mutation.js";
import { projectRevision } from "./project-revision.js";
import { reloadPicture } from "./proposal.js";
import { redo } from "./redo.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { pinnedPictureVersion } from "./studio-picture-styles.js";
import { contentRoutes } from "./studio-routes-content.js";
import { trace } from "./studio-trace.js";
import { teach } from "./teach.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";

const SPEC = `smithable: 0.1
app: { name: Shop, description: Roof repair }
models:
  Customer: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero: {}
  customers: { crud: Customer }
`;
const KIT = "src/kit/ModelTable.tsx";
const ROUTE = "src/routes/customers/index.tsx";
const PAGE = "src/custom/pages/customers.tsx";
const UPDATE = "smithable: Update app runtime";

beforeEach(() => vi.stubEnv("SMITHABLE_AI_POLICY", "best-available"));
afterEach(() => vi.unstubAllEnvs());

const text = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const put = (dir: string, path: string, data: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), data);
};
const save = (dir: string, message: string) => {
  git(dir, ["add", "-A"]);
  expect(git(dir, ["commit", "-q", "-m", message]).ok).toBe(true);
};
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const subjects = (dir: string, since: string) =>
  git(dir, ["log", "--reverse", "--format=%s", `${since}..HEAD`]).out.split("\n");
const filesOf = (dir: string, commit: string) =>
  git(dir, ["show", "--format=", "--name-only", commit]).out.split("\n");

/**
 * An app an earlier engine made: a kit file as it was then, recorded as written, and that engine in
 * the lock. Its pnpm does nothing, or fails at the step in `failing`.
 */
async function oldApp({ spec = SPEC, failing = "none" } = {}): Promise<string> {
  const root = tempDir("smithable-update-first-");
  const dir = join(root, "app");
  put(dir, "smithable.yml", SPEC);
  put(dir, "smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  put(dir, "public/images/hero.webp", "roof-a");
  put(
    dir,
    "public/images/pictures.json",
    JSON.stringify({
      "hero.webp": { generated: true, version: "v1", entry: "roof-a", role: "hero" },
    }),
  );
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  put(dir, KIT, `// As it was.\n${text(dir, KIT)}`);
  const lock = JSON.parse(text(dir, "smithable.lock"));
  put(dir, "smithable.lock", JSON.stringify({ ...lock, kitRevision: "earlier" }));
  const record = readRecord(dir);
  for (const path of [KIT, "smithable.lock"]) record.files[path] = hashFile(join(dir, path));
  put(dir, ".smithable/files.json", JSON.stringify(record));
  put(dir, "node_modules/demo/index.js", "");
  put(dir, "smithable.yml", spec);
  put(
    root,
    "bin/pnpm",
    `#!${process.execPath}\nif (process.argv[2] === ${JSON.stringify(failing)}) { console.error("stand-in check failed"); process.exit(1); }\n`,
  );
  chmodSync(join(root, "bin/pnpm"), 0o755);
  vi.stubEnv("PATH", `${join(root, "bin")}${delimiter}${process.env.PATH}`);
  git(dir, ["init", "-q"]);
  save(dir, "smithable: start of history");
  expect(runtimeDrift(dir).differences).toEqual(["kit revision"]);
  return dir;
}

/** The two commits a command leaves in an old app: the update, with the kit, then its own change. */
function updatedThen(dir: string, before: string, subject: string): string[] {
  expect(subjects(dir, before)).toEqual([UPDATE, subject]);
  expect(filesOf(dir, "HEAD^")).toEqual(expect.arrayContaining([KIT, "smithable.lock"]));
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(runtimeDrift(dir).differences).toEqual([]);
  const own = filesOf(dir, "HEAD");
  expect(own).not.toContain(KIT);
  expect(own).not.toContain("smithable.lock");
  return own;
}

const coder = (write: (draft: string, prompt: string) => void): Coder => ({
  name: "stand-in",
  location: "local",
  async run(draft, prompt) {
    write(draft, prompt);
    return {
      provider: "stand-in",
      model: "stand-in",
      tier: "frontier",
      inputTokens: 1,
      outputTokens: 1,
      currency: "USD",
    };
  },
});

test("customize updates an old app first: its own commit holds the page's files alone", async () => {
  const dir = await oldApp();
  const before = head(dir);
  const io = captureIo();
  const stages: (RuntimeStage | null)[] = [];
  const runtimeProgress = (stage: RuntimeStage | null) => stages.push(stage);
  expect(await customize(dir, io, "page:customers", "cli", { runtimeProgress }), io.stderr).toBe(0);
  expect(updatedThen(dir, before, "smithable: Customize page customers").sort()).toEqual([
    ".smithable/files.json",
    ".smithable/oplog.jsonl",
    PAGE,
    ROUTE,
  ]);
  expect(text(dir, PAGE)).toContain('"#/kit/ImportDialog"');
  expect(text(dir, "src/kit/ImportDialog.tsx")).toContain("export function ImportDialog");
  expect([stages[0], stages.at(-1)]).toEqual(["preparing", null]);
  // One undo takes the page back, and leaves the app updated.
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(git(dir, ["diff", "--name-only", "HEAD~2", "HEAD"]).out).toBe("");
});

test("a hand-edited page of an old app can still be customized, and undo gives the edit back", async () => {
  const dir = await oldApp();
  const edited = text(dir, ROUTE).replace("return (", "// Mine.\n  return (");
  expect(edited).toContain("// Mine.");
  put(dir, ROUTE, edited);
  save(dir, "By hand");
  const before = head(dir);
  const io = captureIo();
  expect(await customize(dir, io, "page:customers"), io.stderr).toBe(0);
  updatedThen(
    dir,
    before,
    "smithable: Customize page customers (moving the hand edit of its route)",
  );
  expect(filesOf(dir, "HEAD^")).not.toContain(ROUTE);
  expect(text(dir, PAGE)).toContain("// Mine.");
  expect(text(dir, ROUTE)).not.toContain("// Mine.");
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(text(dir, ROUTE)).toBe(edited);
  // It is a hand edit still: nothing writes over it unseen.
  const next = captureIo();
  expect(await generate(dir, next, { tools: false, force: false })).toBe(1);
  expect(next.stderr).toContain("smithable customize page:customers");
  // Redo moves it once more.
  expect(await redo(dir, io), io.stderr).toBe(0);
  expect(text(dir, PAGE)).toContain("// Mine.");
  expect(text(dir, ROUTE)).not.toContain("// Mine.");
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(trace(dir)[0]).toMatchObject({
    description: "Customize page customers (moving the hand edit of its route)",
    operation: { op: "customizePage", args: { page: "customers" } },
  });
});

test("an update that fails its checks stops the command, and nothing is changed", async () => {
  const dir = await oldApp({ failing: "typecheck" });
  const before = head(dir);
  const io = captureIo();
  expect(await customize(dir, io, "page:customers")).toBe(1);
  expect(io.stderr).toContain("stand-in check failed");
  expect(head(dir)).toBe(before);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
});

test("teach updates an old app first, though nothing can generate its new section yet", async () => {
  const spec = `${SPEC}newsletter:\n  weekly: true\n`;
  const dir = await oldApp({ spec });
  const before = head(dir);
  const io = captureIo();
  const writes = coder((draft) =>
    put(
      draft,
      "smithable/plugins/newsletter/plugin.mjs",
      'export default { for: 2, key: "newsletter", description: "Letters.", schema: { type: "object" }, expand() { return {}; } };\n',
    ),
  );
  expect(await teach(dir, io, "newsletter", writes), io.stderr).toBe(0);
  const own = updatedThen(dir, before, "smithable: Teach Smithable the newsletter section");
  expect(own).toContain("smithable/plugins/newsletter/plugin.mjs");
  expect(filesOf(dir, "HEAD^")).not.toContain("smithable.yml");
  expect(text(dir, "smithable.yml")).toBe(spec);
});

test("a build updates an old app first, and after a stop goes on from the plan it was given", async () => {
  const dir = await oldApp();
  const before = head(dir);
  const base = projectRevision(dir);
  const work: Work[] = [
    {
      does: "Orders the stops.",
      place: "action",
      at: "action:planRoute",
      steps: [{ op: "addAction", args: { action: "planRoute", intent: "Order the stops." } }],
    },
  ];
  const file = "src/custom/actions/plan-route.ts";
  const io = captureIo();
  const idle = coder(() => {});
  expect(await buildRest(dir, io, "Plan the route", work, base, { coder: idle })).toBe(1);
  expect(io.stderr).toContain("The coder changed nothing");
  expect(subjects(dir, before)).toEqual([UPDATE]);
  const writes = coder((draft) => put(draft, file, `${text(draft, file)}// Written.\n`));
  expect(await buildRest(dir, io, "Plan the route", work, base, { coder: writes }), io.stderr).toBe(
    0,
  );
  expect(updatedThen(dir, before, "smithable: Build action planRoute as custom code")).toContain(
    file,
  );
});

/** A picture library with another picture to step to. */
function library() {
  const entries: VersionEntry[] = ["roof-a", "roof-b"].map((id) => ({
    id,
    kind: "hero",
    generated: true,
    tags: ["roof"],
    alt: `A ${id}`,
    sha256: sha256(Buffer.from(id)),
    url: `${libraryBase()}/files/${id}.webp`,
  }));
  const version: LibraryVersion = { version: "v1", entries, styles: [] };
  return pinnedPictureVersion(
    version,
    async (input) => new Response(String(input).split("/files/")[1]?.replace(".webp", "") ?? ""),
  );
}

test.each([
  ["", false],
  [", also after an update that was cut off", true],
])("a reloaded picture updates an old app first%s", async (_name, cutOff) => {
  const dir = await oldApp();
  const before = head(dir);
  if (cutOff) {
    const marker = { id: "cut", snapshot: false, importing: false, runtime: "keep" as const };
    expect(beginOp(dir, marker)).toBe(true);
    put(dir, KIT, "half an update");
  }
  const fetchFn = library();
  const io = captureIo();
  expect(await reloadPicture(dir, io, "hero.webp", { fetchFn }), io.stderr).toBe(0);
  expect(updatedThen(dir, before, "smithable: Reload the picture hero.webp")).toContain(
    "public/images/hero.webp",
  );
  expect(text(dir, "public/images/hero.webp")).toBe("roof-b");
});

test("a change that meets the update is told so, not left waiting", async () => {
  const dir = await oldApp();
  const io = captureIo();
  let told = "";
  const runtimeProgress = (stage: RuntimeStage | null) => {
    if (stage !== "dependencies") return;
    try {
      withProjectMutationSync(dir, () => {});
    } catch (error) {
      told = String(error);
    }
  };
  const update = { runtimeProgress };
  expect(await reloadPicture(dir, io, "hero.webp", { fetchFn: library(), update }), io.stderr).toBe(
    0,
  );
  expect(told).toContain("The app has been updating to this version of Smithable");
});

test("what someone saves while the update runs is neither in the reload nor thrown away", async () => {
  const dir = await oldApp();
  const before = head(dir);
  const io = captureIo();
  const spec = `${SPEC}# mine\n`;
  // Told that the update is over, just before the reload would write.
  const runtimeProgress = (stage: RuntimeStage | null) => {
    if (stage === "applying-edit") put(dir, "smithable.yml", spec);
  };
  const update = { runtimeProgress };
  expect(await reloadPicture(dir, io, "hero.webp", { fetchFn: library(), update })).toBe(1);
  expect(io.stderr).toContain("Commit or discard these changes first");
  expect(subjects(dir, before)).toEqual([UPDATE]);
  expect(text(dir, "smithable.yml")).toBe(spec);
  expect(text(dir, "public/images/hero.webp")).toBe("roof-a");
});

test("Studio follows an update made by one of these commands", async () => {
  const dir = await oldApp();
  const restored = vi.fn();
  const changed = vi.fn();
  const answers: unknown[] = [];
  const ctx = {
    dir,
    installed: () => "packages",
    restored,
    changed,
    capture: async (run: (io: ReturnType<typeof captureIo>) => number | Promise<number>) => {
      const io = captureIo();
      return { ok: (await run(io)) === 0, output: io.stdout + io.stderr };
    },
  } as unknown as StudioContext;
  const customizeHere = () =>
    contentRoutes(ctx, {
      req: { method: "POST", headers: {} } as IncomingMessage,
      url: new URL("http://studio/api/customize"),
      json: (data: unknown) => answers.push(data) > 0,
      body: async () => ({ page: "customers" }),
    } as unknown as Exchange);
  await customizeHere();
  expect(answers[0]).toMatchObject({
    ok: true,
    runtime: { commit: git(dir, ["rev-parse", "HEAD^"]).out },
  });
  expect(restored.mock.calls).toEqual([["packages"]]);
  expect(changed).not.toHaveBeenCalled();
  // No update and no change: the preview has nothing to follow.
  await customizeHere();
  expect(answers[1]).toMatchObject({ ok: false });
  expect(answers[1]).not.toHaveProperty("runtime");
  expect(restored).toHaveBeenCalledTimes(1);
  expect(changed).not.toHaveBeenCalled();
});
