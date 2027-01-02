// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and reads what the kit writes
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and reads what the kit writes
import { tmpdir } from "node:os";
// biome-ignore lint/correctness/noNodejsModules: the test runs on Node and reads what the kit writes
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// The kit's next-due.server.ts, as the generated apps get it (a path the build does not follow).
const path: string = "../templates/src/kit/next-due.server.ts";
interface Kit {
  nextDue(clock: string, at: number | undefined | "starting"): void;
  daily(run: () => Promise<void>, now?: number): Promise<number>;
}
let dir: string;
/** The app's process, started anew: nothing is kept but its data. */
const started = async (): Promise<Kit> => {
  vi.resetModules();
  return (await import(path)) as Kit;
};
const due = () => JSON.parse(readFileSync(join(dir, "next-due.json"), "utf8"));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "next-due-"));
  vi.stubEnv("DATA_DIR", dir);
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

test("the earliest time of every clock is kept in the data folder, and written only when it changes", async () => {
  const { nextDue } = await started();
  const [early, late] = ["2027-01-02T08:00:00.000Z", "2027-01-03T08:00:00.000Z"];
  nextDue("timers", "starting");
  nextDue("daily", Date.parse(late));
  expect(existsSync(join(dir, "next-due.json")), "not while a clock has not said its own").toBe(
    false,
  );
  nextDue("timers", Date.parse(early));
  expect(due()).toEqual({ v: 1, next: early });
  // The same time is not written again.
  rmSync(join(dir, "next-due.json"));
  nextDue("timers", Date.parse(early));
  expect(existsSync(join(dir, "next-due.json"))).toBe(false);
  nextDue("timers", undefined);
  expect(due()).toEqual({ v: 1, next: late });
  nextDue("daily", undefined);
  expect(due()).toEqual({ v: 1, next: null });
  rmSync(join(dir, "next-due.json"));
  nextDue("daily", undefined);
  expect(existsSync(join(dir, "next-due.json"))).toBe(false);
});

test("a daily job keeps its hour over nightly restarts, and runs once for the days an app was down", async () => {
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const first = Date.parse("2027-01-01T10:00:00Z");
  const ran: string[] = [];
  /** The server starts, and looks a minute later. */
  const start = async (now: number) => {
    const { daily } = await started();
    return daily(async () => void ran.push(new Date(now).toISOString().slice(0, 16)), now);
  };
  expect(await start(first)).toBe(first + DAY);
  // Restarted every night at 02:00: a day from each start would never come.
  for (let night = 0; night < 3; night++) {
    const restart = first + 16 * HOUR + night * DAY;
    const next = await start(restart);
    expect(next).toBe(first + (night + 1) * DAY);
    // The same process, when its time has come.
    expect(await start(next)).toBe(next + DAY);
  }
  expect(ran).toEqual(["2027-01-02T10:00", "2027-01-03T10:00", "2027-01-04T10:00"]);
  // Asleep for three days and a half: once, and then at its own hour.
  expect(await start(first + 6.5 * DAY)).toBe(first + 7 * DAY);
  expect(ran).toHaveLength(4);
  expect(await start(first + 6.6 * DAY)).toBe(first + 7 * DAY);
  expect(ran).toHaveLength(4);
});

test("a daily job that stops the process is not run again that day; a file that cannot be read starts over", async () => {
  const now = Date.parse("2027-01-05T10:00:00Z");
  const DAY = 86_400_000;
  writeFileSync(
    join(dir, "daily-jobs.json"),
    JSON.stringify({ v: 1, ran: "2027-01-04T09:00:00Z" }),
  );
  const { daily } = await started();
  await expect(daily(() => Promise.reject(new Error("stopped")), now)).rejects.toThrow("stopped");
  let runs = 0;
  const count = async () => void runs++;
  expect(await daily(count, now + 1000)).toBe(Date.parse("2027-01-06T09:00:00Z"));
  expect(runs).toBe(0);
  for (const odd of [
    "",
    "null",
    "{}",
    '{"v":1,"ran":"soon"}',
    '{"v":1,"ran":"2031-01-01T00:00:00Z"}',
  ]) {
    writeFileSync(join(dir, "daily-jobs.json"), odd);
    expect(await daily(count, now), odd).toBe(now + DAY);
  }
  expect(runs).toBe(0);
});
