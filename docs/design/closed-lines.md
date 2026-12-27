# A record that closes its lines (design)

Status: 2026-12-27, the shape is chosen (A, §3); all four steps are built (§9).

A week's hours are approved, an invoice is sent, an order is packed. From then on the record's own
fields can be read-only (`locked` with a condition, [record-rules.md](record-rules.md) §2), but
not the records in its lists: a line can still be added, changed and deleted, and what is summed
over them changes with it. [record-documents.md](record-documents.md) §6 left this for a later
step ("locking a list's records by their parent"). This is that step.

## 1. What there is today

- `locked` is a rule of one field of the record itself. The spec reference says that it does not
  reach the record's lines or deleting, and `smithable validate` notes it where a formula sums the
  lines (`lock-not-lines`).
- **A list takes `locked` already, and nothing comes of it.** `lines: { type: "InvoiceLine[]",
  locked: { status: sent } }` is valid, `setFieldRules Invoice lines --locked status=sent` writes it
  and answers "locked when status is sent", and every line can still be changed.
- A condition names a field of its own model. `locked: { invoice.status: sent }` on a line is
  refused: "InvoiceLine has no field named "invoice.status"".
- The one rule that reaches a record from the one it belongs to is a capacity's deadline
  (`closes`, `cancelUntil`, `closesChanges`, [booking.md](booking.md) §7). It goes by a time, not a
  state, holds for the owner and not for staff, and brings places and booking with it.
- An app that needs it writes it in `src/custom`, or keeps it as a sentence under `rules`. The
  invoicing example has the sentence: "A sent or paid invoice can no longer be edited, only
  credited."

## 2. What it has to do

While the record is closed, for everyone, administrators included (as a lock is today):

1. no record is added to the list, on any path: the form, a row on the page, the API, the
   assistant, an import, a call from another program;
2. none in it is changed, moved to another record or taken from one;
3. none is deleted, moved to the trash or restored from it, alone or together with the closed
   record, by a person or by undoing an import.

The way through is to open the record again by an action (`reopen`), as for a locked field.

## 3. Three shapes

The example is an invoice that is closed from the day it is sent.

### A. On the list: the record says that its list is closed

```yaml
  Invoice:
    fields:
      number: { type: string!, unique: true, locked: { status: [sent, paid, overdue] } }
      lines: { type: "InvoiceLine[]", locked: { status: [sent, paid, overdue] } }
```

The key, the condition and where it is written are those of the fields beside it. There is no new
key and no new condition grammar: a combination that is valid and empty today gets the meaning it
reads as. A list has exactly one reference back, so it is always clear which records it closes. A
record in two lists (a time entry of a week and of an invoice) is closed while either is.

It closes whole records. One field of a line that stays open (a note on a sent invoice's line)
cannot be said.

### B. On the line: a condition through its reference

```yaml
  InvoiceLine:
    locked: { invoice.status: [sent, paid, overdue] }          # the whole record
    fields:
      unitPrice: { type: money!, locked: { invoice.status: [sent, paid, overdue] } }   # or one field
```

It says the most: a whole record or some of its fields, and it works where the other record has no
list. It costs the most too: a path in a condition, which `when`, `required`, a capacity's `where`
and a section's `where` would be asked for next, each with its own answer (some are read in a
query, where a path is a join); a key on the model that does more than the same key on a field
(it closes adding and deleting); and the rule is written away from the invoice, so whoever reads
`Invoice` does not see it.

### C. On the record: one line for its fields, its lists and itself

```yaml
  Invoice:
    closed: { when: { status: [sent, paid, overdue] }, lists: [lines], except: [paidOn] }
```

It replaces the six `locked` conditions of the example with one line, and closes deleting the
invoice itself. It is a second way to say what `locked` says, so both must be read, explained and
kept in step. It needs `except` from the first day (a paid invoice gets a payment date) and
`lists`, since closing every list would be wrong as often as right (a closed customer's orders).
record-rules.md §2 kept such a shorthand for the day the field form proves wordy.

### Compared

| | A, on the list | B, on the line | C, on the record |
| --- | --- | --- | --- |
| New grammar | none | a path in a condition, a key on a model | a key with three parts |
| Closes adding, changing, moving, deleting lines | yes | yes | yes |
| One field of the line only | no | yes | no |
| The record itself cannot be deleted | while it has lines (§4) | while it has lines (§4) | yes |
| Read where the record's other rules are | yes | no | yes |
| Without a list on the record | no: add the list | yes | no: add the list |
| Can grow into the others | yes | yes | yes |

**Chosen: A.** It covers the approved week, the sent invoice and the packed order without a new
word in the language. B's own case, one field of a line, has not been asked for yet, and nothing
in A stands in its way. C can come later as a shorthand that means the same as A and the field
locks together.

## 4. The rules in full, for A

- **When it is read.** On the closed record as it is before the change, in the change's own
  transaction, as a lock is. A computed field may be named, as in a lock. A line whose reference is
  empty is in no list, so nothing closes it.
- **Both ends of a move.** Changing a line's reference is refused when the record it leaves or the
  record it goes to is closed.
- **Deleting the record.** A delete that takes the lines along
  ([delete-together.md](delete-together.md)) deletes lines, so it is refused while the list is
  closed and has any. An invoice without lines can be deleted, as today. A line in the trash comes
  back only to an open record; one that went together with its record comes back with it.
- **What reaches a line from its other references.** A line names more than the record that closes
  it: a product, a customer. Deleting that record would take the line along (a required reference)
  or leave it without its product (an optional one, emptied when the product is removed for good).
  Either changes a closed line, so the delete, or the move to the trash, is refused, with `together`
  too, as for a reference that a condition requires (delete-together.md §2): "Paint 10 l is used by
  3 closed invoice lines, so it cannot be deleted." One that went to the trash before stays there
  for as long as a closed line names it, and the trash says so. What the product itself says can
  still be changed: its own fields are not closed.
- **Removing a person goes past the rule.** Removing a user gives what names them, and what is
  theirs, to the member chosen, or empties it (`removeUser` in the generated `users` module). It
  writes the rows directly and asks no lock today, one with `locked: true` included, and it stays
  so for a closed line: an app's rule does not stop somebody from being removed. Only the
  column that names the person changes, no amount or text, and the activity log has the line. A
  required reference still needs a member to give it to. For a person kept as a record of the app
  (a customer), the rule above holds the record, and its fields can be emptied, which removes the
  personal data without touching the line.
- **Reviewing a waiting file goes on** ([file-review.md](file-review.md)). A reviewer who turns a
  file down takes it off the line, also when the line is closed. That is the outcome of a review
  asked for before, not somebody changing the line, so it is meant and not a gap.
- **The trash emptying itself.** A line that went to the trash while the record was open is removed
  for good when its time is up, also when the record has been closed since: it was in no list and no
  sum when the record was closed, and nothing that was approved changes.
- **Undoing an import** is refused whole when any of its lines is closed by then: "3 of the 40 lines
  belong to closed invoices, so the import was not undone." The undo deletes in parts of 500, each
  a transaction of its own, so all are looked at before the first part goes.
- **Two steps deep.** The rule closes the records in the list, not the lists of those records. A
  list further down gets its own `locked`.
- **Actions.** What the spec spells out goes through, as with a locked field: an action on a line
  changes the fields its `set` names or asks for, and an action on the record that adds to the
  list adds. Nothing else is freed. `validate` notes an action that adds to a closed list and has
  no `when` that keeps it to an open record, since that is a way round that may not be meant.
- **Copy, split and merge.** A copy is a new record in the state its action gives it: its lines are
  copied with it, whatever that state is. A split and a merge move lines, so both are refused while
  a record they take lines from or give them to is closed; merging writes the moved rows without
  the shared check today, so it needs its own.
- **`locked: true` on a list** would mean lines that come with the record and never after. That is
  right for an order page and wrong nearly everywhere else (the list could never be filled), so it
  is refused at first: "The lines of Invoice would be closed from the start: write the condition
  they are closed in."
- **What is refused is said without the other record's contents:** "The lines of this invoice
  cannot be changed now.", by the model's and the list's own labels. Whoever may change a line may
  be someone who cannot read all of the invoice.

## 5. What a person sees

- **The page of the closed record:** the list without **Add**, its rows as text, no delete and no
  selection for deleting. Where the list would have its button there is one line: "Closed while
  Status is Sent, Paid or Overdue."
- **Lines edited in place on an open record,** some of which another record closes (an approved week
  of an invoice's): those rows are text with the line under them, each by itself; the other rows and
  the empty one stay as they are.
- **The page of a line:** shown as to someone who may only read it, with the same line; to one who
  may not read the record that closes it, the words of the refusal, which say nothing of that
  record. An action offered there stays.
- **A new line opened from its own page** offers only open records in its reference, as a person's
  unreadable ones are left out today; the server refuses the others all the same.
- **The API**, the assistant and the tools answer as they do for a locked field, with the words
  above.

## 6. What Smithable says of it

- **`validate`**
  - `lock-not-lines` is no longer given for a list that has the condition, and offers the
    operation where it is still given: `setFieldRules Invoice lines --locked
    "status=sent | paid | overdue"`.
  - A note when a list closes in other states than the fields that sum it are locked in.
  - An error for `locked: true` on a list (§4).
- **`validate --explain`** has a line for each: "Invoice: its lines are closed while status is
  sent, paid or overdue: none is added, changed, moved or deleted, by anyone; an action that says
  so may." It says nothing of locks today; the fields' own get a line in the same step.
- **Studio:** What it does has the same sentence; the field panel offers the condition on a list as
  it does on a field.
- **The generated tests** have a closed record with a line, and see its create, change, move and
  delete refused, and an open one let through.

## 7. Existing apps

An app that does not say it is generated as before, byte for byte. No column and no migration: the
rule is read from the record when a line is written.

One exception: an app that has the condition on a list already (valid and without effect, §1)
starts to refuse changes. That is what its spec says, but its people have not met it, so its owner
is told before it happens.

**Checkout and hosted:** the same generated code, the same rule and the same words on both. What
differs is how an app that has the condition already meets the change:

- **In a checkout,** `smithable upgrade` names each such list before it writes anything, with the
  condition and what will be refused, and the changelog says it.
- **Hosted,** nothing changes until the app is rebuilt. The build's fix file (`fixes/`) offers the
  rebuild to the apps that have such a list and to no others, for which `affects` gets a feature of
  its own; its `owner_action` says what to do first: "Tell those who change the lines of a closed
  record that they reopen it first, or take the condition off the list." An app without the
  condition is not asked. A rebuild for another reason brings the rule too, so the same words are
  shown before any rebuild of such an app, not the offered one alone.

The invoicing example gets the condition on its lines in a step of its own, with its rule in words
("can no longer be edited") then kept by the app.

## 8. ARCHITECTURE §2.4

| Growth question | Answer |
| --- | --- |
| Common across applications? | Every app where a record with lines is approved, sent, packed or closed: timesheets, invoices, quotes, orders, expense reports, inspections. |
| Deterministic? | One condition on a stored or computed field, read when a line is written. No model is asked. |
| Reduces AI use or ambiguity? | Today it is a sentence under `rules`, or custom code on six or more paths, of which one is easily missed. |
| Technology-neutral? | A list and a condition on the record. |
| Better than free text and custom code? | The page, the API, the assistant, import, trash and merge must agree on what is closed; only the engine writes all of them. |

## 9. Steps

1. Core: the meaning of `locked` on a list, its errors and notes, `setFieldRules`, `--explain`, the
   schema's description and the spec reference. The combination without effect goes in the same
   step as 2, never before it.
2. The adapter: one check in the line's data module that create, change, move, delete, trash and
   restore pass through, and the same one in split and merge; the generated tests; `upgrade`'s
   note. `owner-shapes.test.ts` gets a closed parent whose child is refused on each path; a product
   named by a closed line, a removed user and an import undone have a test each.
3. The kit: the list, the rows and the line's page as in §5; a browser step in an example app.
4. Studio's sentence and field panel; the invoicing example.

Steps 1 and 2 are one pull request.

## 10. Not in this

- A lock that holds for some roles only (record-rules.md §10 has it as a later line in the auth file).
- A condition through a reference in `when`, `required` or `where`.
- Closing by a time: a capacity's deadline does that for bookings; a week that closes on Monday is a
  timed action that sets its status.

## 11. Decided (2026-12-25)

1. The shape is A, the condition on the list.
2. A closed record that has lines is not deleted or moved to the trash, since its lines would go
   with it.
3. `validate` gets no note of its own for the time until the build: steps 1 and 2 come next.
