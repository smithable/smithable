// Runs Smithable's own code rules (packages/cli/src/code-rules.ts) with the real scanner, as the
// hosted check does: every line of code-rules/faults.tsx.txt that names a rule is found by that rule
// and nothing else is, there or in ordinary.tsx.txt, and a second scan calls each finding the same.
// faults.js.txt is read as every other kind of code file.
// The ordinary code gets one fault as its last line: found, it says that the file was read to its end.
// The samples are text files so that nothing here lints or builds them.
// Needs Semgrep, or Docker for its pinned image. Run after `pnpm build`: `pnpm test:code-rules`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CODE_RULES, LOOKED_FOR, OWN_RULE } from "../packages/cli/dist/code-rules.js";
import { code } from "../packages/cli/dist/security.js";

const samples = fileURLToPath(new URL("code-rules/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "code-rules-"));
process.env.SMITHABLE_OWN_CODE_RULES = "1";
try {
  mkdirSync(join(dir, "src/custom"), { recursive: true });
  const last = "\nexport const last = (text: string) => eval(text); // text-as-code\n";
  const wanted = [
    ["faults.tsx", "faults.tsx"],
    ["ordinary.tsx", "ordinary.tsx", last],
    ...["js", "jsx", "mjs", "cjs", "ts", "mts", "cts"].map((kind) => [
      "faults.js",
      `plain.${kind}`,
    ]),
  ].flatMap(([from, name, more = ""]) => {
    const sample = readFileSync(join(samples, `${from}.txt`), "utf8") + more;
    writeFileSync(join(dir, "src/custom", name), sample);
    return sample.split("\n").flatMap((line, i) => {
      const rule = /\/\/ ([a-z-]+)$/.exec(line)?.[1];
      return rule ? [`src/custom/${name}:${i + 1}  ${OWN_RULE}${rule}`] : [];
    });
  });
  assert.equal(
    wanted.filter((at) => at.includes("/ordinary.")).length,
    1,
    "ordinary code names no fault",
  );
  const first = code(dir);
  assert.notEqual(first.checked, false, first.findings.join("\n"));
  assert.deepEqual(first.notes, [LOOKED_FOR], "every file was read, and to its end");
  const found = first.findings.map(
    (line) => line.replace(/^.*?(src\/custom)/, "$1").split(": ")[0],
  );
  assert.deepEqual(found.sort(), wanted.sort());
  for (const { id } of CODE_RULES)
    for (const name of ["faults.tsx", "plain.js"])
      assert.ok(
        wanted.some((line) => line.includes(name) && line.endsWith(id)),
        `${id} has a sample in ${name}`,
      );
  assert.ok(first.keys?.every(Boolean), "each finding can be known again");
  assert.deepEqual(code(dir).keys, first.keys, "a second scan names each finding the same");
  const all = wanted.length - 1;
  // What the scanner passes over is said.
  writeFileSync(join(dir, "src/custom/large.ts"), `${last}${" ".repeat(1_100_000)}\n`);
  symlinkSync("plain.mts", join(dir, "src/custom/link.mts"));
  assert.deepEqual(code(dir).notes, [
    LOOKED_FOR,
    "Not read, so nothing is known of them: src/custom/large.ts, src/custom/link.mts",
  ]);
  console.log(`${CODE_RULES.length} rules: ${all} faults found, nothing in ordinary code.`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
