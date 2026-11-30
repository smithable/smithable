import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { sep } from "node:path";

/**
 * Stops the process group of every process still working in `folder` (its cwd at or under it),
 * other than this one's own. Studio starts the app's preview (vite) in a group of its own, so
 * stopping Studio's group can leave the preview on its port when Studio does not stop it itself;
 * a failed walk held port 6901 for 4.5 h that way and the next gate exited 76 (T2002).
 * Synchronous, so it works in an exit handler. Linux only (/proc); elsewhere it does nothing.
 * Returns the groups it signalled.
 */
export function stopProcessesIn(folder, signal = "SIGTERM") {
  let entries;
  try {
    entries = readdirSync("/proc");
  } catch {
    return [];
  }
  const own = process.getpgid?.(0);
  const groups = new Set();
  for (const name of entries) {
    if (!/^\d+$/.test(name) || Number(name) === process.pid) continue;
    let cwd;
    let stat;
    try {
      cwd = readlinkSync(`/proc/${name}/cwd`);
      stat = readFileSync(`/proc/${name}/stat`, "utf8");
    } catch {
      continue; // gone already, or not ours to read
    }
    if (cwd !== folder && !cwd.startsWith(folder + sep)) continue;
    // Field 5 is the process group; the command name (field 2) may hold spaces and parentheses.
    const group = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
    if (group > 1 && group !== own) groups.add(group);
  }
  for (const group of groups)
    try {
      process.kill(-group, signal);
    } catch {}
  return [...groups];
}
