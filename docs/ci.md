# CI: what runs where

Two kinds of run, by cost. GitHub's runners are billed by the minute. The self-hosted runner is Johan's dev machine; since T2449 no job of this workflow runs on it, and sessions' local gates run there through `scripts/gate.sh`.

| Run | Where | What |
|---|---|---|
| Every pull request (not plain documents) | GitHub, `ubuntu-latest` | the short checks, a job each and side by side: `scope`, `secrets` (the scan below), `policy` (the fix-file rule, the age of the stack's pins, package updates read), `lint`, `build` (which also type-checks generated apps), `units`; `short-result` is green only when all six ended in success. With them `site`, and `studio-smoke` for a Studio change, unless the pull request is in the wide lane (below). |
| A push to main | GitHub, `ubuntu-latest` | the short checks, one run at a time (T5514): two changes that only clash together show within minutes, and `short-result` tells a release which commit of main passed. While the wide lane is on, every long check too (the row of main's full check, but `studio:browser-tests` and `studio:first-look`), as below |
| The full check on a trusted engine pull request (labels `full-ci` or `all-apps`, or every engine change when `FULL_CI` is on) | GitHub, `ubuntu-latest`, in parallel parts (T2449) | the same jobs as main's, below, but `studio:browser-tests`, `studio:first-look` and the undo burst, on what a local gate would run: `full-plan` runs `scripts/gate.sh --plan` with the list `scope` passes it (the pull request's own commits against its merge base, as the gate's sample), and `scripts/full-groups.mjs` turns that plan into the apps' groups and Studio's parts (walk and release review when the plan says Studio, the visual matrix when it says so, the selection steps under `full-ci`, the lock-age check when the adapter changed). Nothing waits in the machine's gate queue. A failed walk fails the check, as on main (its hosted failures were fixed in T2637). One difference from the machine: a hosted runner keeps no note of the apps that failed in the branch's last run, so a narrowed plan does not add them back. |
| The full check on main: once a day in the evening (17:11 UTC, with a spare at 18:11; the machine's timer asks at 19:30-20:30 Mariehamn when GitHub started none), and Run workflow | GitHub, `ubuntu-latest` (free for a public repository), in parallel parts (T2254) | `full-plan` lists the example apps in groups (`scripts/full-groups.mjs`: crm and booking alone, the rest three to a job, every folder of `examples/` in exactly one group); `full-apps` runs one group each, `full-studio` runs Studio's walk, the release review, the selection steps, the visual matrix and the undo burst, one job each, and on this daily or hand-started run (not the run after a merge) every other `scripts/*-browser.test.mjs` but those that say at their top why not (`studio:browser-tests`, one at a time) and the plain first-look walk (`studio:first-look`); `full-result` is green when all passed and is what `release` and the next day's duplicate check read. About twelve minutes in all, against one to three hours behind the machine's gate queue, and no load on the machine. A part that fails is rerun by hand from the run's page and noted: no step retries by itself, as a retry would hide a real race. The note is one line on the pull request, or, for a run on main, a note on the task of the change the run covered. App installs are not frozen, as on the machine (an app's steps add a library and install again, which a frozen install refuses). |
| One example app's test or one Studio step, asked for by a session (`scripts/ci-one.sh <example \| studio:part> --pr <n>`, which starts it on the pull request's branch; a label `one:<example>` or `studio:<part>` starts it too, and the pull request's whole CI again, as every label does; or `--ref <branch>` with Run workflow) | GitHub, `ubuntu-latest`, `.github/workflows/one.yml` (T2450) | in place of `pnpm test:apps:one` or a Studio run on the machine: the selection is checked by `scripts/full-groups.mjs --one` (a folder of `examples/` or a Studio step it names, nothing else) before anything runs; the pull request's head is tested, a fork's starts nothing, the label is taken off so adding it again runs again, and the run prints its address, commit and selection. Never part of `check`. `ci-one.sh` prints the run's id for `gh-wait.sh run`, and `ci-one.sh --why <id>` the failed steps. Not for interactive diagnosis or site content. A pull request that changes a walk's own files merges only when that walk passed with them: here, in the full check or on the machine, unless a commit's `Walk-not-run: <reason>` excuses it (T4790, `scripts/walk-merge.mjs`). |
| A green scheduled full check on main | GitHub, `ubuntu-latest` | `release`: asks smithable-cloud's Release images to release that commit (`if_new`: only when either repository moved since the last release), so this asks for at most one release a day (one per daily full check). Needs the secret `CLOUD_RELEASE_TOKEN` (smithable-cloud only, Actions read and write); without it, or when it has lapsed, the job is yellow and the cloud's own daily schedule releases. |
| Pull requests from forks | never in the full check | the `full-plan` and `full-result` jobs' condition; and outside contributors' runs wait for a maintainer's approval (the repository's Actions setting) |
| A fork's pull request that changes the engine | `check` stays red with the reason | the short checks and the site run, but the full check never does here, so a green status would say more than was checked; a maintainer runs `scripts/gate.sh` on the branch and merges as the administrator |
| The weekly long run of the random tests: Sunday 21:00 UTC, or Run workflow with a scale and a seed | GitHub's runners, in parts side by side: core, the adapter, the command line, the rest, and the random type check | `weekly.yml`: every fast-check property with `FC_SCALE` times its cases (100) and this week's date as the seed, each part with 300 minutes for its tests (the job's own limit is 345, so the log is still uploaded). Each part prints a line as a property starts and ends (`FC_PROGRESS`, `scripts/weekly-progress.mjs`). `scripts/weekly-report.mjs` writes the week's issue, one per week and kind with a comment for each further run: "Weekly properties: a failure in <week>" with the seed and the case, or "Weekly properties: cut short in <week>" when parts only ran out of time, naming what each was on. Run a case again with `FC_SEED=<seed> FC_SCALE=<scale> pnpm exec vitest run properties`. The type check (`scripts/random-typecheck.mjs --seed <seed>`) makes eight starter apps, applies a random sequence of changes to each through the command line and type-checks the app: a change the operation layer took must leave an app that type-checks. The compiler never rewrites `src/custom/`, so a type error there passes only when the change's result named the file and the error is about a renamed or removed name. |
| A docs publish (smithable-cloud's Docs workflow) | GitHub, `ubuntu-latest` | builds `pnpm site` and uploads `site/vad/<version>/` first, on its own: the voice detector's runtime, model and worker that Studio fetches with integrity hashes (`scripts/vad-assets.mjs`), cached a year as immutable (the version is in the path), `application/wasm` for the WebAssembly; older versions stay, since nothing there is deleted. The docs CDN answers every path with `Access-Control-Allow-Origin: *`, which a cross-origin fetch with an integrity check needs. Then the rest of the site. |

## The short checks and the wide lane

`check` is the one required status. What it stands for:

| Pull request | `check` is green when |
|---|---|
| any, while the wide lane is off | `short-result` and `site` passed, and `studio-smoke` when Studio changed |
| labelled `full-ci` or `all-apps`, the lane on or off | the same, and `full-result`: every long check it was planned |
| the lane is on, and something keeps the change out | the same as with the lane off |
| the lane is on, and nothing keeps the change out | `short-result` passed. The job `after-merge` says on the pull request what has not run |

The wide lane (T4837) is on only while the repository variable `WIDE_LANE` is exactly `true`; there is no such variable until the maintainer sets it (`gh variable set WIDE_LANE --body true`; `false` turns it off; GitHub compares a trigger's condition without case, so `TRUE` would start the runs after a merge and still let nothing into the lane). With it on, the browser walks, the example apps and the site run on main after the merge, and no merge waits for them.

- What stays out by its paths: `scripts/lane-scope.mjs`, main's own copy, with the sensitive list (`scripts/sensitive-paths.txt`), dependencies, the schemas of the spec and the themes, the build, check and release scripts, and product files named after sign-in, access, stored data, mail, payments, publishing, legal text or secrets. In doubt a path is out. The `scope` job's summary names the path. So do a fork's pull request and a list of changed files that cannot be read.
- What no path shows (a change a revert would not take back, or one its reader is unsure of) is kept out with the label `full-ci`.
- After a merge, while the lane is on: each push to main starts a run of the short checks and all the long ones, on that commit: the full check, the site and, whatever changed, `studio-smoke`. One such run goes at a time. A push meanwhile waits, and a newer one takes its place: the replaced run ends cancelled without a job, and its commits are in the next run. A run started again has a place of its own, so it and the runs of newer merges never cancel each other. Plain documents start a run too, so that every commit is in one. `short-result` says whether that commit's short checks passed, `full-result` whether everything did.
- What a run covers (T4838): the job named `covers <from>..<to>` of each full run on main, the daily one too, has main's commits it tested by their whole hashes, `<from>` itself not among them, and the `scope` job's summary lists them. `<from>` is the last commit an earlier full run tested to an end, green or red, so a run that was replaced, cancelled or lost leaves its commits to the next one and every commit is in a range. `scripts/covered-range.mjs` works it out. What it cannot read it does not claim, and the range is then too short rather than too long. It asks GitHub for a minute at most, since every check waits for the job it is in.
- The daily run stays as it is and does not count a push's run as its own: it scans the whole history and asks for the release.
- What holds a merge back (T5511): `scripts/merge-green.sh` asks `scripts/main-state.mjs` just before it merges. (1) Main is broken when the repository variable `MAIN_BROKEN` is set, or when the short checks of main's last run that finished them are red; then only its mend merges, plain documents wait too. The orchestrator or HA names the mend: `gh variable set MAIN_BROKEN --body "mend #123: the cli does not build"`, and takes the mark off when main is sound: `gh variable delete MAIN_BROKEN`. A red run stands until a newer one on main has its short checks green: the mend's merge starts it, and `gh workflow run ci.yml --ref main` starts another when that one was lost. (2) When main has changed a file that the pull request changes too, since the commit of main its green run was built with (the first step of `check` names it), main is brought into the branch and the checks run again; Markdown, snapshots and `*.gen.ts` are left out. Each refusal of either kind is a line in `held.log` beside the records of reads (`~/.local/state/smithable-reads/`): the time, the pull request, the session and the reason with the files.
- When the lane closes, a pull request that had only the short checks no longer merges: `scripts/merge-green.sh` refuses it until its whole run is run again, which then runs the rest too. While the lane is open it merges such a pull request only when a reader who passed that exact head has also recorded that a revert takes the whole change back.

## The secrets scan

Main's daily run scans the whole history (the step "Secrets in the whole history" of the job `secrets`, about eight minutes). A pull request, and a push to main, is scanned from the commit that scan last passed: `scripts/secret-scan.sh`, main's copy of it and never the pull request's, reads every commit since then, merge commits against each parent, with the same scanner and rules (T4642). It scans the whole history instead, as main does, when main's newest daily run has no scan that passed (it failed, was cancelled, is still to come or cannot be read), when that scan is more than 30 hours old, when its commit is not in the pull request's history, when the scanner or the rules have changed since, and when the pull request itself changes `ci.yml`, the script or the rules. Only a daily run that skipped everything because the run before it was of the same commit is passed over, to that run. The step's log has the reason. What the script cannot guard is a pull request that rewrites the workflow; that is on the sensitive list and read before it merges.

## The runner on the machine

One runner per repository (a runner serves one repository; an organization runner would need an organization-admin token). The engine's is registered as `smithable-ci` with the labels `self-hosted, linux, x64, smithable`. It runs as a system user of its own, `smithable-ci` (home /var/lib/smithable-ci, no login shell), which holds no credentials and cannot read the developers' home folders: a pull request's code runs in the job, so the job gets nothing it would not be safe for that code to have. The machine's gates and the runner's share one queue in /var/lib/smithable-gate, a setgid directory of the group `smithable-gate` that both users are in (`scripts/gate.sh` uses it when it is there and ~/repos otherwise).

Install (the machine's owner, once, with sudo; a long-running service is not something a session installs itself):

```sh
# The user, and the gate queue it shares with the machine's developer ($USER)
sudo useradd --system --create-home --home-dir /var/lib/smithable-ci --shell /usr/sbin/nologin smithable-ci
sudo groupadd smithable-gate
sudo usermod -aG smithable-gate smithable-ci
sudo usermod -aG smithable-gate "$USER"   # applies at the next login (on WSL: wsl --shutdown)
sudo install -d -o "$USER" -g smithable-gate -m 2775 /var/lib/smithable-gate

# Node and pnpm for that user, where the job looks for them (fnm's default alias)
sudo -u smithable-ci -H bash -c 'curl -fsSL https://fnm.vercel.app/install | bash -s -- --skip-shell &&
  ~/.local/share/fnm/fnm install --lts && ~/.local/share/fnm/fnm default lts-latest &&
  PATH=$HOME/.local/share/fnm/aliases/default/bin:$PATH npm install --global pnpm'

# The runner
ver=$(gh api repos/actions/runner/releases/latest --jq .tag_name | sed 's/^v//')
token=$(gh api -X POST repos/smithable/smithable/actions/runners/registration-token --jq .token)
sudo -u smithable-ci -H bash -c "mkdir -p ~/runner && cd ~/runner &&
  curl -fsSL https://github.com/actions/runner/releases/download/v$ver/actions-runner-linux-x64-$ver.tar.gz | tar xz &&
  ./config.sh --unattended --url https://github.com/smithable/smithable --token '$token' \
    --name smithable-ci --labels self-hosted,linux,x64,smithable --work _work --replace &&
  cp bin/runsvc.sh ."
# The service starts runsvc.sh, as the runner's own svc.sh install does: it turns systemd's SIGTERM into
# SIGINT, on which the runner stops its own listener. Started as run.sh, each stop or restart left
# that listener running (KillMode=process ends only run.sh), and two listeners on one folder fail
# each other's checkouts (2026-10-08).
sudo tee /etc/systemd/system/actions-runner-smithable.service >/dev/null <<'UNIT'
[Unit]
Description=GitHub Actions runner (smithable engine)
After=network-online.target
[Service]
User=smithable-ci
Group=smithable-ci
SupplementaryGroups=smithable-gate
UMask=0002
WorkingDirectory=/var/lib/smithable-ci/runner
ExecStart=/var/lib/smithable-ci/runner/runsvc.sh
Restart=always
RestartSec=10
# The default soft open-files limit is 1024; seven dev servers and a browser need far more, and ran
# into it as pages that never opened. A shell has 1048576.
LimitNOFILE=1048576
KillMode=process
KillSignal=SIGTERM
TimeoutStopSec=5min
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload && sudo systemctl enable --now actions-runner-smithable
systemctl status actions-runner-smithable --no-pager | head -5
```

The first three runs each lost a browser step to a page that never opened: the service's soft limit on open files was 1024 (a shell's is 1048576), which seven dev servers and Chromium exhaust; `LimitNOFILE` in the unit fixes it. The job runs three examples at a time (`TEST_APPS_CONCURRENCY=3`; a session's gate runs all seven), since the runner shares the machine with the sessions' builds and tests: the first two runs each lost one browser step to a hydration wait under that load. The job finds Node through fnm's default alias (`~/.local/share/fnm/aliases/default/bin` of the runner's user, put on the job's PATH by the workflow), installs Playwright's Chromium into that user's cache when it is missing, installs the dependencies into the runner's own checkout (`_work/smithable/smithable`), and runs the gate on ports 8600 and 8610, which no session uses. The generated apps' commits are made as `CI <ci@smithable.invalid>` through the job's environment.

## Ports the runner uses

The `full` job's gate takes `TEST_APPS_PORT=8600` and `TEST_STUDIO_PORT=8610`. Each example gets ten ports from the base and uses its port P, P+100, P+200 (the smoke tests) and P+300 (the no-secret check), so the runner owns **8600 to 8999**. Nothing else on the machine may listen there: a session's own dev server or Studio in that range answers the runner's checks instead of the example under test (2026-10-07: a stranger-walk server on 8640 failed the marketplace checks of two runs). A session's gate takes a base whose whole span stays clear of it (A: 7000, so 7000–7399; Fable: 9600, so 9600–9999), and anything run by hand (a walk, a dev server, `test:apps:one`) goes on its own hundred outside every gate's span (A: 9100–9299; Fable: 9500–9599).

## When the machine is off

A pull request that touches the kit, the templates or the generator needs a fix file (`fixes/README.md`) or the label `no-fix-file`. Label it first, then run the failed check again: the rule reads the pull request's labels as they are when it runs (A 243), so the rerun passes.

A queued job waits for the runner for up to 24 hours, then fails as "no runner". The scheduled check of main simply runs when the machine is back; a labelled pull request's check waits with it. `~/repos/stop` stops sessions, not the runner: a gate it holds finishes; the runner's queue drains when the machine is on.

## Removing the runner

```sh
sudo systemctl disable --now actions-runner-smithable
token=$(gh api -X POST repos/smithable/smithable/actions/runners/remove-token --jq .token)
sudo -u smithable-ci -H bash -c "cd ~/runner && ./config.sh remove --token '$token'"
```

## Further checks, run by hand

These scripts came with the 2026-11 remediation. Apart from `test:release-review`, they are not part of `pnpm check` or the gate: run them when working on what they cover. `test:booking` stays by hand for now (a candidate for main's scheduled full run later, not for every gate).

`pnpm test:booking`: an independent published booking fixture with ordinary synthetic email-code login, direct browser/API/MCP authorization and file checks, final-place contention, cancellation/rebooking, complete versus scoped export, revoked keys and mobile navigation. The same oracle runs on clean generated code and three narrow fault-injected fixture builds (permission, count, persistence); a defect must fail its intended check. Fixture code lives in disposable directories, with no external mail or model calls. Only JSON evidence under `test-results/booking-*.json` is intended for sharing; retained failed fixture directories can contain synthetic credentials and raw browser diagnostics. It also runs the disposable incoming-attachment HTTP fixture: it typechecks a fresh support app, creates mail and a threaded reply, and checks literal persisted fields and attachment bytes. Stream overflow/deadline/cancellation and concurrent failed-mail cleanup have focused runtime regressions in the CLI units.

`pnpm test:ci-result`: `scripts/ci-result.sh`, an aggregate for a workflow's required check that rejects missing, skipped, cancelled and failed required jobs, and its test. The workflow does not use it yet.

`pnpm test:release-review` (in the gate's Studio phase, after `test:studio`; about forty seconds): a disposable project and real browser verify Studio's release review in its unknown, synthetic passed, stale and unavailable check states, access widening and potential data loss. Its positive evidence is explicitly seeded test metadata, not a real security scan or deployment. Unit fixtures separately verify source binding and missing recovery evidence. Local release evidence is not hosted operational evidence. It also exercises the generated development clock over authenticated HTTP. Versioned scenario/reset/clock/maintenance tests run with the CLI units.

Run `node --test scripts/landing-entry-browser.test.mjs` from the repository root when changing landing entry motion. Use Node 26, the installed workspace dependencies, and Playwright's Chromium with its host libraries. On a fresh Linux test runner, `pnpm exec playwright install --with-deps chromium` provisions the browser and libraries. This standalone check loads the kit stylesheet into an in-memory page. It checks that single-line text and 1px rules keep their entry travel, that late text and rules settle at the bottom at desktop and phone widths, that scrolling back reverses the entry, and that reduced motion shows the settled state. Run it by hand outside the gate and release-review suite.

`node --test scripts/staged-upgrade.test.mjs`: the staged-upgrade check (`scripts/upgrade-flow.mjs`) in isolation, when working on maintenance.

Local performance measurements: `node scripts/benchmark-expensive-paths.mjs --lifecycle` generates an owned temporary booking app, measures synthetic 1k/10k/100k datasets and small-file scans, and records environment, timings and failures under ignored `test-results/`. `--selection-only` separately checks numeric relation titles and explicit-list browser selection; `--out <file>` chooses its report. `--keep` retains the private disposable fixture for diagnosis. A cold rescan refers to the app's count cache, not cold operating-system caches. Build/preview timings describe this machine and do not establish hosted latency.
