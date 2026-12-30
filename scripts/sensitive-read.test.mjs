import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  authorsOf,
  branchAuthor,
  check,
  familyOf,
  globToRegExp,
  independentRead,
  speaksFor,
} from "./sensitive-read.mjs";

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
const run = (paths, reads, messages = sonnet) =>
  check({ globs, paths, reads, messages: [messages].flat(), families });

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
  // In the body it is text, not a trailer; trailers may stand in more than one paragraph at the end.
  assert.deepEqual(
    authorsOf(`x\n\nCo-Authored-By: Claude Opus 5.5 <a@b>\nis the form.\n\nTask: T1`),
    [],
  );
  assert.deepEqual(authorsOf(`${sonnet}\n\nTask: T1\nSigned-off-by: A <a@b>`), ["sonnet"]);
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
test("a second approver counts alone, never on its own work, and none does when a commit hides its author", () => {
  const two = { ...families, rx: "q", ry: "q", "@approver": ["fable", "rx"] };
  const nameless = "x\n\nCo-Authored-By: Claude <noreply@anthropic.com>";
  const go = (reader, messages, branch) =>
    check({
      globs,
      paths: ["LICENSE"],
      reads: [r(reader)],
      messages: [messages].flat(),
      families: two,
      branch,
    });
  assert.equal(go("rx", sonnet, "fix/x"), "");
  assert.equal(go("rx", fable, "fable-1/x"), "");
  assert.match(go("rx", sonnet, "rx-2/x"), /an approve by fable, or/);
  const mystery = "x\n\nCo-Authored-By: Mystery 7 <noreply@example.com>";
  for (const reader of ["fable", "rx"])
    for (const messages of [
      [],
      nameless,
      mystery,
      "no trailer",
      [sonnet, nameless],
      [sonnet, "no trailer"],
    ])
      for (const branch of ["rx-2/x", "ry-1/x", "w4/x", undefined])
        assert.match(go(reader, messages, branch), /needs approving reads from two.*known model/);
  assert.match(go("opus", sonnet, "sonnet-1/x"), /an approve by fable or rx, or/);
  assert.match(go("rx", sonnet, "Rx-2/x"), /an approve by fable, or/);
  // A commit nobody claims may be the default family's: its reads are then not another family's.
  const rx = "x\n\nCo-Authored-By: Rx 2 <noreply@example.com>";
  const both = (reads) =>
    check({ globs, paths: ["LICENSE"], reads, messages: [rx, "no trailer"], families: two });
  assert.match(both([r("sonnet"), r("r3")]), /needs approving reads from two/);
});
test("an approver never counts alone for work signed with a name that may be its own", () => {
  const named = { ...families, maker: "s", rz: "s", other: "s", "@approver": ["fable", "rz"] };
  const go = (author, families, branch, ...reads) =>
    check({
      globs,
      paths: ["LICENSE"],
      reads: reads.length ? reads : [r("rz")],
      messages: [`x\n\nCo-Authored-By: ${author} <noreply@example.com>`],
      families,
      branch,
    });
  const same = { ...named, "@same:rz": ["maker", "other"] };
  for (const author of ["Maker 4 Rz", "MAKER", "Other 4", "Rz 4"])
    assert.match(go(author, same), /needs an approve by fable, or/, author);
  assert.match(go("Claude Sonnet 5.5", same, "maker-1/x"), /needs an approve by fable, or/);
  // Another approver still does, and that one still for others' work; its family's reads never count beside it.
  assert.equal(go("Maker 4 Rz", same, "", r("fable")), "");
  assert.equal(go("Claude Sonnet 5.5", same), "");
  assert.match(go("Maker 4 Rz", same, "", r("rz"), r("r1")), /LICENSE/);
  // One name, as the file's other settings have it, and no line at all.
  assert.match(go("Maker 4", { ...named, "@same:rz": "maker" }), /needs an approve by fable, or/);
  assert.equal(go("Maker 4", named), "");
  assert.equal(familyOf("@same:rz", same), undefined);
});
test("a line that says no fix file is needed may stand among the trailers", () => {
  const trailer = "Co-Authored-By: Claude Sonnet 5.5 <a@b>";
  for (const line of ["Fix file: none", "Fix file: none, because nothing an app gets changes"]) {
    assert.deepEqual(authorsOf(`x\n\n${line}\n${trailer}\nTask: T1`), ["sonnet"]);
    assert.deepEqual(authorsOf(`x\n\n${trailer}\n\n${line}`), ["sonnet"]);
    assert.equal(run(["LICENSE"], [r("fable")], `x\n\n${line}\n${trailer}`), "");
    assert.match(run(["LICENSE"], [r("fable")], `x\n\n${line}`), /known model/);
  }
  // Any other line of words before a colon is still text.
  for (const line of [
    "Some words: none",
    "Fix files: none",
    "The Fix file: none",
    "Fix file: example of the required attribution",
    "Fix file: fixes/a.yml",
    "Fix file: nonesuch",
    "Fix file: none of these",
    "Fix file: none, because ",
  ])
    assert.deepEqual(authorsOf(`x\n\n${line}\n${trailer}`), [], line);
});
test("the branch names its author only as <model>[-<advisor>]-<nr>/ with a known model", () => {
  const known = { ...families, rx: "q" };
  assert.deepEqual(branchAuthor("sonnet-opus-1/T1", known), ["sonnet", "opus"]);
  assert.deepEqual(branchAuthor("rx-2/t-1", known), ["rx"]);
  for (const b of ["w4/x", "mystery-1/x", "sonnet/x", "sonnet-1", undefined])
    assert.deepEqual(branchAuthor(b, known), []);
});
test("an ordinary read must be independent of every branch author and advisor", () => {
  const known = { ...families, sol: "q", terra: "q", argon: "s", "@same:opus": ["sonnet"] };
  const judge = (branch, message, reads) =>
    independentRead({ branch, messages: [message], reads, families: known });
  assert.match(judge("sonnet-opus-4/x", sonnet, [r("opus")]), /every read/);
  assert.equal(judge("sonnet-opus-4/x", sonnet, [r("sol", "verdict=medium")]), "");
  assert.equal(judge("terra-1/x", "x\n\nCo-Authored-By: GPT-6.1 Terra <a@b>", [r("opus")]), "");
  assert.match(
    judge("opus-1/x", "x\n\nCo-Authored-By: Claude Opus 5.6 <a@b>", [r("opus")]),
    /every read/,
  );
  assert.match(judge("fix/x", sonnet, [r("sonnet")]), /every read/);
  assert.match(judge("fix/x", "x", [r("opus")]), /every read/);
  assert.equal(judge("fix/x", "x", [r("sol")]), "");
  assert.deepEqual(authorsOf("x\n\nCo-Authored-By: GPT-6.1 Terra <a@b>"), ["terra"]);
  assert.deepEqual(authorsOf("x\n\nCo-Authored-By: GPT-6.1-Terra <a@b>"), ["terra"]);
  assert.deepEqual(authorsOf("x\n\nCo-Authored-By: Sol (gpt-6.2-sol) <a@b>"), ["sol"]);
  assert.deepEqual(authorsOf("x\n\nCo-Authored-By: GPT-6 <a@b>"), ["gpt-6"]);
  assert.match(
    check({
      globs,
      paths: ["LICENSE"],
      reads: [r("opus")],
      messages: [sonnet],
      families: known,
      branch: "sonnet-opus-4/x",
    }),
    /LICENSE/,
  );
  assert.equal(
    check({
      globs,
      paths: ["LICENSE"],
      reads: [r("argon"), r("sol")],
      messages: [sonnet],
      families: known,
      branch: "sonnet-opus-4/x",
    }),
    "",
  );
});
test("a family with an @only line is spoken for by the readers it names", () => {
  const strict = { ...families, "@only:q": ["r1", "old"], old: "q" };
  const go = (...reads) =>
    check({ globs, paths: ["LICENSE"], reads, messages: [sonnet], families: strict });
  assert.equal(go(r("r1", "verdict=none"), r("r3", "verdict=none")), "");
  assert.equal(go(r("old", "verdict=none"), r("r3", "verdict=none")), "");
  assert.match(go(r("r2"), r("r3")), /needs an approve by fable, or.*A read by r2 does not count/);
  assert.equal(go(r("r2"), r("r1"), r("r3")), "");
  assert.equal(go(r("R1"), r("r3")), "", "a name in capitals is the same reader");
  // A family without such a line is as it was, and an author is known whatever the line says.
  assert.equal(speaksFor("r3", strict), "s");
  assert.equal(familyOf("r2", strict), "q");
});
test("a name that every object has, or a setting's, is no reader", () => {
  for (const name of ["constructor", "toString", "__proto__", "@default", "@approver"])
    assert.equal(familyOf(name, families), undefined, name);
  assert.match(run(["LICENSE"], [r("constructor"), r("r3")]), /LICENSE/);
});
test("a medium read does not approve", () => {
  assert.match(run(["LICENSE"], [r("r1"), r("r3", "verdict=medium")]), /LICENSE/);
});

// The command runs however it is reached, and a pass says `ok`: a script that silently did nothing would look like a pass.
test("the command prints ok on a pass and the reason on a refusal, through a symlink or an encoded path", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-sens-read-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const odd = join(dir, "a b#c");
  mkdirSync(odd);
  copyFileSync(new URL("./sensitive-read.mjs", import.meta.url), join(odd, "sensitive-read.mjs"));
  symlinkSync(join(odd, "sensitive-read.mjs"), join(dir, "link.mjs"));
  writeFileSync(join(dir, "list"), "LICENSE\n");
  writeFileSync(join(dir, "reads"), "o/r #1 h r1 2026-12-07T00:00:00Z verdict=approve\n");
  writeFileSync(join(dir, "msgs"), JSON.stringify(sonnet));
  writeFileSync(join(dir, "fam"), "r1 q\nr2 s\nsonnet p\n@approver fable rx\nrx q\n@default p\n");
  const go = (script, paths, branch = "") =>
    spawnSync(
      "node",
      [script, join(dir, "list"), join(dir, "reads"), join(dir, "msgs"), join(dir, "fam"), branch],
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
  writeFileSync(join(dir, "reads"), "o/r #1 h rx 2026-12-07T00:00:00Z verdict=approve\n");
  assert.equal(go(join(odd, "sensitive-read.mjs"), "LICENSE\n").status, 0);
  // Two families, then the same with the first one's reader left out of its family's @only line.
  writeFileSync(
    join(dir, "reads"),
    "o/r #1 h r1 2026-12-07T00:00:00Z verdict=none\no/r #1 h r2 2026-12-07T00:00:00Z verdict=none\n",
  );
  assert.equal(go(join(odd, "sensitive-read.mjs"), "LICENSE\n").status, 0);
  writeFileSync(join(dir, "fam"), "r1 q\nr2 s\nrx q\nsonnet p\n@only:q rx old\n@default p\n");
  const left = go(join(odd, "sensitive-read.mjs"), "LICENSE\n");
  assert.equal(left.status, 1);
  assert.match(left.stdout, /A read by r1 does not count for a sensitive path/);
  writeFileSync(join(dir, "fam"), "r1 q\nr2 s\nsonnet p\n@approver fable rx\nrx q\n@default p\n");
  writeFileSync(join(dir, "reads"), "o/r #1 h rx 2026-12-07T00:00:00Z verdict=approve\n");
  writeFileSync(
    join(dir, "fam"),
    "r1 q\nsonnet p\n@approver fable rx\nrx q\n@same:rx r1 Sonnet\n@default p\n",
  );
  const alike = go(join(odd, "sensitive-read.mjs"), "LICENSE\n");
  assert.deepEqual([alike.status, /every read/.test(alike.stdout)], [1, true]);
  writeFileSync(join(dir, "fam"), "r1 q\nr2 s\nsonnet p\n@approver fable rx\nrx q\n@default p\n");
  const own = go(join(odd, "sensitive-read.mjs"), "LICENSE\n", "rx-1/t");
  assert.equal(own.status, 1);
  assert.match(own.stdout, /every read/);
});

test("the list on disk covers where actions and the page guard write access checks (T5001)", () => {
  const list = readFileSync(new URL("sensitive-paths.txt", import.meta.url), "utf8");
  const globs = list
    .split("\n")
    .map((l) => l.replace(/#.*/, "").trim())
    .filter(Boolean)
    .map(globToRegExp);
  for (const path of [
    "packages/adapter-tanstack/src/actions/route.ts",
    "packages/adapter-tanstack/src/actions/custom.ts",
    "packages/adapter-tanstack/src/generate.ts",
    "packages/adapter-tanstack/templates/src/kit/page-guard.ts",
    "packages/adapter-tanstack/src/owners.ts",
    "packages/adapter-tanstack/src/api/tools.ts",
    "packages/adapter-tanstack/src/pages/list.ts",
    "packages/adapter-tanstack/src/pages/record/index.ts",
    "packages/adapter-tanstack/templates/src/kit/words/en.ts",
    "packages/adapter-tanstack/templates/src/kit/words/sv.ts",
    "packages/adapter-tanstack/templates/src/kit/LegalPage.tsx",
    "packages/adapter-tanstack/templates/src/kit/Consent.tsx",
    "packages/adapter-tanstack/templates/src/kit/consent.ts",
    "packages/adapter-tanstack/src/generate/privacy.ts",
    "packages/adapter-tanstack/src/pages/legal.ts",
    // What an update does to an app's access file, its migrations and its records (T5556).
    "packages/cli/src/generate.ts",
    "packages/cli/src/older-rules.ts",
    "packages/cli/src/runtime-preflight.ts",
    "packages/cli/src/upgrade.ts",
    "packages/cli/src/upgrade-records.ts",
    "packages/cli/src/carried-names.ts",
    "packages/cli/src/database.ts",
    "packages/cli/src/kept-upgrade.ts",
    "packages/cli/src/pending-first.ts",
    "packages/cli/src/publish-drops.ts",
    "packages/cli/src/repeated-migrations.ts",
    "packages/cli/src/taken-back.ts",
    "packages/cli/src/undo-forward.ts",
    "packages/cli/src/undone-start.ts",
  ])
    assert.ok(
      globs.some((g) => g.test(path)),
      path,
    );
});

test("every line of the list names a file that is there: one that moves takes its place along (T5556)", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const files = spawnSync("git", ["ls-files"], { cwd: root, encoding: "utf8" }).stdout.split("\n");
  const lines = readFileSync(new URL("sensitive-paths.txt", import.meta.url), "utf8")
    .split("\n")
    .map((l) => l.replace(/#.*/, "").trim())
    .filter(Boolean);
  assert.ok(lines.length > 20);
  const gone = lines.filter((line) => !files.some((path) => globToRegExp(line).test(path)));
  assert.deepEqual(
    gone,
    [],
    `scripts/sensitive-paths.txt names what is not there: ${gone.join(", ")}. A file that was moved or renamed: put its new path on the list in the same change. One that was deleted: take its line away.`,
  );
});

test("shared.ts, off the list, writes no access check: those are in owners.ts, on it (T5035)", () => {
  const read = (file) =>
    readFileSync(new URL(`../packages/adapter-tanstack/src/${file}`, import.meta.url), "utf8");
  const made = [...read("owners.ts").matchAll(/^export (?:function|const) (\w+)/gm)].map(
    (m) => m[1],
  );
  assert.ok(made.includes("guard") && made.includes("ownerOf"));
  // What shared.ts passes on is owners.ts's own, every name of it, and no other file's of that name.
  const shared = read("shared.ts");
  const passed = /^export \{([^}]*)\} from "\.\/owners\.js";$/m.exec(shared)?.[1].match(/\w+/g);
  assert.deepEqual(passed?.sort(), made.sort());
  const code = shared.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  for (const word of ["guardPage", "allows(", "check(", "viewer", "AccessDenied", "beforeLoad"])
    assert.ok(!code.includes(word), `shared.ts writes ${word}: move it to owners.ts`);
});
