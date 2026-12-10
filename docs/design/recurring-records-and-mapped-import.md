# Recurring records and imports that are saved and run again

**Status: proposed, not scheduled.** The import part was revised on 2026-12-08 and again on 2026-12-10 after Johan's two answers (below): a job is proposed by the AI and reviewed in Studio, saved with the app, and run again in the app without a model. If scheduled, build the import slices (1 to 4) first; they stand alone. Recurrence (5 and 6) is the larger change and is as it was.

A maintenance plan that starts on January 31 should issue a work order on February 28 and again on March 31. A delivery manifest may call its item identifier “Scan code” one week and “Item ref” the next. Running the scheduler twice or uploading the same manifest twice with its parent and stable item ID should leave one record for each occurrence or source item.

## What the app already does

Source locations refer to engine revision `f2f39ded5`.

| Component | Available behavior | Gap |
| --- | --- | --- |
| [Timer grammar](../../packages/core/src/sections/timers.ts#L145) and [generated tick](../../packages/adapter-tanstack/src/timers.ts#L27) | A clock or stored date raises an event. A unique timer/record/due tuple identifies an attempt. A record timer rechecks the due time inside the action's write. | Moving a record's date through short months needs a retained calendar anchor. A clock firing once also differs from creating every outstanding occurrence after downtime. |
| [Custom action](../../packages/adapter-tanstack/src/actions.ts#L248) | A generated wrapper calls the app's typed implementation. App code can calculate a date and post a row. | Each app must arrange for ownership, a durable occurrence identity and atomic progress. |
| [Bulk import](../../packages/adapter-tanstack/src/import-module.ts#L89) (PR #1508) and [column planner](../../packages/adapter-tanstack/templates/src/kit/import.ts#L37) | The generated endpoint supplies create access, validation, viewer-scoped reference lookup and ordinary create. CSV headers match labels or field names. | The importer cannot assign an unfamiliar header or supply one parent for the whole file. |
| [Row processing and undo](../../packages/adapter-tanstack/templates/src/kit/import.server.ts#L72) and [composite uniqueness](../spec/v0.1.md#unique-values) | Preview validates rows. Commit records successful IDs for undo and reports individual refusals. An explicit app-scoped composite key enforces the same rule across writers. | Preview needs to explain repeated source IDs in the selected parent. The write remains the final authority when two imports overlap. |

## Recurrence

A clock timer wakes an action once after downtime. A series owes one record for each due civil date and must retain its anchor, cursor and consumed occurrences across ticks. Adding `create` to a timer would give the same scheduling entry two different recovery contracts. Keep the wake-up machinery shared and give the series its own declaration.

Propose one named entry under `recurrences`. Each source record describes a series. Each occurrence creates one target record. A maintenance and a subscription app can choose different names for every model and field.

```yaml
recurrences:
  issueVisit:
    on: ServicePlan
    from: firstVisit
    every: month
    create: WorkOrder
    date: dueOn
    copy: { site: location }  # target field: source field
```

`from` names a required stored date on the source. `date` names a writable date on the target. Use a fixed cadence (week, month or year), or read it from a required choice field with `every: { field: interval }`. Its allowed values must be a subset of those three. This lets one list hold weekly and monthly plans. Copy stored scalars or single references only, with compatible types, nullability and the same referenced model for a reference. An optional `link: plan` fills a writable single reference on the target pointing to this source. Each target field can be filled only once across date, link and copy. Reject cycles of generated creates and target required inputs without a mapping or default.

The generated form shows the first date and the next due date. A monthly occurrence uses the original day, clamped to the length of *that* month. A series starting on April 30 reaches May 30. A yearly series starting on February 29 posts on February 28 in ordinary years and returns to February 29 in leap years. Both anchor and target are civil dates. A week advances seven civil days. Eligibility uses today in the app's time zone, including across daylight-saving changes.

The existing tick wakes the series worker. For a new or pre-existing record, start at the first anchored date on or after the later of creation and feature activation. Show that first posting date when the user enters a historical anchor. Recompute the cursor if an unposted series changes its anchor or cadence, atomically with the edit. Preview activation against live sources. Persist the local date of the first deployed activation. Restoring that declaration keeps this date and its posting history. Process outstanding dates oldest first, in bounded batches that yield to other series. Persist progress after each occurrence. A source change that affects copied values applies to future writes. Once a series has posted, lock its anchor and cadence. Trashing a source pauses it, and restoration starts at the next anchored date on or after restoration. Permanent removal ends it, subject to ordinary reference constraints. Existing targets and their history survive. Changing time zone recomputes today without rewinding the cursor. Reject a cadence change or removal/re-addition that would silently reset active series.

Use the declaration name as the ledger key, as timers do. Enforce database uniqueness on (declaration name, source record ID, occurrence date). The rename operation records a reversible data migration. At deployment, move the ledger keys, cursors and activation metadata together in a transaction before ticks resume. Reject collisions with a retained name. Undo moves the same history back. Removing a declaration retains that name's history so re-adding it cannot replay consumed dates. In one transaction check the live source and cursor, validate the target create, insert the unique occurrence and target, write activity and advance the cursor. A concurrent claimant or retry can observe the committed occurrence and continue. A transient failure retries up to three times. A validation or rights failure suspends that series immediately. Show the failed date and reason to its owner. After correction the owner can resume from that date, seeing how many occurrences are due. Other series continue. Deleting a target leaves the occurrence consumed. A reference rename follows the operation layer. Undoing a spec edit preserves committed occurrences.

For the first slice restrict sources to creator-owned records. Resolve the current source owner's rights and validate the create and its references under that identity at execution. Restrict edits of the anchor, cadence and every copy source to the owner or an authorized administrator on every write path. The target uses ordinary ownership on create by that owner. Activity names the owner and the series that acted. Exclude sources without an eligible human owner, and suspend on ownership transfer until the new owner confirms the pending dates. A missing owner, revoked grant or inaccessible reference suspends posting with an actionable activity entry. The creator of an ordinary source cannot gain system-level writes by scheduling them.

## Import: tested in Studio, saved with the app, run in the app

Johan, 2026-12-08, on what import should be:

> I want import to be AI supported, either done via Ask or a general upload feature as a page where the AI figures out record types and fields and the user then gets a preview and reviews, changes and then saves the import job that can be rerun several times. Job creation is by app admin I suppose. Something like that.

Johan, 2026-12-09, on where the AI works and what the running app may do:

> it may only use what it has. I propose that in Studio you can test various image/docs imports that should work in your app to do the review of mapped columns etc. The should also choose which file types they support and the behavior for pre-existing data. When actual import is done in the app only known file types and parsed fields are added. Missing necessary data will return an error is logged so the owner can fix this in Studio later.

The second answer moves the work. The first revision of this note had the AI propose inside the running app and kept a job as a row in the app's data. Now a job is made and tested in Studio, saved as part of the app, and the running app only runs it.

| His words | Where it is met |
| --- | --- |
| "AI supported" | In Studio: the header rules first, then one model call for what the rules leave open (below). With no model the same review is filled by hand. |
| "it may only use what it has" | The proposal chooses among the app's own kinds of record and their fields. It never proposes a new kind or field. This closes the earlier open question. |
| "in Studio you can test various image/docs imports … to do the review of mapped columns" | Studio's **Imports** view: the owner gives it sample files, sees the proposal and the first rows as they would be stored, changes any choice, and tries more files against the same job before saving. |
| "choose which file types they support" | The job's `accepts` list. The app refuses any other type before reading it. |
| "the behavior for pre-existing data" | The job's `existing` choice: add, skip or update, by the kind of record's own unique key (below). |
| "saves the import job that can be rerun several times" | A named job in the app's description. Every run takes a new file. |
| "Job creation is by app admin I suppose" | A job is made by whoever may change the app in Studio: its owner. Running it belongs to whoever may add that kind of record. No role name is assumed. |
| "in the app only known file types and parsed fields are added" | The app has no mapping editor for a job and makes no proposal. It reads the accepted types, fills the fields the job names, and nothing else. |
| "Missing necessary data will return an error is logged so the owner can fix this in Studio later" | A file the job cannot read as saved is refused whole, with a plain message to the person, and one line in the app's log. Studio's Imports view lists those lines beside the job (below). |
| "via Ask or a general upload feature as a page" | In the app, the list page's **Import** lists the jobs for that kind, and a sentence such as "import a file" in "Ask" opens the same panel. The sentence is read by the wording rules, never a model. In Studio, the same request to Studio's own assistant opens the Imports view. |

### What a job is

A job is part of the app: it says what the app accepts and what happens to the records, so it is functionality and belongs in `smithable.yml`, in a new `imports` section. It is added, changed and removed only through operations, like every other change, so it is reviewed and can be undone. It holds no rows from any file.

```yaml
imports:
  statement:
    into: Transaction
    accepts: [csv, xlsx]
    columns:
      - { header: Booking date, to: date }
      - { header: Amount, to: amount }
      - { header: Text, to: description }
      - { header: Reference, to: reference }
      - { header: Balance, ignore: true }
    read: { dates: day-month-year, decimals: comma }
    shared: account
    existing: skip
    key: [account, reference]
```

- `into` is one of the app's kinds of record. `to` is one of its fields. A rename of either follows through reference following, as for timers and queries; removing a field a job fills is refused until the job is changed.
- `accepts` lists file types from a fixed set (the first slice: `csv`; then `xlsx`; documents and pictures as below). Nothing else is read.
- `columns` names every column the owner reviewed: the header text and the field it fills, or `ignore`. A second column with the same header carries `position`, counted from the left among those with that header.
- `read` says how dates and decimals are written in this source.
- `shared` names the field that takes one value for the whole file (the parent, below). The value is chosen at each run and never saved.
- `existing` says what a row does when a record with the same key is already there: `add` (the default: every row is a new record), `skip` (the row is left out and counted), or `update` (the mapped fields of that record are written, through the ordinary update, with the rights of the person running it). Deleting records that are missing from the file is not offered.
- `key` is required with `skip` and `update`: the fields of exactly one of the kind's own `unique` declarations, written out in the job (`key: [account, reference]`). The owner picks it in the review when the kind has several. Every field of it is mapped or shared, or the job does not validate; removing or changing that `unique` declaration is refused until the job is changed, as for a field it fills. A row matches at most one record, by that key alone. A row that would also break another unique declaration of the kind is refused by line by the ordinary write, never matched by it.

The visible name of a job and its help text are content (`smithable.content.yml`), keyed by the job's name. Nothing about a job is presentation or sign-in: who may run it follows from who may add that kind of record.

The earlier revision argued a job is like a saved filter and needs no spec key. That no longer holds: the owner decides which sources the app takes, tests them, and the running app may not guess. The cost is that a new source layout means a change in Studio and a new version of the app. That is what his second answer asks for.

### What the AI does, and what it does not

The principle is the assistant's ([assistant.md](assistant.md) §1): the model chooses, the app computes.

- **Only in Studio**, for a table and for a document of a fixed layout: the running app calls no model for those. The one exception is a job the owner set up to be read by a model at each run (Documents and pictures, below).
- **Rules first.** The existing header match (labels and field names, [column planner](../../packages/adapter-tanstack/templates/src/kit/import.ts#L37)) runs on every kind of record. A sample file whose headers all match exactly one kind needs no model; when they match several, the view lists them in the spec's order and the owner chooses.
- **One model call for the rest.** For a table, the model gets the app's summary, the header and the first twenty rows of the sample. It has no tools in this call and answers with one proposal: the kind of record, a field or "ignore" per column, the date and decimal form, and for an uncertain choice one of a fixed set of reasons. Studio words each reason itself; no text written by the model is shown. A choice the model made is marked "AI" and a rule's match is not. It never sees the rest of the file and never converts a value: the same [cell reading](../../packages/adapter-tanstack/templates/src/kit/import.ts#L106) the app uses does, so Studio's preview shows what a run would store.
- **The proposal becomes operations.** What the owner accepts is applied as an `addImport` or `changeImport` operation, dry-run first, as Studio's other proposals are ([propose.ts](../../packages/ai/src/propose.ts)). A field or kind the app does not have fails validation there. A sentence planted in a cell can at worst produce a wrong proposal, which the preview shows and the owner changes.
- **A sample file is not kept.** It may be real data. Studio holds it for the session, sends the model, for a table, only the header and twenty rows (for a document or a picture, the pages the owner chose, below) after the owner presses "Ask the AI to propose" (the view shows exactly what would go, and columns can be left out), and writes nothing of it into the project, its history or its sample data. The host's AI policy (ARCHITECTURE: `local-only`, `eu-only`, `best-available`) decides where the call may go; with no model allowed the button is absent and the owner maps by hand.
- **Testing is by more files.** Each further sample is read with the job as it stands. Studio shows the rows as they would be stored and every difference: a missing column, a new one, a value the cell reading refuses. The owner changes the job or decides the file is not one the app should take.

### Running a job in the app

On a kind of record with at least one job, the list page's **Import** offers those jobs and nothing else: the owner chose which files the app takes, so the free column picker is not shown and the import endpoint refuses a request without a job's name, or with a mapping of its own, whatever the page sent. A kind with no job keeps today's plain import unchanged (the picker below), so existing apps behave as before; the owner turns that off for a kind by giving it a job. A run:

1. Refuses a file whose type is not in `accepts`, before reading it.
2. Finds each saved column by its header text, compared as the header rules compare (a byte-order mark dropped, Unicode composed, case, spaces and underscores ignored), and by position among equal headers.
3. If a saved column that fills a field is missing, or a match is not exactly one, the run is refused whole. The person sees which header was not found. Nothing is written. A new column the job does not name is not an error: it is left out, counted, and logged once.
4. Otherwise shows the preview (the first rows as stored, the counts to add, skip and update, every refused line with its reason) and writes only on confirmation.
5. Sends every row through the ordinary create or update as the person running it. A row lacking a required value is refused by line; the others proceed, as an import does today. Each run is one line on the activity page with its own undo. An `update` run's undo restores the fields it wrote; until that exists, `update` is not offered.

A job that fills a field the person may not write is not offered to them. A job with a `shared` field asks for it at each run, among the records the person may read, so a job reveals no record to anyone.

### What the owner sees afterwards

Every refused run and every run with refused lines writes one line to the app's log ([log.server.ts](../../packages/adapter-tanstack/templates/src/kit/log.server.ts)) with the event `import.problem`: the job's name, the file type, the reason from a fixed set (type not accepted, column missing, column ambiguous, lines refused), the job's own columns concerned (named by the field they fill, or by their place in the job's list), the counts, who ran it and the request's trace id. Nothing read from the file is in the line: no cell, no header text (a header is the file's content too, and a file's first line can be anything) and not the file's name. The person running it sees the header that was not found on their own screen, since it is their file; the log does not.

Studio's Imports view lists these lines beside the job, newest first, with "Test a file" next to them. Two paths, kept apart:

- **While developing.** Studio already reads the local development server's lines ([logs.ts](../../apps/studio/src/logs.ts)); the view filters them. This ships with the view.
- **A published app.** Nothing reads a published app's lines for its owner yet: [logging.md](logging.md) §5 describes the hosted service's part (the app's lines of the last 90 days on the project page) and it is not built. Until it is, an import that fails in a published app is seen by the person running it and by nobody else, which does not meet his words ("logged so the owner can fix this in Studio later"). So that part is a condition of this design, and an acceptance case: a refused run in a published app is visible to its owner, on the project page first and in Studio's view when Studio can read it.

### Who may do what

Making, changing and removing a job: the app's owner, in Studio. Running one: whoever may add that kind of record. Every row is written as the person running it, so a job never gives its runner more than they have.

### The review screen

The plain import (a kind with no job) keeps its column picker in the app and needs **no spec key**; Studio's review of a job applies the same checks. Extend the existing generated import panel for a signed-in user with create access. Offer its existing header guesses, a labeled field selector per column, an explicit “Ignore” choice and a preview. Send source column positions and target field identities. Bind the preview to the submitted file and mapping with a server-computed digest on preview and commit, including the kind of record, the selected parent and the date and decimal form: everything that changes how a value is read. Require a new preview if they differ. Every column is mapped or explicitly ignored. A missing required input without a default is a file error. The server independently checks bounds, uniqueness of assignments, permitted writable fields, required values and the existing import limits. Files with duplicate header text remain distinguishable by position. Existing callers can omit the mapping.

For a file whose rows share a parent, use the existing model contract. For example, on a model with required single relation `shipment` and required stored string `scanId`:

```yaml
unique:
  - { fields: [shipment, scanId], scope: app }
```

Offer a “Use one value for this column” selector only for a pair consisting of a required writable single non-user reference and a required writable string identifier with explicit app scope. The user explicitly selects the pair if several qualify. The server checks that exact pair against the model, resolves the chosen parent under the signed-in viewer, and checks access again when writing. Require the same relation assignment checks as ordinary create, including the parent remaining readable. Other reference columns still use viewer-scoped title lookup, refusing ambiguous titles. Binding the parent and mapping a file column to it together is a file error. Preview and commit both parse the submitted rows and mapping. Refuse rows with a different width from the header. Use the importer's existing cell trim, refuse blank IDs and preserve leading zeroes. Apply the stored string key's equality without extra folding or Unicode normalization. A lost parent or revoked grant stops remaining writes with the partial result. Keep identifiers out of activity summaries.

Show invalid lines and duplicate IDs within the file. The first valid row for a key may proceed. Refuse later duplicates, including rows with different payloads, and keep the existing record intact. Preview can identify existing visible keys. For conflicts with an inaccessible record give the ordinary generic write refusal without disclosing its contents. Commit in file order. Route each valid row through the existing create with the unique index as arbiter. Count successes and refusals separately, including conflicts since preview. A retry can add the remaining valid rows. Undo applies only to rows that import actually created under the existing undo rules. After undo sends a row to the trash, re-import can take the released key. Restoring the original then reports a conflict.

## Architecture §2.4

| Question | Recurring records | Imports and jobs |
| --- | --- | --- |
| Common across applications? | Maintenance visits and open-ended subscription charges both create dated children from a series. | Shipments and account statements both arrive as the same file layout again and again, and identify external rows within a parent. |
| Deterministic? | The anchor, cadence, current local date, copy pairs and occurrence key determine the writes. | The job in the spec, the file, the parent chosen and the existing unique constraint determine accepted rows. For a table or a fixed layout the model only proposes, in Studio, before the review. A `model` job is the stated exception: what the model read is shown, and only the rows the person confirmed are written. |
| Reduces ambiguity or AI work? | The author can predict March's date and the outcome of a retry without specifying a scheduler. | For a table or a fixed layout the model is asked once per source, in Studio; every run and every value is the app's. A `model` job asks once per file, and never twice for the same preview. |
| Technology-neutral? | Source, target, civil dates and a once-per-occurrence guarantee say what must happen. | Mapping, references and uniqueness describe records independently of the parser or database. |
| Material improvement over scoped custom code? | Atomic catch-up, owner checks, editing and audit need one implementation across apps. | Reusing generated validation, create and undo removes a second import endpoint from each app. |

## Delivery and acceptance

1. Ship the review screen (the picker) on the existing import panel and endpoint. Exercise a renamed header, repeated column names, an ignored column, a forged mapping, a required omission and the old unmapped request.
2. Add the parent binding and scoped duplicate reports. Test two files racing on one pair, two parents with the same ID, mixed valid and refused rows, revoked access, undo and a retry after partial success. Existing apps opt in through an explicit composite key. Check existing data before adding an index.
3. Add the `imports` section: parse, IR, reference following, reversible add/change/remove operations, the spec reference, and the generated run (accepted types, saved columns, `existing: add` and `skip`, the refusals and the `import.problem` line). Test a run by a role that may add, a job with a field the runner may not write, a file type not accepted, a missing column, an ambiguous header, a new column, a renamed header in the same position, a job run for two different parents, a renamed field following into the job, a removed field refused, and undo of one run among several.
4. Add Studio's Imports view: sample files, the rules across the kinds of record, then the model call, the review, and the problems list. Test with no model configured, a `local-only` policy, a proposal naming a field the app does not have, a file with a planted instruction in a cell, nothing sent before the button, a column left out of what is sent, the "AI" mark on the model's choices only, headers that match two kinds, a second sample that differs from the job, and that no part of a sample file is written to the project. Measure on made-up files (a statement, a shipment list, a customer list with headers in another language): right kind and columns in nine of ten, one model call each. Then `xlsx`, and `existing: update` with its undo.
5. Add recurrence parse, IR, reference following, reversible add/change/remove operations and Studio preview. Show the next three dates before activation. Test renamed models and copy fields, an invalid target, and adding a declaration over existing rows.
6. Generate persistence, tick, activity and recovery together. With a controlled clock, exercise January 31 through March, leap years, downtime, concurrent ticks, a failed target write, deletion, and revocation. Test the same spec with every application-specific identifier changed. Build tasks follow design review.

A period balance still requires grouping by a calendar period and comparing totals with a separate allowance. Classifying free-form descriptions requires ordered matching and a fallback. Neither behavior follows from date generation or column mapping. Both remain app code.

## Documents and pictures

His second answer names "image/docs imports", and his third settles how far they go: any reasonable format can be tried in Studio, with an estimate of the AI use before it is spent; later files are taken to be of the tested kind and layout; where the layout is exactly the same a fixed reader is made instead, chosen when the job is set up; a photo cannot have one.

Three ways a file is read, and the job says which (`reader`), chosen by the owner in the review:

- **`table`** (CSV, a spreadsheet): columns by header, as above. No model, in Studio after the proposal or in the app.
- **`layout`** (a PDF with text in it, of one fixed layout): the values are found by saved rules, not by a model: a label and the text beside or under it, a table by its header row. Studio's model call proposes those rules from the sample once; the owner tests them on further files; the app then reads each file by the rules alone. A file the rules do not fit (a label not found, a table header missing) is refused whole, as a missing column is. This is his "importer script", as saved rules in the spec and not as code: a script written by a model would run unread in the app, and rules can be shown, validated and undone like the rest of a job. A scanned PDF has no text and cannot be read this way.
- **`model`** (a photo, a scan, a document whose layout varies): a model reads the file at each run, in the running app, into the job's named fields and nothing else, with the preview before anything is written. The file is read once per preview: that one metered reading gives the rows, the app validates them and keeps them for a short time, bound to the job as it stands, the person and the file, and the confirmation writes exactly those rows after checking the person's rights and conflicts again. It never reads the file a second time to commit, since a second reading could give other values and would be counted twice. A changed file, a changed job or a preview that has run out needs a new preview. It runs under the app's AI policy and limits, and a job of this kind is refused where the policy allows no model. This is the only reader that sends a file's content to a model after Studio, so the review says so in plain words before the owner saves it.

**The estimate.** Before Studio sends a sample document or picture to the model, it shows what would go (the pages or the picture) and an estimate of the use (from the page count and size, deterministic, in the units the plan counts), and the owner confirms. A large document can be cut to chosen pages. A `model` job's review also shows the estimate for one run, and the app counts each run against the app's limits.

**Order of work.** `table` is the first slice and `layout` the second: neither calls a model in the app. `model` comes last, with an acceptance case in which a second reading would differ from the first and the stored rows are the confirmed ones, and is on the sensitive list (a person's file goes to a model at run time): it needs the app's AI use to be metered and its policy enforced in the running app first, and its own review. Whether the first version ships `model` at all is his to say when the first two exist; his answer allows it and this note does not build it yet.

My reading of his third answer, to be corrected if wrong: "this won't work for photos" means a photo cannot have a fixed reader, so a photo job is the `model` kind, not that photos are left out.
