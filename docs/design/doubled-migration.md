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

The second run may have done nothing, or it may have changed records: an `UPDATE` that swaps two values swaps them back. The list alone does not tell which, and neither does today's database.

What can tell is **the copy from before the change**. Every change saves one (`data/.smithable/snapshots/`, named in its commit's `Smithable-Snapshot`), and the copies of the latest 50 commits are kept. The two runs came one right after the other on that database, so doing the same on a scratch copy of it shows what the second one did:

1. run the migration once, and take the schema and every row of every table;
2. run it again, and take them again;
3. **the same both times: the second run changed nothing**, and the only thing wrong is the extra line in the list. Different: it changed records.

Tried with the real Drizzle and better-sqlite3 on throwaway databases:

| Migration | Second run | Judgement |
|---|---|---|
| A table rebuilt, columns copied as they are | goes through | changed nothing |
| A choice value given a new name | goes through | changed nothing |
| Two choice values swapped | goes through | changed records: refused |
| A rebuild that changes a text as it copies | goes through | changed records: refused |
| A column added | fails, rolled back | cannot be in this state |

In the two first cases the extra line was taken out, no record changed, no reference broke, and the next migration went in as usual.

**One gap stays, and it is said here.** A record written by the running app between the two runs is not in the copy. The time is the moment between one transaction and the next. The recovery never touches a record, so it cannot make such a loss worse. It can only fail to notice it.

## 4. The rule

**The recovery takes out the extra lines of the list, and nothing else. It does so only when a replay on a copy has shown that the extra run changed nothing. Everything else is refused, and left exactly as it is.**

It never edits a record, the schema, a migration or the journal, and it never puts another database file in place of the one in use.

## 5. The checks, in order

All under the project's own mutation lock and `db/migrating.lock`, and as the project's own user, like every step that runs a project's SQL. Reading first; the first refusal ends it.

1. **The list is the journal, then its own end once more.** With a journal of *n* entries, the first *n* lines are exactly those entries (hash and time), and the rest is the journal's last *k* entries repeated, whole and in order, once or more. (A server that had several to apply, or a third process, gives `a b c b c` and `a b b b`.) A repeat with a later migration on top (`a a x`), a gap, a changed entry or a line of unknown origin is refused.
2. **The copy from before is there and is the right one.** It is the copy named by the commit that added the first repeated migration's file, and its own list is exactly the journal up to that migration. Gone, or another list: refused.
3. **The replay** of §3, on a scratch copy of that copy, with the *k* migrations in one transaction as Drizzle runs them, and foreign keys off. An error, or any difference between the two results, is a refusal. So is SQL whose result depends on the clock or on chance, since it gives two results.
4. **Today's schema is the replay's schema**, to the letter (`sqlite_master`). Changes to the data have been refused since, so it should be; if it is not, something else happened.
5. **The change.** In one transaction on the database in use: read the list again and stop if it is not the one judged; delete the repeated lines; ask `migrationProblem` with every entry applied, and `foreign_key_check`. Any answer rolls back.

The scratch copies are deleted however it ends. The app can go on running: the list is read only when something migrates.

## 6. Undoing it

The lines taken out (hash, time and place) are written to `data/.smithable/migration-recovery.json` before the transaction, with the time and the migration's name. **Undoing the recovery puts those lines back**, when the list is still as the recovery left it. No record is involved, so nothing entered since is lost. Once a later migration is applied the undo is refused and says to undo that change first.

Copies that were saved between the double run and the recovery hold the double line too. A person who undoes a change from that time gets such a database back, and is offered the recovery again. Its proof is an older copy, so it is still there, unless it has passed out of the 50.

## 7. Where a person meets it

- **On a checkout**: the refusal names the command, `smithable repair-migrations`. It says what it found and what it would do, and asks; `--yes` answers, `--check` only looks, `--undo` is §6.
- **In Studio, hosted or not**: the refused change shows the same refusal with one more button, **Look for a safe repair**. It runs checks 1 to 4 and then says one of two things:
  - "The last change to your data was recorded twice. A test on a copy shows that nothing in your records was changed by it. Repair the record?" with **Repair** and **Not now**. The refused change can then be made again; it is not run by itself.
  - "This cannot be repaired safely by itself. Nothing was changed", with the reason in one sentence, and Undo of the change when it is the newest (§2).
- **Nobody opens a person's project to do it.** The owner starts it, in their own workspace. The Smithable service sees that a repair was offered, done or refused and why (the check's number), never a table, a value or a migration's name.
- No AI takes part.

The published app's own database is another one and is not covered. Whether it can get into this state (two servers starting on one volume) has not been looked at. If it can, a version with a new migration does not start, and the copy from before that start goes back, as after any failed start.

## 8. Building it

It is on the sensitive list: migrations. Each step is one change.

1. **Count first.** The refusal of a list that holds a migration twice gets a code of its own, and the hosted service counts the code, no more. A test that Undo is a way out (§2), and the refusal then names Undo when that change is the newest. *Done when* the test passes and the count can be read.
2. **The judgement**, read only: checks 1 to 4 and `repair-migrations --check`. *Done when* the five migrations of §3, each refusal of §5, and `a b c b c` have a test with the real packages, and a test shows that the database file, the list and the copies are byte for byte as they were.
3. **The repair and its undo** on a checkout: check 5 and §6. *Done when* tests cover a list that changed after the judgement, a process killed before and after the transaction, and the undo with and without a later migration.
4. **Studio's button**, for a checkout and hosted.

**Proposal: build step 1 now, and the rest only when step 1 has counted a project**, or an owner of a checkout asks. The lock keeps new projects out of this state, and Undo already helps when the change is the newest.

## 9. Questions for the reader

1. Is step 1 alone right until somebody is in the state? (Proposed: yes.)
2. When the copy from before is gone there is no proof. The note refuses. The other way is to let the owner decide after looking at the records themselves. (Proposed: refuse; a wrong yes cannot be noticed later.)
3. The undo keeps the lines and not a copy of the whole database, because the repair changes nothing else. Is that enough? (Proposed: yes.)
