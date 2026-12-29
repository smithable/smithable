# Undo does not ask about a sign-in to the preview

Design, 2026-12-25. Built as §8 says (T5670), but for the next step in §3. It is about a project's development database only: an undo never touches the database of a published app.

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

**They go with the copy that is put back, and nothing of today's is written into it.** Who was signed in to the preview before the change stays signed in. Who signed in since signs in again, and the answer says so.

Before the app can open the copy, two things are taken out of it:

1. **Every session that today's database no longer has**, told by its id and token. So a session that was ended stays ended, and nobody removed since is signed in.
2. **Every sign-in code.** A code is good for ten minutes, and one asked for before the change is not worth keeping.

This is done on the file that is about to take the database's place (`restoreDatabase` has a step for that), against the copy that the undo takes of today's database before it starts. When today's sessions cannot be read, every session is taken out. When the taking out itself fails, the undo fails: the database stays as it is and nothing is undone.

**The answer has one more line when a sign-in since is gone**, with the count and nothing else: "2 sign-ins since the change are gone. Sign in to the preview again." Without a sign-in since, it says nothing of this. When the change being undone is the one that turned sign-in on, the app has no sign-in afterwards, and the line is left out.

A role that a sign-in gave because the address is on the list of administrators is a role changed: it is counted, and goes back. The next sign-in gives it again if the list still says so. An invitation that a sign-in since used up is open again, and the same person can use it again.

### The next step, not built: keep the sign-in

The undo could also carry today's sessions, the accounts, the people who came since and the audit lines of §2 into the copy, so that nobody signs in twice. It is not built, for two reasons:

- **It is where the risk is.** Rows would be written into a restored file by matching columns, people who came since may have a role the app no longer has, and the invitation they used would have to be taken out again.
- **It buys little**: one sign-in, in a preview in development.

It is taken up if people find the second sign-in a nuisance.

## 4. What the question still asks

- Everything in the models' own tables, as today: added, edited, and what could not be counted.
- What somebody did about people: a role changed, a person removed, an invitation made, a key made.
- Nothing, when a sign-in is all that happened: the undo goes ahead at once.

When both happened, the question counts only the first two. The sign-in is in the answer (§3), not in the question.

**A yes holds for the records, not for their number.** The question carries one short text of what the
counted rows hold, read at the same moment as the counts, and it is read again when the yes arrives.
Two times the app writes again and again by itself are left out of that text, or no yes would last: the
clock's last tick (`timer_runs.ran_at`) and when a key was last used (`api_key.last_used_at`). The
rows still count as they did; a run's outcome and a key's role are in the text. The adapter names both
beside the sign-in's rows (`OWN_TIMES`), and a test holds them to the tables it makes.

## 5. Where it shows

The count is made in one place, so all who ask from it follow without a change of their own: `smithable undo`, an assistant's undo, Studio's Undo and Changes, and Look's own undo, which today stops with "undo them from Changes to confirm" for a sign-in alone.

| | Checkout | Hosted |
|---|---|---|
| The question | the command's text, or Studio's | Studio's, the same words |
| After the undo | the preview loads again; who signed in since signs in again, and the answer says so | the same: the project's Studio runs the same undo on its own volume |
| The published app | not touched | not touched |

## 6. What it must not open

- **No session that was ended comes back.**
- **Nobody removed since is signed in**, though the undo brings their row back.
- **No role is kept that the undo takes back.** A role is read from the `user` row at each request, so a session that stays has the role of after the undo.
- **Nothing is written into the copy**, only taken out.
- **Nothing is printed**: the question and the answer hold counts and table names, never an address, a token or a code. The file with today's rows is the undo's own copy in `data/`, which exists already and is cleared as before.

## 7. Not covered

- A copy put back because an operation failed, or when a held fix is let go: that is a return to a moment, whole.
- Rows the app writes by itself for other reasons, such as a timer's runs. They are counted as today. If they turn out to ask needlessly too, the description of §2 is where they would be added.
- Counting deleted records as such. It would let the audit log go uncounted altogether, and is worth a task of its own.
- An imported record that was edited past the app, with SQL or in custom code that writes the table itself, when the edit left both `created_at` and `updated_at` at the time of the import. The comparison knows an untouched import by those two times, and every edit the app makes moves `updated_at`. Such an edit is not counted, so when nothing else is, the undo takes it back without asking. Accepted: to see it, the import would have to keep what every row held, or a fingerprint of it, and carry that through each later change of the table's columns, for an edit that the app itself never makes. The undo's own copy of today's rows in `data/` still holds the edit.

## 8. The build

One change, on the sensitive list (undo, sessions, stored data).

1. The adapter's description of the sign-in's tables, columns and audit lines, used by the code that writes the lines, so the two cannot drift.
2. The comparison leaves them out, by §2.
3. The undo takes the ended sessions and the codes out of the copy, and says in its answer how many sign-ins are gone, by §3.

*Done when*, on a real database with the generated tables:

- a change, a sign-in and an undo ask nothing, and the answer says that one sign-in is gone;
- the same with a first sign-in, with and without an invitation;
- a session from before the change that is still there answers as that person after the undo, and the answer says nothing of signing in;
- a session ended since, and one of a person removed since, answer nobody afterwards, and no code is left;
- a record added besides is asked about as one record, and the sign-in is not in the question;
- a role changed, a person removed and an invitation made are asked about;
- an undo of the change that turned sign-in on asks nothing about the sign-in and does not say to sign in again;
- when today's sessions cannot be read, no session is left; when the taking out fails, nothing is undone;
- Look's undo goes through after a sign-in alone.
