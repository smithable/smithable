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
const BEFORE =
  "allowBuilds:\n  better-sqlite3: true\n  esbuild: true\noverrides:\n  esbuild: 0.28.2\n";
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
    '{"files":{"generated.txt":"","smithable.lock":""}}',
  );
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\ntheme: { preset: modern }\n");
  writeFileSync(join(dir, "generated.txt"), "prior runtime\n");
  writeFileSync(
    join(dir, "smithable.lock"),
    JSON.stringify({ smithable: VERSION, stackPinsHash: "a".repeat(64) }),
  );
  writeFileSync(join(dir, "package.json"), '{"name":"fixture","version":"1.0.0"}\n');
  writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  writeFileSync(join(dir, "pnpm-workspace.yaml"), workspace);
  writeFileSync(join(dir, "node_modules/demo/index.cjs"), "module.exports = 1;\n");
  const log = join(root, "pnpm.log");
  writeFileSync(
    join(bin, "pnpm"),
    `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`,
    { mode: 0o755 },
  );
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
  ensureRepository(dir);
  return {
    dir,
    calls: () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[]),
    installs: () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as string[])
        .filter(([phase]) => phase === "install"),
  };
}

async function update(dir: string) {
  const io = captureIo();
  const code = await runOperation(dir, io, "applyTheme", theme, { yes: true });
  expect(code, io.stderr).toBe(0);
}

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
  const { dir, installs } = app();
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
  state.workspace = `${BEFORE.replace("esbuild: 0.28.2", "esbuild: 0.28.3")}${POLICY}`;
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
  const { dir, installs } = app();
  state.workspace = BEFORE + POLICY;
  state.other = { "package.json": '{"name":"fixture","version":"2.0.0"}\n' };
  await update(dir);
  expect(installs().map((args) => args.includes("--no-frozen-lockfile"))).toEqual([true]);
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
  expect(releasePolicyOnly(BEFORE, `${BEFORE.replace("0.28.2", "0.28.3")}${POLICY}`)).toBe(false);
  expect(releasePolicyOnly(BEFORE, `${BEFORE.replace("  esbuild: true\n", "")}${POLICY}`)).toBe(
    false,
  );
  expect(releasePolicyOnly(BEFORE, `overrides:\n  esbuild: 0.28.2\n${POLICY}`)).toBe(false);
  // A file that does not read as YAML on either side.
  expect(releasePolicyOnly("a: [", BEFORE + POLICY)).toBe(false);
  expect(releasePolicyOnly(BEFORE, "a: [")).toBe(false);
});

// What generate really writes (reconcileWorkspace), against what apps really have: the update must see
// the policy and nothing else, whatever shape the old file had.
test("reconcileWorkspace's own output of an old app's file is policy-only, and a real change is not", () => {
  const old = [
    "allowBuilds:\n  better-sqlite3: true\n  esbuild: true\n",
    "# ours\nallowBuilds:\n  esbuild: true # needed\noverrides:\n  esbuild: 0.27.0\n",
    "allowBuilds: { esbuild: true }\npackages:\n  - tools/*\n",
    "allowBuilds:\n  esbuild: true\nminimumReleaseAgeExclude:\n  - young-pkg@1.0.0 # pnpm wrote it\n  - '@scope/other@2.0.0'\n",
    "allowBuilds:\n  esbuild: true\nminimumReleaseAge: 60\nminimumReleaseAgeStrict: false\nminimumReleaseAgeExclude: [a@1.0.0]\n",
    "allowBuilds:\r\n  esbuild: true\r\n",
    "",
  ];
  for (const before of old) {
    const after = reconcileWorkspace(before);
    expect(after, before).toContain("minimumReleaseAge: 1440");
    expect(after).not.toContain("minimumReleaseAgeExclude");
    expect(releasePolicyOnly(before, after), JSON.stringify(before)).toBe(true);
  }
  // The scaffold a new app gets, and the same file reconciled, are the policy only.
  const template = kitSources["pnpm-workspace.yaml"] ?? "";
  expect(releasePolicyOnly(template, reconcileWorkspace(template))).toBe(true);
  expect(
    releasePolicyOnly(
      template.replace(/^#.*\n/gm, "").replace(/^minimumRelease.*\n/gm, ""),
      template,
    ),
  ).toBe(true);
  // A resolution input changed by the same generate run is not.
  const overridden = reconcileWorkspace(
    "allowBuilds:\n  esbuild: true\noverrides:\n  esbuild: 0.1.0\n",
  );
  expect(
    releasePolicyOnly("allowBuilds:\n  esbuild: true\noverrides:\n  esbuild: 0.1.0\n", overridden),
  ).toBe(false);
});
