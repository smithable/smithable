// Who runs a project's dev server, kept in data/.smithable, so the next start ends the one a
// closed terminal or a crash left behind, and a second Studio names the first. The file is the
// project's, so nothing in it is believed: a process is the one written only while the system says
// it started when the record says, and only such a one, carrying the record's mark, is stopped.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { isDevServerCommand } from "./io.js";
import { ProjectBusyError, withStartClaim } from "./project-mutation.js";
import { childOptions, projectUser, treeText } from "./secrets.js";
import { changeTree, writeTreeFile } from "./tree-files.js";

/**
 * In the environment of each dev server this process starts, and in its record: it shows that the
 * record's owner started that very process. Not a secret.
 */
export const STARTED_BY = { SMITHABLE_STARTED_BY: randomUUID() };

/**
 * Which record: Studio's, or a `smithable preview`'s. A project has one Studio, and may have a
 * preview on each of several ports.
 */
type Kind = "studio" | `preview-${number}`;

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
  /** What the owner put in its server's environment (STARTED_BY). */
  mark: string;
  /** Its dev server, the leader of a process group of its own. */
  server?: Identity;
}

const recordPath = (dir: string, kind: Kind) => join(dir, "data", ".smithable", `${kind}.json`);

/** The records there are for this project. */
function kinds(dir: string): Kind[] {
  try {
    const names = readdirSync(join(dir, "data", ".smithable"));
    const previews = names.filter((name) => /^preview-\d+\.json$/.test(name));
    return ["studio", ...previews.map((name) => name.slice(0, -".json".length) as Kind)];
  } catch {
    return [];
  }
}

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
    if (!Number.isInteger(record.owner.port) || typeof record.mark !== "string") return undefined;
    return { ...record, server: isIdentity(record.server) ? record.server : undefined };
  } catch {
    return undefined;
  }
}

/**
 * Whether the process is certainly the dev server started for this project: it still is the one
 * recorded, carries the record's mark, is a dev server, leads a group of its own, runs as the user the project's processes
 * run as and works in the project's folder. Where any of this cannot be read (no /proc, or
 * another user's working folder), it is not certain.
 */
function ours({ folder, mark }: ServerRecord, server: Identity): boolean {
  if (server.pid <= 1 || server.pid === process.pid) return false;
  try {
    const user = projectUser()?.uid ?? process.getuid?.();
    const uid = /^Uid:\s+(\d+)/m.exec(readFileSync(`/proc/${server.pid}/status`, "utf8"))?.[1];
    return (
      stat(server.pid).group === server.pid &&
      Number(uid) === user &&
      realpathSync(`/proc/${server.pid}/cwd`) === folder &&
      isDevServerCommand(readFileSync(`/proc/${server.pid}/cmdline`, "utf8").split("\0")) &&
      readFileSync(`/proc/${server.pid}/environ`, "utf8")
        .split("\0")
        .includes(`SMITHABLE_STARTED_BY=${mark}`) &&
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
  for (const kind of kinds(dir)) {
    const record = readRecord(dir, kind);
    const server = record?.server;
    if (!record || !server || running(record.owner) || !running(server)) continue;
    if (!ours(record, server)) {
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
 * over another that still runs (`other` is then its port), or where this process cannot be told
 * from others (Windows).
 */
export function keepRecord(dir: string, kind: Kind, port: number, say: (line: string) => void) {
  const me = identify(process.pid);
  const mine = (record: ServerRecord | undefined) =>
    record?.owner.pid === me?.pid && record?.owner.started === me?.started;
  const none = { server: () => {}, end: () => {} };
  if (!me) return { other: undefined, ...none };
  // A record that cannot be written costs the next start its clean-up, never this run.
  const write = (server?: Identity) => {
    try {
      const record: ServerRecord = {
        folder: realpathSync(dir),
        owner: { ...me, port },
        mark: STARTED_BY.SMITHABLE_STARTED_BY,
        ...(server ? { server } : {}),
      };
      writeTreeFile(recordPath(dir, kind), JSON.stringify(record));
    } catch (error) {
      say(`${(error as Error).message}\n`);
    }
  };
  /** The other's port, or undefined once this one is written. */
  const claim = () => {
    const found = readRecord(dir, kind);
    if (found && !mine(found) && running(found.owner)) return found.owner.port;
    write();
    return undefined;
  };
  let other: number | undefined;
  try {
    other = withStartClaim(dir, claim);
  } catch (error) {
    // Another start still has its turn: going ahead could give both the project.
    if (error instanceof ProjectBusyError) throw error;
    // Where no lock can be had, only a start at the very same moment goes unnoticed.
    say(`${(error as Error).message}\n`);
    other = claim();
  }
  if (other !== undefined) return { other, ...none };
  return {
    other,
    /** The dev server just started: again at each start of it. */
    server: (pid: number | undefined) => {
      const server = pid ? identify(pid) : undefined;
      if (server) write(server);
    },
    /** At a normal end: the record goes, unless another has taken its place. */
    end: () => {
      // One that stays does no harm: its process is gone.
      try {
        if (mine(readRecord(dir, kind))) changeTree([{ path: recordPath(dir, kind), data: null }]);
      } catch (error) {
        say(`${(error as Error).message}\n`);
      }
    },
  };
}
