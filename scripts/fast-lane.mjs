#!/usr/bin/env node
// The fast lane's batches (T4627, docs/ci.md). A fast pull request's `check` covers the change alone: the broad
// checks (every unit test, the site, Studio's smoke, every fifth time its whole walk) run on main right after the
// merge, for a batch of at most three (.github/workflows/fast-batch.yml). One batch at a time: the next opens only
// when main's head has passed them. Everything is read from GitHub at the moment it is asked; the one local file is
// the batch being merged. What cannot be read, or is not understood, keeps the lane shut.
//   fast-lane.mjs state                 one line, exit 0 only when a batch may open
//   fast-lane.mjs base                  starts the broad checks on main's head: before a first batch, or after a fix
//   fast-lane.mjs batch <pr> [<pr> <pr>]  opens a batch, merges each with merge-green.sh, starts the broad checks
//   fast-lane.mjs admit <pr> <head>     asked by merge-green.sh: prints "broad" or "fast", or refuses (exit 1)
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { activeSince, claimed } from "./fast-scope.mjs";
import { authorsOf, branchAuthor, familyOf, speaksFor } from "./sensitive-read.mjs";

export const MOST = 3;
export const WALK_EVERY = 5;
const MINUTE = 60_000;
export const RESULT_WITHIN = 20 * MINUTE;
export const RED_AT_MOST = 15 * MINUTE;
const DAY = 24 * 60 * MINUTE;

/**
 * What the newest run of ci.yml on a head checked. A run a label started for nothing skipped every job, scope too.
 * @param {{ id: number, status: string, jobs: Record<string, string> }[]} runs of one head
 * @returns {"fast" | "broad" | "running" | "failed" | "none"}
 */
export function coverage(runs) {
  const real = runs
    .filter((r) => r.status !== "completed" || (r.jobs.scope && r.jobs.scope !== "skipped"))
    .toSorted((a, b) => b.id - a.id);
  if (!real.length) return "none";
  const { status, jobs } = real[0];
  if (status !== "completed") return "running";
  if (jobs.check !== "success") return "failed";
  if (jobs["lint-build-units"] === "success") return "broad";
  return jobs.fast === "success" ? "fast" : "failed";
}

/**
 * Whether a batch may open. Results older than the lane's switching on are not its own, except main's last.
 * @param {{ now: number, since: number, main: string,
 *   checks: { sha: string, members: number, walk: boolean, status: string, conclusion: string | null, started: number, ended: number }[],
 *   uncovered: string[], opened: number | null }} s checks: every broad check of main (batches, base checks, main's
 *   full runs); uncovered: fast merges no batch holds; opened: when the local batch was opened, if one is
 * @returns {{ state: "off" | "ended" | "frozen" | "pending" | "needs-base" | "open", why: string, walk: boolean, rewalk?: boolean }}
 *   walk: the next batch is a fifth one; rewalk: only a check with the whole walk opens the lane again
 */
export function laneState({ now, since, main, checks, uncovered, opened }) {
  const all = checks.toSorted((a, b) => b.started - a.started);
  const batches = all.filter((c) => c.members > 0 && c.started >= since);
  const lastWalk = batches.findIndex((b) => b.walk);
  const walk = (lastWalk < 0 ? batches.length : lastWalk) >= WALK_EVERY - 1;
  const is = (state, why) => ({ state, why, walk });
  if (Number.isNaN(since)) return is("off", "the lane is not switched on, or its time is over");
  const green = (c) => c.status === "completed" && c.conclusion === "success";
  // Without a pass: failed, or cancelled, timed out or run again. Only a failure is a red main.
  const bad = (c) => c.status === "completed" && !green(c);
  const red = (c) => bad(c) && c.conclusion !== "cancelled" && c.conclusion !== "rerun";
  // Healed by a check that started after it, passed, and walked Studio when this one did.
  const healedAt = (c) =>
    Math.min(
      ...all
        .filter((g) => green(g) && g.started >= c.ended && (g.walk || !c.walk))
        .map((g) => g.ended),
      Number.POSITIVE_INFINITY,
    );
  const long = all.find(
    (c) => red(c) && c.ended >= since && Math.min(healedAt(c), now) - c.ended > RED_AT_MOST,
  );
  if (long) return is("ended", `main was red for over 15 minutes (${long.sha.slice(0, 9)})`);
  const failed = batches.filter(red);
  if (failed.some((a, i) => failed.slice(i + 1).some((b) => Math.abs(a.ended - b.ended) <= DAY)))
    return is("ended", "two batches failed within 24 hours");
  const running = all.find((c) => c.status !== "completed");
  const late = [running?.started, opened].find((t) => t != null && now - t > RESULT_WITHIN);
  if (late != null) return is("frozen", "a batch has had no result for 20 minutes");
  if (running) return is("pending", `the broad checks run on ${running.sha.slice(0, 9)}`);
  if (opened != null) return is("pending", "a batch is being merged");
  const unhealed = all.find((c) => bad(c) && healedAt(c) === Number.POSITIVE_INFINITY);
  if (unhealed)
    return {
      ...is(
        "frozen",
        `a broad check ended ${unhealed.conclusion} and none has passed since (${unhealed.sha.slice(0, 9)}): fix main, then fast-lane.mjs base`,
      ),
      rewalk: unhealed.walk,
    };
  if (uncovered.length)
    return is("frozen", `merged on fast checks and in no batch: ${uncovered.join(", ")}`);
  if (!all.some((c) => c.sha === main && green(c)))
    return is(
      "needs-base",
      `main's head ${main.slice(0, 9)} has not passed the broad checks: fast-lane.mjs base`,
    );
  return is("open", `main ${main.slice(0, 9)} is green`);
}

/**
 * Why a pull request cannot join a batch, or "". The classification is signed by its reader, of another family than
 * the authors', in the head's own record: `read-record.sh … approve "class=navigation …"`.
 */
export function joins({ pr, cover, labels, reads, authors, families }) {
  if (pr.state !== "OPEN" || pr.isDraft || pr.baseRefName !== "main")
    return "it is not an open pull request to main";
  if (labels.some((l) => l === "full-ci" || l === "all-apps"))
    return "it is labelled for the full check";
  if (cover !== "fast") return `its head's newest run is ${cover}, not a finished fast one`;
  const kind = claimed(pr.body);
  if (!kind) return "its text no longer says which kind of fast-lane change it is";
  const own = new Set(authors.map((a) => familyOf(a, families)));
  if (!authors.length || own.has(undefined))
    return "a commit names no known model, so no reader is known to be independent";
  const signed = reads.some(
    (r) =>
      r.verdict === "verdict=approve" &&
      new RegExp(`(^|\\s)class=${kind}(\\s|$)`).test(r.note) &&
      speaksFor(r.reader, families) &&
      !own.has(speaksFor(r.reader, families)),
  );
  return signed ? "" : `no independent reader has approved this head with class=${kind}`;
}

const REPO = "smithable/smithable";
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const api = (path, jq) =>
  gh("api", "--paginate", `repos/${REPO}/${path}`, "--jq", jq)
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const ancestor = (a, b) => spawnSync("git", ["merge-base", "--is-ancestor", a, b]).status === 0;
const FILE =
  process.env.FAST_LANE_FILE ?? join(homedir(), ".local/state/smithable-lane/batch.json");
const ledger = process.env.SMITHABLE_READS ?? join(homedir(), ".local/state/smithable-reads");

/** The batch being merged, or null. A file that is there and cannot be read is no "none": it throws. */
function manifest() {
  try {
    return JSON.parse(readFileSync(FILE, "utf8"));
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

const jobsOf = (id) =>
  Object.fromEntries(
    api(`actions/runs/${id}/jobs?per_page=100`, ".jobs[] | [.name, .conclusion // .status]"),
  );
const RUN =
  "{id, sha: .head_sha, status, conclusion, title: .display_title, event, attempt: .run_attempt, started: .run_started_at, ended: .updated_at}";
const covers = (head) =>
  coverage(
    api(
      `actions/workflows/ci.yml/runs?event=pull_request&head_sha=${head}&per_page=100`,
      `.workflow_runs[] | ${RUN}`,
    ).map((r) => ({
      ...r,
      jobs: r.status === "completed" ? jobsOf(r.id) : {},
    })),
  );

/** "#12@<sha> #13@<sha> walk" in a batch run's title; a base check names no member. */
export function membersIn(title) {
  return [...title.matchAll(/#(\d+)@([0-9a-f]{40})/g)].map(([, pr, head]) => ({
    pr: Number(pr),
    head,
  }));
}

function read() {
  const now = Date.now();
  const since = activeSince(
    gh("api", `repos/${REPO}/actions/variables/FAST_LANE`, "--jq", ".value").trim(),
    now,
  );
  if (Number.isNaN(since))
    return { state: "off", why: "the lane is not switched on, or its time is over", walk: false };
  git("fetch", "-q", "origin", "refs/heads/main:refs/remotes/origin/main");
  const main = git("rev-parse", "refs/remotes/origin/main");
  const at = (r) => ({
    sha: r.sha,
    status: r.status,
    conclusion: r.conclusion,
    started: Date.parse(r.started),
    ended: Date.parse(r.ended),
  });
  const batches = api(
    "actions/workflows/fast-batch.yml/runs?branch=main&per_page=100",
    `.workflow_runs[] | ${RUN}`,
  );
  // Main's own full runs count too; one that found nothing new to check skipped its jobs, and is no check.
  const full = JSON.parse(
    gh(
      "api",
      `repos/${REPO}/actions/workflows/ci.yml/runs?branch=main&per_page=20`,
      "--jq",
      `[.workflow_runs[] | select(.event == "schedule" or .event == "workflow_dispatch") | ${RUN}]`,
    ),
  )
    .map((r) => ({ r, jobs: jobsOf(r.id) }))
    .filter(({ jobs }) => jobs["full-result"] && jobs["full-result"] !== "skipped");
  const checks = [
    // A batch run again hides how it first ended, so it proves nothing: a base check does.
    ...batches.map((r) => ({
      ...at(r),
      ...(r.attempt > 1 && r.status === "completed" ? { conclusion: "rerun" } : {}),
      members: membersIn(r.title).length,
      walk: / walk$/.test(r.title),
    })),
    ...full.map(({ r }) => ({ ...at(r), members: 0, walk: true })),
  ];
  const held = new Set(
    batches.flatMap((r) =>
      membersIn(r.title)
        .filter((m) => ancestor(m.head, r.sha))
        .map((m) => m.head),
    ),
  );
  const open = manifest();
  for (const m of open?.members ?? []) held.add(m.head);
  const heads = api(
    `actions/workflows/ci.yml/runs?event=pull_request&created=%3E%3D${new Date(since).toISOString()}&per_page=100`,
    '.workflow_runs[] | select(.display_title | startswith("Fast lane: ")) | .head_sha | @json',
  );
  const passed = checks.filter((c) => c.conclusion === "success").map((c) => c.sha);
  const uncovered = [...new Set(heads)].filter(
    (h) =>
      !held.has(h) &&
      ancestor(h, main) &&
      !passed.some((sha) => ancestor(h, sha)) &&
      covers(h) !== "broad",
  );
  return {
    ...laneState({
      now,
      since,
      main,
      checks,
      uncovered,
      opened: open ? Date.parse(open.opened) : null,
    }),
    main,
  };
}

function candidate(number) {
  const pr = JSON.parse(
    gh(
      "pr",
      "view",
      String(number),
      "--repo",
      REPO,
      "--json",
      "number,state,isDraft,baseRefName,headRefName,headRefOid,body,labels",
    ),
  );
  const lines = (file) => readFileSync(file, "utf8").split("\n").filter(Boolean);
  const families = Object.fromEntries(
    lines(join(ledger, "reader-families"))
      .map((l) => l.trim().toLowerCase().split(/\s+/))
      .map(([name, ...rest]) => [name, name.startsWith("@only:") ? rest : rest[0]]),
  );
  const reads = lines(join(ledger, REPO.replace("/", "__"), pr.headRefOid)).map((l) => {
    const [, , , reader, , verdict, ...note] = l.split(" ");
    return { reader, verdict, note: note.join(" ") };
  });
  const perCommit = api(
    `pulls/${number}/commits?per_page=100`,
    ".[] | .commit.message | @json",
  ).map((m) => authorsOf(m));
  const branch = branchAuthor(pr.headRefName, families);
  // One commit that names nobody leaves the authors unknown, whatever the others say.
  const authors = perCommit.some((a) => !a.length)
    ? []
    : [...new Set([...perCommit.flat(), ...(branch ? [branch] : [])])];
  const why = joins({
    pr,
    cover: covers(pr.headRefOid),
    labels: pr.labels.map((l) => l.name),
    reads,
    authors,
    families,
  });
  return { pr: number, head: pr.headRefOid, why };
}

function dispatch(members, walk) {
  const names = members.map((m) => `#${m.pr}@${m.head}`).join(" ");
  gh(
    "workflow",
    "run",
    "fast-batch.yml",
    "--repo",
    REPO,
    "--ref",
    "main",
    "-f",
    `members=${names}`,
    "-f",
    `walk=${walk}`,
  );
}

const refuse = (why) => {
  console.error(`fast-lane: ${why}`);
  process.exit(1);
};

function main([command, ...args]) {
  if (command === "state") {
    const { state, why, walk } = read();
    console.log(`${state}: ${why}${walk ? " (the next batch runs Studio's whole walk)" : ""}`);
    process.exit(state === "open" ? 0 : 1);
  }
  if (command === "base") {
    const s = read();
    if (s.state !== "needs-base" && s.state !== "frozen")
      refuse(`no base check is needed: ${s.state}, ${s.why}`);
    dispatch([], Boolean(s.rewalk));
    return console.log(`Started the broad checks on main (${s.main.slice(0, 9)}).`);
  }
  if (command === "admit") {
    const [number, head] = args;
    const cover = covers(head);
    if (cover === "broad") return console.log("broad");
    if (cover !== "fast") refuse(`#${number}: the newest run of ${head} is ${cover}`);
    const open = manifest();
    if (!open?.members.some((m) => m.pr === Number(number) && m.head === head))
      refuse(
        `#${number}'s check covers the fast lane only and it is in no open batch: scripts/fast-lane.mjs batch ${number}, or label it full-ci for the ordinary checks`,
      );
    if (Date.now() - Date.parse(open.opened) > RESULT_WITHIN)
      refuse("the open batch is over 20 minutes old");
    return console.log("fast");
  }
  if (command === "batch") {
    const numbers = [...new Set(args.map(Number))];
    if (
      !numbers.length ||
      numbers.length > MOST ||
      numbers.some((n) => !Number.isInteger(n) || n < 1)
    )
      refuse(`name one to ${MOST} pull requests`);
    const s = read();
    if (s.state !== "open") refuse(`${s.state}: ${s.why}`);
    const members = numbers.map(candidate);
    const out = members.filter((m) => m.why);
    if (out.length) refuse(out.map((m) => `#${m.pr}: ${m.why}`).join("\n"));
    mkdirSync(dirname(FILE), { recursive: true });
    // wx: a second batch opened at the same moment loses here.
    writeFileSync(
      FILE,
      JSON.stringify({
        opened: new Date().toISOString(),
        base: s.main,
        members: members.map(({ pr, head }) => ({ pr, head })),
      }),
      { flag: "wx" },
    );
    const merged = [];
    for (const m of members) {
      const run = spawnSync("scripts/merge-green.sh", [String(m.pr), "--repo", REPO], {
        stdio: "inherit",
      });
      // The exit status is not the proof: the head being on main is.
      git("fetch", "-q", "origin", "refs/heads/main:refs/remotes/origin/main");
      if (ancestor(m.head, "refs/remotes/origin/main")) merged.push(m);
      else
        console.error(
          `fast-lane: #${m.pr} did not merge (exit ${run.status}); the batch goes on without it.`,
        );
      if (run.status !== 0) break;
    }
    if (merged.length) dispatch(merged, s.walk);
    // Kept until the run is there to hold the members: a crash or a lost dispatch before that leaves the lane shut.
    if (merged.length) {
      const wanted = merged.map((m) => m.head);
      const seen = () =>
        api(
          "actions/workflows/fast-batch.yml/runs?branch=main&per_page=10",
          `.workflow_runs[] | ${RUN}`,
        ).find((r) =>
          wanted.every((h) => membersIn(r.title).some((m) => m.head === h) && ancestor(h, r.sha)),
        );
      let run;
      for (let i = 0; i < 12 && !run; i++) {
        spawnSync("sleep", ["5"]);
        git("fetch", "-q", "origin", "refs/heads/main:refs/remotes/origin/main");
        run = seen();
      }
      if (!run)
        refuse(
          `merged ${merged.map((m) => `#${m.pr}`).join(", ")}, but no broad check holds them all: start fast-batch.yml by hand; the lane stays shut`,
        );
      console.log(
        `Broad checks on ${run.sha.slice(0, 9)}: run ${run.id}${s.walk ? ", with Studio's whole walk" : ""}.`,
      );
    }
    rmSync(FILE);
    return;
  }
  refuse("usage: fast-lane.mjs state | base | batch <pr> [<pr> <pr>] | admit <pr> <head>");
}

if (
  process.argv[1] &&
  realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
) {
  // An answer that could not be had is a refusal.
  try {
    main(process.argv.slice(2));
  } catch (e) {
    refuse(
      String(e.stderr || e.message)
        .trim()
        .split("\n")
        .at(-1),
    );
  }
}
