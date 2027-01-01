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
import { fileURLToPath, pathToFileURL } from "node:url";
import { STARTER_ASSETS } from "../packages/cli/src/starters.gen.ts";
import { kitFingerprint } from "./theme-lab-kit-fingerprint.mjs";

// A hook's Git variables and the person's own settings stay out of the fixtures.
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  XDG_CONFIG_HOME: "/dev/null",
};
const git = (cwd, ...args) => {
  const run = spawnSync("git", args, { cwd, env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
};

function embedFixture(t, repo = mkdtempSync(join(tmpdir(), "embed-check-"))) {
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
    "apps/studio/src/speech",
  ])
    mkdirSync(join(repo, dir), { recursive: true });
  copyFileSync(new URL("embed.mjs", import.meta.url), join(repo, "scripts/embed.mjs"));
  writeFileSync(join(repo, "packages/core/src/csv.ts"), "");
  writeFileSync(join(repo, "apps/studio/src/speech/browser.ts"), "");
  for (const file of ["Chat.tsx", "chat.css"])
    writeFileSync(join(repo, "apps/studio/src/chat", file), "");
  const embed = (...args) =>
    spawnSync(process.execPath, [join(repo, "scripts/embed.mjs"), ...args], {
      encoding: "utf8",
      env,
    });
  return { repo, embed };
}

test("embed --check names a generated file that no longer matches, and writes nothing", (t) => {
  const { repo, embed } = embedFixture(t);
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

test("template edits change their payload and the theme-lab kit fingerprint", (t) => {
  const { repo, embed } = embedFixture(t);
  const template = join(repo, "packages/adapter-tanstack/templates/new.txt");
  const source = join(repo, "packages/adapter-tanstack/src");
  const payload = join(source, "template-payloads/_new.txt.gen.ts");
  const index = join(source, "templates.gen.ts");
  writeFileSync(template, "first\n");
  assert.equal(embed().status, 0);
  const before = readFileSync(index, "utf8");
  const previous = readFileSync(payload, "utf8");
  writeFileSync(template, "second\n");
  const checked = embed("--check");
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /template-payloads\/_new\.txt\.gen\.ts/);
  assert.equal(readFileSync(payload, "utf8"), previous);
  assert.equal(embed().status, 0);
  assert.equal(readFileSync(index, "utf8"), before);
  assert.match(readFileSync(payload, "utf8"), /"second\\n"/);
  rmSync(template);
  assert.equal(embed("--check").status, 1);
  assert.equal(embed().status, 0);
  assert.throws(() => readFileSync(payload), { code: "ENOENT" });

  const base = { "new.txt": "first\n", "old.txt": "unchanged" };
  assert.equal(
    kitFingerprint(base),
    kitFingerprint({ "old.txt": "unchanged", "new.txt": "first\n" }),
  );
  assert.notEqual(kitFingerprint(base), kitFingerprint({ ...base, "new.txt": "second\n" }));
  assert.notEqual(kitFingerprint(base), kitFingerprint({ ...base, "extra.txt": "" }));
  assert.notEqual(kitFingerprint(base), kitFingerprint({ "old.txt": "unchanged" }));
});

test("starter asset embedding shares only identical bytes and preserves all paths", async (t) => {
  const { repo, embed } = embedFixture(t);
  const shared = Buffer.from([0, 255, 17, 128, 28, 99]);
  const distinct = Buffer.from([0, 255, 17, 128, 28, 98]);
  const files = {
    alpha: { "public/one.png": shared, "public/two.png": shared },
    ultra: { "public/one.png": distinct, "public/three.png": shared },
  };
  for (const [name, assets] of Object.entries(files)) {
    const starter = join(repo, "examples", name);
    mkdirSync(join(starter, "public"), { recursive: true });
    writeFileSync(join(starter, "smithable.yml"), "name: example\n");
    for (const [path, bytes] of Object.entries(assets)) writeFileSync(join(starter, path), bytes);
  }

  const generated = embed();
  assert.equal(generated.status, 0, generated.stderr);
  assert.equal(embed("--check").status, 0);
  const output = join(repo, "packages/cli/src/starters.gen.ts");
  const source = readFileSync(output, "utf8");
  for (const bytes of [shared, distinct]) {
    assert.equal(source.split(JSON.stringify(bytes.toString("base64"))).length - 1, 1);
  }
  const { STARTER_ASSETS: assets } = await import(pathToFileURL(output).href);
  const decoded = Object.fromEntries(
    Object.entries(assets).map(([name, paths]) => [
      name,
      Object.fromEntries(
        Object.entries(paths).map(([path, payload]) => [path, Buffer.from(payload, "base64")]),
      ),
    ]),
  );
  assert.deepEqual(decoded, files);

  // Sharing a second picture earlier in the list does not renumber the first one's references.
  const firstPicture = /"public\/one\.png":([^,}]+)/;
  const reference = firstPicture.exec(source)?.[1];
  assert.ok(reference);
  writeFileSync(join(repo, "examples/alpha/public/early.png"), distinct);
  const added = embed();
  assert.equal(added.status, 0, added.stderr);
  assert.equal(firstPicture.exec(readFileSync(output, "utf8"))?.[1], reference);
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

const stray = "packages/adapter-tanstack/templates";
const index = "packages/adapter-tanstack/src/templates.gen.ts";
const keys = (repo) =>
  [...readFileSync(join(repo, index), "utf8").matchAll(/^ {2}"([^"]+)":/gm)].map(([, key]) => key);

test("disjoint template additions change only their own lines and merge without a conflict", (t) => {
  const { repo, embed } = embedFixture(t);
  git(repo, "init", "-qb", "main");
  git(repo, "config", "user.name", "Template test");
  git(repo, "config", "user.email", "template@example.invalid");
  const kit = join(repo, stray, "src/kit");
  mkdirSync(kit, { recursive: true });
  for (const name of ["Alpha-Beta", "Alpha_Beta", "Delta", "Gamma", "Median", "Rho", "Zeta"])
    writeFileSync(join(kit, `${name}.tsx`), `${name}\n`);
  const build = () => {
    const written = embed();
    assert.equal(written.status, 0, written.stderr);
  };
  const lines = () => readFileSync(join(repo, index), "utf8").split("\n");
  build();
  const before = lines();
  const imports = before.filter((line) => line.startsWith("import "));
  assert.equal(new Set(imports.map((line) => line.split(" ")[1])).size, imports.length);
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "Base templates");

  for (const [branch, name] of [
    ["first", "Beta"],
    ["second", "Theta"],
  ]) {
    git(repo, "switch", "-qc", branch, "main");
    writeFileSync(join(kit, `${name}.tsx`), `${name}\n`);
    build();
    const after = lines();
    assert.equal(after.length, before.length + 2);
    const added = (line) =>
      line.endsWith(`/_${name}.tsx.gen.js";`) || line.startsWith(`  "src/kit/${name}.tsx":`);
    assert.deepEqual(
      after.filter((line) => !added(line)),
      before,
    );
    git(repo, "add", "-A");
    git(repo, "commit", "-qm", `Add ${name}`);
  }
  git(repo, "switch", "-q", "first");
  git(repo, "merge", "--no-edit", "second");
  const checked = embed("--check");
  assert.equal(checked.status, 0, checked.stderr);
});

test("in a Git checkout an ignored file is not embedded, and a new one is named until added", (t) => {
  const { repo, embed } = embedFixture(t);
  git(repo, "init", "-q");
  writeFileSync(join(repo, ".gitignore"), ".DS_Store\nignored.txt\n");
  writeFileSync(join(repo, stray, "kept.txt"), "kept\n");
  git(repo, "add", "-A");
  for (const file of [".DS_Store", "ignored.txt", "new.txt"])
    writeFileSync(join(repo, stray, file), "stray\n");

  const written = embed();
  assert.equal(written.status, 0, written.stderr);
  assert.doesNotMatch(written.stdout, /No Git/);
  assert.ok(keys(repo).includes("new.txt"));
  assert.ok(!keys(repo).includes(".DS_Store") && !keys(repo).includes("ignored.txt"));

  const checked = embed("--check");
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /_new\.txt\.gen\.ts/);
  git(repo, "add", "-A");
  assert.equal(embed("--check").status, 0);

  // Listed by Git but gone from the disk: left out, not read.
  rmSync(join(repo, stray, "new.txt"));
  assert.equal(embed().status, 0);
  assert.ok(!keys(repo).includes("new.txt"));

  // Now a folder where a listed file was: the folder's own files are listed beside it.
  mkdirSync(join(repo, stray, "new.txt"));
  writeFileSync(join(repo, stray, "new.txt/inner.txt"), "inner\n");
  const replaced = embed();
  assert.equal(replaced.status, 0, replaced.stderr);
  assert.ok(keys(repo).includes("new.txt/inner.txt"));
});

test("in a checkout an error from Git ends the run", (t) => {
  const { repo, embed } = embedFixture(t);
  git(repo, "init", "-q");
  writeFileSync(join(repo, ".git/index"), "broken");
  for (const run of [embed(), embed("--check")]) {
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /index/);
    assert.doesNotMatch(run.stdout, /No Git/);
  }
});

test("outside a checkout of its own every file is embedded, and it says so", (t) => {
  const outer = mkdtempSync(join(tmpdir(), "embed-packed-"));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  git(outer, "init", "-q");
  writeFileSync(join(outer, ".gitignore"), "packed/\n");
  mkdirSync(join(outer, "packed"));
  const { repo, embed } = embedFixture(t, join(outer, "packed"));
  writeFileSync(join(repo, stray, "kept.txt"), "kept\n");

  const written = embed();
  assert.equal(written.status, 0, written.stderr);
  assert.match(written.stdout, /No Git checkout here/);
  assert.ok(keys(repo).includes("kept.txt"));
});
