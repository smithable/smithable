import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import {
  copyThere,
  deploy,
  incomingWarnings,
  mailWarning,
  passedSettings,
  restoreBeforeMigration,
  targetLimits,
  targetWarnings,
} from "./deploy.js";
import type { Io } from "./io.js";
import { tempDir } from "./test-dir.js";

const fakeDocker = vi.hoisted(() => ({
  run: undefined as
    | ((args: string[]) => { status: number; stdout: string; stderr: string })
    | undefined,
}));
vi.mock("node:child_process", async (original) => {
  const child = await original<typeof import("node:child_process")>();
  return {
    ...child,
    spawnSync: (command: string, args: string[], options: object) =>
      command === "docker" && fakeDocker.run
        ? fakeDocker.run(args)
        : child.spawnSync(command, args, options),
  };
});
vi.mock("./security.js", () => ({ security: async () => 0 }));

// A file whose mode this user may not change, or a disk that keeps the old one: neither can be made here.
const chmod = vi.hoisted(() => ({ as: undefined as (() => void) | undefined }));
vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    fchmodSync: (...args: Parameters<typeof fs.fchmodSync>) =>
      chmod.as ? chmod.as() : fs.fchmodSync(...args),
  };
});

test("deploying an app with email sign-in and no mail settings warns that no code reaches anyone", () => {
  const dir = tempDir("deploy-");
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  );
  expect(mailWarning(dir, {})).toContain("email sign-in needs mail settings");
  expect(mailWarning(dir, { SMTP_URL: "smtp://x" })).toBeUndefined();
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
  );
  expect(mailWarning(dir, {})).toBeUndefined();
});

test("deploying with a MAIL_FROM the mail library refuses says how to write it", () => {
  const dir = tempDir("deploy-");
  const said = (from: string) => mailWarning(dir, { SMTP_HOST: "smtp.x", MAIL_FROM: from });
  for (const from of [
    "a@b.example",
    "<a@b.example>",
    "Acme <a@b.example>",
    "Kafé (Åland) <a@b.example>",
    '"Acme, Inc." <a@b.example>',
    '"Acme @ Work" <a@b.example>',
    'Acme "The Best" Co <a@b.example>',
    `"Acme <a@b.example>"`,
    `'a@b.example'`,
    "a@b.example <a@b.example>",
    "",
  ])
    expect(said(from), from).toBeUndefined();
  for (const from of [
    "Acme @ Work <a@b.example>",
    "a@b.example Acme",
    "Acme",
    "Acme <a@b.example> Work",
  ])
    expect(said(from), from).toContain("MAIL_FROM is not a sender");
  expect(mailWarning(dir, { MAIL_FROM: "Acme" })).toBeUndefined();
});

test("deploying an app whose outgoing target is not set names its missing settings", () => {
  const dir = tempDir("deploy-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields:
      title: string!
outgoing:
  incidentOpened:
    when: Incident created
    to: statusFeed
pages:
  incidents: { crud: Incident }
`,
  );
  expect(targetWarnings(dir, {})).toEqual([
    "Warning: the outgoing target statusFeed is not set (OUTGOING_STATUSFEED_URL, OUTGOING_STATUSFEED_SECRET): its calls wait in the outbox until it is.",
  ]);
  expect(
    targetWarnings(dir, {
      OUTGOING_STATUSFEED_URL: "https://feed.example/hook",
      OUTGOING_STATUSFEED_SECRET: "s",
    }),
  ).toEqual([]);
  // Its limits reach the app, one that is empty too: it lets nothing through.
  expect(targetLimits(dir, {})).toEqual([]);
  expect(targetLimits(dir, { OUTGOING_STATUSFEED_ONLY: "", OUTGOING_OTHER_SINCE: "x" })).toEqual([
    "OUTGOING_STATUSFEED_ONLY",
  ]);
});

test("an incoming entry's secret and Ask's settings reach the app, and a missing secret is named", () => {
  const dir = tempDir("deploy-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields:
      title: string!
incoming:
  monitorDown:
    create: Incident
    set: { title: "{monitor.name} is down" }
pages:
  incidents: { crud: Incident }
`,
  );
  const env = {
    INCOMING_MONITORDOWN_SECRET: "in",
    INCOMING_OTHER_SECRET: "x",
    ASSISTANT_URL: "https://ai.example",
    ASSISTANT_KEY: "key",
    ASSISTANT_MODEL: "small",
    ASSISTANT_EU: "1",
    MAIL_FROM: "",
    SOMETHING_ELSE: "y",
  };
  // By name only, and never one the app does not know.
  expect(passedSettings(dir, env).sort()).toEqual([
    "ASSISTANT_EU",
    "ASSISTANT_KEY",
    "ASSISTANT_MODEL",
    "ASSISTANT_URL",
    "INCOMING_MONITORDOWN_SECRET",
  ]);
  expect(incomingWarnings(dir, env)).toEqual([]);
  expect(incomingWarnings(dir, {})).toEqual([
    "Warning: the incoming entry monitorDown has no secret (INCOMING_MONITORDOWN_SECRET): it refuses every call until it is set.",
  ]);
});

/** Runs the compose target beside these two files (none when undefined). */
async function composed(env?: string, own?: string) {
  const dir = tempDir("deploy-");
  writeFileSync(join(dir, "package.json"), '{ "name": "status" }');
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp: { name: Status }\n");
  const [envPath, ownPath] = [join(dir, ".env"), join(dir, ".env.compose.local")];
  if (env !== undefined) writeFileSync(envPath, env, { mode: 0o600 });
  if (own !== undefined) writeFileSync(ownPath, own, { mode: 0o600 });
  let said = "";
  const say = (text: string) => {
    said += text;
  };
  const run = (url?: string, port = 8411) =>
    deploy(dir, { out: say, err: say } as Io, { target: "compose", port, url });
  expect(await run()).toBe(0);
  const files = () => ({ env: readFileSync(envPath, "utf8"), own: readFileSync(ownPath, "utf8") });
  return { dir, envPath, ownPath, run, files, ...files(), said: () => said };
}
const SECRET = /^BETTER_AUTH_SECRET=([\w-]{43})$/m;
const ADDRESS = /^BETTER_AUTH_URL=http:\/\/localhost:8411$/m;

test("the compose target gives its two settings a file of their own, and prints no secret", async () => {
  const { dir, env, envPath, own, ownPath, run, files, said } = await composed();
  expect(own).toMatch(ADDRESS);
  const secret = SECRET.exec(own)?.[1];
  expect(secret).toBeDefined();
  expect(said()).not.toContain(secret);
  for (const path of [envPath, ownPath]) expect(statSync(path).mode & 0o777).toBe(0o600);
  // What smithable run reads names neither.
  expect(env).not.toContain("BETTER_AUTH");
  // The second file wins in Compose.
  expect(readFileSync(join(dir, "compose.yaml"), "utf8")).toContain(
    "env_file:\n      - .env\n      - .env.compose.local\n",
  );
  // The address the owner then sets stays when the target runs again.
  writeFileSync(ownPath, own.replace("http://localhost:8411", "https://app.example"));
  const set = files();
  expect(await run()).toBe(0);
  expect(files()).toEqual(set);
});

test("the compose target leaves an .env as it is, and adds what neither file has", async () => {
  // No line end after the last line: what is added starts a line of its own.
  const { env, own, said } = await composed("GOOGLE_CLIENT_SECRET=google", "SMTP_URL=smtp://x");
  expect(env).toBe("GOOGLE_CLIENT_SECRET=google");
  expect(own).toMatch(/^SMTP_URL=smtp:\/\/x\nBETTER_AUTH_SECRET=/);
  expect(own).toMatch(SECRET);
  expect(own).toMatch(ADDRESS);
  expect(said()).not.toContain("google");
});

test("the Compose URL takes effect without editing shared settings or compose.yaml", async () => {
  const env = "BETTER_AUTH_URL=http://localhost:3000\n";
  const { dir, run, files, said } = await composed(env, "SMTP_HOST=mail.example.test\n");
  const compose = join(dir, "compose.yaml");
  const custom = `# A local change\n${readFileSync(compose, "utf8")}`;
  writeFileSync(compose, custom);
  const url = "https://app.example.test/my-$site";
  expect(await run(url)).toBe(0);
  const configured = files();
  expect(configured.env).toBe(env);
  expect(configured.own).toContain("SMTP_HOST=mail.example.test\n");
  expect(configured.own).toMatch(SECRET);
  expect(configured.own.trimEnd().split("\n").at(-1)).toBe(`BETTER_AUTH_URL='${url}'`);
  expect(readFileSync(compose, "utf8")).toBe(custom);
  expect(said()).toContain("Kept the existing compose.yaml.");
  expect(said()).toContain(".env does not set BETTER_AUTH_SECRET.");
  expect(said()).toContain("No release checks ran.");
  expect(said()).not.toContain(url);
  expect(await run(url)).toBe(0);
  expect(files()).toEqual(configured);
  expect(await run("https://next.example.test/")).toBe(0);
  expect(files().own.trimEnd().split("\n").at(-1)).toBe(
    "BETTER_AUTH_URL='https://next.example.test/'",
  );
  expect(await run("ftp://app.example.test/")).toBe(2);
  expect(files().own.trimEnd().split("\n").at(-1)).toBe(
    "BETTER_AUTH_URL='https://next.example.test/'",
  );
});

test("a second Compose run reports that it kept the existing port mapping", async () => {
  const { dir, run, said } = await composed();
  const compose = join(dir, "compose.yaml");
  const before = readFileSync(compose, "utf8");
  expect(before).toContain('"8411:3000"');
  expect(await run(undefined, 8412)).toBe(0);
  expect(readFileSync(compose, "utf8")).toBe(before);
  expect(said()).toContain("Its port mapping was not updated by --port.");
});

test.skipIf(process.platform === "win32").each([
  [".env", symlinkSync],
  ["compose.yaml", linkSync],
] as const)("linked Compose settings leave %s untouched", async (file, makeLink) => {
  const { dir, ownPath, run, said } = await composed("BETTER_AUTH_URL=http://localhost:3000\n");
  const target = join(dir, file);
  chmodSync(target, 0o644);
  const before = readFileSync(target, "utf8");
  rmSync(ownPath);
  makeLink(target, ownPath);

  expect(await run("https://app.example.test/")).toBe(1);
  expect(readFileSync(target, "utf8")).toBe(before);
  expect(statSync(target).mode & 0o777).toBe(0o644);
  expect(said()).toContain("Nothing was written.");
});

test("a value in either file is never replaced or printed", async () => {
  for (const both of [
    "BETTER_AUTH_SECRET=mine\nBETTER_AUTH_URL=https://app.example\n",
    "export BETTER_AUTH_SECRET='mine'\r\nBETTER_AUTH_URL: https://app.example\r\n",
    // To Compose a # after the sign is the value's own.
    "BETTER_AUTH_SECRET=#mine\nBETTER_AUTH_URL = https://app.example\n",
    // A name alone: Compose takes it from the shell.
    "BETTER_AUTH_SECRET\nBETTER_AUTH_URL\n",
  ]) {
    const inOwn = await composed("", both);
    expect(inOwn.own).toBe(both);
    expect(inOwn.said()).not.toMatch(/mine|\.env has/);
    const inEnv = await composed(both);
    expect(inEnv.env).toBe(both);
    expect(inEnv.own).not.toContain("BETTER_AUTH");
    // An .env an earlier version wrote: development has them too, and the owner is told.
    expect(inEnv.said()).toContain(
      ".env has BETTER_AUTH_SECRET and BETTER_AUTH_URL, so smithable run uses them too.",
    );
    expect(inEnv.said()).not.toContain("mine");
  }
  const one = await composed("BETTER_AUTH_SECRET=mine\n");
  expect(one.own).not.toContain("BETTER_AUTH_SECRET");
  expect(one.own).toMatch(ADDRESS);
});

test("a name with nothing after it, or in a comment, is no value", async () => {
  for (const none of [
    "BETTER_AUTH_SECRET=\nBETTER_AUTH_URL=\n",
    "BETTER_AUTH_SECRET=\"\"\nBETTER_AUTH_URL='' \n",
    "# BETTER_AUTH_SECRET=mine\n# BETTER_AUTH_URL=https://app.example\n",
    "MY_BETTER_AUTH_SECRET=other\nBETTER_AUTH_URL_OLD=other\n",
  ])
    for (const { own } of [await composed(none), await composed("", none)]) {
      expect(own).toMatch(SECRET);
      expect(own).toMatch(ADDRESS);
    }
});

test.skipIf(process.platform === "win32")(
  "a file with secrets that others can read is said, and its mode stays",
  async () => {
    const { envPath, run, said } = await composed("GOOGLE_CLIENT_SECRET=google\n");
    expect(said()).not.toContain("Warning");
    chmodSync(envPath, 0o644);
    expect(await run()).toBe(0);
    expect(said()).toContain("may read or change .env, which holds the app's secrets");
    expect(said()).toContain("chmod 600 .env\n");
    expect(statSync(envPath).mode & 0o777).toBe(0o644);
  },
);

test.skipIf(process.platform === "win32")(
  "the file is made its owner's alone before the secret is written into it",
  async () => {
    const { ownPath, run, files, said } = await composed("", "SMTP_URL=smtp://x\n");
    writeFileSync(ownPath, "SMTP_URL=smtp://x\n");
    chmodSync(ownPath, 0o644);
    expect(await run()).toBe(0);
    expect(statSync(ownPath).mode & 0o777).toBe(0o600);
    expect(files().own).toMatch(SECRET);
    expect(said()).toContain(".env.compose.local was open to other users of this machine.");
    expect(said()).not.toContain("Warning");
    // With nothing to write, its mode is the owner's to choose, and the warning stays.
    chmodSync(ownPath, 0o640);
    expect(await run()).toBe(0);
    expect(statSync(ownPath).mode & 0o777).toBe(0o640);
    expect(said()).toContain("may read or change .env.compose.local, which holds");
  },
);

test.skipIf(process.platform === "win32").each([
  [
    "may not be changed",
    () => {
      throw Object.assign(new Error("EPERM"), { code: "EPERM" });
    },
  ],
  ["stays as it was", () => {}],
])("nothing is written where the file's mode %s", async (_, as) => {
  const { dir, ownPath, run, files, said } = await composed("", "SMTP_URL=smtp://x\n");
  writeFileSync(ownPath, "SMTP_URL=smtp://x\n");
  chmodSync(ownPath, 0o644);
  rmSync(join(dir, "compose.yaml"));
  chmod.as = as;
  try {
    expect(await run()).toBe(1);
  } finally {
    chmod.as = undefined;
  }
  expect(files().own).toBe("SMTP_URL=smtp://x\n");
  expect(existsSync(join(dir, "compose.yaml"))).toBe(false);
  expect(said()).toContain("its mode cannot be changed, so nothing was written");
  expect(said()).toContain("put BETTER_AUTH_SECRET and BETTER_AUTH_URL in it yourself");
});

test("a deploy puts back only a copy the new version wrote, whatever the clock says", () => {
  const dir = tempDir("smithable-deploy-copy-");
  mkdirSync(join(dir, "db"));
  const at = (name: string) => join(dir, "db", name);
  // The one-off container, as a process of our own on the same folder.
  const docker = (args: string[]) =>
    spawnSync(
      process.execPath,
      [
        "-e",
        (args.at(-1) ?? "").replaceAll("/data/", `${dir}/`).replace(/fs\.chownSync\([^)]*\);/, ""),
      ],
      { encoding: "utf8" },
    );
  const db = (name: string, text?: string) => {
    const file = new DatabaseSync(at(name));
    try {
      if (text) {
        file.exec("PRAGMA journal_mode = WAL; CREATE TABLE IF NOT EXISTS t (x)");
        file.prepare("INSERT INTO t VALUES (?)").run(text);
      }
      return file.prepare("SELECT x FROM t ORDER BY rowid DESC").get()?.x;
    } finally {
      file.close();
    }
  };
  db("app.db", "saved since");
  const none = copyThere(docker, "i", "v") ?? "";
  expect(none).toBe("there");
  expect(restoreBeforeMigration(docker, "i", "v", none)).toBe("kept");
  // An earlier copy, newer than any clock says, stays where it is.
  writeFileSync(at("before-migration.db"), "earlier");
  utimesSync(at("before-migration.db"), new Date(2100, 0), new Date(2100, 0));
  const earlier = copyThere(docker, "i", "v") ?? "";
  expect(restoreBeforeMigration(docker, "i", "v", earlier)).toBe("kept");
  expect(db("app.db")).toBe("saved since");
  // A start cut off left a newer copy in place of it; the next start puts the earlier one back.
  renameSync(at("before-migration.db"), at("before-migration.db.3"));
  writeFileSync(at("before-migration.db"), "of the start cut off");
  const both = copyThere(docker, "i", "v") ?? "";
  renameSync(at("before-migration.db.3"), at("before-migration.db"));
  expect(restoreBeforeMigration(docker, "i", "v", both)).toBe("kept");
  expect(db("app.db")).toBe("saved since");
  // A new one, older than any clock says, goes back.
  db("before-migration.db.new", "just before");
  utimesSync(at("before-migration.db.new"), new Date(2000, 0), new Date(2000, 0));
  renameSync(at("before-migration.db.new"), at("before-migration.db"));
  // Cut off before the last step, what the log still held is in the database itself.
  const open = new DatabaseSync(at("app.db"));
  open.exec("INSERT INTO t VALUES ('in the log')");
  const cut = (args: string[]) =>
    docker([
      ...args.slice(0, -1),
      (args.at(-1) ?? "").replace("fs.renameSync(", "process.exit(9);("),
    ]);
  expect(restoreBeforeMigration(cut, "i", "v", earlier)).toBeUndefined();
  open.close();
  expect(db("app.db")).toBe("in the log");
  expect(restoreBeforeMigration(docker, "i", "v", earlier)).toBe("restored");
  expect(db("app.db")).toBe("just before");
  // Data that cannot be read is not taken for data without a copy.
  expect(copyThere(() => ({ status: 1, stdout: "" }), "i", "v")).toBeUndefined();
});

test.each(["stop", "stop candidate", "remove", "neither", "preflight"])(
  "Docker deploy checks quiescence during %s recovery",
  async (failure) => {
    const dir = tempDir("deploy-switch-");
    writeFileSync(join(dir, "package.json"), '{"name":"app"}');
    writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: App\nmodels: {}\n");
    const old = "a".repeat(64),
      next = "b".repeat(64);
    let parked = false,
      running = true,
      started = false,
      created = false,
      madeCopy = false;
    const reply = (status = 0, stdout = "") => ({ status, stdout, stderr: "" });
    const calls: string[][] = [];
    fakeDocker.run = (args) => {
      calls.push(args);
      const [command, id, third] = args;
      if (command === "ps") {
        if (args.includes("volume=app-data"))
          return reply(0, running || started ? "running" : "exited");
        if (args.includes("name=^/app-previous$"))
          return reply(0, parked ? `${old} ${running ? "running" : "exited"}` : "");
        return reply(
          0,
          started ? `${next} running` : created ? `${next} exited` : parked ? "" : `${old} running`,
        );
      }
      if (command === "rename" && id === old) parked = third === "app-previous";
      if (command === "stop" && id === next) {
        if (failure === "stop candidate") return reply(1);
        started = false;
        return reply();
      }
      if (command === "stop") {
        if (failure === "stop") return reply(1);
        running = false;
        madeCopy = true;
      }
      if (command === "run" && args.includes("-d")) {
        started = created = true;
        return reply(failure === "preflight" ? 0 : 1);
      }
      if (command === "logs" && failure === "preflight") {
        return reply(0, "This version clears a saved value. Nothing has changed yet.");
      }
      if (command === "rm" && args.includes(next)) {
        if (failure === "remove") return reply(1);
        created = false;
      }
      if (command === "run" && args.includes("--entrypoint")) {
        if (args.at(-1)?.includes("console.log(['there'"))
          return reply(0, madeCopy ? `there 1.${"c".repeat(64)}` : "there");
        return reply(0, "kept");
      }
      return reply();
    };
    let messages = "";
    const io = {
      out: () => {},
      err: (s: string) => {
        messages += s;
      },
    } as Io;
    const health = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 503 }));
    try {
      expect(await deploy(dir, io, { target: "docker", port: 1 })).toBe(1);
    } finally {
      health.mockRestore();
      fakeDocker.run = undefined;
    }
    const reads = calls.filter((args) => args.includes("--entrypoint"));
    if (failure === "stop") {
      expect(reads).toHaveLength(0);
      expect(calls.some((args) => args.includes("-d"))).toBe(false);
      expect(messages).toContain("could not confirm that the previous container stopped");
    } else {
      expect(reads).toHaveLength(failure === "neither" || failure === "remove" ? 2 : 1);
      expect(calls.findIndex((args) => args.includes("--entrypoint"))).toBeGreaterThan(
        calls.findIndex(([cmd]) => cmd === "stop"),
      );
      if (failure === "stop candidate") expect(messages).toContain("No data was restored");
      else if (failure === "remove") {
        expect(messages).toContain("could not remove");
        expect(calls).not.toContainEqual(["start", old]);
      } else if (failure === "preflight") {
        expect(calls).toContainEqual(["rm", next]);
        expect(calls).toContainEqual(["start", old]);
        expect(messages).toContain("The previous version runs again");
      } else {
        expect(reads[1]?.at(-1)).toContain(`1.${"c".repeat(64)}`);
        expect(calls).toContainEqual(["start", old]);
      }
    }
  },
);

test.each(["parked", "starting", "busy", "restore failed", "other run", "healthy"])(
  "Docker deploy resumes a switch interrupted while %s",
  async (phase) => {
    const dir = tempDir("deploy-resume-");
    writeFileSync(join(dir, "package.json"), '{"name":"app"}');
    writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp:\n  name: App\nmodels: {}\n");
    const previous = "a".repeat(64),
      candidate = "b".repeat(64);
    const earlier = `there 1.${"c".repeat(64)}`;
    const calls: string[][] = [];
    let parked = false,
      running = true,
      started = false,
      cut = false;
    let labels: string[] = [];
    const reply = (stdout = "") => ({ status: 0, stdout, stderr: "" });
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
    const counts = () => signals.map((s) => process.listenerCount(s));
    const before = counts();
    let during: number[] = [];
    fakeDocker.run = (args) => {
      calls.push(args);
      const [command, id, third] = args;
      if (command === "ps") {
        if (args.includes("volume=app-data"))
          return reply(running || started || (cut && phase === "busy") ? "running" : "exited");
        if (args.includes("name=^/app-previous$"))
          return reply(parked ? `${previous} ${running ? "running" : "exited"}` : "");
        if (!parked) return reply(`${previous} running`);
        const filter = args.find((s) => s.startsWith("label="));
        if (filter && !labels.includes(filter.slice(6))) return reply();
        return reply(labels.length ? `${candidate} ${started ? "running" : "exited"}` : "");
      }
      if (command === "rename" && id === previous) parked = third === "app-previous";
      if (command === "stop" && id === previous) {
        running = false;
        during = counts();
        if (!cut && phase === "parked") throw new Error("cut");
      }
      if (command === "run" && args.includes("--entrypoint")) {
        if (args.at(-1)?.includes("console.log(['there'")) return reply(earlier);
        return reply(phase === "restore failed" ? "" : "restored");
      }
      if (command === "run" && args.includes("-d")) {
        labels = args.filter((_, i) => args[i - 1] === "--label");
        started = true;
        if (!cut) throw new Error("cut");
      }
      if (command === "inspect")
        return reply(
          labels
            .find((s) => s.startsWith("smithable.rollback="))
            ?.slice("smithable.rollback=".length),
        );
      if (command === "rm" && id === previous) return { ...reply(), status: 1 };
      if (command === "stop" && id === candidate) started = false;
      if (command === "rm" && args.includes(candidate)) labels = [];
      if (command === "start" && id === previous) running = true;
      return reply();
    };
    let messages = "";
    const write = (s: string) => {
      messages += s;
    };
    const run = () => deploy(dir, { out: write, err: write }, { target: "docker", port: 1 });
    const health = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: phase === "healthy" ? 200 : 503 }));
    try {
      await expect(run()).rejects.toThrow("cut");
      cut = true;
      if (phase === "other run") labels = labels.filter((s) => !s.startsWith("smithable.deploy="));
      if (phase === "starting") {
        health.mockImplementationOnce(async (_, init) => {
          const signal = init?.signal;
          if (!signal) throw new Error("Missing health deadline");
          return new Promise<Response>((_, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          });
        });
      }
      calls.length = 0;
      if (phase === "healthy") {
        await run();
        expect(calls).toContainEqual(["rm", previous]);
        expect(calls).not.toContainEqual(["start", previous]);
      } else {
        expect(await run()).toBe(1);
        expect(calls.some(([cmd, ...args]) => cmd === "rm" && args.includes(previous))).toBe(false);
        expect(calls.some((args) => args.includes("-d"))).toBe(false);
        if (phase === "other run") {
          expect(
            calls.some(([cmd]) => ["rm", "stop", "start", "rename", "run"].includes(cmd ?? "")),
          ).toBe(false);
        } else if (phase === "busy" || phase === "restore failed") {
          expect(running).toBe(false);
          expect(calls.some(([cmd]) => cmd === "rm")).toBe(false);
        } else {
          expect(calls).toContainEqual(["start", previous]);
          expect(parked).toBe(false);
          expect(messages).toContain("previous version runs again");
        }
        if (phase === "starting") {
          expect(health.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
          const restore = calls.findIndex((a) => a.at(-1)?.includes(earlier.slice(6)));
          expect(restore).toBeGreaterThan(calls.findIndex(([cmd]) => cmd === "stop"));
          expect(restore).toBeLessThan(calls.findIndex(([cmd]) => cmd === "start"));
        }
      }
      if (phase !== "parked") {
        expect(health).toHaveBeenCalled();
        for (const [, init] of health.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal);
      }
      expect(during).toEqual(before.map((n) => n + 1));
      expect(counts()).toEqual(before);
    } finally {
      health.mockRestore();
      fakeDocker.run = undefined;
    }
  },
);
