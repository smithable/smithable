# A migration applied twice: a guided recovery

Design, 2026-12-23. Not built. Only for a project's development database that got into this state before the lock of T5057 (`db/migrating.lock`).

## 1. The state

Studio applies a change's migration to the development database, and so does the app's own server when it starts. Until T5057 the two could look at the list of applied migrations (`__drizzle_migrations`) in the same moment and both apply the newest one. The list then holds it twice: `a b b`, with a journal of `a b`.

- The app itself keeps working: its start allows a list longer than the journal.
- **Every later change to the data is refused**, with nothing changed: "Migration b is listed twice as applied; … ask for a reviewed recovery on a copy" (`migrationProblem`, `packages/cli/src/tool-steps.ts`). There is no such recovery yet. That is what this note is for.

Few migrations can be in it. The second run has to go through without an error, so a new table, a new column, a rename or a new index cannot: SQLite refuses the second one, and the transaction is rolled back. What goes through twice is a table that is rebuilt (a column made required, a default changed) and an `UPDATE` of values.

Nobody knows whether any project is in this state.

## 2. What a person can do today

When the change that made the doubled migration is the newest one, **Undo is already a recovery**. It puts back the copy of the database from before the change, whose list is whole, and says first how many records added or edited since will go. The change can then be made again. By the code (`undoLocked`), Undo does not look at the list, so it is not refused; the build adds a test of that.

It is not enough when other changes came after, or when the records since then matter.

## 3. What can be known, and what cannot

The second run may have done nothing, or it may have changed records: an `UPDATE` that swaps two values swaps them back. The list does not tell which, and neither does today's database.

**A test on a copy does not tell either.** Every change saves a copy of the database first, so the migration could be run on it once, and then twice, and the results compared. But the app goes on running while a change is made. A record written after the copy was taken, before the first run or between the two, is not in it. When the copy holds only values the migration does not touch, both results are the same, whatever the second run did to that record.

**The migration's own statements can tell**, for one form of migration. When a table is rebuilt with every one of its columns copied from itself, the second run puts the same values back into the same table. That holds for any record, whenever it was written, so nothing has to be known about what was there.

Tried with the real better-sqlite3, 300 random databases for each, with records written before the first run and between the two:

| Migration | Judged on a copy | Judged by its form | The second run changed records in |
|---|---|---|---|
| A table rebuilt, every column copied as it is | harmless | harmless | 0 of 300 |
| Rebuilt, with a column that is new | harmless, wrongly | refused | 300 |
| Rebuilt, a text changed as it is copied | refused | refused | 300 |
| A choice value given a new name | harmless, wrongly | refused | 137 |
| Two choice values swapped | harmless, wrongly | refused | 290 |
| Every record deleted | harmless, wrongly | refused | 300 |

A new name for a choice value is refused although the second run did what the change was meant to do: it is not nothing, and with two such changes in one migration it can be wrong.

## 4. The rule

**The recovery takes the extra lines out of the list, and nothing else. It does so only when the form of every repeated migration proves that a second run cannot have changed any record. Everything else is refused, and left exactly as it is.** A migration whose statements are not known is refused, however harmless it looks.

It never edits a record, the schema, a migration or the journal, and it never puts another database file in place of the one in use.

## 5. The checks, in order

All under the project's own mutation lock and `db/migrating.lock`, and as the project's own user, like every step that runs a project's SQL. The first refusal ends it.

1. **The list is the journal, then its own end once more.** With a journal of *n* entries, the first *n* lines are exactly those entries (hash and time), and the rest is the journal's last *k* entries repeated, whole and in order, once or more. A server that had several to apply, or a third process, gives `a b c b c` and `a b b b`. A repeat with a later migration on top (`a a x`), a gap, a changed entry or a line of unknown origin is refused.
2. **Every repeated migration has the proved form**, read from its file, whose hash is the one in the list. Nothing but, for each table: the new table made, `INSERT INTO __new_t(columns) SELECT the same columns FROM t` with every column of the new table, the old table dropped, the new one given its name, and its indexes made again; and the foreign key switches around it. Any other statement, a column left out, or an expression in the `SELECT` is a refusal. The text is compared whole with what drizzle-kit writes, not searched.
3. **Today's schema is the journal's.** The journal's migrations, each run once on an empty scratch database, give the same schema (`sqlite_master`) to the letter. Changes to the data have been refused since, so it should be so; if not, something else happened. No record is copied for this.
4. **The change** (§6), in one transaction on the database in use: read the list again and stop if it is not the one judged; delete the repeated lines; ask `migrationProblem` with every entry applied, and `foreign_key_check`. Any answer rolls back.

The app can go on running: the list is read only when something migrates.

## 6. Undoing it

The same transaction that takes the lines out writes one row to a table of its own in the same database, `__smithable_repairs`: the lines taken out with their place and identity, and a hash of the list before and after. So the evidence is there exactly when the repair is, also after a crash, and it follows the database: a copy from before the repair does not have it, and neither does another database put in its place.

**Undoing the repair puts those lines back and takes the row away**, in one transaction, and only when the row is there and the list is still the one the repair left. No record is involved, so nothing entered since is lost. Without the row, with another list, or once a later migration is applied, it is refused; in the last case it says to undo that change first.

The table is left out where Smithable compares or lists a project's tables, as `__drizzle_migrations` is.

Copies that were saved between the double run and the repair hold the double line and no row. A person who undoes a change from that time gets such a database back, and is offered the repair again.

## 7. Where a person meets it

- **On a checkout**: the refusal names the command, `smithable repair-migrations`. It says what it found and what it would do, and asks; `--yes` answers, `--check` only looks, `--undo` is §6.
- **In Studio, hosted or not**: the refused change shows the same refusal with one more button, **Look for a safe repair**. It runs checks 1 to 3 and then says one of two things:
  - "The last change to your data was recorded twice. It is of a kind that changes no records when it runs again, so only the record of it has to be put right." with **Repair** and **Not now**. The refused change can then be made again; it is not run by itself.
  - "We cannot tell whether this changed any of your records, so nothing was done.", with Undo of the change when it is the newest (§2).
- **Nobody opens a person's project to do it.** The owner starts it, in their own workspace. The Smithable service sees that a repair was offered, done or refused and why (the check's number), never a table, a value or a migration's name.
- No AI takes part.

The published app's own database is another one and is not covered. Whether it can get into this state (two servers starting on one volume) has not been looked at. If it can, a version with a new migration does not start, and the copy from before that start goes back, as after any failed start.

## 8. Building it

It is on the sensitive list: migrations. Each step is one change.

1. **Count first.** A list that ends in a repeat of the journal's end gets a code of its own. `migrationProblem` names only the same line twice in a row today; the code covers `a b c b c` too. The hosted service counts the code, no more. A test that Undo is a way out (§2), and the refusal then names Undo when that change is the newest. *Done when* the tests pass and the count can be read.
2. **The judgement**, read only: checks 1 to 3 and `repair-migrations --check`. *Done when* the six migrations of §3, with records written between the runs, each refusal of §5 and `a b c b c` have a test with the real packages, and a test shows that the database file and the list are as they were.
3. **The repair and its undo** on a checkout: check 4 and §6. *Done when* tests cover a list that changed after the judgement, a process killed before and after the commit, an undo on a restored copy and on another database, and the undo with and without a later migration.
4. **Studio's button**, for a checkout and hosted.

**Build step 1 now, and the rest only when step 1 has counted a project**, or an owner of a checkout asks. The lock keeps new projects out of this state, and Undo already helps when the change is the newest.

## 9. Decided in review

1. Step 1 alone is built until somebody is in the state.
2. Without proof it is refused. The owner is not asked to decide it by looking at the records: a wrong yes cannot be noticed later.
3. The undo keeps the lines and not a copy of the whole database, bound to the database and to the list before and after (§6).
