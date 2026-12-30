import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { unpackOldApp } from "../../upgrade-flow.mjs";

test("historical archive checks its hash and refuses paths outside the temporary directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "old-app-unpack-"));
  const archive = (path) => Buffer.from(JSON.stringify({ [path]: "fixture" }));
  const hash = (data) => createHash("sha256").update(data).digest("hex");
  try {
    const good = archive("app/file.txt");
    assert.throws(() => unpackOldApp(good, dir), /checksum/);
    assert.deepEqual(readdirSync(dir), []);
    const mixed = Buffer.from(JSON.stringify({ "app/before.txt": "fixture", "../escape": "bad" }));
    assert.throws(() => unpackOldApp(mixed, dir, hash(mixed)), /unsafe historical app path/);
    assert.deepEqual(readdirSync(dir), []);
    unpackOldApp(good, dir, hash(good));
    assert.equal(readFileSync(join(dir, "app/file.txt"), "utf8"), "fixture");
    for (const path of [
      "../escape",
      "app/../../escape",
      "/absolute",
      "C:/absolute",
      "app\\..\\escape",
    ]) {
      const bad = archive(path);
      assert.throws(() => unpackOldApp(bad, dir, hash(bad)), /unsafe historical app path/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
