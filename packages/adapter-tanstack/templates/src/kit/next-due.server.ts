// Smithable app kit: when the app next has something to do by itself, for a host that puts an app
// nobody visits to sleep (docs/design/timed-actions.md §5). Each clock says its next time, and the
// earliest stands in DATA_DIR/next-due.json: { "v": 1, "next": a time in UTC, or null }. The host
// may wake the app for it; one that never sleeps needs none of this.
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { log } from "./log.server";
import { dataDir } from "./visitor";

const DAY = 24 * 60 * 60 * 1000;
/** Each clock's next time: undefined when it has none, "starting" until it has said so once. */
const clocks = new Map<string, number | undefined | "starting">();
let saved: string | null | undefined;

/** Whole or not at all: a host may read the file while the app writes it, or after a power cut. */
function save(name: string, value: object): void {
  const file = join(dataDir, name);
  writeFileSync(`${file}.new`, JSON.stringify({ v: 1, ...value }));
  renameSync(`${file}.new`, file);
}

/** What a clock is next due at. The file is written when the earliest time changes, once every clock has said its own. */
export function nextDue(clock: string, at: number | undefined | "starting"): void {
  clocks.set(clock, at);
  const times = [...clocks.values()];
  if (times.includes("starting")) return;
  const first = Math.min(...times.filter((time) => typeof time === "number"));
  const next = Number.isFinite(first) ? new Date(first).toISOString() : null;
  if (next === saved) return;
  try {
    save("next-due.json", { next });
    saved = next;
  } catch (error) {
    log.error("When the app is next due could not be saved", { error }, "next-due.save");
  }
}

/** When the daily jobs last had their time, kept over restarts; undefined before the first. */
function lastDaily(): number | undefined {
  try {
    const ran = Date.parse(JSON.parse(readFileSync(join(dataDir, "daily-jobs.json"), "utf8")).ran);
    return Number.isFinite(ran) ? ran : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Runs the daily jobs when a day has passed since their last time, however often the app was
 * restarted or asleep meanwhile: once for all the days missed, and at the same hour again after
 * that. The first time is a day after the app first ran with them. Returns when they are next due.
 */
export async function daily(run: () => Promise<void>, now = Date.now()): Promise<number> {
  const last = lastDaily();
  // None yet, or a clock that was ahead: counted from now.
  const since = last === undefined || last > now ? now : last;
  const days = Math.floor((now - since) / DAY);
  const ran = since + days * DAY;
  // Saved before they run: a process that stops in them does not run them again the same day.
  if (ran !== last) save("daily-jobs.json", { ran: new Date(ran).toISOString() });
  if (days > 0) await run();
  return ran + DAY;
}
