// Who runs a project's dev server, kept in data/.smithable, so the next start ends the one a
// closed terminal or a crash left behind, and a second Studio names the first. The file is the
// project's, so nothing in it is believed: a process is the one written only while the system says
// it started when the record says, and only such a one is stopped.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { childOptions, projectUser, treeText } from "./secrets.js";
import { changeTree, writeTreeFile } from "./tree-files.js";

/** Which record: Studio's, or `smithable preview`'s. */
type Kind = "studio" | "preview";
const KINDS: Kind[] = ["studio", "preview"];

/** A process's number and when it started: a number alone is another program's sooner or later. */
export interface Identity {
  pid: number;
  started: string;
}

export interface ServerRecord {
  /** The project's real folder: a copy of the project carries the file along, and it says nothing there. */
  folder: string;
  /** The Studio (or `smithable preview`) and its port. */
  owner: Identity & { port: number };
  /** Its dev server, the leader of a process group of its own. */
  server?: Identity;
}

const recordPath = (dir: string, kind: Kind) => join(dir, "data", ".smithable", `${kind}.json`);

/** The fields of /proc/<pid>/stat after the program's name, which may hold spaces and brackets. */
const stat = (pid: number) => {
  const text = readFileSync(`/proc/${pid}/stat`, "utf8");
  const [state, , group, ...rest] = text.slice(text.lastIndexOf(")") + 2).split(" ");
  return { state, group: Number(group), ticks: rest[16] };
};

/** The process with this number now, or undefined when there is none or it cannot be told. */
export function identify(pid: number): Identity | undefined {
  if (!Number.isInteger(pid) || pid < 1) return undefined;
  try {
    if (existsSync("/proc/self/stat")) {
      const { state, ticks } = stat(pid);
      // Ended, and only not yet collected by its parent.
      if (state === "Z" || state === "X") return undefined;
      // Ticks count from the machine's start, so they say nothing without which start it was.
      const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
      return { pid, started: `${boot} ${ticks}` };
    }
    const asked = spawnSync("ps", ["-o", "lstart=", "-p", String(pid)], {
      ...childOptions(process.env, { LC_ALL: "C", TZ: "UTC" }),
      encoding: "utf8",
    });
    const started = asked.status === 0 ? asked.stdout.trim() : "";
    return started ? { pid, started } : undefined;
  } catch {
    return undefined;
  }
}

const running = (known: Identity) => identify(known.pid)?.started === known.started;

const isIdentity = (value: unknown): value is Identity =>
  typeof value === "object" &&
  value !== null &&
  Number.isInteger((value as Identity).pid) &&
  typeof (value as Identity).started === "string";

/** The record kept for this very folder, if it reads as one. */
export function readRecord(dir: string, kind: Kind): ServerRecord | undefined {
  try {
    const record = JSON.parse(treeText(recordPath(dir, kind))) as ServerRecord;
    if (record.folder !== realpathSync(dir) || !isIdentity(record.owner)) return undefined;
    if (!Number.isInteger(record.owner.port)) return undefined;
    return { ...record, server: isIdentity(record.server) ? record.server : undefined };
  } catch {
    return undefined;
  }
}

/** Whether it works in the folder. Another user's working folder may not be ours to read. */
function worksIn(pid: number, folder: string): boolean {
  try {
    return realpathSync(`/proc/${pid}/cwd`) === folder;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    // Where the project's processes are another user's, the rest says which process this is.
    return projectUser() !== undefined && (code === "EACCES" || code === "EPERM");
  }
}

/**
 * Whether the process is certainly the dev server started for this project: it still is the one
 * recorded, leads a group of its own, runs as the user the project's processes run as and works in
 * the project's folder (as far as that can be seen). Without /proc it is not certain.
 */
function ours(folder: string, server: Identity): boolean {
  if (server.pid <= 1 || server.pid === process.pid) return false;
  try {
    const user = projectUser()?.uid ?? process.getuid?.();
    const uid = /^Uid:\s+(\d+)/m.exec(readFileSync(`/proc/${server.pid}/status`, "utf8"))?.[1];
    return (
      stat(server.pid).group === server.pid &&
      Number(uid) === user &&
      worksIn(server.pid, folder) &&
      running(server)
    );
  } catch {
    return false;
  }
}

/**
 * Ends the dev servers that a Studio or a `smithable preview` which is gone left running for this
 * project, each with its whole group. One that still runs and cannot be told for certain is left
 * alone and named.
 */
export async function endLeftovers(dir: string, say: (line: string) => void): Promise<void> {
  for (const kind of KINDS) {
    const record = readRecord(dir, kind);
    const server = record?.server;
    if (!record || !server || running(record.owner) || !running(server)) continue;
    if (!ours(record.folder, server)) {
      say(
        `The preview of an earlier ${kind === "studio" ? "Studio" : "`smithable preview`"} may still be running (process ${server.pid}).\n`,
      );
      continue;
    }
    try {
      process.kill(-server.pid, "SIGKILL");
    } catch {}
    // Its port is free only once it is gone.
    for (let i = 0; i < 100 && running(server); i++)
      await new Promise((done) => setTimeout(done, 50));
  }
}

const answers = (port: number) =>
  fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1000) }).then(
    () => true,
    () => false,
  );

/**
 * The port of the Studio that has this project open, if one does. One that runs and does not answer
 * may be on its way out (Ctrl+C and at once a new start), so it gets `patience` to end; one that is
 * still there after that has the project, busy as it may be.
 */
export async function openStudio(dir: string, patience = 10_000): Promise<number | undefined> {
  const owner = readRecord(dir, "studio")?.owner;
  if (!owner) return undefined;
  const until = Date.now() + patience;
  while (running(owner)) {
    if ((await answers(owner.port)) || Date.now() >= until) return owner.port;
    await new Promise((done) => setTimeout(done, 200));
  }
  return undefined;
}

/**
 * Records this process as the one running the project's dev server on `port`. Nothing is recorded
 * over another that still runs, or where this process cannot be told from others (Windows).
 */
export function keepRecord(dir: string, kind: Kind, port: number, say: (line: string) => void) {
  const me = identify(process.pid);
  const mine = (record: ServerRecord | undefined) =>
    record?.owner.pid === me?.pid && record?.owner.started === me?.started;
  const other = readRecord(dir, kind);
  if (!me || (other && !mine(other) && running(other.owner)))
    return { server: () => {}, end: () => {} };
  // A record that cannot be written costs the next start its clean-up, never this run.
  const write = (server?: Identity) => {
    try {
      const record: ServerRecord = {
        folder: realpathSync(dir),
        owner: { ...me, port },
        ...(server ? { server } : {}),
      };
      writeTreeFile(recordPath(dir, kind), JSON.stringify(record));
    } catch (error) {
      say(`${(error as Error).message}\n`);
    }
  };
  write();
  return {
    /** The dev server just started: again at each start of it. */
    server: (pid: number | undefined) => {
      const server = pid ? identify(pid) : undefined;
      if (server) write(server);
    },
    /** At a normal end: the record goes, unless another has taken its place. */
    end: () => {
      if (mine(readRecord(dir, kind))) changeTree([{ path: recordPath(dir, kind), data: null }]);
    },
  };
}
