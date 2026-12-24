// The engine packages run in the browser as well as in Node, so their settings give their code neither's names.
// One file can undo that for its whole package (a reference to Node's types does), so each package is
// checked here with all its own files and one more that uses the names.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "vitest";

const packages = resolve(import.meta.dirname, "../..");
const TSC = resolve(packages, "../node_modules/.bin/tsc");

const uses = {
  process: "process.env.HOME",
  Buffer: 'Buffer.from("a")',
  require: 'require("fs")',
  __dirname: "__dirname",
  fetch: 'fetch("/")',
  setTimeout: "setTimeout(() => {}, 1)",
  console: "console.log(1)",
};

test.each(["core", "adapter-tanstack", "index"])("%s does not know Node's names", (name) => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-names-"));
  try {
    const probe = join(dir, "probe.mts");
    const lines = Object.values(uses).map((use, i) => `export const use${i} = ${use};`);
    writeFileSync(probe, lines.join("\n"));
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: join(packages, name, "tsconfig.json"),
        compilerOptions: { noEmit: true, composite: false, incremental: false, rootDir: "/" },
        include: [join(packages, name, "src"), probe],
      }),
    );
    const { stdout, error } = spawnSync(TSC, ["--pretty", "false", "-p", dir], {
      cwd: dir,
      encoding: "utf8",
    });
    expect(error).toBeUndefined();
    const errors = stdout.split("\n").filter((line) => line.includes("error TS"));
    const refused = errors.map((e) => e.match(/probe\.mts.*Cannot find name '(\w+)'/)?.[1] ?? e);
    expect(refused).toEqual(Object.keys(uses));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
