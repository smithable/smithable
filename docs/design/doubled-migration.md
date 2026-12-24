# A migration applied twice: count it, and Undo where it helps

Design, 2026-12-24. §4 is built (T5177); there is no repair. Only for a project's development database that got into this state before the lock of T5057 (`db/migrating.lock`).

## 1. The state

Studio applies a change's migration to the development database, and so does the app's own server when it starts. Until T5057 the two could look at the list of applied migrations (`__drizzle_migrations`) in the same moment and both apply the newest one. The list then holds it twice: `a b b`, with a journal of `a b`.

- The app itself keeps working: its start allows a list longer than the journal.
- **Every later change to the data is refused**, with nothing changed: "Migration b is listed twice as applied; … ask for a reviewed recovery on a copy" (`migrationProblem`, `packages/cli/src/tool-steps.ts`). There is no such recovery, and this note does not design one: §3 says why.

Few migrations can be in it. The second run has to go through without an error, so a new table, a new column, a rename or a new index cannot: SQLite refuses the second one, and the transaction is rolled back. What goes through twice is a table that is rebuilt (a column made required, a default changed) and an `UPDATE` of values. When several migrations are repeated together, a rebuild can also clear the way for a later one, such as a new column (§3).

Nobody knows whether any project is in this state.

## 2. What a person can do today

When the change that made the doubled migration is the newest one, **Undo is already a recovery**. It puts back the copy of the database from before the change, whose list is whole, and says first how many records added or edited since will go. The change can then be made again. By the code (`undoLocked`), Undo does not look at the list, so it is not refused; the build adds a test of that.

It is not enough when other changes came after, or when the records since then matter.

## 3. Why there is no repair

A repair would take the extra lines out of the list. That is right only when the second run changed nothing, and **nothing we have looked at proves that**. The list does not tell, and neither does today's database. Two ways to prove it were tried, and both fail:

- **Run the migration once and twice on the copy from before the change, and compare.** The app goes on running while a change is made, so a record can be written after the copy was taken.
- **Read the migration's statements, and accept only a table rebuilt with every column copied from itself.** The copy is made through another table, and what that table was at each step matters.

Each of these was run with the real better-sqlite3. In the last three every column is copied from itself, and today's schema is the same before and after, to the letter:

| What blocks a proof | What happened |
|---|---|
| A record written between the two runs | Two choice values are swapped, and the copy holds neither: once and twice look the same there. In the database in use the second run swapped the new record's value |
| A column's type changed on the way | `b` rebuilds the table with a number column, `c` makes it text again. After `a b c` the text `001` is entered; `b c` once more makes it `1` |
| A column that came later | `b` rebuilds a table and `c` adds a column to it. `b c` once more empties that column |
| The table's id sequence | Ids 1 and 10 were given and 10 was deleted. After the same rebuild once more the next id is 2, not 11: an id that was used is given again |

So **until there is a proof that answers all four, the answer is to refuse**, as today, with the database left exactly as it is. The proof and the repair are put off, not planned: no command, no button and no text promises one. The owner is not asked to decide it by looking at the records either, since a wrong yes cannot be noticed later.

If a repair is ever designed, one thing is settled: its undo is written in the repair's own transaction, in the same database. A row holds the lines taken out, with their place and identity, and a hash of the list before and after. Undo asks for that row and that list, and refuses without them.

## 4. What to build now

One change, on the sensitive list (migrations). It writes nothing to a database.

1. **A code of its own for the state**, `RepeatedMigrationsError`. The list is the journal, whole and in order, and then the journal's last entries once more, whole and in order, once or several times: `a b b`, `a b b b`, `a b c b c`. The refused change's own migration, last in the journal and not applied, is left out of the comparison. Any other list that does not fit keeps the refusal it has.
2. **The count.** The code is the error's name in the failure record a hosted Studio sends, so the service counts the refusals with it, and in how many projects, as it does every other error: never a table, a value or a migration's name. A checkout sends nothing.
3. **Undo, tested.** With the real packages: a doubled list, records entered since, Undo of the newest change. The database is the copy from before the change, its list is whole, the count of records that go was said first, and the change can be made again.
4. **The refusal names Undo**, only when the doubled migration is that of the newest change, its copy is there, and no migration was waiting before the refused change. It says that records entered since will go. In every other case it says that the change is stopped and nothing was changed.

*Done when* there is a test for each of the three lists and for a list that only looks like them (`a a b`, a changed entry, a line of unknown origin), for Undo as in 3, for the refusal with and without Undo, and for the database file being the same after a refusal.

When the count shows a project, that project's case comes back here. The lock keeps new projects out of the state.

The published app's own database is another one and is not covered. Whether it can get into this state (two servers starting on one volume) has not been looked at.
