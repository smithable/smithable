import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkStyleRule, styleRuleHash, styleRuleId } from "@smithable/core";
import { afterEach, expect, test } from "vitest";
import { git } from "./git.js";
import { projectRevision } from "./project-revision.js";
import { styleRules } from "./style-rules.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// The person's own CSS: CRLF line endings and no last newline, kept byte for byte.
const OWN = '/* mine */\r\n[data-kit="nav"] { gap: 2rem; }';
const RULE = '[data-page="home"] [data-field="price"] { font-weight: bold }';

function project(): string {
  const dir = mkdtempSync(join(tmpdir(), "smithable-style-"));
  dirs.push(dir);
  git(dir, ["init", "-q"]);
  git(dir, ["config", "user.email", "test@example.com"]);
  git(dir, ["config", "user.name", "Test"]);
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Shop\n");
  mkdirSync(join(dir, "src", "custom"), { recursive: true });
  writeFileSync(join(dir, "src", "custom", "styles.css"), OWN);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  return dir;
}
const styles = (dir: string) => readFileSync(join(dir, "src", "custom", "styles.css"), "utf8");
const checked = () => {
  const c = checkStyleRule(RULE);
  if (!c.ok) throw new Error(c.reason);
  return c.rule;
};

test("adds a rule as one checkpoint, the rest of the file untouched, and undo takes it out", async () => {
  const dir = project();
  const io = captureIo();
  const ai = JSON.stringify({ request: "make the price bold", model: "m" });
  const code = await styleRules(dir, io, ["add", RULE], {
    hash: styleRuleHash(checked()),
    revision: projectRevision(dir),
    words: "make the price\nbold",
    ai,
  });
  expect(io.stderr).toBe("");
  expect(code).toBe(0);
  const text = styles(dir);
  expect(text.startsWith(OWN)).toBe(true);
  expect(text).toContain('[data-page="home"] [data-field="price"] {\n  font-weight: bold;\n}\n');
  const message = git(dir, ["log", "-1", "--format=%B"]).out;
  expect(message).toContain(`smithable: Style rule ${styleRuleId(checked())} on page home`);
  expect(message).toContain("Asked: make the price bold");
  expect(message).toContain(`Smithable-AI: ${ai}`);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");

  expect(await undoLatest(dir, captureIo())).toBe(0);
  expect(styles(dir)).toBe(OWN);
});

test("removes a rule by its id, leaving the block and the person's bytes", async () => {
  const dir = project();
  expect(await styleRules(dir, captureIo(), ["add", RULE])).toBe(0);
  const added = styles(dir);
  expect(await styleRules(dir, captureIo(), ["remove", styleRuleId(checked())])).toBe(0);
  expect(styles(dir).startsWith(OWN)).toBe(true);
  expect(styles(dir)).not.toContain("font-weight");
  expect(styles(dir).length).toBeLessThan(added.length);
});

test.each([
  [
    "a rule off the allow-list",
    ["add", '[data-part="title"] { display: none }'],
    {},
    'refused at "display"',
  ],
  [
    "a rule other than the approved one",
    ["add", RULE],
    { hash: "0".repeat(64) },
    "not the one approved",
  ],
  [
    "an app changed since the preview",
    ["add", RULE],
    { revision: "0".repeat(64) },
    "changed since",
  ],
  ["an unknown id", ["remove", "r000000000000"], {}, "no applied rule"],
  ["a bad trailer", ["add", RULE], { ai: "{" }, "--ai"],
] as const)("refuses %s, writing nothing", async (_name, args, options, said) => {
  const dir = project();
  const io = captureIo();
  expect(await styleRules(dir, io, [...args], options)).not.toBe(0);
  expect(io.stderr).toContain(said);
  expect(styles(dir)).toBe(OWN);
  expect(git(dir, ["rev-list", "--count", "HEAD"]).out).toBe("1");
});

test("refuses uncommitted changes and a broken marker pair", async () => {
  const dir = project();
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: Shops\n");
  const dirty = captureIo();
  expect(await styleRules(dir, dirty, ["add", RULE])).toBe(1);
  expect(dirty.stderr).toContain("Commit or discard");
  git(dir, ["checkout", "--", "smithable.yml"]);

  const broken = `${OWN}\n/* smithable:style-rules end */\n`;
  writeFileSync(join(dir, "src", "custom", "styles.css"), broken);
  git(dir, ["commit", "-qam", "own"]);
  const io = captureIo();
  expect(await styleRules(dir, io, ["add", RULE])).toBe(1);
  expect(io.stderr).toContain("line 3");
  expect(styles(dir)).toBe(broken);
});
