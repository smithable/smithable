# Which parts of the spec have a running-app check?

Use the latest successful full run with all examples. Download its `spec-checks-*` artifacts into one empty directory, with the JSON files side by side. Run `node scripts/spec-coverage.mjs --results DIRECTORY` at that revision to print the verified list and count. For a local run of all examples, use `test-results/spec`. The count names the run and its tested commit (or `local`). Retried jobs from that run count together. Missing checks, mixed commits or runs and changed check scripts invalidate the report.

Running without `--results` checks the inventory and shows how many entries have links. This is the lint check. A link alone does not establish that a check passed.

- [Assertions](spec-assertions.tsv) lists each linked entry with an example, a named example flow in `scripts/test-apps.mjs` and the assertion that would fail if the behaviour changed.
- [Not run yet](not-run.txt) lists everything still missing that evidence. Some entries may already have tests that have yet to be linked. Each line gives a task, a prefix and an explicit list of endings separated by `|`. For example, `T5914 smithable.yml.app. name|currency` covers just those two keys. A new sibling needs its own decision.

## Counting

Start with the published JSON schemas in `packages/core/schema`, including companions and themes. Count each named property and each listed choice (`enum` or `const`) once per file and path. A dot introduces a key, `*` stands for an owner-supplied name, `[]` for an item and `=` for a listed value. Free text and ranges have no list of choices.

Alternatives at the same path share entries. The number and text spellings of the format version count once. In content, a section can have a reserved name such as `form`. The repeated section definition counts under `pages.*.*`, and the form's own fields under `pages.*.form`.

## Recording a check

1. Find or add a flow in the full example run. Check the effect in the running app. A key appearing in YAML or a generated snapshot earns no credit on its own.
2. Give the check a unique ID. Wrap its failure condition in `specFailed`, for example `if (specFailed("day-count", days !== 7)) throw new Error("Expected seven days");`. Keep the expected result independent of the code being checked.
3. In `checks` in `scripts/spec-coverage.mjs`, list the example, flow, ID and paths. The recorder checks the temporary app’s YAML while the flow runs, including settings the test adds and later undoes. Skipping a linked check or catching a failed check still fails the example.
4. Remove only the linked endings from the outstanding inventory and run `node scripts/spec-coverage.mjs --write` to refresh the source index. Review the diff and run full CI with all apps. Verify the resulting report before crediting the entries. Keep untested entries on the outstanding list with their task.

## Auth checks

The CRM checks compare delivery to the local outbox for an invited address outside the allowed domain, an uninvited address inside it and the owner. The Records example compares Ask on the same public list before and after signing in. The API example compares a member's and an assistant's ability to delete the same task. Where a parent setting and its selected value share a check, the assertion observes the selected child directly.

The final steps of three walks change only disposable projects through CLI operations.

| Walk | Expected result |
| --- | --- |
| Records | A visitor can ask for the card count after public Ask is enabled. A member previously refused the new card form can open it with full access. |
| Ultra | A member previously refused the upload queue can open it with review access to all models. For the same request to start a task as in API, staff's read-only Ask offers the local model a read tool and no changes. |
| API | A new account gets the member role and the listed owner becomes an administrator after each enters a code from the local outbox. The two provider buttons appear only when configured. |
| API | Tasks remain available when notes are excluded. The assistant advertises the delete tool when enabled. An assistant key can edit a task but cannot complete it. A member key can complete that same task but cannot edit it. |

The `confirm-change` check covers both `assistant.may` and its `change` value by observing the task change after confirmation. The `all-actions` check covers both `roles.*.actions` and its `all` value by completing a task without write access.

### Outstanding auth checks

- T5946 keeps `smithableAuth` and `smithableAuth=0.1` on the inventory list. Starting an app cannot distinguish which format versions the parser accepts.
- T5967 covers only the Google and Facebook **buttons**. Signing in through either provider remains untested. The walk uses placeholders, has no live credentials and never contacts the providers.

## Context checks

- Booking loads a locally taught newsletter plugin. Its new subscriber form must show the email and list fields.
- Status runs a production build for each counter. The browser intercepts external requests. The Plausible script request covers both `analytics` and `analytics.plausible`. Umami and Fathom must load their own scripts with the configured IDs. Google must wait for consent and stay silent after a refusal.
- Ultra runs the generated checkout code with a local replacement for fetch. Fake checkout stays in the app. Stripe and Mollie must each call the expected endpoint and return the destination from its response. The Stripe request covers `payments`, `payments.provider` and the selected `stripe` value. No money changes hands.

## Action, timer and message checks

The schedules (`every`, `at`, `cron`) are checked by ticking the app’s own timers over set days in its test database: `smithable timers run` runs a timer whatever its schedule says.

`actions.*.rules` stays on the list. The rules are prose that a custom action’s stub repeats as a comment; nothing in a running app changes with them.

### Outstanding context checks (T5947)

- `adapter` and `database` appear on Ultra’s app card. Checking the labels cannot establish whether the configured adapter runs or the selected database stores the records.
- `smithableContext` and `smithableContext=0.1` describe the file format. Loading the app does not test the parser’s version rules.
- `conventions` guides code style and `guidance` supplies author instructions. Neither has a visible effect in these examples.
- `packages` declares dependencies. No example check exercises custom code that needs a declared package.
- `ai`, `ai.policy` and the choices `best-available`, `eu-only`, `local-only` and `custom` need a routing decision based on the context file. Ultra displays the local policy. The CRM CLI check sets `SMITHABLE_AI_POLICY` in the environment. Neither proves which model the context policy permits.
- `ai.allow` needs a check that a custom policy admits a listed model and refuses an unlisted one.

## Feature pairs

The full run adds three disposable apps based on Ultra. Each combines two of merge, split and copy with the other features in [the matrix](../../scripts/feature-pairs.mjs). No pair on this list is forbidden at app scope. Two different kinds of page can occur on different pages, for example. The plan places 43 features in 903 unordered pairs. It makes no claim about triples.

The list includes the app sections, page kinds, model keys that affect records, and action kinds. The report lists each excluded top-level, model, page and action key with its reason. A schema test requires a decision for each new key. A custom page, action or query covers the generated integration only. The query has a different name from the model collection.

Each app must install, type-check, build, pass its own tests and open the permitted pages for each role. The added tests exercise naming, thread roles, capacity, hours and double booking. Browser assertions check both menus and what the administrator sees on the app card. The card checks establish how the running app describes those features. They do not execute every action or send payments, mail or incoming calls.

Run all three with `node scripts/test-apps-parallel.mjs pair-merge-split pair-merge-copy pair-split-copy` after building the engine. A single example walk does not add the matrix. For the complete report use the all-apps artifacts as above, including the three pair apps. Each row names the app where the pair met. The last column names an app only when both features passed behaviour checks there. The five model checks and two menu checks can establish 21 such pairs. Card descriptions alone leave this column blank. A check in one app cannot complete a pair with a check in another. The pair count is separate from coverage of individual schema entries.
