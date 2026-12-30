import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STARTER_TEXTS } from "@smithable/ai";
import { findOperation, parseOperationArgs, unverified } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { administered } from "./new.js";
import * as operations from "./op.js";
import { forgetProjectUserForTests } from "./secrets.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { VERSION } from "./version.js";

/** A folder with a spec file: enough of a project for a command to start. */
function specOnly(): string {
  const dir = tempDir("smithable-spec-only-");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
  return dir;
}

test("--version prints the Smithable and spec versions", async () => {
  const io = captureIo();
  expect(await run(["--version"], io)).toBe(0);
  // The version is whatever is stamped (scripts/set-version.mjs runs before the publish workflow's tests).
  expect(io.stdout).toBe(`smithable ${VERSION} (spec 0.1)\n`);
});

test("given a project uid, a process without exactly the three capabilities does not run", async () => {
  // A test process holds no capability (or, as root, all of them): either way not the three.
  process.env.SMITHABLE_PROJECT_UID = "1000";
  process.env.SMITHABLE_PROJECT_GID = "1000";
  forgetProjectUserForTests();
  try {
    const io = captureIo();
    expect(await run(["--version"], io)).toBe(1);
    expect(io.stderr).toContain("must hold exactly KILL, SETGID and SETUID");
    expect(io.stdout).toBe("");
  } finally {
    delete process.env.SMITHABLE_PROJECT_UID;
    delete process.env.SMITHABLE_PROJECT_GID;
    forgetProjectUserForTests();
  }
});

test("no arguments prints help", async () => {
  const io = captureIo();
  expect(await run([], io)).toBe(0);
  expect(io.stdout).toContain("Usage: smithable");
});

test("unknown commands and options fail with exit code 2", async () => {
  const io = captureIo();
  expect(await run(["frobnicate"], io)).toBe(2);
  expect(io.stderr).toContain("Unknown command: frobnicate");
  expect(await run(["--nope"], captureIo())).toBe(2);
});

test("clarify on a starter's own description, or a small edit of it, asks nothing and calls no model", async () => {
  const own = STARTER_TEXTS.crm?.text ?? "";
  const io = captureIo();
  expect(await run(["clarify", "--json", own], io)).toBe(0);
  expect(JSON.parse(io.stdout)).toEqual({ starter: "crm", questions: [] });
  const edited = captureIo();
  expect(
    await run(
      ["clarify", "--json", own.replace("and their orders", "their orders and suppliers")],
      edited,
    ),
  ).toBe(0);
  expect(JSON.parse(edited.stdout)).toEqual({ starter: "crm", questions: [] });
});

test("starters lists every starter with the description that makes it, as JSON for programs", async () => {
  const io = captureIo();
  expect(await run(["starters", "--json"], io)).toBe(0);
  const listed = JSON.parse(io.stdout) as { name: string; description: string }[];
  expect(listed.map((s) => s.name)).toEqual(Object.keys(STARTER_TEXTS));
  expect(listed.find((s) => s.name === "crm")?.description).toBe(STARTER_TEXTS.crm?.text);
  const plain = captureIo();
  expect(await run(["starters"], plain)).toBe(0);
  expect(plain.stdout).toContain(`crm\n  ${STARTER_TEXTS.crm?.text}\n`);
});

test("new requires a directory and a known starter", async () => {
  const io = captureIo();
  expect(await run(["new"], io)).toBe(2);
  expect(await run(["new", "x", "--starter", "nope"], io)).toBe(2);
  expect(io.stderr).toContain(
    'Unknown starter "nope". Available: api, barbers, booking, builder, business, crm, invoicing, kiosk, marketplace, painter, product, records, restaurant, status, support.',
  );
});

test("website content accepts --no-sample-data", async () => {
  const project = await import("./new.js");
  const create = vi.spyOn(project, "create").mockResolvedValue(0);
  const io = captureIo();
  try {
    const site = "https://example.test";
    expect(await run(["content", "--from", site, "app", "--no-sample-data"], io), io.stderr).toBe(
      0,
    );
    expect(create).toHaveBeenCalledWith(
      "app",
      io,
      undefined,
      expect.objectContaining({ from: site, stopAt: "content", sampleData: false }),
    );
  } finally {
    create.mockRestore();
  }
});

test("new accepts --no-pictures with a full website import", async () => {
  const project = await import("./new.js");
  const create = vi.spyOn(project, "create").mockResolvedValue(0);
  const io = captureIo();
  try {
    const site = "https://example.test";
    const args = [
      "new",
      "app",
      "--from",
      site,
      "--content",
      "full",
      "--no-pictures",
      "--name",
      "Harbour",
    ];
    expect(await run(args, io), io.stderr).toBe(0);
    expect(create).toHaveBeenCalledWith(
      "app",
      io,
      undefined,
      expect.objectContaining({
        from: site,
        contentMode: "full",
        noPictures: true,
        name: "Harbour",
        nameTyped: true,
      }),
    );
  } finally {
    create.mockRestore();
  }
});

test("a command's own help, an operation's help from its schema, and the completion script", async () => {
  const io = captureIo();
  expect(await run(["deploy", "--help"], io)).toBe(0);
  expect(io.stdout).toContain("Usage: smithable deploy [dir]");
  expect(io.stdout).toContain("--target, --port, --url");
  const op = captureIo();
  expect(await run(["op", "addField", "--help"], op)).toBe(0);
  expect(op.stdout).toContain("Usage: smithable op addField <model> <field> <type>");
  expect(op.stdout).toContain("a model's name");
  // An operation with only options lists them.
  const theme = captureIo();
  expect(await run(["op", "setTheme", "--help"], theme)).toBe(0);
  expect(theme.stdout).toContain("Usage: smithable op setTheme [--preset …]");
  expect(theme.stdout).toContain("Options:\n  --preset (text, optional): A built-in theme");
  expect(theme.stdout).toContain(
    "--density (comfortable or standard or compact or none, optional)",
  );
  expect(theme.stdout).not.toContain("Arguments:");
  const shell = captureIo();
  expect(await run(["completion", "bash"], shell)).toBe(0);
  expect(shell.stdout).toContain("complete -F _smithable smithable");
  expect(await run(["completion", "tcsh"], captureIo())).toBe(2);
  expect(await run(["nonsense", "--help"], captureIo())).toBe(2);
});

test("a committed operation names custom files that may need updating in plain output", async () => {
  const verification = unverified("before", { where: "local", engine: VERSION }, "change");
  verification.revision = "after";
  const consequence =
    "src/custom/actions/rename-customer.ts uses what changes and may need updating.";
  verification.consequences.push({ about: "custom-code", says: consequence, undo: "full" });
  const operation = vi
    .spyOn(operations, "op")
    .mockImplementation((_dir, _io, _name, _args, flags) => {
      flags.onResult?.({
        ok: true,
        files: { spec: "" },
        added: [],
        removed: [],
        description: "Renamed a field",
        destructive: false,
        effects: [],
        verification,
      });
      return 0;
    });
  try {
    const io = captureIo();
    const words = ["op", "renameField", "Customer", "phone", "mobile", "--yes"];
    expect(await run([...words, "--dir", specOnly()], io)).toBe(0);
    expect(io.stdout).toContain(`${consequence}\n`);
  } finally {
    operation.mockRestore();
  }
});

test("import hears its options before, between and after the names, and drops none", async () => {
  const importRecords = findOperation("importRecords");
  if (!importRecords) throw new Error("there is no importRecords");
  let heard: unknown;
  const operation = vi.spyOn(operations, "op").mockImplementation((dir, _io, name, words) => {
    heard = { dir, name, args: parseOperationArgs(importRecords, words) };
    return 0;
  });
  const map = ["--map", "Company=name"];
  const shop = specOnly();
  const given = async (...words: string[]) => {
    heard = undefined;
    expect(await run(words, captureIo())).toBe(0);
    return heard;
  };
  try {
    const plain = { model: "Customer", from: "c.csv" };
    const both = {
      dir: shop,
      name: "importRecords",
      args: { ...plain, map: { Company: "name" }, dryRun: true },
    };
    for (const words of [
      ["import", "Customer", "c.csv", "--dry-run", ...map, "--dir", shop],
      ["import", "--dir", shop, "--dry-run", ...map, "Customer", "c.csv"],
      ["import", ...map, "--dry-run", "Customer", `--dir=${shop}`, "c.csv"],
      ["import", "Customer", "--dry-run", "c.csv", ...map, "--dir", shop],
      ["import", "Customer", ...map, "c.csv", "--dir", shop, "--dry-run"],
      ["--dry-run", "import", "Customer", ...map, "--yes", "c.csv", "--dir", shop],
    ])
      expect(await given(...words), words.join(" ")).toEqual(both);
    expect(await given("import", "Customer", "c.csv", "--dir", shop)).toMatchObject({
      args: plain,
    });
    expect(
      await given("import", "--dry-run", "false", "Customer", "c.csv", "--dir", shop),
    ).toMatchObject({
      args: { ...plain, dryRun: false },
    });
    // One it does not know is refused, wherever it stands: a misspelt --dry-run imports nothing.
    for (const words of [
      ["import", "--dryrun", "Customer", "c.csv"],
      ["import", "Customer", "c.csv", "--dryrun"],
    ])
      await expect(run([...words, "--dir", shop], captureIo())).rejects.toThrow(
        "has no option --dryrun",
      );
    await expect(
      run(["import", "Customer", "c.csv", "d.csv", "--dir", shop], captureIo()),
    ).rejects.toThrow('"d.csv" is more than importRecords takes');
    // The file is missing: the pair of --map is not taken for it.
    const io = captureIo();
    expect(await run(["import", ...map, "Customer", "--dir", shop], io)).toBe(2);
    expect(io.stderr).toContain("import takes the kind of record and the file");
  } finally {
    operation.mockRestore();
  }
});

test("__complete offers commands, options and operations", async () => {
  const io = captureIo();
  expect(await run(["__complete", "--", "--", "gen"], io)).toBe(0);
  expect(io.stdout.trim().split("\n")).toEqual(["generate"]);
  const options = captureIo();
  await run(["__complete", "--", "deploy", "--", "--t"], options);
  expect(options.stdout.trim().split("\n")).toEqual(["--target"]);
  const ops = captureIo();
  await run(["__complete", "--", "op", "--", "add"], ops);
  expect(ops.stdout).toContain("addField\n");
  expect(ops.stdout).not.toContain("grant");
});

test("a new project's administrator is the one given, never the starter's sample", () => {
  const files = {
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn:\n  providers: [google]\ndefaultAccess: shared\nadmins: [owner@acme.com]   # sample\n",
  };
  expect(administered(files, "Johan@Mine.ax")["smithable.auth.yml"]).toContain(
    "admins: [johan@mine.ax]",
  );
  expect(administered(files, "nobody")["smithable.auth.yml"]).toContain("owner@acme.com");
  const none = { "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\n" };
  expect(administered(none, "johan@mine.ax")).toBe(none);
  const without = { "smithable.auth.yml": "smithableAuth: 0.1\nsignIn:\n  providers: [email]\n" };
  expect(administered(without, "johan@mine.ax")["smithable.auth.yml"]).toContain(
    "admins: [johan@mine.ax]",
  );
});

test("validate --json gives every finding with its code, for programs", async () => {
  const dir = tempDir("smithable-validate-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Demo }\nmodels:\n  Member:\n    fields:\n      name: string!\n      cardNumber: string\npages:\n  members: { crud: Member }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n",
  );
  const io = captureIo();
  expect(await run(["validate", dir, "--json"], io)).toBe(0);
  expect(io.stderr).toBe("");
  const result = JSON.parse(io.stdout) as {
    valid: boolean;
    diagnostics: { code: string; severity: string; line: number; file: string }[];
  };
  expect(result.valid).toBe(true);
  expect(result.diagnostics.map((d) => `${d.severity} ${d.code} ${d.line}`)).toContain(
    "warning card-data 7",
  );
  expect(result.diagnostics.find((d) => d.code === "card-data")?.file).toBe(
    join(dir, "smithable.yml"),
  );
  // An invalid project: the errors, exit code 1, still one JSON document.
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Demo }\nmodels:\n  member: {}\n",
  );
  const bad = captureIo();
  expect(await run(["validate", dir, "--json"], bad)).toBe(1);
  const refused = JSON.parse(bad.stdout) as { valid: boolean; diagnostics: { code: string }[] };
  expect(refused.valid).toBe(false);
  expect(refused.diagnostics.map((d) => d.code)).toContain("invalid-name");
});

test("validate JSON includes plain timer context while text output keeps the detailed diagnostic", async () => {
  const dir = tempDir("smithable-plain-timer-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Demo }\nmodels:\n  Invoice:\n    fields:\n      dueOn: date\ntimers:\n  markOverdue: { on: Invoice }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  const json = captureIo();
  expect(await run(["validate", dir, "--json"], json)).toBe(1);
  expect(json.stderr).toBe("");
  const result = JSON.parse(json.stdout);
  expect(result.valid).toBe(false);
  const timer = result.diagnostics.find((d: { code: string }) => d.code === "invalid-timer");
  expect(timer).toMatchObject({
    severity: "error",
    file: join(dir, "smithable.yml"),
    plain: {
      message: expect.stringContaining("The timer “Mark overdue” "),
      path: ["timers", "markOverdue"],
    },
  });
  expect(timer.message).toContain('"every: day"');
  const text = captureIo();
  expect(await run(["validate", dir], text)).toBe(1);
  expect(text.stderr).toContain(timer.message);
  expect(text.stderr).not.toContain(timer.plain.message);
});

test("validate --explain says what the rules settled", async () => {
  const dir = tempDir("smithable-explain-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Desk }
models:
  Ticket:
    fields:
      title: string!
      code: string unique
      status: open | closed
      notes: Note[]
  Note:
    fields:
      body: text!
      ticket: Ticket!
actions:
  close: { on: Ticket, set: { status: closed } }
pages:
  tickets: { crud: Ticket, actions: [close] }
`,
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles:\n  admin: all\n  agent: { pages: all, read: [Ticket] }\n  customer: { pages: all, actions: [close] }\ndefaultRole: customer\n",
  );
  writeFileSync(
    join(dir, "smithable.ux.yml"),
    "smithableUx: 0.1\npages:\n  tickets:\n    record:\n      lists: { notes: thread }\n",
  );
  const out: string[] = [];
  const io = { out: (s: string) => out.push(s), err: (s: string) => out.push(s) };
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  const text = out.join("");
  expect(text).toContain(
    "Ticket: named by title (by rule: the first short text, else the first long text, else the number)",
  );
  expect(text).toContain("  unique: code (per owner)");
  expect(text).toContain("Note: named by body (by rule");
  expect(text).toContain("  as a conversation: the message is body, nobody named (by rule)");
  expect(text).toContain("close (on Ticket): run by admin, customer, the record's owner");
  // --write records the supported defaults and reports the rules still in use.
  out.length = 0;
  expect(await run(["validate", dir, "--write"], io)).toBe(0);
  const written = out.join("");
  expect(written).toContain("Ticket: namedBy title");
  expect(written).toContain("Note: namedBy body");
  expect(written).toContain("Ticket.code: unique owner");
  expect(written).toContain("Note: thread body body");
  expect(written).toContain("Still left to the rules:");
  const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
  expect(spec).toContain("    namedBy: title\n");
  expect(spec).toContain("    namedBy: body\n");
  expect(spec).toContain("thread:");
  expect(spec).toContain("      code:\n        type: string\n        unique: owner\n");
  out.length = 0;
  expect(await run(["validate", dir, "--write"], io)).toBe(0);
  const remaining = out.join("");
  expect(remaining).toContain("No more defaults to write into smithable.yml.");
  expect(remaining).toContain("Still left to the rules:");
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe(spec);
  out.length = 0;
  expect(await run(["validate", dir, "--explain"], io)).toBe(0);
  expect(out.join("")).toContain("Ticket: named by title (namedBy)");
  const rules = out
    .join("")
    .split("\n")
    .filter((line) => line.includes("(by rule"));
  expect(rules.length).toBeGreaterThan(0);
  for (const line of rules) expect(remaining).toContain(line.trimStart());
});

test("content mode is explicit and only accepted with local new from a website", async () => {
  for (const args of [
    ["new", "x", "--content", "full"],
    ["new", "x", "--from", "https://example.test", "--content", "raw"],
  ]) {
    const io = captureIo();
    expect(await run(args, io)).toBe(2);
    expect(io.stderr).toContain("--content needs sample or full and --from");
  }
});

test("new documents the content modes and rejects flags belonging to other commands", async () => {
  const help = captureIo();
  expect(await run(["new", "--help"], help)).toBe(0);
  expect(help.stdout).toContain("--content full");
  const io = captureIo();
  expect(await run(["new", "x", "--force"], io)).toBe(2);
  expect(io.stderr).toContain("Unknown option for new: --force");
});

test("local full-content command refuses the existing hosted environment marker", async () => {
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  try {
    const io = captureIo();
    expect(await run(["new", "x", "--from", "https://example.test", "--content", "full"], io)).toBe(
      2,
    );
    expect(io.stderr).toContain("recorded instruction");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("saved answers are retried only for a sample import on this machine (T3985)", async () => {
  const from = ["--from", "https://example.test"];
  for (const args of [
    ["--retry-saved"],
    ["--no-saved-answers"],
    [...from, "--retry-saved", "--no-saved-answers"],
    [...from, "--retry-saved", "--content=full"],
  ]) {
    const io = captureIo();
    expect(await run(["new", "unused", ...args], io), args.join(" ")).toBe(2);
    expect(io.stderr).toContain("go with --from <website> and sample content");
  }
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  try {
    const io = captureIo();
    expect(await run(["new", "unused", ...from, "--retry-saved"], io)).toBe(2);
    expect(io.stderr).toContain("on your own machine only");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("website model limits are positive integers and require a source URL", async () => {
  for (const args of [
    ["--max-calls=1"],
    ["--from", "https://example.test", "--max-calls=0"],
    ["--from", "https://example.test", "--max-tokens=1.5"],
    ["--from", "https://example.test", "--max-tokens=9007199254740992"],
  ]) {
    const io = captureIo();
    expect(await run(["new", "unused", ...args], io)).toBe(2);
    expect(io.stderr).toContain("needs a positive integer and --from <website>");
  }
});

test("content takes its description and its directory, as its help says", async () => {
  // A restyle reads its folder first (an empty one: no draft) and answers with no model, so two
  // words got through.
  const dir = tempDir("smithable-content-args-");
  const two = captureIo();
  expect(await run(["content", dir, "my-app", "--restyle", "pencil"], two)).toBe(1);
  expect(two.stderr).toContain("holds no content draft");
  const three = captureIo();
  expect(await run(["content", "a", "b", "c"], three)).toBe(2);
  expect(three.stderr).toContain("content takes a description and a directory.");
});

test("content's plain form takes the description first and the directory second (T2411)", async () => {
  // No model, so the starter is made at once: what matters is where it lands. Swapped, the
  // description would become the folder and the directory the description.
  for (const name of [
    "ANTHROPIC_API_KEY",
    "SMITHABLE_MODEL",
    "SMITHABLE_MODEL_KEY",
    "SMITHABLE_MODEL_URL",
    "SMITHABLE_LOCAL_MODEL",
    "SMITHABLE_FRONTIER_MODEL",
    "SMITHABLE_CODER_MODEL",
  ]) {
    vi.stubEnv(name, undefined);
  }
  try {
    const dir = join(tempDir("smithable-content-order-"), "my-app");
    const io = captureIo();
    expect(await run(["content", "a tool library", dir, "--yes"], io)).toBe(0);
    expect(existsSync(join(dir, "smithable.content.yml"))).toBe(true);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("--from-draft takes the owner's name and administrator again, and nothing else", async () => {
  const project = await import("./new.js");
  const build = vi.spyOn(project, "buildDraft").mockResolvedValue(0);
  const io = captureIo();
  try {
    const typed = ["--name", "Harbour", "--admin", "a@example.test"];
    expect(await run(["new", "app", "--from-draft", ...typed], io), io.stderr).toBe(0);
    expect(build).toHaveBeenCalledWith("app", io, { name: "Harbour", admin: "a@example.test" });
    expect(await run(["new", "app", "--from-draft", "--yes"], io)).toBe(2);
    expect(build).toHaveBeenCalledTimes(1);
  } finally {
    build.mockRestore();
  }
});
