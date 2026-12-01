// All sessions share one GitHub API limit (T1972), and gh's own watches ask every few seconds: a
// script or workflow here that watches says --interval 60 or more.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const files = (dir) =>
  readdirSync(join(root, dir)).flatMap((name) => {
    const path = join(dir, name);
    return statSync(join(root, path)).isDirectory() ? files(path) : [path];
  });
const watches = (line) => /\bgh (run watch|pr checks\b.*--watch)\b/.test(line);
const slow = (line) => Number(/--interval[ =](\d+)/.exec(line)?.[1] ?? 0) >= 60;

test("every gh watch asks once a minute or less often", () => {
  const found = [...files("scripts"), ...files(".github")]
    .filter((path) => /\.(sh|mjs|ya?ml)$/.test(path) && !/\.test\./.test(path))
    .flatMap((path) =>
      readFileSync(join(root, path), "utf8")
        .split("\n")
        .flatMap((line, i) => (watches(line) && !slow(line) ? [`${path}:${i + 1}`] : [])),
    );
  assert.deepEqual(found, []);
});
