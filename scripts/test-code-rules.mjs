// Runs Smithable's own code rules (packages/cli/src/code-rules.ts) with the real scanner, as the
// hosted check does: every line of code-rules/faults.tsx.txt that names a rule is found by that rule
// and nothing else is, there or in ordinary.tsx.txt, and a second scan calls each finding the same.
// The ordinary code gets one fault as its last line: found, it says that the file was read to its end.
// The samples are text files so that nothing here lints or builds them.
// Needs Semgrep, or Docker for its pinned image. Run after `pnpm build`: `pnpm test:code-rules`.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  const wanted = Object.entries({ faults: "", ordinary: last }).flatMap(([name, more]) => {
    const sample = readFileSync(join(samples, `${name}.tsx.txt`), "utf8") + more;
    writeFileSync(join(dir, `src/custom/${name}.tsx`), sample);
    return sample.split("\n").flatMap((line, i) => {
      const rule = /\/\/ ([a-z-]+)$/.exec(line)?.[1];
      return rule ? [`src/custom/${name}.tsx:${i + 1}  ${OWN_RULE}${rule}`] : [];
    });
  });
  assert.equal(
    wanted.filter((at) => at.includes("/ordinary.")).length,
    1,
    "ordinary code names no fault",
  );
  const first = code(dir);
  assert.notEqual(first.checked, false, first.findings.join("\n"));
  assert.deepEqual(first.notes, [LOOKED_FOR], "no file was read only in part");
  const found = first.findings.map(
    (line) => line.replace(/^.*?(src\/custom)/, "$1").split(": ")[0],
  );
  assert.deepEqual(found.sort(), wanted.sort());
  for (const { id } of CODE_RULES)
    assert.ok(
      wanted.some((line) => line.endsWith(id)),
      `${id} has a sample`,
    );
  assert.ok(first.keys?.every(Boolean), "each finding can be known again");
  assert.deepEqual(code(dir).keys, first.keys, "a second scan names each finding the same");
  console.log(
    `${CODE_RULES.length} rules: ${wanted.length - 1} faults found, nothing in ordinary code.`,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
