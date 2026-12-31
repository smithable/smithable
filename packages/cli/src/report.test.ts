import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { ensureRepository } from "./git.js";
import { type Outcome, runOperation } from "./op.js";
import { REPEATED_MIGRATIONS } from "./repeated-migrations.js";
import {
  buildFeedback,
  buildReport,
  recordFailure,
  reportChoice,
  sendFailure,
  sendFeedback,
  sendReport,
  setReportChoice,
  specFilesOf,
  traceIdOf,
} from "./report.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { reportRoutes } from "./studio-routes-report.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

let dir: string;
beforeEach(() => {
  dir = tempDir("report-");
  process.env.XDG_CONFIG_HOME = tempDir("report-config-");
  delete process.env.SMITHABLE_REPORT_URL;
  delete process.env.SMITHABLE_FAILURE_URL;
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp: { name: CRM }\n");
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nadmins: [owner@acme.com]\n");
  // What a report never holds: records, uploads, custom code.
  mkdirSync(join(dir, "samples"));
  writeFileSync(join(dir, "samples", "Customer.yml"), "- { name: Secret AB }\n");
  mkdirSync(join(dir, "src", "custom"), { recursive: true });
  writeFileSync(join(dir, "src", "custom", "hook.ts"), "export const secret = 1;\n");
});

test("a report: the failure, the log tail and the spec files; never data, people's addresses or custom code", () => {
  expect(buildReport(dir)).toBeUndefined();
  recordFailure(
    dir,
    "addField",
    { model: "Customer", field: "x", type: "nope" },
    "Unknown type nope.\n",
  );
  const report = buildReport(
    dir,
    Array.from({ length: 80 }, (_, i) => `line ${i}`),
  );
  expect(report?.operation).toBe("addField");
  expect(report?.error).toBe("Unknown type nope.");
  expect(report?.log).toHaveLength(50);
  expect(Object.keys(report?.files ?? {})).toEqual(["smithable.yml", "smithable.auth.yml"]);
  expect(report?.files["smithable.auth.yml"]).toContain("admins: [(an email address)]");
  expect(JSON.stringify(report)).not.toMatch(/Secret AB|secret = 1|owner@acme/);
});

test("a whole file's text is its size; an import's problems are no failure", () => {
  recordFailure(dir, "editSpec", { text: "x\n".repeat(3000) }, "Broken.");
  expect(buildReport(dir)?.args).toEqual({ text: "(3001 lines left out)" });
  recordFailure(dir, "importRecords", { model: "Customer" }, '"lots" is not an amount');
  expect(buildReport(dir)?.operation).toBe("editSpec");
});

test("a failure in a project whose folder has moved writes nothing where it was", () => {
  renameSync(dir, `${dir}-moved`);
  onTestFinished(() => rmSync(`${dir}-moved`, { recursive: true, force: true }));
  recordFailure(dir, "addField", { model: "Customer" }, "Unknown type.");
  expect(existsSync(dir)).toBe(false);
  // The app's dev server makes an empty src/ there again at once.
  mkdirSync(join(dir, "src"), { recursive: true });
  recordFailure(dir, "addField", { model: "Customer" }, "Unknown type.");
  expect(readdirSync(dir)).toEqual(["src"]);
});

test("a change that stops to ask has not failed: it says so as a field, and no failure is kept", async () => {
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: CRM }\nmodels:\n  Customer:\n    fields: { name: string!, notes: text }\npages:\n  customers: { crud: Customer }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn:\n  providers: [email]\ndefaultAccess: shared\nroles:\n  admin: all\n",
  );
  ensureRepository(dir);
  const outcome: Outcome = {};
  const io = captureIo();
  const args = { model: "Customer", field: "notes" };
  expect(await runOperation(dir, io, "removeField", args, { yes: false, outcome })).toBe(1);
  expect(io.stderr).toContain("Run again with --yes");
  expect(outcome.needsConfirm).toBe(true);
  expect(outcome.summary).toContain("notes");
  expect(outcome.summary).not.toContain("Run again");
  expect(buildReport(dir)).toBeUndefined();
});

test("self-hosted, a prefilled GitHub issue; the choice is remembered for the person", async () => {
  recordFailure(dir, "addPage", { page: "x" }, "Regenerating the app failed.");
  const report = buildReport(dir);
  if (!report) throw new Error("no report");
  const sent = await sendReport(report);
  expect("url" in sent && sent.url).toMatch(
    /^https:\/\/github\.com\/smithable\/smithable\/issues\/new\?title=addPage\+failed/,
  );
  expect(reportChoice()).toBeUndefined();
  setReportChoice("never");
  expect(reportChoice()).toBe("never");
  setReportChoice("ask");
  expect(reportChoice()).toBeUndefined();
  // An "always" saved earlier: every report is shown before it is sent, so it asks again.
  setReportChoice("always" as "ask");
  expect(reportChoice()).toBeUndefined();
});

test("hosted, the service's own words: its thanks, or why it refused", async () => {
  recordFailure(dir, "addPage", { page: "x" }, "Regenerating the app failed.");
  const report = buildReport(dir);
  if (!report) throw new Error("no report");
  const { createServer } = await import("node:http");
  let status = 201;
  const server = createServer((_req, res) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        message: status === 201 ? "Report 7 received. Thank you." : "Too many reports today.",
      }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as { port: number };
  process.env.SMITHABLE_REPORT_URL = `http://localhost:${port}/reports/1`;
  try {
    expect(await sendReport(report)).toEqual({
      sent: true,
      message: "Report 7 received. Thank you.",
    });
    status = 429;
    await expect(sendReport(report)).rejects.toThrow("Too many reports today.");
  } finally {
    server.close();
  }
});

test("Studio sends only the report snapshot that matches the displayed preview", async () => {
  const context = { dir, logs: [] } as unknown as StudioContext;
  const request = async (method: "GET" | "POST", body: Record<string, unknown> = {}) => {
    const json = vi.fn<Exchange["json"]>(() => true);
    await reportRoutes(context, {
      req: { method } as Exchange["req"],
      res: {} as Exchange["res"],
      url: new URL("http://localhost/api/report"),
      json,
      body: async () => body,
    });
    const reply = json.mock.calls[0];
    if (!reply) throw new Error("The report route did not respond.");
    return reply as [Record<string, unknown>, number?];
  };
  process.env.SMITHABLE_REPORT_URL = "http://localhost/synthetic-report";
  const dispatch = vi.fn(async () => Response.json({ message: "Received" }));
  vi.stubGlobal("fetch", dispatch);
  try {
    recordFailure(dir, "addPage", { page: "one" }, "First failure.");
    const [first] = await request("GET");
    // Whether it opens on GitHub is said before it is sent: never of a service (T4908).
    expect(first.github).toBe(false);
    vi.stubEnv("SMITHABLE_REPORT_URL", "");
    expect((await request("GET"))[0].github).toBe(true);
    vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
    expect((await request("GET"))[0].github).toBe(false);
    vi.unstubAllEnvs();
    expect(await request("POST", { send: true })).toEqual([
      expect.objectContaining({ ok: false }),
      400,
    ]);
    recordFailure(dir, "addPage", { page: "two" }, "Second failure.");
    expect(await request("POST", { send: true, shown: first.text })).toEqual([
      expect.objectContaining({ ok: false }),
      409,
    ]);
    expect(dispatch).not.toHaveBeenCalled();

    const [second] = await request("GET");
    expect(await request("POST", { send: true, shown: second.text })).toEqual([
      { ok: true, sent: true, message: "Received" },
    ]);
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(
      "http://localhost/synthetic-report",
      expect.objectContaining({ body: JSON.stringify(JSON.parse(second.text as string)) }),
    );

    unlinkSync(join(dir, "data", ".smithable", "last-failure.json"));
    expect(await request("POST", { send: true, shown: second.text })).toEqual([
      expect.objectContaining({ ok: false }),
      409,
    ]);
    expect(await request("POST", { send: false, choice: "never" })).toEqual([{ ok: true }]);
    expect(reportChoice()).toBe("never");
    expect(dispatch).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("a report carries the trace id of the request that failed, from its traceparent", () => {
  expect(traceIdOf("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01")).toBe(
    "4bf92f3577b34da6a3ce929d0e0e4736",
  );
  expect(traceIdOf(undefined)).toBeUndefined();
  expect(traceIdOf("not a traceparent")).toBeUndefined();
  const dir = tempDir("report-trace-");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp: { name: CRM }\n");
  recordFailure(
    dir,
    "addField",
    { model: "Customer" },
    "It failed.",
    "4bf92f3577b34da6a3ce929d0e0e4736",
  );
  expect(buildReport(dir)?.trace).toBe("4bf92f3577b34da6a3ce929d0e0e4736");
  recordFailure(dir, "addField", { model: "Customer" }, "It failed again.");
  expect(buildReport(dir)?.trace).toBeUndefined();
});

test("hosted, a failure's record goes without content: name, class, message, stack, trace; never the arguments", async () => {
  const failure = {
    at: "2026-10-17T12:00:00Z",
    operation: "setPackage",
    args: { name: "secret-package", version: "9.9.9" },
    error:
      'Generating failed.\nTypeError: cannot read "x"\n    at run (/app/node_modules/@smithable/cli/dist/op.js:1:2)',
    trace: "0af7651916cd43dd8448eb211c80319c",
  };
  expect(await sendFailure(failure)).toBe(false);
  const got: { headers: Record<string, unknown>; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      got.push({ headers: req.headers, body });
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  const { port } = server.address() as { port: number };
  process.env.SMITHABLE_FAILURE_URL = `http://localhost:${port}/failures/p1?key=k`;
  try {
    expect(await sendFailure(failure)).toBe(true);
    // The state the service counts by its code (docs/design/doubled-migration.md): no migration's name.
    const error =
      "Migration 0003_add_salary is listed more than once as applied (RepeatedMigrationsError); the change is stopped.\nMigrating the development database failed. Nothing was changed.";
    expect(await sendFailure({ ...failure, error })).toBe(true);
  } finally {
    server.close();
  }
  expect(JSON.parse(got[1]?.body ?? "{}")).toMatchObject({
    errorClass: REPEATED_MIGRATIONS,
    message: "Migrating the development database failed. Nothing was changed.",
  });
  expect(got[1]?.body).not.toContain("salary");
  expect(got[0]?.headers["x-smithable-failure"]).toBe("1");
  const record = JSON.parse(got[0]?.body ?? "{}");
  expect(record).toMatchObject({
    operation: "setPackage",
    errorClass: "TypeError",
    message: 'TypeError: cannot read "x"',
    stack: "    at run (/app/node_modules/@smithable/cli/dist/op.js:1:2)",
    traceId: "0af7651916cd43dd8448eb211c80319c",
  });
  expect(got[0]?.body).not.toContain("secret-package");
});

test("addresses are left out of every file, the error, the log and the arguments", () => {
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\noutgoing:\n  notify: { mail: ops@acme.example }\n",
  );
  recordFailure(
    dir,
    "setText",
    { path: ["a"], text: "Write to help@acme.example" },
    "Mail to ceo@acme.example failed.\n",
  );
  const report = buildReport(dir, ["sent to boss@acme.example"]);
  expect(report?.files["smithable.yml"]).toContain("mail: (an email address)");
  expect(report?.error).toBe("Mail to (an email address) failed.");
  expect(report?.log).toEqual(["sent to (an email address)"]);
  expect(report?.args.text).toBe("Write to (an email address)");
  expect(JSON.stringify(report)).not.toMatch(/acme\.example/);
});

test("a long word is not read again from every place in it, and every address goes (T1123)", () => {
  // Each file is read up to a megabyte: two words of 400 KiB.
  const word = "x".repeat(400 * 1024);
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1\napp: { name: Shop }\n# ${word}\n# ${word}.a@acme.example and ops@acme.example\n# a@b.co+ops@acme.example\n`,
  );
  const started = performance.now();
  const files = specFilesOf(dir);
  // Unbounded, this took minutes; the bound leaves room for a loaded machine.
  expect(performance.now() - started).toBeLessThan(10_000);
  expect(files["smithable.yml"]).toContain("(an email address) and (an email address)");
  expect(JSON.stringify(files)).not.toMatch(/acme\.example/);
});

test("feedback: the person's words, and only what they ticked; an issue or a mail without the service", async () => {
  const bare = buildFeedback(dir, "The list is slow\nwith many rows", {});
  expect(bare).toMatchObject({ kind: "feedback", comment: "The list is slow\nwith many rows" });
  expect(bare.changes).toBeUndefined();
  expect(bare.specFiles).toBeUndefined();
  expect(bare.failure).toBeUndefined();
  const full = buildFeedback(dir, "x".repeat(6000), {
    changes: ["Added a field to Customer", "Asked owner@acme.com"],
    specFiles: true,
    failure: true,
  });
  expect(full.comment).toHaveLength(5000);
  expect(full.changes?.[1]).not.toContain("owner@acme.com");
  expect(Object.keys(full.specFiles ?? {})).toEqual(["smithable.yml", "smithable.auth.yml"]);
  expect(JSON.stringify(full.specFiles)).not.toContain("owner@acme.com");
  expect(full.failure).toBeUndefined(); // no failure recorded
  recordFailure(dir, "addField", { model: "Customer" }, "Unknown type.\n");
  const failed = buildFeedback(dir, "It failed", { failure: true });
  expect(failed.failure?.error).toBe("Unknown type.");
  expect(failed.failure?.files).toEqual({}); // the spec files only with their own box
  const withChanges = buildFeedback(dir, "The list is slow", { changes: ["Added a field"] });
  const issue = await sendFeedback(withChanges);
  expect("url" in issue && new URL(issue.url).searchParams.get("title")).toBe(
    "Feedback: The list is slow",
  );
  expect("url" in issue && new URL(issue.url).searchParams.get("body")).toContain(
    "What I did:\n- Added a field",
  );
  // Spec files that do not fit in a link stay out, with a line saying so.
  const big = buildFeedback(dir, "Big", { specFiles: true });
  big.specFiles = { "smithable.yml": "models: {}\n".repeat(2000) };
  const bigIssue = await sendFeedback(big);
  expect("url" in bigIssue && bigIssue.url.length).toBeLessThanOrEqual(7500);
  expect("url" in bigIssue && new URL(bigIssue.url).searchParams.get("body")).toContain(
    "did not fit in this link",
  );
  const mail = await sendFeedback(withChanges, "mail");
  expect("url" in mail && mail.url).toMatch(
    /^mailto:hello@smithable\.ai\?subject=Feedback%3A%20The%20list/,
  );
});

test("feedback goes to the service when hosted, as kind feedback", async () => {
  let got: unknown;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
    });
    req.on("end", () => {
      got = JSON.parse(body);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ message: "Thank you." }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address() as { port: number };
    process.env.SMITHABLE_REPORT_URL = `http://127.0.0.1:${port}/reports/p1`;
    expect(await sendFeedback(buildFeedback(dir, "Nice", {}))).toEqual({
      sent: true,
      message: "Thank you.",
    });
    expect(got).toMatchObject({ kind: "feedback", comment: "Nice" });
  } finally {
    server.close();
  }
});
