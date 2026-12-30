import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  type Stats,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { channelsOf, type SpecIR, validateAuth } from "@smithable/core";
import { appName } from "./build.js";
import { SHUTDOWN_SIGNALS } from "./child-shutdown.js";
import type { Io } from "./io.js";
import { listed } from "./publish-drops.js";
import {
  beginDeployment,
  deletedByPublish,
  deploymentSnapshot,
  NOT_ASKED,
  pendingDeployment,
  publishWord,
  recordDeployment,
  releaseRevision,
} from "./release-review.js";
import { childOptions } from "./secrets.js";
import { security } from "./security.js";
import { specOf } from "./spec-of.js";
import { startOf } from "./taken-back.js";

/** Settings of every app, passed to it from the environment when set; never stored. */
const APP_KEYS = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "FACEBOOK_CLIENT_ID",
  "FACEBOOK_CLIENT_SECRET",
  "SMTP_URL",
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "MAIL_FROM",
  // Browser push (notifications.md §4): the app's VAPID pair, else one it makes and keeps.
  "PUSH_VAPID_PUBLIC_KEY",
  "PUSH_VAPID_PRIVATE_KEY",
  "PUSH_VAPID_SUBJECT",
  // Texts (notifications.md §5): the owner's SMS provider, its keys, the sender and the day's cap.
  "SMS_PROVIDER",
  "SMS_KEY",
  "SMS_SECRET",
  "SMS_FROM",
  "SMS_MAX_PER_DAY",
  // Payments (payments.md §3.5): the provider's keys, and how long a place waits for its payment.
  "PAYMENTS_SECRET_KEY",
  "PAYMENTS_WEBHOOK_SECRET",
  "PAYMENTS_HOLD_MINUTES",
  // Ask (docs/ai.md): the model it uses, and who runs it and where, as its notice tells people.
  "ASSISTANT_URL",
  "ASSISTANT_KEY",
  "ASSISTANT_MODEL",
  "ASSISTANT_PROVIDER",
  "ASSISTANT_REGION",
  "ASSISTANT_EU",
];

/**
 * The app's session secret: made once and kept in data/ (never committed), so sessions
 * survive redeploys.
 */
function authSecret(dir: string): string {
  const path = join(dir, "data", ".smithable", "auth-secret");
  if (!existsSync(path)) {
    mkdirSync(join(dir, "data", ".smithable"), { recursive: true });
    writeFileSync(path, randomBytes(32).toString("base64url"), { mode: 0o600 });
  }
  return readFileSync(path, "utf8").trim();
}

/**
 * `smithable deploy [dir] --target docker|ssh://user@host|compose` (ARCHITECTURE §12): the
 * Release checks first, then the image replaces the running container, keeping its data
 * volume; `compose` writes a compose.yaml to run anywhere instead.
 */
export async function deploy(
  dir: string,
  io: Io,
  options: { target: string; port: number; url?: string },
): Promise<number> {
  const name = appName(dir);
  if (options.target === "compose") return compose(dir, io, name, options.port, options.url);
  const remote = options.target.startsWith("ssh://");
  if (options.target !== "docker" && !remote) {
    io.err(`Unknown deploy target "${options.target}": docker, ssh://user@host or compose.\n`);
    return 2;
  }
  const host = remote ? new URL(options.target).hostname : "localhost";
  const url = options.url ?? `http://${host}:${options.port}`;
  const snapshot = deploymentSnapshot(dir);
  const deleted = deletedByPublish(dir);
  if (deleted?.deletes.length) {
    const what = listed([...new Set(deleted.deletes.map((d) => d.says))]);
    const goes = `This deletes ${what} in the published app; they do not come back.`;
    if (startOf(dir).asks) io.out(`${goes} The new version asks first where there are any.\n`);
    else if (process.env.MIGRATION_DELETES !== publishWord(dir)) {
      io.err(
        `${goes} ${NOT_ASKED}\nNot deployed: nothing in the app was changed. To deploy this version as it is, run the command again with MIGRATION_DELETES=${publishWord(dir)} before it.\n`,
      );
      return 1;
    } else io.out(`${goes} You agreed to that.\n`);
  }
  io.out("Release checks first:\n");
  if ((await security(dir, io, "release")) !== 0) {
    io.err("Not deployed: the Release checks failed.\n");
    return 1;
  }
  const mail = mailWarning(dir, process.env);
  if (mail) io.err(`${mail}\n`);
  for (const warning of [
    ...targetWarnings(dir, process.env),
    ...incomingWarnings(dir, process.env),
  ])
    io.err(`${warning}\n`);
  // A remote Docker host is used over SSH by Docker itself.
  // The secret goes to `docker run -e NAME` through the environment, not on its command line.
  const env = {
    ...process.env,
    BETTER_AUTH_SECRET: authSecret(dir),
    BETTER_AUTH_URL: url,
    ...(remote ? { DOCKER_HOST: options.target } : {}),
  };
  const docker = (args: string[]) =>
    spawnSync("docker", args, {
      cwd: dir,
      ...childOptions(env),
      encoding: "utf8",
      maxBuffer: 1 << 26,
    });
  io.out(`Deploying ${name} to ${remote ? options.target : "Docker on this machine"}…\n`);
  const built = docker(["build", "-q", "-t", name, "."]);
  if (built.status !== 0) {
    io.err(`${built.stderr}\nThe image did not build.\n`);
    return 1;
  }
  if (snapshot.revision && snapshot.revision !== releaseRevision(dir)) {
    io.err(
      "Not deployed: project files changed during the release checks or image build. Run Release checks again.\n",
    );
    return 1;
  }
  // Allow the switch (including any recovery) to finish on terminal disconnect or Ctrl+C.
  const stay = () => {};
  for (const signal of SHUTDOWN_SIGNALS) process.on(signal, stay);
  try {
    return await switchVersion(dir, io, docker, name, url, options.port, snapshot);
  } finally {
    for (const signal of SHUTDOWN_SIGNALS) process.off(signal, stay);
  }
}

async function health(url: string, timeout: number) {
  try {
    const response = await fetch(`${url}/health`, { signal: AbortSignal.timeout(timeout) });
    void response.body?.cancel().catch(() => {});
    return response.ok;
  } catch {
    return undefined;
  }
}

async function switchVersion(
  dir: string,
  io: Io,
  docker: (args: string[]) => ReturnType<Docker> & { stderr: string },
  name: string,
  url: string,
  port: number,
  snapshot: ReturnType<typeof deploymentSnapshot>,
) {
  const previous = `${name}-previous`;
  const volume = `${name}-data`;
  const old = namedContainer(docker, name);
  const stale = namedContainer(docker, previous);
  const unclear = () => {
    io.err(
      `Not deployed: Docker could not confirm which version to keep. Check ${name} and ${previous} before trying again. No data was restored.\n`,
    );
    return 1;
  };
  if (old === undefined || stale === undefined) return unclear();

  // Start under the parked name so a failed start leaves a recognizable, retryable pair.
  const bringBack = (id: string) => {
    const parked = namedContainer(docker, previous);
    return (
      parked?.id === id &&
      namedContainer(docker, name) === null &&
      (parked.running ||
        (parked.stopped && volumeQuiet(docker, volume) && docker(["start", id]).status === 0)) &&
      docker(["rename", id, name]).status === 0
    );
  };
  const putBack = (
    why: string,
    prior: string | undefined,
    run: string,
    earlier: string,
    asked = false,
  ) => {
    const failed = namedContainer(docker, name);
    const stopped = (id: string) => {
      const current = namedContainer(docker, name);
      return current?.id === id && current.stopped;
    };
    if (
      failed === undefined ||
      (failed &&
        (namedContainer(docker, name, `smithable.deploy=${run}`)?.id !== failed.id ||
          (!failed.stopped && docker(["stop", failed.id]).status !== 0) ||
          !stopped(failed.id))) ||
      (prior && namedContainer(docker, previous)?.id !== prior) ||
      !volumeQuiet(docker, volume)
    ) {
      io.err(
        `${why} Docker could not confirm that the deployment had stopped. No data was restored.\n`,
      );
      return 1;
    }
    // Keep the candidate and its copy list until the database is ready, even across a retry.
    const restored =
      !prior || asked ? "kept" : restoreBeforeMigration(docker, name, volume, earlier);
    if (!restored) {
      io.err(
        `${why} The previous version was not started: the database could not be put back as it was before the migration. That copy, if one was made, is db/before-migration.db in the volume ${volume}.\n`,
      );
    } else if (failed && docker(["rm", failed.id]).status !== 0) {
      io.err(`${why} Docker could not remove the stopped container.\n`);
    } else if (!prior) {
      io.err(`${why}\n`);
    } else if (bringBack(prior)) {
      io.err(
        `${why} The previous version runs again${restored === "restored" ? ", on its database as it was before the migration" : ""}.\n`,
      );
    } else {
      io.err(`${why} Docker could not start the previous version again.\n`);
    }
    return 1;
  };

  if (stale) {
    const why = "An earlier deployment was interrupted. This version was not deployed.";
    if (!old) {
      io.err(
        bringBack(stale.id)
          ? `${why} The previous version runs again.\n`
          : `${why} Docker could not start the previous version again.\n`,
      );
      return 1;
    }
    if (!stale.stopped) return unclear();
    if (!old.running || !(await health(url, 3000))) {
      const run = pendingDeployment(dir);
      const label = docker([
        "inspect",
        "-f",
        '{{index .Config.Labels "smithable.rollback"}}',
        old.id,
      ]);
      if (label.status !== 0) return unclear();
      const [id, ...copies] = label.stdout.trim().split(" ");
      const baseline = copies.join(" ");
      if (
        !run ||
        id !== stale.id ||
        !copyList.test(baseline) ||
        namedContainer(docker, name)?.id !== old.id
      )
        return unclear();
      return putBack(why, stale.id, run, baseline);
    }
    const live = namedContainer(docker, name);
    if (live?.id !== old.id || !live.running || docker(["rm", stale.id]).status !== 0)
      return unclear();
  }
  const deploymentRun = beginDeployment(dir);
  if (old) {
    if (docker(["rename", old.id, previous]).status !== 0) {
      io.err("Not deployed: Docker could not move the previous container aside.\n");
      return 1;
    }
    const stopped = old.stopped || docker(["stop", old.id]).status === 0;
    const parked = namedContainer(docker, previous);
    if (!stopped || parked?.id !== old.id || !parked.stopped) {
      if (parked?.id === old.id) bringBack(old.id);
      io.err(
        "Not deployed: Docker could not confirm that the previous container stopped. No data was restored.\n",
      );
      return 1;
    }
  }
  const earlier = volumeQuiet(docker, volume) && (old ? copyThere(docker, name, volume) : "there");
  if (!earlier) {
    const back = old && bringBack(old.id);
    io.err(
      `Not deployed: Docker could not confirm a readable, idle data volume.${back ? " The previous version runs again." : ""}\n`,
    );
    return 1;
  }
  const rollback = (why: string, asked = false) =>
    putBack(why, old?.id, deploymentRun, earlier, asked);
  const started = docker([
    "run",
    "-d",
    "--name",
    name,
    "--label",
    `smithable.deploy=${deploymentRun}`,
    // The copy list travels with the exact candidate, including across a lost connection.
    ...(old ? ["--label", `smithable.rollback=${old.id} ${earlier}`] : []),
    "--restart",
    "unless-stopped",
    "-p",
    `${port}:3000`,
    "-v",
    `${name}-data:/data`,
    "-e",
    "BETTER_AUTH_SECRET",
    "-e",
    "BETTER_AUTH_URL",
    // What was agreed to; the app itself refuses to delete anything else it holds.
    ...(process.env.MIGRATION_DELETES ? ["-e", "MIGRATION_DELETES"] : []),
    ...passedSettings(dir, process.env).flatMap((k) => ["-e", k]),
    name,
  ]);
  if (started.status !== 0) return rollback(`${started.stderr}\nThe container did not start.`);
  const logs = (lines: number) => {
    const { stdout, stderr } = docker(["logs", "--tail", `${lines}`, name]);
    return `${stdout}${stderr}`;
  };
  const until = performance.now() + 60_000;
  while (performance.now() < until) {
    const remaining = Math.max(1, Math.ceil(until - performance.now()));
    const ok = await health(url, Math.min(3000, remaining));
    if (ok) {
      if (!namedContainer(docker, name, `smithable.deploy=${deploymentRun}`)?.running)
        return unclear();
      if (old) docker(["rm", old.id]);
      try {
        recordDeployment(dir, snapshot, deploymentRun);
      } catch {
        io.err(
          "Deployed, but its local release baseline could not be recorded. Review evidence is unavailable.\n",
        );
      }
      io.out(`Deployed: ${url} (data in the Docker volume ${name}-data).\n`);
      return 0;
    }
    const asks = ok === false && askedBy(logs(200));
    if (asks) return rollback(asks, true);
    await new Promise((r) => setTimeout(r, 500));
  }
  const asks = askedBy(logs(200));
  if (asks) return rollback(asks, true);
  return rollback(`${logs(20)}\nThe container started but ${url}/health did not answer.`);
}

/** What a version that stopped to ask about the app's records says, and how it is answered here. */
export function askedBy(logs: string): string | undefined {
  const said = /(?:This|What this) version [^\n]*Nothing has changed yet\.[^\n]*/.exec(logs)?.[0];
  const word = /start it with (MIGRATION_DELETES=\S+)/.exec(said ?? "")?.[1];
  return (
    said &&
    `${said}\nNot deployed: nothing in the app was changed.${word ? ` To deploy it anyway, run the command again with ${word} before it.` : ""}`
  );
}

type Docker = (args: string[]) => { status: number | null; stdout: string };

/** A missing container is different from an unreadable or ambiguous Docker response. */
function namedContainer(docker: Docker, name: string, label?: string) {
  const exact = name.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const answer = docker([
    "ps",
    "-a",
    "--no-trunc",
    "--filter",
    `name=^/${exact}$`,
    ...(label ? ["--filter", `label=${label}`] : []),
    "--format",
    "{{.ID}} {{.State}}",
  ]);
  if (answer.status !== 0) return undefined;
  const text = answer.stdout.trim();
  if (!text) return null;
  const [, id, state] = /^([a-f0-9]{64}) ([a-z]+)$/.exec(text) ?? [];
  return id && state
    ? { id, running: state === "running", stopped: /^(created|exited)$/.test(state) }
    : undefined;
}

function volumeQuiet(docker: Docker, volume: string): boolean {
  const answer = docker(["ps", "-a", "--filter", `volume=${volume}`, "--format", "{{.State}}"]);
  return (
    answer.status === 0 &&
    answer.stdout
      .trim()
      .split("\n")
      .every((line) => /^(?:created|exited)?$/.test(line))
  );
}

/** Runs a script on an app's data in a one-off container, as root; what it said, if it went well. */
function onData(docker: Docker, image: string, volume: string, script: string): string | undefined {
  const result = docker([
    "run",
    "--rm",
    "--user",
    "0",
    "-v",
    `${volume}:/data`,
    "--entrypoint",
    "/nodejs/bin/node",
    image,
    "-e",
    `const fs=require("fs");const p=require("path");const a=fs.existsSync("/data/db/app.db")?fs.realpathSync("/data/db/app.db"):"/data/db/app.db";const at=p.dirname(a);const c=p.join(at,"before-migration.db");const id=(f)=>{const h=require("crypto").createHash("sha256"),d=fs.openSync(f),b=Buffer.alloc(1<<20);for(let n;(n=fs.readSync(d,b,0,b.length,null));)h.update(b.subarray(0,n));fs.closeSync(d);return fs.statSync(f,{bigint:true}).mtimeNs+"."+h.digest("hex")};const there=()=>fs.existsSync(at)?fs.readdirSync(at).filter((n)=>/^before-migration\\.db(\\.\\d+)?$/.test(n)).map((n)=>id(p.join(at,n))):[];${script}`,
  ]);
  return result.status === 0 ? result.stdout.trim() : undefined;
}

const copyList = /^there(?: \d+\.[\da-f]{64})*$/;

/**
 * Which copies of the database from before a migration are there, read before a new version starts:
 * the one in place, and an earlier one that a start cut off left beside it, which the next puts back.
 */
export const copyThere = (docker: Docker, image: string, volume: string): string | undefined => {
  const said = onData(docker, image, volume, "console.log(['there',...there()].join(' '))");
  return said && copyList.test(said) ? said : undefined;
};

/**
 * Puts back db/before-migration.db over the database when the new version wrote it: when it is
 * none of the files in `earlier`, those there before that version started. No time is taken for
 * later than another, since a clock can be set back: a file is known by its own time and what is
 * in it. Not by its number, which a sandbox (gVisor) gives anew in each container. The file goes to the image's own user. What the database still has in its log is written into it first, so a
 * restore cut off at any step loses nothing.
 * Undefined when it failed.
 */
export function restoreBeforeMigration(
  docker: Docker,
  image: string,
  volume: string,
  earlier: string,
): "restored" | "kept" | undefined {
  const said = onData(
    docker,
    image,
    volume,
    `if(!fs.existsSync(c)||${JSON.stringify(earlier.split(" "))}.includes(id(c))){console.log("kept");process.exit(0)}if(fs.existsSync(a)){const{DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(a);if(d.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy)throw new Error("busy");d.close()}for(const f of ["-wal","-shm"])fs.rmSync(a+f,{force:true});fs.renameSync(c,a);fs.chownSync(a,65532,65532);console.log("restored")`,
  );
  return said === "restored" || said === "kept" ? said : undefined;
}

/**
 * Whether an env file says what `name` is: a value, or the name alone, which Compose takes from
 * the shell. A name with nothing after its sign says nothing; a # there is a value to Compose.
 */
const says = (text: string, name: string) =>
  new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}[ \\t]*(?:\\r?$|[=:][ \\t]*(?!""|'')\\S)`, "m").test(
    text,
  );

/** The two settings the app does not start without, as Compose gives them; *.local is in no commit and no image. */
const COMPOSE_ENV = ".env.compose.local";
const COMPOSE_SETTINGS = ["BETTER_AUTH_SECRET", "BETTER_AUTH_URL"] as const;
const openToOthers = (file: Stats) => process.platform !== "win32" && (file.mode & 0o077) !== 0;

/** Closes a file to all but its owner, and looks again: some disks take a mode and keep the old one. */
function closed(fd: number): boolean {
  try {
    fchmodSync(fd, 0o600);
    return !openToOthers(fstatSync(fd));
  } catch {
    return false;
  }
}

function writeComposeSettings(
  path: string,
  before: Stats | undefined,
  io: Io,
  changes: readonly string[],
  contents: () => string,
): boolean {
  let fd: number | undefined;
  try {
    const create = before ? 0 : constants.O_CREAT | constants.O_EXCL;
    fd = openSync(
      path,
      constants.O_WRONLY |
        constants.O_APPEND |
        (constants.O_NOFOLLOW ?? 0) |
        (constants.O_NONBLOCK ?? 0) |
        create,
      0o600,
    );
    const opened = fstatSync(fd);
    // Validate the opened file before changing its mode or contents.
    if (
      !opened.isFile() ||
      opened.nlink !== 1 ||
      (before &&
        (opened.dev !== before.dev ||
          opened.ino !== before.ino ||
          opened.size !== before.size ||
          opened.mtimeMs !== before.mtimeMs))
    ) {
      io.err(
        `${COMPOSE_ENV} is linked or changed while being opened. No Compose settings were written.\n`,
      );
      return false;
    }
    if (openToOthers(opened)) {
      if (!closed(fd)) {
        io.err(
          `Other users of this machine may read or change ${COMPOSE_ENV}, and its mode cannot be changed, so nothing was written. Make the file yours alone (chmod 600 ${COMPOSE_ENV}), or put ${changes.join(" and ")} in it yourself, then run this again.\n`,
        );
        return false;
      }
      io.out(`${COMPOSE_ENV} was open to other users of this machine. Now only you can read it.\n`);
    }
    appendFileSync(fd, contents());
    return true;
  } catch {
    io.err(
      `Could not write ${COMPOSE_ENV}. Check that it is a private regular file and try again.\n`,
    );
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * compose.yaml for `docker compose up -d`. The session secret and the address go into a file of
 * their own, which `smithable run` does not read: in .env they would be development's too. A value
 * that is there, in either file, is kept unless an address was explicitly supplied. Settings
 * are never printed. The shared .env is not edited and the secret is written only into a file
 * that is its owner's alone.
 */
function compose(dir: string, io: Io, name: string, port: number, url?: string): number {
  const parsed = url === undefined ? undefined : URL.parse(url);
  if (
    url !== undefined &&
    (!parsed ||
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      /[\r\n\t]/.test(url))
  ) {
    io.err("Compose --url must be an HTTP or HTTPS address without credentials.\n");
    return 2;
  }
  const envPath = join(dir, ".env");
  const composePath = join(dir, "compose.yaml");
  const settingsPath = join(dir, COMPOSE_ENV);
  const envFile = lstatSync(envPath, { throwIfNoEntry: false });
  const composeFile = lstatSync(composePath, { throwIfNoEntry: false });
  const settingsFile = lstatSync(settingsPath, { throwIfNoEntry: false });
  for (const [file, info] of [
    [".env", envFile],
    ["compose.yaml", composeFile],
    [COMPOSE_ENV, settingsFile],
  ] as const) {
    if (info && (!info.isFile() || (file === COMPOSE_ENV && info.nlink !== 1))) {
      io.err(
        `${file} must be a regular file${file === COMPOSE_ENV ? " with no other links" : ""}. Nothing was written.\n`,
      );
      return 1;
    }
  }
  const own = envFile && readFileSync(envPath, "utf8");
  const given = settingsFile && readFileSync(settingsPath, "utf8");
  const there = given ?? "# What compose.yaml alone gives the app; not committed (.gitignore).\n";
  const lacks = COMPOSE_SETTINGS.filter(
    (setting) => !says(there, setting) && !says(own ?? "", setting),
  );
  // Compose expands variables in unquoted values. A single-quoted address is literal.
  const address = parsed ? `BETTER_AUTH_URL='${parsed.href.replaceAll("'", "\\'")}'` : undefined;
  // Put an explicit address last without rewriting any existing settings or comments.
  const setAddress =
    address !== undefined &&
    (lacks.includes("BETTER_AUTH_SECRET") || there.trimEnd().split("\n").at(-1) !== address);
  const settingsToWrite = lacks.filter((setting) => setting !== "BETTER_AUTH_URL" || !address);
  const changes = [...settingsToWrite, ...(setAddress ? ["BETTER_AUTH_URL"] : [])];
  const writeSettings = given === undefined || changes.length > 0;
  if (writeSettings) {
    const written = writeComposeSettings(settingsPath, settingsFile, io, changes, () => {
      const added =
        settingsToWrite
          .map(
            (s) =>
              `${s}=${s === "BETTER_AUTH_URL" ? `http://localhost:${port}` : authSecret(dir)}\n`,
          )
          .join("") + (setAddress ? `${address}\n` : "");
      if (given === undefined) return there + added;
      return `${there && !there.endsWith("\n") ? "\n" : ""}${added}`;
    });
    if (!written) return 1;
  }
  for (const [file, info] of [
    [".env", envFile],
    [COMPOSE_ENV, writeSettings ? undefined : settingsFile],
  ] as const)
    if (info && openToOthers(info))
      io.err(
        `Warning: other users of this machine may read or change ${file}, which holds the app's secrets. To close it to them: chmod 600 ${file}\n`,
      );
  let created = true;
  try {
    writeFileSync(
      composePath,
      `# Runs ${name} with Docker Compose: docker compose up -d
# Its data lives in the "data" volume; back it up with smithable backup.
services:
  app:
    build: .
    image: ${name}
    restart: unless-stopped
    ports:
      - "${port}:3000"
    volumes:
      - data:/data
    # The second wins where both name a setting.
    env_file:
      - .env
      - ${COMPOSE_ENV}
volumes:
  data:
`,
      { flag: "wx" },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    created = false;
  }
  // Compose wants the file to be there.
  if (own === undefined)
    writeFileSync(
      envPath,
      "# The app's settings, for smithable run and for compose.yaml; not committed (.gitignore).\n# Mail (see README): SMTP_URL=smtp://user:password@host:587 and MAIL_FROM=\n",
      { flag: "wx", mode: 0o600 },
    );
  const shared = COMPOSE_SETTINGS.filter((s) => says(own ?? "", s));
  const absent = COMPOSE_SETTINGS.filter((s) => !shared.includes(s));
  if (shared.length)
    io.out(
      `.env has ${shared.join(" and ")}, so smithable run uses ${shared.length > 1 ? "them" : "it"} too.` +
        (address
          ? "\n"
          : ` For Docker Compose alone, move ${shared.length > 1 ? "the lines" : "the line"} to ${COMPOSE_ENV}.\n`),
    );
  if (absent.length)
    io.out(
      `.env does not set ${absent.join(" and ")}. Compose uses ${COMPOSE_ENV} for these settings.\n`,
    );
  io.out(
    created
      ? "Wrote compose.yaml.\n"
      : `Kept the existing compose.yaml. Its port mapping was not updated by --port. Check that it loads ${COMPOSE_ENV}.\n`,
  );
  if (!address)
    io.out(`Check that BETTER_AUTH_URL is the app's public address before you start it.\n`);
  io.out(
    "No release checks ran. To run them, use smithable security --level release.\n\n  docker compose up -d\n",
  );
  return 0;
}

/**
 * Whether the app's mail library takes this as MAIL_FROM: an address, alone or after a name. It
 * refuses a name with @ in it that is not in double quotes, and anything after the address. Quotes
 * round the whole value are taken off first, as the kit does (mail.ts).
 */
function isSender(from: string): boolean {
  const whole = from.replace(/^\s*(["'])(.*)\1\s*$/, "$2");
  const plain = whole.replace(/"(?:[^"\\]|\\.)*"/g, "quoted").trim();
  const [, name = "", address, after] = /^([^<]*)<([^<>]*)>?(.*)$/.exec(plain) ?? [];
  if (address === undefined) return /^[^@]*@[^\s@]+$/.test(plain);
  return address.includes("@") && !after && (!name.includes("@") || name.trim() === address);
}

/** Email sign-in mails its codes: without mail settings in the environment nobody can sign in. */
export function mailWarning(dir: string, env: NodeJS.ProcessEnv): string | undefined {
  if ((env.SMTP_URL || env.SMTP_HOST) && env.MAIL_FROM && !isSender(env.MAIL_FROM))
    return 'Warning: MAIL_FROM is not a sender, so no mail can go out. Write a name and an address, Acme <hello@acme.example>, with a name that has @ in it in double quotes: "Acme @ Work" <hello@acme.example>.';
  const path = join(dir, "smithable.auth.yml");
  if (!existsSync(path)) return undefined;
  const { auth } = validateAuth({ path, text: readFileSync(path, "utf8") });
  const email = auth && auth.signIn !== "none" && auth.signIn.providers.includes("email");
  if (!email || env.SMTP_URL || env.SMTP_HOST) return undefined;
  return "Warning: email sign-in needs mail settings (SMTP_URL, or SMTP_HOST and the others): without them no sign-in code reaches anyone.";
}

/** The app smithable.yml describes; undefined without the file, or when it has errors. */
function appSpec(dir: string): SpecIR | undefined {
  const path = join(dir, "smithable.yml");
  if (!existsSync(path)) return undefined;
  const authPath = join(dir, "smithable.auth.yml");
  return specOf({
    spec: readFileSync(path, "utf8"),
    auth: existsSync(authPath) ? readFileSync(authPath, "utf8") : undefined,
  });
}

/** The outgoing targets smithable.yml names (integrations.md §4.1), e.g. statusFeed. */
const targets = (dir: string): string[] => [
  ...new Set((appSpec(dir)?.outgoing ?? []).filter((o) => !channelsOf(o)).map((o) => o.to)),
];

/** The incoming entries smithable.yml names (integrations.md §3), e.g. monitorDown. */
const entries = (dir: string): string[] => (appSpec(dir)?.incoming ?? []).map((i) => i.name);

/** The settings the container gets from the environment, by name: those set there. */
export const passedSettings = (dir: string, env: NodeJS.ProcessEnv): string[] => [
  ...[...APP_KEYS, ...targetKeys(dir), ...entryKeys(dir)].filter((k) => env[k]),
  ...targetLimits(dir, env),
];

/** Each entry's settings: INCOMING_<NAME>_SECRET, and a mail entry's INCOMING_<NAME>_ADDRESS. */
const entryKeys = (dir: string): string[] =>
  entries(dir).flatMap((e) => [
    `INCOMING_${e.toUpperCase()}_SECRET`,
    `INCOMING_${e.toUpperCase()}_ADDRESS`,
  ]);

/** An entry without its secret refuses every call: said before a release. */
export function incomingWarnings(dir: string, env: NodeJS.ProcessEnv): string[] {
  return entries(dir).flatMap((e) => {
    const secret = `INCOMING_${e.toUpperCase()}_SECRET`;
    return env[secret]
      ? []
      : [
          `Warning: the incoming entry ${e} has no secret (${secret}): it refuses every call until it is set.`,
        ];
  });
}

/** Each target's settings: OUTGOING_<TARGET>_URL and OUTGOING_<TARGET>_SECRET. */
function targetKeys(dir: string): string[] {
  return targets(dir).flatMap((t) => [
    `OUTGOING_${t.toUpperCase()}_URL`,
    `OUTGOING_${t.toUpperCase()}_SECRET`,
  ]);
}

/**
 * The limits set on what each target may be sent, OUTGOING_<TARGET>_ONLY and _SINCE: one that is
 * set and empty too, since it lets nothing through and left out it would let everything.
 */
export function targetLimits(dir: string, env: NodeJS.ProcessEnv): string[] {
  return targets(dir)
    .flatMap((t) => [`OUTGOING_${t.toUpperCase()}_ONLY`, `OUTGOING_${t.toUpperCase()}_SINCE`])
    .filter((k) => env[k] !== undefined);
}

/** A target without its address or secret keeps its calls in the outbox: said before a release. */
export function targetWarnings(dir: string, env: NodeJS.ProcessEnv): string[] {
  return targets(dir).flatMap((t) => {
    const missing = [
      `OUTGOING_${t.toUpperCase()}_URL`,
      `OUTGOING_${t.toUpperCase()}_SECRET`,
    ].filter((k) => !env[k]);
    return missing.length
      ? [
          `Warning: the outgoing target ${t} is not set (${missing.join(", ")}): its calls wait in the outbox until it is.`,
        ]
      : [];
  });
}
