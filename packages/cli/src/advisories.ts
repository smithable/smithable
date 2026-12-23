import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
// Holes in the packages an app depends on, read where they are published first: each package's
// own repository on GitHub. The vulnerability databases the scanners read (OSV, GitHub's reviewed
// list) take days to list them: six advisories of 2026-09-30 for the web framework, the sign-in
// library and the mail library were in neither four days later. No model, no tool to install.
// This file imports only Node itself, so scripts/stack-advisories.mjs runs it as it is.

export interface Advisory {
  id: string;
  severity: string;
  summary: string;
  /** owner/name on GitHub. */
  repository: string;
  affects: { name: string; range: string; patched?: string }[];
}

export interface Read {
  advisories: Advisory[];
  /** Packages and repositories that could not be read (no network, GitHub's hourly limit). */
  unread: string[];
  /** When GitHub's hourly limit opens again (ms since the epoch), when that is what stopped a read. */
  limitedUntil?: number;
}

/** A version's numbers and what follows a hyphen (a pre-release comes before its release). */
function parts(version: string): { numbers: number[]; pre: string[] } | undefined {
  const m = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(version.trim());
  if (!m?.[1]) return undefined;
  return { numbers: m[1].split(".").map(Number), pre: m[2]?.split(".") ?? [] };
}

/** -1, 0 or 1 as semver orders them; undefined when either is not a version. */
export function compareVersions(a: string, b: string): number | undefined {
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return undefined;
  for (let i = 0; i < Math.max(x.numbers.length, y.numbers.length); i++) {
    const d = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (!x.pre.length || !y.pre.length) return x.pre.length ? -1 : y.pre.length ? 1 : 0;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === undefined) return -1;
    if (q === undefined) return 1;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    const d = pn && qn ? Number(p) - Number(q) : pn ? -1 : qn ? 1 : p < q ? -1 : p > q ? 1 : 0;
    if (d) return Math.sign(d);
  }
  return 0;
}

/**
 * Whether a version is in a range as maintainers write them on GitHub, which is free text:
 * ">= 1.4.0, < 1.7.7", ">=3.0.2 <=3.2.6", several such in a row (">=4.0.0,<4.0.5,>=4.1.0,<4.1.5"),
 * or a list of single releases ("1.169.5, 1.169.8"). Undefined when it cannot be read.
 */
export function inRange(version: string, range: string): boolean | undefined {
  // "<7.33.4 || >=8.0.0 <8.6.8": inside any of them; one that cannot be read is never taken for a no.
  if (range.includes("||")) {
    const each = range.split("||").map((part) => inRange(version, part));
    return each.includes(true) ? true : each.includes(undefined) ? undefined : false;
  }
  const clauses = [...range.matchAll(/(>=|<=|>|<|=)?\s*(v?\d[\w.+-]*)/g)];
  const rest = clauses.reduce((text, c) => text.replace(c[0], ""), range);
  if (!clauses.length || /[^\s,]/.test(rest)) return undefined;
  const bare = clauses.filter((c) => !c[1]).length;
  if (bare && bare !== clauses.length) return undefined;
  let within = false;
  // One span of a range: its clauses all hold. A lower bound after an upper one starts the next.
  let span = true;
  let closed = false;
  for (const [, op = "=", bound = ""] of clauses) {
    const order = compareVersions(version, bound);
    if (order === undefined) return undefined;
    if (bare || (closed && (op === ">=" || op === ">"))) {
      within ||= span && closed;
      span = true;
      closed = false;
    }
    span &&=
      op === ">="
        ? order >= 0
        : op === "<="
          ? order <= 0
          : op === ">"
            ? order > 0
            : op === "<"
              ? order < 0
              : order === 0;
    closed ||= op !== ">=" && op !== ">";
    if (bare) closed = true;
  }
  return within || span;
}

/** The first two numbers of a version: its line of releases. */
const line = (version: string) => parts(version)?.numbers.slice(0, 2) ?? [];
const before = (a: number[], b: number[]) =>
  (a[0] ?? 0) !== (b[0] ?? 0) ? (a[0] ?? 0) < (b[0] ?? 0) : (a[1] ?? 0) < (b[1] ?? 0);

/** Every package in a pnpm-lock.yaml with the versions installed, dependencies of dependencies too. */
export function lockedVersions(lock: string): Map<string, string[]> {
  const versions = new Map<string, string[]>();
  for (const [, name, version] of lock.matchAll(
    /^ {2}'?((?:@[^/@\s']+\/)?[^@\s'/]+)@(\d[^\s':()]*)/gm,
  )) {
    if (!name || !version) continue;
    const known = versions.get(name) ?? [];
    if (!known.includes(version)) versions.set(name, [...known, version]);
  }
  return versions;
}

/**
 * One line per installed version an advisory covers, with the version that fixes it. A range
 * that cannot be read is a line too: better checked by hand than passed over.
 */
export function affected(versions: Map<string, string[]>, advisories: Advisory[]): string[] {
  const lines: string[] = [];
  const said = new Set<string>();
  for (const advisory of advisories) {
    // The nearest fix first: a version in two of an advisory's entries is said once, with that one.
    const entries = [...advisory.affects].sort((a, b) =>
      a.patched && b.patched
        ? (compareVersions(a.patched, b.patched) ?? 0)
        : a.patched
          ? -1
          : b.patched
            ? 1
            : 0,
    );
    for (const { name, range, patched } of entries)
      for (const version of versions.get(name) ?? []) {
        const hit = inRange(version, range);
        if (hit === false || said.has(`${advisory.id} ${name}@${version}`)) continue;
        // A version at or past the entry's own fix is fixed, whatever the range says
        // (">= 5.0.0-beta.1", fixed in 5.0.0-rc.2, is not about 5.0.2).
        if (patched && (compareVersions(version, patched) ?? -1) >= 0) continue;
        // A range with no lower end ("<= 1.0.0-beta.19", for the beta line alone) does not
        // reach back over an older line's fix that the version has ("<= 0.45.1", fixed in
        // 0.45.2, in an entry of its own).
        if (
          patched &&
          !range.includes(">") &&
          before(line(version), line(patched)) &&
          advisory.affects.some(
            (other) =>
              other.name === name &&
              other.patched !== undefined &&
              other.patched !== patched &&
              (compareVersions(version, other.patched) ?? -1) >= 0,
          )
        )
          continue;
        said.add(`${advisory.id} ${name}@${version}`);
        const about = `${name}@${version}: ${advisory.id} (${advisory.severity}) ${advisory.summary}`;
        lines.push(
          hit
            ? `${about}${patched ? `; fixed in ${patched}` : "; no fixed version yet"}`
            : `${about}; its range "${range}" could not be read, so check it by hand`,
        );
      }
  }
  return lines;
}

const OWNER = /^(?=.{1,39}$)[a-z\d]+(?:-[a-z\d]+)*$/i;
const REPO = /^[\w.-]{1,100}$/;

/**
 * "owner/repo" of a package's GitHub repository, from what its registry entry says: npm's
 * shorthand ("owner/repo", "github:owner/repo") and the URL forms ("https", "git+https", "git",
 * "ssh", "git@github.com:owner/repo"), a ".git" ending, a path or a fragment after the repository.
 * Read as written, not through a URL parser. Anything else is not read: another host (also one that only has github.com in its path or name),
 * a port, a password, a user other than "git", another shorthand host, or an owner or repository
 * the host would not have. Returns undefined for those, so no request is made for them.
 */
function githubOf(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  const text = url.trim();
  // Read as written, never through a URL parser, which would also tidy away what should refuse
  // (tabs, a doubled slash, encoded dots, a default port). A climbing or encoded path, a backslash
  // or a control character is not in a repository's address: the string as given is checked, so
  // a tab or newline at either end is refused too, not trimmed away.
  const control = [...url].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
  if (control || /[\\%]|(^|\/)\.\.?(?=[/#?]|$)/.test(text.replace(/^[a-z+]+:\/\//i, "")))
    return undefined;
  const pick = (m: RegExpExecArray | null) =>
    m && (m[1] === undefined || m[1] === "git") ? m : null;
  const found =
    /^(?:github:)?([^/:@#?\s]+)\/([^/:@#?\s]+)(?:#.*)?$/.exec(text)?.slice(1) ??
    pick(
      /^(?:git\+)?(?:https?|git|ssh):\/\/(?:([^/@:\s]+)@)?(?:www\.)?github\.com\/([^/#?\s]+)\/([^/#?\s]+)(?:[/#?]\S*)?$/i.exec(
        text,
      ),
    )?.slice(2) ??
    pick(/^([^/@:\s]+)@github\.com:([^/#?\s]+)\/([^/#?\s]+)(?:[/#?]\S*)?$/i.exec(text))?.slice(2);
  let [owner, repo] = found ?? [];
  repo = repo?.replace(/\.git$/, "");
  if (!owner || !repo || !OWNER.test(owner) || !REPO.test(repo) || /^\.+$/.test(repo))
    return undefined;
  return `${owner}/${repo}`;
}

/**
 * The published advisories of the repositories these packages come from (name to version). One
 * call to the package registry per package and one to GitHub per repository: without a token
 * GitHub answers sixty an hour per address, which `token` (any, no permissions) lifts. The
 * hundred newest per repository are read; older ones are in the databases.
 */
export async function readAdvisories(
  packages: Record<string, string>,
  options: { token?: string; fetch?: typeof fetch; cacheDir?: string } = {},
): Promise<Read> {
  let limitedUntil: number | undefined;
  const get = async (url: string, headers: Record<string, string> = {}) => {
    try {
      const answer = await (options.fetch ?? fetch)(url, {
        headers: { "User-Agent": "smithable", ...headers },
        signal: AbortSignal.timeout(20_000),
      });
      if (answer.ok) return (await answer.json()) as unknown;
      // GitHub's hourly limit: when it opens again, for the message.
      if (
        (answer.status === 403 || answer.status === 429) &&
        answer.headers.get("x-ratelimit-remaining") === "0"
      ) {
        const reset = Number(answer.headers.get("x-ratelimit-reset")) * 1000;
        if (reset) limitedUntil = Math.max(limitedUntil ?? 0, reset);
      }
      return undefined;
    } catch {
      return undefined;
    }
  };
  // A repository's list, kept a day on this machine: every gate, check and deploy here shares
  // the reads, so GitHub's sixty an hour without a token go a long way.
  const cached = (repository: string): unknown => {
    if (!options.cacheDir) return undefined;
    try {
      const file = join(options.cacheDir, `${repository.replace("/", "__")}.json`);
      if (existsSync(file) && Date.now() - statSync(file).mtimeMs < DAY)
        return JSON.parse(readFileSync(file, "utf8"));
    } catch {}
    return undefined;
  };
  const keep = (repository: string, list: unknown) => {
    if (!options.cacheDir) return;
    try {
      mkdirSync(options.cacheDir, { recursive: true });
      writeFileSync(
        join(options.cacheDir, `${repository.replace("/", "__")}.json`),
        JSON.stringify(list),
      );
    } catch {}
  };
  const unread: string[] = [];
  // GitHub's names do not care about case: one read of a repository however it is written.
  const repositories = new Map<string, string>();
  await Promise.all(
    Object.entries(packages).map(async ([name, version]) => {
      const doc = (await get(`https://registry.npmjs.org/${name}/${version}`)) as
        | { repository?: { url?: unknown } | string }
        | undefined;
      if (!doc) return unread.push(name);
      const repository = githubOf(
        typeof doc.repository === "string" ? doc.repository : doc.repository?.url,
      );
      // A package kept elsewhere has no list to read here; the databases still cover it.
      if (repository && !repositories.has(repository.toLowerCase()))
        repositories.set(repository.toLowerCase(), repository);
    }),
  );
  const advisories: Advisory[] = [];
  await Promise.all(
    [...repositories.values()].map(async (repository) => {
      const fetched =
        cached(repository) ??
        (await get(
          `https://api.github.com/repos/${repository}/security-advisories?state=published&per_page=100`,
          {
            Accept: "application/vnd.github+json",
            ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
          },
        ));
      if (Array.isArray(fetched)) keep(repository, fetched);
      const list = fetched as
        | {
            ghsa_id: string;
            severity?: string;
            summary?: string;
            vulnerabilities?: {
              package?: { ecosystem?: string; name?: string };
              vulnerable_version_range?: string | null;
              patched_versions?: string | null;
            }[];
          }[]
        | undefined;
      if (!Array.isArray(list)) return unread.push(repository);
      for (const a of list)
        advisories.push({
          id: a.ghsa_id,
          severity: a.severity ?? "unknown",
          summary: a.summary ?? "",
          repository,
          affects: (a.vulnerabilities ?? [])
            .filter((v) => v.package?.ecosystem === "npm" && v.package.name)
            .map((v) => ({
              name: v.package?.name as string,
              range: v.vulnerable_version_range ?? "",
              ...(v.patched_versions ? { patched: v.patched_versions } : {}),
            })),
        });
    }),
  );
  return {
    advisories: advisories.sort((a, b) => a.id.localeCompare(b.id)),
    unread: unread.sort(),
    ...(limitedUntil ? { limitedUntil } : {}),
  };
}

/** Where the lists are kept: $XDG_CACHE_HOME/smithable/advisories, else ~/.cache/smithable/advisories. */
export const advisoriesCacheDir = (): string =>
  join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "smithable", "advisories");

const DAY = 86_400_000;

/**
 * How old a release must be before an app's install takes it: pnpm 12's own minimumReleaseAge
 * default, one day. A pin younger than that fails every workspace's install (T2110: a patch bump
 * merged 18 h after its release stopped every workspace on beta).
 */
export const RELEASE_AGE_MS = DAY;

/**
 * A release time as milliseconds, only in the registry's own form (2026-12-01T22:35:30.123Z) and
 * only for a date that exists: Date.parse rolls 2026-02-30 over to March 2, so the parsed instant
 * must read back as the same date and time. Anything else is NaN: unread, no eligible time (T4044).
 */
export function releaseTime(time: unknown): number {
  if (typeof time !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(time))
    return Number.NaN;
  const at = Date.parse(time);
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 19) === time.slice(0, 19)
    ? at
    : Number.NaN;
}

/** A time left as whole minutes rounded up, in hours and minutes: 1 ms short is "1 min". */
export function minutesLeft(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/**
 * The exact pins released less than RELEASE_AGE_MS before `now`, and those whose release time is
 * not known (fail closed). `released` maps "name@version" to its registry time; a range is skipped.
 * A "name@version" in `exempt` (a reviewed security fix, stack.ts RELEASE_AGE_EXCEPTIONS) may be
 * young, but its release time must still be read.
 */
export function youngPins(
  pins: Record<string, string>,
  released: Record<string, unknown>,
  now: number,
  exempt: ReadonlySet<string> = new Set(),
): string[] {
  return Object.entries(pins).flatMap(([name, version]) => {
    if (!parts(version)) return [];
    const time = released[`${name}@${version}`];
    const at = releaseTime(time);
    if (Number.isNaN(at) || at > now)
      return [`${name}@${version}: its release time could not be read`];
    if (exempt.has(`${name}@${version}`)) return [];
    // The release's own instant plus the age: the earliest an install takes it, to the millisecond;
    // the time left is rounded up to a whole minute, so that "24.0 h" never hides a minute short.
    const eligible = at + RELEASE_AGE_MS;
    return now < eligible
      ? [
          `${name}@${version}: released ${new Date(at).toISOString()}, eligible from ${new Date(eligible).toISOString()} (in ${minutesLeft(eligible - now)}), under the ${RELEASE_AGE_MS / 3_600_000} h an install accepts`,
        ]
      : [];
  });
}

/**
 * Why a list of release-age exceptions (stack.ts RELEASE_AGE_EXCEPTIONS) may not be used, empty when
 * it may: each entry is one exact release (no range, tag or bare name) of a package `pins` holds at
 * exactly that version, naming the published advisories it fixes.
 */
export function exceptionProblems(
  exceptions: readonly { name: string; version: string; advisories: readonly string[] }[],
  pins: Record<string, string>,
): string[] {
  return exceptions.flatMap(({ name, version, advisories }) => {
    const id = `${name}@${version}`;
    if (!/^\d+\.\d+\.\d+$/.test(version)) return [`${id}: not one exact release`];
    if (pins[name] !== version)
      return [
        `${id}: the stack profile pins ${name} at ${pins[name] ?? "no version"}, not this release`,
      ];
    if (!advisories.length || !advisories.every((a) => /^GHSA(-[2-9cfghjmpqrvwx]{4}){3}$/.test(a)))
      return [`${id}: names no published advisory (GHSA-xxxx-xxxx-xxxx) it fixes`];
    return [];
  });
}

/** The newest release with the same first two numbers (a patch), when it is newer; pre-releases never. */
export function newerPatch(version: string, released: string[]): string | undefined {
  const mine = parts(version);
  if (!mine) return undefined;
  const same = released.filter((v) => {
    const p = parts(v);
    return (
      p && !p.pre.length && p.numbers[0] === mine.numbers[0] && p.numbers[1] === mine.numbers[1]
    );
  });
  const newest = same.sort((a, b) => compareVersions(b, a) ?? 0)[0];
  return newest && (compareVersions(newest, version) ?? 0) > 0 ? newest : undefined;
}
