// Opt-in error reports: what failed (the operation, its arguments, the error, the last log
// lines) and the spec files, shown in full before anything leaves, never the data, uploads or
// custom code. Hosted, the service collects them (SMITHABLE_REPORT_URL); self-hosted, they open
// a prefilled GitHub issue. Each is sent by hand; "never" is remembered for the person.
// Apart from them, a hosted workspace sends every failure's record without the person's
// content (SMITHABLE_FAILURE_URL, studio-v3.md §6): the version, the operation's name, the
// error's class, message and stack, and the trace id; never the arguments, files or records.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Io } from "./io.js";
import { SPEC_FILES } from "./managed.js";
import { readTreeOrNone } from "./secrets.js";
import { writeTreeFile } from "./tree-files.js";
import { VERSION } from "./version.js";

const FAILURE = join("data", ".smithable", "last-failure.json");
const ISSUES = "https://github.com/smithable/smithable/issues/new";

export interface Report {
  smithable: string;
  node: string;
  platform: string;
  at: string;
  operation: string;
  args: Record<string, unknown>;
  error: string;
  /** The trace id of the request that failed, when one came with it (the hosted front door). */
  trace?: string;
  log: string[];
  files: Record<string, string>;
}

export interface Failure {
  at: string;
  operation: string;
  args: Record<string, unknown>;
  error: string;
  trace?: string;
}

const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-[0-9a-f]{16}-[0-9a-f]{2}$/;

/**
 * The trace id in a request's W3C traceparent header, which the hosted service's front door sends
 * on every request: with it in a report, the service finds the request in its logs.
 */
export function traceIdOf(header: string | string[] | undefined): string | undefined {
  const value = Array.isArray(header) ? header[0] : header;
  return value ? TRACEPARENT.exec(value.trim())?.[1] : undefined;
}

/**
 * Remembers what just failed, for a report. An import's problems are about its file (and quote
 * its values): they are not kept. Nor is anything written where the project no longer is: its
 * folder was moved meanwhile, and what is there is at most a shell its dev server made again.
 */
export function recordFailure(
  dir: string,
  operation: string,
  args: Record<string, unknown>,
  output: string,
  trace?: string,
): void {
  if (operation === "importRecords") return;
  const failure: Failure = {
    at: new Date().toISOString(),
    operation,
    args: redactArgs(args),
    error: output.trim().split("\n").slice(-40).join("\n"),
    ...(trace ? { trace } : {}),
  };
  if (existsSync(join(dir, "smithable.yml")))
    writeTreeFile(join(dir, FAILURE), `${JSON.stringify(failure, null, 2)}\n`);
  void sendFailure(failure);
}

/**
 * The failure's record without content, as the service takes it (cloud #234): its name, the
 * error's class, the message (the service takes quoted values out) and the stack lines (it keeps
 * Smithable's own frames). Nothing when not hosted; a refused or failed send is let go.
 */
export async function sendFailure(failure: Failure): Promise<boolean> {
  const target = process.env.SMITHABLE_FAILURE_URL;
  if (!target) return false;
  const lines = failure.error.split("\n");
  const stack = lines.filter((l) => /^\s+at /.test(l));
  const message =
    lines
      .filter((l) => l.trim() && !/^\s+at /.test(l))
      .at(-1)
      ?.trim() ?? "";
  const record = {
    version: VERSION.replace(/[^0-9A-Za-z.+-]/g, "").slice(0, 40),
    operation: /^[A-Za-z][A-Za-z0-9_.:-]{0,79}$/.test(failure.operation)
      ? failure.operation
      : "unknown",
    errorClass: /\b([A-Z][A-Za-z0-9_$]*Error)\b/.exec(failure.error)?.[1] ?? "OperationFailed",
    message: message.slice(0, 500),
    stack: stack.join("\n").slice(0, 4000),
    ...(failure.trace ? { traceId: failure.trace } : {}),
  };
  try {
    const response = await fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable-failure": "1" },
      body: JSON.stringify(record),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** People's addresses are theirs, not the app's: left out of everything a report carries. */
// The part before @ is at most 64 characters, as in an address: unbounded, the pattern rescanned
// the rest of a long run from every place in it (a 1 MiB word took minutes, T1123).
const EMAIL = /[\w.+-]{1,64}@[\w-]+(\.[\w-]+)+/g;
export const redact = (text: string) => text.replace(EMAIL, "(an email address)");

/** Arguments as a report shows them: a whole file's text is only its size, addresses left out. */
function redactArgs(args: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(args).map(([key, value]) =>
      typeof value === "string"
        ? [
            key,
            value.length > 2000 ? `(${value.split("\n").length} lines left out)` : redact(value),
          ]
        : [key, value],
    ),
  );
}

/** The report for the last failure, or undefined when nothing has failed. */
export function buildReport(dir: string, log: string[] = []): Report | undefined {
  const raw = readTreeOrNone(join(dir, FAILURE));
  if (!raw) return undefined;
  const failure = JSON.parse(raw.toString("utf8")) as Failure;
  // Addresses are people's, not the app's: left out of every file (the admins' in the auth
  // file, a sender's in the spec or the texts), the error, the log and the arguments.
  const files = specFilesOf(dir);
  return {
    smithable: VERSION,
    node: process.version,
    platform: process.platform,
    ...failure,
    args: redactArgs(failure.args),
    error: redact(failure.error),
    log: log.slice(-50).map(redact),
    files,
  };
}

/** The whole report, as it is shown before it is sent; a GitHub link holds as much of it as fits. */
export function reportText(report: Report): string {
  return JSON.stringify(report, null, 2);
}

/**
 * Sends a report: to the service when hosted, else a GitHub issue link to open (the spec files
 * do not fit in a link; the issue asks for them).
 */
export async function sendReport(report: Report): Promise<Sent> {
  if (!reportsTaken()) throw new Error(NOT_TAKEN);
  const target = process.env.SMITHABLE_REPORT_URL;
  if (target) {
    const response = await fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable-report": "1" },
      body: JSON.stringify(report),
    });
    // The service says what happened in its own words ("Report 12 received", "too many today").
    const message = await response
      .json()
      .then((answer: unknown) => {
        const said = (answer as { message?: unknown } | null)?.message;
        return typeof said === "string" ? said : undefined;
      })
      .catch(() => undefined);
    if (!response.ok)
      throw new Error(message ?? `The report was not accepted (${response.status}).`);
    return { sent: true, message };
  }
  const body = [
    `Smithable ${report.smithable}, Node ${report.node}, ${report.platform}`,
    "",
    `Operation: ${report.operation} ${JSON.stringify(report.args)}`,
    ...(report.trace ? [`Trace: ${report.trace}`] : []),
    "",
    "```",
    report.error,
    "```",
    "",
    "Log:",
    "```",
    report.log.slice(-20).join("\n"),
    "```",
    "",
    `Spec files (please attach if you can): ${Object.keys(report.files).join(", ")}`,
  ].join("\n");
  const title = `${report.operation} failed: ${report.error.split("\n")[0]?.slice(0, 80) ?? ""}`;
  const url = `${ISSUES}?${new URLSearchParams({ title, body: body.slice(0, 6000) })}`;
  return { url };
}

/**
 * Feedback (A 242): the person's own words, and up to three things they chose to add, each shown
 * in full before it leaves: this session's Changes lines, the spec files as a report sends them,
 * and the last failure's report. It goes where a report goes; no "never" for it.
 */
export interface Feedback {
  kind: "feedback";
  smithable: string;
  node: string;
  platform: string;
  at: string;
  comment: string;
  changes?: string[];
  specFiles?: Record<string, string>;
  failure?: Report;
}

/** The spec files as a report sends them: the five files, the themes and the drawings, addresses left out. */
export function specFilesOf(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  // Each as the project's own file: one that is not (a link put in the tree) is left out, and so
  // is one past a megabyte, or past four in all.
  let left = 4 << 20;
  const add = (name: string) => {
    const bytes = readTreeOrNone(join(dir, name), 1 << 20);
    if (!bytes || bytes.length > left) return;
    left -= bytes.length;
    files[name] = redact(bytes.toString("utf8"));
  };
  for (const name of Object.values(SPEC_FILES)) add(name);
  for (const folder of ["themes", "drawings"]) {
    const at = join(dir, folder);
    if (existsSync(at))
      for (const name of readdirSync(at).filter((f) => f.endsWith(".yml")))
        add(`${folder}/${name}`);
  }
  return files;
}

/** Where feedback goes without the service: a mailbox the docs name. */
export const FEEDBACK_MAIL = "hello@smithable.ai";

export type Sent = { sent: true; message?: string } | { url: string };

/**
 * Whether a report has somewhere to go. A hosted service that set no address takes none: what a
 * customer writes there never becomes a public issue (honest-plan.md §5).
 */
export const reportsTaken = (env: NodeJS.ProcessEnv = process.env): boolean =>
  Boolean(env.SMITHABLE_REPORT_URL || !env.SMITHABLE_HOSTED_LEVEL?.trim());

const NOT_TAKEN = "This service takes no reports from here, so nothing was sent.";

/** The spec files as an issue or a mail quotes them. */
export const specLines = (specFiles?: Record<string, string>): string[] =>
  specFiles
    ? [
        "",
        ...Object.entries(specFiles).flatMap(([name, text]) => [
          `${name}:`,
          "```yaml",
          text,
          "```",
        ]),
      ]
    : [];

/**
 * Sends what a person chose to send: to the service when hosted (the report endpoint); else a
 * public GitHub issue to open, or a mail to write, when asked for by mail.
 */
export async function deliver(
  payload: object,
  title: string,
  body: (specFiles?: Record<string, string>, note?: string) => string,
  specFiles: Record<string, string> | undefined,
  via: "issue" | "mail",
): Promise<Sent> {
  if (!reportsTaken()) throw new Error(NOT_TAKEN);
  const target = process.env.SMITHABLE_REPORT_URL;
  if (target) {
    const response = await fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable-report": "1" },
      body: JSON.stringify(payload),
    });
    const message = await response
      .json()
      .then((answer: unknown) => {
        const said = (answer as { message?: unknown } | null)?.message;
        return typeof said === "string" ? said : undefined;
      })
      .catch(() => undefined);
    if (!response.ok)
      throw new Error(message ?? `The feedback was not accepted (${response.status}).`);
    return { sent: true, message };
  }
  // A link has a length limit (GitHub's about 8 KB, mail programs' less): the spec files go first,
  // with a line saying so, and then the end is cut.
  const link = (text: string) =>
    via === "mail"
      ? `mailto:${FEEDBACK_MAIL}?${new URLSearchParams({ subject: title, body: text }).toString().replace(/\+/g, "%20")}`
      : `${ISSUES}?${new URLSearchParams({ title, body: text })}`;
  const limit = via === "mail" ? 1900 : 7500;
  const note = specFiles
    ? "(The spec files did not fit in this link: attach them, or ask for them.)"
    : undefined;
  let url = link(body(specFiles));
  const short = body(undefined, note);
  for (let cut = 1; url.length > limit && cut > 0.05; cut -= 0.1)
    url = link(cut === 1 ? short : `${short.slice(0, Math.floor(short.length * cut))}\n(cut)`);
  return { url };
}

/** Sends feedback where reports go. */
export const sendFeedback = (feedback: Feedback, via: "issue" | "mail" = "issue"): Promise<Sent> =>
  deliver(
    feedback,
    `Feedback: ${feedback.comment.split("\n")[0]?.slice(0, 80) ?? ""}`,
    (specFiles, note) =>
      [
        feedback.comment,
        "",
        `Smithable ${feedback.smithable}, Node ${feedback.node}, ${feedback.platform}`,
        ...(feedback.changes?.length
          ? ["", "What I did:", ...feedback.changes.map((c) => `- ${c}`)]
          : []),
        ...(feedback.failure
          ? [
              "",
              `The last failure: ${feedback.failure.operation}`,
              "```",
              feedback.failure.error,
              "```",
            ]
          : []),
        ...(note ? ["", note] : []),
        ...specLines(specFiles),
      ].join("\n"),
    feedback.specFiles,
    via,
  );

/**
 * The last failure as feedback sends it: the spec files go once, and only with their own box, and
 * no log (it grows while the panel is open, and what is sent is what was shown).
 */
export function feedbackFailure(dir: string, log: string[] = []): Report | undefined {
  const report = buildReport(dir, log);
  return report && { ...report, files: {}, log: [] };
}

/** Builds the feedback the person chose to send, from their words and what they ticked. */
export function buildFeedback(
  dir: string,
  comment: string,
  add: { changes?: string[]; specFiles?: boolean; failure?: boolean },
  log: string[] = [],
): Feedback {
  const failure = add.failure ? feedbackFailure(dir, log) : undefined;
  return {
    kind: "feedback",
    smithable: VERSION,
    node: process.version,
    platform: process.platform,
    at: new Date().toISOString(),
    comment: comment.slice(0, 5000),
    ...(add.changes?.length
      ? { changes: add.changes.slice(0, 200).map((c) => redact(c.slice(0, 500))) }
      : {}),
    ...(add.specFiles ? { specFiles: specFilesOf(dir) } : {}),
    ...(failure ? { failure } : {}),
  };
}

const settingsPath = () =>
  join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "smithable", "reports.json");

/**
 * Whether this person asked never to be offered reports. An "always" saved before reports were
 * always shown first reads as asking again.
 */
export function reportChoice(): "never" | undefined {
  try {
    const choice = JSON.parse(readFileSync(settingsPath(), "utf8")).choice;
    return choice === "never" ? choice : undefined;
  } catch {
    return undefined;
  }
}

export function setReportChoice(choice: "never" | "ask"): void {
  mkdirSync(dirname(settingsPath()), { recursive: true });
  writeFileSync(settingsPath(), `${JSON.stringify({ choice })}\n`);
}

/** After a failure: a line on how to see and send its report. */
export function afterFailure(dir: string, io: Io, log: string[] = []): void {
  if (reportChoice() === "never" || !reportsTaken() || !buildReport(dir, log)) return;
  io.err("To report this, run `smithable report`: it shows exactly what it would send first.\n");
}

/**
 * `smithable report [--send] [--never | --ask]`: shows the report of the last failure;
 * --send sends it; --never is remembered, --ask forgets it.
 */
export async function report(
  dir: string,
  io: Io,
  flags: { send?: boolean; never?: boolean; ask?: boolean },
): Promise<number> {
  if (flags.never || flags.ask) {
    setReportChoice(flags.never ? "never" : "ask");
    io.out(
      flags.never ? "Reports will not be offered.\n" : "You will be asked before each report.\n",
    );
    if (!flags.send) return 0;
  }
  const built = buildReport(dir);
  if (!built) {
    io.out("Nothing has failed in this project, so there is nothing to report.\n");
    return 0;
  }
  if (!flags.send) {
    io.out(
      `${reportText(built)}\n\nThis is everything a report sends: no records, uploads or custom code. Send it with \`smithable report --send\`.\n`,
    );
    return 0;
  }
  try {
    const result = await sendReport(built);
    io.out(
      "sent" in result
        ? `${result.message ?? "Sent. Thank you."}\n`
        : `Open this to file it on GitHub:\n${result.url}\n`,
    );
    return 0;
  } catch (error) {
    io.err(`${(error as Error).message}\n`);
    return 1;
  }
}
