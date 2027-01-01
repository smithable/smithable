# Logs: who did what, what the app did, and one id for a request

Status: 2026-10-04, proposed by Fable from Johan's requirements: access logs, app logs and audit logs; every create, change, delete and action linked to a person, with the client's details; everything written for one request carrying the same trace id; OpenTelemetry later. Nothing here adds to the spec: every app gets it, the same way, with nothing to configure. Johan decided on 2026-10-04 (section 7): yes to all four, with one change: what touches security is logged with its values.

## 1. What is logged today

- **In a generated app: almost nothing.** Three lines to the console: an unexpected database error, a mail that could not be sent for lack of mail settings, a picture that failed to load. No line per request, no record of who changed what, no id that connects anything. A record knows who created it (`owner`) and when it was created and last changed, and nothing else: not who changed it, not what was changed, not who deleted a record that is gone.
- **On the hosted service:** the front door (Caddy) writes an access log for published apps, a JSON file a day kept 90 days, without cookies or credentials. It knows the address and the answer's status, not the person or the role. The service has its own logs and the error reports testers choose to send.

So the three logs Johan asks for do not exist in the app, and nothing ties a line at the front door to what the app did.

## 2. One id for one request

- **The id:** every request gets a trace id when it arrives. If the caller or the front door already sent one (the `traceparent` header, the W3C standard that OpenTelemetry uses), the app continues it; otherwise it makes one in that same format.
- **Where it goes:** into every line the three logs write for that request, into the answer (a `traceparent` header, and "Reference: 4bf9…2f" on the app's error page, so a person can quote it), onto every mail and outgoing call the request causes (the outbox rows carry it and send it on), and into an error report.
- **How:** one small kit module holds the id for the duration of the request; the logs ask it. Generated and custom code never pass the id around by hand.
- **The front door** on the hosted service adds the header when a request has none, so its own access line and the app's lines share the id.

## 3. The three logs

All three are the app's own: they work the same self-hosted and hosted, and nothing depends on Smithable (rule 4).

### 3.1 Access log: every request

One line per request, as JSON on the app's standard output (where a container's logs are collected; no files inside the app): the time, the trace id, the method and path, the answer's status and how long it took, who asked (the user's id, a key's name, or "visitor"), their role, the client's address and browser, and the size of the answer. Not logged: cookies, keys, bodies, and the values in the address's query (a search may be a person's name); the query's names are. A request the browser left before its answer (another page, a closed tab) has the status 499 and no error; one that fails before the browser leaves is a 500 with the error's kind.

### 3.2 App log: what the app says about itself

A kit function, `log.info`, `log.warn`, `log.error`, replaces the three console lines and is what custom code uses. Each line is JSON on the same output with the time, the level, the trace id, the user if there is one, a message and named values. An error carries its stack. The rule for what goes in: what happened, never a record's contents.

### 3.3 Audit log: who changed what

A table in the app's own database, written in the same transaction as the change: there is no change without its line, and no line for a change that did not happen.

- **A line says:** when; the trace id; who (the user, or the key by its name, or the incoming call by its name, or "the app" for a daily job); the role they acted with; the client's address and browser; what was done (created, changed, deleted, the action's name, or copied from which record); to which model and record (its id); and for a change, which fields changed. A record's title is not copied onto its lines: while the record exists the Activity view looks the title up, so there is one copy, the record's own. Only the line that deletes a record keeps the title it had, so that for a while a deleted record can still be named (see "Names in the log" below).
- **Also audited, beyond records:** signing in and out, a failed sign-in, an invitation sent and accepted, a role changed, a user removed, a key or a secret made or revoked, an export of the data, the import of a file.
- **For a record, old and new values are not stored** in the first version: only the names of the fields that changed. Values would put a second copy of personal data where deleting a record cannot reach it. A model can ask for them later (section 6).
- **For anything that touches security, the values are stored** (Johan's decision): a line must say what was changed to what, not only that something changed. "Role changed" is not enough; "Anna made Erik an admin (was member)" is. So: a role change records the person, the old role and the new one; an invitation its address and role; a user removed, who; a key made or revoked, its name, role and end date; a change of who may sign in, the old and the new setting; an export, what it contained. Never a secret: not a key, not a sign-in code, not a password, not a target's secret, only that one was made, used or replaced.
- **Reading it:** the administrator's data page gets "Activity": the lines newest first, filtered by person, by record, by what was done and by time; a record's page shows its own history to those who may see everything about it (administrators at first). A line is written with fixed names and read in the app's language: what was done, the changed fields by their labels, and its details with the app's own sentences in the words file (`did`, `detail`, `detailSaid`). What a line keeps only for an undo (ids, values as they were) is not shown. The table is part of the export, so leaving takes it along.
- **Names in the log** (decided 2026-10-04, after C's review of the audit table: a title is often a person's name, and the design keeps values out for that reason):
  - **A deleted record's title lives on its deletion line only, for 90 days.** It is blanked by the same daily job, and at the same age, as the client's address and browser. After that the log says "a deleted customer (#42)". Ninety days is long enough to notice and question a deletion, and no longer.
  - **A removed user** stays named for the same 90 days on the line that removed them (a security change, logged with its values) and on nothing else: their other lines refer to them by id and read "a removed user (#7)" once the user is gone. The names on their "name changed" lines are blanked when they are removed ([users.md §6](users.md)).
  - **Forgetting someone.** When a person asks to be forgotten, the administrator has one action for it in the Activity view, on a removed user or on a record that is gone (deleted, emptied from the trash, merged away or taken back by a split's undo): "Forget in the log". It blanks every stored name, title and address in the lines about that record or person at once, an address in a line's details included, whatever part it stands in, keeps what was done and when, and is itself logged (who asked the log to forget which id, never the name). It is the only thing that changes existing lines, it can only blank, and the generated access test covers it.
  - **What the app has sent goes with it.** The outboxes hold a copy of each mail, text, notification and call. Forgetting a record removes its rows, and forgetting a person those to them; one that still waits is not sent. A waiting call that tells another service the record is deleted is still made, so that service knows. A plain delete cancels nothing: "your booking is cancelled" must go.
- **It cannot be edited** through the app: no page, operation, API or tool writes to it or deletes from it, and the generated access test proves that for every role.
- **Keeping:** the client's address and browser, a deleted record's title and the addresses in a line's details are blanked after 90 days (the access-log period), and a row of the outbox that was sent or given up is removed at the same age; the line itself, who did what to which record, is kept 12 months and then removed by the daily job. Both periods are settings.

### 3.4 Fault lines: what went wrong, in codes

Beside an error's own line the same output gets a second one, `{"time":…,"log":"fault","kind":"mail-failed","place":"mail.send"}` (T7254). It exists so that an app's faults can be counted and searched without reading what an error says, since an error's text can repeat what somebody typed.

- **Only codes.** `kind` and `place` are from the fixed lists in `src/kit/faults.server.ts`, and there is nothing else but the time: no text, name, table, page, address, person or trace id. A reader checks both against the lists, so a line imitated by other code can at most be a wrong count. Places are added to, never renamed or removed, so the newest list also reads an older app's lines.
- **Where.** Each `log.error` of the kit and the generated code names its place, and a test holds it. So do the warnings that are faults: a mail, text or call that does not go, an AI model that does not answer. `log.error` in custom code names none and is `own-code`. The database's own file (`src/db/index.ts`) keeps plain lines: a migration is tried with that file alone. What the disk or the database says by its code (full, damaged, not writable, busy) is the kind wherever it happens.
- **The unforeseen.** A server function that throws answers 200 with the error inside, so the access line does not show it. Every function is therefore watched: a program's mistake, or an error from the database, the disk or the network, is logged with its stack as `unforeseen` and goes on to the page as before. What an app means to say, a refusal or a plain `Error` with words for the person, is not a fault and is not logged. Custom code's own mistakes inside a function are `unforeseen` too: a built app cannot tell them apart. A request that answers 500 without any of this is `unforeseen` at `request`.
- **Floods.** Five lines of one kind and place in a minute, then one line with the number of the rest (`more`). The errors' own lines are all kept, since a person may quote a reference that finds one.
- **It goes nowhere.** The app sends it to no one. Whoever runs the app collects its output or does not.

## 4. Linked to a person, always

"Who" is never empty. A person is their user; a program is the key it used, and the key's line in the audit log says which administrator made it; an incoming call is the call's name and its role; the app's own work (a daily job, a retry from the outbox) is "the app", with the trace id of the request that caused it when there was one. A visitor who may create a record without signing in (a contact form) is "visitor", with the client's details as the only identification, which is all there is.

## 5. What it needs elsewhere

- **The adapter and kit (A):** the trace module, the access line in the request path, `log`, the audit table with its migration and the writes in the generated data functions (create, update, delete, actions, copy) and in the sign-in and users code, the Activity view, the history on a record, the retention job, tests.
- **The hosted service (B):** the front door passing and adding `traceparent`; collecting each app's output and showing its owner the app and access lines of the last 90 days on the project page, searchable by trace id; the error report carrying the id; the service's own logs in the same shape; the data-flows and retention documents.
- **Integrations:** API keys, incoming and outgoing calls (docs/design/integrations.md) are written into these logs from their first version: they are built on top of this, so this comes first.

## 6. Later

- **OpenTelemetry.** The ids are already in its format. Later, when an address for a collector is set in the environment, the kit also sends each request as a span and the log lines as its events, with a small library added then and not before. The log sites do not change, because they all go through the kit's one module.
- **Values in the audit log** for a model that needs them (`audit: values` on the model): what a field was and became, with those lines deleted when the record's person asks to be forgotten.
- **Alerts** on the app log (an error rate), for the hosted service's alarms.

## 7. Decided (Johan, 2026-10-04)

1. **On in every app, nothing to switch off and nothing in the spec.**
2. **A record's change stores which fields changed, not their values; what touches security stores its values, never a secret** (3.3).
3. **Keeping:** client details 90 days, audit lines 12 months, both as settings.
4. **Order: this before the API's routes,** so a key's actions are accountable from the first version.
