import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/**
 * Every module of the CLI that writes files itself, and why that is not the project's tree done
 * as this process (tree-files.ts says why it must not be). A new one fails here until it is
 * placed: through changeTree, or here with its reason.
 */
const WRITES_ITSELF: Record<string, string> = {
  "advisories.ts": "its cache in the home folder",
  "anthropic.ts": "the usage log named by the environment",
  "ask.ts": "the loose-answer log and the model cache named by the environment",
  "as-project.ts":
    "a space to its own standard error, to learn whether its starter is there, and as the project's user a line in data/.smithable when it is not",
  "backup.ts":
    "its own scratch folders and the --to folder; restore without --container is the command line's, on a project of the person's own",
  "bedrock.ts": "its own scratch folder (wx) and the usage log",
  "card.ts": "the --out file",
  "claude-code.ts": "removes its own scratch folder",
  "code.ts": "removes its own draft parent after the working copy is removed through changeTree",
  "content-draft.ts":
    "sets the command line's draft aside beside the project or in the system's temporary folder, never inside it",
  "database.ts": "inside asProject",
  "deploy.ts": "the command line's deploy, on a project of the person's own",
  "detach.ts": "the command line's detach, on a project of the person's own",
  "generation-job.ts": "beside the project, not in it",
  "import.ts": "inside asProject",
  "ink-wash-worker.ts": "the prepared offer in Studio's private scratch folder",
  "kept-run.ts":
    "removes its own scratch parent outside the project after the copy is removed through removeTree",
  "kept-upgrade.ts":
    "removes its commit's own index, inside .git (never in the tree); git itself makes the folder",
  "look-sheet.ts":
    "the look sheet in the cache folder, checked on real paths never to be the project",
  "managed.ts": "its own scratch folder (wx)",
  "making-mark.ts": "Studio's own file beside the project (wx, renamed); else changeTree",
  "media-cache.ts": "inside asProject, under public/media only",
  "new-preview.ts": "a private local preview cache outside the project",
  "new.ts": "a new folder, or the folder beside the project a replacement is made in",
  "old-version.ts":
    "the old version's worktree in the CLI's cache; its record goes through changeTree",
  "op-recovery.ts":
    "the marker of a change in progress, inside .git (never in the tree); the tree is put back through git",
  "picture-style.ts": "inside asProject",
  "pictures.ts": "the picture cache, and a new app's pictures (from new.ts)",
  "pitr.ts": "its own scratch folders (wx); --yes writes the app's database, command line only",
  "project-mutation.ts":
    "its lock files, inside .git or data/.smithable/lock (never in the tree); with a project user, private under the temp folder",
  "project-writes.ts":
    "removes its commit's own index, inside .git (never in the tree); the tree goes through changeTree",
  "release-review.ts":
    "the command line's deploy and Studio's release review: data/.smithable/release-review, wx and checked links (left for a later step)",
  "replace.ts":
    "the folder beside the project, and syncHere inside asProject; touches src/db/index.ts's time",
  "report.ts": "the reports list in the home folder; the last failure goes through changeTree",
  "runtime-preflight.ts":
    "removes its own scratch parent outside the project after the candidate is removed as the project user",
  "sample-scenario.ts": "a path its caller gives (wx)",
  "secrets.ts": "its own scratch folders",
  "security.ts":
    "the command line's security and deploy, in data/.smithable/reports of a project of the person's own",
  "stale-work.ts":
    "owned stale scratch folders and pre-move build recovery, without following links",
  "static.ts": "--out, or data/static of a project of the person's own (command line only)",
  "studio-ink-wash.ts": "cleans up its private scratch folder outside the project",
  "test-dir.ts": "the tests' folders",
  "theme-fonts.ts": "a folder its caller gives",
  "theme-lab.ts": "its own scratch app, or --app's preview config (a local command)",
  "tool-steps.ts": "the app's tools: in the project worker where no project code loads here",
  "tree-files.ts": "the child's side of changeTree",
  "undo.ts": "its own scratch folder (wx)",
  "undone-start.ts": "a note for the next question, inside .git (never in the tree)",
  "validate.ts": "the command line's validate --write",
  "verify.ts": "--out; the kept result goes through changeTree; test runs are the command line's",
  "website-answers.ts":
    "a per-user cache of model answers outside every project, private folders, links refused",
  "website-assets.ts":
    "a new app's assets (from new.ts) and review-assets --approve, wx and checked links",
  "website-generation.ts": "a new app's site (from new.ts)",
  "website-input.ts": "the inputs folder beside the project, owner, mode and links checked",
};

const WRITE =
  /^(writeFileSync|appendFileSync|mkdirSync|mkdtempSync|rmSync|rmdirSync|unlinkSync|cpSync|copyFileSync|renameSync|symlinkSync|linkSync|utimesSync|lutimesSync|futimesSync|truncateSync|ftruncateSync|chmodSync|fchmodSync|lchmodSync|chownSync|fchownSync|lchownSync|openSync|writeSync|writevSync|createWriteStream|WriteStream|writeFile|appendFile|mkdir|mkdtemp|rm|rmdir|cp|copyFile|rename|unlink|symlink|link|utimes|lutimes|truncate|chmod|lchmod|chown|lchown|open|write|writev|promises|default)$/;

/**
 * Whether a module's own code may write files: it imports or re-exports a writing function of
 * node:fs (by its name, also under another one, `promises` and `default` included), or the whole
 * module (`* as fs`, a default import, `import()`, `getBuiltinModule`, a `createRequire`d require), whose
 * every function it may call. A child's code in a string (`require("fs")` sent to a container) is
 * not this process's. It errs on the side of finding a writer: a module that only reads through a
 * whole-module import is listed with that reason.
 */
function writesFiles(source: string): boolean {
  const text = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const fs = String.raw`["'\`](?:node:)?fs(?:\/promises)?["'\`]`;
  if (new RegExp(String.raw`\bimport\s*\(\s*${fs}`).test(text)) return true;
  if (new RegExp(String.raw`\bgetBuiltinModule\s*\(\s*${fs}`).test(text)) return true;
  // A require of its own (createRequire) loading node:fs; `require("fs")` alone is a child's code.
  if (new RegExp(String.raw`\bcreateRequire\s*\([^)]*\)\s*\(\s*${fs}`).test(text)) return true;
  if (/\bcreateRequire\b/.test(text) && new RegExp(String.raw`\brequire\s*\(\s*${fs}`).test(text))
    return true;
  for (const m of text.matchAll(
    new RegExp(String.raw`^\s*(?:import|export)(?!\s+type\b)\s*([^;]*?)\s*from\s*${fs}`, "gm"),
  )) {
    const clause = m[1] ?? "";
    const named = /\{([^}]*)\}/.exec(clause);
    if (
      clause
        .replace(/\{[^}]*\}/, "")
        .replace(/,/g, "")
        .trim()
    )
      return true;
    const names = (named?.[1] ?? "").split(",").map((n) => n.trim().replace(/^["']|["']$/g, ""));
    if (names.some((n) => !n.startsWith("type ") && WRITE.test(n.split(/["']?\s+as\s+/)[0] ?? "")))
      return true;
  }
  return false;
}

test("every module that writes files itself is placed, with its reason", () => {
  const here = new URL(".", import.meta.url).pathname;
  const writers = readdirSync(here, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .filter((f) => writesFiles(readFileSync(join(here, f), "utf8")));
  expect(writers.sort()).toEqual(Object.keys(WRITES_ITSELF).sort());
});

test("a module that writes is found however it imports node:fs", () => {
  for (const text of [
    'import { writeFileSync } from "node:fs";',
    'import { readFileSync, writeFileSync as put } from "node:fs";',
    'import * as fs from "node:fs";',
    'import fs from "fs";',
    'import fs, { readFileSync } from "node:fs";',
    'import { open } from "node:fs/promises";',
    'import {\n  openSync,\n  readSync,\n} from "node:fs";',
    'const fs = await import("node:fs");',
    "import { writeFileSync } from 'node:fs';",
    "const fs = await import('fs');",
    'import { promises as fsp } from "node:fs";',
    'import { default as fs } from "node:fs";',
    'import { mkdtempSync, chmodSync } from "node:fs";',
    'import {\n  // a note\n  writeFileSync,\n} from "node:fs";',
    '  import{writeFileSync}from"node:fs";',
    'export { writeFileSync } from "node:fs";',
    'export * from "node:fs";',
    'const fs = process.getBuiltinModule("node:fs");',
    'const require = createRequire(import.meta.url);\nconst fs = require("node:fs");',
    'const fs = createRequire(import.meta.url)("node:fs");',
  ])
    expect(writesFiles(text), text).toBe(true);
  for (const text of [
    'import { readFileSync, statSync } from "node:fs";',
    'import type { Stats } from "node:fs";',
    'import { type WriteStream, readFileSync } from "node:fs";',
    'const code = `const fs=require("fs");fs.rmSync("/data/x")`;',
    'const require = createRequire(import.meta.url);\nconst plugin = require("./plugin.js");',
  ])
    expect(writesFiles(text), text).toBe(false);
});

test("a fresh file is written only where none is, and never over one that is there", async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { changeTree } = await import("./tree-files.js");
  const dir = mkdtempSync(join(tmpdir(), "fresh-"));
  changeTree([{ path: join(dir, "images", "new.webp"), data: "one", fresh: true }]);
  expect(readFileSync(join(dir, "images", "new.webp"), "utf8")).toBe("one");
  writeFileSync(join(dir, "images", "there.webp"), "theirs");
  expect(() =>
    changeTree([{ path: join(dir, "images", "there.webp"), data: "mine", fresh: true }]),
  ).toThrow();
  expect(readFileSync(join(dir, "images", "there.webp"), "utf8")).toBe("theirs");
  rmSync(dir, { recursive: true, force: true });
});
