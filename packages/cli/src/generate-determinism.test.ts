import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  type GeneratedFile,
  type GenerateOptions,
  generateApp,
  kitSummary,
} from "@smithable/adapter-tanstack";
import { lookImpact, sameLookTheme, themeNamed } from "@smithable/core";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { generate } from "./generate.js";

// The same project gives the same bytes: every example, made by `smithable generate` itself, so
// with all the files it has (texts, look, samples, sample users, its own pages). No example has
// another language, a theme of its own or a plugin yet.
vi.mock("@smithable/adapter-tanstack", async (original) => {
  const real = await original<typeof import("@smithable/adapter-tanstack")>();
  return { ...real, generateApp: vi.fn(real.generateApp) };
});
const compiler = await vi.importActual<typeof import("@smithable/adapter-tanstack")>(
  "@smithable/adapter-tanstack",
);

const repo = resolve(import.meta.dirname, "../../..");
const examples = readdirSync(join(repo, "examples")).filter((name) =>
  existsSync(join(repo, "examples", name, "smithable.yml")),
);
const root = mkdtempSync(join(tmpdir(), "smithable-determinism-"));
const here = join(root, "here");
const elsewhere = join(root, "elsewhere");
afterAll(() => rmSync(root, { recursive: true, force: true }));

type Input = [ir: Parameters<typeof generateApp>[0], options: GenerateOptions];
const made = new Map<string, { input: Input; files: GeneratedFile[] }>();

beforeAll(async () => {
  for (const at of [here, elsewhere]) {
    mkdirSync(at);
    for (const name of examples)
      cpSync(join(repo, "examples", name), join(at, name), { recursive: true });
  }
  for (const name of examples) {
    vi.mocked(generateApp).mockClear();
    const said: string[] = [];
    const io = { out: () => {}, err: (text: string) => void said.push(text) };
    const code = await generate(join(here, name), io, { tools: false, force: false });
    const [call] = vi.mocked(generateApp).mock.calls;
    const [result] = vi.mocked(generateApp).mock.results;
    if (code !== 0 || !call || !result)
      throw new Error(`${name} was not generated: ${said.join("")}`);
    made.set(name, { input: call as Input, files: result.value });
  }
});

/** Frozen all the way down, so that a change to it throws. A Map or a Set cannot be. */
function freeze(value: unknown, seen = new Set<unknown>()): void {
  if (value === null || typeof value !== "object" || seen.has(value)) return;
  if (value instanceof Map || value instanceof Set)
    throw new Error("The generator's input has a Map or a Set, which freezing does not protect.");
  seen.add(value);
  Object.freeze(value);
  for (const inner of Object.values(value)) freeze(inner, seen);
}

/** What `run` asks the machine for: the time, a random value, or its language. */
function askedOfTheMachine(run: () => void): string[] {
  const asked = new Set<string>();
  const restore: (() => void)[] = [];
  /** Puts `change`'s version of a function in its place, for as long as `run` runs. */
  const replace = (owner: object, key: string, change: (real: never) => unknown) => {
    const was = Object.getOwnPropertyDescriptor(owner, key);
    const real = (owner as Record<string, unknown>)[key];
    Object.defineProperty(owner, key, {
      value: change(real as never),
      configurable: true,
      writable: true,
    });
    restore.push(() => {
      if (was) Object.defineProperty(owner, key, was);
      else delete (owner as Record<string, unknown>)[key];
    });
  };
  type Callable = (...args: unknown[]) => unknown;
  /** Notes a call for which `asks` is true. */
  const watch = (owner: object, key: string, name: string, asks = (_: unknown[]) => true) =>
    replace(
      owner,
      key,
      (real: Callable) =>
        new Proxy(real, {
          apply(target, self, args) {
            if (asks(args)) asked.add(name);
            return Reflect.apply(target, self, args);
          },
          construct(target, args, self) {
            if (asks(args)) asked.add(name);
            return Reflect.construct(target, args, self);
          },
        }),
    );
  const noLanguage = (at: number) => (args: unknown[]) =>
    args[at] === undefined || (Array.isArray(args[at]) && args[at].length === 0);

  watch(Date, "now", "Date.now");
  // `new Date(value)` reads no clock; `new Date()` does, and so does `Date()` with anything.
  replace(
    globalThis,
    "Date",
    (real: DateConstructor) =>
      new Proxy(real, {
        apply(target) {
          asked.add("Date()");
          return target();
        },
        construct(target, args, self) {
          if (args.length === 0) asked.add("new Date()");
          return Reflect.construct(target, args, self);
        },
      }),
  );
  watch(performance, "now", "performance.now");
  watch(Math, "random", "Math.random");
  watch(crypto, "randomUUID", "crypto.randomUUID");
  watch(crypto, "getRandomValues", "crypto.getRandomValues");
  watch(String.prototype, "localeCompare", "localeCompare", noLanguage(1));
  for (const key of ["toLocaleLowerCase", "toLocaleUpperCase"])
    watch(String.prototype, key, key, noLanguage(0));
  watch(Number.prototype, "toLocaleString", "Number toLocaleString", noLanguage(0));
  for (const key of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"])
    watch(Date.prototype, key, `Date ${key}`, noLanguage(0));
  for (const key of Object.getOwnPropertyNames(Intl))
    if (
      typeof (Intl as unknown as Record<string, unknown>)[key] === "function" &&
      /^[A-Z]/.test(key)
    )
      watch(Intl, key, `Intl.${key}`, noLanguage(0));
  try {
    run();
  } finally {
    for (const undo of restore.reverse()) undo();
  }
  return [...asked];
}

test("the watch sees the time, a random value and the machine's language, and nothing else", () => {
  const seen: [string, () => unknown][] = [
    ["Date.now", () => Date.now()],
    ["Date()", () => Date()],
    ["new Date()", () => new Date()],
    ["performance.now", () => performance.now()],
    ["Math.random", () => Math.random()],
    ["crypto.randomUUID", () => crypto.randomUUID()],
    ["crypto.getRandomValues", () => crypto.getRandomValues(new Uint8Array(1))],
    ["localeCompare", () => "a".localeCompare("b")],
    ["toLocaleLowerCase", () => "I".toLocaleLowerCase()],
    ["toLocaleUpperCase", () => "i".toLocaleUpperCase()],
    ["Number toLocaleString", () => (1000).toLocaleString()],
    ["Date toLocaleString", () => new Date(0).toLocaleString()],
    ["Date toLocaleDateString", () => new Date(0).toLocaleDateString()],
    ["Date toLocaleTimeString", () => new Date(0).toLocaleTimeString()],
    ["Intl.DateTimeFormat", () => new Intl.DateTimeFormat()],
    ["Intl.Collator", () => new Intl.Collator([])],
  ];
  for (const [name, ask] of seen) expect(askedOfTheMachine(ask), name).toEqual([name]);
  expect(
    askedOfTheMachine(() => {
      new Date("2026-01-01T00:00:00Z").toLocaleDateString("en", { timeZone: "UTC" });
      "a".localeCompare("b", "en");
      new Intl.NumberFormat("en").format(1000);
    }),
  ).toEqual([]);
});

describe.each(examples)("%s", (name) => {
  test("frozen input gives the same files twice, and nothing is asked of the machine", () => {
    const { input, files } = made.get(name) as { input: Input; files: GeneratedFile[] };
    freeze(input);
    const again: GeneratedFile[][] = [];
    const asked = askedOfTheMachine(() => {
      again.push(compiler.generateApp(...input), compiler.generateApp(...input));
    });
    expect(asked).toEqual([]);
    expect(again[0]).toEqual(files);
    expect(again[1]).toEqual(files);
  });
});

/** Every file under a folder, with its bytes. */
function tree(dir: string): Map<string, Buffer> {
  return new Map(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((path) => [path.slice(dir.length + 1), readFileSync(path)]),
  );
}

test("a machine in another time zone and language writes the same bytes", () => {
  // Of its own process: the language is read once, when Node starts. Danish sorts "aa" last, and
  // Kiritimati is 14 hours ahead of UTC.
  const module = new URL("../dist/generate.js", import.meta.url).href;
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { join } from "node:path";
      const { generate } = await import(${JSON.stringify(module)});
      const io = { out() {}, err: (text) => process.stderr.write(text) };
      const [root, ...names] = process.argv.slice(1);
      for (const name of names)
        if (await generate(join(root, name), io, { tools: false, force: false })) process.exit(1);
      const { locale, timeZone } = new Intl.DateTimeFormat().resolvedOptions();
      console.log(JSON.stringify([locale, timeZone, ["aa", "z"].sort((a, b) => a.localeCompare(b))[0]]));`,
      elsewhere,
      ...examples,
    ],
    {
      encoding: "utf8",
      env: { ...process.env, TZ: "Pacific/Kiritimati", LC_ALL: "da_DK.UTF-8", LANG: "da_DK.UTF-8" },
    },
  );
  expect(child.status, child.stderr).toBe(0);
  expect(JSON.parse(child.stdout)).toEqual(["da-DK", "Pacific/Kiritimati", "z"]);
  const written = tree(here);
  const other = tree(elsewhere);
  expect([...other.keys()]).toEqual([...written.keys()]);
  expect([...written].filter(([p, bytes]) => !other.get(p)?.equals(bytes)).map(([p]) => p)).toEqual(
    [],
  );
});

test("comparing looks and listing the kit ask nothing of the machine", () => {
  const theme = themeNamed("modern");
  const looks = [...made.values()].flatMap(({ input: [, { ux }] }) => (ux ? [ux] : []));
  if (!theme || looks.length < 2) throw new Error("no looks to compare");
  expect(
    askedOfTheMachine(() => {
      sameLookTheme(theme, { ...theme });
      for (const look of looks) lookImpact(look, looks[0] ?? look);
      kitSummary();
    }),
  ).toEqual([]);
});
