import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { STARTER_ASSETS } from "../packages/cli/src/starters.gen.ts";

test("embed --check names a generated file that no longer matches, and writes nothing", (t) => {
  const repo = mkdtempSync(join(tmpdir(), "embed-check-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  for (const dir of [
    "scripts",
    "fixes",
    "examples",
    "packages/adapter-tanstack/templates",
    "packages/adapter-tanstack/src",
    "packages/cli/src",
    "packages/core/src",
    "apps/studio/src/chat",
  ])
    mkdirSync(join(repo, dir), { recursive: true });
  copyFileSync(new URL("embed.mjs", import.meta.url), join(repo, "scripts/embed.mjs"));
  writeFileSync(join(repo, "packages/core/src/csv.ts"), "");
  for (const file of ["Chat.tsx", "chat.css"])
    writeFileSync(join(repo, "apps/studio/src/chat", file), "");
  const embed = (...args) =>
    spawnSync("node", [join(repo, "scripts/embed.mjs"), ...args], { encoding: "utf8" });

  assert.equal(embed().status, 0);
  assert.equal(embed("--check").status, 0);
  const fixes = join(repo, "packages/cli/src/fixes.gen.ts");
  const before = readFileSync(fixes, "utf8");
  writeFileSync(join(repo, "fixes/one.yml"), "title: one\n");
  const checked = embed("--check");
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /packages\/cli\/src\/fixes\.gen\.ts\. Run "pnpm build"/);
  assert.doesNotMatch(checked.stderr, /templates|starters/);
  assert.equal(readFileSync(fixes, "utf8"), before);
});

test("packaged starters and the docs site exclude retired picture bytes", () => {
  const retired = new Set([
    "bd480a372c806779ce000318bc461c19f148564486f136f231b14d4f1be88fa3",
    "07cbed8bc0235141cd6dbcd97cf8b732165cbd1f19e695f73d4ec9da9c7e8eb5",
    "818587605170d54181186930214fe6e4887857e6611900d1d51a48f83ca1de41",
    "af092daa5343fdf0948cb925fe733ab9dac2736bf31610d2f53b9f55b544d29f",
    "33eaeab7cc6bf46213ec11d9df5d4eaaf4a348bd2e8bf650c1d4c6d51729f0f0",
    "1f9d669efff438b8419bd94ea73dab49a04a23e9112a346cc85728beb737cdbd",
    "ae5ce62feb9ba55cf994a1907f4edbb3ccb9a86cdcf960f991bb4b87e91b490d",
  ]);
  const matches = [];
  const check = (path, bytes) => {
    const digest = createHash("sha256").update(bytes).digest("hex");
    if (retired.has(digest)) matches.push(path);
  };
  for (const [starter, assets] of Object.entries(STARTER_ASSETS)) {
    for (const [path, content] of Object.entries(assets)) {
      check(`${starter}/${path}`, Buffer.from(content, "base64"));
    }
  }
  const site = fileURLToPath(new URL("../docs/site/", import.meta.url));
  for (const entry of readdirSync(site, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    check(`docs/site/${relative(site, path)}`, readFileSync(path));
  }
  assert.deepEqual(matches.sort(), []);
});
