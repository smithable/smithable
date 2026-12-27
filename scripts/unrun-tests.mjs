// Fails for a test file that nothing runs (`pnpm lint` runs it). A test file is run by the local gate's
// commands or main's full check (a list in package.json, scripts/full-groups.mjs), by Vitest
// (vitest.config.ts, or an import by a test it runs), or in a generated app: an example's own code in
// its walk, and the fixtures scripts/typecheck-app.sh tests. One that is meant to be run by hand says so
// in the comment at its top: "// Run by hand: <why>".
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, matchesGlob, posix } from "node:path";
import { matrices } from "./full-groups.mjs";

const TEST = /\.test\.[cm]?[jt]sx?$/;
const EVERY_PART = { selection: true, burst: true, lockage: true, browser: true };

/** The test files named in the commands, following `pnpm <script>` into package.json's scripts. */
export function named(commands, scripts) {
  const files = new Set();
  const followed = new Set();
  const follow = (command) => {
    for (const word of command.split(/\s+/)) if (TEST.test(word)) files.add(word);
    for (const [, name] of command.matchAll(/\bpnpm (?:run )?([\w:-]+)/g))
      if (Object.hasOwn(scripts, name) && !followed.has(name)) {
        followed.add(name);
        follow(scripts[name]);
      }
  };
  for (const command of commands) follow(command);
  return files;
}

/** The test files a test file imports: `import("…")`, also by a constant that holds the path. */
export function imported(file, text) {
  return [...text.matchAll(/\bimport\((?:"([^"]+)"|(\w+))\)/g)]
    .map(([, path, name]) =>
      name ? new RegExp(`\\bconst ${name}(?:: string)? = "([^"]+)"`).exec(text)?.[1] : path,
    )
    .filter((path) => path?.startsWith(".") && TEST.test(path))
    .map((path) => posix.join(posix.dirname(file), path));
}

/** Whether the comment a file begins with says why it is run by hand. */
export const byHand = (text) => /^\/\/ Run by hand: \S/m.test(/^(?:(?:\/\/.*)?\n)*/.exec(text)[0]);

/**
 * The test files that nothing runs.
 * @param {string[]} files the repository's files
 * @param {(file: string) => string} read
 * @param {{ lists: Set<string>, vitest: { include: string[], exclude?: string[] }, fixtures: string[] }} by
 */
export function unrun(files, read, { lists, vitest, fixtures }) {
  const tests = files.filter((f) => TEST.test(f));
  const matches = (file, globs = []) => globs.some((glob) => matchesGlob(file, glob));
  const units = tests.filter((f) => matches(f, vitest.include) && !matches(f, vitest.exclude));
  const run = new Set([...lists, ...units, ...units.flatMap((f) => imported(f, read(f)))]);
  // A generated app's own Vitest takes src/**/*.test.ts; an example brings only its src/custom.
  const inApp = (f) =>
    /^examples\/[^/]+\/src\/custom\/.*\.test\.ts$/.test(f) ||
    fixtures.some((name) => matchesGlob(f, `scripts/fixtures/${name}/src/**/*.test.ts`));
  return tests.filter((f) => !run.has(f) && !inApp(f) && !byHand(read(f)));
}

/** The fixtures whose own tests typecheck-app.sh runs, from its one line that says so. */
export function testedFixtures(script) {
  const names = /=~ \^\(([\w|-]+)\)\$ \]\]; then \(.*pnpm test\)/.exec(script)?.[1];
  if (!names) throw new Error("scripts/typecheck-app.sh no longer says which fixtures it tests");
  return names.split("|");
}

if (import.meta.main) {
  const repo = join(import.meta.dirname, "..");
  const read = (file) => readFileSync(join(repo, file), "utf8");
  const { scripts } = JSON.parse(read("package.json"));
  const parts = matrices("apps=none studio=yes visual=yes why=all", [], EVERY_PART).studio.include;
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  )
    .split("\0")
    .filter((f) => f && existsSync(join(repo, f)));
  const left = unrun([...new Set(files)], read, {
    lists: named(["pnpm check", ...parts.map((p) => p.run)], scripts),
    vitest: (await import("../vitest.config.ts")).default.test,
    fixtures: testedFixtures(read("scripts/typecheck-app.sh")),
  });
  if (left.length) {
    console.error(
      `unrun-tests: nothing runs ${left.join(", ")}. Add it to package.json's lint, or to vitest.config.ts when it needs the build; a test that is only run by hand says why at its top: "// Run by hand: <why>".`,
    );
    process.exit(1);
  }
}
