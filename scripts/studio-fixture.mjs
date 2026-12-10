// The Studio the browser scripts drive: started on a fixture project, prepared through /api/op
// and stopped with its whole process group. The scripts' own checks stay in each script.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const repo = resolve(import.meta.dirname, "..");
const cli = join(repo, "packages/cli/dist/bin.js");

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

/** One operation through Studio's /api/op, as Studio's own client sends it; a refusal fails. */
export async function op(base, name, args) {
  const response = await fetch(`${base}/api/op`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-smithable": "1" },
    body: JSON.stringify({ name, args }),
  });
  const result = await response.json();
  assert.ok(result.ok, result.output);
  return result;
}

/** Every page load counts the project's guide, presentation and first questions as seen. */
export function seenPage(page, name) {
  return page.addInitScript((name) => {
    for (const key of ["guideDone", "presented", "zoneAsked", "ownerAsked"])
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
