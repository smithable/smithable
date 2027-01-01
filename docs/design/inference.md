# What the engine infers, and how

Status: decided 2026-10-21 (Johan: no assumptions about field or role names in the code; what the spec leaves out is read from its shape, as an implicit setting, and everything stays explicitly configurable). Step 1 (the record's title) built; the others follow in the same series.

## 1. The rule

The engine fills what a spec leaves out, so a first app needs few words. Three things hold for every such default:

1. **It is read from the spec's shape only**: the fields' types, their order, their rules, the roles' grants. Never from what a field or a role is called. A field named `title` is a short text like any other; one named `price` is a money field like any other.
2. **It has an explicit key.** Whatever the rule settles, the spec can say outright, and the explicit word wins. The key is one a person would write without knowing the rule exists.
3. **It is shown.** `smithable validate --explain` says what each rule settled and whether it was written or read; the plain-language summary says what was written.

A default is **written out** by `smithable upgrade` where a later change of the spec would move data or access: an index, a counter, a scope, a grant. Where the default only shows something (a title, a column), it stays a rule, and the upgrade writes it only when a rule's change would pick another field than before, so an app keeps what it had. A changed rule is written out once, for an app from before the change; one made since has today's rule.

## 2. The rules, one by one

| What | Explicit key | By rule (shape only) | Shown by | Frozen by upgrade |
|---|---|---|---|---|
| A record's title | `Model.namedBy: field` (`setNamedBy`) | the first stored short text field, else the first stored long text, else the number | `--explain`; the summary when written ("A customer is known by its company") | where the rule before 2026-10-21 (a short text called like a name or title) picked another field |
| Where a value is unique | `unique: owner \| app`; `unique: [{ fields, scope }]` (`setFieldRules --unique`, `setUnique`) | `true`: per owner when the model's records are read by their owners only, else in the whole app | `--explain` | always (an index moves) |
| Who runs a standard action | a role's `actions` grant (`grant <role> actions <name>`) | the roles that write the model, and the record's owner | `--explain` ("run by …") | `actions: all` becomes the list where `all` would widen, in an app from before 2026-10-21, or one that does not tell |
| What a conversation reads | `Model.thread: { body, author, side }` (`setThread`) | the first long text; the first field that refers to a person, else the first email; the first two-valued choice | `--explain`, the summary, the `thread-ambiguous` warning | no (presentation) |
| An articles page's parts | the long form `articles: { model, title, body, picture, date, address, summary, author }` | The model's title field, the one markdown field, and a field of the matching kind for each optional part. `none` leaves an optional part out. | `--explain`. The error names the long form when a part is missing or found twice. | Through `namedBy` where the old title rule picked another field |
| An order page's price, quantity, availability, wanted time, group and asked fields | `order: { from, price, quantity, available, wanted, group, ask }` | The one money field of `from`, the one whole number of the lines, the one yes/no field of `from`, and the first choice field of `from`. With hours or a lead, the wanted time uses the one date-time field asked for. `none` leaves quantity, availability, wanted time or group out. | `--explain` names the five resolved fields. Ambiguity names the key to set. | No |
| A calendar's date and block title | `calendar: { model, starts, ends, duration, title }` | One date or date-time field for the start. The model's name, its first required single reference, or its record number for the title. | `--explain` names the start and the block title. The error names the long form when the date is ambiguous. | No |
| Who may import | `import` on a list page | Roles that may add a record and see everyone's records in the list | `--explain` | No |
| Whether a deadline closes a move | `closesChanges` in `occupies` or `capacity` | The deadline closes cancellation. Moving stays possible unless the setting or a lock closes it. | `--explain` | No |
| The first hero button | `button` | Another section's page link or the first non-landing page in the menu. A public hero can use its own form if visitors cannot open the target. | `--explain` | No |
| A page's frame | `frame` in the UX file | Landing pages and public articles get the site frame. Onboarding has its own. Other pages get the workspace frame unless configured. | `--explain` | No |
| The site's menu | `siteNavigation` | The public pages listed side by side | `--explain` | No |
| A list card's cover | `cover` in the UX file | The first picture field | `--explain` | No |
| Pictures on a record's read-only view | `record.pictures` in the UX file sets the layout | The first picture field supplies the images. | `--explain` | No |
| The day for a week's cards | `by` in the section's look | The first date field | `--explain` | No |
| The list page in a stage | `stage` in the section's look | The first list page in the navigation | `--explain` | No |
| A record's summary | `summary` in the record's look | The first choice with tones, the first money field and the dates for any unnamed slots | `--explain` | No |
| A list's columns | `table.columns` in the UX file | Up to five fields, prioritizing the title, pictures and required fields. The order within each group comes from the model. | `--explain` | No |
| A list's order | `sort` in the UX file | Newest first | `--explain` | No |
| Who may make an account | `signIn.selfSignUp` in the auth file | Open to people who can sign in. Configured email domains restrict sign-in. | `--explain` | No |
| Who may change a person's name | `signIn.changeOwnName` in the auth file | People change their own, and administrators anyone's. | `--explain` | No |
| The fields carried by an outgoing entry | `show` on the entry, or `columns` for a named view where applicable | The record fields allowed to leave the app when the entry supplies no selection. A subject-only entry carries no record fields. | `--explain` | No |
| The text on a list's cards | `table.text: field \| false` in the ux file (`setCardText`) | the first required long text that is not the title | `--explain` | where the rule before 2026-12-26 (a field called description or summary) picked another field |
| A page's menu icon | `icon` in the UX file | An icon for the page's kind or a suggestion based on its model's name. Unmatched names get the list icon. | The menu | No |
| A landing record card's badge, amount, text and picture, and an order card's text and picture | `line` for a landing card's second line, `figure` for its ledger figure, `order.price` and `order.group` for an order page | A landing card takes the first choice, money, text and picture by type, with the layout's rules for hiding or using a number instead. An order card takes the first stored long text and picture. | `--explain` | No |
| App and page themes | `theme` in the UX file | The app uses the platform theme when none is selected. Pages inherit the app's settings, with their own theme keys and preset defaults where applicable. | `--explain` gives the preset, fonts, density, motion and modes with their sources. | No |
| Sample values for a first app | a `samples/<Model>.csv` file | by the field's type; the field's name only shapes the sample text (a presentation choice, nothing the app does depends on it) | the generated samples | no |

Add a row when a new default is introduced. The reserved names `admin`, `owner`, `id` and `createdAt` and declared types such as `email` and `money` are explicit contracts.

## 3. Why `namedBy`, not `title`

A model's `title` is already a text in `smithable.content.yml` (how the kind of record is called on its pages), and the content file holds every visible word. `namedBy` says what the key does, the way `ownedBy` does: which field names a record.

## 4. Writing it all out

`smithable validate --write` records the resolved `namedBy`, unique scopes, conversation `thread` bindings, articles and calendar fields, and an order page's `price`, `quantity`, `available`, `wanted` and `group` in `smithable.yml`. It keeps existing settings and writes nothing on a second run. It lists the choices that still follow rules, including defaults in the auth and UX files. Use `--explain` to see the resolved settings without writing them.

## 5. Steps

1. **The title** (built): `namedBy` on the model, `setNamedBy`, `titleField` by shape, `writeNamedBy` in `smithable upgrade`, `--explain` saying written or by rule, the summary sentence, this note.
2. **Articles and the author** (built): the short form's parts by shape; `author` in the long form; the old name matches are gone.
3. **The order page** (built): `price`, `quantity` and `available` by shape and by key; `ask` takes any own value; the old name matches (price, quantity, status, available) are gone.
4. Studio: the model's form offers `namedBy` and `thread` (A 128 with the unique forms).
5. **Writing it all out** (built): `validate --write`, §4.
