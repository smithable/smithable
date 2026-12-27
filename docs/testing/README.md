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

## Auth checks

The CRM checks compare delivery to the local outbox for an invited address outside the allowed domain, an uninvited address inside it and the owner. The Records example compares Ask on the same public list before and after signing in. The API example compares a member's and an assistant's ability to delete the same task. Where a parent setting and its selected value share a check, the assertion observes the selected child directly.

The following paths in `smithable.auth.yml` remain on the outstanding list under T5946.

| Paths | Evidence still needed |
| --- | --- |
| `admins`, `defaultRole` | First sign-in as a verified owner and as a new ordinary account. The preview buttons choose the role explicitly. |
| `smithableAuth`, `smithableAuth=0.1` | A format version is a parser input. Starting the app alone cannot distinguish the accepted versions. |
| `api.except`, `api.assistants.delete` | An example with an explicit exclusion and one with a delete tool enabled. The current allowlist and default tool list exercise different settings. |
| `assistant.for=anyone` | An anonymous visitor asking a question in the in-app assistant. Anonymous API calls use a different interface. |
| `assistant.may`, `assistant.may=read`, `assistant.may=change` | Compare the same proposed change in read-only and change-enabled modes. Opening Ask alone cannot distinguish them. |
| `roles.*=all` | A non-admin role with this setting. Admins already have full access. |
| `roles.*.actions`, `roles.*.actions=all` | An action that the role cannot already run through its write permission. |
| `roles.*.actions=none` | A member facing an otherwise available action on a record they can change. A hidden page would not isolate this rule. |
| `roles.*.review=all` | A non-admin reviewer with this explicit setting. Workshop staff have a list of models. |
| `signIn.providers[]=facebook`, `signIn.providers[]=google` | A fixture offering the two provider buttons without contacting the providers. The examples use email or omit sign-in. |
