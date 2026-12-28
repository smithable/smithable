import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { COMMANDS, folderWord, OPTIONS, optionNotTaken } from "./help.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const examples = join(import.meta.dirname, "../../../examples");
const value = (option: string) =>
  OPTIONS[option as keyof typeof OPTIONS].type === "string" ? "x" : true;
/** Each file in a folder with what is in it. */
const contents = (dir: string) =>
  Object.fromEntries(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
      .map((path) => [path, readFileSync(path, "utf8")]),
  );

test("every command refuses by name each option that is not its own", () => {
  // The operation refuses its own unknown ones, for op and import alike.
  for (const { name, options = [], unlisted = [] } of COMMANDS.filter(
    (c) => !["op", "import"].includes(c.name),
  )) {
    const own = [...options, ...unlisted].map((o) => o.replace(/^no-/, ""));
    const foreign = Object.keys(OPTIONS).filter(
      (o) => !own.includes(o) && !["help", "version"].includes(o),
    );
    expect(foreign.length).toBeGreaterThan(40);
    for (const option of foreign)
      expect(
        optionNotTaken(name, [], { [option]: value(option) }),
        `${name} --${option}`,
      ).toContain(`Unknown option for ${name}: --${option}.`);
  }
  expect(optionNotTaken("undo", [], { plugins: false })).toContain("--no-plugins");
  for (const option of ["json", "setup", "verify"])
    expect(optionNotTaken("import", [], { [option]: value(option) })).toContain(`--${option}`);
});

test("every command takes each option in its list, in one of its forms", () => {
  const forms: Record<string, { args?: string[]; values?: Record<string, unknown> }[]> = {
    theme: [{}, { args: ["lab"] }, { args: ["revision"] }],
    verify: [{}, { values: { kept: true } }],
  };
  for (const { name, options = [], unlisted = [] } of COMMANDS)
    for (const listed of [...options, ...unlisted]) {
      const option = listed.replace(/^no-/, "");
      // Taken out before the options are read (secrets-stdin), or the operation's own.
      if (!(option in OPTIONS)) continue;
      const given = { [option]: listed.startsWith("no-") ? false : value(option) };
      const answers = (forms[name] ?? [{}]).map(({ args = [], values = {} }) =>
        optionNotTaken(name, args, { ...values, ...given }),
      );
      expect(answers, `${name} --${listed}`).toContain(undefined);
    }
});

test("secrets come on standard input only for the commands that take them, and else are not read", async () => {
  const secrets = { "secrets-stdin": true };
  for (const { name } of COMMANDS) {
    const said = optionNotTaken(name, [], secrets);
    if (["studio", "new"].includes(name)) expect(said, name).toBeUndefined();
    else expect(said, name).toContain(`Unknown option for ${name}: --secrets-stdin.`);
  }
  const io = captureIo();
  expect(
    await run(["generate", "--secrets-stdin", "--dir", tempDir("smithable-secrets-")], io),
  ).toBe(2);
  expect(io.stderr).toContain("Unknown option for generate: --secrets-stdin.");
});

test("a word after -- is a word, never an option taken out", async () => {
  const io = captureIo();
  const dir = join(examples, "crm");
  const words = ["import", "Customer", "customers.csv", "--dir", dir, "--", "--dir", "elsewhere"];
  expect(await run(words, io)).not.toBe(0);
  expect(io.stderr).toContain("--dir");
});

test("a form of a command refuses what only its other forms take", () => {
  for (const [args, values, says] of [
    [["lab"], { dir: "x" }, "theme lab does not take --dir."],
    [["revision"], { port: "1" }, "theme revision does not take --port."],
    [[], { from: "x", port: "1" }, "theme --from does not take --port."],
  ] as const)
    expect(optionNotTaken("theme", [...args], values)).toContain(says);
  expect(optionNotTaken("content", ["x"], { restyle: "x", from: "x" })).toContain(
    "content --restyle does not take --from.",
  );
  for (const option of ["depth", "record", "out"])
    expect(optionNotTaken("verify", [], { kept: true, [option]: "x" })).toContain(
      `verify --kept does not take --${option}.`,
    );
  for (const option of ["where", "revision"])
    expect(optionNotTaken("verify", [], { [option]: "x" })).toContain(
      `verify does not take --${option}.`,
    );
});

test("what a host's programs pass is taken", () => {
  for (const [command, args, values] of [
    ["review-assets", ["."], { json: true }],
    ["custom-code", ["."], { plugins: false }],
    ["update", ["x"], { security: true }],
    ["validate", ["."], { json: true }],
    ["starters", [], { json: true }],
    ["fixes", [], { json: true }],
    ["affected", ["a-fix"], { json: true }],
    ["release-deletes", [], { from: "x", json: true }],
    ["clarify", ["a shop"], { json: true }],
    ["media", ["in-use", "x"], { json: true }],
    ["read-page", ["x.html"], { url: "x", facts: true, bundle: true }],
    ["website-input", ["."], { generation: "x", sha256: "x", content: "full" }],
    ["studio", ["x"], { host: "x", port: "1", "preview-url": "x", home: "x", replaceable: true }],
    ["verify", [], { kept: true, revision: "x", dir: "x", where: "hosted" }],
    ["op", ["setAdmins"], { setup: true, yes: true, dir: "x" }],
  ] as const)
    expect(optionNotTaken(command, [...args], values), command).toBeUndefined();
});

test("a preview asked of a command that has none changes nothing", async () => {
  const dir = join(tempDir("smithable-own-options-"), "app");
  cpSync(join(examples, "status"), dir, {
    recursive: true,
    filter: (path) => !/node_modules|\/data$/.test(path),
  });
  const before = contents(dir);
  for (const words of [
    ["redo", "--check"],
    ["detach", "--check"],
    ["deploy", "--check"],
    ["upgrade", "--check"],
    ["update", "--security", "--check"],
    ["own", "src/custom/x.ts", "--check"],
    ["restore", "--from", "x", "--check"],
    ["generate", "--force", "--check"],
  ]) {
    const io = captureIo();
    expect(await run([...words, "--dir", dir], io), words.join(" ")).toBe(2);
    expect(io.stderr).toContain(`Unknown option for ${words[0]}: --check.`);
    expect(io.stdout).toBe("");
  }
  expect(contents(dir)).toEqual(before);
});

test("identify the folder word without mistaking other arguments for it", () => {
  const commands =
    "new studio run preview themes card validate verify test security generate build static deploy android backup restore upgrade update detach mcp website-input record-kinds custom-code review-assets".split(
      " ",
    );
  const firstWord = COMMANDS.filter((c) => folderWord(c.name, ["a", "b"], {}) === "a");
  expect(firstWord.map((c) => c.name).sort()).toEqual(commands.sort());
  expect(folderWord("content", ["a tool library", "app"], {})).toBe("app");
  expect(folderWord("content", ["app"], { from: "https://example.test" })).toBe("app");
  expect(folderWord("content", ["app"], { restyle: "line" })).toBe("app");
  expect(folderWord("media", ["in-use", "app"], {})).toBe("app");
  expect(folderWord("theme", ["revision"], {})).toBeUndefined();
});

test("--dir names the folder for the commands that take it as a word too", async () => {
  const said = async (...words: string[]) => {
    const io = captureIo();
    return { code: await run(words, io), out: io.stdout, err: io.stderr };
  };
  const dir = join(examples, "status");
  for (const command of ["validate", "card", "record-kinds", "custom-code"]) {
    const word = await said(command, dir);
    expect(word.code, command).toBe(0);
    expect(await said(command, "--dir", dir), command).toEqual(word);
  }
  // Two folders are one too many: neither is dropped without a word.
  const two = await said("validate", dir, "--dir", join(examples, "crm"));
  expect(two.code).toBe(2);
  expect(two.err).toContain(`validate takes one folder: ${dir} or --dir `);
  for (const words of [["themes"], ["media", "in-use"], ["verify"], ["verify", "--kept"]])
    expect((await said(...words, dir, "--dir", join(examples, "crm"))).err).toContain(
      `${words[0]} takes one folder: `,
    );
  // A folder that is no project is the one named, not the current one.
  const empty = tempDir("smithable-no-project-");
  writeFileSync(join(empty, "note.txt"), "");
  for (const command of ["generate", "run", "preview", "build", "review-assets"]) {
    const { code, err } = await said(command, "--dir", empty);
    expect(code, command).toBe(1);
    expect(err, command).toContain(`${empty} is not a Smithable project`);
    expect(await said(command, empty), command).toEqual({ code, out: "", err });
  }
});
