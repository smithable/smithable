# Recurring records and imports that are saved and run again

**Status: proposed, not scheduled.** The import part was revised on 2026-12-08 after Johan's answer (below): an import is proposed by the AI, reviewed by a person and saved as a job that is run again. If scheduled, build the import slices (1 to 4) first; they stand alone. Recurrence (5 and 6) is the larger change and is as it was.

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

## Import: proposed by the AI, reviewed, saved as a job

Johan, 2026-12-08, on what import should be:

> I want import to be AI supported, either done via Ask or a general upload feature as a page where the AI figures out record types and fields and the user then gets a preview and reviews, changes and then saves the import job that can be rerun several times. Job creation is by app admin I suppose. Something like that.

| His words | Where it is met |
| --- | --- |
| "AI supported" | The app proposes the job: its header rules first, then one model call for what the rules leave open (below). With no model the same screen is filled by hand. |
| "via Ask or a general upload feature as a page" | Both lead to one review screen. The page is the data page's **Import a file**; in "Ask", a sentence such as "import a file" opens the same screen, where the file is chosen. The sentence is read by the wording rules, never a model, and "Ask" only opens the screen: the person's own right to add decides the write, whatever `may` says. The file is never part of the conversation with "Ask". |
| "the AI figures out record types and fields" | It chooses among the app's own kinds of record and their fields. Proposing a *new* kind of record or field is a change to the app, made in Studio; see the open question. |
| "gets a preview and reviews, changes" | The review screen: the proposed kind of record, a field per column, the first rows as they would be stored, every problem by line. Each choice can be changed. |
| "saves the import job that can be rerun several times" | A named job, kept in the app. Running it again takes a new file and no model call. |
| "Job creation is by app admin I suppose" | Making and changing a job belongs to whoever the data page's `access` allows. No role name is assumed. |

### What a job is

A job is a row in the app's own data, beside the list of imports that undo already reads: a name, the kind of record, for each column its header text and position and the field it fills or "ignore", which field takes one value for the whole file (the parent, below; the value itself is chosen at each run and not saved), how dates and decimals are written in this source, who made it and when. Fields are saved by their names in the spec; a field renamed or removed by a later version of the app no longer matches, and the next run stops at review. It holds no rows from any file. It is not spec: a job describes one source's file layout, differs between two installations of the same app, and is made by the people who use the app, like a saved filter. So it needs **no spec key**, and Studio's sample data never contains one.

### What the AI does, and what it does not

The principle is the assistant's ([assistant.md](assistant.md) §1): the model chooses, the app computes.

- **Rules first.** The existing header match (labels and field names, [column planner](../../packages/adapter-tanstack/templates/src/kit/import.ts#L37)) runs on every kind of record the person may add to. A file whose headers all match exactly one kind needs no model; when they match several, the screen lists them in the spec's order and the person chooses.
- **One model call for the rest.** The model gets the app's summary in the form "Ask" uses, cut down to the kinds the person may add to and the fields they may write, the header, and the first twenty rows. It has no tools in this call and answers with one proposal: the kind of record, a field or "ignore" per column, the date and decimal form, and for an uncertain choice one of a fixed set of reasons. The screen words each reason itself; no text written by the model is shown. A choice the model made is marked "AI" and a rule's match is not, as an answer in "Ask" says which of the two it was. It never sees the rest of the file and never converts a value: the app's own [cell reading](../../packages/adapter-tanstack/templates/src/kit/import.ts#L106) does, on every row.
- **The proposal is checked like a forged request.** The server accepts only fields the person may write, one column per field, and the kinds they may add to. A sentence planted in a cell can at worst produce a wrong proposal, which the preview shows and the person changes.
- **Nothing leaves the app until the person sends it.** From either way in, the file goes to the review screen first, filled by the rules. The screen shows the header and the twenty rows that would go to the AI, lets the person leave columns out of what is sent, and has two buttons: "Ask the AI to propose" and "Choose the columns myself". The first is there only for someone the auth file's `assistant.for` gives "Ask" to: import grants no model use the app's owner has not granted, and an app without the block maps by rules and by hand. The host's AI policy (ARCHITECTURE: `local-only`, `eu-only`, `best-available`) decides where the call may go, as for "Ask"; with no model allowed the button is absent. The call counts against the same limits and is logged the same way: counted, with no header or row kept.
- **A saved job runs without a model.** A column is found by its saved header text, compared as the header rules compare (a byte-order mark dropped, Unicode composed, case, spaces and underscores ignored); position only tells apart columns with the same header, counted from the left. Every run shows the preview first. If a saved header is missing, a new one has appeared or a match is not exactly one, the run stops at the review screen with the difference marked, and a model proposal is offered for the new columns only.

### Who may do what

Making, changing and removing a job: whoever may open the data page. Running one: whoever may add that kind of record, from the list page's existing **Import**, which lists the saved jobs for that kind above "Another file". A job that fills a field the person may not write is not offered to them. A job with a parent asks for it at each run, among the records the person may read, so a job reveals no record to anyone. Every row is written by the ordinary create as the person running it, so a job never gives its runner more than they have. Each run is one line on the activity page with its own undo, as an import is today.

### The review screen

The review screen is the column picker, and needs **no spec key** either. Extend the existing generated import panel for a signed-in user with create access. Offer its existing header guesses, a labeled field selector per column, an explicit “Ignore” choice and a preview. Send source column positions and target field identities. Bind the preview to the submitted file and mapping with a server-computed digest on preview and commit, including the kind of record, the selected parent and the date and decimal form: everything that changes how a value is read. Require a new preview if they differ. Every column is mapped or explicitly ignored. A missing required input without a default is a file error. The server independently checks bounds, uniqueness of assignments, permitted writable fields, required values and the existing import limits. Files with duplicate header text remain distinguishable by position. Existing callers can omit the mapping.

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
| Deterministic? | The anchor, cadence, current local date, copy pairs and occurrence key determine the writes. | The reviewed job, the file, the parent chosen and the existing unique constraint determine accepted rows. The model only proposes, before the review. |
| Reduces ambiguity or AI work? | The author can predict March's date and the outcome of a retry without specifying a scheduler. | The model is asked once per source, about a header and twenty rows; every later run and every value is the app's. |
| Technology-neutral? | Source, target, civil dates and a once-per-occurrence guarantee say what must happen. | Mapping, references and uniqueness describe records independently of the parser or database. |
| Material improvement over scoped custom code? | Atomic catch-up, owner checks, editing and audit need one implementation across apps. | Reusing generated validation, create and undo removes a second import endpoint from each app. |

## Delivery and acceptance

1. Ship the review screen (the picker) on the existing import panel and endpoint. Exercise a renamed header, repeated column names, an ignored column, a forged mapping, a required omission and the old unmapped request.
2. Add the parent binding and scoped duplicate reports. Test two files racing on one pair, two parents with the same ID, mixed valid and refused rows, revoked access, undo and a retry after partial success. Existing apps opt in through an explicit composite key. Check existing data before adding an index.
3. Save the reviewed choices as a job, and run it again. Test a run by a role that may add but not open the data page, a job whose field was renamed or removed by a later version of the app (it stops at review), a missing and a new column, a renamed header in the same position, a job run for two different parents, a job with a field the runner may not write, the date and decimal form kept between runs, and undo of one run among several.
4. Add the proposal: the rules across the kinds of record, then the model call, on the data page and from "Ask". Test with no model configured, a `local-only` policy, a proposal naming a field the person may not write, a file with a planted instruction in a cell, a file opened from "Ask" with nothing sent before the button, a column left out of what is sent, the "AI" mark on the model's choices only, a person outside `assistant.for` (no button), headers that match two kinds, and the limits used up. Measure on made-up files (a statement, a shipment list, a customer list with headers in another language): right kind and columns in nine of ten, one model call each.
5. Add recurrence parse, IR, reference following, reversible add/change/remove operations and Studio preview. Show the next three dates before activation. Test renamed models and copy fields, an invalid target, and adding a declaration over existing rows.
6. Generate persistence, tick, activity and recovery together. With a controlled clock, exercise January 31 through March, leap years, downtime, concurrent ticks, a failed target write, deletion, and revocation. Test the same spec with every application-specific identifier changed. Build tasks follow design review.

A period balance still requires grouping by a calendar period and comparing totals with a separate allowance. Classifying free-form descriptions requires ordered matching and a fallback. Neither behavior follows from date generation or column mapping. Both remain app code.

## Open question

"The AI figures out record types and fields" can mean choosing among the kinds of record the app has, or also proposing new ones from a file. In the running app only the first is possible without breaking the rule that an app changes through Studio's operations, reviewed and undoable. This note takes the first. The second fits Studio: "make the kinds of record from this file" as ordinary operations in Builder, followed by this import. It would be its own slice after the import slices, before or after recurrence.
