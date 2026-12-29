import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, win32 } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const oldFixture = fileURLToPath(new URL("./fixtures/old-app/", import.meta.url));
const oldFixtureHash = "bad1b2136f61894a6ef4867e50071357d89703343069af1206ea95c1fd2bacee";

export function unpackOldApp(archive, scratch, expectedHash = oldFixtureHash) {
  if (createHash("sha256").update(archive).digest("hex") !== expectedHash)
    throw new Error("historical app archive checksum does not match");
  const entries = Object.entries(JSON.parse(archive.toString("utf8")));
  for (const [path] of entries) {
    if (
      isAbsolute(path) ||
      win32.isAbsolute(path) ||
      path.includes("\\") ||
      path.split("/").includes("..")
    )
      throw new Error(`unsafe historical app path: ${path}`);
  }
  for (const [path, content] of entries) {
    const file = join(scratch, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      typeof content === "string" ? content : Buffer.from(content.base64, "base64"),
    );
  }
}

export function oldAppUpgrade({ run, smithable, current }) {
  const scratch = mkdtempSync(join(tmpdir(), "smithable-old-app-"));
  const dir = join(scratch, "app");
  const git = (...args) =>
    run("git", ["-c", "user.name=Test", "-c", "user.email=t@example.com", ...args], dir);
  try {
    const archive = readFileSync(join(oldFixture, "archive.json"));
    unpackOldApp(archive, scratch);
    mkdirSync(join(dir, "data/db"), { recursive: true });
    const database = join(dir, "data/db/app.db");
    const db = new DatabaseSync(database);
    try {
      db.exec(readFileSync(join(scratch, "data.sql"), "utf8"));
    } finally {
      db.close();
    }
    const custom = join(dir, "src/custom/fixture.ts");
    const before = readFileSync(custom, "utf8");
    const lock = join(dir, "smithable.lock");
    if (JSON.parse(readFileSync(lock, "utf8")).stackProfile !== "2026-09")
      throw new Error("historical stack profile changed");
    const journal = join(dir, "drizzle/meta/_journal.json");
    const migrations = JSON.parse(readFileSync(journal, "utf8")).entries.slice(0, 2);
    if (migrations.length !== 2) throw new Error("historical migrations missing");
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "An app made by Smithable v0.1.1");
    const beforeCommit = git("rev-parse", "HEAD").trim();
    const upgrade = smithable(dir, "upgrade");
    if (upgrade.code !== 0) throw new Error(upgrade.out);
    if (JSON.parse(readFileSync(lock, "utf8")).stackProfile !== current)
      throw new Error("upgrade did not write the current stack profile");
    if (
      git("rev-parse", "HEAD").trim() === beforeCommit ||
      git("rev-parse", "HEAD^").trim() !== beforeCommit ||
      !git("log", "-1", "--format=%s").includes(`Upgrade to stack profile ${current}`)
    )
      throw new Error("upgrade did not make its own commit");
    if (
      JSON.stringify(JSON.parse(readFileSync(journal, "utf8")).entries.slice(0, 2)) !==
      JSON.stringify(migrations)
    )
      throw new Error("historical migrations changed or moved");
    if (readFileSync(custom, "utf8") !== before) throw new Error("custom code changed");
    const upgraded = new DatabaseSync(database, { readOnly: true });
    try {
      const row = upgraded.prepare("SELECT name, note FROM items WHERE id = 101").get();
      if (row?.name !== "Paper moon" || row.note !== "keep this note")
        throw new Error(`record changed: ${JSON.stringify(row)}`);
      if (upgraded.prepare("SELECT count(*) AS count FROM items").get().count !== 1)
        throw new Error("the number of records changed");
    } finally {
      upgraded.close();
    }
    run("pnpm", ["build"], dir);
    run("node", [join(oldFixture, "page.mjs")], dir);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function upgradeFlow(dir, { cli, run, step, smithable }) {
  const git = (...args) =>
    run("git", ["-c", "user.name=Test", "-c", "user.email=t@example.com", ...args], dir);
  const lockPath = join(dir, "smithable.lock");
  const current = JSON.parse(readFileSync(lockPath, "utf8")).stackProfile;
  step("an app from an older stack profile: generate refuses and points to upgrade", () => {
    // As if made by an earlier Smithable: another profile, and an older clsx.
    writeFileSync(lockPath, readFileSync(lockPath, "utf8").replace(current, "2026-08"));
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    pkg.dependencies.clsx = "2.1.0";
    writeFileSync(join(dir, "package.json"), `${JSON.stringify(pkg, null, 2)}\n`);
    run("pnpm", ["install", "--silent"], dir);
    // Smithable's record says it wrote these files so, as the older Smithable would have.
    const recordPath = join(dir, ".smithable/files.json");
    const record = JSON.parse(readFileSync(recordPath, "utf8"));
    for (const entry of record.files)
      if (["package.json", "smithable.lock"].includes(entry.path))
        entry.sha256 = createHash("sha256")
          .update(readFileSync(join(dir, entry.path)))
          .digest("hex");
    writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
    git("add", "-A");
    git("commit", "-qm", "An app from stack profile 2026-08");
    const result = spawnSync("node", [cli, "generate", dir], { encoding: "utf8" });
    if (result.status === 0 || !result.stderr.includes("smithable upgrade"))
      throw new Error(result.stderr);
  });
  step(
    "upgrade: custom code that no longer fits is reported, not fixed, and nothing changes",
    () => {
      writeFileSync(
        join(dir, "src/custom/legacy.ts"),
        'import { formatMoney } from "#/kit/format";\n\nexport const total = (cents: number) => formatMoney(cents);\n',
      );
      git("add", "-A");
      git("commit", "-qm", "Custom code using the old kit");
      const result = smithable(dir, "upgrade");
      if (
        result.code === 0 ||
        !result.out.includes("src/custom/legacy.ts") ||
        !result.out.includes("formatMoney")
      )
        throw new Error(result.out);
      if (run("git", ["status", "--porcelain"], dir).trim())
        throw new Error("the failed upgrade left changes");
      if (!readFileSync(lockPath, "utf8").includes("2026-08"))
        throw new Error("the profile changed anyway");
    },
  );
  step(
    "upgrade: with the custom code updated, the app moves to the new profile and its tests pass",
    () => {
      rmSync(join(dir, "src/custom/legacy.ts"));
      git("add", "-A");
      git("commit", "-qm", "Custom code updated for the new kit");
      const result = smithable(dir, "upgrade");
      if (result.code !== 0 || !result.out.includes(`to ${current}`)) throw new Error(result.out);
      if (!readFileSync(lockPath, "utf8").includes(current))
        throw new Error("the lock was not updated");
      if (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).dependencies.clsx === "2.1.0")
        throw new Error("clsx was not upgraded");
      if (
        !run("git", ["log", "-1", "--format=%s"], dir).includes(
          `Upgrade to stack profile ${current}`,
        )
      )
        throw new Error("no upgrade commit");
    },
  );
  step(
    "upgrade: a real old app keeps its records and custom code, builds and serves its page",
    () => oldAppUpgrade({ run, smithable, current }),
  );
}
