import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, matchesGlob } from "node:path";
import { after, test } from "node:test";
import { DIR, entryFiles, gather, parse } from "./changelog.mjs";

const OLD = `# Changelog

Intro.

## Unreleased

- An old entry.

### Breaking

- An old break.

### The engine

- An old engine line.

## 0.1.0 (2026-10-11)

### Breaking

- Released.
`;

const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function write(root, path, text) {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
}
const read = (root, path = "CHANGELOG.md") => readFileSync(join(root, path), "utf8");

function folder(changelog = OLD) {
  const root = mkdtempSync(join(tmpdir(), "changelog-"));
  made.push(root);
  write(root, "CHANGELOG.md", changelog);
  write(root, `${DIR}/README.md`, "About this folder.\n");
  return root;
}

/** A repository of its own: a hook's GIT_* and the user's git config must not reach it. */
function repository() {
  const root = folder();
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  Object.assign(env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" });
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], {
      cwd: root,
      env,
      encoding: "utf8",
    });
  git("init", "-q", "-b", "main");
  const commit = (message) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  commit("start");
  const branch = (name, path, text) => {
    git("switch", "-q", "-c", name, "main");
    write(root, path, text);
    commit(name);
    git("switch", "-q", "main");
  };
  const merge = (name) => git("merge", "-q", "--no-ff", "-m", `merge ${name}`, name);
  return { root, branch, merge };
}

test("two branches that each add an entry merge one after the other, and are gathered", () => {
  const { root, branch, merge } = repository();
  branch("one", `${DIR}/T9.md`, "- A new thing.\n");
  branch("two", `${DIR}/T10.md`, "### Breaking\n\n- A new break (the engine).\n");
  merge("one");
  merge("two");
  assert.equal(read(root), OLD);
  assert.deepEqual(gather(root), { added: 2, files: 2 });
  assert.equal(
    read(root),
    OLD.replace("- An old entry.", "- A new thing.\n- An old entry.").replace(
      "- An old break.",
      "- A new break (the engine).\n- An old break.",
    ),
  );
  assert.deepEqual(entryFiles(root), { files: [], errors: [] });
  assert.ok(existsSync(join(root, DIR, "README.md")));
  const once = read(root);
  assert.deepEqual(gather(root), { added: 0, files: 0 });
  assert.equal(read(root), once);
});

test("a branch that still writes in CHANGELOG.md merges as it is", () => {
  const { root, branch, merge } = repository();
  branch("file", `${DIR}/T9.md`, "- A new thing.\n");
  branch("old", "CHANGELOG.md", OLD.replace("- An old entry.", "- By hand.\n- An old entry."));
  merge("file");
  merge("old");
  assert.deepEqual(entryFiles(root).errors, []);
  gather(root);
  assert.match(read(root), /## Unreleased\n\n- A new thing\.\n- By hand\.\n- An old entry\.\n/);
});

test("higher numbers go on top, a missing part is made in its place", () => {
  const root = folder();
  write(root, `${DIR}/T9.md`, "- Nine.\n\n### Fixes\n\n- A fix,\n  on two lines.\n");
  write(root, `${DIR}/T10.md`, "- Ten.\n\n### The app's API\n\n- An API line.\n");
  gather(root);
  assert.equal(
    read(root),
    OLD.replace("- An old entry.", "- Ten.\n- Nine.\n- An old entry.")
      .replace("### The engine", "### Fixes\n\n- A fix,\n  on two lines.\n\n### The engine")
      .replace(
        "- An old engine line.\n",
        "- An old engine line.\n\n### The app's API\n\n- An API line.\n",
      ),
  );
});

test("after a release there is no Unreleased part: it is made above the last release", () => {
  const released = "# Changelog\n\n## 0.1.0 (2026-10-11)\n\n### Breaking\n\n- Released.\n";
  const root = folder(released);
  write(root, `${DIR}/a-branch.md`, "- A thing.\n\n### Breaking\n\n- A break.\n");
  gather(root);
  assert.equal(
    read(root),
    released.replace(
      "## 0.1.0",
      "## Unreleased\n\n- A thing.\n\n### Breaking\n\n- A break.\n\n## 0.1.0",
    ),
  );
});

test("an empty Unreleased part takes the first entry", () => {
  const root = folder("# Changelog\n\n## Unreleased\n\n## 0.1.0\n\n- Released.\n");
  write(root, `${DIR}/T9.md`, "- A thing.\n");
  gather(root);
  assert.equal(
    read(root),
    "# Changelog\n\n## Unreleased\n\n- A thing.\n\n## 0.1.0\n\n- Released.\n",
  );
});

test("a run cut off before the files went puts no entry in twice", () => {
  const root = folder();
  write(root, `${DIR}/T9.md`, "- A thing.\n\n### Fixes\n\n- A fix.\n");
  gather(root);
  const once = read(root);
  write(root, `${DIR}/T9.md`, "- A thing.\n\n### Fixes\n\n- A fix.\n");
  assert.deepEqual(gather(root), { added: 0, files: 1 });
  assert.equal(read(root), once);
});

test("only a whole entry of the same part counts as already there", () => {
  const detailed = "- X.\n  Its details.";
  const root = folder(
    OLD.replace("- An old entry.", "- Y.\n\n  A second paragraph.").replace(
      "### The engine",
      `### Fixes\n\n${detailed}\n\n### The engine`,
    ),
  );
  const files = () => {
    // The first line of a longer entry, another part's entry, and one that only starts a longer one.
    write(root, `${DIR}/T9.md`, "- Y.\n\n### Breaking\n\n- X.\n");
    write(root, `${DIR}/T10.md`, `### Fixes\n\n- X.\n\n### The engine\n\n${detailed}\n`);
  };
  files();
  assert.deepEqual(gather(root), { added: 4, files: 2 });
  const once = read(root);
  assert.match(once, /## Unreleased\n\n- Y\.\n- Y\.\n\n {2}A second paragraph\./);
  assert.match(once, /### Breaking\n\n- X\.\n- An old break\./);
  assert.match(once, /### Fixes\n\n- X\.\n- X\.\n {2}Its details\./);
  assert.match(once, /### The engine\n\n- X\.\n {2}Its details\.\n- An old engine line\./);
  // Cut off before the files went, and run again.
  files();
  assert.deepEqual(gather(root), { added: 0, files: 2 });
  assert.equal(read(root), once);
});

test("an entry is not a plain document to CI: a pull request of one alone is linted", () => {
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const block = ci.split("# plain docs: begin")[1].split("# plain docs: end")[0];
  const globs = [...block.matchAll(/- "(.*)"/g)].map((m) => m[1]);
  assert.ok(globs.length > 5);
  for (const glob of globs) assert.ok(!matchesGlob(`${DIR}/T9.md`, glob), glob);
});

test("a file of the wrong form is named, and nothing is gathered", () => {
  for (const text of ["", "A line.\n", "### Other\n\n- x\n", "### Fixes\n", "<<<<<<< HEAD\n"])
    assert.notDeepEqual(parse(text).errors, [], JSON.stringify(text));
  const root = folder();
  write(root, `${DIR}/T9.md`, "- Fine.\n");
  write(root, `${DIR}/T10.md`, "Not an entry.\n");
  assert.match(entryFiles(root).errors.join("\n"), /docs\/changes\/T10\.md: line 1/);
  assert.throws(() => gather(root), /T10/);
  assert.equal(read(root), OLD);
  assert.ok(existsSync(join(root, DIR, "T9.md")));
});
