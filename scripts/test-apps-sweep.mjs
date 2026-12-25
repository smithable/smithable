import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

/**
 * Removes the apps and pictures failed runs left to look at, once a day old: they add up. An app
 * that a process still uses, as a Studio left open on it, stays (sweep-tmp.sh).
 */
export function sweepKeptApps(root = tmpdir()) {
  spawnSync("bash", [fileURLToPath(new URL("sweep-tmp.sh", import.meta.url))], {
    env: { ...process.env, TMPDIR: root },
    stdio: "ignore",
  });
}
