# Removing a kind of record

Design, 2026-12-24 (T5350). Nothing here is built. What it says about today's code is read in the code, not run; §4's statements were tried on a small SQLite database.

## 1. What is missing

No operation removes a kind of record. One nobody uses stays in the app, with its table, its place in the data page and its access rules. The ways round are worse:

- Taking it out of `smithable.yml` by hand (`editSpec`) works once nothing names it. It is a removal of each field, and drizzle-kit writes `DROP TABLE`.
- That migration is part of the app. The published app runs it when the new version starts, with nobody there to ask. The review before publishing says "its records may be lost"; nothing asks for a yes to it.
- Undo of a change that is no longer the newest makes the table again, **empty**.

So the operation is small, and what happens to the records is the design.

## 2. In short

- `removeModel <Kind>` takes the kind out of the app and **sets its records aside**. No migration deletes them, in development or in a published app.
- **Undo brings them back**, however old the change is and also after it was published.
- **Erasing them for good is a step of its own**, taken by an administrator in the database it concerns. Until then they stay.
- It refuses while something else in the app names the kind, and lists everything that does, at once.

## 3. What refuses, and what goes with it

The parser records every place that names a kind (`ctx.reference("model", …)`), which is how a rename finds them all. The removal reads the same list, so a construct added later cannot be forgotten.

| What names the kind | What happens |
|---|---|
| A field of another kind that points to it, an owner or a rule through it | Refused |
| A page about it: a list, a calendar, a blog, an order or account page; a section, a dashboard's tile or a contact form that uses it | Refused |
| An action on it, or one that makes, merges or splits into it; a query that returns it; a timer; an `outgoing`, `incoming` or `payments` entry | Refused |
| A plugin's section | Refused by the plugin's `follow`, which gets a new effect, `remove-model` (the plugin interface goes up by one). Without a `follow`, the spec no longer validates and the change is refused, as today. A kind a plugin adds is removed with the plugin's section, not here. |
| A file in `src/custom/` that imports the kind's generated code | Refused, naming the files. Nobody but the owner edits them, and the app would not build. |
| A data page's list, a role's grants, `public`, `api` | Goes with it, and is said. Refused where the list would be left empty: an empty or missing list can mean another access than the one that was chosen. |
| Its fields, rules and examples; its texts in every language; its look; its sample records | Goes with it |
| A rule the owner keeps checked ([keep-checking.md](keep-checking.md)) | Stays, and asks to be confirmed again, as that note says |

Taking a grant away for something that no longer exists widens nobody's access.

**The refusal is one answer**, with every place and the operation that clears it:

> Invoice cannot be removed yet. The page invoices lists it (removePage invoices). Payment.invoice points to it (removeField Payment invoice). The timer remindUnpaid runs on it (removeTimer remindUnpaid).

Studio offers those steps and the removal as one change, each named in the preview, with one undo. The operation has no "remove everything" of its own: a page or a field someone forgot about must be seen before it goes.

## 4. The table and its rows

The removal writes one ordinary, new migration. No earlier one is touched. For the kind's own table and the two the kit may keep beside it (`_favorites`, `_reads`):

```sql
CREATE TABLE `__removed_0012_invoices` (…);  -- the same columns; no references, no unique rules
INSERT INTO `__removed_0012_invoices` SELECT … FROM `invoices`;
UPDATE `sqlite_sequence` SET `seq` = (…) WHERE `name` = '__removed_0012_invoices';
DROP TABLE `invoices`;
```

- **A copy, not a rename.** A renamed table keeps its references, so an invoice nobody can see would stop its customer from being deleted (tried: `FOREIGN KEY constraint failed`).
- **The name** has the migration's number, so the same name can be removed twice. No kind's table can begin with `__`.
- **The schema snapshot** no longer has the table, so `drizzle-kit generate` sees no difference, before and after a detach. `drizzle-kit push`, which reads the database itself, would offer to drop it; the detach guide says so.
- **Any way out sets aside.** The host compares the kinds before and after a change, with recorded renames counted, so a kind that goes by `editSpec` or by applying an older version is set aside in the same way.

**What else the database holds about the kind:**

| Rows | What happens |
|---|---|
| Activity, sent mail, payments | Stay. They are history. |
| Files waiting for review | Set aside with the kind, by the name in their `model` column, and back with it |
| Upload receipts | Deleted. Otherwise the hourly sweep finds no kind for them and deletes the files. |
| Links to a sent document | Ended, as when a record is removed. An ended link never opens again, also after an undo. |
| Stored files (`uploads/Invoice/`) | Stay on disk and are served to nobody |

A new kind with the same name starts empty, and **its numbers go on after the old one's last**. The history rows name a record by kind and number, and would otherwise show an old invoice's activity on a new one.

**While they are aside** no generated code reads the rows: no list, search, API, tool or export. Backups hold them, as they hold the whole database.

## 5. Undo

**Undo of a removal always goes forward**, as a new change, also when it is the newest. Today's undo of the newest change reverts the commit, its migration included, and puts the development database's copy back. After a publish that is not enough: the published database has run the migration, and the reverted app would look for a table that is not there.

The new change has the files back by the usual three-way merge and a new migration that:

1. makes the table as it was, with its references, rules and indexes;
2. moves the rows back from `__removed_0012_invoices` with their numbers, and continues the numbering;
3. leaves an optional reference empty when what it pointed to is gone, the owner too;
4. **leaves a row aside** when a required reference has lost its target, or a unique rule no longer lets it in. Those rows are still listed as set aside (§6). A row that broke a reference would stop the app from starting.

Records made since the removal, in other kinds, stay. That is better than the copy of the database, which would lose them.

Undo is refused, with the validator's words, when the app has moved on: a new kind has the name, or a kind it points to is gone or renamed.

**Applying an older version** that has the kind brings it back empty, and says so. The version may have the kind in another shape, and that change does not touch records. To have the records back, undo the removal.

**After erasing**, undo still works and brings the kind back without records. So erasing empties the set-aside table and never drops it: the migration above names the table, and an app whose migration fails does not start.

## 6. Erasing for good

An administrator does it, in each database for itself.

- **In the app:** the data page lists what is set aside: "Invoice, removed 24 December: 37 records, 12 files". **Erase for good** asks with the kind's name typed in.
- **For an app without a data page:** `smithable removed [dir]` lists it, and `--erase <Kind>` erases, asking first. It takes the same target as `smithable backup`.
- **What goes:** the rows, the files they name, their reviews, the copies kept of documents sent about them, and `db/before-migration.db`, which can hold the same rows. The question says that backups keep them until they run out.
- **What stays:** one line in the activity: who erased what, and how many.

**There is no time limit.** The trash empties after thirty days, since a person put each record there. Here a change in Studio did it to records its maker may never have seen.

**Personal data.** What is set aside is still held. The confirmation says so, and so does the review before publishing, when the kind has personal fields. A person who asks to be forgotten may be in it, and the way to answer is to erase the kind.

## 7. What the person sees first

The removal asks for confirmation, like a removed field. In Studio, in the command line and through MCP:

> **Remove Invoice**
> Its 14 fields go, with its texts, its look and its 6 sample records.
> 37 records and 12 files in this project are set aside, not deleted. Undo brings them back.
> Sales can no longer read or change invoices. Programs are no longer offered them.
> 3 links to sent invoices stop working, also after an undo.
> The rule "Invoices can be cancelled for a day" asks to be confirmed again.

The counts are the development database's. What the published app holds is not known here, and is not guessed: the review before publishing says "Removed the Invoice kind of record. The published app's invoices are set aside when this version starts, and stay until an administrator erases them."

## 8. Checkout and hosted

**Both the same.** The migration, the undo, the data page's list and the command are the engine's. A published app's records survive the publish wherever it runs, since setting aside needs nobody to be asked. They go only when its administrator erases them there.

On the hosted service, an app without a data page needs the list on the owner's page for the app's data. That is a change of the service's, and the operation is not offered there before it is in.

## 9. Open choices

| Choice | Proposed | Instead |
|---|---|---|
| 1. The published records | Set aside, erased by a step of its own | The publish waits for a yes with the live counts, and then drops the table. Fewer parts, but an app started by `compose` or by hand has nobody to ask, and undo has nothing to bring back. |
| 2. Pages and references | Refused, with the steps offered as one change | `removeModel` takes them along on request |
| 3. Grants, `public`, `api` and data page lists | Go with it, refused where a list would be left empty | Refused always: more steps, no more safety |
| 4. How long | Until erased | A limit, such as the trash's thirty days |
| 5. Removed **fields** | A task of its own. They have the fault of §1 today: a published app drops the column at its start, and a later undo brings it back empty. | The same build. It is larger: a column has no table to set aside. |

## 10. Build steps

Each is one change with its tests, in this order, with every example app checked. An app that has removed nothing generates the same bytes, except for the data page's list in step 4.

| Step | Change | Done when |
|---|---|---|
| 1 | Setting aside, in the host's migration step, for a kind that goes by any way there is today | On a database with rows: none lost, their numbers kept, another kind's record can be deleted, the next `drizzle-kit generate` writes nothing, a new kind with the name starts after the old numbers. The same for a kind that never had a record, which SQLite keeps no number for. |
| 2 | Undo of it, always forward | The rows are back after an undo as the newest change, after ten later changes, and in a second database that ran both migrations as a published app does. Rows with a lost target stay aside, and the app starts. |
| 3 | `removeModel` in core: the refusals of §3, what goes with it, the effect for the companions and plugins, the preview | A test for each row of §3's table; one refusal names three places; each role and visitors can do no more than before; what it leaves is valid in every example app |
| 4 | The data page's list, `smithable removed` and erasing | Only an administrator can; the rows and the files are gone, the copy too; undo afterwards starts the app with the kind empty |
| 5 | Studio's one change of several steps, the publish review's words, the spec reference, ARCHITECTURE §6.4 and §8 | The browser test removes a kind with its page, undoes it and sees the records |

Step 1 is worth having alone: it ends the loss for a kind taken out by hand.

## 11. Not in this note

Taking a record out of what is set aside one at a time; showing the set-aside rows; erasing a person's rows inside a set-aside kind; setting aside across databases other than SQLite.
