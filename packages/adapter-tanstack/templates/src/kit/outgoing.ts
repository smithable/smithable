// Smithable app kit: the rules of outgoing mail (docs/design/integrations.md §4.1b) that need
// nothing but values: which change counts, and how long to wait before trying again.

const MINUTE = 60_000;

/** Whether the server was asked to stop (server.mjs): nothing more is begun, and it waits as due. */
export const stopping = (): boolean =>
  (globalThis as { [asked: symbol]: unknown })[Symbol.for("app.stopping")] === true;

/**
 * Whether an entry counts for what happened (`what`: created, deleted, changed or an action's
 * name). With a condition, a creation, deletion or action counts when the record fits it, and a
 * change when the record fits after it and did not before; an action's change is a change too.
 * With `fields`, a change counts only when one of them has another value than before.
 */
export function counts(
  when: string,
  what: string,
  fits: ((record: Record<string, unknown>) => boolean) | undefined,
  record: Record<string, unknown>,
  before?: Record<string, unknown>,
  fields?: string[],
): boolean {
  if (when === "changed") {
    if (what === "created" || what === "deleted") return false;
    if (fields && before && !fields.some((f) => !same(record[f], before[f]))) return false;
    return !fits || (fits(record) && !(before && fits(before)));
  }
  return what === when && (!fits || fits(record));
}

/** Whether two stored values are the same; a date by its instant. */
function same(a: unknown, b: unknown): boolean {
  return a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
}

/**
 * A sent mail's text as the outbox keeps it: each view or pay link's token cut, as the request
 * log cuts it (trace.server.ts), so the stored row and its backups open no record (T1323).
 */
export function withoutTokens(text: string): string {
  return text.replace(
    // Any 43 characters after /d/ or /p/, whatever follows: a token is never left whole, and a
    // stranger's link cut in a delivered mail's stored copy costs nothing.
    /\/([dp])\/[A-Za-z0-9_-]{43}/g,
    (_, kind: string) => `/${kind}/…`,
  );
}

/** The pause before the next try: a minute, then doubling, at most three hours. */
export function pauseAfter(tries: number): number {
  return Math.min(MINUTE * 2 ** Math.max(tries - 1, 0), 3 * 60 * MINUTE);
}

/**
 * A target's settings, e.g. statusFeed → OUTGOING_STATUSFEED_URL and OUTGOING_STATUSFEED_SECRET;
 * and the two that limit what it may be sent (notAllowed), OUTGOING_STATUSFEED_ONLY and _SINCE.
 */
export function targetSettings(target: string): {
  url: string;
  secret: string;
  only: string;
  since: string;
} {
  const name = `OUTGOING_${target.toUpperCase()}`;
  return {
    url: `${name}_URL`,
    secret: `${name}_SECRET`,
    only: `${name}_ONLY`,
    since: `${name}_SINCE`,
  };
}

/** Whether calls to a target are made: its address and secret are set. */
export function targetReady(target: string): boolean {
  const { url, secret } = targetSettings(target);
  return Boolean(process.env[url] && process.env[secret]);
}

/**
 * Why a call may not go to its target by the target's own limits, or nothing: `only`, the marks of
 * the entries that may be sent there, and `since`, the time from which on. Asked at each try, so a
 * call that waited is held to the limits of now. A limit that is set and says nothing, or cannot
 * be read, lets nothing through. Code's own call (`tell`) has a body of any form, which could claim
 * a mark or a time, so with either limit it is not sent; an action's own call has no mark.
 */
export function notAllowed(
  call: { entry: string; model: string | null; body: string },
  only: string | undefined,
  since: string | undefined,
): string | undefined {
  if (only === undefined && since === undefined) return undefined;
  if (call.model === null && call.entry === "tell")
    return "the target takes only calls of the outgoing section";
  let sent: { mark?: unknown; at?: unknown };
  try {
    sent = JSON.parse(call.body) ?? {};
  } catch {
    return "the call cannot be read";
  }
  if (
    only !== undefined &&
    (call.model === null ||
      typeof sent.mark !== "string" ||
      !only.split(/[\s,]+/).includes(sent.mark))
  )
    return "the entry is not one of those the target may be sent, as it is now or was then";
  if (since !== undefined) {
    // A date and a time with its zone: one without would be read in the machine's own.
    const from = /T.*(Z|[+-]\d\d:\d\d)$/.test(since) ? Date.parse(since) : Number.NaN;
    if (Number.isNaN(from)) return "the time from which the target may be sent cannot be read";
    if (!(typeof sent.at === "string" && Date.parse(sent.at) >= from))
      return "it happened before the time from which the target may be sent";
  }
  return undefined;
}

/** An IPv6 address written out in full (eight groups of four), so no short form slips past. */
function normalizeV6(address: string): string {
  // A zone ("fe80::1%eth0") names the interface, not the address.
  const ip = address.replace(/%.*$/, "");
  // Two "::" is no address: left as it is, so the check refuses it.
  if (!ip.includes(":") || (ip.match(/::/g) ?? []).length > 1) return ip;
  let parts = ip.toLowerCase().split(":");
  const last = parts[parts.length - 1];
  if (last?.includes(".")) {
    const v4 = last.split(".").map(Number);
    if (v4.length === 4 && v4.every((n) => n >= 0 && n <= 255)) {
      parts.pop();
      parts.push(((v4[0] ?? 0) * 256 + (v4[1] ?? 0)).toString(16));
      parts.push(((v4[2] ?? 0) * 256 + (v4[3] ?? 0)).toString(16));
    }
  }

  const emptyIndex = parts.indexOf("");
  if (emptyIndex !== -1) {
    const nonEmpties = parts.filter((p) => p !== "").length;
    const missing = 8 - nonEmpties;
    // "::" stands for at least one group: more than eight in all is no address.
    if (missing < 1) return ip;
    const before = parts.slice(0, emptyIndex).filter((p) => p !== "");
    const after = parts.slice(emptyIndex + 1).filter((p) => p !== "");
    parts = [...before, ...Array(missing).fill("0"), ...after];
  }

  if (parts.length !== 8) return ip;
  return parts.map((p) => (p || "0").padStart(4, "0")).join(":");
}

/**
 * Whether an address (IPv4 or IPv6) is the machine itself or a private, shared, link-local or
 * reserved network: a target there could reach what only the app's own machine should (§4.1's
 * guard). An IPv6 address that carries an IPv4 one is judged by that.
 */
export function privateAddress(ip: string): boolean {
  const v6 = normalizeV6(ip);
  // Not an IPv6 address written out in full: refused, never guessed at.
  if (v6.includes(":") && !/^(?:[0-9a-f]{4}:){7}[0-9a-f]{4}$/.test(v6)) return true;
  if (v6.includes(":")) {
    if (
      v6.startsWith("0000:0000:0000:0000:0000:ffff:") ||
      v6.startsWith("0064:ff9b:0000:0000:0000:0000:") ||
      v6.startsWith("0000:0000:0000:0000:ffff:0000:") ||
      (v6.startsWith("0000:0000:0000:0000:0000:0000:") &&
        v6 !== "0000:0000:0000:0000:0000:0000:0000:0001" &&
        v6 !== "0000:0000:0000:0000:0000:0000:0000:0000")
    ) {
      const parts = v6.split(":");
      const hi = Number.parseInt(parts[6] ?? "0", 16);
      const lo = Number.parseInt(parts[7] ?? "0", 16);
      ip = `${Math.floor(hi / 256)}.${hi % 256}.${Math.floor(lo / 256)}.${lo % 256}`;
    } else {
      return (
        v6 === "0000:0000:0000:0000:0000:0000:0000:0000" ||
        v6 === "0000:0000:0000:0000:0000:0000:0000:0001" ||
        v6.startsWith("fc") ||
        v6.startsWith("fd") ||
        v6.startsWith("fe8") ||
        v6.startsWith("fe9") ||
        v6.startsWith("fea") ||
        v6.startsWith("feb") ||
        v6.startsWith("ff") ||
        v6.startsWith("2001:0db8:") ||
        // 6to4 and Teredo carry an IPv4 address that may be a private one.
        v6.startsWith("2002:") ||
        v6.startsWith("0064:ff9b:0001:") ||
        v6.startsWith("2001:0000:")
      );
    }
  }

  const v4Match = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(ip);
  if (v4Match) {
    const [a, b, c] = [Number(v4Match[1]), Number(v4Match[2]), Number(v4Match[3])];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      (a ?? 0) >= 224
    );
  }
  // Neither form of address: refused, never guessed at.
  return true;
}

/**
 * Fills `{path}` placeholders in an outgoing entry's subject or text (docs/design/
 * outgoing-templates.md §3) from `values` (a map or a function of the path); a value that is
 * missing renders as nothing. `oneLine` (a subject) turns a newline in a value into a space. The
 * same twenty lines as the generator's own, kept alike by the adapter's test.
 */
export function fillText(
  text: string,
  values: Record<string, string | undefined> | ((path: string) => string | undefined),
  oneLine = false,
): string {
  const lookup =
    typeof values === "function"
      ? values
      : (path: string) => (Object.hasOwn(values, path) ? values[path] : undefined);
  return text.replace(/\{([^{}]+)\}/g, (_, path: string) => {
    const value = lookup(path.trim()) ?? "";
    return oneLine ? value.replace(/\r?\n/g, " ") : value;
  });
}

/**
 * A call's record with the entry's `show` fields in their order, and its id (outgoing-templates.md
 * §2); "none" leaves the id alone, and without `show` the record goes as the API gives it.
 */
export function picked(
  row: Record<string, unknown>,
  show?: string[] | "none",
): Record<string, unknown> {
  if (!show) return row;
  const out: Record<string, unknown> = { id: row.id };
  if (show !== "none") for (const name of show) if (name in row) out[name] = row[name];
  return out;
}

/** What the fields a call carries were before a change, those with another value only. */
export function changedBefore(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  show?: string[] | "none",
): Record<string, unknown> {
  const names =
    show === "none"
      ? []
      : (show ?? Object.keys(after).filter((k) => !["id", "createdAt", "updatedAt"].includes(k)));
  const out: Record<string, unknown> = {};
  for (const name of names)
    if (name in before && JSON.stringify(before[name]) !== JSON.stringify(after[name]))
      out[name] = before[name];
  return out;
}

/** A placeholder's value from a formatted one: the record page's dash for nothing is nothing. */
export function blank(value: string | undefined): string | undefined {
  return value === "—" ? undefined : value;
}
