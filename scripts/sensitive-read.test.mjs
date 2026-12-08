import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { authorsOf, check, familyOf, globToRegExp } from "./sensitive-read.mjs";

const globs = ["packages/core/src/auth*.ts", ".github/**", "**/KIT-LICENSE", "LICENSE"];
const r = (reader, verdict = "verdict=approve") => ({ reader, verdict });
const sonnet = "x\n\nCo-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>";
const fable = "x\n\nCo-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>";
// Neutral reader names: the real map lives outside the repository (reader-families beside the records).
const families = {
  fable: "p",
  sonnet: "p",
  opus: "p",
  r1: "q",
  r2: "q",
  r3: "s",
  "@approver": "fable",
  "@default": "p",
};
const run = (paths, reads, messages = sonnet) => check({ globs, paths, reads, messages, families });

test("globs: * stays in a folder, ** crosses folders", () => {
  assert.ok(globToRegExp("packages/core/src/auth*.ts").test("packages/core/src/auth.ts"));
  assert.ok(!globToRegExp("packages/core/src/auth*.ts").test("packages/core/src/auth/x.ts"));
  assert.ok(globToRegExp(".github/**").test(".github/workflows/ci.yml"));
  assert.ok(globToRegExp("**/KIT-LICENSE").test("packages/adapter-tanstack/KIT-LICENSE"));
  assert.ok(globToRegExp("**/KIT-LICENSE").test("KIT-LICENSE"));
  assert.ok(!globToRegExp("LICENSE").test("docs/LICENSE"));
});
test("families and authors", () => {
  assert.equal(familyOf("R1", families), "q");
  assert.equal(familyOf("mystery", families), undefined);
  assert.deepEqual(authorsOf(fable), ["fable"]);
  assert.deepEqual(authorsOf("x\n\nCo-Authored-By: Claude <noreply@anthropic.com>"), ["claude"]);
});
test("an unlisted path needs nothing more", () => {
  assert.equal(run(["docs/a.md"], []), "");
});
test("a listed path with no reads is refused, naming the path", () => {
  assert.match(
    run(["a.ts", "packages/core/src/auth.ts"], [r("r1")]),
    /^packages\/core\/src\/auth\.ts is on the sensitive list/,
  );
});
test("a fable approve is enough, unless Fable wrote the pull request", () => {
  assert.equal(run([".github/ci.yml"], [r("fable")]), "");
  assert.match(run([".github/ci.yml"], [r("fable")], fable), /two families/);
});
test("a fable low is not an approve", () => {
  assert.match(run([".github/ci.yml"], [r("fable", "verdict=low")]), /\.github\/ci\.yml/);
});
test("two other families approve; the author's own family does not count", () => {
  assert.equal(run(["LICENSE"], [r("r1"), r("r3", "verdict=none")]), "");
  assert.match(run(["LICENSE"], [r("r1"), r("opus")]), /LICENSE/);
  assert.match(run(["LICENSE"], [r("r1"), r("r2")]), /LICENSE/);
});
test("Fable's own pull request: Opus is another model but the same family", () => {
  assert.match(run(["LICENSE"], [r("opus"), r("r1")], fable), /LICENSE/);
  assert.equal(run(["LICENSE"], [r("r1"), r("r3")], fable), "");
});
test("a medium read does not approve", () => {
  assert.match(run(["LICENSE"], [r("r1"), r("r3", "verdict=medium")]), /LICENSE/);
});

// The command runs however it is reached, and a pass says `ok`: a script that silently did nothing would look like a pass.
test("the command prints ok on a pass and the reason on a refusal, through a symlink or an encoded path", () => {
  const dir = mkdtempSync(join(tmpdir(), "sens-read-"));
  const odd = join(dir, "a b#c");
  mkdirSync(odd);
  copyFileSync(new URL("./sensitive-read.mjs", import.meta.url), join(odd, "sensitive-read.mjs"));
  symlinkSync(join(odd, "sensitive-read.mjs"), join(dir, "link.mjs"));
  writeFileSync(join(dir, "list"), "LICENSE\n");
  writeFileSync(join(dir, "reads"), "o/r #1 h r1 2026-12-07T00:00:00Z verdict=approve\n");
  writeFileSync(join(dir, "msgs"), sonnet);
  writeFileSync(join(dir, "fam"), "r1 q\nr2 s\nsonnet p\n@approver fable\n@default p\n");
  const go = (script, paths) =>
    spawnSync(
      "node",
      [script, join(dir, "list"), join(dir, "reads"), join(dir, "msgs"), join(dir, "fam")],
      {
        input: paths,
        encoding: "utf8",
      },
    );
  for (const script of [join(odd, "sensitive-read.mjs"), join(dir, "link.mjs")]) {
    const ok = go(script, "docs/a.md\n");
    assert.deepEqual([ok.status, ok.stdout], [0, "ok\n"], script);
    const no = go(script, "LICENSE\n");
    assert.equal(no.status, 1, script);
    assert.match(no.stdout, /LICENSE is on the sensitive list/);
  }
});
