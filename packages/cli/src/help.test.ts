import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { backupMisuse, restoreMisuse } from "./backup-options.js";
import { run } from "./cli.js";
import { COMMANDS } from "./help.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const listed = (name: string) => COMMANDS.find((c) => c.name === name)?.options ?? [];

/** The options each command's part of cli.ts reads: from where it is named to the next command. */
function readInCli(): Map<string, Set<string>> {
  const source = readFileSync(new URL("./cli.ts", import.meta.url), "utf8");
  const parts = source.split(/^(?= *(?:if \(command === "|case "))/m).slice(1);
  const read = new Map<string, Set<string>>();
  for (const part of parts) {
    const name = /"([\w-]+)"/.exec(part)?.[1] as string;
    const options = read.get(name) ?? new Set();
    for (const [, dotted, quoted] of part.matchAll(/\bvalues(?:\.(\w+)|\["([\w-]+)"\])/g))
      options.add((dotted ?? quoted) as string);
    read.set(name, options);
  }
  return read;
}

test("each option the command line reads for a command is in that command's list", () => {
  const read = readInCli();
  // Every command is found there, so none is passed over unseen.
  expect([...read.keys()].sort()).toEqual(COMMANDS.map((c) => c.name).sort());
  expect([...(read.get("undo") ?? [])].sort()).toEqual(["change", "check", "dir", "yes"]);
  const missing = [...read].flatMap(([name, options]) =>
    [...options]
      .filter((o) => !listed(name).includes(o) && !listed(name).includes(`no-${o}`))
      .map((o) => `${name} --${o}`),
  );
  expect(missing).toEqual([]);
});

test("options read elsewhere than from the parsed values are listed too", () => {
  for (const [name, misuse] of [
    ["backup", backupMisuse],
    ["restore", restoreMisuse],
  ] as const) {
    const read = new Set<string>();
    const values = new Proxy({}, { get: (_, option) => void read.add(String(option)) });
    misuse(values);
    expect(read.size).toBeGreaterThan(0);
    expect(listed(name)).toEqual(expect.arrayContaining([...read]));
  }
  expect(listed("studio")).toContain("secrets-stdin");
  expect(listed("import")).toEqual(["dry-run", "map", "yes", "dir"]);
});

test("a wrong word gets a short answer with the nearest name, not the whole help", async () => {
  const dir = tempDir("smithable-wrong-");
  for (const [words, says] of [
    [["undoo"], 'Unknown command: undoo. Did you mean "undo"?'],
    [["undoo", "a", "b", "--nope"], 'Unknown command: undoo. Did you mean "undo"?'],
    [["help", "undoo"], 'Unknown command: undoo. Did you mean "undo"?'],
    [["undo", "--chek"], 'Unknown option for undo: --chek. Did you mean "--check"?'],
    [["--versoin"], 'Unknown option: --versoin. Did you mean "--version"?'],
    [["preview", "--port"], 'Run "smithable preview --help"'],
    [["validate", "a", "b"], "validate takes at most one path."],
    [["media"], "media takes in-use: smithable media in-use --json"],
    [["op", "addfield"], 'Unknown operation "addfield". Did you mean "addField"?'],
    [["op", "addfield", "--help"], 'Unknown operation "addfield". Did you mean "addField"?'],
    [["op", "zzzzzzzzzzzz"], 'Run "smithable op" for the list.'],
  ] as const) {
    const io = captureIo();
    const at = words[0] === "op" ? ["--dir", dir] : [];
    expect(await run([...words, ...at], io), words.join(" ")).toBe(2);
    expect(io.stderr).toContain(says);
    expect(io.stderr.trimEnd().split("\n").length, io.stderr).toBeLessThanOrEqual(5);
    expect(io.stdout).toBe("");
  }
});

test("help is --help, for the list and for one command", async () => {
  const said = async (...words: string[]) => {
    const io = captureIo();
    expect(await run(words, io), words.join(" ")).toBe(0);
    return io.stdout;
  };
  const list = await said("help");
  expect(list).toBe(await said("--help"));
  expect(await said("help", "help")).toBe(list);
  expect(await said("help", "new")).toBe(await said("new", "--help"));
  expect(await said("help", "new", "--")).toBe(await said("new", "--help"));
  expect(await said("help", "op", "addField")).toBe(await said("op", "addField", "--help"));
  expect(/^ {2}([a-z][\w-]*)/m.exec(list)?.[1]).toBe("new");
});

test("undo with a change's id names --change, and takes a number or an id, not both", async () => {
  const dir = tempDir("smithable-undo-id-");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
  // An id may be all digits.
  for (const id of ["9e1af2a", "1234567"]) {
    const io = captureIo();
    expect(await run(["undo", id, "--dir", dir], io)).toBe(2);
    expect(io.stderr).toContain(`smithable undo --change ${id}`);
  }
  const both = captureIo();
  expect(await run(["undo", "1", "--change", "9e1af2a", "--dir", dir], both)).toBe(2);
  expect(both.stderr).toContain("not both");
});
