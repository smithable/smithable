// Studio on a project that cannot be read, because a change was cut off half way through its files,
// with records entered since: the one question whether it goes back, at Studio's own address, before
// anything else of Studio is there. No preview runs and nothing is written until it is answered.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { goBackAtStart } from "./ask.js";
import { SHUTDOWN_SIGNALS } from "./child-shutdown.js";
import { type Io, listening } from "./io.js";
import type { Outcome } from "./op-flags.js";
import { goBack } from "./op-recovery.js";
import { ProjectBusyError } from "./project-mutation.js";
import { closeStudioServer, readJson, studioRequestUrl, TooLarge } from "./studio-http.js";
import { loadSpec } from "./validate.js";

/** What the question is answered with: the project can be read again, Studio was stopped, or its port is taken. */
export type Answered = "open" | "stopped" | "failed";

/** An Io that keeps what is said, for the page, and says it in the terminal too. */
function heard(io: Io) {
  const said: string[] = [];
  const err = (text: string) => {
    said.push(text);
    io.err(text);
  };
  return { io: { ...io, err }, text: () => said.join("").trim() };
}

/**
 * Serves the question until the project can be read. `interrupted` gets what going back said, for
 * Studio's first read. Two tabs may answer: each answer waits its turn, and the later one finds
 * nothing left to put back.
 */
export async function askToOpen(
  dir: string,
  io: Io,
  interrupted: Outcome,
  {
    port,
    host = "127.0.0.1",
    refused,
    page,
  }: {
    port: number;
    host?: string;
    /** Studio's own guard of its requests. */
    refused(req: IncomingMessage, path: string): { status: number; message: string } | undefined;
    /** Studio's page and its files. */
    page(url: URL, res: ServerResponse): void;
  },
): Promise<Answered> {
  let end = (_: Answered) => {};
  const ended = new Promise<Answered>((resolve) => {
    end = resolve;
  });
  const quiet: Io = { ...io, out: () => {}, err: () => {} };
  /** Why the project cannot be read, or undefined when it can. */
  const unread = () => {
    const said = heard(quiet);
    return loadSpec(dir, said.io).ir ? undefined : said.text() || "The project cannot be read.";
  };
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const json = (data: unknown, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    try {
      const url = studioRequestUrl(req.url, json);
      if (!url) return;
      const no = refused(req, url.pathname);
      if (no) return json({ ok: false, output: no.message }, no.status);
      if (url.pathname === "/api/project") {
        // Asked anew each time, in the project's turn: a change that runs in another process is
        // waited for, and the question may have been answered in a terminal.
        const now: Outcome = {};
        const said = heard(quiet);
        await goBackAtStart(dir, said.io, { outcome: now, cutOffApart: true });
        if (now.cutOff)
          return json({ ok: false, output: now.cutOff.question, cutOff: now.cutOff }, 409);
        const why = unread();
        json(
          { ok: false, output: why ? said.text() || why : "Studio is opening." },
          why ? 409 : 503,
        );
        if (now.recovered) interrupted.recovered = now.recovered;
        if (!why) end("open");
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/recover") {
        const { digest } = await readJson(req, req.headers["content-length"]);
        const outcome: Outcome = {};
        const said = heard(io);
        const code = await goBack(dir, said.io, String(digest), outcome);
        const why = code === 0 ? unread() : undefined;
        const ok = code === 0 && !why;
        json({ ok, output: why ?? said.text(), ...outcome });
        if (outcome.recovered) interrupted.recovered = outcome.recovered;
        if (ok) end("open");
        return;
      }
      if (url.pathname === "/mcp" || url.pathname.startsWith("/api/"))
        return json(
          { ok: false, output: "An earlier change was interrupted: Studio asks about it first." },
          409,
        );
      page(url, res);
    } catch (error) {
      if (error instanceof TooLarge) res.setHeader("Connection", "close");
      if (res.headersSent) res.end();
      else
        json(
          { ok: false, output: error instanceof Error ? error.message : String(error) },
          error instanceof TooLarge ? 413 : error instanceof ProjectBusyError ? 409 : 500,
        );
    }
  });
  const fault = await listening(server, port, host);
  if (fault) {
    io.err(fault);
    return "failed";
  }
  const stop = () => end("stopped");
  for (const signal of SHUTDOWN_SIGNALS) process.on(signal, stop);
  io.out(
    `Smithable Studio: http://localhost:${port} asks about the interrupted change before it opens.\n`,
  );
  const answer = await ended;
  for (const signal of SHUTDOWN_SIGNALS) process.off(signal, stop);
  await closeStudioServer(server, new Set());
  if (answer === "open") interrupted.cutOff = undefined;
  return answer;
}
