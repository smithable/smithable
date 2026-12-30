// `smithable preview [dir] [--live] [--fast] [--everything] [--for <minutes>] [--port <n>]`: the app's development
// server with its door open to this process alone (a new secret each start, or the one given in
// SMITHABLE_DOOR_SECRET, so a tester that starts it can use the door too), and with --live the
// project's sample users acting in it (docs/design/sample-users.md §4), their moves printed as
// they happen. With a model configured they act from their personas; --fast, or no model, is each
// person's draw from what they did; --everything tries every move's variants and reports what the
// app took that its rules forbid, or refused that they allow (§3a). A run ends after --for
// minutes (an hour unless said), or on Ctrl+C.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { providersFor } from "./ask.js";
import { SHUTDOWN_SIGNALS } from "./child-shutdown.js";
import { prepareDevApp } from "./dev.js";
import { sayAsApp } from "./dev-server.js";
import { answersOnIpv6, devServer, type Io, portTaken } from "./io.js";
import { doorAt, projectPeople } from "./sample-people.js";
import { type FeedLine, sampleRunner } from "./sample-run.js";
import { childOptions } from "./secrets.js";
import { endLeftovers, keepRecord, STARTED_BY } from "./server-record.js";

/** A feed line as the terminal shows it. */
export function feedText(line: FeedLine): string {
  const time = new Date(line.at).toLocaleTimeString("en-GB", { hour12: false });
  const why = line.why ? ` (${line.why})` : "";
  const said =
    line.outcome === "refused"
      ? ` Refused: ${line.message}`
      : line.outcome === "finding"
        ? ` ${line.variant ? "Finding" : "The app failed"}: ${line.message}${line.seed !== undefined ? ` (seed ${line.seed})` : ""}`
        : line.message
          ? ` ${line.message}`
          : "";
  return `${time} ${line.who}: ${line.text}${why}.${said}\n`;
}

/**
 * The door's secret: a new one each start; or, when the starter asks for it with
 * SMITHABLE_DOOR_SECRET (a tester that acts through the door, as sampleusers does), that one, if it
 * is a secret: 32 or more letters, digits, _ or -, as a header can carry it. A DEV_DOOR_SECRET
 * already in the environment is never taken up. Undefined when the one asked for is no secret.
 */
export function doorSecret(env: NodeJS.ProcessEnv): string | undefined {
  const given = env.SMITHABLE_DOOR_SECRET;
  if (given === undefined) return randomBytes(24).toString("hex");
  return /^[A-Za-z0-9_-]{32,}$/.test(given) ? given : undefined;
}

export async function preview(
  dir: string,
  io: Io,
  options: {
    live: boolean;
    fast: boolean;
    everything?: boolean;
    minutes: number;
    port: number;
    yes?: boolean;
  },
): Promise<number> {
  // What a closed terminal or a crash left running has the database, and may have the port.
  await endLeftovers(dir, io.err);
  const code = await prepareDevApp(dir, io, { yes: options.yes === true });
  if (code !== 0) return code;
  const base = `http://localhost:${options.port}`;
  const secret = doorSecret(process.env);
  if (secret === undefined) {
    io.err("SMITHABLE_DOOR_SECRET is not a secret: give 32 or more letters, digits, _ or -.\n");
    return 2;
  }
  if (await answersOnIpv6(options.port)) {
    io.err(portTaken(options.port));
    return 1;
  }
  // Claimed before the server starts: of two previews on one port only one gets further.
  const record = keepRecord(dir, `preview-${options.port}`, options.port, io.err);
  if (record.other !== undefined) {
    io.err(portTaken(options.port));
    return 1;
  }
  // Whether the server ends because this command stops it, or by itself.
  let stopping = false;
  const signalServer = (signal: NodeJS.Signals) => {
    try {
      if (server.pid) process.kill(-server.pid, signal);
    } catch {}
  };
  const drop = () => signalServer("SIGKILL");
  // A stuck server never gets to a request to stop: after a grace it is made to.
  let hard: ReturnType<typeof setTimeout> | undefined;
  const stopServer = () => {
    stopping = true;
    signalServer("SIGTERM");
    hard ??= setTimeout(drop, 5000).unref();
  };
  // The server is in a process group of its own: Ctrl+C or a closed terminal stops it from here,
  // whenever it comes, and so does a crash of this command. Heard from before the server starts:
  // a signal in between would end this command and leave it running.
  process.once("exit", drop);
  let interrupted = () => {};
  // Every one is heard: a closed terminal often says it twice, and one that is not heard would end
  // this command and leave the server. Asked again, the server goes at once.
  const interrupt = () => {
    if (stopping) return drop();
    stopServer();
    interrupted();
  };
  for (const signal of SHUTDOWN_SIGNALS) process.on(signal, interrupt);
  const server = spawn(...devServer(dir, options.port), {
    cwd: dir,
    ...childOptions({
      ...process.env,
      DEV_DOOR_SECRET: secret,
      BETTER_AUTH_URL: base,
      ...STARTED_BY,
      // Its lines pass through here, in the colours they would have had on the terminal itself.
      ...(process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: "1" } : {}),
    }),
    // With sample users acting, the server's own lines (a line per request) would bury theirs.
    stdio: ["ignore", options.live ? "ignore" : "pipe", "inherit"],
    detached: true,
  });
  void sayAsApp(server.stdout, io.out);
  record.server(server.pid);
  const exited = new Promise<number>((resolve) =>
    // No status: a signal ended it, which is well only when the signal was ours.
    server.on("exit", (status) => resolve(status ?? (stopping ? 0 : 1))),
  );
  void exited.then(() => {
    // What it started and left behind goes with it: it may still have the port.
    drop();
    for (const signal of SHUTDOWN_SIGNALS) process.removeListener(signal, interrupt);
    process.removeListener("exit", drop);
    clearTimeout(hard);
    record.end();
  });
  let gone = false;
  void exited.then(() => {
    gone = true;
  });
  let up = false;
  for (let i = 0; i < 240 && !gone && !up; i++) {
    up = await fetch(`${base}/health`).then(
      (r) => r.ok,
      () => false,
    );
    if (!up) await new Promise((r) => setTimeout(r, 500));
  }
  if (!up) {
    io.err(
      gone
        ? `The app did not start (is port ${options.port} taken?).\n`
        : "The app did not answer.\n",
    );
    stopServer();
    return 1;
  }
  io.out(`\nThe app is at ${base}.\n`);
  if (!options.live) return exited;
  let printed = 0;
  let ended = false;
  let finish = () => {};
  const runner = sampleRunner({
    door: doorAt(base, secret),
    load: projectPeople(dir),
    providers: () => (options.fast || options.everything ? [] : providersFor(process.env, dir)),
    changed: (state) => {
      // Only the lines not printed yet (the feed keeps its last two hundred).
      for (const line of state.feed) if (line.n >= printed) io.out(feedText(line));
      printed = (state.feed.at(-1)?.n ?? printed - 1) + 1;
      // A run that stopped by itself (a cap) ends the command.
      if (!state.running && state.stopped && !ended) {
        ended = true;
        io.err(`${state.stopped}\n`);
        finish();
      }
    },
  });
  const started = runner.state();
  if (!started.people.length) {
    io.err(
      'No sample users: add some with `smithable op addSampleUser "Maja Lindqvist" <role>`.\n',
    );
    stopServer();
    return 1;
  }
  io.out(
    `${started.people.map((p) => p.name).join(", ")} ${options.everything ? "try everything in the app (every move with the values its rules allow and forbid)" : `use the app${options.fast ? " (fast, no model)" : ""}`}, for ${options.minutes} minutes. Ctrl+C stops.\n`,
  );
  runner.start(options.fast, options.everything ? "everything" : "sensible");
  // Nobody uses Studio here: the run lasts as long as it was asked to.
  const keep = setInterval(() => runner.touch(), 60_000);
  // It ends with the server too: without one the sample users have no app to use.
  const first = await new Promise<boolean>((resolve) => {
    const end = setTimeout(() => resolve(false), options.minutes * 60_000);
    finish = interrupted = () => {
      clearTimeout(end);
      resolve(false);
    };
    void exited.then(() => {
      clearTimeout(end);
      resolve(!stopping);
    });
  });
  // The sample users can notice a dead server before its exit is told: a moment for that.
  const alone =
    first ||
    (!stopping &&
      (await Promise.race([
        exited.then(() => !stopping),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1000)),
      ])));
  clearInterval(keep);
  runner.pause();
  const { moves, cost, currency, coverage } = runner.state();
  io.out(`${moves} moves${cost > 0 ? `, ${cost.toFixed(3)} ${currency}` : ""}.\n`);
  // Trying everything: the report (§3a), each finding with its seed.
  if (coverage) {
    io.out(
      `Tried ${coverage.tried} of ${coverage.of} variants: ${coverage.passes} as the rules say, ${coverage.findings} ${coverage.findings === 1 ? "finding" : "findings"}.\n`,
    );
    // From the log, which keeps the whole run (the feed only its last lines).
    for (const e of runner.log().filter((e) => e.outcome === "finding"))
      io.out(`  turn ${e.turn}, ${e.id}: ${e.move ?? "no move"}: ${e.message ?? ""}\n`);
  }
  if (alone) {
    io.err("The app's server stopped, so the run ended early.\n");
    return 1;
  }
  stopServer();
  await exited;
  return 0;
}
