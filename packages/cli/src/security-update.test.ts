// `smithable update --security` on a real repository, with stand-ins for the scanners, pnpm and the
// generator: an update is kept unless it made the app worse than the version before it.
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { readAdvisories } from "./advisories.js";
import { CODE_RULES } from "./code-rules.js";
import { ensureRepository, git } from "./git.js";
import type { ProjectWrites } from "./project-writes.js";
import {
  code,
  maliciousPackages,
  readSemgrep,
  report,
  updateSecurity,
  worsened,
} from "./security.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

let dir: string;
let bin: string;
/** What the update writes: the lockfile, moved to fixed versions, and what a test adds. */
let update: Record<string, string>;
let installed: boolean;

vi.mock("./generate.js", () => ({
  // As the real one: the versions chosen, the question, and only then the install.
  generate: async (
    root: string,
    _io: unknown,
    { writes, mayInstall }: { writes: ProjectWrites; mayInstall: () => boolean },
  ) => {
    writes.change(Object.entries(update).map(([name, data]) => ({ path: join(root, name), data })));
    if (!mayInstall()) return 1;
    installed = true;
    return 0;
  },
}));
vi.mock("./advisories.js", async (original) => ({
  ...(await original<typeof import("./advisories.js")>()),
  readAdvisories: vi.fn(),
}));

const tool = (name: string, script: string) => {
  writeFileSync(join(bin, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, name), 0o755);
};
const osv = (...found: [string, string, string][]) =>
  JSON.stringify({
    results: found.length
      ? [
          {
            packages: found.map(([name, version, id]) => ({
              package: { name, version },
              vulnerabilities: [{ id }],
            })),
          },
        ]
      : [],
  });
/** OSV-Scanner's exit status is 1 when its report names an advisory. */
const statusOf = (report: string) => (report.includes('"vulnerabilities"') ? 1 : 0);
/** Answers one report before the update and another once its lockfile is there. */
const answers = (name: string, before: string, after: string, status = statusOf(after)) => {
  writeFileSync(join(bin, `${name}.before`), before);
  writeFileSync(join(bin, `${name}.after`), after);
  tool(
    name,
    `if grep -q updated pnpm-lock.yaml; then cat "${bin}/${name}.after"; exit ${status}; fi\ncat "${bin}/${name}.before"; exit ${statusOf(before)}`,
  );
};
const leaks = (found: object[]) => {
  writeFileSync(join(bin, "leaks.json"), JSON.stringify(found));
  tool("gitleaks", `while [ "$1" != --report-path ]; do shift; done\ncp "${bin}/leaks.json" "$2"`);
};

const clean = '{"results":[],"errors":[]}';
const old = { File: ".env", StartLine: 2, RuleID: "generic-api-key", Commit: "abc" };

beforeEach(() => {
  dir = tempDir("security-update-");
  bin = tempDir("security-bin-");
  update = { "pnpm-lock.yaml": "updated\n" };
  installed = false;
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  writeFileSync(join(dir, "package.json"), '{"dependencies":{"a":"1.0.0"}}');
  writeFileSync(join(dir, "pnpm-lock.yaml"), "old\n");
  writeFileSync(join(dir, "src/a.ts"), "eval(x);\n");
  ensureRepository(dir);
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  vi.mocked(readAdvisories).mockResolvedValue({ advisories: [], unread: [] });
  tool("pnpm", "exit 0");
  answers("osv-scanner", osv(), osv());
  answers("semgrep", clean, clean);
  leaks([]);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const run = async () => {
  const head = git(dir, ["rev-parse", "HEAD"]).out;
  const io = captureIo();
  const code = await updateSecurity(dir, io);
  const kept = git(dir, ["rev-parse", "HEAD"]).out !== head;
  // Kept or not, nothing is left half done.
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8")).toBe(kept ? "updated\n" : "old\n");
  expect(code).toBe(kept ? 0 : 1);
  return { kept, said: JSON.stringify(io) };
};

test("an old key in the history and an advisory with no fix do not stop the update, and are said", async () => {
  leaks([old]);
  // The package moved and still has the hole.
  answers(
    "osv-scanner",
    osv(["@x/a", "1.0.0", "GHSA-1"], ["b", "1.0.0", "GHSA-2"]),
    osv(["@x/a", "1.0.1", "GHSA-1"]),
    1,
  );
  const { kept, said } = await run();
  expect(kept).toBe(true);
  expect(said).toContain("These were there before the update");
  expect(said).toContain("Secrets: .env:2  generic-api-key");
  // Each check is named as it starts, in both rounds.
  expect(said.split("  Secrets…").length - 1).toBe(2);
  expect(said).toContain("Dependencies: @x/a@1.0.1: GHSA-1");
});

test("failing tests or a failing type check refuse it, as what they are", async () => {
  leaks([old]);
  tool("pnpm", '[ "$1" != test ]');
  const tests = await run();
  expect(tests.kept).toBe(false);
  expect(tests.said).toContain("Tests: this failed.");
  // Not blamed on what was there before.
  expect(tests.said).not.toContain("new with the update");
  tool("pnpm", '[ "$1" != typecheck ]');
  expect((await run()).said).toContain("Type check: this failed.");
});

test("a scan that could not run refuses it, also where it had run before", async () => {
  leaks([old]);
  tool("semgrep", "echo no rules >&2; exit 2");
  const scan = await run();
  expect(scan.kept).toBe(false);
  expect(scan.said).toContain("Code: this could not be checked.");
  answers("semgrep", clean, "", 2);
  expect((await run()).kept).toBe(false);
  answers("semgrep", clean, clean);
  tool("gitleaks", "exit 1");
  expect((await run()).said).toContain("Secrets: this could not be checked.");
  leaks([old]);
  // The lists read a moment ago are kept for an hour.
  rmSync(join(dir, "data"), { recursive: true });
  vi.mocked(readAdvisories).mockResolvedValue({ advisories: [], unread: ["a"] });
  expect((await run()).said).toContain("Dependencies, at their source: this could not be checked.");
});

test("the app's own code that the scan did not read is named, and only files are named to it", () => {
  mkdirSync(join(dir, "src/custom/lib"), { recursive: true });
  for (const name of [
    "read.ts",
    "large.js",
    "named.mts",
    "a.test.mts",
    "a.test.help.ts",
    "notes.md",
  ])
    writeFileSync(join(dir, "src/custom/lib", name), "");
  symlinkSync("named.mts", join(dir, "src/custom/lib/link.mts"));
  const scanned = ["read.ts", "named.mts"].map((name) => join(dir, "src/custom/lib", name));
  // An installed scanner names a file where it is: /src is another folder, not the image's project.
  scanned.push("/src/src/custom/lib/large.js");
  const said = JSON.stringify({ results: [], errors: [], paths: { scanned } });
  tool("semgrep", `echo "$@" > "${bin}/semgrep.args"; echo '${said}'`);
  const result = code(dir);
  expect(result.ok).toBe(true);
  expect(result.notes?.slice(1)).toEqual([
    "Not read, so nothing is known of them: src/custom/lib/a.test.help.ts, src/custom/lib/large.js, src/custom/lib/link.mts",
  ]);
  expect(readFileSync(join(bin, "semgrep.args"), "utf8").trim().split(" ").slice(-2)).toEqual([
    join(dir, "src"),
    join(dir, "src/custom/lib/named.mts"),
  ]);
  // A scan that failed says so, and no more.
  tool("semgrep", "exit 2");
  expect(code(dir)).toMatchObject({ checked: false });
});

test("code is scanned with our own rules everywhere, and with fetched ones only outside the hosted service", async () => {
  tool("semgrep", `echo "$@" >> "${bin}/semgrep.args"; echo '${clean}'`);
  const configs = async () => {
    rmSync(join(bin, "semgrep.args"), { force: true });
    expect((await run()).kept).toBe(true);
    git(dir, ["reset", "-q", "--hard", "HEAD~1"]);
    // Before the update and after it.
    const calls = readFileSync(join(bin, "semgrep.args"), "utf8").trim().split("\n");
    expect(calls).toHaveLength(2);
    return calls.map((call) =>
      [...call.matchAll(/--config (\S+)/g)].map(([, config]) => config?.replace(/^.*\//, "")),
    );
  };
  const everywhere = ["rules.json", "typescript", "react"];
  // Also where the setting is there and says no.
  for (const value of ["", "0", "false"]) {
    vi.stubEnv("SMITHABLE_OWN_CODE_RULES", value);
    expect(await configs()).toEqual([everywhere, everywhere]);
  }
  for (const [name, value] of [
    // The hosted image's setting, for a container that has no level.
    ["SMITHABLE_OWN_CODE_RULES", "1"],
    ["SMITHABLE_HOSTED_LEVEL", "normal"],
  ] as const) {
    vi.stubEnv(name, value);
    expect(await configs()).toEqual([["rules.json"], ["rules.json"]]);
    vi.stubEnv(name, "");
  }
});

test("a rule the scanner left out is no clean scan, and a fetched rule with our rule's name is not ours", () => {
  const answer = (report: object) =>
    readSemgrep(
      {
        status: 0,
        stdout: JSON.stringify({ errors: [], results: [], ...report }),
        stderr: "",
        by: "t",
      },
      () => "eval(x)",
    );
  expect(answer({ skipped_rules: [] }).ok).toBe(true);
  expect(answer({ skipped_rules: [{ rule_id: "a" }] })).toMatchObject({
    ok: false,
    checked: false,
  });
  const found = (check_id: string) =>
    answer({ results: [{ path: "/src/src/a.ts", start: { line: 1 }, check_id }] });
  // In its image, and as an installed tool with the folder's whole path before the name.
  for (const id of [
    "rules.smithable-text-as-code",
    "tmp.smithable-rules-aB3xYz.smithable-text-as-code",
  ])
    expect(found(id)).toMatchObject({
      findings: [expect.stringContaining("This runs text as code.")],
      keys: ["/src/src/a.ts smithable-text-as-code eval(x)"],
    });
  for (const id of [
    "typescript.other.smithable-text-as-code",
    "typescript.rules.smithable-text-as-code",
  ])
    expect(found(id)).toMatchObject({
      findings: ["src/a.ts:1  smithable-text-as-code"],
      keys: [`/src/src/a.ts ${id} eval(x)`],
    });
});

test("a scan with no finding says what it looked for, and never that the app has no faults", () => {
  const clean = readSemgrep({
    status: 0,
    stdout: '{"errors":[],"results":[]}',
    stderr: "",
    by: "t",
  });
  const io = captureIo();
  expect(report(io, "normal", [clean])).toBe(0);
  const said = io.stdout;
  for (const rule of CODE_RULES) expect(said).toContain(rule.metadata.looksFor);
  expect(said).toContain("other faults, and these written another way, are not seen");
  expect(said).toContain("no proof that the app has no faults");
});

test("a finding of our own rules stays the same one, wherever its rule file was", async () => {
  // The scanner writes the rule file's folder, a new one each time, before the rule's name.
  const found = (line: number) =>
    `{"results":[{"path":"${join(dir, "src/a.ts")}","start":{"line":${line}},"check_id":"'"$folder"'.smithable-text-as-code"}],"errors":[]}`;
  tool("semgrep", `folder=$(basename "$(dirname "$3")")\necho '${found(1)}'`);
  const { kept, said } = await run();
  expect(kept).toBe(true);
  expect(said).toContain("These were there before the update");
  expect(said).toContain("src/a.ts:1  smithable-text-as-code: This runs text as code.");
});

test("a scan that could not run before the update refuses it, whatever the one after finds", async () => {
  for (const [found, status] of [
    [osv(["a", "1.0.0", "GHSA-1"]), 1],
    [osv(), 0],
  ] as const) {
    answers("osv-scanner", "not a report", found, status);
    const { kept, said } = await run();
    expect(kept).toBe(false);
    expect(said).toContain("Dependencies: this could not be checked before the update");
  }
});

test("a finding whose code or commit cannot be told is never taken for an old one", async () => {
  const at = (rule: string) =>
    JSON.stringify({
      results: [{ path: join(dir, "src/gone.ts"), start: { line: 4 }, check_id: rule }],
      errors: [],
    });
  // The same last word of two rules, and even the same rule at the same place.
  for (const rule of ["two.example", "one.example"]) {
    answers("semgrep", at("one.example"), at(rule));
    const { kept, said } = await run();
    expect(kept).toBe(false);
    expect(said).toContain("Code: cannot be compared with before the update");
  }
  answers("semgrep", clean, clean);
  leaks([{ ...old, Commit: undefined }]);
  expect((await run()).said).toContain("Secrets: cannot be compared with before the update");
});

test("a new finding refuses it: another advisory, or the same one a second time", async () => {
  const one = osv(["a", "1.0.0", "GHSA-1"]);
  answers("osv-scanner", one, osv(["a", "1.0.0", "GHSA-1"], ["a", "1.0.0", "GHSA-9"]), 1);
  const { kept, said } = await run();
  expect(kept).toBe(false);
  expect(said).toContain("Dependencies: new with the update, a@1.0.0: GHSA-9");
  answers("osv-scanner", one, osv(["a", "1.0.0", "GHSA-1"], ["a", "2.0.0", "GHSA-1"]), 1);
  expect((await run()).kept).toBe(false);
});

test("a code finding is the same where its line moved, and new where its code is", async () => {
  const at = (line: number) =>
    JSON.stringify({
      results: [
        { path: join(dir, "src/a.ts"), start: { line }, end: { line }, check_id: "x.eval" },
      ],
      errors: [],
    });
  answers("semgrep", at(1), at(3));
  update["src/a.ts"] = "// new\n// lines\n  eval(x);\n";
  expect((await run()).kept).toBe(true);

  git(dir, ["reset", "-q", "--hard", "HEAD~1"]);
  update["src/a.ts"] = "// new\n// lines\neval(input);\n";
  const { kept, said } = await run();
  expect(kept).toBe(false);
  expect(said).toContain("Code: new with the update");
});

test("with nothing to update, what was there before is said and nothing is refused", async () => {
  leaks([old]);
  update = {};
  const io = captureIo();
  expect(await updateSecurity(dir, io)).toBe(0);
  expect(JSON.stringify(io)).toContain("Already up to date.");
});

test("two rules with the same last word are two findings", async () => {
  const at = (rule: string) =>
    JSON.stringify({
      results: [{ path: join(dir, "src/a.ts"), start: { line: 1 }, check_id: rule }],
      errors: [],
    });
  answers("semgrep", at("one.example"), at("two.example"));
  const { kept, said } = await run();
  expect(kept).toBe(false);
  expect(said).toContain("Code: new with the update");
});

test("a package known to be malicious is never carried along", () => {
  const found = (finding: string, key: string) => [
    { what: "Dependencies", by: "t", ok: false, findings: [finding], keys: [key] },
  ];
  const bad = found("a@1.0.0: MAL-2026-1", "a MAL-2026-1");
  expect(worsened(bad, bad)).toMatchObject({
    refused: ["Dependencies: a malicious package, a@1.0.0: MAL-2026-1"],
    carried: [],
  });
  // Only an advisory's own id: the letters in a line of code are not one.
  const code = found("src/a.ts:1  eval", "src/a.ts x.eval const id = MAL-1");
  expect(worsened(code, code).refused).toEqual([]);
});

test("a version known to be malicious is not installed, and every version stays as it was", async () => {
  // Known by its own id, or by an alias of another advisory; the project's settings accept neither.
  writeFileSync(join(dir, "osv-scanner.toml"), "[[PackageOverrides]]\nignore = true\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "settings"]);
  const alias = JSON.parse(osv(["evil", "2.0.0", "GHSA-9"]));
  alias.results[0].packages[0].vulnerabilities[0].aliases = ["MAL-2026-1"];
  for (const report of [osv(["evil", "2.0.0", "MAL-2026-1"]), JSON.stringify(alias)]) {
    answers("osv-scanner", osv(), report, 1);
    const asks = readFileSync(join(bin, "osv-scanner"), "utf8");
    tool("osv-scanner", `echo "$*" >> "${bin}/asked"\n${asks}`);
    const { kept, said } = await run();
    expect(kept).toBe(false);
    expect(installed).toBe(false);
    expect(said).toContain("evil@2.0.0: MAL-2026-1");
    expect(said).toContain("Every version stays as it was");
  }
  expect(readFileSync(join(bin, "asked"), "utf8")).toMatch(
    /--config \S+data\/\.smithable\/osv-\w+\/settings\.toml --lockfile/,
  );
});

test("when the versions cannot be checked for malicious packages nothing is installed", async () => {
  // What OSV-Scanner does without the network: an empty report, and another exit status.
  answers("osv-scanner", osv(), '{"results":[]}', 127);
  const { kept, said } = await run();
  expect(kept).toBe(false);
  expect(installed).toBe(false);
  expect(said).toContain("could not be checked for malicious packages");
});

test("the image's paths and the installed tool's are both read for the code", () => {
  const report = (path: string) =>
    readSemgrep(
      {
        status: 0,
        stdout: JSON.stringify({ results: [{ path, start: { line: 1 }, check_id: "x.eval" }] }),
        stderr: "",
        by: "t",
      },
      () => "  eval(x);",
    ).keys;
  expect(report("/src/src/a.ts")).toEqual(["/src/src/a.ts x.eval eval(x);"]);
  expect(readSemgrep({ status: 0, stdout: clean, stderr: "", by: "t" }).keys).toEqual([]);
});

test("the install waits for the answer about the lockfile, and then takes that lockfile as it is", async () => {
  const { runTools } = await vi.importActual<typeof import("./generate.js")>("./generate.js");
  tool("pnpm", `echo "$*" >> "${bin}/ran"`);
  const ran = () => readFileSync(join(bin, "ran"), "utf8").trim().split("\n");
  const start = (answer: boolean) =>
    runTools(dir, captureIo(), undefined, ["package.json"], false, undefined, () => {
      expect(ran()).toEqual(["install --lockfile-only --silent"]);
      return answer;
    });
  expect(await start(false)).toBe(1);
  expect(ran()).toEqual(["install --lockfile-only --silent"]);
  rmSync(join(bin, "ran"));
  await start(true);
  expect(ran().slice(0, 2)).toEqual([
    "install --lockfile-only --silent",
    "install --frozen-lockfile --silent",
  ]);
});

test("only an answer that can be read in full and agrees with the exit status counts", () => {
  const packages = (...list: unknown[]) => JSON.stringify({ results: [{ packages: list }] });
  const of = (vulnerabilities?: unknown) => ({
    package: { name: "a", version: "1.0.0" },
    vulnerabilities,
  });
  const ask = (report: string, status: number) => {
    tool("osv-scanner", `cat <<'EOF'\n${report}\nEOF\nexit ${status}`);
    return maliciousPackages(dir);
  };
  mkdirSync(join(dir, "data/.smithable"), { recursive: true });
  writeFileSync(join(dir, "data/.smithable/osv-malicious.toml"), "the project's own\n");
  expect(ask('{"results":[]}', 0)).toEqual({ found: [] });
  expect(ask(packages(of([{ id: "GHSA-1", aliases: ["CVE-1"] }])), 1)).toEqual({ found: [] });
  for (const [report, status] of [
    ['{"results":[]}', 1],
    ["{}", 0],
    ["not json", 0],
    ['{"results":[{}]}', 1],
    [packages(), 1],
    [packages(null), 1],
    [packages(of()), 1],
    [packages(of([])), 1],
    [packages(of([{}])), 1],
    [packages(of([{ id: "GHSA-1", aliases: "MAL-1" }])), 1],
    [packages(of([{ id: "GHSA-1" }]), of()), 1],
    [packages({ vulnerabilities: [{ id: "GHSA-1" }] }), 1],
    [packages(of([{ id: "GHSA-1" }])), 0],
  ] as const)
    expect(ask(report, status), report).toHaveProperty("unknown");
  expect(ask(packages(of(), of([{ id: "MAL-2026-1" }])), 1)).toEqual({
    found: ["a@1.0.0: MAL-2026-1"],
  });
  // Its settings are gone, and what was there is untouched.
  expect(readdirSync(join(dir, "data/.smithable"))).toEqual(["osv-malicious.toml"]);
});

test("an update with a fix that lets visitors read more waits for a yes, and names it", async () => {
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Ticket: { fields: { subject: string!, hidden: bool } }\npages:\n  tickets: { crud: Ticket }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\npublic: { read: [Ticket: { where: { hidden: false } }] }\n",
  );
  git(dir, ["add", "-A"]);
  expect(git(dir, ["commit", "-qm", "An app"]).ok).toBe(true);
  const { kept, said } = await run();
  expect([kept, installed]).toEqual([false, false]);
  expect(said).toContain("visitors may read more records than before");
  const io = captureIo();
  expect(await updateSecurity(dir, io, { yes: true }), io.stderr).toBe(0);
  const body = git(dir, ["log", "-1", "--format=%B"]).out;
  for (const text of [io.stdout, body]) expect(text).toContain("Fixes in this update");
  expect(body).toContain("Smithable-Update: security");
});
