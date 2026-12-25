# Undo does not ask about a sign-in to the preview

Design, 2026-12-25. Nothing here is built. It is about a project's development database only: an undo never touches the database of a published app.

## 1. What happens today

A person makes a change, signs in to the preview to look at it, and presses Undo. The undo asks first:

> Undo also drops 2 records added since the snapshot (audit_log: 1, session: 1). It puts back the earlier values of 2 records edited since (account: 1, user: 1).

Nobody added or edited anything. The four rows are what the app wrote by itself when the person signed in. After a yes, the person is also signed out of the preview.

Undoing the newest change puts back the copy of the database from before it, and first compares the two (`snapshotRows`, `packages/cli/src/database.ts`). Since T5482 what the change's own migration wrote is left out. What a sign-in wrote is not.

One more fact, by the code and not tried: **a deleted record is not counted.** The comparison counts rows added and rows edited. That a record was deleted since shows only as a new line in the audit log.

## 2. Which rows are a sign-in's own

They are told by what the generator makes for an app whose `signIn` is not `none`, not by a guess at a table's name. The adapter writes these tables and these audit lines, so it also says which they are, in one description beside the code that writes them (`adapter-tanstack/src/auth.ts`), and the undo reads that. No model's table can be taken for one: a model's table has the plural of its name, and these are singular. A table that lacks the columns the generator gives it is not one of them and is counted as today.

| Table | A sign-in's own | Still somebody's work |
|---|---|---|
| `session`, `verification` | every row | nothing |
| `account` | every row | nothing: a way to sign in, which only a sign-in makes |
| `user` | a new row; in a row that was there, the name, the picture, whether the address is proven, and when it was updated: what a provider tells at each sign-in | the role, the time zone, the clock, the choice to see what is not on show, and any other column |
| `audit_log` | the lines the sign-in code writes: signed in, signed out, account created, invitation accepted, sign-in refused | every other line. A role changed is one of them, and so is a user removed |
| `invitation` | the one that a new user's sign-in used up | every other |

The other lines of the audit log go on being counted for the reason in §1: for a deleted record the line is all there is to ask about.

## 3. What the undo does with them

**It keeps them.** The person stays signed in, and the log still says who signed in. After the copy is in place, and before the app can open it:

1. **Sessions and codes are today's, not the copy's.** The copy's rows are taken out and today's are put in, for each person who is in the database afterwards. So a session that was ended stays ended.
2. **A person who was in the copy** has the values of the copy, but the sign-in's own columns and the `account` rows as they are today. Were "proven" to go back while the session stayed, they would lose what only a proven address may do.
3. **A person who came since** is put in as they are today, with their `account` rows, and the invitation they used is taken out again. Only when their role is one the app has after the undo: otherwise they go with the change, and the question counts them.
4. **The audit lines** of §2 are put in after the copy's, with new numbers and their own times.

A role that a sign-in gave because the address is on the list of administrators is a role changed: it is counted, and goes back. The next sign-in gives it again if the list still says so.

**When the change being undone is the one that turned sign-in on**, the copy has no such tables. There is nothing to keep, and the rows are not asked about. The answer says that sign-in is gone with the change.

**When it cannot be done** (a table has columns that do not fit, or a row is refused), nothing of the sign-in is kept: the copy stands as it is, without its sessions. The undo is not stopped by it, and the answer ends with "Sign in to the preview again."

How: in one transaction on the file that is about to take the database's place (`restoreDatabase` has a step for that), read from the copy that the undo takes of today's database before it starts. Only columns that both have are written; the migrations that follow then run on these rows as on all others. A sign-in in the second or so while the undo runs is lost, as any record is today.

## 4. What the question still asks

- Everything in the models' own tables, as today: added, edited, and what could not be counted.
- What somebody did about people: a role changed, a person removed, an invitation made, a key made.
- Nothing, when a sign-in is all that happened: the undo goes ahead at once.

When both happened, the question counts only the first two. It does not mention the sign-in, which stays.

## 5. Where it shows

The count is made in one place, so all who ask from it follow without a change of their own: `smithable undo`, an assistant's undo, Studio's Undo and Changes, and Look's own undo, which today stops with "undo them from Changes to confirm" for a sign-in alone.

| | Checkout | Hosted |
|---|---|---|
| The question | the command's text, or Studio's | Studio's, the same words |
| After the undo | the preview loads again, still signed in | the same: the project's Studio runs the same undo on its own volume |
| The published app | not touched | not touched |

## 6. What it must not open

- **No session that was ended comes back.**
- **No session for somebody who is not in the database**: a person removed since is not signed in, though the undo brings their row back.
- **No role is kept that the undo takes back.** A role is read from the `user` row at each request, so a session that stays has the role of after the undo.
- **Nothing is printed**: the question and the answer hold counts and table names, never an address, a token or a code. The file with today's rows is the undo's own copy in `data/`, which exists already and is cleared as before.

## 7. Not covered

- A copy put back because an operation failed, or when a held fix is let go: that is a return to a moment, whole.
- Rows the app writes by itself for other reasons, such as a timer's runs. They are counted as today. If they turn out to ask needlessly too, the description of §2 is where they would be added.
- Counting deleted records as such. It would let the audit log go uncounted altogether, and is worth a task of its own.

## 8. The build

One change, on the sensitive list (undo, sessions, stored data).

1. The adapter's description of the sign-in's tables, columns and audit lines, used by the code that writes the lines, so the two cannot drift.
2. The comparison leaves them out, by §2.
3. The undo keeps them, by §3.

*Done when*, on a real database with the generated tables:

- a change, a sign-in and an undo ask nothing, and the same session still answers as that person;
- the same with a first sign-in, with and without an invitation, and the invitation cannot be used twice;
- a record added besides is asked about as one record, and the sign-in is not mentioned;
- a role changed is asked about, and after the undo the kept session has the earlier role;
- a session ended since, and one of a person removed since, answer nobody afterwards;
- an undo of the change that turned sign-in on, and one that takes away the role of a person who came since, do what §3 says;
- a row that cannot be put in leaves the undo done and the answer says to sign in again;
- Look's undo goes through after a sign-in alone.
