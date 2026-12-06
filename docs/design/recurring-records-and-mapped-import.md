# Recurring records and mapped imports

A maintenance plan that starts on January 31 should issue a work order on February 28 and again on March 31. A delivery manifest may call its item identifier “Scan code” one week and “Item ref” the next. Running the scheduler twice or uploading the same manifest twice should leave one record for each occurrence or source item.

## What the app already does

Source locations refer to engine revision `f2f39ded5`.

| Component | Available behavior | Gap |
| --- | --- | --- |
| [Timer grammar](../../packages/core/src/sections/timers.ts#L138) and [generated tick](../../packages/adapter-tanstack/src/timers.ts#L27) | A clock or stored date raises an event. A unique timer/record/due tuple identifies an attempt. A record timer rechecks the due time inside the action's write. | Moving a record's date through short months needs a retained calendar anchor. A clock firing once also differs from creating every outstanding occurrence after downtime. |
| [Custom action](../../packages/adapter-tanstack/src/actions.ts#L248) | A generated wrapper calls the app's typed implementation. App code can calculate a date and post a row. | Each app must arrange for ownership, a durable occurrence identity and atomic progress. |
| [Bulk import](../../packages/adapter-tanstack/src/import-module.ts#L89) (PR #1508) and [column planner](../../packages/adapter-tanstack/templates/src/kit/import.ts#L37) | The generated endpoint supplies create access, validation, viewer-scoped reference lookup and ordinary create. CSV headers match labels or field names. | The importer cannot assign an unfamiliar header or supply one parent for the whole file. |
| [Row processing and undo](../../packages/adapter-tanstack/templates/src/kit/import.server.ts#L72) and [composite uniqueness](../spec/v0.1.md#unique-values) | Preview validates rows. Commit records successful IDs for undo and reports individual refusals. An explicit app-scoped composite key enforces the same rule across writers. | Preview needs to explain repeated source IDs in the selected parent. The write remains the final authority when two imports overlap. |

## Recurrence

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

`from` names a required stored date on the source. `date` names a writable date on the target. Begin with a fixed cadence per declaration (week, month or year). An app that needs a different cadence for each record can keep its custom action until a second use establishes that grammar. Copy pairs must have compatible types, including the same referenced model for a single reference. Reject cycles of generated creates, ambiguous mappings, and target required inputs without a date, copy or default.

The generated form shows the first date and the next due date. A monthly occurrence uses the original day, clamped to the length of *that* month. A series starting on April 30 reaches May 30. A yearly series starting on February 29 returns to February 29 in a leap year. A week advances seven civil days. Eligibility uses today in the app's time zone, including across daylight-saving changes.

The existing tick wakes the series worker. Start a newly created series at its first date. On enabling the feature for existing records, start at the first anchored occurrence on or after activation and show that date before applying. Process outstanding dates oldest first, in bounded batches that yield to other series. Persist progress after each occurrence. A source change that affects copied values applies to future writes. Once a series has posted, lock its anchor and cadence. End a series by retiring its source. Existing targets and their history survive. Reject a cadence change or removal/re-addition that would silently reset active series.

Persist a generated series identity independent of display names, a source record ID and an occurrence date. In one transaction check the live source and cursor, validate the target create, insert the unique occurrence and target, write activity and advance the cursor. A concurrent claimant or retry can observe the committed occurrence and continue. A failed create leaves that date due and records a visible failure with bounded retries. Deleting a target leaves the occurrence consumed. A reference rename follows the operation layer. Undoing a spec edit preserves committed occurrences.

For the first slice restrict sources to creator-owned records. Resolve the current source owner's rights and validate the create and its references under that identity at execution. Restrict changes to fields that drive the series to the owner or an administrator authorized to manage that series. A missing owner, revoked grant or inaccessible reference suspends posting with an actionable activity entry. The creator of an ordinary source cannot gain system-level writes by scheduling them.

## Mapped import

The column picker needs **no spec key**. Extend the existing generated import panel for a signed-in user with create access. Offer its existing header guesses, a labeled field selector per column, an explicit “Ignore” choice and a preview. Send source column positions and target field identities. The server independently checks bounds, uniqueness of assignments, permitted writable fields, required values and the existing import limits. Files with duplicate header text remain distinguishable by position. Existing callers can omit the mapping.

For a file whose rows share a parent, use the existing model contract. For example, on a model with required single relation `shipment` and required stored string `scanId`:

```yaml
unique:
  - { fields: [shipment, scanId], scope: app }
```

Offer a “Use one value for this column” selector for the parent when this pair exists. The user explicitly selects the pair if several qualify. The server checks that exact pair against the model, resolves the chosen parent under the signed-in viewer, and checks access again when writing. Binding the parent and mapping a file column to it together is a file error. The stable ID is required on every row. Preserve string IDs, including leading zeroes, and compare the stored value using the declared key's equality. Keep identifiers out of activity summaries.

Show invalid lines and duplicate IDs within the file. The first valid row for a key may proceed. Refuse later duplicates, including rows with different payloads, and keep the existing record intact. Preview can identify existing visible keys. For conflicts with an inaccessible record give the ordinary generic write refusal without disclosing its contents. Commit each valid row through the existing create with the unique index as arbiter. Count successes and refusals separately, including conflicts since preview. A retry can add the remaining valid rows. Undo applies only to rows that import actually created under the existing undo rules. Trashed records follow the model's existing live-record uniqueness and restore semantics.

## Architecture §2.4

| Question | Recurring records | Mapped import |
| --- | --- | --- |
| Common across applications? | Maintenance visits and subscription charges both create dated children from a series. | Shipments and account statements both identify external rows within a parent. |
| Deterministic? | The anchor, cadence, current local date, copy pairs and occurrence key determine the writes. | Column positions, chosen fields, parent and existing unique constraint determine accepted rows. |
| Reduces ambiguity or AI work? | The author can predict March's date and the outcome of a retry without specifying a scheduler. | The importer resolves unfamiliar headers directly, and can correct individual refused rows. |
| Technology-neutral? | Source, target, civil dates and a once-per-occurrence guarantee say what must happen. | Mapping, references and uniqueness describe records independently of the parser or database. |
| Material improvement over scoped custom code? | Atomic catch-up, owner checks, editing and audit need one implementation across apps. | Reusing generated validation, create and undo removes a second import endpoint from each app. |

## Delivery and acceptance

1. Ship the picker on the existing import panel and endpoint. Exercise a renamed header, repeated column names, an ignored column, a forged mapping, a required omission and the old unmapped request.
2. Add the parent binding and scoped duplicate reports. Test two files racing on one pair, two parents with the same ID, mixed valid and refused rows, revoked access, undo and a retry after partial success. Existing apps opt in through an explicit composite key. Check existing data before adding an index.
3. Add recurrence parse, IR, reference following, reversible add/change/remove operations and Studio preview. Show the next three dates before activation. Test renamed models and copy fields, an invalid target, and adding a declaration over existing rows.
4. Generate persistence, tick, activity and recovery together. With a controlled clock, exercise January 31 through March, leap years, downtime, concurrent ticks, a failed target write, deletion, and revocation. Test the same spec with every application-specific identifier changed. Build tasks follow design review.

A period balance still requires grouping by a calendar period and comparing totals with a separate allowance. Classifying free-form descriptions requires ordered matching and a fallback. Neither behavior follows from date generation or column mapping. Both remain app code.
