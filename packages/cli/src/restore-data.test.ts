import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";
import { KEPT, replaceProgram, UNTOUCHED } from "./backup-replace.js";
import { SHUTDOWN_SIGNALS } from "./child-shutdown.js";
import { run } from "./cli.js";
import { backupContinuous } from "./pitr.js";
import { tempDir } from "./test-dir.js";

const path = process.env.PATH;
afterEach(() => {
  process.env.PATH = path;
});

const put = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const read = (file: string) => readFileSync(file, "utf8");
const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
function callCLI(root: string, ...args: string[]) {
  const tmp = join(root, "tmp");
  mkdirSync(tmp, { recursive: true });
  return spawnSync(process.execPath, [bin, ...args], {
    encoding: "utf8",
    timeout: 10_000,
    env: { ...process.env, TMPDIR: tmp },
  });
}
/** Every file under a folder, with what is in it. */
const tree = (root: string) =>
  Object.fromEntries(
    readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((file) => [file.slice(root.length + 1), read(file)]),
  );

/** A project with data in it, and one backup in store/ from before that data was changed. */
function fixture() {
  const root = tempDir("restore-data-");
  const dir = join(root, "shop");
  put(join(dir, "package.json"), JSON.stringify({ name: "shop" }));
  put(join(dir, "data/db/app.db"), "now");
  put(join(dir, "data/db/app.db-wal"), "now, not yet in the database file");
  put(join(dir, "data/uploads/a.txt"), "same");
  put(join(dir, "data/uploads/b.txt"), "changed since");
  put(join(dir, "data/uploads/c.txt"), "added since");
  const backup = join(root, "store/shop/20261001-120000");
  put(join(backup, "app.db"), "then");
  put(join(backup, "uploads/a.txt"), "same");
  put(join(backup, "uploads/b.txt"), "as it was");
  const said: string[] = [];
  const io = { out: (s: string) => said.push(s), err: (s: string) => said.push(s) };
  return {
    root,
    dir,
    backup,
    data: join(dir, "data"),
    call: (...args: string[]) => run(args, io),
    text: () => said.splice(0).join(""),
  };
}

test("an option that this form of the command does not use is refused, and the data is as it was", async () => {
  const { root, dir, data, call, text } = fixture();
  const before = tree(data);
  const from = ["--from", join(root, "store")];
  const at = ["--at", "2026-10-01T09:00:00Z"];
  for (const [args, named] of [
    [["restore", dir, ...from, "--bring-back", "Order"], "--bring-back"],
    [["restore", dir, ...from, "--undo-changes", "Order", "--yes"], "--undo-changes and --yes"],
    [["restore", dir, ...from, "--data", data], "--data"],
    [["restore", dir, ...from, "--yes"], "--yes"],
    [["restore", dir, ...from, ...at, "--container", "shop"], "--container"],
    [["restore", dir, ...from, ...at, "--backup", "20261001-120000"], "--backup"],
    [["restore", dir, ...from, ...at, "--bring-back", ","], "--bring-back"],
    // As a script writes them with a variable that is not set.
    [["restore", dir, ...from, "--container", ""], "--container is empty"],
    [["restore", dir, ...from, "--at", ""], "--at is empty"],
    [["restore", dir, ...from, "--backup", ""], "--backup is empty"],
    [["backup", dir, "--to", join(root, "new"), "--container", ""], "--container is empty"],
    [["backup", dir, "--to", join(root, "new"), "--container", "x", "--data", data], "not both"],
    [["backup", dir, "--to", join(root, "new"), "--continuous", "--container", "x"], "--data"],
  ] as const) {
    expect(await call(...args), args.join(" ")).toBe(2);
    expect(text()).toContain(named);
    expect(tree(data), args.join(" ")).toEqual(before);
  }
  expect(existsSync(join(root, "new"))).toBe(false);
});

test("a restore keeps what was there under a name of its own, and says it", async () => {
  const { root, dir, data, call, text } = fixture();
  expect(await call("restore", dir, "--from", join(root, "store"))).toBe(0);
  const said = text();
  const kept = /is in (\S+app\.db\.before-\d{8}T\d+)\./.exec(said)?.[1] ?? "";
  // What was written and not yet in the database file goes with it, where SQLite looks for it.
  expect([read(kept), read(`${kept}-wal`)]).toEqual(["now", "now, not yet in the database file"]);
  expect(read(join(data, "db/app.db"))).toBe("then");
  expect(existsSync(join(data, "db/app.db-wal"))).toBe(false);
  // Uploads are added to, and only the one written over with something else is kept.
  const uploads = /are in (\S+uploads\.before-\d{8}T\d+)\./.exec(said)?.[1] ?? "";
  expect(tree(uploads)).toEqual({ "b.txt": "changed since" });
  expect(tree(join(data, "uploads"))).toEqual({
    "a.txt": "same",
    "b.txt": "as it was",
    "c.txt": "added since",
  });

  // With no data there before there is nothing to keep, and nothing said of it.
  rmSync(data, { recursive: true });
  expect(await call("restore", dir, "--from", join(root, "store"))).toBe(0);
  expect(text()).not.toContain("before");
  expect(Object.keys(tree(data))).toEqual(["db/app.db", "uploads/a.txt", "uploads/b.txt"]);
});

test("a restore that fails says whether anything was replaced", async () => {
  const { root, dir, data, call, text } = fixture();
  const from = ["--from", join(root, "store")];
  const before = tree(data);
  expect(await call("restore", dir, ...from, "--backup", "20260101-000000")).toBe(1);
  expect(text()).toContain("Nothing was replaced.");
  // The copy beside the database cannot be made.
  mkdirSync(join(data, "db/app.db.restoring"));
  expect(await call("restore", dir, ...from)).toBe(1);
  expect(text()).toContain("Nothing was replaced.");
  expect(tree(data)).toEqual(before);
  rmSync(join(data, "db/app.db.restoring"), { recursive: true });
  // A file where the uploads' folder belongs is found before anything is moved.
  rmSync(join(data, "uploads"), { recursive: true });
  put(join(data, "uploads"), "a file in the folder's place");
  expect(await call("restore", dir, ...from)).toBe(1);
  expect(text()).toContain("Nothing was replaced.");
  expect(read(join(data, "db/app.db"))).toBe("now");
  // The database is in place and an upload cannot be: what was there is kept, and named.
  rmSync(join(data, "uploads"));
  put(join(data, "uploads/a.txt/taken"), "a folder in the file's place");
  expect(await call("restore", dir, ...from)).toBe(1);
  const said = text();
  expect(said).toContain("may already have been replaced");
  expect(read(/is in (\S+app\.db\.before-\w+)/.exec(said)?.[1] ?? "")).toBe("now");
});

test("a database that was moved goes back when the new one cannot take its place", () => {
  const { backup, data } = fixture();
  // The name its log would get is taken, so the second move fails.
  put(join(data, "db/app.db.before-x-wal/taken"), "");
  const before = tree(data);
  const result = spawnSync(
    process.execPath,
    ["-e", replaceProgram({ data, from: backup, kept: "before-x" })],
    { encoding: "utf8" },
  );
  expect([result.status, result.stdout.trim()]).toEqual([1, UNTOUCHED]);
  expect(result.stdout).not.toContain(KEPT);
  expect(tree(data)).toEqual(before);
});

/** A stand-in for Docker: it notes its commands, and runs the program on `data` for the volume. */
function docker(root: string, data: string, interrupt?: (typeof SHUTDOWN_SIGNALS)[number]) {
  const log = join(root, "docker.log");
  put(
    join(root, "bin/docker"),
    `#!${process.execPath}
const fs = require("fs"), { spawnSync } = require("child_process"), args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, args[0] + "\\n");
const fails = fs.existsSync(${JSON.stringify(join(root, "fails"))}) ? fs.readFileSync(${JSON.stringify(join(root, "fails"))}, "utf8").split(" ") : [];
if (fails[0] === args[0]) { console.error("the stand-in fails"); process.exit(Number(fails[1])); }
if (args[0] === "inspect") console.log("image|volume");
if (args[0] === "run") {
  ${interrupt ? `process.kill(process.ppid, ${JSON.stringify(interrupt)}); process.exit(125);` : ""}
  const from = args.find((a) => a.endsWith(":/restore:ro")).slice(0, -":/restore:ro".length);
  const program = args.at(-1).replace('"data":"/data"', '"data":' + ${JSON.stringify(JSON.stringify(data))}).replace('"from":"/restore"', '"from":' + JSON.stringify(from)).replace(',"owner":65532', "");
  const r = spawnSync(process.execPath, ["-e", program], { stdio: "inherit" });
  process.exit(r.status);
}
`,
  );
  chmodSync(join(root, "bin/docker"), 0o755);
  process.env.PATH = `${join(root, "bin")}:${path}`;
  return () => (existsSync(log) ? read(log).trim().split("\n") : []);
}

test.skipIf(process.platform === "win32").each(SHUTDOWN_SIGNALS)(
  "a restore interrupted by %s still starts the container",
  (signal) => {
    const { root, dir } = fixture();
    const volume = join(root, "volume");
    const data = join(volume, "db/app.db");
    put(data, "the current data");
    const calls = docker(root, volume, signal);

    const result = callCLI(
      root,
      "restore",
      dir,
      "--from",
      join(root, "store"),
      "--container",
      "shop-app",
    );

    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(result.status).toBe(1);
    expect(calls()).toEqual(["inspect", "stop", "run", "start"]);
    expect(read(data)).toBe("the current data");
  },
);

test("a container is started again whatever happened, and its data is kept too", async () => {
  const { root, dir, data, call, text } = fixture();
  const volume = join(root, "volume");
  put(join(volume, "db/app.db"), "the app's");
  const own = tree(data);
  const calls = docker(root, volume);
  const restore = () =>
    call("restore", dir, "--from", join(root, "store"), "--container", "shop-app");
  const since = () => {
    const all = calls();
    rmSync(join(root, "docker.log"), { force: true });
    return all;
  };
  const untouched = tree(volume);
  // It did not stop, or the copying never began: as it was, and started again.
  for (const [fails, status] of [
    ["stop", 1],
    ["run", 127],
  ] as const) {
    put(join(root, "fails"), `${fails} ${status}`);
    expect(await restore()).toBe(1);
    expect(text()).toContain("Nothing was replaced.");
    expect(since().at(-1)).toBe("start");
  }
  // Docker lost sight of it: nobody knows.
  put(join(root, "fails"), "run 125");
  expect(await restore()).toBe(1);
  expect(text()).toContain("may already have been replaced");
  expect(since()).toEqual(["inspect", "stop", "run", "start"]);
  // The program failed before the change.
  rmSync(join(root, "fails"));
  mkdirSync(join(volume, "db/app.db.restoring"));
  expect(await restore()).toBe(1);
  expect(text()).toContain("Nothing was replaced.");
  expect(since().at(-1)).toBe("start");
  rmSync(join(volume, "db/app.db.restoring"), { recursive: true });
  expect(tree(volume)).toEqual(untouched);
  // No such container: nothing to stop or start.
  put(join(root, "fails"), "inspect 1");
  expect(await restore()).toBe(1);
  expect(text()).toContain("Nothing was replaced.");
  expect(since()).toEqual(["inspect"]);
  // Restored, and not started: both are said.
  put(join(root, "fails"), "start 1");
  expect(await restore()).toBe(1);
  expect(text()).toMatch(/docker start shop-app[\s\S]*The backup is in place all the same/);
  rmSync(join(root, "fails"));
  expect(await restore()).toBe(0);
  expect(text()).toMatch(
    /The data from just before is in \/data\/db\/app\.db\.before-\w+ in shop-app\./,
  );
  expect(read(join(volume, "db/app.db"))).toBe("then");
  const kept = Object.entries(tree(volume)).filter(([file]) =>
    file.startsWith("db/app.db.before-"),
  );
  expect(kept.map(([, content]) => content).sort()).toEqual(["the app's", "then"]);
  // The project's own data was never in it.
  expect(tree(data)).toEqual(own);
});

test("backup --data saves the data folder that is named", async () => {
  const { root, dir, call, text } = fixture();
  const make = (folder: string, name: string) => {
    mkdirSync(join(folder, "db"), { recursive: true });
    rmSync(join(folder, "db/app.db"), { force: true });
    rmSync(join(folder, "db/app.db-wal"), { force: true });
    const db = new DatabaseSync(join(folder, "db/app.db"));
    db.exec(`CREATE TABLE t (name TEXT); INSERT INTO t VALUES ('${name}')`);
    db.close();
  };
  // The app's own SQLite package, stood in for by Node's.
  const driver = join(dir, "node_modules/better-sqlite3");
  put(join(driver, "package.json"), JSON.stringify({ type: "commonjs", main: "index.cjs" }));
  put(
    join(driver, "index.cjs"),
    "const{DatabaseSync}=require('node:sqlite');module.exports=class extends DatabaseSync{constructor(file,o={}){super(file,{readOnly:Boolean(o.readonly)})}};",
  );
  make(join(dir, "data"), "of the project");
  make(join(root, "live"), "the live one");
  put(join(root, "live/uploads/live.txt"), "live");
  const to = join(root, "saved");
  expect(await call("backup", dir, "--to", to, "--data", join(root, "live")), text()).toBe(0);
  const saved = join(to, "shop", readdirSync(join(to, "shop"))[0] ?? "");
  const db = new DatabaseSync(join(saved, "app.db"), { readOnly: true });
  expect(db.prepare("SELECT name FROM t").all()).toEqual([{ name: "the live one" }]);
  db.close();
  expect(readdirSync(join(saved, "uploads"))).toEqual(["live.txt"]);
  expect(await call("backup", dir, "--to", to, "--data", join(root, "nowhere"))).toBe(1);
  expect(text()).toContain("No backup was made.");
});

test("a stream that is ended from outside is not a good end", async () => {
  const { root, dir, text } = fixture();
  const said: string[] = [];
  const io = { out: () => {}, err: (s: string) => said.push(s) };
  const ends = async (how: string) => {
    put(join(root, "bin/litestream"), `#!/bin/sh\n${how}\n`);
    chmodSync(join(root, "bin/litestream"), 0o755);
    process.env.PATH = `${join(root, "bin")}:${path}`;
    return backupContinuous(dir, io, { to: join(root, "stream") });
  };
  expect(await ends("exit 0")).toBe(0);
  expect(await ends("exit 3")).toBe(3);
  expect(said).toEqual([]);
  expect(await ends("kill -9 $$")).toBe(1);
  expect(said.join("")).toContain("SIGKILL");
  text();
});

test.skipIf(process.platform === "win32").each(SHUTDOWN_SIGNALS)(
  "continuous backup forwards %s and removes its temporary config",
  (signal) => {
    const { root, dir } = fixture();
    const record = join(root, "litestream-config");
    const ended = join(root, "litestream-ended");
    const litestream = join(root, "bin/litestream");
    put(
      litestream,
      `#!${process.execPath}
const fs = require("node:fs");
const signal = ${JSON.stringify(signal)};
process.on(signal, () => { fs.writeFileSync(${JSON.stringify(ended)}, signal); process.exit(0); });
fs.writeFileSync(${JSON.stringify(record)}, process.argv[process.argv.indexOf("-config") + 1]);
process.kill(process.ppid, signal);
setTimeout(() => process.exit(3), 2000);
`,
    );
    chmodSync(litestream, 0o755);
    process.env.PATH = `${join(root, "bin")}:${path}`;

    const result = callCLI(root, "backup", dir, "--continuous", "--to", join(root, "stream"));
    const config = read(record);

    expect(result.error).toBeUndefined();
    expect(result.signal).toBeNull();
    expect(result.status).toBe(128 + constants.signals[signal]);
    expect(read(ended)).toBe(signal);
    expect(existsSync(dirname(config))).toBe(false);
  },
);
