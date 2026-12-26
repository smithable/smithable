import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { COMMANDS } from "./help.js";
import { NEEDS, noProject } from "./needs-project.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const needing = Object.values(NEEDS).flat();

/** The words a command is called with where its name alone is not how it is used. */
const WORDS: Record<string, string[]> = {
  "apply-version": ["3"],
  ask: ["add a phone number"],
  backup: ["--to", "copies"],
  code: ["hooks", "email the customer"],
  customize: ["page:home"],
  import: ["Customer", "c.csv"],
  op: ["addField", "Customer", "phone", "phone"],
  own: ["src/custom/queries/a.ts"],
  restore: ["--from", "copies"],
  style: ["add", '[data-part="title"] { font-weight: bold }'],
  teach: ["newsletter"],
  theme: ["revision"],
  translate: ["sv"],
  update: ["--security"],
};

test("every command says whether it needs a project", () => {
  expect(
    COMMANDS.map((c) => c.name)
      .filter((name) => !needing.includes(name))
      .sort(),
  ).toEqual([
    // Asked by a host, which reads their own answers; validate also takes a file.
    "affected",
    "clarify",
    "completion",
    "content",
    "custom-code",
    "fixes",
    "media",
    "new",
    "read-page",
    "starters",
    "themes",
    "validate",
    "website-input",
  ]);
  expect(COMMANDS.map((c) => c.name)).toEqual(expect.arrayContaining(needing));
});

test.each(needing)(
  "%s outside a project is one line, and leaves the folder as it is",
  async (name) => {
    const dir = tempDir("smithable-no-project-");
    writeFileSync(join(dir, "private.txt"), "mine\n");
    const takesDir = COMMANDS.find((c) => c.name === name)?.options?.includes("dir");
    for (const [at, why] of [
      [dir, "there is no "],
      [join(dir, "gone"), "there is no such folder"],
    ] as const) {
      const io = captureIo();
      const words = [name, ...(WORDS[name] ?? []), ...(takesDir ? ["--dir", at] : [at])];
      expect(await run(words, io)).toBe(1);
      expect(io.stdout).toBe("");
      expect(io.stderr).toContain(`${at} is not a Smithable project: ${why}`);
      expect(io.stderr).toContain("smithable new");
      expect(io.stderr.match(/\n/g)).toHaveLength(1);
      expect(readdirSync(dir)).toEqual(["private.txt"]);
    }
    expect(readFileSync(join(dir, "private.txt"), "utf8")).toBe("mine\n");
  },
);

test("validate, which also takes a file, says so in one line too", async () => {
  const dir = tempDir("smithable-no-project-");
  for (const at of [dir, join(dir, "gone")]) {
    const io = captureIo();
    expect(await run(["validate", at], io)).toBe(1);
    expect(io.stderr).toMatch(/^No spec found at .*\nRun this .* smithable new my-app\.\n$/);
  }
  expect(existsSync(join(dir, ".git"))).toBe(false);
});

test("a folder is the project its command needs", () => {
  const dir = tempDir("smithable-no-project-");
  // A path as a word counts only where the command takes one.
  expect(noProject("build", [dir], {})).toContain("no package.json");
  writeFileSync(join(dir, "package.json"), "{}");
  // A detached app has no spec, and is still built, deployed and backed up.
  expect(noProject("build", [dir], {})).toBeUndefined();
  expect(noProject("restore", [], { dir })).toBeUndefined();
  expect(noProject("verify", [dir], {})).toContain("no smithable.yml");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
  expect(noProject("verify", [dir], {})).toBeUndefined();
  expect(noProject("inspect", ["model:Customer"], { dir })).toBeUndefined();
  expect(noProject("card", [join(dir, "smithable.yml")], {})).toBeUndefined();
});

test("what needs no project is not refused for one", () => {
  const dir = tempDir("smithable-no-project-");
  for (const [command, args, values] of [
    ["op", [], {}],
    ["op", ["noSuchOperation"], {}],
    ["theme", ["lab"], {}],
    ["report", [], { never: true }],
    ["report", [], { ask: true }],
    ["backup", [], { continuous: true, to: "copies", data: "/srv/data" }],
    ["themes", [], {}],
    ["new", ["my-app"], {}],
  ] as const)
    expect(noProject(command, [...args], { ...values, dir }), command).toBeUndefined();
});
