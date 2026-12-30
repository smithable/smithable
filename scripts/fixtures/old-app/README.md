# Historical app for the upgrade walk

`archive.json` is the generated app from release `v0.1.1` (commit `3b0054d507c3292bff83e20eff1380af434f04f4`, released 2026-10-30), plus its database as text. Its SHA-256 is `bad1b2136f61894a6ef4867e50071357d89703343069af1206ea95c1fd2bacee`. The walk checks this hash and restores it only to a temporary directory. The generated WebP logo is marked as base64; the other files are text.

To make it: build that tag, run `smithable new` with `--starter records --admin fixture@example.invalid --yes`, then its `op addField Item note string` to make the second migration. `src/custom/fixture.ts` is owner code. `data.sql` is a text dump of the migrated schema and migration history with one invented record; it contains no user data. Dependencies and the SQLite database are restored at test time.

The release predates the title and grants rule change, so this fixture alone cannot prove that a newer app avoids the old-app rewrites (F3). F1 concerns applying an ordinary edit, while this case calls `upgrade`, so removing that fix would not make this case fail. The newer-app rewrite is covered separately in `packages/cli/src/older-rules.test.ts`.
