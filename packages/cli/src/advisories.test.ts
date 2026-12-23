import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { STACK_PROFILE } from "@smithable/adapter-tanstack";
import { describe, expect, test } from "vitest";
import {
  type Advisory,
  affected,
  compareVersions,
  exceptionProblems,
  inRange,
  lockedVersions,
  minutesLeft,
  newerPatch,
  RELEASE_AGE_MS,
  readAdvisories,
  youngPins,
} from "./advisories.js";
import { published } from "./security.js";
import { tempDir } from "./test-dir.js";

// The advisories of 2026-09-30 and two older ones, as their repositories publish them.
const start: Advisory = {
  id: "GHSA-qx66-fv34-fjm8",
  severity: "critical",
  summary: "Reflected XSS in server-function responses",
  repository: "TanStack/router",
  affects: [
    { name: "@tanstack/start-server-core", range: ">= 1.143.12, < 1.169.39", patched: "1.169.39" },
    { name: "@tanstack/react-start", range: ">= 1.143.12, < 1.168.60", patched: "1.168.60" },
  ],
};
const drizzle: Advisory = {
  id: "GHSA-gpj5-g38j-94v9",
  severity: "high",
  summary: "SQL injection via improperly escaped SQL identifiers",
  repository: "drizzle-team/drizzle-orm",
  affects: [
    { name: "drizzle-orm", range: "<= 0.45.1", patched: "0.45.2" },
    { name: "drizzle-orm", range: "<= 1.0.0-beta.19", patched: "1.0.0-beta.20" },
  ],
};
const vitest: Advisory = {
  id: "GHSA-82fw-gwwq-j7x9",
  severity: "medium",
  summary: "Arbitrary file read",
  repository: "vitest-dev/vitest",
  affects: [
    { name: "vitest", range: ">=v2.1.0, <4.1.11", patched: "4.1.11" },
    { name: "vitest", range: ">=5.0.0-beta.1", patched: "5.0.0-rc.2" },
  ],
};
const organization: Advisory = {
  id: "GHSA-fmh4-wcc4-5jm3",
  severity: "high",
  summary: "Organization invitations can be accepted by an unverified account",
  repository: "better-auth/better-auth",
  affects: [
    { name: "better-auth", range: "< 1.6.11", patched: "1.6.11" },
    { name: "better-auth", range: ">= 1.6.14" },
  ],
};
const versions = (pairs: Record<string, string>) =>
  new Map(Object.entries(pairs).map(([name, version]) => [name, [version]]));

describe("versions and ranges", () => {
  test("versions order as semver says, a pre-release before its release", () => {
    expect(compareVersions("1.168.58", "1.168.60")).toBe(-1);
    expect(compareVersions("1.10.0", "1.9.9")).toBe(1);
    expect(compareVersions("5.0.0-rc.2", "5.0.0")).toBe(-1);
    expect(compareVersions("1.0.0-beta.19", "1.0.0-beta.2")).toBe(1);
    expect(compareVersions("v2.1.0", "2.1")).toBe(0);
    expect(compareVersions("latest", "1.0.0")).toBeUndefined();
  });

  test("a range is read as maintainers write them: commas, spaces, several in a row, single releases", () => {
    expect(inRange("1.7.6", ">= 1.4.0-beta.18, < 1.7.7")).toBe(true);
    expect(inRange("1.7.7", ">= 1.4.0-beta.18, < 1.7.7")).toBe(false);
    expect(inRange("3.1.0", ">=3.0.2 <=3.2.6")).toBe(true);
    expect(inRange("8.3.1", ">=3.0.2 <=3.2.6")).toBe(false);
    const row = ">=4.0.0,<4.0.5,>=4.1.0,<4.1.5,>=4.2.0,<=4.2.2";
    expect([inRange("4.1.2", row), inRange("4.0.7", row), inRange("4.2.2", row)]).toEqual([
      true,
      false,
      true,
    ]);
    expect(inRange("1.169.8", "1.169.5, 1.169.8")).toBe(true);
    expect(inRange("1.169.6", "1.169.5, 1.169.8")).toBe(false);
    expect(inRange("10.0.13", "<= 10.0.12")).toBe(false);
    const either = "<7.33.4 || >=8.0.0 <8.6.8";
    expect(["7.33.3", "8.6.7", "7.33.4", "12.30.1"].map((v) => inRange(v, either))).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  test("a range that cannot be read is not guessed at", () => {
    expect(inRange("1.0.0", "all versions")).toBeUndefined();
    expect(inRange("1.0.0", "")).toBeUndefined();
    expect(inRange("1.0.0", ">= 1.0.0, 2.0.0")).toBeUndefined();
    // Inside one part is enough; outside those that can be read is not a no.
    expect(inRange("1.0.0", "all versions || < 2.0.0")).toBe(true);
    expect(inRange("3.0.0", "all versions || < 2.0.0")).toBeUndefined();
    expect(inRange("3.0.0", "< 2.0.0 ||")).toBeUndefined();
  });
});

describe("affected", () => {
  test("the pins of the morning of 2026-10-04 are found, the installed sub-package too, and the fixed ones are not", () => {
    const old = versions({
      "@tanstack/react-start": "1.168.58",
      "@tanstack/start-server-core": "1.169.37",
    });
    expect(affected(old, [start])).toEqual([
      "@tanstack/react-start@1.168.58: GHSA-qx66-fv34-fjm8 (critical) Reflected XSS in server-function responses; fixed in 1.168.60",
      "@tanstack/start-server-core@1.169.37: GHSA-qx66-fv34-fjm8 (critical) Reflected XSS in server-function responses; fixed in 1.169.39",
    ]);
    const fixed = versions({
      "@tanstack/react-start": "1.168.60",
      "@tanstack/start-server-core": "1.169.39",
    });
    expect(affected(fixed, [start])).toEqual([]);
  });

  test("a range written loosely does not reach a version that has the fix", () => {
    // "<= 1.0.0-beta.19" is the beta line; 0.45.3 has the older line's fix.
    expect(affected(versions({ "drizzle-orm": "0.45.3" }), [drizzle])).toEqual([]);
    expect(affected(versions({ "drizzle-orm": "0.45.1" }), [drizzle])).toEqual([
      "drizzle-orm@0.45.1: GHSA-gpj5-g38j-94v9 (high) SQL injection via improperly escaped SQL identifiers; fixed in 0.45.2",
    ]);
    expect(affected(versions({ "drizzle-orm": "1.0.0-beta.5" }), [drizzle])).toHaveLength(1);
    // ">= 5.0.0-beta.1", fixed in 5.0.0-rc.2, is not about 5.0.2.
    expect(affected(versions({ vitest: "5.0.2" }), [vitest])).toEqual([]);
    expect(affected(versions({ vitest: "5.0.0-rc.1" }), [vitest])).toHaveLength(1);
    expect(affected(versions({ vitest: "3.2.0" }), [vitest])).toHaveLength(1);
  });

  test("no fixed version and an unreadable range are both said", () => {
    expect(affected(versions({ "better-auth": "1.7.7" }), [organization])).toEqual([
      "better-auth@1.7.7: GHSA-fmh4-wcc4-5jm3 (high) Organization invitations can be accepted by an unverified account; no fixed version yet",
    ]);
    expect(affected(versions({ "better-auth": "1.6.12" }), [organization])).toEqual([]);
    const vague = { ...start, affects: [{ name: "srvx", range: "all versions" }] };
    expect(affected(versions({ srvx: "1.0.5" }), [vague])[0]).toContain(
      'its range "all versions" could not be read, so check it by hand',
    );
  });
});

test("a lockfile gives every installed version, of dependencies' dependencies too", () => {
  const lock = `lockfileVersion: '9.0'
importers:
  .:
    dependencies:
      nodemailer:
        specifier: 10.0.14
        version: 10.0.14
packages:
  '@tanstack/start-server-core@1.169.39':
    resolution: {integrity: sha512-x}
  nodemailer@10.0.14:
    resolution: {integrity: sha512-y}
  seroval@1.6.8:
    resolution: {integrity: sha512-z}
snapshots:
  '@tanstack/react-start@1.168.60(react@19.3.0)':
    dependencies:
      seroval: 1.6.8
  seroval@1.5.0: {}
`;
  expect(Object.fromEntries(lockedVersions(lock))).toEqual({
    "@tanstack/start-server-core": ["1.169.39"],
    nodemailer: ["10.0.14"],
    seroval: ["1.6.8", "1.5.0"],
    "@tanstack/react-start": ["1.168.60"],
  });
});

test("the newest patch of the same line, never a pre-release or another line", () => {
  const released = ["10.0.12", "10.0.13", "10.0.14", "10.1.0", "10.0.15-beta.1", "11.0.0"];
  expect(newerPatch("10.0.12", released)).toBe("10.0.14");
  expect(newerPatch("10.0.14", released)).toBeUndefined();
});

/** The registry and GitHub, answering for two packages of one repository and one that fails. */
const web = (limit = false) =>
  (async (input: string | URL | Request) => {
    const url = String(input);
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.startsWith("https://registry.npmjs.org/@tanstack/"))
      return json({ repository: { url: "git+https://github.com/TanStack/router.git" } });
    if (url.startsWith("https://registry.npmjs.org/clsx/"))
      return json({ repository: "lukeed/clsx" });
    if (url.startsWith("https://registry.npmjs.org/")) return json({}, 404);
    if (url.includes("/repos/TanStack/router/security-advisories"))
      return limit
        ? json({ message: "API rate limit exceeded" }, 403)
        : json([
            {
              ghsa_id: start.id,
              severity: start.severity,
              summary: start.summary,
              vulnerabilities: [
                ...start.affects.map((a) => ({
                  package: { ecosystem: "npm", name: a.name },
                  vulnerable_version_range: a.range,
                  patched_versions: a.patched,
                })),
                { package: { ecosystem: "pip", name: "other" }, vulnerable_version_range: "< 1" },
              ],
            },
          ]);
    return json([], 200);
  }) as typeof fetch;

describe("readAdvisories", () => {
  const packages = {
    "@tanstack/react-start": "1.168.58",
    "@tanstack/react-router": "1.170.39",
    missing: "1.0.0",
  };

  test("one list per repository, npm packages only; what could not be read is named", async () => {
    const read = await readAdvisories(packages, { fetch: web() });
    expect(read.advisories).toEqual([start]);
    expect(read.unread).toEqual(["missing"]);
  });

  test("GitHub's hourly limit leaves the repository unread, not clean", async () => {
    const read = await readAdvisories(packages, { fetch: web(true) });
    expect(read.advisories).toEqual([]);
    expect(read.unread).toEqual(["TanStack/router", "missing"]);
  });
});

describe("which repository a package's registry entry names (T4013)", () => {
  const PKG = "@tanstack/react-start";
  /** What GitHub is asked for, when each package's registry entry says `repository` as given. */
  const asked = async (repositories: Record<string, unknown>) => {
    const urls: string[] = [];
    const fetched = (async (input: string | URL | Request) => {
      const url = String(input);
      const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
      if (url.startsWith("https://registry.npmjs.org/")) {
        const name = decodeURIComponent(url.slice("https://registry.npmjs.org/".length))
          .split("/")
          .slice(0, -1)
          .join("/");
        return name in repositories ? json({ repository: repositories[name] }) : json({}, 404);
      }
      urls.push(url);
      return json(
        url.includes("/owner/repo/")
          ? [
              {
                ghsa_id: start.id,
                severity: start.severity,
                summary: start.summary,
                vulnerabilities: start.affects.map((a) => ({
                  package: { ecosystem: "npm", name: a.name },
                  vulnerable_version_range: a.range,
                  patched_versions: a.patched,
                })),
              },
            ]
          : [],
      );
    }) as typeof fetch;
    const read = await readAdvisories(
      Object.fromEntries(Object.keys(repositories).map((name) => [name, "1.168.58"])),
      { fetch: fetched },
    );
    return { read, urls: urls.map((u) => u.split("/repos/")[1]?.split("/security-advisories")[0]) };
  };

  test("npm's shorthand, with and without github:, is read and its advisories are found", async () => {
    for (const repository of [
      "owner/repo",
      "github:owner/repo",
      "owner/repo#main",
      "github:owner/repo#semver:^1",
      "owner/repo#semver:>=1 <2",
    ]) {
      const { read, urls } = await asked({ [PKG]: repository });
      expect(urls, repository).toEqual(["owner/repo"]);
      expect(
        read.advisories.map((a) => a.id),
        repository,
      ).toEqual([start.id]);
      expect(read.unread, repository).toEqual([]);
    }
  });

  test("the URL forms in `repository` and in `repository.url` name the same repository", async () => {
    for (const url of [
      "https://github.com/owner/repo",
      "https://github.com/owner/repo.git",
      "https://www.github.com/owner/repo/",
      "https://github.com/owner/repo/tree/main/packages/x",
      "https://github.com/owner/repo#readme",
      "git+https://github.com/owner/repo.git",
      "git://github.com/owner/repo.git",
      "git+ssh://git@github.com/owner/repo.git",
      "ssh://git@github.com/owner/repo",
      "git@github.com:owner/repo.git",
      "git@GitHub.com:owner/repo.git",
      "ssh://git@GitHub.com/owner/repo.git",
      "HTTPS://GitHub.com/owner/repo",
    ]) {
      for (const repository of [url, { url }]) {
        const { read, urls } = await asked({ [PKG]: repository });
        expect(urls, JSON.stringify(repository)).toEqual(["owner/repo"]);
        expect(read.advisories.map((a) => a.id)).toEqual([start.id]);
      }
    }
  });

  test("the same repository written five ways is read once", async () => {
    const { urls } = await asked({
      a: "owner/repo",
      b: "github:owner/repo",
      c: { url: "git+https://github.com/owner/repo.git" },
      d: "https://github.com/Owner/Repo",
      e: { type: "git", url: "git@github.com:owner/repo.git" },
    });
    expect(urls).toHaveLength(1);
  });

  test("another host, an unsafe path or an owner or repository GitHub would not have asks GitHub nothing", async () => {
    const { urls, read } = await asked({
      gitlab: "gitlab:owner/repo",
      bitbucket: "bitbucket:owner/repo",
      gist: "gist:abcdef",
      other: "https://gitlab.com/owner/repo.git",
      inPath: "https://example.com/github.com/owner/repo",
      inName: "https://github.com.evil.example/owner/repo",
      suffixed: "https://notgithub.com/owner/repo",
      port: "https://github.com:8443/owner/repo",
      password: "https://user:secret@github.com/owner/repo",
      user: "ssh://deploy@github.com/owner/repo",
      dots: "owner/..",
      dot: "owner/.",
      encoded: "https://github.com/owner%2Fx/repo",
      traversal: "https://github.com/owner/repo/../../other/thing",
      encodedTraversal: "https://github.com/owner/repo/%2e%2e/%2e%2e/other/thing",
      encodedRepo: "https://github.com/owner/re%70o",
      defaultPort: "https://github.com:443/owner/repo",
      sshPort: "ssh://git@github.com:22/owner/repo",
      trailingHyphen: "owner-/repo",
      doubleHyphen: "own--er/repo",
      backslash: "https://github.com\\owner/repo",
      tabbedDots: "https://github.com/owner/repo/.\t./other",
      newline: "https://github.com/owner/repo\n/other",
      leadingTab: "\towner/repo",
      trailingNewline: "https://github.com/owner/repo\n",
      fragmentControl: "owner/repo#semver:>=1\t<2",
      doubledSlash: "https:///github.com:443/owner/repo",
      upperUser: "GIT@github.com:owner/repo.git",
      upperSshUser: "ssh://GIT@github.com/owner/repo",
      deep: "owner/repo/extra",
      ownerHyphen: "-owner/repo",
      ownerLong: `${"a".repeat(40)}/repo`,
      space: "owner/re po",
      empty: "",
      bare: "repo",
      slash: "/",
      number: 42,
      file: "file:///etc/passwd",
      object: { type: "git" },
    });
    expect(urls).toEqual([]);
    // A package kept elsewhere is not an unread one: the registry answered, so nothing is missing.
    expect(read.unread).toEqual([]);
    expect(read.advisories).toEqual([]);
  });

  test("a failed read of a shorthand repository is recorded, not taken as clean", async () => {
    const fetched = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.startsWith("https://registry.npmjs.org/"))
        return new Response(JSON.stringify({ repository: "github:owner/repo" }));
      return new Response("{}", { status: 500 });
    }) as typeof fetch;
    const read = await readAdvisories({ pkg: "1.0.0" }, { fetch: fetched });
    expect(read.advisories).toEqual([]);
    expect(read.unread).toEqual(["owner/repo"]);
  });

  test("the token goes to GitHub only, never to the registry", async () => {
    const seen: [string, string | undefined][] = [];
    const fetched = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      seen.push([new URL(url).host, (init?.headers as Record<string, string>)?.Authorization]);
      return new Response(
        JSON.stringify(url.includes("registry") ? { repository: "owner/repo" } : []),
      );
    }) as typeof fetch;
    await readAdvisories({ pkg: "1.0.0" }, { fetch: fetched, token: "t0ken" });
    expect(seen).toEqual([
      ["registry.npmjs.org", undefined],
      ["api.github.com", "Bearer t0ken"],
    ]);
  });
});

describe("the check in `smithable security`", () => {
  const app = (dependencies: Record<string, string>) => {
    const dir = tempDir("smithable-advisories-");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies }));
    return dir;
  };
  const lists = (advisories: Advisory[], unread: string[] = []) => {
    let calls = 0;
    const read = async () => {
      calls++;
      return { advisories, unread };
    };
    return Object.assign(read, { calls: () => calls });
  };

  test("a hole in a pinned version fails it, with the fix; the lists are kept for the next run", async () => {
    const dir = app({ "@tanstack/react-start": "1.168.58" });
    const read = lists([start]);
    const first = await published(dir, read, {});
    expect(first).toMatchObject({ ok: false, what: "Dependencies, at their source" });
    expect(first.findings).toEqual([
      "@tanstack/react-start@1.168.58: GHSA-qx66-fv34-fjm8 (critical) Reflected XSS in server-function responses; fixed in 1.168.60",
    ]);
    expect((await published(dir, read, {})).findings).toEqual(first.findings);
    expect(read.calls()).toBe(1);
  });

  test("an accepted advisory is said with its reason and fails nothing", async () => {
    const dir = app({ "better-auth": "1.7.7" });
    const result = await published(dir, lists([organization]), {
      [organization.id]: "it is in a plugin the app does not use",
    });
    expect(result).toMatchObject({ ok: true, findings: [] });
    expect(result.notes).toEqual([
      "Accepted, since it is in a plugin the app does not use: better-auth@1.7.7: GHSA-fmh4-wcc4-5jm3 (high) Organization invitations can be accepted by an unverified account",
    ]);
  });

  test("a list that could not be read is not a pass, and is read again next time", async () => {
    const dir = app({ "@tanstack/react-start": "1.168.60" });
    const read = lists([], ["TanStack/router"]);
    const result = await published(dir, read, {});
    expect(result.ok).toBe(false);
    expect(result.findings[0]).toContain("The advisory lists of TanStack/router could not be read");
    expect(result.findings[0]).toContain("GITHUB_TOKEN");
    await published(dir, read, {});
    expect(read.calls()).toBe(2);
  });

  test("GitHub's hourly limit is said as such, with when it opens again", async () => {
    const dir = app({ "@tanstack/react-start": "1.168.60" });
    const at = Date.now() + 25 * 60_000;
    const read = async () => ({ advisories: [], unread: ["TanStack/router"], limitedUntil: at });
    const result = await published(dir, read, {});
    expect(result.ok).toBe(false);
    expect(result.findings[0]).toContain(
      "GitHub allowed no more reads from this machine this hour",
    );
    expect(result.findings[0]).toContain(
      `run again after ${new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`,
    );
  });
});

test("the lists are kept a day on the machine, so a second read asks GitHub nothing", async () => {
  const dir = tempDir("smithable-advisories-cache-");
  let github = 0;
  const fetchFn = (async (url: string) => {
    if (String(url).startsWith("https://registry.npmjs.org/"))
      return new Response(
        JSON.stringify({ repository: { url: "git+https://github.com/TanStack/router.git" } }),
      );
    github++;
    return new Response(JSON.stringify([]), { headers: { "content-type": "application/json" } });
  }) as unknown as typeof fetch;
  const packages = { "@tanstack/react-start": "1.168.60" };
  const first = await readAdvisories(packages, { fetch: fetchFn, cacheDir: dir });
  const second = await readAdvisories(packages, { fetch: fetchFn, cacheDir: dir });
  expect(first.unread).toEqual([]);
  expect(second.unread).toEqual([]);
  expect(github).toBe(1);
});

describe("a reviewed release-age exception (F714, T4524)", () => {
  const now = Date.parse("2026-12-21T09:00:00Z");
  const young = new Date(now - 3_600_000).toISOString();
  const exempt = new Set(["mailer@10.6.9"]);
  test("only the exact name@version is taken young; a nearby version or another young package is not", () => {
    expect(
      youngPins(
        { mailer: "10.6.9", other: "1.0.0" },
        { "mailer@10.6.9": young, "other@1.0.0": young },
        now,
        exempt,
      ),
    ).toEqual([expect.stringMatching(/^other@1\.0\.0: released /)]);
    for (const version of ["10.6.8", "10.6.10", "10.7.0", "10.6.9-beta.1"])
      expect(
        youngPins({ mailer: version }, { [`mailer@${version}`]: young }, now, exempt),
        version,
      ).toHaveLength(1);
    expect(youngPins({ mail: "10.6.9" }, { "mail@10.6.9": young }, now, exempt)).toHaveLength(1);
  });
  test("an exempt release whose time the registry does not state still fails", () => {
    for (const time of [undefined, "", "2026-12-21", "2027-01-01T00:00:00Z"])
      expect(youngPins({ mailer: "10.6.9" }, { "mailer@10.6.9": time }, now, exempt)).toEqual([
        "mailer@10.6.9: its release time could not be read",
      ]);
  });
  const entry = { name: "mailer", version: "10.6.9", advisories: ["GHSA-88gx-fmgj-xx9h"] };
  test("a sound list: an exact pinned release with the advisories it fixes", () => {
    expect(exceptionProblems([entry], { mailer: "10.6.9" })).toEqual([]);
    expect(exceptionProblems([], { mailer: "10.6.9" })).toEqual([]);
  });
  test("a range, a tag, a bare name, an unpinned or other version, or no advisory is refused", () => {
    const pins = { mailer: "10.6.9" };
    for (const version of ["^10.6.9", "10.6.x", "*", "", "latest", "10.6.9-beta.1", "10.6"])
      expect(exceptionProblems([{ ...entry, version }], pins), version).toEqual([
        `mailer@${version}: not one exact release`,
      ]);
    expect(exceptionProblems([entry], { mailer: "10.6.8" })).toEqual([
      "mailer@10.6.9: the stack profile pins mailer at 10.6.8, not this release",
    ]);
    expect(exceptionProblems([{ ...entry, name: "other" }], pins)).toEqual([
      "other@10.6.9: the stack profile pins other at no version, not this release",
    ]);
    for (const advisories of [
      [],
      [""],
      ["CVE-2026-1"],
      ["GHSA-88gx-fmgj"],
      ["GHSA-88gx-fmgj-xx9h", "x"],
    ])
      expect(exceptionProblems([{ ...entry, advisories }], pins), String(advisories)).toEqual([
        "mailer@10.6.9: names no published advisory (GHSA-xxxx-xxxx-xxxx) it fixes",
      ]);
  });
});

describe("youngPins (T2110)", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  test("a pin released under a day ago, or with no known time, is named; older ones and ranges are not", () => {
    const young = youngPins(
      { a: "1.0.0", b: "2.0.0", c: "3.0.0", d: "^4.0.0" },
      {
        "a@1.0.0": new Date(now - RELEASE_AGE_MS - 1000).toISOString(),
        "b@2.0.0": "2026-12-01T22:35:30Z",
      },
      now,
    );
    expect(young).toEqual([
      "b@2.0.0: released 2026-12-01T22:35:30.000Z, eligible from 2026-12-02T22:35:30.000Z (in 10 h 36 min), under the 24 h an install accepts",
      "c@3.0.0: its release time could not be read",
    ]);
  });
  // The boundary of a release published at 2026-12-15T15:27:45.123Z (T4044): eligible from exactly
  // 2026-12-16T15:27:45.123Z; the time left is rounded up, so one millisecond short is a minute.
  const published = "2026-12-15T15:27:45.123Z";
  const eligible = Date.parse("2026-12-16T15:27:45.123Z");
  const at = (now: number) => youngPins({ p: "1.0.0" }, { "p@1.0.0": published }, now);
  test("the exact eligible instant passes; a millisecond short names that instant and one minute", () => {
    expect(at(eligible)).toEqual([]);
    expect(at(eligible + 1)).toEqual([]);
    expect(at(eligible - 1)).toEqual([
      "p@1.0.0: released 2026-12-15T15:27:45.123Z, eligible from 2026-12-16T15:27:45.123Z (in 1 min), under the 24 h an install accepts",
    ]);
  });
  test("the time left rounds up to a whole minute, in hours and minutes", () => {
    expect(at(eligible - 60_000)[0]).toContain("(in 1 min)");
    expect(at(eligible - 60_001)[0]).toContain("(in 2 min)");
    expect(at(eligible - 61 * 60_000)[0]).toContain("(in 1 h 1 min)");
    expect(at(eligible - 3_600_000)[0]).toContain("(in 1 h 0 min)");
    // Never a rounded "24.0 h" for a release that is a minute short.
    expect(at(eligible - 60_000)[0]).not.toMatch(/\d h ago/);
    expect(minutesLeft(1)).toBe("1 min");
    expect(minutesLeft(RELEASE_AGE_MS)).toBe("24 h 0 min");
  });
  test("an unknown, malformed or conflicting release time gets no invented eligible time", () => {
    for (const time of [
      undefined,
      null,
      "",
      "2026-12-15",
      "2026-12-15T15:27:45",
      1765812465123,
      ["2026-12-15T15:27:45.123Z"],
      { time: published },
      "2026-12-15T15:27:45.123+01:00",
      "2027-01-01T00:00:00Z",
      "2026-02-30T10:00:00Z",
      "2026-13-01T10:00:00Z",
      "2026-12-15T25:00:00Z",
      "2026-12-15T10:00:60Z",
      "2025-02-29T10:00:00Z",
    ]) {
      const lines = youngPins({ p: "1.0.0" }, { "p@1.0.0": time }, eligible - 1);
      expect(lines).toEqual(["p@1.0.0: its release time could not be read"]);
    }
    // A name the registry did not list at all, and another version's time, are not this one's.
    expect(youngPins({ p: "1.0.0" }, {}, eligible)).toEqual([
      "p@1.0.0: its release time could not be read",
    ]);
    expect(youngPins({ p: "1.0.0" }, { "p@1.0.1": published }, eligible)).toEqual([
      "p@1.0.0: its release time could not be read",
    ]);
  });
  test("a release time not in the registry's form, or in the future, counts as unread", () => {
    const young = youngPins(
      { a: "1.0.0", b: "1.0.0", c: "1.0.0", d: "1.0.0" },
      {
        "a@1.0.0": 12345,
        "b@1.0.0": "2020-01-01",
        "c@1.0.0": { at: 1 },
        "d@1.0.0": "2027-01-01T00:00:00Z",
      },
      now,
    );
    expect(young).toHaveLength(4);
    expect(young.every((y) => y.endsWith("could not be read"))).toBe(true);
  });
});

test("the daily check reads pnpm's own advisories too: an app's lockfile names it", async () => {
  const script = fileURLToPath(new URL("../../../scripts/stack-advisories.mjs", import.meta.url));
  const { profilePins, stackReport } = await import(script);
  const pins = profilePins();
  expect(`pnpm@${pins.pnpm}`).toBe(STACK_PROFILE.packageManager);
  expect(pins).toMatchObject({ ...STACK_PROFILE.dependencies, ...STACK_PROFILE.overrides });
  const advisory: Advisory = {
    id: "GHSA-jg5c-8mvg-5wph",
    severity: "critical",
    summary: "store escape",
    repository: "pnpm/pnpm",
    affects: [{ name: "pnpm", range: ">= 12.0.0, < 12.10.0", patched: "12.10.0" }],
  };
  const fetch = async () => Response.json({ versions: {}, time: {} });
  const failed = async (pnpm: string) =>
    (await stackReport({ pnpm }, {}, { advisories: [advisory], unread: [] }, { fetch })).failed;
  expect(await failed("12.6.0")).toBe(1);
  expect(await failed(pins.pnpm)).toBe(0);
});

test("the stack report waits for patch age and reports a published advisory immediately", async () => {
  const script = fileURLToPath(new URL("../../../scripts/stack-advisories.mjs", import.meta.url));
  const { stackReport } = await import(script);
  const now = Date.parse("2026-01-03T00:00:00Z");
  const pins = { "young-patch": "1.0.0", "older-patch": "1.0.0", "unknown-age": "1.0.0" };
  const advisory: Advisory = {
    id: "GHSA-test-age-rule",
    severity: "medium",
    summary: "Fixture advisory",
    repository: "fixture/young-patch",
    affects: [{ name: "young-patch", range: "< 1.0.1", patched: "1.0.1" }],
  };
  const read = { advisories: [advisory], unread: [] };
  const fetch = async (url: string) => {
    const name = new URL(url).pathname.slice(1);
    const young = new Date(now - RELEASE_AGE_MS + 1).toISOString();
    const eligible = new Date(now - RELEASE_AGE_MS).toISOString();
    return Response.json({
      versions: { "1.0.0": {}, "1.0.1": {}, ...(name === "older-patch" && { "1.0.2": {} }) },
      time: {
        ...(name === "young-patch" && { "1.0.1": young }),
        ...(name === "older-patch" && { "1.0.1": eligible, "1.0.2": young }),
      },
    });
  };

  const result = await stackReport(pins, {}, read, { fetch, now });
  expect(result.failed).toBe(1);
  expect(result.lines).toEqual([
    "✗ young-patch@1.0.0: GHSA-test-age-rule (medium) Fixture advisory; fixed in 1.0.1",
    `A fixed pin can be taken once the release is ${RELEASE_AGE_MS / 3_600_000} h old.`,
    "behind: older-patch 1.0.0, 1.0.1 is out",
  ]);
});
