# The result of a change: what it will do, and what was verified (design)

Status: step 1 built (PR #1057), step 3 (MCP) built, 2026-11-07. Proposed 2026-11-07, Fable, on Johan's decision from the builder-inspiration review ("What
a change verified, and what it will do: one result for every change"; backlog Fable 100, with
Fable 27; the stale plan is A 232); build after Johan reads it: core and CLI first (§7). A second
reviewer's points taken the same day (failures before not-run in the line, per-environment
results, recounting at Apply, structured targets for sampleusers).

## 1. Today

- An operation answers `OperationResult` (packages/core/src/apply.ts): `ok`, the files,
  `description`, `destructive`, `effects` (`Effect[]`: renames, removed fields, changed choices,
  removed pages and actions, imports); or `ok: false` with `diagnostics`.
- The host (`runOperation`, packages/cli/src/op.ts) validates, writes, regenerates with the
  app's tools, snapshots and migrates the development database, and commits a checkpoint; a
  failure at any step rolls back. Undo goes through the same pipeline. It prints one line.
- ARCHITECTURE §8 draws "typecheck → tests (fast level)", but an operation runs neither. Tests
  run on `smithable test` only (`data/.smithable/test-results.json`); no browser runs.
- A destructive change stops once with what it loses (`dataImpact`, counted in the database).
  MCP adds a line when custom code uses a changed field (`customUsers`), and tells the agent not
  to verify anything. `smithable validate --json` prints `{ valid, diagnostics }`.
- `pnpm check` and `scripts/gate.sh` verify the engine, not the person's app.

So "applied" says the pipeline did not fail. It does not say which checks ran, so nobody can
tell "tested" from "not looked at", and a green word from an earlier change reads as true now.

## 2. The rule

Every change, whoever makes it (CLI, Studio, MCP, a model's proposal, an undo, a batch), has one
result with two sides: **before**, what it will do (§4); **after**, what was checked (§3).

1. A check is **passed**, **failed**, **not run**, **inconclusive** or **not configured**.
   Passed only when it ran and found what it looked for.
2. Nothing is passed by default. No tests in the app: not configured. Tests, none naming what
   changed: inconclusive. Skipped: not run. A lost browser, a timeout, a target's own model
   failing: inconclusive. A check that fails makes every later check not run, with it as reason.
   The rules an owner keeps (`kept`) stand apart: only a change that was not committed blocks
   them, and they block nothing.
3. A result belongs to one revision (the checkpoint's commit) and one environment. A later
   change starts with no check passed; nothing is inherited.
4. Each check has a kind: **deterministic** (the engine or the compiler read or wrote; none of
   the app's code ran), **unit** (the app's tests), **end-to-end** (a browser drove the app). An
   operation is never called an end-to-end test.
5. Depth is chosen, and each depth includes the one before (§3.3). The result names the depth
   that ran and why.

## 3. The result's shape

No second schema: `OperationResult` gains one optional field, `verification`, on both branches.
Core fills what it can (pure, in the browser too); the host fills the rest.

```ts
type CheckState = "passed" | "failed" | "not-run" | "inconclusive" | "not-configured";
interface Check {
  id: "spec" | "generate" | "migrate" | "data" | "dependencies" | "typecheck" | "tests" | "kept" | "browser" | "outside";
  kind: "deterministic" | "unit" | "end-to-end";
  state: CheckState;
  says: string;          // one plain sentence: "12 of 12 customers kept a phone"
  reason?: string;       // why not run, inconclusive or failed: "blocked by typecheck"
  at?: string;           // when it ran
  evidence?: { ran?: number; failed?: number; failures?: string[]; log?: string; rules?: KeptResult[] };  // rules: kept, a state each
}
interface Verification {
  revision: string;      // the checkpoint's commit; "" before the change and on a failure
  base: string;          // the revision the change was made against (always the host's)
  environment: { where: "local" | "studio" | "hosted"; engine: string };
  depth: "change" | "tests" | "browser";
  changed: { models: string[]; fields: string[]; pages: string[]; actions: string[] };
  consequences: Consequence[];   // §4
  checks: Check[];
}
```

On `ok: false` the top-level `diagnostics` stay the authority; the failed check points at them.

### 3.1 The checks

| Check | Kind | Source today | Passed when |
|---|---|---|---|
| spec | deterministic | `validateSpec`, as `validate --json` | no error |
| generate | deterministic | `generate` with the app's tools | exit 0 |
| migrate | deterministic | the migration on the development database | applied, or none needed (said) |
| data | deterministic | non-empty values per touched column, counted before and after | equal, apart from what the change set out to remove |
| typecheck | deterministic | the app's `tsc` | exit 0 |
| tests | unit | the owner’s tests, plus those `findTests` names for `changed` at depth `tests` | ran > 0, failed = 0 |
| kept | unit | the rules in `smithable.kept.yml`, tried in a disposable copy ([keep-checking.md](keep-checking.md) §4) | every confirmed example came out as confirmed, and the spec agrees |
| browser | end-to-end | a sampleusers report for this revision (§5) | the report passed |
| outside | deterministic | effects on mail, timers, integrations (§4) | never: not configured when nothing outside is touched, else not run, naming what would fire |

"Data preserved" means the counts held, and the check says so; it does not compare values. A
table with no rows passes with "no records to keep".

`kept` comes after `tests` in the order. It is not blocked by dependencies, typecheck or tests:
code that does not compile makes it inconclusive. A consequence can be about `kept` too (§4).

### 3.2 Revision, environment, failure

The host fills `base` before the change (`projectRevision`, as theme Apply's
`expectedRevision`) and `revision` after the commit. A result is kept per revision and place,
`data/.smithable/verified/<commit>-<where>.json`, local like the rest of `data/`; a deeper run
on the same revision replaces those checks with their new `at`. A result for another revision
is shown as "for an earlier version" and nothing of it carries over.

A result names the engine that made it. After Smithable is updated, `smithable verify` on the same
revision keeps what the change itself did, which happened once (generate, migrate, data, outside).
What can be run again (spec, dependency setup, type check, tests, browser, the kept rules) counts
only for the engine that ran it, and is not run until this one has. A browser report that names
another engine is refused; one that names none, as sampleusers' do today, is taken for this one's
on the word of whoever records it.

The checks up to the commit (spec, generate, migrate, data, and typecheck when asked) roll the
change back when they fail, as today; such a result has `revision: ""`, is returned and not
kept. Tests and browser run on the committed revision and never roll back: a failure is kept,
and undo is one step. No change (an Apply that writes nothing) makes no revision and no result.
Edits outside the operations (custom code in an editor) get a result from `smithable verify`
on the current revision; with uncommitted edits it verifies nothing and says why.

### 3.3 Depth

- `change` (the default everywhere) checks the spec, generation, migration, data and outside
  effects. Locally, after an operation or undo, the owner’s tests start in the background once the
  project lock is released. The tests and `kept` rules share a disposable copy of that revision
  and its installed packages. Each has a separate timer and result. The rules’ temporary files
  and data are removed before the tests start. Missing packages give an inconclusive
  result. A newer change can replace a queued one. The skipped revision says why it did not run.
  Studio reads the result again while tests are pending. Smith checks the saved revision before
  reporting completion. On the hosted service the app’s tests run at publication (see
  [keep-checking.md](keep-checking.md) §8). Use `smithable verify` to see the result from the command line.
- `tests` adds dependency setup, type checking and the tests for `changed`. The selection always
  includes the owner's tests, even when they name none of the changed concepts. Run
  `smithable op … --verify tests` or `smithable verify --depth tests` on the current revision.
- `browser`: adds a sampleusers run for the changed pages. No scenarios, or no sampleusers
  installed: the browser check is not configured.

The owner's tests are the app's `src/**/*.test.ts` files outside `src/kit/` and
`src/generated/`, plus the examples for custom actions in `src/generated/actions/`.
An app without any of these starts no extra test process. A failure names the test and its
file in the change result. A file that fails to load is named on its own. Every generated
app build runs this selection before compiling, unless the publisher has already run the
full suite successfully for that build. A build started inside a test skips this hook
to avoid running the same test recursively. A failing test stops the build.

The gate's plan (`scripts/gate.sh --plan`: phases from what changed, skipped ones named) is the
model; the gate itself stays the engine's.

## 4. Before a change: its consequences

The same `Verification`, made before Apply with `revision: ""` and every check not run, so the
before side and the after side are one object read twice. `consequences` is a list:

```ts
interface Consequence {
  about: "records" | "access" | "custom-code" | "outside" | "media" | "kept";
  says: string;               // "4 of 31 orders lose their discount code"
  undo: "full" | "data-snapshot" | "none";
}
```

- **records**, from the effects: a removed field's values, a default filled into existing
  records, a choice value moved, a rename (no values lost), a required field over empty values
  (`requiredButEmpty`, still refused). The host counts with the queries `dataImpact` runs.
- **access**: who gains or loses what, from the access rules before and after (the reading
  `explain-access.md` and `answerQuestion` use): "Members can no longer see invoices". A public
  condition that changed is said with both conditions, and records that are given a value it names
  are said by the value they had. A line that lets visitors read records they did not (`asks`)
  is in the question before the change, as a loss is: on the command line, to an agent and in Studio.
- **kept**: a rule the owner keeps checked ([keep-checking.md](keep-checking.md) §6) that the
  change turns an answer of, moves to a moment nobody answered, or can no longer be checked; it
  names the `rule`.
- **custom-code**: the files in `src/custom/**` that use what changes (`customUsers`, widened
  from three operations to every effect through the index's `findImplementation`).
- **outside**: what undo cannot take back: mail or calls that start or stop firing, a timer
  newly due, an integration's settings; always `undo: none`. What a mail or a call carries is
  named when a change alters it, though the entry itself is untouched (a field added, renamed,
  given another type or removed): "The mail bookingMade to the record's owner will list Note."
- **media**: each place that loses a stored file (media-storage.md §2), from the operation's
  `lostMedia`: the photo library keeps the file, so `undo: full`.

Core makes records (without counts), access and custom code from the files and effects; the
host adds counts and outside. A destructive change still asks once, now with this list.

### 4.1 A plan is tied to its base

A proposal (Studio's preview, `smithable ask`, the wizard's batch) is kept by the host and
applied by its id, never sent back by the page. When another change has landed since, the host
refuses the Apply, as theme Apply does, the consequences are made again and the preview says "The
app changed since this plan was made; this is what it will do now." The person confirms the
refreshed plan with one click. A change from a form that loses something is agreed to by a digest
of what was shown. Records change without a commit, so a proposal that takes something away is held
to them as well, whether it has one step or several: when it is shown, the host reads one short text
of every record of the app and of who has which role, at one moment and before it counts anything,
and reads it again at Apply, just before the first step. When the two differ, the consequences are
worked out anew and the confirmation is asked again, in the terminal too. A question asked again has
a name of its own, and only an Apply that carries it answers it. When the records cannot be read,
nothing is applied. A proposal that takes nothing away reads no records for this. When one of several
steps no longer fits the app, Apply begins none of them and names that step: each step is applied on
its own, so the ones before it would stay.

A proposal of one step says what the same change says in a form. One of several steps says what the
whole of it does to the app as it is now: how many have a value in what goes or changes, who holds a
role that goes, and where a published app may not start. What a later step does to the values an
earlier one leaves is not said, because nothing can count it yet.

A form's change, and a batch edited in the wizard before it is applied, are held to the records in
the same way: the same short text, read before anything is counted, is part of the digest the yes
answers. So a value replaced by another, or two people who changed roles, is asked about again though
every count is as it was. The questions about going back, after a change that was cut off and before
an undo, are held to the records that would go: what they hold is read at the same moment as the
numbers in the question ([undo-sign-in.md](undo-sign-in.md) §4).

Two things are accepted. It asks again also when the record that changed is one the change does
not touch. And what is entered between the comparison at Apply and the migration, or between two
steps, some seconds, goes with the change though nobody was asked; undo brings it back.
This is A 232.

## 5. Where it shows

1. **CLI.** `smithable op … --json` prints the result. Without it: the description, then a line
   per check that is not passed ("Tests not run: smithable verify --depth tests").
2. **Studio.** One line under the preview, in a fixed order: applied or not; data; then a failed
   or inconclusive check if any, else the deepest check not run, leaving `outside` out unless
   something would fire: "Change applied. Data preserved. Browser flow not tested." The line
   opens the details (each check with state, reason and evidence; the consequences). Those are
   Code mode's words. Without it the same is said to an owner, by what a check finds and never
   by its name, a file or a command: "Saved. Your records were kept. The app has not been
   tested after this change.", and "Not checked: whether the app's own tests pass." The
   proposal preview shows the consequences above Apply, and a stale plan as §4.1. "Test it"
   runs the next depth on the same revision.
3. **MCP.** The same object as the tool result's structured content, the text beside it as now,
   and `smithable_verify`. The instructions: "The result says what was verified. Never treat a
   check that was not run as passed."
4. **sampleusers.** Reads the result (`--json` or the kept file) for the revision, `changed`
   and what is already checked; it keeps its own assertions. Its report is handed back through
   `smithable verify --record <report>`, which refuses a report for another revision and maps
   it: passed is passed, failed is failed, blocked is not run with the blocking step as reason,
   and budget exhausted, cancelled, inconclusive or any other state are inconclusive.

## 6. What it never does

- Adds nothing to the spec: a result, not a construct, so ARCHITECTURE §2.4's five questions do
  not arise.
- Calls a check passed without evidence, or carries a state across revisions or environments.
- Runs the deep checks by default, or slows an ordinary operation beyond the counts. The kept
  rules run after every change, but after its answer.
- Holds record values: counts and names, never a customer's data.
- Replaces `pnpm check`: the gate tests Smithable; this tells a person about their app.

## 7. Build order

1. **Core and CLI (Fable).** The types; records, access and custom-code consequences in core;
   the checks, counts and outside in `runOperation`, and so in an undo of an earlier change,
   which goes through it; `--json` and `--verify` on `op`; `smithable verify` with `--record`;
   the kept file; ARCHITECTURE §8 says what runs. An undo of the latest change (a revert and a
   snapshot restored) makes no result in step 1; `smithable verify` on its revision says what
   was not run. Its own result comes with Studio's step.
2. **Studio (A).** The line and its details; the consequences on the proposal preview; the
   stale plan (A 232); "Test it".
3. **MCP (Fable).** Structured content, `smithable_verify`, the instructions.
4. **sampleusers (C).** Reading the result and `changed`; handing its report back.

## 8. Open questions

1. Studio's depth after a model's change: `change` like every other, or `tests` when the app
   has tests? Recommended: `change`, with "Test it" one click away.
2. When `custom-code` lists files, should the change run `tests` by itself (the result saying
   why)? Recommended: yes, since the operation cannot see inside the code it may break.
3. On the hosted service, do browser checks run on request only, or after each deploy?
   Undecided.
