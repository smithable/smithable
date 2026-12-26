import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { kitSources, STACK_PINS_HASH, STACK_PROFILE } from "@smithable/adapter-tanstack";
import { afterEach, expect, test, vi } from "vitest";
import type { GenerateFlags } from "./generate.js";
import { reconcileWorkspace } from "./generate.js";
import { ensureRepository } from "./git.js";
import { templateKitRevision } from "./maintenance.js";
import { runOperation } from "./op.js";
import { releasePolicyOnly } from "./runtime-preflight.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";
import { VERSION } from "./version.js";

// T4139: the runtime update of an app made before the release-age policy (T4044) gains the policy in
// pnpm-workspace.yaml and nothing else. That must not make the update resolve again: a hosted install
// is offline, and resolving under the strict age rule needs the registry's publication times, which a
// prepared package mirror does not hold for a package it has no use for.
const state = vi.hoisted(() => ({
  workspace: "" as string | undefined,
  other: {} as Record<string, string>,
}));

vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generate: async (dir: string, _io: unknown, flags: GenerateFlags) => {
    const { join } = await import("node:path");
    const files = [
      { path: join(dir, "generated.txt"), data: "candidate runtime\n" },
      { path: join(dir, "smithable.lock"), data: LOCK },
      ...Object.entries(state.other).map(([path, data]) => ({ path: join(dir, path), data })),
      ...(state.workspace === undefined
        ? []
        : [{ path: join(dir, "pnpm-workspace.yaml"), data: state.workspace }]),
    ];
    flags.writes?.change(files);
    return 0;
  },
}));

const LOCK = JSON.stringify({
  smithable: VERSION,
  stackProfile: STACK_PROFILE.id,
  kitRevision: templateKitRevision,
  stackPinsHash: STACK_PINS_HASH,
});
const POLICY =
  "minimumReleaseAge: 1440\nminimumReleaseAgeStrict: true\nminimumReleaseAgeIgnoreMissingTime: false\n";
// What generate wrote for an app before T4044: the scaffold and the profile's overrides as they were then
// (the current ones: an older override is a resolution change of its own, and not this).
const OVERRIDES = Object.entries(STACK_PROFILE.overrides)
  .map(([name, version]) => `  ${name}: ${version}\n`)
  .join("");
const BEFORE = `allowBuilds:\n  better-sqlite3: true\n  esbuild: true\noverrides:\n${OVERRIDES}`;
const OLDER = BEFORE.replace(/(esbuild: )[\d.]+\n$/, "$10.27.0\n");
const theme = {
  name: "paper",
  text: 'smithableTheme: 0.1\nname: paper\nmodes: light\nlight: { background: "#ffffff", foreground: "#101522", primary: "#335588" }\n',
  mode: "create",
};

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  state.workspace = "";
  state.other = {};
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** An app with an older runtime, a lock and installed packages, and a pnpm that logs how it was asked. */
function app(workspace = BEFORE) {
  const root = mkdtempSync(join(tmpdir(), "runtime-install-test-"));
  roots.push(root);
  const bin = join(root, "bin");
  const dir = join(root, "project");
  mkdirSync(bin);
  mkdirSync(join(dir, ".smithable"), { recursive: true });
  mkdirSync(join(dir, "node_modules/demo"), { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "node_modules/\ndata/\n");
  writeFileSync(
    join(dir, ".smithable/files.json"),
    JSON.stringify({
      files: { "generated.txt": "0".repeat(64), "smithable.lock": "0".repeat(64) },
    }),
  );
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\ntheme: { preset: modern }\n");
  writeFileSync(join(dir, "generated.txt"), "prior runtime\n");
  writeFileSync(
    join(dir, "smithable.lock"),
    JSON.stringify({ ...JSON.parse(LOCK), stackPinsHash: "a".repeat(64) }),
  );
  writeFileSync(join(dir, "package.json"), '{"name":"fixture","version":"1.0.0"}\n');
  writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  writeFileSync(join(dir, "pnpm-workspace.yaml"), workspace);
  writeFileSync(join(dir, "node_modules/demo/index.cjs"), "module.exports = 1;\n");
  const log = join(root, "pnpm.log");
  writeFileSync(
    join(bin, "pnpm"),
    `#!${process.execPath}\nconst fs = require('node:fs');\nfs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.argv.slice(2), Object.keys(process.env)]) + '\\n');\nif (process.argv[2] === 'install' && fs.existsSync(${JSON.stringify(join(root, "fail"))})) { console.error('ERR_PNPM_NO_OFFLINE_META for the test'); process.exit(1); }\nif (process.argv[2] === 'install') fs.mkdirSync('node_modules', { recursive: true });\n`,
    { mode: 0o755 },
  );
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
  ensureRepository(dir);
  return {
    dir,
    failInstalls: () => writeFileSync(join(root, "fail"), ""),
    calls: () => recorded(log).map(([args]) => args),
    envs: () => recorded(log).map(([, names]) => names),
    installEnvs: () =>
      recorded(log)
        .filter(([[phase]]) => phase === "install")
        .map(([, names]) => names),
    installs: () =>
      recorded(log)
        .map(([args]) => args)
        .filter(([phase]) => phase === "install"),
  };
}

const recorded = (log: string) =>
  readFileSync(log, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as [string[], string[]]);

async function update(dir: string) {
  const io = captureIo();
  const code = await runOperation(dir, io, "applyTheme", theme, { yes: true });
  expect(code, io.stderr).toBe(0);
}

const RELAX = "pnpm_config_minimum_release_age_ignore_missing_time";
const hosted = () => vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
const sharedSet = () => vi.stubEnv("pnpm_config_virtual_store_dir", "/opt/deps/node_modules/.pnpm");

test("hosted, no prepared set: an app that only gained the policy installs nothing and keeps its packages", async () => {
  hosted();
  const { dir, calls, installs } = app();
  state.workspace = BEFORE + POLICY;
  await update(dir);
  expect(installs()).toEqual([]);
  expect(calls().map(([phase]) => phase)).toEqual(["exec", "typecheck", "test"]);
  expect(readFileSync(join(dir, "pnpm-workspace.yaml"), "utf8")).toBe(BEFORE + POLICY);
  expect(readFileSync(join(dir, "node_modules/demo/index.cjs"), "utf8")).toBe(
    "module.exports = 1;\n",
  );
});

test("hosted, prepared set: only the policy added installs from the lock, offline, never resolving again", async () => {
  hosted();
  sharedSet();
  const { dir, installs, installEnvs } = app();
  state.workspace = BEFORE + POLICY;
  await update(dir);
  expect(installs()).toEqual([
    [
      "install",
      "--silent",
      "--frozen-lockfile",
      "--virtual-store-dir=node_modules/.pnpm",
      "--offline",
    ],
  ]);
  // A frozen install resolves nothing, so it need not ask the mirror for publication times.
  expect(installEnvs().flat()).toContain(RELAX);
});

test("hosted: an old exclusion taken out with the policy added is still only the policy", async () => {
  hosted();
  sharedSet();
  const { dir, installs } = app(`${BEFORE}minimumReleaseAgeExclude:\n  - young-pkg@1.0.0\n`);
  state.workspace = BEFORE + POLICY;
  await update(dir);
  expect(installs().map((args) => args.includes("--frozen-lockfile"))).toEqual([true]);
});

test("hosted: any other change to the workspace file resolves again, as before", async () => {
  hosted();
  sharedSet();
  const { dir, installs } = app();
  state.workspace = `${OLDER}${POLICY}`;
  await update(dir);
  expect(installs()).toEqual([
    [
      "install",
      "--silent",
      "--no-frozen-lockfile",
      "--virtual-store-dir=node_modules/.pnpm",
      "--offline",
    ],
  ]);
});

test("hosted: a changed package.json resolves again, with or without the policy", async () => {
  hosted();
  sharedSet();
  const { dir, installs, installEnvs } = app();
  state.workspace = BEFORE + POLICY;
  state.other = { "package.json": '{"name":"fixture","version":"2.0.0"}\n' };
  await update(dir);
  expect(installs().map((args) => args.includes("--no-frozen-lockfile"))).toEqual([true]);
  // An install that resolves keeps the whole release-age rule: nothing is relaxed for it.
  expect(installEnvs().flat()).not.toContain(RELAX);
});

test("a local frozen install with no modules (network allowed) gets the relaxation too, and no other child does", async () => {
  const { dir, installs, envs, installEnvs } = app();
  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  state.workspace = BEFORE + POLICY;
  await update(dir);
  expect(installs().map((args) => args.includes("--frozen-lockfile"))).toEqual([true]);
  expect(installs()[0]).not.toContain("--offline");
  expect(installEnvs().flat()).toContain(RELAX);
  expect(
    envs()
      .flat()
      .filter((name) => name === RELAX),
  ).toHaveLength(1); // the install's only
});

test("hosted: only the frozen install gets the relaxation, never route, type check or test", async () => {
  hosted();
  sharedSet();
  const { dir, calls, envs } = app();
  state.workspace = BEFORE + POLICY;
  await update(dir);
  const all = calls().map(([phase], i) => [phase, envs()[i]?.includes(RELAX)]);
  expect(all).toEqual([
    ["install", true],
    ["exec", false],
    ["typecheck", false],
    ["test", false],
  ]);
});

test("undoing a runtime update reinstalls frozen with the same relaxation, and nothing else gets it", async () => {
  hosted();
  sharedSet();
  const { dir, installs, installEnvs } = app();
  state.workspace = BEFORE + POLICY;
  state.other = { "package.json": '{"name":"fixture","version":"2.0.0"}\n' };
  await update(dir);
  const io = captureIo();
  expect(await undoLatest(dir, io), io.stderr).toBe(0); // the edit
  expect(await undoLatest(dir, io), io.stderr).toBe(0); // the runtime update before it
  // The update resolved (a changed package.json): no relaxation. The undo goes back to the lock's
  // versions, which resolves nothing: frozen, offline, and no publication time asked for.
  expect(installs().map((args) => args.includes("--frozen-lockfile"))).toEqual([false, true]);
  expect(installs().every((args) => args.includes("--offline"))).toBe(true);
  expect(installEnvs().map((names) => names.includes(RELAX))).toEqual([false, true]);
});

test("a runtime update that stops on our side is a failure to report, with its error kept", async () => {
  hosted();
  sharedSet();
  const { dir, failInstalls } = app();
  failInstalls();
  state.workspace = BEFORE + POLICY;
  const io = captureIo();
  const outcome: { failed?: boolean } = {};
  const code = await runOperation(dir, io, "applyTheme", theme, {
    yes: true,
    reportLater: true,
    outcome,
  });
  expect(code).toBe(1);
  expect(outcome.failed).toBe(true); // said to the host whether or not a report is offered
  expect(io.stderr).toContain("Runtime update stopped");
  const failure = JSON.parse(readFileSync(join(dir, "data/.smithable/last-failure.json"), "utf8"));
  expect(failure.operation).toBe("applyTheme");
  expect(failure.error).toContain("Runtime update stopped");
  expect(failure.error).toContain("Your app edit was not applied.");
});

test("an app that already has the policy and no other change installs from the lock as before", async () => {
  hosted();
  sharedSet();
  const { dir, installs } = app(BEFORE + POLICY);
  state.workspace = undefined;
  await update(dir);
  expect(installs().map((args) => args.includes("--frozen-lockfile"))).toEqual([true]);
});

test("releasePolicyOnly: the policy and exclusions only, nothing else, and never on a doubt", () => {
  expect(releasePolicyOnly(BEFORE, BEFORE + POLICY)).toBe(true);
  expect(releasePolicyOnly(BEFORE + POLICY, BEFORE)).toBe(true);
  expect(
    releasePolicyOnly(
      `${BEFORE}minimumReleaseAge: 60\nminimumReleaseAgeStrict: false\n`,
      BEFORE + POLICY,
    ),
  ).toBe(true);
  expect(
    releasePolicyOnly(`${BEFORE}minimumReleaseAgeExclude:\n  - a@1.0.0\n`, BEFORE + POLICY),
  ).toBe(true);
  expect(releasePolicyOnly(BEFORE, BEFORE)).toBe(true);
  // Any other setting, in either direction, is a resolution input.
  expect(releasePolicyOnly(BEFORE, `${BEFORE}${POLICY}trustPolicy: no-downgrade\n`)).toBe(false);
  expect(releasePolicyOnly(BEFORE, `${BEFORE}${POLICY}packages:\n  - tools/*\n`)).toBe(false);
  expect(releasePolicyOnly(BEFORE, `${OLDER}${POLICY}`)).toBe(false);
  expect(releasePolicyOnly(BEFORE, `${BEFORE.replace("  esbuild: true\n", "")}${POLICY}`)).toBe(
    false,
  );
  expect(releasePolicyOnly(BEFORE, `overrides:\n${OVERRIDES}${POLICY}`)).toBe(false);
  // A file that does not read as YAML on either side.
  expect(releasePolicyOnly("a: [", BEFORE + POLICY)).toBe(false);
  expect(releasePolicyOnly(BEFORE, "a: [")).toBe(false);
});

// What generate really writes (reconcileWorkspace) against what apps really have: the update must see
// the policy and nothing else, for the files an earlier generate left (the current overrides, comments
// the project kept) and a change of resolution is never taken for it (T4139, the review of #2020).
test("reconcileWorkspace's own output is policy-only for a prior generated file, never for a changed override", () => {
  const prior = [
    BEFORE,
    `# ours: needed for the native build\n${BEFORE.replace("esbuild: true", "esbuild: true # needed")}`,
    `${BEFORE}packages:\n  - tools/*\n`,
    `${BEFORE}minimumReleaseAgeExclude:\n  - young-pkg@1.0.0 # pnpm wrote it\n  - '@scope/other@2.0.0'\n`,
    `${BEFORE}minimumReleaseAge: 60\nminimumReleaseAgeStrict: false\nminimumReleaseAgeExclude: [a@1.0.0]\n`,
  ];
  for (const before of prior) {
    const after = reconcileWorkspace(before);
    expect(after, before).toContain("minimumReleaseAge: 1440");
    expect(after).not.toMatch(/young-pkg|@scope\/other|a@1\.0\.0/);
    expect(after).toContain(OVERRIDES);
    expect(releasePolicyOnly(before, after), JSON.stringify(before)).toBe(true);
    expect(after.includes("# ours") || !before.includes("# ours")).toBe(true);
  }
  // The scaffold a new app gets, with and without the policy lines it carries now.
  const template = kitSources["pnpm-workspace.yaml"] ?? "";
  expect(releasePolicyOnly(template, reconcileWorkspace(template))).toBe(false); // overrides are added
  const withOverrides = `${template.replace(/^#.*\n/gm, "").replace(/^minimumRelease.*\n( {2}- .*\n)*/gm, "")}overrides:\n${OVERRIDES}`;
  expect(releasePolicyOnly(withOverrides, reconcileWorkspace(withOverrides))).toBe(true);
  // A change of resolution made by the same generate run is not the policy: an added or an older override.
  for (const before of [
    "allowBuilds:\n  esbuild: true\n",
    OLDER,
    `allowBuilds:\n  esbuild: true\noverrides:\n  esbuild: 0.1.0\n`,
  ]) {
    expect(releasePolicyOnly(before, reconcileWorkspace(before)), JSON.stringify(before)).toBe(
      false,
    );
  }
});

test("hosted: the install child gets the allow-listed environment only, no proxy or credential", async () => {
  hosted();
  sharedSet();
  vi.stubEnv("HTTPS_PROXY", "http://user:secret@proxy.example:3128");
  vi.stubEnv("npm_config_https_proxy", "http://user:secret@proxy.example:3128");
  vi.stubEnv("ANTHROPIC_API_KEY", "sk-test-secret");
  // Without a proxy pnpm could not fetch the version an older app names: the image says to use its own.
  vi.stubEnv("pnpm_config_pm_on_fail", "ignore");
  const { dir, envs } = app();
  state.workspace = BEFORE + POLICY;
  await update(dir);
  const names = new Set(envs().flat());
  expect(names.has("pnpm_config_pm_on_fail")).toBe(true);
  for (const name of names) expect(name).not.toMatch(/proxy|secret|key|token|password/i);
  expect(names.has("pnpm_config_virtual_store_dir")).toBe(false);
});
