// What Studio's server costs the browser and the machine: the built files are kept, and a read of
// the project starts few git processes.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { stopStudioFixture } from "../../../scripts/studio-test-processes.mjs";

const root = new URL("../../../", import.meta.url).pathname;
// Off the gates' port ranges (smithable/CLAUDE.md), and new each run.
const port = 39000 + Math.floor(Math.random() * 500) * 2;
const fakeVite = `#!/usr/bin/env node
const { createServer } = require("node:http");
const { existsSync, writeFileSync } = require("node:fs");
const args = process.argv.slice(2);
const hold = process.env.SMITHABLE_TEST_PREVIEW_HOLD;
createServer((req, res) => {
  if (req.url !== "/__smithable/settled" || !existsSync(hold)) return res.end("ok");
  writeFileSync(hold + ".reached", "");
  const timer = setInterval(() => {
    if (!existsSync(hold)) res.end("ok");
  }, 50);
  res.once("close", () => clearInterval(timer));
}).listen(Number(args[args.indexOf("--port") + 1]), "127.0.0.1");
`;

let work = "";
let dir = "";
let studio: ChildProcess | undefined;
const started = () => readFileSync(join(work, "git.log"), "utf8").split("\n").filter(Boolean);
const get = (path: string) =>
  fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(10_000) });

/** Commits the project as it is, by the real git. */
const commit = (message: string) => {
  execFileSync("git", ["add", "-A"], { cwd: dir });
  execFileSync(
    "git",
    ["-c", "user.name=T", "-c", "user.email=t@t.invalid", "commit", "-qm", message],
    { cwd: dir },
  );
};

beforeAll(async () => {
  work = realpathSync(mkdtempSync(join(tmpdir(), "studio-served-")));
  dir = join(work, "app");
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  for (const name of [
    "smithable.yml",
    "smithable.auth.yml",
    "smithable.ux.yml",
    "smithable.content.yml",
  ])
    cpSync(join(root, "examples/records", name), join(dir, name));
  writeFileSync(join(dir, "node_modules/.bin/vite"), fakeVite);
  chmodSync(join(dir, "node_modules/.bin/vite"), 0o755);
  writeFileSync(join(dir, ".gitignore"), "node_modules\ndata\n");
  writeFileSync(join(dir, "package.json"), '{"name":"studio-served-fixture"}\n');
  execFileSync("git", ["init", "-q"], { cwd: dir });
  commit("smithable: start of history");
  // Every git that Studio starts writes a line, then runs as itself.
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  mkdirSync(join(work, "bin"));
  writeFileSync(join(work, "git.log"), "");
  writeFileSync(
    join(work, "bin/git"),
    `#!/bin/sh\necho "$*" >> '${join(work, "git.log")}'\nexec '${real}' "$@"\n`,
  );
  chmodSync(join(work, "bin/git"), 0o755);
  studio = spawn(
    process.execPath,
    [
      join(root, "packages/cli/dist/bin.js"),
      "studio",
      dir,
      "--port",
      String(port),
      "--replaceable",
    ],
    {
      stdio: "ignore",
      detached: true,
      env: {
        ...process.env,
        PATH: `${join(work, "bin")}${delimiter}${process.env.PATH}`,
        SMITHABLE_TEST_PREVIEW_HOLD: join(work, "hold-preview"),
      },
    },
  );
  const end = Date.now() + 60_000;
  while (
    !(await get("/favicon.svg").then(
      (r) => r.ok,
      () => false,
    ))
  ) {
    if (Date.now() > end) throw new Error("Studio did not start");
    await new Promise((done) => setTimeout(done, 100));
  }
}, 90_000);

afterAll(async () => {
  if (!work) return;
  try {
    await stopStudioFixture(studio, dir);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}, 90_000);

test("the browser keeps the built files and asks for the page each time", async () => {
  const page = await get("/");
  expect(page.headers.get("cache-control")).toBe("no-cache");
  const built = [...(await page.text()).matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(
    ([, path]) => path as string,
  );
  expect(built.length).toBeGreaterThan(0);
  for (const path of built) {
    const file = await get(path);
    expect(file.headers.get("content-type")).not.toMatch(/html/);
    expect(file.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
  }
});

test("a built file of another version gets the page, which is not kept under its name", async () => {
  const gone = await get("/assets/index-00000000.js");
  expect(gone.headers.get("content-type")).toMatch(/html/);
  expect(gone.headers.get("cache-control")).toBe("no-cache");
});

test("a project read waits for a manifest briefly taken away by a change", async () => {
  const manifest = join(dir, "smithable.yml");
  const saved = join(work, "smithable.yml");
  const marker = join(dir, ".git", "smithable-op-in-progress.json");
  renameSync(manifest, saved);
  let response: Promise<Response>;
  try {
    const missing = await get("/api/project");
    expect(missing.status).toBe(409);
    expect(await missing.json()).toMatchObject({
      output: expect.stringContaining("The project is no longer at"),
    });
    writeFileSync(marker, "{}");
    const before = started().length;
    let answered = false;
    response = get("/api/project").then((result) => {
      answered = true;
      return result;
    });
    // Let Studio reach the check for an active change before putting the manifest back.
    await vi.waitFor(() => {
      const checked = started()
        .slice(before)
        .some((args) => args.endsWith("rev-parse --absolute-git-dir"));
      expect(answered || checked).toBe(true);
    });
  } finally {
    renameSync(saved, manifest);
    rmSync(marker, { force: true });
  }
  expect((await response).status).toBe(200);
});

test("a read of the project and the event stream's opening say alike until the pages are told something", async () => {
  const read = async () => ((await (await get("/api/project")).json()) as { at: string }).at;
  const opening = async () => {
    const stream = (await get("/api/events")).body?.getReader();
    let text = "";
    while (!/^event: at\ndata: \S+\n\n/m.test(text)) {
      const part = await stream?.read();
      if (!part || part.done) throw new Error(`no opening in ${text}`);
      text += new TextDecoder().decode(part.value);
    }
    await stream?.cancel();
    return /^event: at\ndata: (\S+)$/m.exec(text)?.[1];
  };
  const before = await read();
  expect(await opening()).toBe(before);
  const told = await fetch(`http://127.0.0.1:${port}/api/waiting`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-smithable": "1" },
    body: JSON.stringify({ add: "A phone field" }),
  });
  expect(told.status).toBe(200);
  const after = await opening();
  expect(after).not.toBe(before);
  expect(await read()).toBe(after);
});

test("an AI policy that cannot be read holds what asks a model, not the project", async () => {
  const file = join(dir, "smithable.context.yml");
  const project = async () => {
    const answer = await get("/api/project");
    expect(answer.status).toBe(200);
    return (await answer.json()) as { name: string; aiUnread?: string; ai: string[]; speech: [] };
  };
  // No text, so that a machine with a model set up asks it nothing here: the model is picked first.
  const phrases = () =>
    fetch(`http://127.0.0.1:${port}/api/docs-phrases`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: JSON.stringify({ text: "" }),
    });
  const sentence = "Cannot apply ai.policy. Check ai.policy and ai.allow in smithable.context.yml.";
  try {
    for (const ai of ["policy: other", "policy: null", "policy: custom, allow: bad"]) {
      writeFileSync(file, `smithableContext: 0.1\nai: { ${ai} }\n`);
      expect(await project()).toMatchObject({ aiUnread: sentence, ai: [], speech: [] });
      const refused = await phrases();
      expect(refused.status).toBe(500);
      expect(await refused.json()).toEqual({ ok: false, output: sentence });
    }
  } finally {
    rmSync(file, { force: true });
  }
  const open = await project();
  expect(open.name).toBeTruthy();
  expect(open.aiUnread).toBeUndefined();
  expect((await phrases()).status).toBe(200);
});

test("one read of the project starts at most 8 git processes, also right after a change", async () => {
  /** What one read starts: Studio's own start and its background work are over once it is quiet. */
  const read = async () => {
    let before = -1;
    while (before !== started().length) {
      before = started().length;
      await new Promise((done) => setTimeout(done, 1000));
    }
    const answer = await get("/api/project");
    expect(answer.status).toBe(200);
    const project = (await answer.json()) as { trace: unknown[]; asMade?: boolean };
    return { project, git: started().slice(before) };
  };
  const few = ({ git }: { git: string[] }) => {
    expect(git.length, git.join("\n")).toBeGreaterThan(0);
    expect(git.length, git.join("\n")).toBeLessThanOrEqual(8);
    expect(git.filter((line) => line.endsWith("rev-parse --show-prefix"))).toHaveLength(1);
    expect(git.filter((line) => line.endsWith("rev-parse HEAD"))).toHaveLength(1);
  };
  const made = await read();
  few(made);
  expect(made.project).toMatchObject({ trace: [], asMade: true });
  // A new commit: what was kept from the last read is read again.
  writeFileSync(join(dir, "note.txt"), "changed\n");
  commit("smithable: Changed a note");
  const changed = await read();
  few(changed);
  expect(changed.project.trace).toHaveLength(1);
  expect(changed.project.asMade).toBeUndefined();
}, 60_000);

test("an open Studio hears about a project commit from another process", async () => {
  const stream = (await get("/api/events")).body?.getReader();
  if (!stream) throw new Error("Studio did not open an event stream");
  try {
    writeFileSync(join(dir, "note.txt"), "changed outside Studio\n");
    commit("smithable: Changed a note from the terminal");
    const revision = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: dir,
      encoding: "utf8",
    }).trim();
    const decoder = new TextDecoder();
    let text = "";
    let change: RegExpExecArray | null = null;
    while (!change) {
      const part = await stream.read();
      if (part.done) throw new Error("Studio closed the stream before reporting the commit");
      text += decoder.decode(part.value, { stream: true });
      change = /^event: changed\ndata: (.+)\n\n/m.exec(text);
    }
    const data = JSON.parse(change[1] ?? "{}") as { change?: string };
    expect(data.change && revision.startsWith(data.change)).toBe(true);
  } finally {
    await stream.cancel().catch(() => {});
  }
}, 12_000);

test("a delayed local replacement and the next external commit each announce their own revision once", async () => {
  const incoming = join(work, "incoming");
  mkdirSync(incoming);
  for (const name of [".gitignore", "package.json", "smithable.yml", "smithable.auth.yml"])
    cpSync(join(dir, name), join(incoming, name));
  const manifest = join(incoming, "smithable.yml");
  writeFileSync(
    manifest,
    readFileSync(manifest, "utf8").replace("Our Collection", "New Collection"),
  );
  const hold = join(work, "hold-preview");
  const stream = (await get("/api/events")).body?.getReader();
  if (!stream) throw new Error("Studio did not open an event stream");
  const changes: (string | undefined)[] = [];
  const read = (async () => {
    const decoder = new TextDecoder();
    let text = "";
    for (let part = await stream.read(); !part.done; part = await stream.read()) {
      text += decoder.decode(part.value, { stream: true });
      const events = text.split("\n\n");
      text = events.pop() ?? "";
      for (const event of events) {
        if (event.startsWith("event: changed\ndata: "))
          changes.push(JSON.parse(event.slice("event: changed\ndata: ".length)).change);
      }
    }
  })();
  void read.catch(() => {});
  try {
    writeFileSync(hold, "");
    const replacing = fetch(`http://127.0.0.1:${port}/api/project/replace`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: JSON.stringify({ from: incoming }),
      signal: AbortSignal.timeout(10_000),
    });
    void replacing.catch(() => {});
    await vi.waitFor(() => expect(existsSync(`${hold}.reached`)).toBe(true), { timeout: 5000 });
    const head = () =>
      execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    const replacement = head();
    // Let the external revision sampler run during the preview's wait.
    await new Promise((done) => setTimeout(done, 3300));
    rmSync(hold);
    const answer = await replacing;
    expect(await answer.json()).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(changes).toContain(replacement), { timeout: 2000 });

    writeFileSync(join(dir, "note.txt"), "another terminal change\n");
    commit("smithable: Changed a note after replacement");
    const external = head();
    await vi.waitFor(() => expect(changes).toContain(external), { timeout: 5000 });
    expect(changes).toEqual([replacement, external]);
  } finally {
    rmSync(hold, { force: true });
    await stream.cancel().catch(() => {});
    await read.catch(() => {});
  }
}, 12_000);

/** The revisions the pages are told of from now on, until `stop`. */
const told = async () => {
  const stream = (await get("/api/events")).body?.getReader();
  if (!stream) throw new Error("Studio did not open an event stream");
  const changes: (string | undefined)[] = [];
  void (async () => {
    const decoder = new TextDecoder();
    let text = "";
    for (let part = await stream.read(); !part.done; part = await stream.read()) {
      text += decoder.decode(part.value, { stream: true });
      const events = text.split("\n\n");
      text = events.pop() ?? "";
      for (const event of events)
        if (event.startsWith("event: changed\ndata: "))
          changes.push(JSON.parse(event.slice("event: changed\ndata: ".length)).change);
    }
  })().catch(() => {});
  return { changes, stop: () => stream.cancel().catch(() => {}) };
};

test("a change made through Studio is told once", async () => {
  const pages = await told();
  try {
    // The fixture as a made app, so an operation can write it: committed from outside Studio.
    execFileSync(
      process.execPath,
      [join(root, "packages/cli/dist/bin.js"), "generate", "--force"],
      {
        cwd: dir,
        stdio: "ignore",
      },
    );
    commit("smithable: Made the app");
    await vi.waitFor(() => expect(pages.changes).not.toEqual([]), { timeout: 60_000 });
    pages.changes.length = 0;
    const answer = await fetch(`http://127.0.0.1:${port}/api/op`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: JSON.stringify({
        name: "addField",
        args: { model: "Item", field: "shelf", type: "text" },
      }),
      signal: AbortSignal.timeout(60_000),
    });
    expect(await answer.json()).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(pages.changes).not.toEqual([]), { timeout: 60_000 });
    // Longer than one look.
    await new Promise((done) => setTimeout(done, 3500));
    expect(pages.changes).toHaveLength(1);
  } finally {
    await pages.stop();
  }
}, 180_000);

test("an open request that changes nothing does not hold back an outside commit", async () => {
  const pages = await told();
  // A request whose body is still on its way: answered only when the body has come.
  const held = httpRequest({
    host: "127.0.0.1",
    port,
    path: "/api/op",
    method: "POST",
    headers: { "content-type": "application/json", "x-smithable": "1" },
  });
  held.on("error", () => {});
  try {
    held.write("{");
    writeFileSync(join(dir, "note.txt"), "committed while a request is open\n");
    commit("smithable: Changed a note during a request");
    await vi.waitFor(() => expect(pages.changes).toHaveLength(1), {
      timeout: 10_000,
      interval: 100,
    });
  } finally {
    held.destroy();
    await pages.stop();
  }
}, 30_000);
