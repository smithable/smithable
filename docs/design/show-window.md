# Records shown from a time, until a time (design)

Status: proposed 2026-12-10 by Fable, from Johan's idea of the same day: "future publishing of
data. Like a cinema wants movies to appear on a specific datetime, or a restaurant different dishes
different days. We also need a way to preview the changes, and we need this is in the admin/crew
parts of an app, not in studio. I recommend that resources can 'enable' this which adds something
like 'from' and 'until' which can be unset as well, and when set it will only render depending on
the current time. When previewing one can choose which date and time to use." Nothing is built.
Merging this note is the go-ahead for step 1; the two choices in §9 are made.

## 1. What people get

- **A record with a time to appear and a time to go.** A cinema adds next month's film today and
  it appears on the first evening it plays. A restaurant writes Friday's dish on Monday and it is on
  the menu on Friday only. Both times are optional: only "from", only "until", both, or neither
  (then the record is shown as any record is today).
- **Nothing to run.** No status is flipped at the time and no job has to be awake. The record is
  the same before and after; only who reads it changes with the clock.
- **A look at another time.** The crew pick a date and a time in the app and see its pages as
  visitors will see them then: Friday's menu on Monday, the cinema's front page on opening night.
- **All of it in the app.** The people who keep the records set the times and look ahead where they
  work, in the published app. Studio only switches the feature on for a kind of record.

## 2. What the app has today, and why it is not enough

- A public read may be narrowed by values: `- Post: { where: { status: published } }`
  (docs/spec/v0.1.md, "public"; articles.md, "Drafts"). It knows choices and yes/no fields, not
  time, and it narrows visitors only.
- A timer may run an action when a record's date-time comes: `at: publishAt`, `run: publish`
  (docs/spec/v0.1.md, "timers"; timed-actions.md). That changes the record at a time. It needs a
  status, an action and a timer for "from", the same three again for "until", and the app running at
  that minute. It has no way to look ahead, because the future is a job that has not run yet.
- The trash hides records from every reader with two hidden columns and one condition in each read
  (trash.md §2; `packages/adapter-tanstack/src/data.ts`, the `isNull(….deletedAt)` conditions).
  That is the shape this design follows: a condition on the read, not a change of the record.

The two existing ways stay. A draft that a person publishes by hand is a status. Something that
must happen at a time (a mail, a number given, a status others filter on) is a timer. A record that
is simply on show between two times is this.

## 3. The spec

```yaml
models:
  Film:
    window: true        # each record may have a time to appear and a time to go
    fields:
      title: string!
      poster: picture
```

- `window: true` is all the spec says. The two times are not fields of the model: they are two
  hidden date-times the app keeps beside the record, as the trash keeps `deleted_at`. So no field
  name carries a meaning, nothing can be renamed out from under the rule, and a model's own
  `startsAt` or `publishedOn` keeps meaning only what its app says.
- Operation: `setWindow <Model> true|false`, reversible like `setTrash`. Turning it off while
  records have times asks first and says how many would appear at once and how many would come
  back; the times are removed with it.
- What it does, `--explain` and Changes say it in words: "A film may have a time to appear and a
  time to go. Outside them only the people who may change films see it."
- Validation refuses `window` on User; it warns when no page or section shows the model to anyone who cannot change it (the
  window would then hide nothing from anybody).

## 4. The rule

A record is **on show** at a time T when its "from" is empty or at or before T, and its "until" is
empty or after T. "Until" is the first moment it is gone. "From" after "until" is refused when
saving, with words.

Who the rule applies to is decided by one existing right, with no new role and no new setting:

- **Whoever may change the record** (the model's update rule, the owner's included) reads it at any
  time. They are the crew in Johan's words.
- **Everyone else** (visitors, an API key, a signed-in person who may read but not change it) reads
  it only while it is on show. For them a record outside its window is as a trashed one: not in
  lists, searches, counts or the calendar, not found by its address, not a title on another record,
  not offered in a picker, not in the sitemap, not given by the API or to the assistant's tools.

The right is weighed **per record**, never per model: where the update rule depends on the row (an
owner changes their own films and reads everyone's), that person reads their own films at any time
and everyone else's only while on show. So the read of a windowed model is always

    the reader's ordinary read scope  and  (may change this row  or  on show at T)

The ordinary read scope stays mandatory: the right to change a record never widens what its holder
may read. The condition sits where the read scope is decided (`data.ts`, beside `publicWhere` and
the trash's condition), so a page cannot forget it, and it only ever takes records away. T is the
server's clock, taken once per request and used for every read in it, related records included, and
compared in the database.

**Files and caching.** Pages are sent with `no-store` (`templates/server.mjs`), but that default
holds only for a response with no cache policy of its own, and the uploads kit lets an eligible
picture, its resized copies included, be cached publicly for a day (`templates/src/kit/uploads.ts`).
Every file that belongs to a record of a windowed model (the original, the preview, each width) is
therefore answered `private, no-store` and checked against the rule on each request, so a request
after "until" is refused and a crew member's look ahead cannot fill a shared cache. The promise is
about requests from then on: bytes a browser already holds cannot be taken back.

Consequences, each following from "as a trashed record" for those who may not change it:

- A record on show that points at one that is not shows a dash where its title would be; a required
  reference keeps its value.
- A person who may add bookings but not change services cannot book a service outside its window:
  it is not in the picker, and a forged id is refused as an unknown one.
- A unique value stays taken: next month's film holds its address today.
- Timers and outgoing see every record, as the app itself does. No event fires when a window opens
  or closes in this design (§8).
- The trash and the window are independent: a trashed record is gone for everybody, whatever its
  times.

## 5. In the app, for the people who keep the records

- **The form** of a windowed model ends with a group "On show": From and Until, each a date and a
  time in the app's time zone, each with Clear. Empty by default. Under them one line says what the
  two mean together: "Shown from Friday 12 December 18:00", "Shown until Sunday 22:00", "Always
  shown".
- **Lists** (the crud page, the data page) show every record to those who may change them, with a
  mark on the ones not on show: "From 12 Dec 18:00" or "Ended 7 Dec". A filter beside the others:
  On show now, Coming, Ended.
- **The record's page** outside its window carries a banner for them: "Not on show: visitors see
  this from Friday 12 December 18:00."
- **Reading pages** (the public pages, sections that list records, the articles and menu patterns,
  the calendar) show the crew what visitors see now, unless the person has chosen otherwise. A
  person who may change records of a windowed model has one switch in **their own settings** (the
  window behind the gear in the menu, beside their time zone and notifications; generated apps have no
  profile page), "Show me what is not on show", off at first and kept per person on their own row.
  With it on, the reading pages also show that person the records they may change that are
  waiting or ended, each with one **badge** ("From 12 Dec 18:00", "Ended 7 Dec") on whatever
  the record is drawn as there: its row, its card, its block. One per record is enough, so its
  pictures carry none of their own. The badge is drawn by the page from the record's two times,
  never into a file, so nobody else gets it. The look ahead (§6) is still how they see a coming day as it will be.

So there are two reads, and each page uses one. The **keeping read** (the crud page, the data page,
the record's own page, pickers in the crew's forms) is the rule of §4 as written. The **reading-page
read** is stricter: the ordinary read scope and on show at T for every record, the crew's too, where
T is now unless the person is looking at another time (§6). For a person whose switch is on, the
reading-page read is the keeping read: the choice only ever adds records the rule of §4 already
gives that person, so it is no new right, and it is read on the server from the person's own row,
never from the request.

## 6. Looking at another time

- In the app's own menu, for a person who may change at least one windowed model: **See another
  time**. A date and a time, in the app's time zone, with shortcuts for tomorrow and the weekend.
- While it is set, a bar across the top says "Showing Friday 12 December 18:00" with Change and
  **Back to now**, and every reading page is drawn with that time as T. It lasts for that browser
  tab's session and is never saved to the app.
- It is a way to read, not a way to see more. The menu entry is offered by model, but the time is
  honoured **per record**: on a reading page a record is weighed at the chosen time only when this
  person may change that record (one they could open anyway), and at the real clock otherwise. A
  person who changes their own films and reads everyone's sees their own at Friday and the others'
  as now. A visitor who sends the same request gets the real clock. Writing is not affected by it:
  a form saved while looking at Friday saves now.
- **Whose view it is.** A public page is previewed as its visitors get it: the public audience's
  read scope and field rules (`public.where`, hidden fields), narrowed further by the person's own
  rights, and then the per-record time. So a draft the crew may read but `public.where` leaves out
  stays out of the preview even inside its window, and a related record the public may not read
  stays a dash. A public article's own page follows its list: one its visitors would not get at that
  time is not found, and is not the one before or after another. A page for signed-in people only is the person's own view at the chosen time, and
  the bar says so ("as you see it"); choosing another audience to look as is not in this design.
- It moves the windows only. Dashboards' "today", a list of what is due, timers and mail keep the
  real clock, and the bar says so in a line: "Only what is on show changes."
- Studio's preview is the app, so the same control is there for the owner; Studio adds nothing of
  its own.

## 7. Architecture §2.4

| Question | Answer |
| --- | --- |
| Common across applications? | Cinema programmes, menus, offers and campaigns, opening notices, event listings, job adverts, course terms: anything a business prepares before it is public and wants gone afterwards. |
| Deterministic? | Two date-times and one comparison with the clock. No model call anywhere. |
| Reduces AI use or ambiguity? | Today "show this from Friday" is a status, an action and a timer per direction, or custom code in every read; each is a place to forget one reader. One key says it for all of them. |
| Technology-neutral? | The spec says `window: true`. Columns, SQL and the session's time are the adapter's. |
| Better than free text plus custom code? | Custom code cannot reach the access layer's read scope, so it would filter pages and leave the API, search and reference titles open. |

## 8. Not in this design

- **Repeating windows** ("every Friday"): a dish that returns weekly is a record per day for now;
  the recurrence design (recurring-records-and-mapped-import.md) may later make those records, each
  with its window.
- **An event when a window opens or closes** (mail "now showing"): a timer on a model field does
  that today; a timer on the window's own times can follow when an app asks for it.
- **A window per field or per page**, and different windows for different audiences.
- **Looking back**: the look at another time shows today's records at that time, not what the data
  was then. Changes in Studio and the activity log answer that.

## 9. Choices made (Johan, 2026-12-10)

1. **The word in the spec** is `window: true`. The app's own words ("On show", "From", "Until")
   live in the content file. Step 3 ships them as the kit's own words in the app's language
   (English and Swedish, like the trash's); the content-file words a maker can change follow as
   T3088.
2. **What the crew see on reading pages** is each person's own choice, in their own settings, and
   what is not on show carries one badge per record, on its row, card or block (§5).

## 10. Delivery and acceptance

1. **Core:** the key, its reading and IR, `setWindow` with its inverse and its question when turned
   off, validation, the words for What it does and `--explain`, the spec reference. Tests: on, off,
   undo, the refusals, the warning.
2. **The generated app, reading:** the two columns and their migration, the condition in the read
   scope for those who may not change the record, every reader the trash already covers (lists,
   record by address, search, counts and dashboards, calendar, reference titles, pickers, sitemap,
   API, tools), the per-record weighing where the update rule depends on the row, one time per
   request, and `private, no-store` for a windowed model's files. Tests per reader with a record
   before, inside and after its window, for a visitor, a reader and a person who may change it; one
   model where a person changes their own records and reads everyone's; a file asked for again after
   "until" refused, original and each width, with no public cache header; a forged id; "from" after
   "until" refused. This step
   changes generated apps' access rules and migrations, so it is reviewed before merge and runs the
   local gate.
3. **The generated app, keeping:** the form's group, the list's mark and filter, the banner, the
   time zone, the choice in the person's settings and the badge on reading pages. Tests: set, clear,
   each line of words, the filter; with the choice off a person who may change films sees the
   front page as a visitor does; with it on they see a waiting and an ended film there, each with
   one badge on its card or row, and still not a record they may not change; a
   visitor and a reader never get the choice or a badge.
4. **Looking at another time:** the control, the bar, the time honoured only for records the person
   may change, never for a visitor, never for a write. Tests: a visitor sending the time gets now;
   a person who may change films but not offers sees films at Friday and offers at now; within one
   model, their own film at Friday and another's at now; on a public page a private draft inside its
   window stays out and an unreadable related record stays a dash; a file fetched while looking
   ahead carries no public cache header.
5. **Studio and words:** the switch on a model's settings, Smith's and Ask's phrases ("show films
   from a date", "let dishes have a day"), and the model in the internal best-of app.

Steps 1 and 2 are tasks when this note is merged; 3 to 5 follow as each lands.
