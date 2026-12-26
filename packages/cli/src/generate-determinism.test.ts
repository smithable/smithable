import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  type GeneratedFile,
  type GenerateOptions,
  generateApp,
  kitSummary,
} from "@smithable/adapter-tanstack";
import { lookImpact, sameLookTheme, themeNamed } from "@smithable/core";
import { afterAll, describe, expect, test, vi } from "vitest";
import { generate } from "./generate.js";

// The same project gives the same bytes: every example, made by `smithable generate` itself, so
// with all the files it has (texts, look, samples, sample users, its own pages). No example has
// another language, a theme of its own or a plugin yet: the app of `OWN` has all three.
vi.mock("@smithable/adapter-tanstack", async (original) => {
  const real = await original<typeof import("@smithable/adapter-tanstack")>();
  return { ...real, generateApp: vi.fn(real.generateApp) };
});
const compiler = await vi.importActual<typeof import("@smithable/adapter-tanstack")>(
  "@smithable/adapter-tanstack",
);

const repo = resolve(import.meta.dirname, "../../..");
// The examples' own files, as git knows them: an install, data or an app generated in one is not.
const own = execFileSync("git", ["ls-files", "-z", "examples"], { cwd: repo, encoding: "utf8" })
  .split("\0")
  .filter(Boolean)
  .map((path) => path.slice("examples/".length));
const examples = own.flatMap((path) => /^([^/]+)\/smithable\.yml$/.exec(path)?.[1] ?? []);
/** The custom-code fixture, which has a plugin, with a second language and a theme of its own. */
const OWN = "a language, a theme and a plugin";
const fixture = join(repo, "scripts/fixtures/custom-code");
const added = {
  "smithable.content.yml":
    "smithableContent: 0.1\nlanguage: en\nlanguages: [sv]\nmodels: { Customer: { label: Client, pluralLabel: Clients } }\n",
  "smithable.content.sv.yml":
    "smithableContent: 0.1\nmodels: { Customer: { label: Kund, pluralLabel: Kunder } }\n",
  "smithable.ux.yml": "smithableUx: 0.1\ntheme: { preset: harbour }\n",
  "themes/harbour.yml": `smithableTheme: 0.1
name: harbour
fonts: { body: Nunito Sans, heading: Fraunces }
radius: 12px
shadow: soft
light: { primary: "#2f6b3a", background: "#f6f8f4", foreground: "#1f2a1f" }
dark: { primary: "#8fd19a", background: "#141a14", foreground: "#e6ece4" }
`,
};
const root = mkdtempSync(join(tmpdir(), "smithable-determinism-"));
const here = join(root, "here");
const elsewhere = join(root, "elsewhere");
let other: ChildProcess | undefined;
afterAll(async () => {
  if (other?.kill()) await once(other, "exit");
  rmSync(root, { recursive: true, force: true });
});

/** An example's own files, copied to a folder. */
function copy(name: string, to: string) {
  if (name === OWN) {
    cpSync(fixture, join(to, name), { recursive: true });
    for (const [path, text] of Object.entries(added)) {
      mkdirSync(dirname(join(to, name, path)), { recursive: true });
      writeFileSync(join(to, name, path), text);
    }
    return;
  }
  for (const path of own.filter((path) => path.startsWith(`${name}/`)))
    cpSync(join(repo, "examples", path), join(to, path));
}

type Input = [ir: Parameters<typeof generateApp>[0], options: GenerateOptions];
interface Made {
  input: Input;
  files: GeneratedFile[];
}
const made = new Map<string, Made>();

/** An example made by `smithable generate`: once, in the first test that asks for it. */
async function madeOf(name: string): Promise<Made> {
  const before = made.get(name);
  if (before) return before;
  copy(name, here);
  vi.mocked(generateApp).mockClear();
  const said: string[] = [];
  const io = { out: () => {}, err: (text: string) => void said.push(text) };
  const code = await generate(join(here, name), io, { tools: false, force: false });
  const [call] = vi.mocked(generateApp).mock.calls;
  const [result] = vi.mocked(generateApp).mock.results;
  if (code !== 0 || !call || !result)
    throw new Error(`${name} was not generated: ${said.join("")}`);
  const now = { input: call as Input, files: result.value };
  made.set(name, now);
  return now;
}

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

/** Who waits for the other machine's word on an example, by its folder. */
const waiting = new Map<string, (said: unknown) => void>();

/** A machine in another time zone and language: a process, since Node reads the language once, when
 * it starts. Danish sorts "aa" last, and Kiritimati is 14 hours ahead of UTC. */
function otherMachine(): ChildProcess {
  const module = new URL("../dist/generate.js", import.meta.url).href;
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { generate } = await import(${JSON.stringify(module)});
      process.on("message", async (dir) => {
        const said = [];
        const io = { out() {}, err: (text) => said.push(text) };
        const code = await generate(dir, io, { tools: false, force: false }).catch(String);
        const { locale, timeZone } = new Intl.DateTimeFormat().resolvedOptions();
        const first = ["aa", "z"].sort((a, b) => a.localeCompare(b))[0];
        process.send([dir, code === 0 ? [locale, timeZone, first] : [code, ...said]]);
      });`,
    ],
    {
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: { ...process.env, TZ: "Pacific/Kiritimati", LC_ALL: "da_DK.UTF-8", LANG: "da_DK.UTF-8" },
    },
  );
  child.on("message", (word) => {
    const [dir, said] = word as [string, unknown];
    waiting.get(dir)?.(said);
  });
  child.on("exit", (code) => {
    for (const tell of waiting.values()) tell(`the other machine ended with ${code}`);
  });
  return child;
}

/** Makes an example on the other machine, one process for them all, and says which machine it was. */
function madeElsewhere(name: string): Promise<unknown> {
  copy(name, elsewhere);
  other ??= otherMachine();
  const dir = join(elsewhere, name);
  return new Promise((tell) => {
    waiting.set(dir, tell);
    other?.send(dir, (error) => error && tell(String(error)));
  });
}

describe.each([...examples, OWN])("%s", (name) => {
  test("frozen input gives the same files twice, and nothing is asked of the machine", async () => {
    const { input, files } = await madeOf(name);
    freeze(input);
    const again: GeneratedFile[][] = [];
    const asked = askedOfTheMachine(() => {
      again.push(compiler.generateApp(...input), compiler.generateApp(...input));
    });
    expect(asked).toEqual([]);
    expect(again[0]).toEqual(files);
    expect(again[1]).toEqual(files);
  });

  test("a machine in another time zone and language writes the same bytes", async () => {
    await madeOf(name);
    expect(await madeElsewhere(name)).toEqual(["da-DK", "Pacific/Kiritimati", "z"]);
    const written = tree(join(here, name));
    const others = tree(join(elsewhere, name));
    expect([...others.keys()]).toEqual([...written.keys()]);
    expect(
      [...written].filter(([p, bytes]) => !others.get(p)?.equals(bytes)).map(([p]) => p),
    ).toEqual([]);
  });
});

test("the app of its own has Swedish texts, its theme's font and its plugin's file", async () => {
  const { files } = await madeOf(OWN);
  expect(files.map((f) => f.path)).toContain("src/generated/plugins/ledger/hooks.ts");
  expect(files.some((f) => f.content.includes("Kunder"))).toBe(true);
  expect(files.some((f) => f.path.endsWith(".css") && f.content.includes("Fraunces"))).toBe(true);
});

test("a plugin whose files differ from one making to the next is refused by its name", async () => {
  const { input } = await madeOf(OWN);
  const [ir, options] = input;
  const RealDate = Date;
  const realNow = Date.now;
  let runs = 0;
  const made = (content: () => string, path = () => "hooks.ts") =>
    compiler.generateApp(ir, {
      ...options,
      plugins: (options.plugins ?? []).map((plugin) => ({
        ...plugin,
        generate: () => [
          { path: `src/generated/plugins/${plugin.key}/${path()}`, content: content() },
        ],
      })),
    });
  for (const content of [
    () => `// Made ${new Date().toISOString().slice(0, 10)}\n`,
    () => `// Made ${Date().slice(0, 15)}\n`,
    () => `// Made ${new Date(Date.now()).getFullYear()}\n`,
    () => `// ${Math.random()}\n`,
    () => `// Run ${++runs}\n`,
    () => (new Date().getFullYear() > 2026 ? "// From 2027\n" : ""),
  ])
    expect(() => made(content), String(content)).toThrow(
      /^The ledger plugin does not write the same src\/generated\/plugins\/ledger\/hooks\.ts twice/,
    );
  expect(() =>
    made(
      () => "",
      () => `${++runs}.ts`,
    ),
  ).toThrow(/^The ledger plugin does not write/);
  // A date the spec has is no date of the machine's.
  expect(() => made(() => `// ${new Date("2026-01-02T03:04:05Z").toISOString()}\n`)).not.toThrow();
  // Nor is the way a library tells a date from another value, whichever Date it kept.
  expect(() =>
    made(() => `// ${new Date(0).constructor === Date} ${new Date(0).constructor === RealDate}\n`),
  ).not.toThrow();
  // Nor is a plugin that waits a moment, which must come to an end on the days compared.
  expect(() =>
    made(() => {
      for (const start = Date.now(); Date.now() - start < 5; );
      return "";
    }),
  ).not.toThrow();
  // Nor one that sets the clock itself and puts it back, or has a date class of its own.
  class Day extends Date {
    text = () => this.toISOString().slice(0, 10);
  }
  expect(() =>
    made(() => {
      const kept = Date.now;
      Date.now = () => 0;
      try {
        const day = new (class extends Date {})(Date.now());
        return `// ${day.toISOString()} ${day instanceof Date} ${new Day(0).text()}\n`;
      } finally {
        Date.now = kept;
      }
    }),
  ).not.toThrow();
  expect(Date.now).toBe(realNow);
  const withFiles = (generate: () => { path: string; content: string }[]) =>
    compiler.generateApp(ir, {
      ...options,
      plugins: (options.plugins ?? []).map((plugin) => ({ ...plugin, generate })),
    });
  const path = "src/generated/plugins/ledger/hooks.ts";
  // One file object kept and changed, and one path written twice with other contents the next time.
  const kept = { path, content: "" };
  expect(() =>
    withFiles(() => {
      kept.content = `// ${++runs}\n`;
      return [kept];
    }),
  ).toThrow(/^The ledger plugin does not write/);
  expect(() =>
    withFiles(() => [
      { path, content: `// ${++runs}\n` },
      { path, content: "" },
    ]),
  ).toThrow(/^The ledger plugin does not write/);
  // A date the plugin keeps from its first run is the real one, not one of the days compared.
  let first = 0;
  const year = made(() => {
    first ||= new Date().getFullYear();
    return `// ${first}\n`;
  }).find((f) => f.path === path);
  expect(year?.content).toContain(`// ${new Date().getFullYear()}\n`);
  // A plugin that returns nothing fails, and is not taken for one without files.
  expect(() => withFiles(() => undefined as never)).toThrow();
  // The clock is put back when the plugin fails on the other day.
  expect(() =>
    made(() => {
      if (Date !== RealDate) throw new Error("not on this day");
      return "";
    }),
  ).toThrow("not on this day");
  expect(Date).toBe(RealDate);
  expect(Date.now).toBe(realNow);
});

test("comparing looks and listing the kit ask nothing of the machine", async () => {
  const theme = themeNamed("modern");
  for (const name of examples) await madeOf(name);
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
