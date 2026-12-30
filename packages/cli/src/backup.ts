import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  cpSync,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { CAPTURE_MS, captureProgram, stopCaptureProgram } from "./backup-capture.js";
import { KEPT, KEPT_UPLOADS, replaceProgram, UNTOUCHED } from "./backup-replace.js";
import { appName } from "./build.js";
import { SHUTDOWN_SIGNALS } from "./child-shutdown.js";
import type { Io } from "./io.js";
import { S3 } from "./s3.js";
import { childOptions, scratchDir, sealScratch, takeBack } from "./secrets.js";

/**
 * Backups (ARCHITECTURE §12): what is irreplaceable in /data, the database (a consistent
 * snapshot with SQLite's VACUUM INTO) and uploads, from the project's development database or
 * a deployed container, to a folder or any S3-compatible bucket. Each backup is a folder
 * named by its time, e.g. acme-crm/20260927-151200/app.db.
 */

interface Target {
  /** Stores a backup's files, given as a local folder. */
  save(name: string, local: string): Promise<void>;
  /** The backups there, oldest first. */
  list(app: string): Promise<string[]>;
  /** Fetches a backup into a local folder. */
  load(name: string, local: string): Promise<void>;
}

const MANIFEST = "manifest.json";
const COMPLETE = "complete";
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function fileDigest(path: string): { size: number; sha256: string } {
  const fd = openSync(path, "r");
  try {
    const hash = createHash("sha256"),
      buffer = Buffer.allocUnsafe(64 * 1024);
    for (;;) {
      const length = readSync(fd, buffer, 0, buffer.length, null);
      if (length === 0) break;
      hash.update(buffer.subarray(0, length));
    }
    return { size: fstatSync(fd).size, sha256: hash.digest("hex") };
  } finally {
    closeSync(fd);
  }
}
function files(root: string): string[] {
  if (lstatSync(root).isSymbolicLink()) throw new Error("Backup root is a symbolic link.");
  return readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => {
    const stat = lstatSync(join(root, f));
    if (stat.isSymbolicLink()) throw new Error("Backup data contains a symbolic link.");
    if (!stat.isFile() && !stat.isDirectory())
      throw new Error("Backup data contains an unsupported special file.");
    return stat.isFile();
  });
}
function manifest(root: string): void {
  const entries = files(root).map((path) => {
    return { path: safeRelative(path), ...fileDigest(join(root, path)) };
  });
  writeFileSync(
    join(root, MANIFEST),
    JSON.stringify({
      version: 1,
      capture: { method: "sqlite-writer-hold", maxMs: CAPTURE_MS },
      entries,
    }),
  );
}
export function verifyBackup(root: string): boolean {
  const inventory = files(root);
  if (!existsSync(join(root, MANIFEST))) {
    if (existsSync(join(root, COMPLETE))) throw new Error("Backup manifest is missing.");
    return false;
  } // Explicit legacy compatibility.
  if (!existsSync(join(root, COMPLETE))) throw new Error("Backup is incomplete.");
  const raw = readFileSync(join(root, MANIFEST));
  if (readFileSync(join(root, COMPLETE), "utf8") !== digest(raw))
    throw new Error("Backup manifest checksum mismatch.");
  const doc = JSON.parse(raw.toString("utf8")) as {
    version?: number;
    entries?: { path: string; size: number; sha256: string }[];
  };
  if (doc.version !== 1 || !Array.isArray(doc.entries))
    throw new Error("Unsupported backup manifest.");
  const seen = new Set<string>();
  for (const entry of doc.entries) {
    if (!entry || typeof entry.path !== "string") throw new Error("Invalid backup entry.");
    const path = safeRelative(entry.path);
    if (
      path === MANIFEST ||
      path === COMPLETE ||
      seen.has(path) ||
      !Number.isSafeInteger(entry.size) ||
      entry.size < 0 ||
      !/^[a-f0-9]{64}$/.test(entry.sha256)
    )
      throw new Error("Invalid backup entry.");
    seen.add(path);
    const actual = fileDigest(join(root, path));
    if (actual.size !== entry.size || actual.sha256 !== entry.sha256)
      throw new Error(`Backup checksum mismatch: ${path}`);
  }
  if (
    !seen.has("app.db") ||
    inventory.some((p) => p !== MANIFEST && p !== COMPLETE && !seen.has(safeRelative(p)))
  )
    throw new Error("Backup inventory mismatch.");
  return true;
}

/** A folder, or s3://bucket/prefix with the credentials in the environment. */
function target(spec: string): Target {
  if (!spec.startsWith("s3://")) {
    const root = resolve(spec);
    return {
      async save(name, local) {
        const destination = join(root, name);
        mkdirSync(dirname(destination), { recursive: true });
        const pending = join(dirname(destination), `.pending-${randomUUID()}`);
        try {
          cpSync(local, pending, { recursive: true });
          writeFileSync(join(pending, COMPLETE), digest(readFileSync(join(pending, MANIFEST))));
          renameSync(pending, destination);
        } finally {
          rmSync(pending, { recursive: true, force: true });
        }
      },
      async list(app) {
        return existsSync(join(root, app))
          ? readdirSync(join(root, app))
              .filter(
                (n) =>
                  !n.startsWith(".") &&
                  (!existsSync(join(root, app, n, MANIFEST)) ||
                    existsSync(join(root, app, n, COMPLETE))),
              )
              .sort()
          : [];
      },
      async load(name, local) {
        files(join(root, name));
        cpSync(join(root, name), local, { recursive: true });
      },
    };
  }
  const [bucket = "", ...rest] = spec.slice(5).split("/");
  const prefix = rest.filter(Boolean).join("/");
  const at = (key: string) => (prefix ? `${prefix}/${key}` : key);
  const s3 = new S3();
  return {
    async save(name, local) {
      // Publish metadata first so an interrupted v1 upload cannot look like a legacy backup.
      await s3.put(bucket, at(`${name}/${MANIFEST}`), readFileSync(join(local, MANIFEST)));
      for (const file of files(local).filter((f) => f !== MANIFEST))
        await s3.put(bucket, at(`${name}/${file}`), readFileSync(join(local, file)));
      await s3.put(
        bucket,
        at(`${name}/${COMPLETE}`),
        Buffer.from(digest(readFileSync(join(local, MANIFEST)))),
      );
    },
    async list(app) {
      const keys = await s3.list(bucket, at(`${app}/`));
      return [...new Set(keys.map((k) => k.slice(at(`${app}/`).length).split("/")[0] ?? ""))]
        .filter(Boolean)
        .filter(
          (n) =>
            !keys.includes(at(`${app}/${n}/${MANIFEST}`)) ||
            keys.includes(at(`${app}/${n}/${COMPLETE}`)),
        )
        .sort();
    },
    async load(name, local) {
      const seen = new Set<string>();
      for (const key of await s3.list(bucket, at(`${name}/`))) {
        const relative = safeRelative(key.slice(at(`${name}/`).length));
        if (seen.has(relative)) throw new Error("Backup object paths alias each other.");
        seen.add(relative);
        const path = join(local, relative);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, await s3.get(bucket, key));
      }
    },
  };
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);

/**
 * A key from a bucket as a path under the restore folder: a bucket's listing is not trusted,
 * so ".." or an absolute path, which would write elsewhere, is refused.
 */
export function safeRelative(key: string): string {
  const parts = key.split(/[\\/]/);
  if (/^([a-z]:|[\\/])/i.test(key) || parts.some((p) => p === ".." || p === "." || p === ""))
    throw new Error(`The backup has an unsafe file name: ${JSON.stringify(key)}.`);
  return parts.join("/");
}

/**
 * `smithable backup [dir] --to <folder|s3://…> [--container <name> | --data <dir>]`: the data in the
 * project, in the container, or in the data folder named.
 */
export async function backup(
  dir: string,
  io: Io,
  options: { to: string; container?: string; data?: string },
): Promise<number> {
  const app = appName(dir);
  // The snapshot child writes in `out` as the project's user; this process keeps its own copy in `local`.
  const local = scratchDir("smithable-backup-");
  const out = scratchDir("smithable-backup-out-", true);
  const name = `${app}/${stamp()}-${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  try {
    if (options.container) {
      // Snapshot inside the container, then copy it out.
      const inside = `/data/backups/${name.split("/").at(-1)}.db`;
      const insideUploads = `${inside}.uploads`;
      const control = `${inside}.control`;
      const token = randomUUID();
      const exec = (args: string[], step: string, absent = false) => {
        const result = spawnSync("docker", args, {
          ...childOptions(),
          encoding: "utf8",
          timeout: step === "The snapshot" ? CAPTURE_MS + 5000 : undefined,
        });
        if (
          !result.error &&
          !result.signal &&
          (result.status === 0 || (absent && result.status === 3))
        )
          return result;
        throw new Error(
          `${step} failed: ${
            result.error?.message ||
            result.stderr ||
            result.signal ||
            `exit status ${result.status}`
          }`,
        );
      };
      let failure: unknown;
      try {
        exec(
          [
            "exec",
            options.container,
            "/nodejs/bin/node",
            "-e",
            captureProgram({
              from: "/data/db/app.db",
              to: inside,
              uploads: "/data/uploads",
              toUploads: insideUploads,
              control,
              token,
            }),
          ],
          "The snapshot",
        );
        exec(["cp", `${options.container}:${inside}`, join(out, "app.db")], "The database copy");
        // Exit 3 means confirmed absence. Exceptions and Docker errors must fail backup.
        const probe = exec(
          [
            "exec",
            options.container,
            "/nodejs/bin/node",
            "-e",
            `const fs=require("fs");try{fs.statSync(${JSON.stringify(insideUploads)})}catch(e){if(e.code==="ENOENT")process.exit(3);throw e}`,
          ],
          "The uploads probe",
          true,
        );
        if (probe.status === 0)
          exec(
            ["cp", `${options.container}:${insideUploads}`, join(out, "uploads")],
            "The uploads copy",
          );
      } catch (error) {
        failure = error;
      }
      try {
        const stopped = exec(
          ["exec", options.container, "/nodejs/bin/node", "-e", stopCaptureProgram(control, token)],
          "Snapshot cleanup",
        );
        const state = stopped.stdout?.trim();
        if (state !== "finished" && state !== "pending")
          throw new Error("Snapshot cleanup failed: capture exit is unknown");
        exec(
          [
            "exec",
            options.container,
            "/nodejs/bin/node",
            "-e",
            `const fs=require("fs");fs.rmSync(${JSON.stringify(inside)},{force:true});fs.rmSync(${JSON.stringify(insideUploads)},{recursive:true,force:true});${state === "finished" ? `fs.rmSync(${JSON.stringify(control)},{force:true});fs.rmSync(${JSON.stringify(`${control}.cancel`)},{force:true})` : ""}`,
          ],
          "Snapshot cleanup",
        );
      } catch (error) {
        if (!failure) failure = error;
        else io.err(`${error instanceof Error ? error.message : String(error)}\n`);
      }
      if (failure) throw failure;
    } else {
      const data = resolve(options.data ?? join(dir, "data"));
      const db = join(data, "db", "app.db");
      if (!existsSync(db)) throw new Error(`There is no database at ${db}.`);
      const snap = spawnSync(
        "node",
        [
          "-e",
          captureProgram({
            from: db,
            to: join(out, "app.db"),
            uploads: join(data, "uploads"),
            toUploads: join(out, "uploads"),
          }),
        ],
        { ...childOptions(), cwd: dir, encoding: "utf8", timeout: CAPTURE_MS + 5000 },
      );
      if (snap.error || snap.signal || snap.status !== 0)
        throw new Error(
          `The snapshot failed: ${snap.error?.message || snap.stderr || snap.signal || `exit status ${snap.status}`}`,
        );
    }
    sealScratch(out);
    takeBack(out, local);
    if (!existsSync(join(local, "app.db"))) throw new Error("The snapshot was not copied out.");
    manifest(local);
    await target(options.to).save(name, local);
    io.out(
      `Backed up to ${options.to.replace(/\/$/, "")}/${name} (${files(local).length} file(s)).\n`,
    );
    return 0;
  } catch (error) {
    io.err(`${error instanceof Error ? error.message : String(error)}\nNo backup was made.\n`);
    return 1;
  } finally {
    rmSync(local, { recursive: true, force: true });
    rmSync(out, { recursive: true, force: true });
  }
}

/**
 * `smithable restore [dir] --from <folder|s3://…> [--backup <time>] [--container <name>]`:
 * the newest backup (or the one named) replaces the data, and the database that was there is kept
 * beside it under a name of its own. A container is stopped, its volume is filled by a one-off
 * container of the same image (the same user owns the files), and it is started again whatever
 * happened in between.
 */
export async function restore(
  dir: string,
  io: Io,
  options: { from: string; backup?: string; container?: string },
): Promise<number> {
  const app = appName(dir);
  const local = scratchDir("smithable-restore-");
  const kept = `before-${new Date().toISOString().replace(/[-:.]/g, "").slice(0, 18)}`;
  const data = options.container ? "/data" : join(dir, "data");
  const where = options.container ? ` in ${options.container}` : "";
  const database = `${join(data, "db", "app.db")}.${kept}${where}`;
  let state: "untouched" | "unsure" | "replaced" = "untouched";
  const replace = (command: string, args: string[], step: string) => {
    state = "unsure";
    const result = spawnSync(command, args, { ...childOptions(), encoding: "utf8" });
    const said = (result.stdout ?? "").split("\n");
    if (!result.error && !result.signal && result.status === 0) {
      state = "replaced";
      return said;
    }
    // Docker's 126 and 127: the program was never started.
    const never = options.container && (result.status === 126 || result.status === 127);
    if (said.includes(UNTOUCHED) || never) state = "untouched";
    throw new Error(failed(step, result));
  };
  try {
    const source = target(options.from);
    // Only the backups' own folders (named by their time); anything else under the app's
    // prefix, e.g. a folder an earlier --to nested there, is not a backup.
    const backups = (await source.list(app)).filter((name) =>
      /^\d{8}-\d{6}(-[a-f0-9]{12})?$/.test(name),
    );
    const chosen =
      options.backup ?? backups.filter((n) => /-[a-f0-9]{12}$/.test(n)).at(-1) ?? backups.at(-1);
    if (!chosen || !backups.includes(chosen))
      throw new Error(
        `No backup${options.backup ? ` ${options.backup}` : ""} of ${app} at ${options.from}.`,
      );
    await source.load(`${app}/${chosen}`, local);
    if (!existsSync(join(local, "app.db"))) throw new Error("The backup has no database.");
    if (/-[a-f0-9]{12}$/.test(chosen) && !existsSync(join(local, MANIFEST)))
      throw new Error("Versioned backup manifest is missing.");
    if (!verifyBackup(local))
      io.err("Legacy backup: no manifest or checksum verification is available.\n");
    // The swap may run as the project's user, whose group may enter this folder: it reads the files.
    for (const entry of readdirSync(local, { recursive: true, encoding: "utf8" })) {
      const path = join(local, entry);
      chmodSync(path, lstatSync(path).isDirectory() ? 0o750 : 0o640);
    }
    const said = options.container
      ? inContainer(options.container, (image, volume) =>
          // Root in this one-off container reads the private restore folder; the files then go
          // to the image's own user (distroless nonroot, 65532), so the app can write them.
          replace(
            "docker",
            [
              "run",
              "--rm",
              "--user",
              "0",
              "-v",
              `${volume}:/data`,
              "-v",
              `${local}:/restore:ro`,
              "--entrypoint",
              "/nodejs/bin/node",
              image,
              "-e",
              replaceProgram({ data, from: "/restore", kept, owner: 65532 }),
            ],
            "Docker run",
          ),
        )
      : replace(
          process.execPath,
          ["-e", replaceProgram({ data: resolve(data), from: local, kept })],
          "Putting the backup in place",
        );
    io.out(`Restored ${app}/${chosen} (${files(local).length} file(s)).\n`);
    if (said.includes(KEPT)) io.out(`The data from just before is in ${database}.\n`);
    if (said.includes(KEPT_UPLOADS))
      io.out(`Uploads that were replaced are in ${join(data, `uploads.${kept}`)}${where}.\n`);
    if (!options.container) io.out("If the app is running, stop it and start it again.\n");
    return 0;
  } catch (error) {
    const outcome = {
      untouched: "Nothing was replaced.",
      unsure: `Restore did not finish; data may already have been replaced. If it was, the data from just before is in ${database}.`,
      replaced: `The backup is in place all the same; the data from just before, if there was any, is in ${database}.`,
    }[state];
    io.err(`${error instanceof Error ? error.message : String(error)}\n${outcome}\n`);
    return 1;
  } finally {
    rmSync(local, { recursive: true, force: true });
  }
}

const failed = (step: string, result: SpawnSyncReturns<string>) =>
  `${step} failed: ${result.error?.message || result.stderr || result.signal || `exit status ${result.status}`}`;

/** Does the work with the container stopped, and starts it again on every way out. */
function inContainer(name: string, work: (image: string, volume: string) => string[]): string[] {
  const docker = (args: string[]) => {
    const result = spawnSync("docker", args, { ...childOptions(), encoding: "utf8" });
    if (result.error || result.signal || result.status !== 0)
      throw new Error(failed(`Docker ${args[0]}`, result));
    return result.stdout;
  };
  const [image, volume] = docker([
    "inspect",
    "-f",
    '{{.Config.Image}}|{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}',
    name,
  ])
    .trim()
    .split("|");
  if (!image || !volume) throw new Error(`${name} is not a container with a /data volume.`);
  // Keep this process alive on interruption until it has tried to start the app again.
  const stay = () => {};
  for (const signal of SHUTDOWN_SIGNALS) process.on(signal, stay);
  let said: string[] = [];
  const failures: string[] = [];
  const attempt = (step: () => void) => {
    try {
      step();
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  };
  try {
    attempt(() => {
      docker(["stop", name]);
      said = work(image, volume);
    });
    attempt(() => {
      try {
        docker(["start", name]);
      } catch (error) {
        throw new Error(
          `${error instanceof Error ? error.message : String(error)}\nThe app is stopped: start it with docker start ${name}.`,
        );
      }
    });
  } finally {
    for (const signal of SHUTDOWN_SIGNALS) process.off(signal, stay);
  }
  if (failures.length) throw new Error(failures.join("\n"));
  return said;
}
