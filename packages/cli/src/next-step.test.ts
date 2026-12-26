// A wrong turn on the command line ends with what to do next.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { codePart } from "./code.js";
import { saidOf } from "./new.js";
import { op } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { askSpec, loadSpec } from "./validate.js";

const CRM = fileURLToPath(new URL("../../../examples/crm", import.meta.url));

const ran = async (...words: string[]) => {
  const io = captureIo();
  return { code: await run(words, io), out: io.stdout, err: io.stderr };
};

test("asking for code of a generated action says it is generated, of none that there is none", () => {
  for (const [concept, says] of [
    ["action:mergeCustomers", "is generated from the spec"],
    ["action:nope", 'There is no concept "action:nope".'],
  ] as const) {
    const io = captureIo();
    expect(codePart(CRM, io, concept, "x")).toBeUndefined();
    expect(io.stderr).toContain(says);
  }
});

test("an operation with an argument left out says where its arguments are listed", async () => {
  const dir = tempDir("smithable-next-step-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  const io = captureIo();
  expect(await op(dir, io, "addField", [], { yes: false })).toBe(1);
  expect(io.stderr).toContain('"model" is missing.');
  expect(io.stderr).toContain('Run "smithable op addField --help"');
});

test("clarify without a model names the starter it picked", async () => {
  const { code, out } = await ran("clarify", "a site to show my dogs");
  expect(code).toBe(0);
  expect(out).toMatch(/^Starter: \S+ \(the closest by words\)\n/);
});

test("a word theme does not have is named, in a project or not; an address is not", async () => {
  const dir = tempDir("smithable-next-step-");
  const stray = await ran("theme", "lad", "--dir", dir);
  expect(stray.code).toBe(2);
  expect(stray.err).toContain('Unknown theme command: lad. Did you mean "lab"?');
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
  expect((await ran("theme", "https://example.com", "--dir", dir)).err).toContain("--from");
});

test("custom-code and validate outside a project say where to run them", async () => {
  const dir = tempDir("smithable-next-step-");
  const custom = await ran("custom-code", dir);
  expect(custom.code).toBe(2);
  expect(custom.err).toContain("is not a Smithable project");
  expect((await ran("validate", dir)).err).toContain("smithable new my-app");
});

test("a question about the app is answered without the warnings before it", () => {
  const dir = tempDir("smithable-next-step-");
  writeFileSync(join(dir, "smithable.yml"), readFileSync(join(CRM, "smithable.yml")));
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    readFileSync(join(CRM, "smithable.auth.yml"), "utf8").replace(
      /^ {2}admins:.*$/m,
      "  admins: [owner@acme.example]",
    ),
  );
  const whole = captureIo();
  expect(loadSpec(dir, whole).ir).toBeDefined();
  expect(whole.stderr).toContain("warning");
  const asked = captureIo();
  expect(askSpec(dir, asked).ir).toBeDefined();
  expect(asked.stderr).toBe("");
});

test("what a build made aside says names the project's own folder", () => {
  const io = captureIo();
  saidOf(io, join("my-app", ".smithable-build"), "my-app").err(
    `${join("my-app", ".smithable-build", "smithable.auth.yml")}:4:1  warning\n`,
  );
  expect(io.stderr).toBe(`${join("my-app", "smithable.auth.yml")}:4:1  warning\n`);
});
