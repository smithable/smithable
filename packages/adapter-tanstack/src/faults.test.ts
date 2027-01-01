import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

vi.mock("@tanstack/react-router", () => ({ redirect: () => undefined }));

// The kit's modules, as the generated apps get them (paths the build does not follow).
const faultsPath: string = "../templates/src/kit/faults.server.ts";
const logPath: string = "../templates/src/kit/log.server.ts";
const tracePath: string = "../templates/src/kit/trace.server.ts";
const refusalPath: string = "../templates/src/kit/refusal.ts";
const accessPath: string = "../templates/src/kit/access.ts";
const { FAULTS, STORAGE_FAULTS } = (await import(faultsPath)) as {
  FAULTS: Record<string, string>;
  STORAGE_FAULTS: Record<string, RegExp>;
};
const { log, refusal, unforeseen, watched } = (await import(logPath)) as {
  log: Record<
    "warn" | "error",
    (message: string, values?: Record<string, unknown>, place?: string, error?: unknown) => void
  >;
  refusal(error: unknown): Error;
  unforeseen(error: unknown): boolean;
  watched<T>(run: () => Promise<T>): Promise<T>;
};
const { traced } = (await import(tracePath)) as {
  traced(r: Request, address: undefined, run: () => Promise<Response>): Promise<Response>;
};
const { BadInput } = (await import(refusalPath)) as { BadInput: new (m: string) => Error };
const { AccessDenied, Conflict } = (await import(accessPath)) as {
  AccessDenied: new (signedIn: boolean) => Error;
  Conflict: new (m: string) => Error;
};

let written: Record<string, unknown>[];
const faults = () => written.filter((l) => l.log === "fault");
beforeEach(() => {
  vi.useFakeTimers();
  written = [];
  const keep = (chunk: unknown) => {
    for (const l of String(chunk).split("\n").filter(Boolean)) written.push(JSON.parse(l));
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(keep);
  vi.spyOn(process.stderr, "write").mockImplementation(keep);
});
afterEach(() => {
  // The minute's counts end, so no test counts on another's.
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** The arguments of each call of `name` in a source, also one inside a generator's template. */
function calls(source: string, name: string): string[] {
  const found: string[] = [];
  for (let at = source.indexOf(name); at >= 0; at = source.indexOf(name, at + 1)) {
    let depth = 0;
    let quote = "";
    for (let i = at + name.length - 1; i < source.length; i++) {
      const c = source[i] as string;
      if (c === "\\") i++;
      else if (quote) quote = c === quote ? "" : quote;
      else if (c === '"' || c === "'" || c === "`") quote = c;
      else if ("({[".includes(c)) depth++;
      else if (")}]".includes(c) && --depth === 0) {
        found.push(source.slice(at + name.length, i));
        break;
      }
    }
  }
  return found;
}

test("each error the kit and the generated code log names a place of the list, and each place is used", () => {
  const own = import.meta.glob("./**/*.ts", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  const kit = Object.entries(TEMPLATES).filter(([file]) => /\.tsx?$/.test(file));
  const files = [...Object.entries(own), ...kit].filter(
    ([file]) => !/faults\.server|\.(gen|test)\.ts$/.test(file),
  );
  const places = new Set<string>();
  let errors = 0;
  for (const [file, source] of files) {
    for (const call of calls(source, "log.error(")) {
      errors++;
      const place = /,\s*"([\w.-]+)",?(?:\s*\w+,?)?\s*$/.exec(call)?.[1];
      expect(Object.keys(FAULTS), `${file}: log.error(${call})`).toContain(place);
      expect(place, file).not.toBe("own-code");
    }
    for (const place of Object.keys(FAULTS)) if (source.includes(`"${place}"`)) places.add(place);
  }
  expect(errors).toBeGreaterThan(40);
  expect(Object.keys(FAULTS).filter((place) => !places.has(place))).toEqual([]);
  // Codes, never words.
  for (const code of [...Object.entries(FAULTS).flat(), ...Object.keys(STORAGE_FAULTS)])
    expect(code).toMatch(/^[a-z][a-z.-]{2,29}$/);
});

test("a made-up name in an error, a table, a page and an address is in no fault line", async () => {
  const name = "Rebecca";
  const database = Object.assign(new Error(`no such table: ${name}`), { code: "SQLITE_ERROR" });
  refusal(database);
  log.error(`${name} failed`, { error: new Error(name), [name]: name, place: name, kind: name });
  log.warn(
    "A mail could not be sent",
    { mail: 1, error: `550 ${name}@example.com is unknown` },
    "mail.send",
  );
  await traced(new Request(`http://app.test/${name}?q=${name}`), undefined, () =>
    watched(async () => JSON.parse(name)),
  ).catch(() => undefined);
  expect(faults().map((l) => [l.kind, l.place])).toEqual([
    ["save-failed", "save"],
    ["own-code", "own-code"],
    ["mail-failed", "mail.send"],
    ["unforeseen", "function"],
  ]);
  expect(JSON.stringify(faults())).not.toMatch(/rebecca/i);
  for (const line of faults())
    expect(Object.keys(line).sort()).toEqual(["kind", "log", "place", "time"]);
  // The unforeseen is logged without its message, which quotes what was sent.
  const unforeseenLine = written.find((l) => l.message === "A function of the app failed");
  expect(JSON.stringify(unforeseenLine)).not.toContain(name);
  expect(unforeseenLine).toMatchObject({ error: { name: "SyntaxError" } });
  expect(unforeseenLine).toMatchObject({
    error: { at: expect.arrayContaining([expect.stringMatching(/JSON\.parse|faults\.test/)]) },
  });
  // What an error the kit knows says is still there for whoever runs the app.
  expect(JSON.stringify(written)).toContain(name);
});

test("an app in a loop writes five fault lines in a minute, then one with a number", () => {
  for (let i = 0; i < 1000; i++) log.error("Again", { error: new Error(`${i}`) }, "timer.run");
  log.error("Another", {}, "daily.job");
  expect(faults()).toHaveLength(6);
  vi.advanceTimersByTime(60_000);
  expect(faults()).toHaveLength(7);
  expect(faults().at(-1)).toMatchObject({ kind: "timer-failed", place: "timer.run", more: 995 });
  // A new minute counts anew.
  log.error("Again", {}, "timer.run");
  expect(faults().at(-1)).not.toHaveProperty("more");
  expect(faults()).toHaveLength(8);
});

test("what the disk and the database say comes first, also behind another error", () => {
  const said = (code: string) => Object.assign(new Error("x"), { code });
  log.error("x", { error: said("SQLITE_FULL") }, "timer.run");
  log.error("x", { error: said("ENOSPC") }, "file.store");
  log.error("x", { error: new Error("Failed query", { cause: said("SQLITE_CORRUPT_INDEX") }) });
  log.error("x", { error: said("SQLITE_READONLY_DBMOVED") }, "save");
  log.error("x", { error: said("SQLITE_BUSY_SNAPSHOT") }, "outbox.result");
  log.error("x", { error: said("SQLITE_CONSTRAINT") }, "save");
  // The values hold only words of it.
  log.error("x", { error: "its code" }, "outbox.result", said("SQLITE_FULL"));
  expect(faults().map((l) => `${l.kind} ${l.place}`)).toEqual([
    "disk-full timer.run",
    "disk-full file.store",
    "database-damaged own-code",
    "database-unwritable save",
    "database-busy outbox.result",
    "save-failed save",
    "disk-full outbox.result",
  ]);
});

test("a function's unforeseen error is logged once and goes on; what the app means to say is not", async () => {
  const broken = new TypeError("x is undefined");
  // A note about it that is no fault does not hide it.
  log.warn("Odd", { error: broken });
  written = [];
  await expect(
    watched(() =>
      watched(async () => {
        throw broken;
      }),
    ),
  ).rejects.toBe(broken);
  expect(written.map((l) => l.log)).toEqual(["app", "fault"]);
  expect(written[0]).toMatchObject({ level: "error", error: { name: "TypeError" } });
  // One the kit has logged itself is not logged again.
  const known = Object.assign(new Error("full"), { code: "SQLITE_FULL" });
  await watched(async () => {
    log.error("The trash could not be emptied", { error: known }, "trash.empty");
    throw known;
  }).catch(() => undefined);
  expect(written.map((l) => l.log)).toEqual(["app", "fault", "app", "fault"]);
  written.splice(2);
  const meant = [
    new Error("You cannot remove the last administrator."),
    new BadInput("Name is required."),
    new Conflict("taken:email"),
    new AccessDenied(true),
    Object.assign(new Error("[]"), { name: "ZodError", cause: undefined }),
    Object.assign(new Error("No"), { name: "APIError", status: "UNAUTHORIZED", statusCode: 401 }),
    new DOMException("left", "AbortError"),
    { isNotFound: true },
    new Response(null, { status: 302 }),
  ];
  for (const error of meant) {
    expect(unforeseen(error), String(error)).toBe(false);
    await expect(watched(() => Promise.reject(error))).rejects.toBe(error);
  }
  expect(written).toHaveLength(2);
  expect(unforeseen(new Error("Failed query", { cause: new Error("disk") }))).toBe(true);
  expect(unforeseen(Object.assign(new Error("gone"), { code: "ENOENT" }))).toBe(true);
});

test("a failed query is logged by its code and place, without its values", async () => {
  const cause = Object.assign(new Error("no such column"), { code: "SQLITE_ERROR" });
  const query = new Error("Failed query: insert\nparams: Rebecca,\n    at Rebecca", { cause });
  await watched(() => Promise.reject(query)).catch(() => undefined);
  expect(written[0]).toMatchObject({ error: { name: "Error", code: "SQLITE_ERROR" } });
  expect(JSON.stringify(written)).not.toMatch(/Rebecca|insert/);
  expect(await watched(async () => written)).toBe(written);
  // Its message changed since: the stack still has the old one, so nothing of the stack is kept.
  const changed = new TypeError("no\n    at Rebecca");
  expect(changed.stack).toContain("Rebecca");
  changed.message = "changed";
  await watched(() => Promise.reject(changed)).catch(() => undefined);
  expect(JSON.stringify(written)).not.toContain("Rebecca");
});

test("an answer of 500 that nothing told of is a fault; one already told of is not another", async () => {
  const answer = (status: number, before = () => {}) =>
    traced(new Request("http://app.test/"), undefined, async () => {
      before();
      return new Response("", { status });
    });
  await answer(500);
  await answer(500, () => log.error("x", {}, "file.store"));
  await answer(503);
  await answer(404);
  await answer(200);
  expect(faults().map((l) => l.place)).toEqual(["request", "file.store"]);
});
