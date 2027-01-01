// Smithable app kit: what went wrong, in codes (docs/design/logging.md §3.4). Beside an error's own
// line the app log gets a fault line: a kind and a place, both from the lists here and nothing
// else, so that it can be counted without reading what the error says. It is sent nowhere.

/**
 * Each place that reports a fault, and its kind. A reader of the log checks a line against this
 * list, also one written by an older version: places are added, never renamed or taken away.
 */
export const FAULTS = {
  "own-code": "own-code",
  function: "unforeseen",
  request: "unforeseen",
  save: "save-failed",
  "import.record": "save-failed",
  "import.after": "follow-up-failed",
  "action.tell": "not-queued",
  "outbox.send": "not-sent",
  "outbox.result": "not-recorded",
  "mail.send": "mail-failed",
  "mail.settings": "setting-wrong",
  "contact.mail": "mail-failed",
  "contact.activity": "not-recorded",
  "review.mail": "mail-failed",
  "sign-in.code": "mail-failed",
  "text.send": "text-failed",
  "text.settings": "setting-wrong",
  "call.send": "call-failed",
  "incoming.call": "incoming-failed",
  "incoming.activity": "not-recorded",
  "payment.verify": "payment-failed",
  "payment.call": "payment-failed",
  "payment.mismatch": "payment-mismatch",
  "payment.ask": "payment-failed",
  "payment.checkout": "payment-failed",
  "payment.after": "follow-up-failed",
  "payment.refund": "payment-failed",
  "payment.hold": "payment-failed",
  "file.store": "file-failed",
  "file.settings": "setting-wrong",
  "ask.model": "ai-failed",
  "timer.run": "timer-failed",
  "timer.tick": "timer-failed",
  "daily.job": "job-failed",
  "daily.look": "job-failed",
  "clocks.start": "clocks-failed",
  "next-due.save": "upkeep-failed",
  "next-due.timers": "upkeep-failed",
  "trash.empty": "upkeep-failed",
  "activity.prune": "upkeep-failed",
  "files.clean": "upkeep-failed",
  "live.event": "upkeep-failed",
} as const;
export type Place = keyof typeof FAULTS;

/** What the database or the disk says by its code, wherever it happens: its kind comes first. */
export const STORAGE_FAULTS = {
  "disk-full": /^(SQLITE_FULL|ENOSPC)/,
  "database-damaged": /^SQLITE_(CORRUPT|NOTADB)/,
  "database-unwritable": /^SQLITE_(READONLY|IOERR|CANTOPEN)/,
  "database-busy": /^SQLITE_(BUSY|LOCKED)/,
} as const;

function storageKind(error: unknown): string | undefined {
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: { code?: unknown } };
  const said = String(code ?? cause?.code);
  return Object.entries(STORAGE_FAULTS).find(([, codes]) => codes.test(said))?.[0];
}

/** So many lines of one fault in a minute; the rest of that minute are one line with their number. */
const LINES = 5;
const MINUTE = 60_000;
const counts = new Map<string, number>();

/** Writes the fault line. `error` is only looked at for the database's own code. */
export function fault(place: Place, error?: unknown): void {
  const kind = storageKind(error) ?? FAULTS[place];
  const line = (more?: number) =>
    process.stderr.write(
      `${JSON.stringify({ time: new Date().toISOString(), log: "fault", kind, place, more })}\n`,
    );
  const key = `${kind} ${place}`;
  const count = (counts.get(key) ?? 0) + 1;
  counts.set(key, count);
  if (count <= LINES) line();
  if (count > 1) return;
  setTimeout(() => {
    const more = (counts.get(key) ?? 0) - LINES;
    counts.delete(key);
    if (more > 0) line(more);
  }, MINUTE).unref?.();
}
