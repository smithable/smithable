import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { sep } from "node:path";

// The process group (field 5) of a /proc stat line; the command name (field 2) may hold spaces
// and parentheses, so fields are counted from its closing parenthesis.
const groupOf = (pid) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const group = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
    return group > 0 ? group : undefined;
  } catch {
    return undefined;
  }
};

const inside = (pid, folder) => {
  try {
    const cwd = readlinkSync(`/proc/${pid}/cwd`);
    return cwd === folder || cwd.startsWith(folder + sep);
  } catch {
    return false; // gone already, or not ours to read
  }
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Stops what still works in `folder` (its cwd at or under it). Studio starts the app's preview
 * (vite) in a process group of its own, so stopping Studio's group can leave the preview on its
 * port; a failed walk held port 6901 for 4.5 h that way and the next gate exited 76 (T2002).
 * A group is stopped whole only when its leader works in the folder (a detached child's group,
 * like the preview's); any other process found there is stopped alone. Nothing in this process's
 * own group is touched. SIGTERM first, then, after up to `waitMs`, SIGKILL for what is left.
 * Synchronous, so it works in an exit handler. Linux only (/proc); elsewhere it does nothing.
 * Returns the pids and groups (negative) that were signalled.
 */
export function stopProcessesIn(folder, waitMs = 2000) {
  const own = groupOf("self");
  if (own === undefined) return []; // no /proc, or our own group unknown: touch nothing
  const scan = () => {
    const targets = new Set();
    for (const name of readdirSync("/proc")) {
      if (!/^\d+$/.test(name)) continue;
      const pid = Number(name);
      if (pid === process.pid || !inside(pid, folder)) continue;
      const group = groupOf(pid);
      if (group === undefined || group === own) continue;
      targets.add(group === pid || inside(group, folder) ? -group : pid);
    }
    return targets;
  };
  const signalled = new Set();
  const send = (targets, signal) => {
    for (const target of targets)
      try {
        process.kill(target, signal);
        signalled.add(target);
      } catch {}
  };
  send(scan(), "SIGTERM");
  const waiter = new Int32Array(new SharedArrayBuffer(4));
  for (let waited = 0; waited < waitMs; waited += 100) {
    if (![...signalled].some((target) => alive(Math.abs(target)))) break;
    Atomics.wait(waiter, 0, 0, 100);
  }
  // A second look also finds what was started while the first was being stopped.
  send(scan(), "SIGKILL");
  return [...signalled];
}
