# Which parts of the spec have a running-app check?

Use the latest successful full run with all examples. Download its `spec-checks-*` artifacts into one empty directory, with the JSON files side by side. Run `node scripts/spec-coverage.mjs --results DIRECTORY` at that revision to print the verified list and count. For a local run of all examples, use `test-results/spec`. The count names the run and its tested commit (or `local`). Retried jobs from that run count together. Missing checks, mixed commits or runs and changed check scripts invalidate the report.

Running without `--results` checks the inventory and shows how many entries have links. This is the lint check. A link alone does not establish that a check passed.

- [Assertions](spec-assertions.tsv) lists each linked entry with an example, a named browser flow in `scripts/test-apps.mjs` and the assertion that would fail if the behaviour changed.
- [Not run yet](not-run.txt) lists everything still missing that evidence. Some entries may already have tests that have yet to be linked. Each line gives a task, a prefix and an explicit list of endings separated by `|`. For example, `T5914 smithable.yml.app. name|currency` covers just those two keys. A new sibling needs its own decision.

## Counting

Start with the published JSON schemas in `packages/core/schema`, including companions and themes. Count each named property and each listed choice (`enum` or `const`) once per file and path. A dot introduces a key, `*` stands for an owner-supplied name, `[]` for an item and `=` for a listed value. Free text and ranges have no list of choices.

Alternatives at the same path share entries. The number and text spellings of the format version count once. In content, a section can have a reserved name such as `form`. The repeated section definition counts under `pages.*.*`, and the form's own fields under `pages.*.form`.

## Recording a check

1. Find or add a flow in the full example run. Check the effect in the running app. A key appearing in YAML or a generated snapshot earns no credit on its own.
2. Give the check a unique ID. Wrap its failure condition in `specFailed`, for example `if (specFailed("day-count", days !== 7)) throw new Error("Expected seven days");`. Keep the expected result independent of the code being checked.
3. In `checks` in `scripts/spec-coverage.mjs`, list the example, flow, ID and paths. The recorder checks the temporary app’s YAML while the flow runs, including settings the test adds and later undoes. Skipping a linked check or catching a failed check still fails the example.
4. Remove only the linked endings from the outstanding inventory and run `node scripts/spec-coverage.mjs --write` to refresh the source index. Review the diff and run full CI with all apps. Verify the resulting report before crediting the entries. Keep untested entries on the outstanding list with their task.
