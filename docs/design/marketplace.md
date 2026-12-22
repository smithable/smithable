# Marketplaces: several pictures, filters, favourites, contact the owner, the catalogue as the start page (design)

Status: proposed 2026-10-02 by Fable, from Johan's test ("a site where users sell things") and a look at blocket.se. Johan's own build reached a list with search and cards; what stopped it were bugs, now with Opus, and five missing constructs, which this document adds. Each passes ARCHITECTURE §2.4 (common on every catalogue and marketplace; deterministic; it replaces code a model would otherwise write by hand; technology-neutral; better than free text plus custom code because the list, the form and the access rules all have to agree). Merging this document is the go-ahead.

## 1. What exists

An `Item` with a `picture`, a `description`, a `price` (money), a `category` (choice) and a `place`; `owner` on every record; a crud page with `search: [title, description]` and `view: cards`; a landing page with a records section showing the newest items; a contact section for the site; themes with the brand colour. Missing: more than one picture, filtering and sorting by the visitor, a way to keep what one likes, a way to reach the seller, and a catalogue that is the front page.

## 2. The constructs

### 2.1 `pictures`: several pictures on a record

```yaml
models:
  Item:
    fields:
      photos: pictures          # up to 10; the first is the cover
```

- A field type beside `picture`, stored and served the same way (`/files/<model>/<id>/<field>/<n>`, through the model's data function, so the pictures are as private as the record). The form shows the pictures as a strip: add (several at once), remove, drag to reorder; the browser scales and encodes each as today. At most 10 (`pictures(4)` for fewer); the first is the cover.
- Cards and tables show the cover; the record page shows the strip, each opening large (the gallery's viewer, reused). Articles' `picture` stays for one.
- Like `picture`: never `unique`, no default, not in formulas, searches, dashboards or calendars. Sample data takes one to three of the starter's sample pictures.
- Operation: `addField Item photos pictures`; `changeField` between `picture` and `pictures` keeps the existing picture as the first.

### 2.2 `filters` and `sortable` on a list

```yaml
pages:
  catalogue:
    crud: Item
    search: [title, description]
    filters: [category, place, price, condition]    # chips, a select, a range, a toggle
    sortable: [price, createdAt]                    # "Sort by" with both directions
```

- `filters` names fields of the page's model. Each kind gets its control: a choice or a reference becomes chips (a select when there are more than eight values); a number, money or date field becomes a range with "from" and "to"; a yes/no field a toggle. The controls sit above the list beside the search box, collapse into a "Filters" button on phones, and show the active ones as removable chips.
- The state lives in the address (`?category=furniture&price=100..500&sort=-price`), so a filtered view can be linked and reloaded; the list's server function applies filters, search and sort together, within the viewer's read scope, in one query. Typing never remounts the list (the search-box fix).
- `sortable` names the fields the visitor may sort by; the ux file's `table.sort` stays the default order. Both keys are allowed on crud pages and on a landing page's records section (§2.5).
- Validation: a filter field must exist and be filterable (not a picture, not a long text); a reference filter needs the referenced model readable by the page's viewers.

### 2.3 Favourites

```yaml
pages:
  catalogue:
    crud: Item
    favorites: true            # a heart on each card and record; a "Saved" view
```

- A signed-in viewer can mark a record and see "Saved" as a view of the same list (`?view=saved`); a visitor who clicks the heart is asked to sign in. The mark is the viewer's own: no counts, no "most liked", nothing shown to others.
- Generated: a table `<model>_favourite (user_id, record_id, created_at)` with a unique pair, a server function `toggleFavourite`, the heart in `ModelTable`, cards and the record page, and an access test (a viewer can mark only records they may read; a removed record's marks go with it). Favourites follow the record into the one-file export and PITR like any table.
- Also allowed as a dedicated page: `pages: saved: { crud: Item, favorites: only }` lists the viewer's marks.

### 2.4 Contact the owner

```yaml
pages:
  catalogue:
    crud: Item
    contact: owner              # or a User field of the model, e.g. contact: seller
```

- The record page gets a "Contact the seller" block: the sender's name and email (filled in and locked when signed in), a message, a button. Sending mails the record's owner through the app's mail (the kit's `sendMail`; the service's relay when hosted) with the record's title and link in the subject, the sender's address as reply-to, and the app's name as the sender; nothing is stored unless `contact: { to: owner, keep: Message }` names a model to keep a copy in (then the model's `create` rule decides who may write it). The sender gets "Your message is sent" and nothing else; the owner's address is never shown.
- Who may send follows the page: public pages let visitors send; others, signed-in viewers. Limited like other writes (the existing per-address limits), and, unless a full copy is kept (below), refused when the owner is gone or has no email.
- Differs from a landing page's `contact: { form: Message }`, which is a message to the site stored as a record; this one goes to the record's owner.

**When the mail cannot go (2026-12-22, T4652).** The kept copy is made first, in its own committed write, and the mail is sent after it (`src/kit/contact.server.ts`). A mail that is refused or not answered never undoes the copy: the sender gets the same thanks, the log has the mail server's codes (never its words, the sender's address or the message), and Activity has "mail not sent" on the kept record. A kept message's mail goes through the outbox, with its tries for a day and Send again (T4667: every app where a page's contact has both `to` and `keep` has one, also without `outgoing` in its spec; with `keep` alone the block mails nobody and needs none; an existing app gets its two tables by one additive migration). The host's health check starts the outbox, so a mail queued before a restart goes out without a visitor. Once the mail has gone, its text and the sender's address leave the outbox: the kept record is the only copy. Its row is marked `:contact`, a name no `outgoing` entry can have, so an entry called `contact` keeps its mail like any other; a row an older version queued as `contact` can be either, so nothing of it is taken away. A record nobody can be mailed about (no owner, or one without an address) keeps the message all the same, and Activity has "mail not sent" with `NO_ADDRESS`; without `keep`, or with a kept model that has no field for the sender's name, address or message, it is refused, since that would be lost. The mail lists the kept model's other fields the sender filled in, each with its label, and links to the kept record's own page, or to the record written about where the kept model has no page. A message kept nowhere is never put in the outbox, which would keep it: when its mail fails the sender is asked, in one sentence, to try again later. The outbox too keeps, logs and shows only the codes for this mail; other outgoing mails keep the server's words, for the administrator. Each form makes an id for its submission, so a second press or one more try after a lost answer is one record and one mail, while two people who write the same words are two. The app knows an id for ten minutes and in memory: after a restart, a try whose first answer was lost can be kept and mailed twice.

**A kept copy that names the record (2026-11-21).** A request about a record (an estimate asked from a builder's past project, a question about an item) is worth keeping with the record it came from. So the kept model may have exactly one reference to the page's own model:

```yaml
models:
  Enquiry:
    fields: { project: Project, name: string!, email: email!, phone: phone, message: text! }
pages:
  projects:
    crud: Project
    contact: { to: owner, keep: Enquiry }
```

- The server fills `project` from the route's record, after reading it as the sender (`get(viewer, id)`): a record the sender may not read on that page, hidden, in the trash or in another scope, is refused like one that is not there. The reference is left out of what the request may carry, so a planted id is dropped, and it is set last, after the form's values.
- No copying of the record's own references into the kept model: the link already gives them (`enquiry.project.service`), and choosing which of two references to copy would be a guess. Any other reference stays refused, as before, and so do two references to the page's model.
- The block's form asks the kept model's other plain fields (not `by: app`) by the landing contact form's code, with name, email and message as before; a kept model that asks more than a message must still have those three.
- Its texts are content: `pages.<page>.contact { title, text, button, thanks }`, the kit's words where unsaid.
- The kept model stays under `public.create` for visitors, with the block's limits unchanged. Its generic create is unchanged too: a reference written there must already name a record the writer may read (its reference check), so the block adds no new way to reach a hidden record.
- `smithable validate --explain` says which reference the block fills.

### 2.5 The catalogue as the start page; a searchable records section

- A crud page may take `route: /`. The app then starts on the list, in the site frame, with the landing page optional. Validation refuses two pages at `/`.
- A landing page's records section may take `search: true`, `filters` and `limit`: the section shows a search box (and the filters' chips) that lead to the model's crud page with the same address state, so a front page can be a catalogue's door without duplicating the list.

## 3. Looks

- A marketplace card: cover picture 3:2, title, price in bold, place and time in the muted tone, the favourite heart in the corner, a badge for one choice field (`condition`). `view: cards` with `density: compact` fits four across on wide screens.
- The filter bar and sort control follow the theme; on phones the filters open in a sheet.
- The record page: the picture strip, then title, price, place and time, the description, the contact block, and the seller's other items (the owner's records the viewer may read, `limit: 4`).

## 4. The starter

A fifth starter, **marketplace** ("Torget"): `Item` with `photos: pictures`, `title`, `description`, `price`, `category`, `condition`, `place`; `seller` is the owner; pages `catalog` (`route: /`, search, filters, sortable, favourites, `contact: owner`), `myItems` (the viewer's own), `saved`; sign-in with Google and invitations off, self sign-up on; sample data with pictures. `test-apps` covers: filter by category and price in the address, sort by price, mark and unmark a favourite, send a contact message to the outbox, a visitor refused the heart.

## 5. Steps

1. **Core:** the `pictures` field type, the `filters`, `sortable`, `favorites` and `contact` page keys and the records section's `search`/`filters`, with checks, phrases ("let people filter items by category", "add favourites", "let visitors contact the seller"), index words and summaries; `route: /` on crud pages. Fable.
2. **Adapter:** the pictures strip and viewer, the filter bar and sort control in `ModelTable` and the list route's query, the favourite table and heart, the contact block and its server function, the records section's search. Opus, one pull request per construct, in the order 2.1, 2.2, 2.4, 2.3, 2.5.
3. **The starter and docs:** the marketplace starter, spec reference (fields, crud page keys, landing records section), ARCHITECTURE §10.4 and the kit list, ROADMAP. Opus.

Apps without these keys stay byte-identical.

## 6. Out of scope

Messaging between users (a mail to the owner is enough for a start), payments, paid placement, seller ratings, a map and distance (a location field and a tile provider are a design of their own), saved searches and notifications.
