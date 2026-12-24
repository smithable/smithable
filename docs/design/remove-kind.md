# Removing a kind of record

Design, 2026-12-24 (T5350), second version. Nothing here is built. What it says about today's code is read in the code, not run; §4's statements were tried on a small SQLite database.

## 1. What is missing

No operation removes a kind of record. One nobody uses stays in the app, with its table, its place in the data page and its access rules. The ways round are worse:

- Taking it out of `smithable.yml` by hand (`editSpec`) works once nothing names it, and drizzle-kit writes `DROP TABLE`.
- That migration is part of the app. The published app runs it when the new version starts, with nobody there to ask.
- Undo of a change that is no longer the newest makes the table again, **empty**.

## 2. Two versions, and the one recommended

**Narrow.** `removeModel` is offered only for a kind that nothing else in the app names and that has no files, numbers, payments or mail. Its table stays in the database under a retired name. Undo is a rename back.

**Wide.** It takes any kind, copies its records to an archive, brings them back on undo, and has a step that erases them for good. The first version of this note proposed it.

**The narrow one is recommended.**

- It is the case that was met: a kind left over, with nothing pointing to it.
- Nothing is copied, so nothing can be copied wrongly. A kind with files or numbers shares tables, stored files and counters with the others, and an archive has to get each of them right on the way out, on the way back, and when the same name is used again in between (§7).
- It is built from what a rename of a kind already does, with one new part: the kind goes from the spec in place of getting a new name.
- What it refuses is no worse off than today, and is told why. The wide version can be built on it later, a condition at a time.

What it costs: the operation says no more often, and there is no button that erases the records (§6).

## 3. When it is offered

The parser records every place that names a kind (`ctx.reference("model", …)`), which is how a rename finds them all. The removal reads the same list, so a construct added later refuses by itself.

| What the app has | What happens |
|---|---|
| Anything that names the kind: a field of another kind, a page, a landing section, a dashboard's tile, a query, an action of another kind, a timer, an `outgoing`, `incoming` or `payments` entry, a schedule's `away`, a page's `review` list, a plugin's section | Refused |
| On the kind itself: a file or picture field, `review`, a number counting up (`sequence`), an action, a rule that sends or books something | Refused |
| A **required** reference from the kind to another | Refused: the retired rows would stop the other record from being deleted. An optional one, the owner and a reference to its own kind are fine (§4). |
| Code in `src/custom/` that imports the kind's generated code | Refused, naming the files |
| A role's grants, `public`, `api`, a data page's list | Goes with it, and is said. Refused where the list would be left empty: an empty or missing list can mean another access than the one that was chosen, and the last kind under `api` takes the keys' table with it. |
| Its fields, rules and examples; its texts in every language; its look; its sample records | Goes with it |
| A rule the owner keeps checked ([keep-checking.md](keep-checking.md)) | Stays, and asks to be confirmed again |

Taking a grant away for something that no longer exists widens nobody's access.

**One more test, on the result:** the app without the kind must have every table of the kit's that it had with it. The kit makes several of them only while some kind needs them, so the last one that does would take a whole table along. The conditions above should make this impossible; the test refuses if one of them is ever wrong.

**The refusal is one answer**, with every place and the operation that clears it:

> Note cannot be removed yet. The page notes lists it (removePage notes). Task.note points to it (removeField Task note, which deletes those links).

Studio shows the steps and **does not offer them as one change** with the removal. `removeField` deletes what the field holds, in the published app too, so it must be its own choice with its own warning.

## 4. The table and its rows

One ordinary, new migration. No earlier one is touched:

```sql
DROP INDEX `notes_title_unique`;
ALTER TABLE `notes` RENAME TO `__removed_0012_notes`;
UPDATE `audit_log` SET `model` = 'Note (removed 0012)' WHERE `model` = 'Note';
```

- **The name** has the migration's number, so the same name can be removed twice. No kind's table can begin with `__`.
- **The indexes** go, since a new kind of the same name would want theirs. The rows cannot change while they are retired, so a unique index fits them again on the way back.
- **The kit's rows** that go by the kind's name follow to the retired name, by the list a rename uses. A new kind called Note therefore starts at 1 with an activity of its own, and never shows the old one's.
- **Its references** stay. An optional one, and the owner, are emptied when the other record is deleted, as for any record (tried: the customer and the user could be deleted, and nothing was broken when the table came back).
- **The numbers** follow the table: SQLite keeps the counter with the renamed table, so after an undo the next record continues after the last one, also when the last was deleted (tried).
- **The schema snapshot** no longer has the table, so `drizzle-kit generate` sees no difference, before and after a detach. `drizzle-kit push`, which reads the database itself, would offer to drop it; the detach guide says so.

While it is retired no generated code reads the table: no list, search, API, tool or export. Backups hold it, as they hold the whole database.

## 5. Undo

A new migration with the three statements turned round: the table gets its name, its indexes and its kit rows back. Nothing is made anew or moved, so there is nothing to lose on the way, and records made since in other kinds stay.

**It always goes forward**, as a new change, also when the removal is the newest. A published database has run the removal, and an app whose migration was taken out of the list would look for a table that is not there. The same holds for the undo of that undo. T5353 is about this for every change with a migration, and **the removal is built after it, on its road**.

Undo is refused, with the validator's words, when the app has moved on: a new kind has the name, or one it points to is gone or renamed.

**Applying an older version** that has the kind makes it again, empty, as today, and says that undoing the removal is what brings the records back.

## 6. Erasing, and personal data

The narrow version has no erasing. What it says instead, in the confirmation and in the review before publishing:

> The records are kept in the database, where the app no longer shows them. To delete them, delete them before you remove the kind, or undo the removal, delete them and remove it again.

That way uses the ordinary deletion, with its rights, its activity lines and its thirty days in the trash where the kind has one. A person who asks to be forgotten is answered the same way.

**A kind that holds personal data** is therefore the one to think about: a retired table is easy to forget. The confirmation names it when the kind has personal fields, and §8 asks whether to refuse it there while it has records.

## 7. What the wide version would have to solve

From the read of the first version. Each is why it is not proposed now:

- **Files.** Two records with the same file share it on disk, by kind and content. A new kind of the old name would have its cleaning-up delete the archive's files, and erasing the archive could delete a live one's. Every place that deletes a file would have to know every archive.
- **Shared tables.** Counters, reviews, sent documents, mail and payments each go when the last kind that needs them does.
- **Coming back whole.** A row whose target is gone, or was made again with the same number, cannot simply return, nor can the hearts and read marks on it.
- **Links that pointed to it.** Removing the field deletes them, and no undo brings them back in a published app.
- **Erasing.** Copies of the database taken before a later change still have the rows, and an undo of that change brings them back. The activity's titles and the text of sent mail name them too.

## 8. Open choices

| Choice | Proposed | Instead |
|---|---|---|
| 1. Which version | Narrow | Wide, with §7 designed first |
| 2. A kind with personal fields | Removed, with the warning of §6 | Refused while it has records here. What the published app holds is not known, so it is no full protection. |
| 3. A required reference out | Refused | The table is copied without its references: the first step of the wide version |
| 4. Taken out by hand (`editSpec`), or by an older version | Retired in the same way when it meets §3, else dropped after today's warning | Left as it is today |
| 5. A page that lists what is retired | None | A line on the data page: "Note, removed 24 December: 37 records" |

## 9. What the person sees first

The removal asks for confirmation, like a removed field. In Studio, in the command line and through MCP:

> **Remove Note**
> Its 4 fields go, with its texts, its look and its 6 sample records.
> 37 records in this project are kept in the database, where the app no longer shows them. Undo brings them back.
> Sales can no longer read or change notes.

The count is the development database's. What the published app holds is not known here, and is not guessed: the review before publishing says "Removed the Note kind of record. The published app keeps its notes in the database and no longer shows them."

## 10. Checkout and hosted

**Both the same.** The migration and the undo are the engine's, and a published app's records survive the publish wherever it runs, since nobody has to be asked. The hosted service's check of a new version counts a renamed table as a change the version before cannot run on, as it does for a renamed kind today.

## 11. Build steps

After T5353. An app that has removed nothing generates the same bytes.

| Step | Change | Done when |
|---|---|---|
| 1 | `removeModel` in core: §3's conditions, what goes with it, the effect for the companions and plugins, the preview | A test for each row of §3's table; one refusal names three places; each role and visitors can do no more than before |
| 2 | Retiring in the migration step, and the undo | On a database with rows: none lost, numbers continued, another kind's record can be deleted, the next `drizzle-kit generate` writes nothing, a new kind of the name starts without the old one's activity. The rows are back after an undo as the newest change, after ten later ones, and in a second database that ran both migrations as a published app does. |
| 3 | Studio, the publish review's words, the spec reference, ARCHITECTURE | The browser test removes a kind, undoes it and sees the records |

Steps 1 and 2 ship together: the operation is not offered before the undo is.
