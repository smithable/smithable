// A Studio stopped while the first app is being made takes the making up again (T4956).
import type { ChildProcess } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import {
  startStudioFixture,
  stopStudioFixture,
  studioPort,
  studioReady,
} from "../../../scripts/studio-test-processes.mjs";
import { DRAFTS, MAKING, RESUMES, readMark, writeMark } from "./making-mark.js";
import { pausedText } from "./paused.js";
import { DESCRIBED } from "./replace.js";

const root = new URL("../../../", import.meta.url).pathname;
const bin = join(root, "packages/cli/dist/bin.js");
const description = "A booking app for my hair salon";
const port = await studioPort();
const fakeVite = `#!/usr/bin/env node
const { createServer } = require("node:http");
const args = process.argv.slice(2);
createServer((req, res) => res.end("ok")).listen(Number(args[args.indexOf("--port") + 1]), "127.0.0.1");
`;

/** A model that is asked and answers only who sends a description's form. */
let model: Server;
const senders = {
  starter: "records",
  senders: [{ who: "our new drivers", side: "team" }],
  questions: [],
};
let asked = 0;
/** The model each call named, and whether it was for the draft itself. */
let named: { model: string; draft: boolean }[] = [];
const paused = { reason: "day", until: "2027-01-02T00:00:00Z" } as const;
let pauseModel = false;
let dir = "";
let studio: ChildProcess | undefined;

async function until(check: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((done) => setTimeout(done, 100));
  }
}

const call = (path: string, init?: RequestInit) =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    ...init,
    headers: { "x-smithable": "1", "content-type": "application/json" },
    signal: AbortSignal.timeout(5000),
  });
const project = async () =>
  (await (await call("/api/project")).json()) as {
    making?: { stage: string; description: string; instead?: string };
    described?: string;
  };

async function start(replaceable = false, env: Record<string, string> = {}) {
  studio = startStudioFixture(
    [bin, "studio", dir, "--port", String(port), ...(replaceable ? ["--replaceable"] : [])],
    {
      env: {
        ...process.env,
        SMITHABLE_MODEL: "stand-in",
        SMITHABLE_MODEL_URL: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`,
        SMITHABLE_NO_PICTURES: "1",
        ...env,
      },
    },
  );
  await studioReady(studio, () =>
    call("/api/project").then(
      (answer) => answer.ok,
      () => false,
    ),
  );
}

// As a container stops: asked first, then killed with everything it started. A draft in flight
// keeps the process running until then.
async function stop() {
  const stopped = studio as ChildProcess;
  const gone = new Promise((done) => stopped.once("exit", done));
  stopped.kill("SIGTERM");
  await new Promise((done) => setTimeout(done, 1000));
  if (stopped.pid)
    try {
      process.kill(-stopped.pid, "SIGKILL");
    } catch {
      // Already gone, with all it started.
    }
  await gone;
  studio = undefined;
}

beforeAll(async () => {
  model = createServer(async (req, res) => {
    asked++;
    let body = "";
    for await (const part of req) body += part;
    named.push({
      model: (JSON.parse(body) as { model: string }).model,
      draft: body.includes("You design the first version of a web app"),
    });
    // Only the questions about a description that names a form ask for the senders.
    if (pauseModel) {
      res.writeHead(402, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { type: "paused", ...paused } }));
      return;
    }
    if (!body.includes("senders")) return;
    const message = { role: "assistant", content: JSON.stringify(senders) };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message, finish_reason: "stop" }] }));
  });
  await new Promise<void>((done) => model.listen(0, "127.0.0.1", done));
  dir = realpathSync(mkdtempSync(join(tmpdir(), "studio-resume-")));
  for (const name of ["smithable.yml", "smithable.auth.yml"])
    cpSync(join(root, "examples/records", name), join(dir, name));
  writeFileSync(join(dir, "package.json"), '{ "name": "resume", "type": "module" }\n');
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules/.bin/vite"), fakeVite);
  chmodSync(join(dir, "node_modules/.bin/vite"), 0o755);
});

afterAll(async () => {
  try {
    if (dir) await stopStudioFixture(studio, dir);
  } finally {
    model.closeAllConnections();
    model.close();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);

test("cut off twice, the draft is not tried again and the words are not lost", async () => {
  await start(true);
  const taken = await call("/api/project/replace", {
    method: "POST",
    body: JSON.stringify({ describe: description, wait: false }),
  });
  expect(taken.status).toBe(202);
  // The draft is counted before the model is asked.
  await until(() => asked > 0);
  expect(readMark(dir)).toEqual({ to: { describe: description }, drafts: 1, resumes: 0 });
  await stop();
  // A normal stop leaves the mark: nothing took the app's place.
  expect(readMark(dir)?.drafts).toBe(1);

  let before = asked;
  await start(true);
  expect((await project()).making).toMatchObject({ description, stage: "drafting" });
  await until(() => asked > before);
  expect(readMark(dir)?.drafts).toBe(DRAFTS);
  await stop();

  before = asked;
  await start(true);
  // The starter's build fails here too (this project has no packages), so the words are kept.
  await until(() => !existsSync(join(dir, MAKING)));
  expect(asked).toBe(before);
  expect(readFileSync(join(dir, DESCRIBED), "utf8")).toBe(description);
  expect((await project()).described).toBe(description);
  await stop();
}, 180_000);

test("a Studio not started as replaceable drops a local mark and keeps its words", async () => {
  writeMark(dir, { describe: description }, 0, 0);
  const before = asked;
  await start();
  expect((await project()).making).toBeUndefined();
  expect(readMark(dir)).toBeUndefined();
  expect((await project()).described).toBe(description);
  expect(asked).toBe(before);
  await stop();
}, 90_000);

test("a mark that cannot be read holds the project, replacements too", async () => {
  mkdirSync(join(dir, MAKING), { recursive: true });
  await start(true);
  const refused = await call("/api/project/replace", {
    method: "POST",
    body: JSON.stringify({ describe: description, wait: false }),
  });
  expect(refused.status).toBe(409);
  await stop();
  rmSync(join(dir, MAKING), { recursive: true });
}, 90_000);

test("what the questions step read of a form's senders goes with the draft", async () => {
  await start(true);
  const describe = "Visitors read our news and our new drivers can fill in the feedback form";
  await call("/api/project/replace", {
    method: "POST",
    body: JSON.stringify({ describe, wait: false, ask: true }),
  });
  await until(async () => {
    const { making } = await project();
    if (making?.stage === "asking")
      await call("/api/making/answer", { method: "POST", body: JSON.stringify({ answers: [] }) });
    return readMark(dir)?.drafts === 1;
  });
  expect(readMark(dir)?.to).toMatchObject({ teamSendsForm: true });
  await stop();
  rmSync(join(dir, MAKING), { force: true });
}, 90_000);

test("a waiting workspace's draft is made by the drafting model, its questions by the small one (T7316)", async () => {
  named = [];
  await start(true, { SMITHABLE_DESCRIBE_MODEL: "larger", SMITHABLE_DESCRIBE_PRICE: "3/9" });
  const describe = "Visitors read our news and our new drivers can fill in the feedback form";
  await call("/api/project/replace", {
    method: "POST",
    body: JSON.stringify({ describe, wait: false, ask: true }),
  });
  await until(async () => {
    const { making } = await project();
    if (making?.stage === "asking")
      await call("/api/making/answer", { method: "POST", body: JSON.stringify({ answers: [] }) });
    return named.some((n) => n.draft);
  });
  await stop();
  rmSync(join(dir, MAKING), { force: true });
  expect(named.filter((n) => n.draft).map((n) => n.model)).toEqual(["larger"]);
  expect(named.filter((n) => !n.draft).map((n) => n.model)).toEqual(["stand-in"]);
}, 90_000);

test("a pause in Studio's questions goes straight to the starter", async () => {
  const describe = "Visitors read our news and our new drivers can fill in the feedback form";
  const before = asked;
  pauseModel = true;
  try {
    await start(true);
    const taken = await call("/api/project/replace", {
      method: "POST",
      body: JSON.stringify({ describe, wait: false, ask: true }),
    });
    expect(taken.status).toBe(202);
    await until(async () => (await project()).making?.stage === "failed");
    // This fixture has no app build packages. The building message shows the starter was tried.
    expect((await project()).making?.instead).toContain(
      `${pausedText(paused, { firstBuild: true })} The `,
    );
    expect((await project()).making?.instead).toMatch(/ starter is made instead\.$/);
    expect((await project()).described).toBe(describe);
    expect(asked - before).toBe(1);
  } finally {
    pauseModel = false;
    if (studio) await stop();
  }
}, 90_000);

test("a mark that names a folder to copy is not one", () => {
  const planted = realpathSync(mkdtempSync(join(tmpdir(), "planted-mark-")));
  mkdirSync(join(planted, "data/.smithable"), { recursive: true });
  writeFileSync(join(planted, MAKING), JSON.stringify({ to: { from: "/etc" }, drafts: 0 }));
  expect(readMark(planted)).toBeUndefined();
  writeFileSync(
    join(planted, MAKING),
    JSON.stringify({ to: { describe: "x", from: "/etc", website: {} }, drafts: 0 }),
  );
  expect(readMark(planted)?.to).toEqual({ describe: "x" });
  // A count that is none is used up.
  writeFileSync(join(planted, MAKING), JSON.stringify({ to: { describe: "x" }, drafts: -9 }));
  expect(readMark(planted)).toMatchObject({ drafts: DRAFTS, resumes: RESUMES });
  rmSync(planted, { recursive: true, force: true });
});
