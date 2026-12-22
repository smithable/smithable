// The Studio the browser scripts drive: started on a fixture project, prepared through /api/op
// and stopped with its whole process group. The scripts' own checks stay in each script.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const repo = resolve(import.meta.dirname, "..");
const cli = join(repo, "packages/cli/dist/bin.js");
const WRITES = { "content-type": "application/json", "x-smithable": "1" };

/** The caller's environment without keys, mail or Smithable settings, configured under root. */
export function studioEnv(root) {
  const env = { ...process.env };
  for (const key of Object.keys(env))
    if (
      /^(SMITHABLE_|ANTHROPIC_|OPENAI_|GOOGLE_|GEMINI_|MISTRAL_|AZURE_|AWS_|SMTP_|MAIL_)/.test(key)
    )
      delete env[key];
  env.XDG_CONFIG_HOME = join(root, "config");
  return env;
}

/**
 * `smithable studio` on dir in a process group of its own, ready once it serves the project and
 * the preview answers. Returns { server, base, project, log }, log being the end of its output.
 * A Studio that does not start within two minutes is stopped and the error carries its log.
 */
export async function startStudio({ dir, port, env }) {
  const server = spawn(process.execPath, [cli, "studio", dir, "--port", String(port)], {
    cwd: repo,
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  for (const stream of [server.stdout, server.stderr])
    stream.on("data", (chunk) => {
      log = (log + chunk).slice(-30000);
    });
  const studio = {
    server,
    base: `http://localhost:${port}`,
    project: undefined,
    get log() {
      return log;
    },
  };
  const until = Date.now() + 120000;
  while (true) {
    try {
      const response = await fetch(`${studio.base}/api/project`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.ok) {
        const project = await response.json();
        const answers = await fetch(`${studio.base}/api/preview/answers`, {
          signal: AbortSignal.timeout(5000),
        });
        if ((await answers.json()).ok) {
          studio.project = project;
          return studio;
        }
      }
    } catch {}
    if (server.exitCode !== null || Date.now() > until) {
      await stop(studio);
      throw Error(`Studio did not start: ${log}`);
    }
    await delay(200);
  }
}

/**
 * A write to Studio from Node, always on a connection of its own. Studio closes a connection idle
 * for five seconds; a client that keeps its connections (Playwright's page.request and route.fetch,
 * Node's fetch) can send on one just closed and gets ECONNRESET, and a write is never sent twice on
 * a guess. Answers as fetch does, with a Response; no whole answer in five minutes (the limit
 * Node's fetch has for the headers) is an error. Headers given replace the usual ones.
 */
export function write(url, { method = "POST", headers = WRITES, body = "", limit = 300_000 } = {}) {
  return new Promise((resolve, reject) => {
    const sent = httpRequest(
      url,
      {
        method,
        agent: false,
        signal: AbortSignal.timeout(limit),
        headers: { ...headers, "content-length": Buffer.byteLength(body) },
      },
      (answer) => {
        const chunks = [];
        answer.on("data", (chunk) => chunks.push(chunk));
        answer.on("error", reject);
        answer.on("end", () => {
          const { statusCode: status } = answer;
          const empty = [204, 205, 304].includes(status); // a Response of these takes no body
          const kept = new Headers();
          for (const [name, values] of Object.entries(answer.headersDistinct))
            for (const value of values) kept.append(name, value);
          resolve(new Response(empty ? null : Buffer.concat(chunks), { status, headers: kept }));
        });
      },
    );
    sent.on("error", reject);
    sent.end(body);
  });
}

/** A page's own write, sent on as route.fetch would (its method and headers), through write. */
export async function passOn(request, body = request.postDataBuffer() ?? "") {
  const headers = await request.allHeaders();
  // The answer is read here, not by the browser: not compressed.
  delete headers["accept-encoding"];
  return write(request.url(), { method: request.method(), headers, body });
}

/** One operation through Studio's /api/op, as Studio's own client sends it; a refusal fails. */
export async function op(base, name, args) {
  const response = await write(`${base}/api/op`, { body: JSON.stringify({ name, args }) });
  const result = await response.json();
  assert.ok(result.ok, result.output);
  return result;
}

/** Every page load counts the project's guide, presentation and first questions as seen. */
export function seenPage(page, name) {
  return page.addInitScript((name) => {
    for (const key of ["guideDone", "presented", "zoneAsked", "ownerAsked", "firmAsked"])
      localStorage.setItem(`${key}:${name}`, "1");
  }, name);
}

/** Studio's process group: SIGTERM, up to 5 s for Studio to exit, then SIGKILL. */
export async function stop(studio) {
  const server = studio?.server;
  if (!server?.pid) return;
  const exited = new Promise((resolve) => server.once("exit", resolve));
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {}
  if (server.exitCode === null) {
    let timer;
    await Promise.race([exited, new Promise((resolve) => (timer = setTimeout(resolve, 5000)))]);
    clearTimeout(timer);
  }
  try {
    process.kill(-server.pid, "SIGKILL");
  } catch {}
}
