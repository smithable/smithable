# Which parts of the spec have a running-app check?

Run `node scripts/spec-coverage.mjs` for the count. The check runs in `pnpm lint`.

- [Assertions](spec-assertions.tsv) lists each credited entry with an example, a named browser flow in `scripts/test-apps.mjs` and the assertion that would fail if the behaviour changed.
- [Not run yet](not-run.txt) lists everything still missing that evidence. Some entries may already have tests that have yet to be linked. Each line gives a task, a prefix and an explicit list of endings separated by `|`. For example, `T5914 smithable.yml.app. name|currency` covers just those two keys. A new sibling needs its own decision.

## Counting

Start with the published JSON schemas in `packages/core/schema`, including companions and themes. Count each named property and each listed choice (`enum` or `const`) once per file and path. A dot introduces a key, `*` stands for an owner-supplied name, `[]` for an item and `=` for a listed value. Free text and ranges have no list of choices.

Alternatives at the same path share entries. The number and text spellings of the format version count once. In content, a section can have a reserved name such as `form`. The repeated section definition counts under `pages.*.*`, and the form's own fields under `pages.*.form`.

## Recording a check

1. Find or add a flow in the full example run. Check the effect in the running app. A key appearing in YAML or a generated snapshot earns no credit on its own.
2. In `checks` in `scripts/spec-coverage.mjs`, give the example, flow, unique failure message from its conditional throw and the paths the check exercises. Remove just those endings from the outstanding list. If the behaviour still needs a test, list the exact new endings there with the task that will cover them.
3. Run `node scripts/spec-coverage.mjs --write` and review the assertion diff. The command only writes the assertion list. Lint rejects missing, stale or duplicate entries and checks that the example calls the flow and that the cited assertion is still present.

The count measures documented checks. Reviewers verify that each assertion exercises the claimed behaviour. The full example run determines whether those checks pass on a given commit.
