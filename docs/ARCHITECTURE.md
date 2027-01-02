# Smithable — Architecture

This document records architectural decisions. When a decision changes, update it here. [VISION.md](VISION.md) explains *why*; [ROADMAP.md](ROADMAP.md) explains *when*.

## 1. Layers

```text
 smithable.yml            WHAT the app does and WHY (structured DSL + scoped free text)
 smithable.auth.yml       WHO the users are: sign-in methods, roles
 smithable.ux.yml         HOW it looks and feels: layout, density, ordering, theme
 smithable.content.yml    WHAT visitors read: labels, page texts, landing copy
 smithable.context.yml    HOW to implement it (stack, conventions, implementation guidance)
 smithable.kept.yml       WHAT THE OWNER EXPECTS (rules to keep checked)
        │
        ▼  parse + validate (straight from YAML; defaults applied, references resolved)
 Smithable IR             technology-independent
        │
        ▼  adapter (v1: TanStack)
 Application code         ordinary web app + backend, no dependency on Smithable
        │
 .smithable/              Smithable's records: file hashes, operation log (committed); caches (disposable)
```

Every change, whether it comes from the CLI, Studio, AI or a plugin, goes through one **semantic operation layer** that mutates the manifest files (`smithable.yml` and its companions). Code is then regenerated from them. Nothing writes application code directly except (a) the compiler, into files it owns, and (b) humans or AI, into custom files (see §6).

**The engine runs anywhere.** The parser, validator, IR, operations, generator and index work on an in-memory set of files and never touch the disk, network or processes directly. Hosts supply that I/O: the CLI in Node (disk, Git, processes), Studio's server with it, on a person's machine and in a hosted workspace alike (§10.2); and the Studio page, where the engine writes the summary and checks a text as it is typed. The same engine therefore powers the CLI, the local Studio and the hosted Builder. Engine packages must not import Node built-ins, and lint enforces this.

**What a host supplies and carries out.** There is no one host interface, and none is made while one host writes projects (the CLI, which Studio runs too). In its place are six shapes:

| Shape | Where | What the host does |
| --- | --- | --- |
| `ProjectFiles` | `core/src/apply.ts` | Supplies the project to an operation: the files' texts, and what only it can find out (the loaded plugins, the parsed themes and their paths, which files hold written code, the newest version without errors). |
| `OperationResult` | `core/src/apply.ts` | Carries out the answer: asks first when it is `destructive`, writes `files` and `added`, deletes `removed`, follows `effects`, and fills in `verification`. |
| `Effect` | `core/src/operation.ts` | Follows each kind that concerns more than the files core gives back: the samples, the migration, written code, a rule's baseline. Only a host can carry out `import-records` and `place-pictures`, and only it can make the check that `ai-badge-off` asks for. |
| `GenerateOptions` | `adapter-tanstack/src/shared.ts` | Supplies the generator with the parsed companions, themes, samples and plugins, and what is in the project's folder; writes the files it returns by their zone (§6.4). |
| `IndexInput` | `index/src/project-index.ts` | Supplies the index with the custom files, the rules' baselines and the last test results. |
| `CardInput`, `CardProject` | `core/src/card.ts` | Supplies the app card with the spec files' texts, and with what Git and the disk know. |

What a host leaves out is not noticed: a part that is not supplied reads as one the project does not have, and an effect that is not followed is lost. So a host supplies every part the project has. A caller that applies operations to a draft and reads only the texts has to know that the effects it drops need nothing there. For the host that writes, the compiler sees to it: `followLast` in `packages/cli/src/op-apply.ts` names every kind of effect, and a new kind does not compile until it is followed there or listed as needing nothing.

## 2. The manifest: `smithable.yml`

### 2.1 Content

The manifest describes application functionality in technology-neutral terms. It never contains React, Drizzle, Tailwind, file paths, CSS or visible copy.

v0.1 covers: `app`, `models` (fields, relations, formulas), `actions`, `queries`, `timers` (what the app does on a clock; [design/timed-actions.md](design/timed-actions.md)), `payments` ([design/payments.md](design/payments.md)), `outgoing` (who is told when something happens to a record: by mail, browser push or text message, or a signed call to another service; [design/notifications.md](design/notifications.md), [design/integrations.md §4](design/integrations.md)), `incoming` (an address another service calls, one record per call, or a mail that becomes a record; with `reply`, a mail of one of its records' threads becomes a record under it, found by its headers in the kit's `mail_threads` table or by the `[app #id]` tag in its subject, and every mail the app sends about such a record carries the tag and the thread's headers; [design/integrations.md §3](design/integrations.md), [design/mail-threads.md](design/mail-threads.md)), `pages`, `navigation` and `siteNavigation`. What other programs may reach is offered in `smithable.auth.yml` (`api`, §3.1). Roles, what each may do, and everything public are defined in `smithable.auth.yml`; `smithable.yml` names no role. Presentation lives in `smithable.ux.yml` and visible text in `smithable.content.yml` (§3).

### 2.2 Style: neat by default, explicit when needed

Each construct has a **short form** for the common case and a **long form** when more detail is needed. Operations write the shortest form that preserves meaning. The example below shows the style; the exact grammar is in [spec/v0.1.md](spec/v0.1.md). A test reads this file and the four companion files shown in section 3 as they stand (`architecture-examples.test.ts`).

```yaml
smithable: 0.1

app:
  name: CRM
  description: Lightweight CRM for a small B2B sales team.
  currency: EUR

models:
  Customer:
    description: A company we have a commercial relationship with.
    fields:
      name: string!                        # "!" = required
      email: email unique
      phone: phone
      segment: smb | enterprise | government   # one of; the first value is the default
      creditLimit:                         # long form
        type: money
        min: 0
        description: Maximum outstanding balance before orders are held.
      orders: Order[]                      # has many (inverse of Order.customer)

  Order:
    fields:
      number: string! unique
      customer: Customer!                  # belongs to
      shippingMethod: standard | express
      total: money!
      shippingCost:
        type: money
        formula: IF(AND(shippingMethod = "standard", total > 100), 0, IF(shippingMethod = "express", 15, 5))
        examples:
          - input: { total: 150, shippingMethod: standard }
            expected: 0
          - input: { total: 150, shippingMethod: express }
            expected: 15
      placedAt: datetime

actions:
  mergeCustomers:
    custom: true                           # implemented in a user-owned file
    input: { keep: Customer, duplicate: Customer }   # who may run it is said in smithable.auth.yml
    intent: Merge a duplicate customer record into the one we keep.
    rules:
      - All orders of the duplicate move to the kept customer.
      - Empty fields on the kept customer are filled from the duplicate.
      - The duplicate is deleted afterwards.

pages:
  customers:
    intent: Find a customer quickly and keep their details current.
    crud: Customer                         # standard list + detail + form
    search: [name, email]
  dashboard:
    intent: Give salespeople a rapid overview of customers requiring attention today.
    dashboard:
      customers: { count: Customer }
      ordered: { sum: Order.total }

navigation: [dashboard, customers]

timers:                                    # what the app does on a clock
  orderWaiting:
    on: Order
    at: 14 days after placedAt

outgoing:                                  # who is told, and how
  chase: { when: orderWaiting, to: mail, recipient: customer.email }
```

### 2.3 Semantic free text

Free text is an escape hatch, not a notes dump. There is a fixed vocabulary, and it can be attached to any concept:

| Field | Meaning |
|---|---|
| `description` | What the concept *is* |
| `intent` | The outcome or experience it should achieve |
| `rules` | Domain constraints not (yet) expressible in the DSL |
| `examples` | Machine-readable input/expected pairs. They are used as tests, AI context and documentation |

Rules:

- **Scope it.** Attach text to the model, field, action or page that owns it, never to a global blob. This keeps AI context small.
- **Text is not implementation state.** An `intent` does not imply that code exists; the index tracks that.
- **Examples are executable.** Wherever an example has `input`/`expected`, the compiler generates a test.

#### Rule status

A rule does nothing by itself: writing "a session never has more bookings than its capacity" does not make it true. Because non-developers would reasonably assume it does, Smithable tracks and shows the status of every rule:

| Status | Meaning |
|---|---|
| **Enforced** | A structured feature or generated code guarantees it. Typically the rule was promoted into the DSL and removed as text |
| **Implemented and tested** | Custom code implements it, and a passing test covers it |
| **Implemented, untested** | Custom code claims to implement it, but no test covers it |
| **Not implemented** | Nothing implements it yet |
| **Changed** | The rule text was edited after it was implemented. The implementation needs review |

How the status is computed deterministically, without AI:

- A rule starts as a plain string. When something implements it, the operation gives it a stable ID, converting it to the long form: `- { id: capacity, rule: A session never has more confirmed bookings than its capacity. }`. The full ID is qualified by its owner, for example `Booking.capacity`.
- Custom code marks what it implements with a comment (`// implements rule Booking.capacity`), and tests name the rule they cover (`test("rule Booking.capacity: rejects booking a full session", …)`).
- The index (§7) links rule IDs to implementing code and covering tests, and stores a hash of the rule text at implementation time. That hash is what detects **Changed**.
- Passing or failing is taken from the last test run.

`smithable inspect` shows each rule with its status, and so do Studio's Behavior settings, under the rule's text.

### 2.4 Growing the DSL

Add a structured construct only if all of the following are true:

1. it is common across many applications,
2. it can be implemented deterministically,
3. formalizing it reduces AI use or ambiguity,
4. it stays technology-neutral,
5. it is materially better than scoped free text plus custom code.

Otherwise leave it as free text plus custom code. Review recurring `rules` periodically; the ones that keep appearing are candidates for promotion into the DSL.

#### Opening for orders

An order page can name a staff model in `opening`. Its timed decisions take
precedence over optional weekly hours. A message without a decision leaves
the hours alone. The menu and the transaction that creates an order use the
same rule. See [Opening and closing for orders](design/order-opening.md)
for the five questions and how overlapping decisions are resolved.

#### Blank fields in formulas

`ISBLANK` is a formula function. It tests a field before formula evaluation coerces an
empty value to zero, empty text or false. It also recognizes an expression that yields no value.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Unset due dates, optional quantities and fields awaiting an answer appear in many apps. |
| Deterministic? | The result follows from the field's value or the result of its expression. |
| Reduces AI use or ambiguity? | Formulas can distinguish missing from zero and false with one predicate. |
| Technology-neutral? | The function describes a value, independent of how the app stores or shows it. |
| Better than free text and custom code? | A checked formula can guard an overdue calculation and follows field renames. |

#### A link to a section and a filled button in the public header

`siteNavigation` takes `{ page, section }` beside a page's name, and `button`, one such target
that the public site's header shows as its one filled button.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Public sites often have one page whose menu leads to its parts, and one button for what a visitor came to do. |
| Deterministic? | The target is checked against the page's sections, and the link is its address with the section's anchor. |
| Reduces AI use or ambiguity? | A named target replaces a written address, follows a page that is renamed, and goes with a page or a section that is removed. |
| Technology-neutral? | It names a page, a section and which link stands out, never an element or a color. |
| Better than free text and custom code? | The header is generated: custom code would have to replace all of it for one link. |

#### Display of a number field

An `int` or `decimal` field can say `numberFormat: plain`, `percent`, or an exact decimal
place count. The adapter formats the value for reading in tables and record views. The browser's
regional language preference supplies the marks. The page carries the locale chosen for server
rendering into hydration. Fields without a format use the existing app convention.

| Growth question | Concrete reason |
|---|---|
| Common? | Years, completion rates and numbers that need consistent precision occur across apps. |
| Deterministic? | The field setting and the reader's locale determine the display. Without a region use the existing English convention, `en-US`. |
| Less AI or ambiguity? | A single option distinguishes a year from a quantity and a percentage from a fraction. |
| Technology-neutral? | The field describes grouping, a percent sign or precision. The adapter chooses how to render it. |
| Better than text and custom code? | The value stays numeric for storage, ordering and formulas. One operation controls its display across views. |

#### A button to a part of a page

A landing section's `button` (and a hero's `secondButton`) takes a page's name or
`{ page, section }`. The adapter gives the section an id and the link its hash; the generated
router moves the keyboard there.

| Growth question | Concrete reason |
|---|---|
| Common? | A landing page's button to its own contact form or price list is on most public sites. |
| Deterministic? | A page and a section the spec already names, checked at validation. |
| Less AI or ambiguity? | Without it the request becomes custom code, or a button that only opens the page. |
| Technology-neutral? | It names a page and a section, no address or anchor. |
| Better than text and custom code? | The compiler follows renames and removals, and never leaves a dead target. |

#### The firm's details, once

`business` in the content file (name, address, phone, email, hours; docs/spec/v0.1.md) is read by
contact sections, a footer's line and a privacy page's operator where they say none of their own.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Every public site of a firm shows them, most in three or more places: the contact sections, the footer and the privacy page. |
| Deterministic? | One fallback by the section's kind, worked out before generation; a section's own text wins. No model is asked. |
| Reduces AI use or ambiguity? | A new number is one operation, where it was one per place, found by searching the texts and sometimes missed. |
| Technology-neutral? | Five plain texts. |
| Better than free text plus custom code? | The copies drift apart: a privacy page with an old address is wrong, not only untidy. |

#### What is to come, in a records section

A records section takes `layout: dates`: cards led by their day, the soonest first, and only the
records still to come (docs/spec/v0.1.md).

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Classes, events, a truck's stops and planned maintenance all stand on a public page by their next dates. |
| Deterministic? | One condition and one order on a date chosen by type or named by `by`; the time zone is the app's. No model is asked. |
| Reduces AI use or ambiguity? | A section's `where` takes no date, so "the coming classes" was custom code. |
| Technology-neutral? | One word for a look. |
| Better than free text plus custom code? | It follows a renamed field, is checked, and reads through the same access as every other records section. |

#### What stands beside a text, a question and a closing call

Three looks of a landing page's sections (`smithable.ux.yml`, docs/spec/v0.1.md): a text section
takes `heading: aside`, as records and an FAQ do; an FAQ takes `layout: rows`, each answer beside
its question, and a list of four `columns`; a call to action takes `layout: picture` or `contact`.
The rule between an FAQ's columns belongs to those looks and is no choice of its own. A page that
names none is generated as before.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | A public page of almost any business has a text, its common questions and a closing call; these are the usual ways to lay them out on a wide screen. |
| Deterministic? | One named value per section picks one arrangement. The picture is the section's own and the contact details are the site's. No model is asked. |
| Reduces AI use or ambiguity? | "Put the address beside the button" and "answers next to the questions" are one operation each; they were custom sections, or the address typed again into the text. |
| Technology-neutral? | Words for what stands where: no sizes, no CSS. |
| Better than free text plus custom code? | The same words, order and heading levels in every look, one column on a phone, text checked for contrast, and an address changed in one place. |

#### When, on a records section's cards

A records section's `line` (`smithable.ux.yml`), one field under each card's title, may be a date or
a date-time, or two of them as a start and an end: `line: [startsAt, endsAt]`. A page that names
none is generated as before; no date is shown by default, since a required one may be only the
app's own bookkeeping.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Planned maintenance, events, courses, offers and bookings all have a start and an end that a public card must say. |
| Deterministic? | One or two named fields of the section's model, checked by type; one formatter, in the app's time zone. |
| Reduces AI use or ambiguity? | Without it the times are typed again into a description, or the section becomes custom code. |
| Technology-neutral? | It names fields, no format or component. |
| Better than free text plus custom code? | The line follows a renamed or removed field, and the card keeps the section's layouts. |

#### A few short values, on that same line

The line may also be two or three short fields side by side, `line: [price, place]`: each written as
it is alone, an amount in the app's currency included, with a mark between. One the viewer may not
read, or that a record has not got, goes with its mark. What stands on the line is not said again on
the card. No new key: two dates of one type stay a start and an end.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Price and place, service, place and year, size and price: lists of homes, jobs, goods and events say them in one breath. |
| Deterministic? | Two or three named fields of the section's model, checked by type; each one's own formatter. |
| Reduces AI use or ambiguity? | Without it the values are typed into a text field a second time, and grow old there. |
| Technology-neutral? | It names fields, no format, mark or component. |
| Better than free text plus custom code? | The line follows renamed and removed fields, and keeps the viewer's access field by field. |

#### A picture and an order of its own, on a records section

A records section takes a picture (`image` in `smithable.content.yml`), and two looks: `image`
(`right`, `left` or `behind`), where that picture stands, and `sort`, a stored field its records are
ordered by. An app that uses neither is generated byte for byte as before: the kit's code for the
picture is cut out of it, as the inverse header's is.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | A price list beside a photograph of the place, dishes over a picture of the kitchen, the newest projects first on the front page while their list goes by name. |
| Deterministic? | Three named places and one named field, checked against the model; one query, no model asked. |
| Reduces AI use or ambiguity? | The list had to be a section of custom code to stand beside a picture, or the list page's order had to change for the front page's sake. |
| Technology-neutral? | It names a side and a field, no CSS and no component. |
| Better than free text plus custom code? | The records keep their renderer, their links and their access rule, and the order follows a renamed field. |

`sort` takes no reference and no file. They are the values a visitor may be kept from on a record
they do read, and an order by one would tell of it.

#### "Built with Smithable" in the footer

`builtWith: true` (`smithable.ux.yml`) puts one line in the public site's footer, a plain link to
smithable.ai. The engine never sets it: unsaid there is no line and nothing about it is generated.
Whether new apps start with it is the choice of whoever makes them, a host for example. The words
are the kit's, so the content file has no text for it. The name and the address stand in the generated
`site.ts` of an app that says it: the kit, which every app has, never names Smithable, so a detached
app without the line does not either.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Any app with a public site may say what it was made with, whatever it is about. |
| Deterministic? | One yes or no; the site's frame draws the line or leaves it out. |
| Reduces AI use or ambiguity? | "Take away the Built with line" is one operation, where a footer's own link is a text and an address on each landing page, to be found and removed one by one. |
| Technology-neutral? | It names no component or markup. |
| Better than free text plus custom code? | The line is on every page in the site's frame, in the page's language, and goes from all of them with one key. A footer section's `items` reach only their own landing page. |

#### Bounded section rhythm, media composition and record emphasis

The existing surface vocabulary changes paper/borders and --section-gap together; density sizes
controls, rows and cards. Neither independently expresses editorial breathing room and reading
measure. Booking's about/story needs airy reading; a short CRM overview briefing beside its
existing dashboard needs compact reading. These are separate from touch-target or form density.

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | A studio's story/team page and an operational briefing both need bounded section rhythm; booking and marketplace both need editorial image/text composition. |
| Deterministic? | Three rhythm choices, two reading measures, fixed small-screen spacing reduction; named image fit/aspect/focal choices (a hero across the width may name another focal point for a phone, which cuts it tall) and split/stacked composition. No authored numeric margins or positions. |
| Reduces ambiguity or AI use? | The same source selects repeatable spacing, crop and composition, and the editor explains/reset them through the same operation. |
| Technology-neutral? | The spec holds static section identity, content holds image/text/link identity, UX holds finite presentation; CSS maps belong to the adapter. |
| Better than scoped text plus custom code? | Two starter contexts share one component and lightbox instead of app-specific HTML/CSS forks; operation history preserves content, references, localization and access. |

`standard` rhythm keeps a section's existing own spacing, including its surface style. Compact and
airy use spacing tokens with a fixed mobile reduction. An opt-in presentation wrapper is generated
only when needed; omission leaves page markup and visual spacing as before. Reading measure acts
on text, never on input/card/touch-target density. Native full-image viewing remains available
when an authored crop loses meaningful detail. Named aspect boxes reserve space before slow or
missing images; no content dimensions or asset identity system is added.

The new static mediaText section reuses the current section/content/operation pipeline. Text then
image is the semantic and keyboard order; only visual column placement changes. Missing media
leaves the text. It adds no data access; data-bound content continues to use existing guarded
record sections. No arbitrary nested grids, HTML, custom CSS or theme-name branches. CSS stays
out of the spec: a look no setting gives is a style rule (docs/design/smith-style-rules.md), checked
in core (the kit's hooks only, looks only, each value within its bounds) and written by the host
command `smithable style` into a marked block of `src/custom/styles.css`, one checkpoint a rule.

Explicit record emphasis is a bounded extension of existing automatic status/amount/date
inference, not a formula/access model. Each optional slot is a list of existing readable fields:
omission is automatic, [] is none, status/amount take one and dates at most two. Renames follow;
removing a selected field diagnoses the dependent choice. Existing summary+activity and compact
queue compositions in CRM/invoicing cover workflow needs; no new page kind or tab group is justified.

#### Lower edges of section bands

| Growth question | Reason for `edge` in a section's UX |
| --- | --- |
| Common across applications? | A portfolio, a shop and an events site can each use a shaped join to separate the introduction, listings and contact details. |
| Deterministic? | The upper section chooses straight, curve or slant. The two sections supply the surfaces and the adapter reserves space between their contents. |
| Reduces ambiguity or AI use? | A single choice identifies both the boundary and its shape, including which section carries the choice when sections move. |
| Technology-neutral? | The choice describes a shape. The renderer owns the drawing and sizing. |
| Better than scoped text and custom code? | One operation can set or undo it. Shared rendering follows both theme modes and handles narrow screens without per-page code or added content. |

### 2.5 Mechanics

- A JSON Schema for the manifest is published (at its `$id`, https://docs.smithable.ai/schema/smithable-0.1.json, with the spec reference on docs.smithable.ai, built by `pnpm site`) for editor autocomplete and for Studio's own completion. Its keys carry `title` (a plain label where the name is technical), `examples` (a form's placeholder) and three keywords of Smithable's own, `x-hidden`, `x-semantic` and `x-docs`, for the forms Studio builds from the schema (studio-v3.md §5); validators ignore them (Ajv in strict mode wants them declared with `addVocabulary`).
- **What is accepted is decided by the parsers that run**: `validateSpec` for `smithable.yml`, whose sections (`SECTIONS`, `core/src/spec.ts`) each parse their own key, and each companion file's own check (`COMPANIONS`). The published schemas describe what may stand where, not every rule, and decide nothing, but for `smithable.context.yml`, whose check runs its schema and a few rules of its own. Tests keep them beside the parsers: the committed manifest schema is what the code builds, the valid fixtures and examples match the schemas, and chosen mistakes are refused. An operation's arguments are a separate matter, checked against that operation's own schema before it runs (§4).
- Validation errors carry file, line and column positions.
- Hand edits are first-class: users may edit `smithable.yml` directly, and Smithable validates and recompiles on save. A hand edit whose sole difference is one renamed key under `models`, `pages` or a model's `fields` is applied as `renameModel`, `renamePage` or `renameField` (core's `editAsRename`, 2026-10-17), so the records and the references are kept instead of the table or column being dropped and made anew.
- Programmatic writes preserve comments, ordering and formatting (CST-level YAML editing). Studio shows the files formatted (`formatSpec`: objects as block mappings, never `{ }`; everything else as written) and a save that changes only formatting is no change (studio-v3.md §7).
- Splitting the manifest across several files for large apps is an open question (§15).
- **Why YAML, not a TypeScript config?** The spec must be edited by deterministic operations, read by non-developers and small models, and stay technology-neutral.
- **The in-string grammar stays small and familiar.** It covers:
  - field shorthand: `string!`, `email unique`, `draft | sent | paid`, `Customer!`, `Order[]`,
  - field-path templates: `"{classType.name}"`,
  - **spreadsheet-style formulas** for computed fields and defaults: arithmetic and comparisons, `IF`, `AND`, `OR`, `NOT`, `ROUND`, `MIN`, `MAX`, date and text functions (`TODAY`, `DATEADD`, `CONCAT`, …), and `SUM`/`COUNT`/`COUNTIF`/`AVG`/`MIN`/`MAX`/`FIRST`/`LAST` over related records.

  Formulas use a fixed function library modelled on spreadsheets, so non-developers and LLMs already know it. There are no user-defined functions, loops or free queries: anything beyond what a spreadsheet cell can do is custom code. The grammar is precisely specified, validated with helpful errors, and always has a long form. Formulas containing commas are written in block style (long form), because commas split values inside `{ … }`.
- **A rule simple enough to be a formula should become one.** It is then enforced, costs no tokens, and its `examples` become tests.
- **Formulas compile to TypeScript** (the TanStack adapter's `<model>.formulas.ts`), working on records as stored (money in cents) with spreadsheet rounding. Server functions add computed values to the records they return, forms recompute them live, and examples become Vitest tests of the same functions. Compiling formulas to SQL as well arrives with filtering and sorting in queries, where the database needs them.
- **Choice fields default to their first value.** `status: draft | sent | paid` defaults to `draft`. Exceptions use the long form: `{ type: beginner | allLevels | advanced, default: allLevels }`, or `default: none` to stay empty until chosen. Operations that reorder values warn when this changes the default, and the plain-language view always states the default explicitly.

## 3. Companion files

`smithable.yml` stays focused on functionality. Six companion files hold concerns that would otherwise clutter it (`COMPANIONS` in core), beside the language files (`smithable.content.<language>.yml`) and themes (`themes/<name>.yml`). Five are the `smithable.*.yml` files below, validated by JSON Schema; the sixth is the sample users, `samples/people.yml` (§6.2). All six are modified through operations and edited with comment-preserving writes. Only `smithable.context.yml` may mention technology.

### 3.1 `smithable.auth.yml`: users, roles and exposure

This file describes who can sign in, which roles exist, the default access model, and **everything that is exposed publicly**. It always exists: `smithable new` creates it, with `signIn: none` for apps without login. It is technology-neutral.

```yaml
smithableAuth: 0.1
signIn:
  providers: [email, google]       # email = a code by mail; order = button order; "signIn: none" = no sign-in
  allowedDomains: [acme.com]       # optional: only this Google Workspace domain
  selfSignUp: true                 # false = only invited email addresses
  changeOwnName: true              # false = only administrators change people's names
defaultAccess: private             # shared | private; required when sign-in is enabled
roles:
  admin: all                       # the whole app; always
  member: { description: A regular user., pages: all, create: all }   # beyond the record rule (below)
defaultRole: member
admins: [owner@acme.com]           # bootstrap: these get admin on first sign-in

# ⚠ PUBLIC: everything listed here is visible to anyone on the internet, without
# signing in. Never add models that contain personal or business data.
public:
  pages: [home]                    # sign-in pages are always public
  read:
    - Product
    - Post: { where: { status: published } }   # only these records; drafts stay with their roles and owner
  create: [ContactMessage]         # for example a public contact form
```

#### Access defaults

Every model gets an automatic **owner** field, set to the user who created the record. Like a file owner in Linux, the owner is what "own records" refers to. `ownedBy: accountManager` makes another `User` field the owner instead.

`defaultAccess` is an explicit choice, made by the user in `smithable new` or proposed by the Builder's AI from what is being built:

| | `shared` (internal tools, teams) | `private` (SaaS, consumer apps) |
|---|---|---|
| Read | All signed-in users | Only the owner |
| Create | The roles whose `create` names the model | The same |
| Edit and delete | The owner, and the roles whose `write` or `delete` names it | The same |
| Everything | Admins | Admins |

- **Who may do what is said in this file, in full** ([design/access-in-auth.md](design/access-in-auth.md), 2026-10-09). `defaultAccess` is the record rule for everyone who signs in: with `shared` everyone reads every record, with `private` their own; everyone changes and deletes their own. Nothing else is implied: a role's block, shaped like `public`, lists the pages it opens, the models it adds to (`create`), reads for everyone (`read`, with `private`), changes or deletes for everyone (`write`, `delete`), and the custom actions it runs (`actions`); each is a list or `all`. `admin: all` is written out, and administrators are always `all`. `smithable.yml` names no role: `access` on a model or a page and `allow` on an action are errors that say where it went. The operation `grant <role> <what> <names…|all|none>` sets a grant.
- **Pages** require sign-in by default. Public pages are listed in the `public` section; a role opens the pages its `pages` grant names, and `all` is every page but the administrators' (the users page, a data page), which a role gets by naming them.
- **A reference shows its title, nothing else.** A viewer who may read a record also sees the display title of each record it refers to (an order shows its customer's name), even without read access to that record; no other field of it. A search through a relation matches that title only, among the related records the viewer may read. A stricter per-model rule can come when someone needs it.
- **Standard actions** follow the model's write access: whoever may change the record may run them; a role whose `actions` grant names one runs it too, without `write` on the model (a customer cancels their own booking), as a role opens the pages its `pages` grant names. Custom actions are run by the roles whose `actions` grant names them. `actions: all` is every action.
- **Review** is a grant too: a model's `review` (in smithable.yml) holds its uploads until they are approved, and the roles whose `review` grant names the model, with the admins, approve or reject them on the review page ([design/file-review.md](design/file-review.md)).
- **Without sign-in** (`signIn: none`), only what the `public` section lists is reachable at all.
- **What programs may reach is said here too.** The `api` block, beside `public`, lists the models and standard actions offered to other programs with a key (a list, or `all` with `except`), so everything an app exposes is read in one file. Listing is not granting: a key is made in the running app with a role, and goes through the same access rules as a person with that role. A call without a key is a visitor: it reads the offered models `public.read` lists, within their condition, adds the offered ones `public.create` lists but for those that are paid to be made (`heldByPayment`, §6.3), and does nothing else ([design/integrations.md](design/integrations.md) §2, [design/api-only.md](design/api-only.md) §3.4). What an assistant gets of it is described by core too ([design/assistant.md](design/assistant.md) §3, `assistantOffer`): a few tools that are the same for every app (find, measure, read, add, change, run, describe), a summary of the app with one line per kind of record, and what each field can be matched by, all worked out for one caller (a role, or a visitor without a key) so that nothing the caller may not reach is even named. The adapter generates what runs them; a test holds the size of every starter's tools and summary under a budget. Who gets the assistant inside the app is said in the same file: the `assistant` block (`for`: roles, `signed-in` or `anyone`; `may`: `read` or `change`), set by `setAssistant`; visitors are answered by the app's wording rules only, never by a model.
- **A public condition** (`Post: { where: { status: published } }`) is applied where the read scope is decided, in the generated data functions' `readable(viewer)`, so every list, search, reference title, landing card and picture follows it without knowing about it; an owner reads their own records or the public ones, a role that may read the model reads everything. The generated access test proves each condition: a visitor reads a fitting record and not another. The auth companion follows a rename of the field and refuses its removal or the loss of the value.
- **Notes are advice** ([design/advice.md](design/advice.md), 2026-10-14): a third severity for what a valid spec would gain (a model others refer to with no list back, a list with a choice and no filters, a trash on one side of a required reference), each note carrying the operation that does it, so Studio applies it with one click and `smithable validate` prints the command. A note never fails anything and is printed by `validate` alone.
- **Ideas are prepared changes** ([design/ideas.md](design/ideas.md), 2026-12-26): what an app could have and is fine without, found by rule from the shape of the spec (never a name in it), tried in memory before it is offered, and added through the operation layer as one change. Smith offers them in Studio, asked for or at a quiet moment; what was offered, added and put away is Studio's own state beside the project, and is sent nowhere.
- **Warnings, not hidden behaviour.** The validator warns about risky combinations but never changes the meaning. Examples: `shared` together with `selfSignUp: true` ("anyone who creates an account can read all data"), and public read access to a model with personal-data fields such as `email` or `phone`.
- The Builder's plain-language view shows the **effective** access of every model and page, so nobody has to combine the two files in their head.

#### Enforcement

All access checks go through **one generated access layer** in the app kit. Every generated query and write is filtered by it, including row-level filtering by owner. Custom code receives the same access-checked data functions by default, and bypassing them requires an explicit, reviewable call. Generated tests prove the effective access for every model and role.

Concretely: `src/kit/access.ts` holds the rule type and the checks (`allows`, `readScope`); `guardPage` is beside it in `page-guard.ts`. Each model gets a server-only `src/generated/<model>.server.ts` with its effective rules (computed by `modelAccess` in core, so validation, generation and tests share one definition; `explainAccess` tells why a role or a visitor may or may not do something from the same functions, with the setting that decided it, for Studio's Who can and for assistants, docs/design/explain-access.md) and data functions that take the signed-in user: `list` and `get` filter by owner where needed, `create`, `update` and `remove` check the rule and the record's owner, and references to records the user cannot read are refused. The server functions the pages call are thin wrappers that pass `currentViewer()`. Pages check their rule in `beforeLoad`; menus and buttons hide what the user may not do, but the server is what enforces it. With `private` access, `unique` becomes unique per owner. `src/generated/access.test.ts` exercises every model for every role and for visitors: reading, creating, changing and deleting their own and others' records.

A model's **capacity** (`capacity: { per, max, where? }`, [design/booking.md](design/booking.md)) is enforced in the same place: the generated data function counts and writes in one transaction, so two people cannot both take the last place, and the referenced record's data function refuses lowering its number below what is taken. The generated access test fills a capacity and sees the next record refused.

One person's **time** (`schedule` on the model whose records are booked by their time, `occupies` on the model whose records take it, [design/appointments.md](design/appointments.md)) is checked in the same place: the data function reads the resource's bookings and time away around the day and refuses a time outside the hours, in a break, while away or over another booking with the gap after it, in the write's transaction, with the next free times in the refusal. The picker offers its times from the same kit function (`src/kit/slots.ts`) the check uses, so the two never disagree. The generated access test books a free time and sees the same time refused the second time.

Teams are not in v0.1, but the design leaves room for them. Records will later get a **group** (team or workspace) next to their owner, and existing apps migrate by putting each user's records into a personal default group. Because access is enforced in one layer, adding groups changes one place.

#### Sign-in

- **A code by email is the sign-in a new app is given** (docs/design/email-sign-in.md, decided 2026-10-03): the person types their address and gets a six-digit code, good for ten minutes and five tries; signing in and signing up are the same form, and who may sign up follows the auth file (anyone else is told the same and gets no mail). It needs no keys, only the app's own mail settings, so a published app can be signed in to without registering anything anywhere. Google and Facebook stay as options in the same `providers` list for those who bring their own keys. Passwords are never offered.
- **It is implemented with a mainstream auth library as an ordinary dependency: Better Auth** (self-hosted, with a Drizzle adapter, SQLite support, social providers and an official TanStack Start integration). Sign-in is the one place where a well-maintained library beats generated code. The generated `src/lib/auth.ts` is its ordinary configuration: Better Auth's email-code plugin (codes stored hashed, mailed through the kit's `sendMail`, limited per address and per network address by the kit's limiter), providers whose keys are in the environment, the Drizzle tables (generated into `src/db/schema.ts` as Better Auth's CLI would), a `role` field, and a sign-up hook for `allowedDomains`, invitations and the `admins` bootstrap. The generated app never calls the provider after sign-in, so the provider's tokens are not stored (a database hook nulls them on every write): nothing in the database, its backups or an export holds a credential except the hashed dev-only password, and session cookies are signed with the app's secret.
- **OAuth client IDs and secrets live in environment variables**, never in YAML. Smithable provides a setup checklist per provider, including the exact redirect URLs.
- **Dev sign-in.** In development and in the Studio preview, a dev-only sign-in lets you act as any role without contacting Google. This keeps offline development and role testing possible. It uses Better Auth's email sign-in for one development user per role, and email sign-in is enabled only when `import.meta.env.DEV` is true or the app runs as a demo (`DEMO_SIGN_IN=1`, for showcase apps whose data is reset, never for a real app; [design/showcase.md](design/showcase.md) §3), so every other production build refuses it; `pnpm test:apps` verifies that against the production build.
- **Invitations and user management** ([design/users.md](design/users.md)): a `users` page pattern (`users: manage`, admin-only by default) lists users and open invitations; its generated `users.server.ts` invites an address with a role (a row in an `invitation` table next to Better Auth's, and a mail through the kit's `mail.ts` with a link to the sign-in page), changes roles, resends, withdraws and removes, refusing changes to your own account and to the last administrator. Acceptance is by verified email address in the same sign-up hook, never by possession of the link: the token only tells the sign-in page whom it is for. `selfSignUp: false` makes that hook refuse everyone but invited addresses, the `admins` and, in development builds, the development users; it requires a users page, so somebody can invite. Apps without a users page generate exactly as before.
- **The data page** ([design/data-page.md](design/data-page.md)): a `data` page pattern (`data: all` or a list of models, admin-only by default) is an administrator's view of the app's records. Each model's routes inside it are the crud page's generators, called with the data page's id (so its access rule guards them) and a `Within` that keeps links inside the page and caps the list at the newest 500; every read and write goes through the models' data functions, so widening the page's access never widens what a role may do with records. Apps without a data page generate exactly as before.
- **Not built:** extra `user` fields, reported as "not available yet", and a sign-in written by the app's owner in place of Better Auth: `signIn` takes `none` or its providers.

### 3.2 `smithable.ux.yml`: presentation

This file describes how the app looks and feels, without changing what it does. It is technology-neutral: it contains no CSS or Tailwind classes. It refers to concepts by their manifest IDs.

The menu's placement and background are two closed keys, `menu: { placement: auto|top|side|none, tone: match|plain|soft|contrast }`, for the app (and a theme's defaults) and for a page, inherited page, app, theme (T4299, passing the five questions of §2.4: every app has a menu, the words are closed and resolved by one precedence, they replace per-app CSS, they name no technology, and a theme can default them). `navigation` and `chrome` decide while they are unsaid; frames, links, permissions and the account entry stay their own keys. The generated shell reads them by route; an app that says neither is generated as before.

```yaml
smithableUx: 0.1
theme:
  preset: modern                         # modern | minimal | playful | corporate
  brand: { primary: "#2563eb", font: Inter }
  density: compact
tones:
  Order.status: { shipped: success, cancelled: danger }   # choice values by meaning
pages:
  customers:
    table:
      columns: [name, segment, email]      # order + visibility
    form:
      sections:                            # groups with headings, which are texts (§3.3)
        - { name: contact, fields: [name, email, phone] }
        - { name: billing, fields: [segment, creditLimit] }
```

- Visual edits in Builder or Studio (pick a theme, reorder columns, hide a field, change density) write to this file through operations. Themes and page patterns are described in §10.4.
- As built (M10): theme presets, brand colour, density (comfortable, standard or compact; the preset's own unless the file sets one; corporate is compact), motion (none, subtle or lively, likewise; playful is lively; CSS variables the kit's dialogs, drawer, notices, rows and view transitions use, and for lively only a landing page's scroll-driven section rise and hero settle; all off under "reduce motion"), per-page columns, field order, tones and icons, all generated into `src/theme.css` and the kit from the delivered design system, and checked for contrast by `pnpm test:apps`. Details: [as-built.md](as-built.md#m10-presentation).
- **More choices, never positions** ([design/look.md](design/look.md) §1, built 2026-10-01): how a field is entered (`control`), a form's sections and columns, a list's order and view. Each is a choice the kit renders (`FieldInput`'s controls, `ModelForm`'s groups, `ModelTable`'s cards, `sortRows`), checked against the field it names, followed on renames and set by an operation; the page's route passes them to the kit as props, so the model's description stays the model's.
- **Themes are files** ([design/look.md](design/look.md) §3, built 2026-09-30): a theme is a font, a radius, a shadow and 28 colour tokens per mode; the built-in catalogue is data in core (`builtInThemes()`: the design-delivery presets and theme files in `theme-library.ts`, read by the same parser and checks as a project's, each when first asked for) and a project's own are `themes/<name>.yml`, parsed and checked by core (`parseTheme`: at least three colours per enabled mode, the rest derived as a brand colour is, every pair the kit puts together checked for contrast) and read by the host, which passes them to validation, operations and generation. The ux file's `preset` names any of them; `themeCss` writes the resolved theme, so the app never knows where a theme came from. Every theme gets a picture drawn from its tokens (`themeThumbnail`) for Studio's Look tab and `smithable themes`. A theme names a font per role (look-plugins.md §4): body, heading and labels, and since step 3 brand (the app's name) and cards; brand and cards fall to the headings' face and heading and labels to the body's, so a theme that names neither renders as before, and `themeCss` writes a role's variable, rule and download only when a theme names it. Four faces at most in one theme (`MAX_FACES`, `themeFaces` in core), checked by `parseTheme`, so by the operations that add or change a theme and at generation alike. A theme is added through the operation layer like any change: `addTheme` parses it and hands it to `Editors.themes`, the result's `added` files are written and committed by the host with the five, so `undo` takes the file back. A theme never carries CSS or code.
- **Drawings are files too** (`drawings/<name>.yml`, spec "Drawings", built 2027-01-01): how the records of one section are laid out and what is drawn around them, as a closed list of parts (stacks, rows, sheets, paths, and a slot for each part of a record) with numbers in ranges and colors by name. Core parses and checks one (`parseDrawing`: no outside address, ink that reads on every paper, art that cannot lie on words), the host reads the folder as it reads `themes/`, and `addDrawing` and `setSectionLook … drawing` are the only ways in. The adapter writes a component and a stylesheet scoped to the drawing's name for each drawing a section uses, and the page gives that component the props its ordinary cards would have had, so taking the drawing off gives the same bytes as before. The fit is decided in the app from the records this viewer was given (`kit/DrawnRecords.tsx`), and where it fails the section is its ordinary self. The five questions (§2.4): a section of records with a picture, a price or a name is common to most public pages; the same file gives the same bytes; a drawing is chosen by name, where code for one section had to be written by a model; a drawing names shapes, colors and the parts of a record, never a technology; and it is better than a section in code, since it is checked when it is read, can be taken off in one step, and leaves who may see what, the links and the amounts to the generator.
- Anything beyond its vocabulary is handled by a custom component in `src/custom/`.
- The same growth rule applies as for the DSL (§2.4): add structure only when it is common and deterministic.

### 3.3 `smithable.content.yml`: visible text

`smithable.yml` holds structure; this file holds **every text a visitor sees**. That covers labels, help texts, choice-value names, page and section titles, landing page copy, button labels, confirmations, empty states and email texts. The same rule applies to every page, landing page or not.

```yaml
smithableContent: 0.1
models:
  Customer:
    fields:
      accountManager: { label: Responsible salesperson, help: Gets notified about new orders. }
  ClassType:
    fields:
      level: { values: { allLevels: All levels } }
actions:
  cancelBooking: { label: Cancel booking, confirm: Cancel this booking? }
pages:
  home:
    hero: { title: Find your calm, subtitle: Small classes for every level., button: See the schedule }
```

- **Derived by default.** Labels come from names (`accountManager` becomes "Account manager"), titles from page names, and button labels from action names. The file only contains what differs, so for many apps it stays short.
- **Keyed by concept.** Entries follow the same IDs as the spec, so renaming a concept through an operation also moves its text. Landing page sections have names in the spec (`hero`, `classes`, `faq`), which their texts are keyed by.
- **Semantic free text stays in the spec.** `description`, `intent` and `rules` describe meaning for AI and developers; they are not displayed.
- **Why a separate file:**
  - Copy is irrelevant to almost every AI request, so keeping it out of `smithable.yml` keeps AI context small.
  - Visual text editing in the Builder has one natural target.
  - Translations later become `smithable.content.<locale>.yml` without touching the spec.

### 3.4 `smithable.context.yml`: implementation context

This file describes HOW to implement the app: technology, conventions and guidance.

```yaml
smithableContext: 0.1
adapter: tanstack        # these two are notes: there is one adapter and one database
database: sqlite
conventions:
  - Prefer existing components before creating new ones.
guidance: >
  Tables should be compact; this is a back-office tool used all day.
plugins: [loyalty]       # the project's own, in smithable/plugins/ (§5.1)
ai:
  policy: eu-only          # local-only | eu-only | best-available (the default) | custom
payments: { provider: mollie }   # stripe | mollie | fake
```

It is checked against a JSON Schema like the other companions. It has structured fields where possible and one free-text `guidance` field for implementation preferences. It never contains functional requirements. As built (M15), `packages` names libraries for custom code at exact versions (`packages: { chart.js: 4.4.1 }`, or the `setPackage` operation, so hosted projects and the AI coder can add one without a terminal); the generator adds them to `package.json`, and the stack profile's own packages are refused. `payments.provider` names the payment provider of a spec's `payments` section (docs/design/payments.md §3.5), one per app; the provider is implementation, so it is here and never in `smithable.yml`, and its keys are settings. Without it development and preview use `fake` and a release refuses to start the payments; `smithable validate` says so as a note. `setPaymentProvider` writes it.

### 3.5 `smithable.kept.yml`: the rules the owner keeps checked

What the owner expects, whatever the app does: a sentence, the rule in `smithable.yml` it is about, a role, and an answer for each of a few moments ([design/keep-checking.md](design/keep-checking.md)). A file of its own because its concern is one no other has: beside the rule it checks, one edit would change both. One kind of rule can be kept, a capacity's `cancelUntil`. Only a person writes it (`keepRule`, `confirmRule`, `dropRule`; no model or MCP client is offered them, and `editSpec` does not take the file).

## 4. Semantic operations

The **only** way to change application semantics programmatically.

- Each operation (`addModel`, `addField`, `changeField`, `renameField`, `renameModel`, `renamePage`, `removeField`, `addPage`, `grant`, `addAction`, `renameAction`, `removeQuery`, `addExample`, …) has a JSON Schema for its arguments. A list of operations is applied as one change (`applyOperations` in core; Studio's `/api/op` with `name: "batch"` and `args.operations`, for the wizard's edited proposal, studio-v3.md §4): each checked in turn, the first refusal failing the whole, one checkpoint. The same schema is used for CLI parsing, Studio forms and constrained AI output.
- Code written for an action or a query follows an operation on it (2026-12-23). The compiler never touches it (§6.4), so the person's own act does: `removeAction` and `removeQuery` ask for confirmation while there is written code and then take it away, and `renameAction` and `renameQuery` move it, in the one change that undo takes back. Core knows only which files are written (`ProjectFiles.written`, from the host) and says in its effects which go or move; the host (`packages/cli/src/written-code.ts`) does it, renaming by the file's syntax tree. The names of these files are the adapter's choice, which core repeats to find them: a test in the adapter (`written-code-paths.test.ts`) holds core's to the ones the generator writes. The recorded texts of its rules (`.smithable/rules.json`, by the rule's id) follow a rename of whatever carries them.
- An operation's `apply(editors, args, ir)` changes the file editors it is given and returns effects and notes; `applyOperation` wraps it in a pure function, from the project's files to the edited texts or a refusal, with validation. Side effects (regeneration, migration) follow from the changed manifest, not from the operation itself.
- Applied operations are appended to an **operation log** (`.smithable/oplog.jsonl`, committed). Operations also report **effects**, such as a rename, so the migration step can rename a column instead of dropping and re-adding it.
- **Edits preserve formatting.** Operations never re-serialize a file: a source editor splices text at the positions the YAML parser reports, so comments, alignment, flow style and blank lines outside the edited entry stay byte-for-byte identical. After every edit the result is re-parsed, and the operation is refused if the spec or content file would become invalid.
- **A rename follows the name everywhere it is used:** the field's texts, tones, table columns and form order, a page's search, the model's formulas and their examples, aggregates over it from other models (`SUM(lines.amount)`), dashboard tiles and onboarding steps. A removal leaves onboarding steps and lists without the field, and is refused, naming the tile, while a dashboard tile counts on it.
- Each operation is registered by the spec section, companion file or page pattern it belongs to, as part of the internal plugin interface (§5.1). An operation edits only what it is about and reports **effects** (a field renamed, removed or retyped, a page or section removed); every other registrant then **follows** the effect in what it owns (a companion its file, the models section its formulas, each page pattern its pages), or **refuses** it when something it owns still needs what went away, which fails the operation with that message. Adding a place a field can be named therefore never means editing the field operations.
- Batches of operations are atomic: they all apply, or none do.
- **An operation needs a spec without errors, but for its mend.** `editSpec` with a whole new `smithable.yml` may replace one with errors (2026-12-24); the new text is checked whole like after any operation. What it takes away is compared (`specBefore` in core) with the file itself when its only errors are names the app cannot take, else with the newest version of the project's history without errors, which the host gives (`ProjectFiles.lastValid`). With neither, the loss is not known, and the person is asked. A companion or language file that had its errors before a change is refused as having had them.
- **The result says what was verified** (docs/design/change-verified.md). `OperationResult` has an optional `verification` on both branches, one object read before Apply and after it: the revision (the checkpoint's commit, "" before and on a failure), the base it was made against, the environment (local, studio or hosted, and the engine), the depth (change, tests or browser), what changed (models, fields, pages, actions), the consequences (records, access, custom code, outside, a stored picture that loses its place, a kept rule, each with how far undo takes it back) and its checks (spec, generate, migrate, data, surface, dependencies, typecheck, tests, kept, browser, outside), each deterministic, unit or end-to-end and passed, failed, not run, inconclusive or not configured. Nothing passes without running; a failed check makes every later one not run (not `surface`, §6.4, which blocks none); an empty test set is never passed. Core's `verificationBefore` makes it from the files and the effects (pure); the host fills the checks it runs (§8). A proposal is kept by the host and applied by its id, never sent back by the page; the host refuses an Apply whose base moved and shows what it would do now. A change from a form that loses something is agreed to by a digest of what was shown.
- **Theme Apply** (`applyTheme`) creates/updates/selects a theme and performs explicitly requested override resets as one checkpoint. Built-ins cannot be updated. The core operation validates source, names, scope and payload limits; host-only expected revision and request identity prevent stale writes and duplicate retries. `addTheme` keeps its existing add-only contract. `resolveLook` is the shared browser-safe theme/page resolution and provenance boundary; optional raw authorship distinguishes omission from explicit values equal to a default. `UX_CAPABILITIES` supplies contextual Studio controls and canonical finite operation choices.
- **Data operations.** `importRecords <Model> --from file.csv` adds records, not grammar: its `apply` edits nothing and reports an `import-records` effect naming the source (a file path, or the CSV text from MCP and Studio). The host follows it: core's pure `readRecords` matches columns to fields and converts values with the sample reader's rules (`convertValue`), the host looks references up in the development database by the names the app writes (core's `recordNames`; one finder, in `csv.ts`, serves the host, the samples and each app's own Import), and the adapter's `insertRecord` and `nextNumbers` (a `sequence` field's counter) give the statements, run in one transaction inside the operation's checkpoint (the database snapshot `undo` restores). The commit's `Smithable-Imported` trailer names the table and the moment they were added, so `undo` asks only about records that are not the import's own, or were edited since. Every row is checked against the spec (required, kinds, choices), the database refuses a taken unique value, and the whole file goes in or none of it, each problem named by its line. No access rule is checked per record and no hook fires: an import is a project-time step for the project's admins, never a route in the generated app. `--dry-run` shows the first rows as they would be stored and every problem. The CSV is kept beside the checkpoint (`data/.smithable/imports/<checkpoint>.csv`) and the operation log names that file, so the log stays small and the change can be replayed.

Clients:

```text
CLI (smithable op …) ─┐
Studio UI ────────────┤
Smithable AI ─────────┼──► operations ──► manifest ──► compiler
External agents (MCP) ┤
Plugins ──────────────┘
```

## 5. Compiler, IR, adapters and plugins

- **Parser/validator** → **IR**. Each section's `parse` builds its IR straight from the YAML; there is no separate semantic model stage. The IR has defaults applied, references resolved, derived facts computed (for example, a foreign key implied by `belongsTo`) and identifiers normalized. It carries no technology concepts.
- **Adapter**: IR → a set of files, migrations, index entries, and build/run commands.
- v1 has exactly one adapter: **TanStack Start + React + TypeScript + Tailwind + shadcn/ui + Drizzle + SQLite + Zod + Vite**.
- The adapter boundary is kept clean inside the codebase, but the **adapter API is not published** until a second adapter exists. Designing a public API from one example produces the wrong API.
- Generation is **deterministic and idempotent**: the same manifest and the same Smithable version produce byte-identical output. This is tested. The migrations are the exception: each records a change that was made once, with the time it was made and an id of its own, and is never written again.
- **Templates are real, checked code.** The app kit's files are real TypeScript as stored (`packages/adapter-tanstack/templates/`) and linted there. They are type-checked in generated apps, and so are the variants the generator makes of them and the long string templates in its own source: the sample apps in `examples/` are generated, type-checked and tested on every `pnpm check`, so what no example uses is not checked this way.

**Every value once (2026-10-17, [design/words-once.md](design/words-once.md)).** A value the generated app uses in more than one file (a page's title, the app's name, a role's or a choice's label) is exported once from a generated module (`src/generated/app.ts`, `pages.ts`, the model modules) and imported where it is used; a literal is written only where a value is used in one file, and a scaffold file, written once, never copies a value that can change. A text change then touches one file, and Studio's preview updates it in place.

### 5.1 Plugins

Smithable is extensible through **plugins**: npm packages, or folders inside a project (`smithable/plugins/<name>/`). A plugin can contribute (npm packages: not built; only a folder's `plugin.mjs` is loaded):

- **Spec keys** with their own JSON Schema. Validation, autocomplete and the plain-language view work for them like for built-in keys. A plugin has one top-level key of `smithable.yml`. Keys on models and on pages, a plugin declaring where its keys may appear, and a check that no two plugins (or a plugin and a built-in section) take one key: not built. Autocomplete for a plugin's key: not built.
- **Operations.** CLI commands, MCP tools and AI-usable actions are all derived from operations, so a plugin's operations are listed by the CLI and the MCP server and offered to the AI. A form in Studio for running them by name: not built (Studio has none, [design/studio-v3.md](design/studio-v3.md)).
- **A generator** that writes code into the app. The app-independence rule applies: generated apps must not depend on the plugin at runtime. Ordinary libraries the generated code uses (for example a payment provider's SDK) are fine.
- **A plain-language summary** for the Builder (`summarize`).
- **Extras** (additional CLI commands and MCP tools beyond its operations, context for AI): not built.

As built (project plugins, [spec/v0.1.md](spec/v0.1.md)): a plugin declares a top-level key with its schema, `expand`s it into ordinary spec, may `patch` entries the spec already has (a field on a model, a section on a landing page, a page in a menu; these three kinds only, a patch of public access or of texts is not built; additions only, so regenerating with the plugin can never contradict the spec), may define `operations` that join the project's operation list (the CLI, MCP tools and the AI's proposals ask `operationsFor(plugins)`, and a clashing name is prefixed with the key), may `follow` a rename or a removal elsewhere so that its section stays in step, or refuse it ([design/plugin-version-and-follow.md](design/plugin-version-and-follow.md)), and may `summarize` its section for the Builder. A module exports the plugin or a function of a small plugin API, since it imports nothing. A host never injects a plugin: the CLI and Studio load what the project declares (`smithable validate` also what it is asked to), and hosted workspaces load none.

Plugins are declared in `smithable.context.yml`, since they are an implementation choice.

**Two tiers.** Built-in features and project plugins register through **different interfaces** today. Built-in sections of the spec are `SpecSection` objects (schema, parser, operations, follow) listed in `SECTIONS` (`core/src/spec.ts`); project plugins are `SpecPlugin` objects (`core/src/plugin.ts`: schema, `expand`, `patch`, `generate`, operations, `follow`, `summarize`), which the host loads from the project. One interface for both, so that a public plugin API is "publish what we already use": not built. Within the built-in tier, the companion files (`Companion`: file, check, operations, follow) and the page patterns (`PagePattern`: schema, parser, what a page shows, icon, menu default, texted parts, forms, queries, operations, follow) are each one object in one registry, and a landing section kind is a row in one table of what it may be given. Code that still names a kind remains (in `core/src/ux.ts`, for one).

The companion files register the same way (`COMPANIONS` in core): each owns its file, its check against the spec, its operations, and a `follow` hook that keeps it in step with what an operation did elsewhere. Operations report what they did as effects (a field renamed, removed or retyped, a page or section removed), and `applyOperation` hands each effect to every companion, so a model operation never edits the presentation or text files itself. A follow may refuse the change, or return a **note**: a clause for the confirmation saying what it changed in step (a removed page "is no longer public", and the roles that could open it are named). An operation may return notes too, for what it takes away that its request did not name (`setPublic` says what visitors can no longer open or read); `applyOperation` appends them to the description, so the confirmation, the proposal a model makes and the change trace all carry them. Operations about the spec as a whole (rules, access, editing the spec) are listed on their own; none hang off the `app` section.

An operation's schema says what each argument names in the spec (`x-smithable: { ref: model | field | page | role | choiceValue | section }`, a field of the model or page another argument names, and the word Builder asks for it with). The command line's completion reads it (`namesFor`). Studio forms built from it: not built.

Page patterns (`crud`, `landing`, `dashboard` and the others in `PAGE_PATTERNS`) register twice, once per layer: how the key is written (its schema and parser, in the pages section) and what the IR knows about it (`PAGE_PATTERNS`: the models its pages show, the model a page manages, its default icon, whether it is in the main menu by default, its default access, its parts with texts). Menus, icons, texts and the index ask the registry; wording tables in the index are typed over every pattern, so a new one does not compile until it is described. Every page is also a list of named sections in the IR ([design/page-sections.md](design/page-sections.md), core built 2026-10-22): its kind's own part (a crud page's list, a dashboard's tiles) and the `sections` written beside it, the landing page's kinds plus `text`, with their texts under the page and section in the content file; `sections` alone is a page of parts with no kind, and the page's frame (site, app, none) is the ux file's. The generated page that lays them out, the frame and Studio's controls follow in the adapter.

**Look plugins** register the same way ([design/look-plugins.md](design/look-plugins.md), steps 1 and 2 built 2026-12-12): `LOOK_PLUGINS` in core lists each kind of richer look, the slot it may be chosen in (`field` behind a section, a section's `cards`, the `header`; `backdrop` to come), its named looks and each one's envelope, which core checks the text against as the layers are stacked (theme, brand, band and field): for a field the most of the theme's primary it puts behind text, for glass the least opacity of its tint over the worst that can be behind (a header's, black and white). The ux file and a theme's defaults name a look by one word, at the app (every landing page), a page or a section, the nearest winning and `none` stopping it; the theme's own glass is checked by the same function as the cards looks (painted in sRGB at its opacity, and opaque); the adapter keys each plugin's stylesheet by its name and writes it into an app only when a look the app uses needs it, imported by the generated `src/looks.css`. Built: the fields `aurora`, `rays-soft`, `rays-bold` and `soft-pools`; the hero shapes `shapes-horizon`, `shapes-slopes` and `shapes-fan`; the cards `glass-frosted` (a theme's `cards: glass`) and `glass-clear`; the header's `translucent`, `floating-glass` and, from the theme's own tokens, `own-design`, `seamless-line`, `translucent-own`, `flat-tint` and `flat-contrast` (T4211: their envelope carries the washes and the text pairs core reads them on).

**Who owns what in a built-in.** A section's meaning is core's: its keys, parsing, operations and follow (`SECTIONS`; page kinds in `PAGE_PATTERNS`). The code it becomes for a stack is the adapter's, listed explicitly: `SECTION_GENERATORS`, in the order their files are made, and `PAGE_GENERATORS`, one for each page kind, so that a new kind does not compile without one. What several places need to know about a kind belongs in a registry. A reader or renderer of one kind may still branch on the kind where it works, as long as it does not keep its own copy of what a registry says.

**"Teach Smithable".** When the spec contains something Smithable does not understand, it does not guess. The validator reports it and offers: *"Smithable doesn't know `newsletter` — create a handler?"* AI then writes a **project plugin** (schema, what it expands to, and if needed operations and a generator) **once**, reviewed like any other change. From then on the construct is handled deterministically and costs 0 tokens, like every built-in feature. AI is used to create a generator once, instead of writing code on every request. Publishing a project plugin for others: not built.

**Guardrails:**

- **No unexplained constructs.** A key without a plugin is a validation error, never silently ignored.
- **Trust.** Plugins run code. Locally they are trusted like any npm package you install. Hosted workspaces load none; running vetted plugins there is not built. Plugins follow the engine's browser-compatibility rule (§1).
- **Core stays curated.** Plugins may add constructs for one domain freely; promoting a construct into the core DSL still requires the questions in §2.4.
- **No public API before real use.** The plugin API is published only after several built-in features and at least one real project plugin have been built on it, for the same reason as the adapter API.

## 6. The generated application and code ownership

This is the most important contract in the system.

### 6.1 Normal first

A developer who knows the stack but has never heard of Smithable should find the app unsurprising.

- **No Smithable dependencies**, either at runtime or at build time. `pnpm install && pnpm dev` works with Smithable uninstalled.
- **Stack idioms, not Smithable idioms.** The app uses:
  - Drizzle table definitions as the database schema,
  - validation derived with drizzle-zod,
  - TanStack file-based routes and server functions,
  - shadcn/ui components.

  Follow each library's documented conventions, so its docs and Stack Overflow answers apply directly.
- **Small Smithable footprint.** Its additions are limited to one-line generated-file headers, a thin UI-hints file, the app kit, the `src/custom/` convention, and an `AGENTS.md` for coding agents. All of them are explained in a generated README.

"Normal" also serves the AI goals. Local and public models are most reliable on code that looks like their training data, so idiomatic code means fewer errors and fewer retry tokens when AI works on custom code. Keeping the code idiomatic has no downside for low token usage, because most context comes from the manifest, not the code.

### 6.2 Schema: Drizzle is the in-code source

The compiler writes `src/db/schema.ts` as ordinary Drizzle tables, built from models, relations and auth user fields. Everything else derives from it the standard way: Zod validators through drizzle-zod, and TypeScript types through Drizzle inference.

Next to it, each model's module in `src/generated/` describes what the database does not know: labels, semantic kinds (`email`, `phone`, `money`), the fields shown in tables and forms, and computed fields. These field lists are explicit code, so a column added to the Drizzle schema by hand is stored and validated but appears in the UI only once it is added to the model's list, like any other hand-written change. Generated modules reach a model's table through the schema namespace (`import * as schema from "#/db/schema"`, then `schema.rows`), so no local or parameter of generated code can shadow a table, whatever a model is called (a model named Row has the table `rows`, Value the table `values`); the schema file and custom code keep the plain names.

Sample records are data, not grammar: a project's `samples/<Model>.yml` (core's `validateSamples`, checked with positions like the spec) are embedded in the generated `src/db/seed.ts` instead of generated rows, so generation stays byte-identical; models without a file get the adapter's generated rows. The starters' sample texts are such files. The sample users, `samples/people.yml` (core's `validatePeople`), are the one sample file operations write (`addSampleUser`, `removeSampleUser`): it is registered like a companion of the spec, so `applyOperation` reads, edits and checks it with the others, against the auth file as the operation leaves it. The Ask check's questions, `samples/ask.yml` (core's `validateAsk`, docs/design/ask-words.md §4), are read with the samples too: stale names are warnings naming the line, never errors, so a rename leaves nothing silently broken and nothing blocks a change.

### 6.3 The app kit

The **app kit** is a set of generic, reusable source files that the adapter writes into generated apps, in `src/kit/`. It contains data components (`ModelTable`, `ModelForm` with `FieldInput`, `Combobox` and `SearchBox`), the shell (`AppShell`), the page patterns' sections (`Landing`, `Dashboard`, `Onboarding`, `Users`), sign-in (`SignIn`), access checks, formatting, formulas, search and the theme (§10.4); a record's own page is a `ModelForm` with its related lists, not a component of its own. The pattern is the same as shadcn/ui, where components are copied into your repo instead of installed. The kit lets pages stay short without a Smithable package. `mail.ts` sends mail from hooks and custom code over SMTP settings from the environment (`SMTP_URL`, or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASSWORD`, and `MAIL_FROM`), and without them writes each mail as an `.eml` file to `DATA_DIR/mail/outbox`, so nothing leaves a developer's machine and tests can read what a hook sent; any provider works, and the hosted service will hand apps their settings and a quota as it does the model key. For outgoing entries with `push` and `sms` (`docs/design/notifications.md`), the kit has a server-sent event stream for whoever has the app open, a service worker that shows browser pushes, a `push_subscriptions` table with the person's choices, and an SMS sender beside the mail's that calls the owner's provider.

**On a home screen.** Every app has a web app manifest (`public/manifest.webmanifest`: its name, the theme's background, its tile and logo) and the tile as PNGs, so a browser can add it to a home screen as an app of its own. The service worker is push's alone; nothing works offline.

**Logs** (`docs/design/logging.md`): `trace.server.ts` gives every request one id in the W3C `traceparent` format (a caller's continued, otherwise made), held for the request in an `AsyncLocalStorage`, so log sites ask for it instead of passing it on; `src/start.ts` runs each request inside it through TanStack Start's request middleware, answers with the `traceparent` header and writes the access line to standard output as JSON (time, id, method, path with the query's names but not its values, status, duration, who and role, address, browser, size). Who comes from `currentViewer`, which names the viewer to the trace when it resolves the session. On the access line, the address and browser go to standard output, kept as long as whatever collects it keeps it (the hosted service: 90 days). The audit log below stores them too, with each change; the retention job blanks them there after 90 days and removes the lines after 12 months (docs/design/logging.md §3.3). `log.server.ts` is the app log: `log.info`, `log.warn` and `log.error` write one JSON line each with the time, level, trace id, who, a message and named values (an error with its stack); kit, generated and custom code log through it, and an unexpected database error reaches the page as an apology with the request's reference (`refusal`), which finds its line. The **audit log** is a table in every app's database (`audit_log`, in the generated schema beside the auth tables, so drizzle-kit writes its migration): `audit.server.ts` writes one line in the same transaction as each create, change (with the names of the fields that changed, never their values), delete, action, copy and record an action adds, naming the viewer it was made as (or "visitor", or "the app" outside a request), their role, and the request's id and client. Names are not copied onto lines (docs/design/logging.md §3.3, "Names in the log"): while a record exists it is looked up by id; only the line that deletes a record keeps its title, and only the line that removes a user names them. What touches security (sign-in, invitations, roles, removals) keeps its values, never a secret. Pruning (`pruneAudit`, a minute after the server starts and then daily) blanks the address, browser and kept titles after 90 days (`AUDIT_CLIENT_DAYS`) and removes lines after 12 months (`AUDIT_DAYS`); `forgetInLog`, for administrators, blanks every stored name, title and address about a deleted record or a removed user at once and is itself logged by id. These are the only changes to existing lines, and they only blank or remove. No page, operation or data function writes to it or deletes from it.

**Keys** (`docs/design/integrations.md` §2): an app whose auth file has an `api` block, with sign-in and a users page, gets an `api_key` table and `src/generated/keys.server.ts`. An administrator makes a key on the users page (kit `Keys`) with a name, a role and an optional end date; it is shown once and stored as a SHA-256 hash, can be revoked, and records when it was last used. `keyViewer` turns a request's `Authorization: Bearer smk_…` into a viewer with the key's role and the id `key:<n>`, so nothing a key does is anyone's own. Making and revoking are in the audit log with the key's name, role and end, never the key. A key is a role, not a person (`personOf` in the kit's access module): what it creates has no owner, and it never manages keys or users, whatever its role; removing a user revokes the keys they made. The **API** itself: for each model the `api` block offers, `src/routes/api/v1/<models>/index.ts` (a page of at most 100 the key's role may read; adding one), `…/$id.ts` (get, change the fields given, delete) and `…/$id.actions.$action.ts` (the offered standard actions), all through the model's data functions, so a key may do exactly what its role may in the app. `src/generated/api.server.ts` converts between records and the API's JSON (the spec's field names, amounts as decimal texts, times as ISO texts) and checks values with the model's own schema, and holds the OpenAPI description served at `/api/v1/openapi.json`. The kit's `api.server.ts` frames each call: the key, or none, which is a visitor (it reads and adds what `public` gives visitors of the offered models, but adds none that is paid to be made, and does nothing else; a key that is not valid is refused, never taken for a visitor; `docs/design/api-only.md` §3.4), 60 calls a minute per key or address, bodies up to 1 MB, refusals as JSON problems in the app's words. With `api.assistants`, `src/routes/mcp.ts` offers the same as tools for AI assistants (the kit's `mcp.server.ts`, a stateless JSON-RPC endpoint in the Model Context Protocol's form; `src/generated/mcp.server.ts` lists the tools, with the spec's intents, rules and field names as descriptions, and calls them through the same data functions and conversions): find, read, add and change per offered model, one tool per offered action, and delete only with `assistants: { delete: true }`. Same callers, limiter and refusals.

**The inspector** (`docs/design/assistant.md` §4, step 5): when the app offers tools to assistants and has a data page, the data page gets `ask`, for administrators. A question is asked as one of the app's roles (a viewer with a key's id, `key:inspector:<id>`, which owns nothing) or as a visitor, and answered by the kit's `assistant.server.ts`: the wording rules (`ask.ts`) first, then the host's model if `ASSISTANT_URL`, `_KEY` and `_MODEL` are set (an OpenAI-style `/chat/completions` with tools; the person in `X-Assistant-Person`), calling the same generated tools as `/mcp` through `callTool` and the same check of what the role is offered (`offered` in the kit's `mcp.server.ts`). The app runs every call and shows the result (kit `Inspector`), marked "From your records" when the rules read it and "AI" when a model chose or worded it, with each call, its result, the tokens and the time under it. A call that would change something is shown, never run. The question's text is not kept. A model's final words are checked against the results without a model (kit `grounded.ts`, `docs/design/ask-checks.md` §3): "none" with no empty result, a change claimed with none proposed, a number no result holds, an answer about records with no call. One that fails is sent back once with why, then once more with `X-Assistant-Ask: ungrounded`, so a host with a better model can give it that one; still failing, it is shown muted with a line that it could not be confirmed, beside the results.

**"Ask"** (`docs/design/assistant.md` §6, step 6): when the auth file has an `assistant` block, every model's data module gets finding and counting (as for the API), and `src/generated/ask.server.ts` holds the same seven tools over everything the person may read (core's offer with `scope: "app"`), offered to the roles the block names (and to visitors with `for: anyone`), and `ask()`, which answers a question as the signed-in person through the kit's `assistant.server.ts`: the wording rules, then the host's model, never a model for a visitor. The root route gives those viewers an Ask button (kit `Ask`), a sheet over the page with the same answer display as the inspector, without the calls. The tools' dispatcher and the record conversions are one generator for `/mcp` and for Ask; the refusals and the tools' types are kit files of their own (`refusal.ts`, `tools.ts`), so an app with Ask and no API keys has them. Ask only reads, unless the block says `may: change`: then it also proposes changes, each made only when the person confirms it.

**Payments** (`docs/design/payments.md`, built in its step 2; core's part in step 1): an app whose spec has a `payments` section gets the payments interface in the kit's `payments.server.ts` (`createCheckout`, `verifyEvent`, `refund`, `close`), the providers in `payments-providers.server.ts` on plain HTTPS through the kit's guarded call, and `fake`, a page of the app itself; the checkout server function and the return page (`/payments/<id>/back`); the payments address (`/incoming/payments-<provider>`) that verifies the provider's call and moves a Payment by core's `PAYMENT_MOVES` in one transaction; the hold timer, which releases a pay-to-create record not paid in time (`PAYMENTS_HOLD_MINUTES`); and the `Payment` and `PaymentRefund` tables beside the audit log, from the IR's `builtInModels`, written only by the kit. A model marked `heldByPayment` gets the held column, and a visitor's create through the API is refused for it. The app never touches card data: the payer pays on the provider's page, and only the provider's verified word marks anything paid.

**Documents** (`docs/design/record-documents.md` §4): a crud page with `document` gets `/<page>/<id>/document` beside the record's own route (`$id_.document.tsx`, not nested in it) and a Print button on the record's page. Its server function reads each part as the person, by that part's own read rule: the record, the record it is for, each line, and the business details of the settings page (the record owner's where each person has their own). A part they may not read, or a worked-out field without a value, refuses the whole document instead of leaving the part out, and only the named fields leave the server. The kit's `Document.tsx` lays it out and `styles.css` prints it alone, so the browser's own print makes the PDF; no PDF library is in the app. Core refuses a field that holds files, lists records or looks sensitive, also when a worked-out field is computed from one, and a renamed or removed field follows into the blocks like a list page's columns.

**What happens by itself.** `outgoing` entries are queued in the transaction of the change they follow and delivered from there by the kit's `outgoing.server.ts` (`docs/design/integrations.md` §4). `incoming` gives an address that other services call, a mail service among them, and makes records of the calls (§3 there). `timers` raise an event at a time or relative to a record's date, and may run an action (`src/generated/timers.server.ts`, `docs/design/timed-actions.md`). Incoming calls and timers run as the app itself, with no viewer.

Rules that keep the kit "normal":

- **Only what is used.** The adapter copies in only the kit parts the spec actually uses, so a simple app gets a small kit. Each part has a size budget, and growth needs a justification: `packages/adapter-tanstack/src/kit-size/` holds one limit file per kit part. The kit-size test fails when a part grows past its limit or has none, and names the file to change. The change that raises a number says why. The words (`src/kit/words/`) and the kit's own tests are not counted.
- **No magic**, which means three things: no global registries (a page imports the description and components it uses), no runtime code generation, and no string lookups from outside the kit. The kit's components are generic over a model's record type: each model's description (`src/generated/<model>.ts`) is a `RecordUi<Row>` whose fields read a record through typed accessors (`get: (row) => row.customer?.name ?? null`), so a table and the rows given to it are checked against each other at the route. A table's `columns`, `hide` and `below` are keys of that record type, so a column the spec no longer has is a type error, and a referenced record's title is typed as Drizzle gives it. Inside the kit, a form keeps its values by field name; that is the kit's own business, not a lookup anyone else depends on. (Decided 2026-09-29, rather than generating typed components per model: the same checks with far less generated code.)
- **Readable.** Each file opens with a short comment explaining what it does and how to customise it.
- **Copyable.** When a generic component is not enough, copy it into `src/custom/components/` and edit the copy.

Generated pages are short, explicit compositions:

```tsx
<ModelTable ui={customerUi} app={app} rows={rows} onOpen={(row) => open(row.id)} />
```

### 6.4 Ownership zones

| Zone | Examples | Owner | Regeneration |
|---|---|---|---|
| **Generated** | `src/db/schema.ts`, `src/generated/**`, generated routes, nav | Compiler | Overwritten freely. Files carry a one-line header marking them as generated |
| **Kit** | `src/kit/**` | Compiler | Updated when the Smithable version changes |
| **Custom** | `src/custom/**` (actions, queries, pages, hooks, components, auth) | User / AI | **Never overwritten.** The compiler creates a typed stub once, then leaves the file alone |
| **Migrations** | `drizzle/**` | Compiler writes them, then history owns them | Never rewritten after creation |
| **Scaffold** | `pnpm-workspace.yaml`, `.gitignore`, `.dockerignore`, `CLAUDE.md`, `.mcp.json` | Created once, then the project and its tools | Never rewritten; tools like pnpm legitimately edit them |

Custom code is linked to the manifest by convention: `actions.calculateShipping` with `custom: true` corresponds to `src/custom/actions/calculate-shipping.ts` (the action's name in kebab case), and a page with its own component (`smithable customize page:customers`) to `src/custom/pages/customers.tsx`. A custom page replaces only the page's component: the generated route keeps loading data, search and access checks, and the component reads the route's data through TanStack's `getRouteApi`, so the loader's types are its contract. A page or landing section written in code from the start (`custom: Planner`, `repayment: { custom: RepaymentChart }`) is the same arrangement: a generated route (or the landing page) around `src/custom/pages/Planner.tsx` or `src/custom/sections/RepaymentChart.tsx`, created once as a stub, with its props typed in `src/generated/custom.ts`. Its records come from `load(caller)` in a `<Component>.load.server.ts` beside it, run by the page's one server function after the page's access check. What either can be asked (`input: { day: date }`) is in the page's address, checked by one generated function for the route and the server alike, and given to `load` as its second argument. An input with `address: false` is the other way round (T7271, passing the five questions of §2.4): never in the address, so no link can choose it, and given only by the component when it reads again, where a wrong value is refused. The records such a section shows come from `load` in `RepaymentChart.load.server.ts` beside it, which the page's server function runs with its other records. The compiler generates the typed input/output contract into `src/generated/`, so if the manifest's signature changes, the custom file fails typechecking. That turns drift into a compile error instead of a silent bug.

Custom files import only what is on the **approved surface** ([design/custom-code-surface.md](design/custom-code-surface.md)): a list, as data in the adapter (`surface.ts`), of modules and names that are tested and kept from one release to the next. The generator writes it into the app's `README.md`, and the coder's prompt and the MCP server's instructions carry it. The CLI parses each file under `src/custom/` (`surface-check.ts`; not `auth.ts`, which has a contract of its own), resolves each import, and says what is outside with the line and what to use instead. What an app's files took before there was a check is written down once, by the first `generate`, in `.smithable/custom-code.json`, which only gets shorter, so an update turns no app red. Who is held to it: a coder's changed files must be on the surface whole, on its copy, before anything reaches the project (a refusal goes back once; the second time nothing is applied); an operation through MCP is refused while there is a new use that is not on it, and `verify` fails the check `surface`; the release checks and the release review stop a release for the same; `validate` warns, and a person's own operations go on. The owner may take one file outside it knowingly (`smithable own <file>`, `--back`; `own.ts`), under `own` in the same list, as one change that undo takes back: `verify` and the release review name it each time, Smith neither writes in it nor starts to use it from another file, no operation or MCP tool reaches it, and a host may refuse it (`smithable custom-code --no-own`). The restaurant's read of today's menu is one. A customized page may also use what its starting file imports. It is not a sandbox: what keeps apps apart is the host's isolation (§8).

For records the surface has `src/generated/use/`: per model a thin module of `list`, `get`, `create`, `update` and `remove` (and `first`, `saved`, `toggleSaved` where the model has them) that names no database type, takes a condition by the spec's field names, and hands the call on to the model's data functions, so access, Activity and hooks are the same as for the app's own pages. Several changes that must all happen or none go in `together(caller, (use) => { … })` (`src/generated/use/together.server.ts`): one transaction, each step with the same checks on the records as they are in it, its line in Activity and what the outgoing entries queue written there too, and the hooks only after the commit. The function it runs is synchronous, never holds the transaction, and cannot pass over a refused step; an incoming call's `claim`, an opaque value only the generated handler makes, is marked in the same commit. Generated code imports custom code only at the declared hook points.

**A caller is handed out.** Access rests on who is asking, so those functions take a `Caller`: a frozen copy of the viewer, made by `src/kit/caller.server.ts`, which remembers each one and the request, incoming call or job it was made for. `currentCaller()` gives one, and so does every hook point that names a viewer (an action, a query, a hook, an incoming call). One built by hand, copied, changed or kept for another request is refused at run time, and the first two by the type check too. `Caller` is a `Viewer`, so code that takes a `Viewer` is called as before. The generated access tests go through these modules for every role; a test of custom code gets its callers from `caller("<role>")` (`src/kit/testing.ts`), which works in a test run only.

**Hook points.** Behaviour that follows a change ("when an order is placed, send a confirmation") needs no construct in the spec: the generated `src/generated/hooks.ts` types, per model, what may run after a record is created, changed or deleted, plus daily jobs, and calls what `src/custom/hooks.ts` (created once) and a plugin's own hooks file put there. A hook runs on the server in the request that made the change, after it is saved, with the viewer who made it; it may use the data functions, so it keeps the access rules; a hook that throws fails the request, though the others of the same change still run and the change stands. Daily jobs run in production a day after the server started, each as the app itself (the caller a timer has, `timer:daily`) and in a run of its own. Jobs and integrations, when they become constructs, generate onto these points.

The adapter lists the app's pages, server functions, API calls, incoming calls, files and sign-in routes in `src/generated/app.answers.json` and `.smithable/answers.json`. Each entry names its source, address, methods and access rule. A custom action is listed when a generated page shows it, and every custom action in an app with a page or a section in code, which may start any of them; each keeps its own access rule. `smithable validate --explain` groups them by role and names the hook points separately. Record, caller and request checks still apply. The production build takes a server function's id from its logical name, and compares the framework's route tree and its function resolver with the list (`src/kit/listed-answers.ts`). A route or function that is not listed stops the build; a listed one that is not in the build is only said, since nothing answers there. `smithable validate`, `verify`, `custom-code` and the release review refuse the same things in the project's files: a server function in the project's own code, wherever in `src/` it is, or in a plugin's folder, and a file that was added among the compiler's own or is not as it writes it. In an app this same version made, `verify` and the release review compare each of those files with what the spec gives now, not with the record of hashes. In an app another version made they compare with that record, and tests are not read for server functions, since a test may take the framework in to stand in for it; in both cases it is the build's comparison, of what the app really holds, that decides. The running app holds to the same list (`src/kit/listed.server.ts`): on the server each route answers only the methods it is listed with, and a server function only when it is listed, both decided after the framework has read the address, so every spelling of it is covered. Anything else is not found. A build has the list in it; the development server reads the file when it changes, goes on with the last whole one while the next is written, and says what the spec does not name. The development server uses its own module addresses.

### 6.5 Drift detection

The compiler records a hash of every file it owns in `.smithable/`. If someone edits a compiler-owned file by hand, Smithable reports drift and offers two choices: **revert**, or **move the change into a custom file or the manifest**. It never silently overwrites a manual edit. For a list or dashboard page's route, `smithable customize page:<page>` moves the edit (other kinds of page are refused in words): when the edit only touched the component, the edited component becomes the custom page and the route is generated again; when it changed loading or access, it explains why the edit cannot move. `generate` suggests this when it finds such an edit. (In the M7 benchmark, one hand-edited route blocked every later operation.)

A copy of one's own does not get later changes, and an update (`upgrade`, or the silent one) says so, once: the record keeps, for each customized page, the hash of the page Smithable would write there now, and a kit file copied to `src/custom/components/` under its own name is compared with the kit file it came from. `.gitignore` and `.dockerignore` are the project's: `upgrade` names the lines a new app's has and this one lacks, and writes none.

Missing custom implementations (a manifest says `custom: true` but the file or export is missing) are also reported as drift.

### 6.6 Migrations

Migrations are written in **drizzle-kit's own format, including its snapshot metadata**, so `drizzle-kit generate` continues seamlessly after a detach. The adapter computes them from the difference between the old and new IR, and uses the operation log to tell a rename from a drop followed by an add. Without Smithable, drizzle-kit's own interactive rename prompts take over. Destructive migrations (removing a column or table) require explicit confirmation.

### 6.7 Conventions of the TanStack adapter

Concrete choices the v1 adapter makes; they are ordinary, documented practice for the stack.

The generator itself is split by concern (`shared`, `schema`, `data`, `actions`, `smoke`, and one module per page pattern under `pages/`). `generateApp` only copies the kit and runs one `SectionGenerator` per part: the app as a whole, sign-in, models, actions, incoming calls, the development door, timers, queries, pages and project plugins. A generator declares the kit files only apps using its part need (sign-in's, each page pattern's through `PAGE_GENERATORS`), and a kit file is left out unless the part that owns it is used. Generated code is assembled from parts, never patched afterwards by pattern matching. A refactor of the generator must leave every example's output byte-identical.

- **SQLite through `better-sqlite3` 12.x** on stable Drizzle. It ships prebuilt binaries, so neither developers nor the container build need a compiler; 13.x dropped them and always compiles from source. Switching to Node's built-in `node:sqlite` is planned once Drizzle 1.0 (which supports it) is stable.
- **Money is stored as whole cents** in integer columns, so amounts never suffer floating-point rounding; the kit converts for display and input. Datetimes are millisecond timestamps, dates are `YYYY-MM-DD` text, choices are text columns with an enum.
- **Migrations are created by the app's own `drizzle-kit generate`** after the schema file is written, and **applied at startup**, which suits a single SQLite instance. Studio applies a change's migration too, its own only: what was already waiting runs first, through the app's own start, which stops at a deletion nobody agreed to. A development database with something added by hand (a trigger, a column) has every change's migration run by that start too, and the change stops when more would go than it is about; a change also stops when `DATA_DIR` names another folder than `data/`. A migration with a parameter, one that begins or ends a transaction and one that attaches another database are refused before they run. Whoever migrates holds `db/migrating.lock`, so one is never applied twice. Data lives under `DATA_DIR` (`data/` in development, `/data` in the container). A server that has migrations to apply first copies the database as it is (`VACUUM INTO db/before-migration.db`). The copy this one replaces is kept beside it as `before-migration-older.db`, for 30 days from when it was made, looked at when the app starts and once a day. That name is one no deploy takes for a copy to put back. A start that runs no migration makes no copy; `smithable deploy` and the hosted service put that copy back when the new version then fails to come up, so the previous version never runs on a schema it does not know.
- **Production** serves the plain Vite build with `srvx` (`pnpm start`); no extra server framework is needed.
- **Per-model code is explicit:** each model gets a module with its UI description, Zod schema (`drizzle-zod` plus format refinements) and `createServerFn` functions containing plain Drizzle queries. The kit components are generic; the generated routes connect them.
- **The file record.** `.smithable/files.json` lists every Smithable-owned file with the hash of what was last written. Regeneration deletes files the spec no longer produces and refuses to overwrite files edited by hand (§6.5). It refuses in the same way where a file it now makes is there already, is not in the record and differs (the project's own, whatever its folder), and it writes nothing while the record is missing from a generated project or cannot be read, since an edit cannot be told from Smithable's text then. `--force` writes in every case.
- **Sample data** is generated deterministically from model and field names and loaded with `pnpm db:seed` (done by `smithable new`).
- **One route tree.** The route tree is written by the router's own CLI (`tsr generate`) after each change, and rewritten by TanStack Start's plugin while the dev server runs. The kit's `tsr.config.json` gives the CLI the same footer the plugin adds (Start's `Register` declaration), so both write identical files and a running preview never leaves the tree changed, which would block the next operation.

### 6.8 Leaving Smithable: `smithable detach`

Because the app is already normal, detaching is a cleanup, not a rescue:

- requires a clean Git tree, so the detach is one reviewable (and revertable) change,
- removes the generated-file headers and the kit's "Smithable app kit" prefix,
- moves the `smithable*.yml` files to `docs/smithable/` as documentation,
- removes `smithable.lock`, `.smithable/` and the dev-database snapshots,
- takes the build's comparison with the list of answers out of `vite.config.ts`, so the project may answer at what it likes,
- rewrites the README without any mention of Smithable,
- leaves the app kit behind as ordinary project code. `src/custom/` is left untouched.

Re-adopting a project after detaching is not supported initially (see §15). The guarantee is verified by a roadmap test (M4): after detaching, a developer adds a field and a page using only the Drizzle and TanStack docs, `drizzle-kit generate` continues the migrations, and the typecheck, build, tests and server still pass (`pnpm test:apps`).

### 6.9 Reading in batches, and taking uploads

Generated data modules offer `candidateIds`: newest-first keyset batches of at most 200 parent rows, retaining the same read scope, reference visibility and per-row projections as lists. An optional row predicate runs before the fifty-id result limit; sparse predicates can still scan the table. Development move candidates and reference choices use this path. Related aggregates can still load many children; split summaries remain a separate linear path. These are query-shape improvements, not a total memory or execution-time sandbox.

Relation filters, including explicit `pick: list` and numeric-id titles, retain complete options below 200 visible records and switch to existing bounded search above that threshold. Selected permitted ids (at most 100 per request) are fetched independently of the first search page. Composed names are matched after reference visibility checks in bounded parent batches; sparse name searches can still traverse the table. Small lists keep their existing chip options; large searches keep selected values across reload.

Request upload admission uses `reserveUpload`, which refreshes expired byte counts in a worker rather than scanning on the event loop. Refreshes are shared per directory and queued to one scanner per process; each scanner has a 64 MB JavaScript heap and a 30-second deadline. Writes, deletes and partial-write failures change a revision; a changed scan retries at most three times, then refuses admission. Committed bytes and active reservations remain separate. Deletes subtract their known size from a cached count so existing reservations can finish. Upload bytes are staged outside the uploads tree and atomically renamed after completion. A failed partial write is removed without invalidating other admitted holds; a pre-existing corrupt deduplication target is refused. Unavailable counts refuse admission with the existing file-error contract. Legacy synchronous `roomFor` and unreserved save helpers remain for trusted seed and custom code; they are not the generated browser/API/mail admission path. Files changed by other processes need independent coordination, and this is not a filesystem quota.

Request bodies are bounded while reading, rather than after buffering. Browser uploads, API JSON/files and incoming calls use the same byte reader with a total deadline and request-abort cancellation. Missing lengths reserve the upload maximum, invalid declarations fail before admission, and actual stream bytes cannot exceed either the declared reservation or the route maximum. Incoming mail with attachments allows 135 MB of encoded body (ten 10 MB attachments plus encoding and envelope); other incoming calls allow 1 MB. These bounds do not replace container memory or filesystem quotas.

Incoming attachments carry the same field- and uploader-scoped receipts as browser/API uploads. Failure cleanup revokes only that request's claims under the SQLite writer fence, then checks other pending claims and committed references before unlinking deduplicated bytes. Receipt validation still occurs in ordinary generated data mutations.

## 7. Implementation index

The index maps each semantic concept to its code: `concept ↔ files/symbols ↔ routes ↔ DB tables ↔ UI elements ↔ tests`, plus the concept's free text.

- Its generated part is a **list written by hand** beside the generator, not a by-product of generation: the adapter's `implementationIndex` names the files, symbols, routes, tables and tests of the app, each model and field, each custom action and each page. Custom files are covered by light static analysis: exported symbols, imports of generated symbols ("uses"), `// implements rule` markers and test names. The same analysis gives each rule its status (§2.3).
- It lives in the engine package `@smithable/index` (browser-compatible; the host passes in the files).
- It is disposable and **computed on demand**: building it for the example apps takes milliseconds, so it is never stale. It will be stored (JSON, later SQLite) when size or query needs justify it.
- The CLI's verification command uses the exported `findTests(index, concept)` query to choose tests for changed concepts. The `inspect`, `findImplementation` and `conceptsAt` helpers are internal to the index package. `smithable inspect <concept> [--json]` looks up and prints a concept from the index. An element picked in the preview names its concept itself (§10.3).

## 8. Change pipeline and safety

```text
operation(s) → validate → write manifest → compile → migrate (dev DB) → data counts
            → [typecheck] → checkpoint → [tests] → preview reload
```

- **What runs, and the result says so** (§4, docs/design/change-verified.md §3). Every change (an operation, a batch, an undo of a change before the latest) runs spec, generate, migrate and data: the values of each stored column of the models it touches, counted before and after, must hold apart from what it set out to remove, or the change rolls back. Before it, the spec is compared with the newest migration's snapshot: a model or a field renamed or taken out by hand is refused, by `generate` too, with the operation that does it, and so is a new required field with nothing for the records already there; the operation that adds one asks. So is a section taken out by hand that the kit keeps a column or a table for with something of the app's people in it (a trash, which records wait for their payment, what people saved): the list is explicit (`sectionsGone`), so the kit's queues and what a companion file decides are not on it. The type check and the app's tests run only at depth `tests` (`smithable op … --verify tests`, `smithable verify --depth tests`): the type check before the commit (a failure rolls back), the tests that name what changed after it (a failure is kept, and undo is one step). The rules an owner keeps run after every change, in the background once it is committed (below). Browser checks are sampleusers' report, handed over with `smithable verify --record`. The result is kept per revision and place in `data/.smithable/verified/<commit>-<where>.json`; a failure before the commit keeps nothing, and a later revision inherits nothing. `smithable undo` of the latest change is a revert and a snapshot restored, so it runs none of these checks; `smithable verify` on that revision says so. Studio (docs/design/change-verified.md §5) shows the result kept for a change as one line under Smith's line for it, which opens the checks and what it did, and "Test it" runs the next depth on the newest revision (`/api/verified`, `/api/verify`); an undo there gets a result for its revision, the spec checked and the rest said not run. A proposal shows what it will do to the records there now above Apply and is tied to the revision it was made against: when the app moved, Apply refuses it and shows what it does now.

- A failure at any step up to the checkpoint rolls back to the previous checkpoint automatically and reports the error. The files as they were are first kept on a ref the message names (`refs/smithable/failed/<id>`), so what someone else wrote in the project meanwhile is not lost; when they cannot be kept, nothing is put back. During theme Apply, if a newer external source or unrelated file appears, the host preserves it and reports an incomplete rollback for inspection instead of discarding it.
- **Cooperating project writers** serialize by canonical project path. An in-process promise queue precedes a separate SQLite coordination lock, `smithable-lock.db` inside the project's own `.git`, or `data/.smithable/lock/project.db` while it has no repository; it never locks the app database or stores project state there. No environment variable moves it, so two processes always meet at the same one. Where project code runs as a user of its own (`SMITHABLE_PROJECT_UID`), the lock stays in a private per-user folder under the temporary folder, since the project could put a file of its own in its place. The wait for another process is a try every 100 ms with a timer, for ten seconds at most, so Studio goes on answering. The refusal says what holds the project and since when, from a note beside the lock. A coder says so itself (`sayLongWork`), and a writer of the same process is then refused after ten seconds too, where it waits out any other change. Sync Undo refuses promptly when a request owns the turn. Source revision checks include the project's own Git HEAD, raw companion/theme/translation/sample-user bytes and file sets; a parent repository is never used as the app's history. Unchanged Apply creates no history. Initial history for a real first change is verified separately from working source bytes. Redo rechecks a fresh revision inside the same queue. Theme Apply stages only known source/generated/tool output and detects unrelated external files.
- **Checkpoints use Git.** An operation requires a clean working tree, so it can be undone on its own. Each applied operation becomes one commit (`smithable: <description>`) containing the spec change, regenerated code and migration. Only what the operation wrote is in it: a file someone else edited or created meanwhile stays uncommitted. Undo reverts the most recent operation that is not undone yet, as a new commit, so an undo can itself be undone. It puts the files and the database back behind the marker every operation has, before its commit: what a kill cuts off, the next command puts back first, and a way back that fails is tried again before anything else (`op-recovery.ts`). Before the newest change is undone, the records added or edited since are counted and asked about: the database is compared with the copy from before the change on which the migrations applied since have run too, so what they wrote is not counted (`migratedCopy`, database.ts). A change that touched neither the database's shape nor a row says so in its commit when it is made, and its undo leaves the database as it is and asks nothing (`leaves-records.ts`; in doubt it counts as one that did). Redo runs the undone change's recorded operation again, with the pictures it brought from its own commit, and asks at every loss, since records may have been written in between (`redo.ts`). Some operations are the host's own, since they read what only a host has: a version applied (`restoreVersion`), another picture from the library (`reloadPicture`), new sample records from a model (`reloadSamples`) and a page's code made one's own (`customizePage`). They are not in core's registry; each gives the layer the files it ends with (`FilesPlan`, op-plan.ts) and is recorded, worded, undone and redone like any other. What the library or a model gave is not asked for again: Redo takes it from the history. **A written migration is never taken away** (2026-12-24): a published app may have applied it, and the project cannot know. When the operation wrote one, the undo keeps it and writes another that takes it back, a rename as a rename; every other file is as it was, and the development database is its copy from before the operation, brought up to date (`undo-forward.ts`). A published app that has run neither leaves both out, and it is the app's own start that knows this. So where the undone version has a start from before that rule, the undo keeps the newer start and the generated files it imports, recorded as Smithable's own (`undone-start.ts`). Before the commit the version's type check has to pass, and the start has to take a database that stands before the change through both migrations with nothing asked and nothing changed. That is tried on a copy in the project's data folder, which is removed afterwards. When the two do not fit, or one of those files was edited by hand, everything goes back and the undo asks. **What a version deletes in a published app is agreed to first** (2026-12-28): the undo of a change that added a field asks, `smithable deploy` and the release review name the tables and columns the pending migrations drop (`publish-drops.ts`), and the app's own start refuses to delete one that holds something until `MIGRATION_DELETES` names it for that very plan (the migrations it has run and those to come, by their contents), once (`db/agreed-deletes` beside the database, which a restore leaves alone), so no way of publishing goes round it. **What it changes in saved values is agreed to record by record** (2026-12-28): a migration says in a comment for each column whose values it converts or renames (`-- Changes {…}`, `changeLines`) which records lose theirs, by the rule that converts them (`valueCheck`, convert-values.ts), and the app's start compares every such record before and after, in the migration's own transaction (`src/db/changed-values.ts`); a total would hide a lost value behind a filled one. The agreement carries a mark of the records and what they had, and a column no line speaks of counts every value that is not as it was. **An undo's migration says in its first line which ones it takes back** (`-- Takes back 0007_x`, 2026-12-25), when it gives back the very tables from before them and no other migration stands between. Wherever a database is brought up to date, in the project and at a published app's start, such a pair that is still to come in whole is listed as applied and not run (`taken-back.ts`, and the app's own `src/db/index.ts`), so the records stay as they are; everything else is run in its order. An undo with nothing to change in the tables, of a change that only gave records other values, writes its migration all the same, with a statement that touches no record (`nothingSql`, T5801). With another migration between, all of them are run, and the undo says first which values do not come back. A required column that comes back gets the field's default or an empty value for a published app's records, and lets them be without where no value means empty (a date, a picture, a reference, a unique field); a table rebuilt later keeps such a column so (`loose-columns.ts`). The diff is always viewable. An earlier change (`smithable undo --change <id>`, Studio's X on any change, 2026-10-17) is reversed as a new change through the same pipeline: its spec files merged back three ways by git (as the change left them, as they were before it, as they are now), with the pictures it wrote, and those files validated, regenerated and migrated forward, the names it gave going back as renames; refused when the merge does not apply (a later change edited the same part, or replaced the same picture), when nothing of the change is in those files (an import, the app's own code), or when the spec after it is invalid, which is the dependency check (the validator names what a later change still needs); a column lost with it asks first, and so do, with their number, the values of a field whose type goes back and the records that hold a choice that goes (left empty, or given the field's default or else its first choice where it may not be empty; `heldBeyond`). No snapshot is restored for an earlier change, since that would lose the records written since.
- **The repository is the app's own.** It starts at the app's folder. An app made inside another repository (the first steps in the README make it inside the clone of Smithable) gets its own at its first change: otherwise its changes and undo would be commits in that repository, and that repository's other edits would stand in their way.
- **Data comes back too.** Before migrating, the dev database is copied with SQLite's `VACUUM INTO` to `data/.smithable/snapshots/` (ignored by Git, like the rest of `data/`), and the commit records which snapshot belongs to it. Undo restores it, and so does a change that fails, with SQLite's own backup into the database file that is there: an app that has it open reads the copy at once and goes on writing to the same file. A change that fails before its migration or its own rows are in restores nothing, since each of those is one transaction that takes itself back: what people entered in the running app meanwhile stays. After that the tables have changed and the database goes back whole, and the message says how many records entered meanwhile went with it. A change cut off by a kill is put back by the same rule: its marker says when a write beside the migration was about to be made (an import's rows, new sample pictures, a sample person's sessions, an undo's copy), and the tables tell the rest. A copy that a message names to a person stays when later changes clear the old ones: `cut-off-<id>`, the database as a cut-off change left it, and `failed-<id>`, from before a change that could not be put back; the five newest, for 30 days. Where putting a cut-off change back fails and is tried again, a later try takes a copy of its own (`cut-off-<id>-2` and on) when the database is no longer as the newest copy has it, an earlier copy is never written over, also not by a try that was killed and whose copy comes late, and nothing goes back that could not be copied first. While that change waits, the cleaning leaves the first and the newest of its copies whatever their number and age. Before the database goes back, the marker gets a number for this try beside that of the copy it made, and the database gets the same number with the snapshot, in one transaction (SQLite's `application_id`): a try killed after that is seen by the next one, which leaves alone what is entered since and names that try's copy. Once the copy is made the question must still be the one agreed to; otherwise it is asked again, and nothing goes back. The restore writes over nothing that is not in that copy: it compares the database with it, and looks once more while it holds the lock; where there was no database, that there still is none. No restore, an undo's and a failed change's too, writes anything once the process that started it is gone: it looks at that before each attempt and again inside the lock, so it never comes in between a later change, and what the app wrote after a kill stays. A process that ends between that last look and the commit changes nothing: nobody else can write in that moment, so the commit is the one it would have made just before, and the number in the database tells the next try which copy was made of what went. Whatever else a change does as the project's own user is under the same rule (`stopIfAlone`): files, imported records, ended sessions, a snapshot and the cleaning of old copies. It looks before each write, and in a transaction once more before the commit; a file has no lock to look under, so there the moment between the look and the write is left. A child that stopped for this adds a line to `data/.smithable/late-children.log`, since nobody reads its answer. A theme Apply may commit while a cut-off change waits: before it commits it writes into the marker the tree it is about to make, and the change then goes back from that commit, known by its parent and that tree, so the theme stays; the cleaning after the theme leaves the snapshot it goes back to. When that cannot be written, or the change left files that are not put back yet, which the theme's commit would take in, the theme is not applied. Any other commit made meanwhile leaves nothing to put back, as before. A cut-off change goes back when the next one starts. Where records were entered since, that one asks first (`--yes`, an agent's plan, or Studio's own dialog), also where a proposal from Ask was agreed to; a run that sets the project up asks nobody, goes back and says so. Where the change left the project's files so that they cannot be read, Studio serves that question alone at its own address (`studio-open-question.ts`): its page, the question and the answer, with every other request refused and no preview started, until the change has gone back, whether the answer came there, in another tab or in a terminal; Studio then starts as usual at the same address. Kept as it is, nothing is written and the question stays.
- **What never ran is not run to be undone.** When all that the development database has yet to run is what the change being undone wrote (an upgrade whose deletion nobody has agreed to), undo works from a copy made now, not from the one before the change, so what was entered since stays. Its migration takes the change's back, both are tried on that copy, and then both are listed as applied and not run. If the two would not cancel out exactly, the undo stops and everything goes back. When something else waits beside it, the undo is refused, with the names of the changes that wait.
- **Migrations never ask.** Renames become a custom migration with `RENAME COLUMN` (and the schema snapshot is updated to match), so drizzle-kit never has to ask whether a dropped and an added column were a rename. The same migration carries along the kit's rows that go by the model's or the field's name (`NAMING_TABLES` in the adapter's `migrations.ts`, where a new kit table with such a column is added); for a rename made before that, `smithable upgrade` reads it in the app's own migrations and adds one that does. Other changes use drizzle-kit's normal generation. The migration is applied to the dev database immediately.
- **A kept rule never follows the rule it checks** (§3.5). After every operation, core follows a renamed model or field in `smithable.kept.yml` and makes a right fingerprint again; a rule that lost its role, model or date, or whose date is now on another kind of record, loses the owner's yes, whatever did it (`settleKept`). The undo of an earlier change and a version applied go through the same step. `forecastKept` works out from the spec alone what each answer would now be: before Apply the consequences name the answers a change turns, or ask about a deadline moved to a moment nobody answered. The forecast is made again each time and never stored, and it can only take a pass away, never give one. The rules are run by a check of their own, `kept` (docs/design/keep-checking.md §4): each commit a writer makes (`withProjectMutation`) starts it in a process of its own, which clones the revision into a scratch folder with the installed packages, writes one generated test per example there, and refuses every connection, name lookup and child process. One such process checks at a time for a project (`data/.smithable/kept-turn.json` says which): one started meanwhile leaves its commit to it and ends, and it goes on with the newest. Its result has a file of its own beside the revision's other results, under a lock of its own, so no writer waits for it, and only the run of a revision that started last writes it. It never rolls back, and the hosted service does not run it yet.
- **Destructive changes need confirmation** (`--yes` on the CLI) and say what they affect, e.g. "this deletes the phone column; 8 of 8 customers have a value for it". So does any change that takes away a role people have, with how many have it (`rolesTaken`). Making a field required is refused while rows have no value for it.
- **Required is held by the app, not by its database.** A published app may have records without a value that the project does not know of, and it must start all the same. So the column of a field that is made required, or added required to a kind of record the app already has, gives up `NOT NULL` when the field has no default: those records stay without, and no value is made up for them (`requiredFills` in the CLI). A column made with its table, or whose field has a default the records can get, keeps it. The model's schema (`<model>.schema.ts`) asks for the value in what forms, the app's API, imports and standard actions send. Every other way in, the app's own code in `src/custom/` and combining records into a new one among them, meets the check where a record is made and changed (`checkCreate` and `checkUpdate` in `<model>.server.ts`): a required field without a default that is given no value is refused with the field's name. A change is refused only when it takes away a value the record has, so a record from before can still be changed. An empty text is a value there; the schema's other rules are not asked of own code.

## 9. AI layer

### 9.1 What AI is allowed to produce

1. **Operations.** Structured output constrained to the operation JSON Schemas (grammar or JSON-schema constrained decoding). This is the common case.
2. **Manifest free text.** Proposed `description`, `intent`, `rules` or `examples`.
3. **Custom code.** Edits restricted to the custom files of specific concepts, with the generated contract as the interface. When AI implements a rule, it must also write a test that names the rule, so the rule can reach **Implemented and tested** (§2.3).

A drafted app's pictures (the landing page's hero, its mark, a few sample pictures) come from the Smithable image library by its tags, chosen in `@smithable/ai` from the index the host fetches and caches; offline, the app starts without pictures. They are made with an AI, so each carries `generated: true` (the content file's pictures, the sample files' and the seeded record pictures' JSON), and the kit's `AiMarked` labels a picture so marked where it is shown whole (AI Act art. 50); the flag is data, so a maker's own pictures are labelled only when the maker sets it. Each placed picture also records its kind (`ai-realistic`, `ai-drawn` or `photograph`; docs/design/picture-kinds.md) where it records `generated`, and the kit puts it on the mark as `data-kind`. `aiBadge` in smithable.ux.yml (presentation) is unsaid by default, meaning each picture by its kind: a realistic one (or one without a kind) is badged, a drawn one is not; `true` badges every generated picture and `false` none, which the theme's CSS applies. The owner is the deployer who answers for disclosure: switching the badge off while a realistic picture is placed needs an acknowledgement, checked by core against the content file and by the host against `public/images/pictures.json` (the `ai-badge-off` effect), and the default is the same wherever the app is hosted.

AI never edits generated or kit files.

### 9.2 Routing

| Tier | Handler | Example |
|---|---|---|
| 0 | Generators: explicit operations (UI controls, CLI) and a phrase grammar over the request (`matchRequest` in `@smithable/index`: a request worded like an everyday change becomes operations when every name in it resolves to exactly one concept, else it goes on to a model) | The "required" toggle; "Customers should have a phone number" |
| 1 | Local model, where available (CLI, self-hosted; possibly in-browser later) → operations | "Customers need a mobile number" |
| 2 | **Smithable model**: a small, cheap model (EU-hosted in the beta) → operations, pattern and theme choices | The same, for hosted users; "make it feel friendlier" |
| 3 | Frontier model (the service's, the user's own API or Claude Code; via an EU region where the policy asks for it) | Custom action logic, new custom components |

For hosted users, who have no local model, tier 2 is the main AI tier. It starts as an off-the-shelf open model on an EU provider's hosted endpoint (for example Mistral, Scaleway or OVH), and is fine-tuned later once curated and consented data exists. Because every tier speaks the same operation schemas, swapping the model behind a tier never changes the product.

The system escalates only when the lower tier is unavailable, fails validation, returns no valid operation, answers that no operation can do it while a stronger tier is allowed (a small model's "cannot" is not the last word), changes nothing or something else than the request names, fills in a stand-in such as "placeholder" for a text, or the task needs custom code. A step is a model, not an address: a provider may name the stronger model behind its address and where it runs, which the AI policy checks by itself, repair rounds included; one whose location is not said is asked under `best-available` only. When the policy is what stopped a request, the answer says so. A question from any tier goes to the user as it is: asking is cheap and never a guess.

**Questions about the app** ("who can delete orders?", "is the schedule public?", "what is a customer?", "where is the total used?", "what happens when I delete a customer?") are answered, never applied (`docs/design/studio-v2.md` §4). Tier 0 answers the common shapes from the spec and the access rules (`answerQuestion` in `@smithable/index`, with the same name resolution as the phrase grammar); a question it cannot read goes to the model with the app's context, whose answer kind is `answer` (one to three sentences, constrained by the schema like the others). The proposal kind `answer` carries the text and the concepts it is about; `smithable ask` prints it, Studio shows it under the change box, and nothing is traced, since nothing changed.

### 9.3 Context construction

Before any model runs, word matching over the manifest shortlists the likely concepts, so even a 1–3B local model only chooses among a few candidates. A **context builder** then assembles the smallest useful slice from the manifest, the index and (only for custom code) the relevant source files: the request, the relevant concepts with their free text, available operations, and the implementation slice needed for that tier. Every tier gets the same semantic slice; escalating a tier never means adding unrelated project data.

The context builder is `buildContext` in `@smithable/index`; `smithable context "<request>"` shows the slice a model would get. Besides the shortlisted concepts, every slice carries the references between records (Message.supportCase → SupportCase), since a request seldom names the record it reaches through one (T3269). Shortlisting is deterministic word matching (names weigh most, weak matches are cut), without embeddings. Token counts are estimates (about four characters per token), good enough to compare contexts and budgets; each context and MCP call is logged to `data/.smithable/token-log.jsonl`.

What a model is offered depends on where it runs (`promptFor` in `@smithable/ai`). A hosted model pays per token, so it gets the context, the arguments of only the operations that can be about the request's concepts (one that changes an existing model, field or page only when the context has one; operations that create something or work on the app as a whole always), and the others by name, since a request in other words than the app's matches few. A local model pays no tokens but prefills slowly, so it gets the same system text and the whole operation list every time, a stable prefix its server keeps in its cache, and only the context after it. Either way each operation is listed once, and a coder, who runs none, is told of none; a test holds the largest example's change request under 85,000 tokens as the engine counts them. The answer is constrained to a strict JSON Schema built from the offered operations' own argument schemas, so a constrained model cannot misname an argument or leave a required one out; a server whose JSON Schema support stops short of it gets a simpler schema of operation names, once, and keeps it.

For each AI call, record (locally) the semantic-context tokens, implementation-context tokens, model, tier, operation type and whether escalation happened. Project content is never collected for analytics without explicit permission.

### 9.4 Confirmation over self-reported confidence

Models are poor judges of their own confidence, so Smithable does not rely on self-reported scores. Instead:

- Proposed operations are shown in readable form ("Add field `mobilePhone` (phone) to Customer") before they apply, and wait for the person's Apply.
- If the model returns several candidate interpretations, or none validate, Smithable asks the user or escalates.
- Low-certainty inference never mutates the app silently.
- A model's plan that takes away a create, read or write a role, each person (their own records) or visitors had goes back to the model once; still taken away, it is put to the person as its own question, never only listed with what else the change touches. The request's words are not read to excuse a loss: a loss asked for costs one click (`lostAccess` in `@smithable/ai`, T3269).
- **A yes to who sees what is bound to the question that was asked** (`packages/ai/src/access-answer.ts`, T3291). Each option of such a question carries what it stands for (the losses it accepts, the records it opens or keeps closed, a renamed model with what it was called) and the spec and access it was asked about. Only the host keeps that, with the question's id; the page gets the words. Studio sends the option back with the id, and it counts only when that question is the one open, the request is the one it was asked about and the option is one of its own. It then goes with the next question of the same request. The words of a request are never read as an answer, so "I reject this option (Yes, …)" opens and takes away nothing. After a change to the app the question is asked again. `smithable ask` asks in the terminal and takes the answer there; with `--yes` or without a terminal nobody is asked, so such a plan changes nothing.
- A plan that opens a page to visitors and leaves the records it shows closed to them is one question, by the validator's own rule and without another model round: open those records for reading too, or keep them closed (`visitorGap` in `@smithable/ai`, T4654). The yes names the records and counts for those only; the read step is then added by rule. It is asked last, after a plan has passed every other check. Records are never opened silently.
- What the validator warns about visitors is said in plain words (`visitorWarnings` in `@smithable/core`): the ones a change would bring, in Smith's answer and under what else it touches before Apply; all of them again before Publish. When a plan changes who may do what, the model's own note is left out, since the operations and these lines already say it from the plan.

### 9.5 Providers and policy

- Provider interface with implementations for: **OpenAI-compatible** (covers Ollama, llama.cpp, vLLM, Mistral and most EU hosts), **Anthropic API**, and **Claude Code CLI** (spawned headless, confined to the project directory; Smithable never reads or copies its credentials).
- **Policy** (`local-only`, `eu-only`, `best-available`, `custom` allowlist) is enforced centrally in the provider layer, not by each caller. An organization can pin the policy. **Where a model may run is a setting** (decided 2026-10-04): with nothing said the policy is `best-available`, the best model configured wherever it runs; `eu-only` keeps a project to local and EU-hosted models and `local-only` to the machine or its private network. Until that decision `eu-only` was the default. A model whose location is not said, and not known from its address, is unknown and runs only under `best-available`. smithable.eu, when it exists, is the edition where `eu-only` and EU-only infrastructure are always on.
- **Integrations follow the same line.** What Smithable builds in and chooses the provider for (mail, later text messages) uses an EU provider wherever a good one exists, and on smithable.eu always. A connection to a service someone names (their issue tracker, their payment provider) is that service, wherever it runs: nobody wants an EU stand-in for the tool they already use.
- Local models: use an existing small open model with optional download; never bundle weights. The Smithable model (tier 2) is later fine-tuned on (request, semantic context, accepted operation) triples from curated, synthetic or consented data, and may be published as open weights for local use.

- A proposal is dry-run with `applyOperation`, repaired once with the error, then escalated. Every proposal is shown first, in the summary's words, and waits for Apply (Discard, Change it in the forms, or Refine it in a few more words); one that leads to custom code says which file a model writes. Undo takes an applied one back. Every AI commit carries a `Smithable-AI` trailer (tier, model, tokens, cost). Details: [as-built.md](as-built.md#m12-smithables-own-ai).
- A request only a part of which can be done ends in a plan, not in a half offered as the whole ([design/honest-plan.md](design/honest-plan.md)): each model names what it leaves out, a stronger one gets those parts by number, and a part counts as settled only when that model's answer has the step it names. The plan says what can be done, what cannot, and what custom code would take; its possible part becomes an ordinary proposal only when the person asks for it. A new action without code of its own does no part: it is named as left out, with the action as the custom work. Building the rest is a second yes, offered where a coder is set up and allowed: the operations that add its places and the code of each are made in one copy and become one commit when the type check and the tests pass with all of it, or nothing. Failing the checks is never a part that cannot be done: it ends as failed.
- A coder drafts custom code in a disposable copy of the committed project, with its own copy of the installed packages. Smithable checks the draft against the allowed area, applies the allowed changes to the live project under the mutation lock, and keeps a checkpoint only if the type check and tests pass. Details: [as-built.md](as-built.md#m13-custom-code).
- Project plugins (§5.1) load in the CLI and in Studio's tab; a plugin's generator writes only `src/generated/plugins/<key>/**`. Details: [as-built.md](as-built.md#m13-teach-smithable).

### 9.6 External agents via MCP

Smithable ships a local **MCP server** (`smithable mcp`). MCP (Model Context Protocol) is an open standard that most AI coding tools support: Claude Code, Cursor, VS Code, Codex and many local-model clients.

- **What it is.** A subcommand of the open-source CLI. The user's agent starts it as a local process and talks to it over stdin/stdout. There is no network service, no account and no cost.
- **Tools exposed.** The semantic operations (`smithable_add_field`, …), `smithable_context` (the context builder, §9.3: where agents start), `inspect`, `validate`, `test`, `verify`, `customize_page`, `apply_version` and `undo`. Tool schemas are the operation JSON Schemas, so there is one definition for the CLI, Studio, the internal AI and external agents. `smithable_validate` is `smithable validate` itself: the same findings, custom code, privacy page, pictures and films included, and the same verdict. A destructive operation, or an undo that loses something, is refused with what it does and the name of that plan, until it is called again with `confirm: true` and the plan, which the agent should only do after asking the user. A yes without the plan, or after the app or its records have changed what would happen, is asked again. `detach` is deliberately not a tool: leaving Smithable is the user's decision, not an agent's. The server's instructions tell agents to change the app through the tools and never edit generated files; child processes write to stderr, since stdout carries the protocol. An operation and `smithable_verify` answer the change's result (§4, docs/design/change-verified.md) as the tool result's structured content beside the text, and the instructions say a check not run is never passed and a passed deterministic check is not a test of the app. Every tool call's input and output size is logged to the token log (§9.3).
- **Why.** Any agent can change the app through operations instead of reading and editing the repository. This delivers the low-token benefit before Studio exists, and it works with whatever model the user already pays for.
- **Agent guidance.** Every generated app includes an `AGENTS.md` (kit zone, updated with Smithable) explaining the ownership zones, where custom code goes, and to prefer Smithable tools over file edits, plus a `CLAUDE.md` pointer and a `.mcp.json` registering `smithable mcp` (both scaffold: the project's once created). `smithable detach` removes them.
- The operation pipeline (§8) applies unchanged: validation, checkpoints, tests and undo.
- The hosted service offers a **remote MCP endpoint** with the same tools, so Claude.ai, ChatGPT and other agents can work on hosted projects. The local server never depends on it.
- **Over HTTP (M15).** `smithable studio` also serves the tools at `/mcp` (the SDK's Streamable HTTP transport, stateless), and a tool call refreshes the open Studio, so an agent's changes appear there as they happen. The hosted endpoint is this, behind the service with a per-project token. On this machine Studio answers only requests addressed to `localhost` or `127.0.0.1`, so a web page cannot reach its API or `/mcp` through DNS rebinding. Its pages may not be framed by another site (`frame-ancestors 'none'`), and applying a described change names the proposal it was shown, so a newer proposal made elsewhere (another tab, another session on a shared workspace) is never applied in its place.

### 9.7 Change trace

Every change records and shows how it was handled:

```text
Added "phone" to Customers      generator        · 0 tokens   · 40 ms
Made the dashboard friendlier   Smithable model  · 820 tokens · €0.0004
Added churn scoring             frontier model   · 6.1k tokens · €0.03
```

- Each entry shows the tier, model, tokens, cost and duration. A running total shows usage against the plan's allowance.
- **Comparison with conventional AI builders is shown only as a labeled estimate** derived from the benchmark measurements (roadmap M7), never invented per change. The M7 baseline ([report](benchmarks/m7-report.md)): a coding agent editing the repository used about 350k–1.4M tokens (median about 400k) and $0.35–1.07 per small change; the same agent calling Smithable's operations about 110k tokens ($0.13); a deterministic operation none.
- A model's several changes for one request show as one line written from what they did ("Added membership expiry; restricted booking cancellation"); the request itself is shown when the entry is opened. An opened change says what its undo puts back: the app's files always, and the dev database's records too only for the newest change that kept a snapshot.
- A person can name a change as a **milestone** to find that point again: an annotated Git tag `milestone/<slug>` on its commit, its message the name, so it stays in the project's history (`packages/cli/src/milestones.ts`). A change has one name at most; an empty name takes it away.
- Every change has a **number**, #1, #2, …, in the order made (docs/design/ask-flows.md §8): a `Smithable-Change: N` trailer, one more than the highest in the history, written where every change commit passes through (`git()` in `packages/cli/src/git.ts`) under the project's mutation lock, an undo's revert included. Undo never rewinds the history, so a number is never reused. Changes shows it first on each line and who undid it; `smithable undo 12` and `12..14` undo by number by the same rule as the X. Smith reads requests about the history by rule, no model (`apps/studio/src/history.ts`, `builder/HistoryFlow.tsx`): what have I changed, undo the last change or a number or a line by its words, after one confirmation built from the undo check, and milestones. The Changes window is the detail view, closed by default and opened from Smith's answers.
- **Smith hears and speaks** (docs/design/smith-speech.md): the host's policy layer returns where speech may go beside `ai` (`speech`: `browser`, on the device only under eu-only; `service` on the hosted service; none under local-only or an allow-list), and Studio offers only those. Step 1 is the browser's own recognition and voices (`apps/studio/src/speech/`): a mic held or clicked once, Ctrl+Shift+Space held, sound on from the start with Smith's greeting saying how to stop it, Esc stops him, one tab listens at a time; what is heard goes into the box like typed words, and only the transcript is kept.
- The trace is part of the product, not only the demo. It explains bills and builds trust. It is stored with the project's history and contains no project content in analytics unless explicitly permitted.

### 9.8 Starting from a sentence

`smithable new "a booking site for a yoga studio"` (or the Builder's first prompt) uses a model **once** to draft the initial project: models, pages, page patterns, theme and sample data, expressed as a batch of operations. The user confirms the plain-language summary, the operations are applied, and everything after that follows the normal routing. Without a model, `smithable new` offers templates instead.

As built (M15.5, [design/first-build.md](design/first-build.md)): before the draft, one cheap call to the smallest allowed model reads the description, picks the starter that is the best example for it (the neutral `records` starter when none fits), and asks at most three questions when the description leaves the app's shape open; the answers are folded into the description. The draft then comes as a batch of operations from an empty app with the starter's access default, the starter's spec given as the example of shape to reuse (the default; `SMITHABLE_DRAFT=files` keeps the earlier form, whole spec files adapted from the starter with errors back as the exact diagnostics), the operations its guidance names (and those it cannot do without) each answered against its own argument schema so the grammar cannot go wrong, the others offered by name and summary only, the same list for every draft so it stays one cached prefix (their argument schemas were most of what every draft sent), one of those refused going back once with its arguments: slips in the field shorthand are mended without a model, an operation refused for what it names is sent back with its reason together with the others refused, and extras that still fail (a text, a colour) are dropped rather than the draft. `setApp`, `setDefaultAccess`, `setRoles` and `setPublic` exist so an app's frame can be built from operations at all. Measured in [benchmarks/](benchmarks/) (`draft-modes-*.md`).

**Before any model** (2026-10-05, [design/first-build.md](design/first-build.md) §2.9): each starter has a description of its own, in words a reader without a model knows (`packages/ai/src/starter-descriptions.ts`; a test holds each against its starter). A description that is one of those is that starter, and a small edit of one (a known kind of record added, a page taken out, closed to visitors, by invitation only) is the starter with those operations applied. `smithable clarify` then asks nothing and `smithable new --describe` calls no model. Anything else goes the way above: another subject, a word the reader cannot place, a wish, a choice about what to open, another language. The reader (`read-description.ts`) starts with every decision unknown and never guesses; `scripts/bench-read.mjs` measures it against descriptions with known answers.

Where the questions are asked: the CLI asks them in the terminal (`--answers "a; b; c"` answers them, `--yes` skips them); the hosted service asks `smithable clarify --json` in a one-off container and shows them as a second step of its form, then starts the workspace with the answers. There is no silent fallback: when no draft could be made, the reason is told (the CLI prints it; a hosted workspace writes it to `data/.smithable/notice.txt`, never committed, which Studio shows once at the top of Builder (each read of `/api/project` carries it until Builder acknowledges it) and keeps as `fallback` in every read of `/api/project` while that app is there, so a check or a later look still sees why), and the chosen starter is used with the description kept for the change box.

A starter (an example in `examples/`) may carry its own custom code under `src/custom/` with its tests, e.g. the CRM's customer merge, so a demo's custom action works. `smithable new` writes it for the plain starter only; an app drafted from a description gets the generated stubs, since the draft may have changed what that code relies on.

This is the one step that needs a **capable model**: it requires world knowledge (a yoga studio needs classes, teachers and bookings), design judgement and good copy. Small models only classify the request into a template. Three things keep it cheap:

- **A spec is far smaller than code.** The output is a compact spec (roughly 2,000–4,000 tokens) constrained by the spec's JSON Schema. The generators then produce the code.
- **It runs once per project.**
- **It starts from the closest template** (picked by a small model), so the capable model customises instead of designing from nothing.

It uses the strongest model the AI policy allows, typically a mid-size Smithable model or a frontier model. Which one gives the best first builds per euro is measured in M12, not assumed. Everyday changes afterwards use the normal routing (§9.2).

Website first builds use the same generator with a versioned facts bundle. Source prose and original image bytes remain private input, separate from the facts-only model description. A host installs a bounded, digest-addressed input through the CLI; the generation receipt binds that digest and the CLI consumes the input before project tools run. Visible output receives a source-overlap check before compilation. Imported and library images have a project provenance manifest, and factual-image release review binds both asset bytes and presentation. Sample-mode original provenance uses opaque source handles, with raw addresses confined to private input. The host independently enforces its own approval record. The default website input has a separate model projection: deterministic personal-detail replacement runs locally before any model, with a private keyed mapping reused by output checks. Final compiler artifacts are compared with the trusted compiler output and a second in-memory pass neutralizing only the typed app name, the explicitly supplied local administrator, the app's time zone, and the description of a library picture at the places the build put it; other occurrences have no identity exemption. The app's name is kept exactly, at `app.name` alone, when it is the site's own business name or, before that, the `--name` its owner typed on this machine for this run (a saved draft cannot say who chose its name or its administrator: `new --from-draft` keeps an organization's ordinary name and an address the site does not have, and for any other takes `--name` or `--admin` again, equal to what the draft has; neither changes the draft); a hosted project's name may come from its site or a draft, so it is used and checked as any text. A held word that is also the trade's own ("lessons") stays in a model's answers and in generated files when it stands alone in lower case, is on a closed list of service words, and only labels ever held it: any other sign of a person with that word, a greeting or title before it, a capital, or a map saved without the record masks it. Requests to a model are replaced without this. A library picture's description, record and credit count as the library's only by evidence kept in memory from this build's own selection: the version's entry, its bytes against the entry's hash, the reasons against its tags, and the placed files' bytes at the last check. Anything changed, added or repeated elsewhere is checked as any other text. Model-answer values are checked as text, while keys retain structural handling. Generated JavaScript and TypeScript are parsed so string literals, template text and JSX text receive text checks without treating identifiers as prose. Only counts and sample metadata belong in the project receipt (`smithable.website.json`); raw values and mappings never do. An explicit local full-content mode includes bounded source prose and skips replacement/copy checks. Hosted mode authority is independent of generation parameters and bound to the installed digest and job. See [first-build §2.8](design/first-build.md#28-a-website-as-the-starting-point).

A local sample-content `new --from` that stops keeps the model's answers, as the privacy boundary passed them on, for a retry: a per-user cache outside every project (`$XDG_CACHE_HOME/smithable/website-answers`, owner only, usable for 24 hours; the first smithable command after that deletes the run), one folder per site address and target folder, each answer named and signed with a local key over the request, the provider and model and its place in order. `--retry-saved` pins the run's private-map key and date, reads the site again, calls no provider and stops at the first request it has no answer for. Requests, page text and the map are never stored, and neither is an answer holding a held value, another address, a number to call or what reads as a credential (the starters' own made-up contacts aside). A run with an answer that was not stored offers no retry and keeps nothing. A normal run reads nothing from it, a successful build removes its folder, and `--no-saved-answers` turns it off.

## 10. Product surfaces

### 10.1 One app, two modes

Builder and Studio are two modes of **one web app** (`apps/studio`), working on the same project. A toggle switches between them.

| | Builder (default for new users) | Studio |
|---|---|---|
| Main surface | Chat, preview, click-to-edit | Spec editor, diff, code, logs |
| Spec shown as | A **plain-language summary** ("Customers have a name (required), an email and a phone number…"), rendered deterministically from the spec at no token cost | YAML with schema validation |
| Change descriptions | "Added a phone number to customers" | Operations plus diff |
| Setup tasks (sign-in providers, domains, backups) | Domains and backups on the hosted service's project page; self-hosted, the docs | Config files and environment variables |

Both modes show the **change trace** (§9.7) and support undo. In Studio mode (M15) the concept tree works like a properties panel: models open to show their fields, and a selected field, page or model shows its properties, changed with operations (a field's kind, Required and Unique, label, rename and removal; a page's title, subtitle, icon and removal; a model's names), and "Show in smithable.yml" selects its lines in the spec editor. The Operation tab explains each operation: what it does, what each argument means, and the same change on the command line. The **handoff** from a non-developer to a developer is just switching mode, or cloning the repository.

### 10.2 Preview runtimes

The app preview runs behind a small **preview runtime** interface. The UI does not know which one is active:

| Runtime | Where | Used by |
|---|---|---|
| **Local** | The daemon runs the app's Vite dev server in Node | CLI and self-hosted users |
| **Remote** | A container per active project on EU servers; it runs Studio and the app's dev server | Hosted Builder/Studio |
| **WebContainer** (not now) | The app's dev server inside the user's browser tab (StackBlitz WebContainers) | Deferred: see below |

**Hosted projects are Git repositories on EU servers**, and undo, history and hand-over are identical to the local product, since the host is the same: Studio, run beside the project. An engine in the browser tab that carries out operations too, with only the changed files going to the preview (15 ms in the M8 spike), is a direction and not built.

**As built for the beta (M15):** the hosted runtime puts the whole host side in the workspace, not only the preview: one container per project runs `smithable studio --host 0.0.0.0 --preview-url <public address>` on the project's own volume, so operations, Git history, undo, database snapshots, migrations and the preview are exactly the local product's (the engine still runs in the tab for summaries and validation). Operations in the tab would need all of that rebuilt for the browser first; they stay the direction once WebContainers or a browser Git and database are good enough. Workspaces run under gVisor with memory and process caps, start on demand and stop when idle. Studio's daemon and the preview's dev server both take requests only with a credential the proxy adds: Studio its token (`SMITHABLE_STUDIO_TOKEN`, header `X-Smithable-Studio-Token`), the preview a credential of its own in `X-Smithable-Preview-Token`, an HMAC of Studio's token that the proxy makes too and Studio refuses (the editor plugin's guard on requests and WebSocket upgrades, knowing only its digest). The preview runs the app's code, which could read anything reaching its process, so Studio's token never does, by setting or by header; nothing else on the container network reaches them. The service gives each project two addresses, `s-<id>` (Studio) and `p-<id>` (preview), each with its own host-only session obtained through a short signed grant from the service's domain, so no cookie is shared with project code. Published apps are on a second registrable domain (`a-<id>.smithable.app`), so an app's code and its visitors' sessions are never same-site with the service or Studio (`smithable.ai`) (decided 2026-09-29). Previews stay on the service's domain: Studio frames them, and a preview on another site would need a third-party cookie, which browsers block; the same-site mitigations (host-only cookies, Origin checks on writes) cover them.

**Publishing and data in the hosted beta (M15):** publishing checks the project's committed state (type check, tests) and builds it in a gVisor sandbox, then assembles the image with a runtime-only Dockerfile of `COPY` lines, so no project code runs outside a sandbox. Apps run under gVisor with memory, CPU and process caps and their own data volume, on `a-<id>.<domain>` or the tester's own domain (proved with a TXT record), sleep when idle and wake on the next request. Backups: a project's directory with its Git history and a `VACUUM INTO` copy of its development database when its workspace stops and nightly while it runs; an app's data when it sleeps and nightly, with the first of each month kept for a year (a project needs no monthly copy: its backup is its Git history); the service's own database hourly; all to a versioned S3 bucket with Object Lock, with a tested restore for each. Between those copies, every published app's database and the service's own are streamed by Litestream, which runs inside the container (gVisor keeps file locks within its sandbox) and writes to a host folder copied to S3 every minute, so a database can be restored to any second of the last thirty days ([design/pitr.md](design/pitr.md)); the service shows the counts since a chosen second and brings back removed records or undoes changes, and a hosted app's data page links there through `HOST_PAGE_URL` (its page in the service), which self-hosted apps never have. Containers never get the host's cloud credentials (metadata hop limit 1 and a firewall rule): the host copies backups to S3, and the model key reaches only the service's AI gateway, which gives each workspace a project token, meters its cost against the owner's monthly allowance and calls the EU-hosted model. Dependencies are prepared by content: projects whose dependency files hash the same share one installed copy, made once in the sandbox and kept as an image layer, and each workspace gets its own copy-on-write view, so nothing is shared writably. A warm pool keeps one workspace per starter ready, created with its final project id; a new app or the demo claims it. An operation runs only the tools its change needs, with the app's own libraries where they allow it (drizzle-kit's programmatic API, the app's Drizzle and SQLite driver, its router generator): in the CLI's own process locally, and in a long-lived project worker when the process holds Studio's token or the model key, since code the project can write never loads beside a secret. Studio loads the tools ahead of the first operation only in its own process; the worker starts on its first step (about a second then, against about 215 MiB held by every workspace). The worker and every other child process get a minimal environment without either secret, its answers are size-capped and shape-checked, and a worker that fails twice gives way to the tools' own processes; plugins, being project code too, are not loaded at all in such a process for now. Studio reloads the preview only once the dev server's watcher is quiet (`/__smithable/settled`). How these were found and measured: [as-built.md](as-built.md#m15-the-hosted-beta).

**One container per project stays (decided 2026-09-29).** The engine-in-the-tab design waits for WebContainers: re-probed that day (API 1.6.4, Node 22.22.3 inside), `AsyncLocalStorage` is still lost after the first `await`, and the cause is the browser engine, so it is not planned on. What would stop a second host is state in the service's process, so that state lives in its database: grants already used, demo starts per visitor, when each workspace and app was last used, publishes in progress, and domains whose proof has gone missing. Only caches and in-flight work stay in memory. Every five minutes the service records each running workspace's and app's memory and CPU (kept 90 days), so plans can be priced on data.

**Staging and the demo (M15):** a published app has two environments, live and staging, each with its own container, data volume and address; promoting puts the exact image checked on staging live, keeping the live data. The public demo gives a visitor without an account a guest user and a starter project in an ordinary workspace, limited in number, per visitor, in AI allowance and in time; publishing, sharing and agents are refused, and when the time is up the workspace, its volume and every record go, and nothing of it is ever backed up.

The M8 spike ([research/webcontainers.md](research/webcontainers.md)) ran the generated CRM in a WebContainer: installs, the Vite dev server and WebAssembly SQLite work, and an operation reaches the preview in about 3 s. But WebContainers lose `AsyncLocalStorage` across `await` (an open upstream issue), which TanStack Start and Better Auth depend on, so sign-in cannot work there. WebContainers are revisited when that is fixed; they would move preview cost to near zero.

### 10.3 Visual selection

- The app runs in an **iframe** preview.
- **Instrumentation is dev-only, and the app does not depend on it.** Every preview runtime starts the app's Vite dev server with a wrapper config that extends the app's own `vite.config` and adds the Smithable plugin. The plugin tags rendered elements with concept IDs and injects a small editor runtime that talks to the UI via `postMessage`. Production builds use the app's plain config, so they contain nothing from Smithable.
- Selecting an element resolves to a concept (`field:Customer.phone`) and shows the operations that apply to it ("required", "rename", "move", "hide from table"), plus a prompt box scoped to that concept.
- **As built (M11):** the kit's form fields and table columns carry `data-sm-concept` markers only when `import.meta.env.DEV` is true. `smithable studio` starts the preview with a wrapper config in `data/.smithable/` that merges the app's own `vite.config.ts` with the `smithable-editor` plugin (serve only), which injects the runtime from the router module. In select mode the runtime outlines what is under the pointer, reports a click (concept, and for a column its table's columns) to Studio, and turns column headers into drag handles whose drop reports the new order (`setColumns`). Studio's context panel offers required, rename, remove and hide-from-table for a selected field. `pnpm test:apps` checks that production builds contain no markers.
- **Pictures (first step of company websites):** a hero may have `image: { src, alt }` in `smithable.content.yml`; the file lives in the app's `public/images/`, which generation never touches, and `alt` is required. Pictures **on records** (`portrait: picture`, [design/articles.md](design/articles.md)) are data, not code: the browser scales and encodes WebP, the server checks the header, size and dimensions and stores the file under `DATA_DIR/uploads/` (one kit module, `src/kit/uploads.ts`, the only code that touches that directory, so a shared store later replaces it in one place), the record keeps `{ file, alt, width, height }` in a JSON column, and `/files/<model>/<id>/<field>` serves it through the model's data function so a picture is readable exactly when its record is. Replaced and removed pictures lose their file unless another record shows the same one (files are named by content). Starters carry their pictures in `examples/<starter>/public/` (embedded with the starter; every app from it gets them). The Booking and Invoicing heroes use images generated once for Smithable. Landing pages also have a contact section (details, a map link rather than an embedded map, so no third party is called when the page opens, and optionally a model's form visitors send without an account, checked against `public.create`), a gallery (pictures in a grid that open in a lightbox on the browser's own `<dialog>`, with the arrow keys and Escape), and a footer of their own; the kit's code is written for Smithable. Feature items may have pictures too, and a section's picture is uploaded, replaced or chosen from the searchable library in Studio.
- **Stored pictures** ([design/media-storage.md](design/media-storage.md), steps 1–2, 2026-11-24): on the hosted service a picture may name a business's stored file, `image: { asset: m_…, alt, width, widths? }`, in place of `src`; the kit serves its copies as `/media/<asset>/w<width>.webp` from `public/media/` (ignored by Git, fetched by the workspace; the server keeps them a year and sandboxes them as it does `/images/`). Core reads it (`ASSET_ID`, one of `src` or `asset`), lists what a revision uses (`mediaInUse`, one function for the workspace's fetch and the service's publish) and reports each place a change would empty (`lostMedia`): any operation that does so is destructive, confirmed with the places named. Who may give an argument is in its schema: `x-host` (only the host, from its own record: a stored file's sizes) and `x-not-for-models` (a person's choice: the file itself); `refusedArgs` holds every entry point to it (the CLI and Studio as a person, a proposal and MCP as a model), and the schemas a model sees leave both out. `setText` changes neither.
- **Texts are changed in place (M15):** the kit marks page titles, subtitles and form labels with their place in `smithable.content.yml` (`data-sm-text`, development only); in select mode, clicking one makes it editable, and Enter (or leaving it) saves it through the `setText` operation, which sets, adds or (with an empty text) removes one text at a path, checked by the content file's own validation. A landing page's sections are marked the same way (a section's title, text or subtitle, and button, under `pages.<page>.<section>`), and so are the texts of their list items by position (`pages.home.faq.items.1.question`, or `…pricing.items.0.features.2` for one of a plan's features). An item's text can be changed but not removed, and `setText` never adds list items: new features, plans or questions are added in the content file.
- **Section backgrounds in the preview:** Studio sends predictable band and plain hero field choices to the mounted app before saving them. The Studio preview server adds the background subscription when it loads the module the stock landing sections share, so the existing section renders those props. The ordinary operation writes the UX file and records its undo. Studio reconciles recognized history entries in place when the frame has acknowledged the section, and uses the ordinary preview refresh for structural changes or a frame that cannot render the choice.
- **Semantic edits** (fields, pages, access) go through operations on `smithable.yml`. **Presentation edits** (theme, ordering, visibility, density, grouping, sections) go through operations on `smithable.ux.yml`, and **text edits** (click a headline or label and retype it) on `smithable.content.yml`. Anything finer is a custom component.

### 10.4 Design system

Design quality comes from crafted templates, not AI improvisation. AI (even a small model) only *chooses* among them.

- **Themes.** A few carefully tuned presets (for example `modern`, `minimal`, `playful`, `corporate`): palette, typography, spacing, radius, dark mode. **Brand input** (a primary colour, a font) deterministically derives a custom theme from a preset.
- **Page patterns** beyond data screens: landing pages built from sections (hero, features, pricing, testimonials, FAQ, call to action), dashboards (stat cards, charts), list/detail, calendar, settings, onboarding, and sign-in pages. They are common across almost all apps, so they pass the DSL growth test (§2.4). Pages declare *which* pattern and sections in `smithable.yml`; `smithable.content.yml` holds their text and `smithable.ux.yml` their presentation.
- **Implemented so far (M10):** landing pages (hero, features, records as cards, pricing, testimonials, FAQ, call to action) and dashboards (counts, sums and averages with `where`, bar charts by month, the latest records). A landing page renders outside the app shell with its own frame, and one server function reads only the records its sections show; a dashboard's numbers are added up in the query by `<model>Data.count(viewer, where)` and `tally(viewer, by, where)`, under the same `readable(viewer)` as its lists, so they follow the access rules; only a computed field, which is no column, is added up in the server function from `<model>Data.list(viewer)`. Their kit files (`Landing.tsx` with its layout and one file per section beside it, `Dashboard.tsx`, `aggregate.ts`) are copied only into apps that use them. Settings pages edit the viewer's one record of a model (the first they may read), and an onboarding fills it in steps; sign-in opens the onboarding by default, and it redirects to the app once the record exists. A users page (M15.5) manages who has access (§3.1). A data page (M15.5) is the administrators' view of every model's records (§3.1). A calendar page (M15.5) shows a model's records by week or month in the app's time zone, loading only the range shown through the data function; forms read and write date-times in the app's zone (the kit's `zoned.ts`). An articles page (M15.5) shows a model's records as a blog or news, read through the data function, with the site's frame when public. A calculator ([design/calculator.md](design/calculator.md), 2026-09-30) is a page or a landing section of fields with formulas and nothing stored: core parses its fields with the model field reader and checks its formulas as a model's, the field operations work on it at its own place in the spec, and the adapter treats it as a model to the formula module (`src/generated/<name>-calculator.formulas.ts`, with a test per example) and to the kit's `Calculator.tsx`, which computes as you type; `PMT` joined the formula functions for it. A privacy page ([design/legal-page.md](design/legal-page.md), 2026-10-06, `legal: privacy`) is written from the spec, the auth file and the context file by the kit's `LegalPage.tsx` in the app's language, with the operator's details as texts; the sitemap, robots.txt and the consent bar know it. An order page ([design/orders.md](design/orders.md), 2026-10-15, `order: { from, into, ask, hours, lead }`) lets visitors choose records of one model and send them as one record of another with its lines: the browser sends ids and quantities, and the order model's create (given the lines) reads each chosen record as the viewer may, refuses one not available, copies its price into the line and numbers the order (`sequence: true`) in one transaction; opening hours (core's `hours.ts`, the kit's `hours.ts`) are checked on the server too. Custom pages and sections are in §6.4; kanban is not built. A hero can be `cover` in `smithable.ux.yml` (the picture across the width under a wash of the theme's primary, so the text keeps the theme's checked contrast) and can have up to four `shortcuts` in the spec, pages drawn as round icons over its lower edge with their titles and navigation icons (2026-10-02, from comparing the booking starter with a company site).
- **Sample data** is generated with every new project, so no screen ever looks empty or broken.
- **Visual checks.** `pnpm test:apps` opens pages of the example apps, on a phone's width too, and checks contrast (axe) and sideways scrolling; `pnpm test:visual` takes pictures of chosen looks, widths and states of one app.
- A professional designer creates the themes and patterns. This is a deliberate investment, not polish.

## 11. Daemon, CLI and MCP server

- Locally, a Node **daemon** hosts a project session: compile, the app process, Git and AI calls. It exposes HTTP and server-sent events. In the hosted product the same daemon runs in the project's container (§10.2), and the hosted service provides project storage, AI and publishing.
- The **CLI**, **Studio** and **MCP server** (§9.6) are all clients, and all use the same core packages. The CLI can also run core commands in-process without a daemon.
- So far the daemon is `smithable studio [dir]`: it runs the app's dev server as the preview (the Local runtime) and serves the Studio app (`apps/studio`) with a small HTTP API: the project (spec files, concepts from the index, the change trace from Git), operations (a destructive one returns its impact and needs a confirmed second call), undo (which restarts the preview on the restored database), `customize`, the last change's diff, and server-sent events for changes and logs. The Studio tab runs the engine itself for the plain-language summary (`summarize` in `@smithable/index`) and for validating the spec editor as you type: smithable.yml and each companion file (auth, ux, content, context), every one saved whole as one change (`editSpec` with the file as an argument) through the same checks and undo as any operation. Builder's experimental **Every setting** tab ([design/what-it-does.md](design/what-it-does.md)) shows every key of every file as a control chosen by its schema's shape, and writes one key at a time through `editSpec` with a `path` and its `value`, the file still checked as a whole. The same tab says what can be written at the cursor and what a word means (`completeSpec` and `hoverSpec` in core): the keys and fixed values come from the schemas the sections register, and for a companion file from its own JSON Schema (`companion-schemas.ts`, written from the validators and published beside smithable.yml's), so a new section or key is offered without a line in the editor, and the app's own names (its models, their fields, its pages, actions and roles) from the text, read by indentation since a text being typed is seldom valid YAML. Builder words every change as the summary does (`describeChange`, from the operation each commit records in its `Smithable-Op` trailer); Studio mode keeps the operations' own descriptions and the spec's shorthand. The spec editor saves through the `editSpec` operation, so an edit gets the same checks, migration, checkpoint and undo as any operation. The change trace is read from the operations' commits; a change made for the owner when the project is set up (`smithable op --setup`, the hosted service making the person who claimed a workspace its administrator) carries a `Smithable-Setup` trailer, and the trace leaves it out and undo passes over it. Details: [as-built.md](as-built.md#studio-the-summary-and-its-editing).
- **A Studio that waits for its app** (`smithable studio --replaceable`, `docs/design/fast-start.md`). Since every app of a stack profile has the same packages, a hosted workspace can run Studio before anyone has asked for an app, and get the app when it is claimed: `POST /api/project/replace` puts another app's files in place of the project's (a finished project on the workspace's disk, or one made from a description as `smithable new` makes it), keeps what is installed, and applies the person's name for the app and their address as its administrator. A finished project comes in under the running preview: only the files that differ are written, so the dev server keeps what it has compiled of what every app shares and is not started again (a start is 15 s in a hosted workspace). Its history starts anew. Studio allows it once and only when started with the flag; without it the request is refused, since on a person's own project it would destroy it. The host passes the flag only for a workspace nobody has claimed. For an app from a description the request may be answered at once (`wait: false`): the person is let into Studio while the app is made, and Studio tells its pages where the making is (`making` in `GET /api/project`: drafting, building with the draft's files, coming in; `docs/design/while-it-is-made.md`), refusing every other change until the app is in place.
  A host can give this same replacement a `generation: { id }` key. Studio writes a receipt beside the project, outside the generated files, and `GET /api/making/job?id=…` returns its actual preparing, drafting, building, arriving and committing stages, assumptions, diagnostics, usage and outcome. This unattended form keeps unknown choices at the starter's defaults, imports no sample records or library pictures, and fails visibly rather than silently falling back. It preserves history and pins successful generation to a commit with the request id. Exact replays return that receipt; retries require an unchanged starting project, and an interrupted arrival stops for inspection. Later Studio edits are never replaced by replay. The host must keep the receipt out of build-writable mounts; it owns job scheduling, deadlines, cancellation and deployment of the pinned commit. The measured token guard stops further model calls at the allowance; bounding an individual completion is the provider gateway's responsibility.

- **The look editor** (`packages/look-editor`, docs/design/theme-lab.md): shared controls and draft history, consumed by Studio and `apps/theme-lab` through host adapters. Studio’s **Edit look** uses its current page and existing preview service; the standalone lab starts its own preview or takes `--app`, and the public lab uses static exports. Draft CSS is transient; Save adds a new theme, and Apply uses the atomic `applyTheme` checkpoint with revision checks. The versioned presentation protocol binds exact owned frames, configured origins, project/document/session/page/generation and draft revision; it waits for font loading and explicit acknowledgements. Local/Studio frames use presentation tickets behind existing authentication; static frames have only own-origin presentation capability. A compiled CSS generation marker and rendered-variable comparison protect Apply from stale styles, without claiming structural draft generation. `smithable static` saves authorized rendered pages and refuses network mutations during controlled validation/dialog capture. Static lab exports retain engine/kit/font/runtime identities.
  The lab serializes effective palette exceptions without freezing colors that already derive correctly. Project YAML edits preserve comments; optional palette overrides reset only on an explicit action. Draft history retains disabled palettes through reversible mode changes and undo/redo; saved YAML contains only enabled palettes. A valid raw YAML edit replaces hidden palette history. The adapter's typed font manifest supplies generation and both frame runtimes with the same packages, supported weights and italic variants. Preview font stylesheets remain stable across color edits. Static export refreshes referenced subsets and licenses, even on a partial run, and records engine, kit and font identities per exported starter. Static snapshots are labeled as such; standalone Save adds a theme without selecting or updating it.
- The CLI's commands are one table (`packages/cli/src/help.ts`), which `smithable --help` prints: making an app (`new`, `starters`), changing it (`op`, `ask`, `undo`, `redo`, `import`, `customize`), checking it (`validate`, `inspect`, `verify`, `test`, `security`), running and publishing it (`run`, `studio`, `build`, `deploy`, `backup`, `restore`), keeping it current (`upgrade`, `update`, `fixes`), leaving (`detach`), and more. `--help` after a command gives that command's help, and `op <name> --help` an operation's arguments from its schema; `completion bash|zsh|fish` completes commands, options, operations and, inside a project, the model, field, page and role names its arguments take, all from one command table and the operation schemas. `card` prints the app card ([design/app-card.md](design/app-card.md)): core's `appCard` facts from the spec files, rendered by core's `renderCard`, with the project facts the CLI gathers kept apart.

## 12. Verification, security, deployment

**Tests** generated from the manifest cover: pages render, standard CRUD works, access rules hold, validation rejects bad input, migrations apply, `/health` responds, and every `examples` entry passes. Unit tests use Vitest and smoke tests use Playwright. Custom logic needs custom tests, which its author writes; the compiler generates the code's stubs, not the tests'.

**The generated access layer** (hardened after the 2026-09-28 review): every data function works on the records the viewer may read. A list carries no related records it only adds up (an invoice's lines stay out of the invoice list, since some may not be the viewer's), and a generated test checks it. A search by a related record's name looks only among related records the viewer may read (a data module's `titled`); a referenced record's title is shown with the record that refers to it, and nothing else of it (§3.1). Only a role that may change everyone's records may set another owner (`ownedBy`). An action checks that the viewer may read every record its input names, and passes the viewer to its implementation. Records visitors add without an account (a contact form) have a shorter text limit (2,000 characters), at most 10,000 of them are stored, the contact form has a honeypot field, and the production server limits changes per address (a burst of 60, then one a second), believing `X-Forwarded-For` only behind a proxy that declares itself (`TRUST_PROXY=1`, set by the hosted service) and then only its last hop. Sign-in's own limits (Better Auth's, on in every production build) count by the same address: the auth route puts it in a header of its own, overwriting whatever the visitor sent there (`src/kit/address.server.ts`), and Better Auth reads only that header. A database refusal reaches the page only as a code the form words ("taken:<column>", "in-use", or "in-use:" with the facts of what points to the record, docs/design/delete-together.md); anything else is logged. Served over https (`BETTER_AUTH_URL`), its session cookies are `__Host-` cookies (Secure, Path=/, no Domain), so a sibling app under the same domain cannot set them, whether or not that domain is on the Public Suffix List. In production an app with sign-in does not start without `BETTER_AUTH_SECRET` and `BETTER_AUTH_URL`.

**How often one may write.** The generated server functions count writes per signed-in person (60 a minute) and per visitor address (10 a minute, for public forms), and invitations per administrator (20 an hour), in memory in the one process the app runs as (`src/kit/limit.ts`); beyond that a change is refused with words the form shows. In production Better Auth allows each network address 20 requests for an email code and 20 submissions of a code per minute, counted separately. Other sign-in routes allow 3 attempts per 10 seconds. Code requests also count toward hourly limits of 5 per email address and 20 per network address. Each code allows 5 tries. Behind a proxy the address is the rightmost forwarded one, which a client behind one proxy cannot choose.

**A save sent twice is made once.** A form makes an id when it opens, and the call that makes a record carries it as a header (`src/kit/once.ts`). The server remembers, for an hour and in the same one process, a digest of the id, the person and the values, with the id of the record made (`src/kit/once.server.ts`): the same again is answered with that record, read as the person may read it. At most 10,000 are kept, the oldest going first. Nothing is stored, so a restart between the two makes a second record. The API and the project's own code send no id, and each of their calls runs.

**Error reports** are opt-in and shown in full before anything leaves. A failed operation is kept (`data/.smithable/last-failure.json`: the operation, its arguments with any long text replaced by its size, the error). A report adds the last 50 log lines, the Smithable and Node versions and the spec files (`smithable*.yml`, the project's themes), with the admins' addresses removed. Never sample or app records, uploads, the database or `src/custom/`, and an import's problems (which quote its values) are not kept. `smithable report` prints it and `--send` sends it; Studio offers "Report this" on a failed change. Hosted, it goes to the service (`SMITHABLE_REPORT_URL`); self-hosted, a prefilled GitHub issue opens (the spec files do not fit in a link, so the issue asks for them). "Always" or "never" is the person's choice, kept in their config (`~/.config/smithable/reports.json`), not the project's. Apart from reports, a hosted workspace sends every failure's record without content (`SMITHABLE_FAILURE_URL`, set by the service): the version, the operation's name, the error's class, message and stack lines, and the request's trace id; never the arguments, the spec files or any record (studio-v3.md §6). Self-hosted nothing is sent. Smith's plan, and a request it did not manage, have "Report this" too (`packages/cli/src/smith-report.ts`, [design/honest-plan.md](design/honest-plan.md) §5): bound to that answer by its id, never recorded as a failure, and with nothing ticked it holds only Smithable's own words. A hosted service (`SMITHABLE_HOSTED_LEVEL`) with no address for reports takes none: no button there, and no way from it to a public issue.

**Security levels** (external tools are detected, not bundled):

| Level | Checks |
|---|---|
| Fast | typecheck, tests |
| Normal | + dependency audit (OSV-Scanner, and the packages' own advisory lists), secrets (Gitleaks), SAST (Semgrep CE) |
| Release | + container scan (Trivy), DAST (OWASP ZAP) |

**Implemented so far (M14):** `smithable security --level fast|normal|release` runs the table above with pinned tool versions (an installed tool, or its image in Docker): OSV-Scanner v2.6.0, Gitleaks v8.30.1, Semgrep 1.178.0 (p/typescript, p/react), Trivy 0.74.0 (high and critical) and ZAP 2.16.1's baseline scan against the image running on a free port. The code scan runs Smithable's own rules (`packages/cli/src/code-rules.ts`, each a fault that an app's own code can have; `pnpm test:code-rules` tries them on samples; the file's head says what they do not see: a value that comes from another file or function, such as an imported host, an origin looked up in a text instead of a list, and one named in the answer that turns it away; the report says at every run what was looked for, and names each file of code in `src/custom/` that was not read, or only in part) and, outside the hosted service, two sets that Semgrep fetches; the hosted check uses our own only (`SMITHABLE_HOSTED_LEVEL`, or `SMITHABLE_OWN_CODE_RULES` in its image). Findings fail the check and are never suppressed (ZAP's note that ZAP itself is out of date is not about the app). The dependency audit also reads each directly named package's own advisory list on GitHub (`packages/cli/src/advisories.ts`, no tool to install), because the databases list a new hole days after its maintainers publish it: every installed version, dependencies of dependencies from the same repositories too, is held against the lists, read with `GITHUB_TOKEN` when set (without one GitHub answers sixty calls an hour) and kept for an hour. A list that cannot be read is not a pass. An advisory that names a pinned version and does not reach a generated app is listed with its reason in the stack profile (`advisories` in `stack.ts`) and shown at every run instead of failing; one with a fixed version is never listed, the pin moves. The same check runs daily in CI on the stack profile's own pins (`scripts/stack-advisories.mjs`, `.github/workflows/stack-advisories.yml`), and names the pins with a newer patch release. Generated apps run on a distroless Node image, and their production server sends security headers and a Content Security Policy with a per-request nonce, and a cache rule: the build's hashed files (`/assets/`) a year and immutable, pages `no-store`; `pnpm test:apps` checks that production pages carry the headers and that the policy blocks nothing a page needs. A server function answers only the app's own pages (`src/start.ts`: the framework's CSRF middleware on `Sec-Fetch-Site`, and for a browser without it the host of `Origin` or `Referer`), so no other site, and no sibling app under the same domain, can act with a visitor's session; the API and `/mcp` take a key, or no key as a visitor, and never a session, and are not covered by it. The dev server (`vite.config.ts`) denies the app's `data/` folder, which it would otherwise hand to whoever can reach a preview (`?raw`): the database, the uploads and the outbox with its sign-in codes. `pnpm test:apps` checks both. It also keeps the pentest's attacks as named checks ("security: …"), each one the app must refuse. On the booking app: a script in a visitor's message never runs for the admin who reads it, a Markdown link cannot run code, a search shaped like SQL (or `%`, `_`) is only text, the session cookie is HttpOnly and SameSite, sign-in never redirects to another site, guessing a sign-in code stops after five tries, and no file path climbs out of the pictures. On the status app: a key counts only in the `Authorization` header, a malformed body or call is a 400, 422 or refusal and never a crash or a stack trace, a body cannot set the id, owner or dates, no other site gets a CORS grant, and a condition or search shaped like SQL is only a value through the API and `/mcp`. With Incident public only while investigated, a visitor's tools count, add up, split, find, search and read only that part (nothing of the rest, not its largest number or its ids); a new role reaches a person's open session at once, a session cookie kept after signing out signs nobody in, and a removal ends the open session. Every app with a users page also tests that a role the page does not give, and an API key with the administrator's role, is refused every change to who has access, and that a withdrawn invitation lets nobody in. What the first Release run found: [as-built.md](as-built.md#m14-the-first-release-run).

Deploy and backup targets so far: `smithable deploy --target docker|ssh://user@host|compose` (the Release checks first; the image replaces the running container and keeps its `<app>-data` volume; the session secret is made once and kept in the ignored `data/`; provider keys pass through from the environment), and `smithable backup|restore` with a folder or `s3://bucket/prefix` (a built-in Signature V4 client for S3-compatible storage, credentials from `AWS_*` variables). A backup is a consistent `VACUUM INTO` snapshot plus uploads, from the development database or a container; restoring into a container stops it and fills its volume from a one-off container of the same image, then hands the files to the image's non-root user. `pnpm test:deploy` checks the exit criterion against SeaweedFS, which verifies signatures. Point in time, for a self-hosted app: `smithable backup --continuous --to <folder|s3://…> [--data <dir>]` runs Litestream (installed separately, like the security tools) beside the database, keeping every second for 30 days, and `smithable restore --at <time> --from …` shows what is new, changed and removed since, then with `--bring-back`/`--undo-changes <Model,…> --yes` writes those records back in place (the app stopped), with the same statements as the hosted service (core's `dataDiffSql` and `restoreOrder`) and a copy of the database from just before.

The development door (docs/design/sample-users.md §4): the sample users of `samples/people.yml` are seeded as users of the development database (`sample-<name>`, `<name>@sample.example`) and listed in `src/generated/people.ts`, empty outside a development or demo build; `src/routes/[_dev]/` answers `moves`, `act`, `clock` (development only) and `ask` for them, through `src/generated/dev-door.server.ts`, whose moves are core's `movesFor` written as data (the app depends on no Smithable package) and whose acts call the same data and action functions the pages do. A production build answers 404 on every `/_dev/` path, and so does any call without the host's secret (`DEV_DOOR_SECRET`). Every custom action runs through `run<Name>(viewer, input)` in its own server module; the app's "now" is `kit/now.ts`.

The sample users' runner is the host's (`packages/cli/src/sample-run.ts`, behind Studio's `/api/people` and its People panel): Studio starts the preview with a new `DEV_DOOR_SECRET` each time, and the runner takes one turn at a time per project, each person at the pace of `samples/people.yml`: the moves open to them now from the door, one picked by the cheapest model from the persona (`chooseMove` in `packages/ai`, which may only name a move from the list) or by core's `choose` from the person's memory (Fast, no model configured, or a pick that does not fit), then performed through the door. Every turn goes into the run's log, which each person's memory (core's `choose`, the sensible draw) and, in a run that tries everything, the coverage table (`coverageWalk`, each variant judged by what the app had to do with it) are rebuilt from, and which a replay performs again (sample-users.md §3a). The caps are the design's: five people, 300 moves an hour, a stop after an hour in which nobody used Studio. Follow opens the preview at `/sign-in?as=<sample id>`, which a development build answers by signing in as that sample user. `smithable preview --live` is the same runner from the command line (`packages/cli/src/preview.ts`); both read the people through `sample-people.ts`.

Generated smoke tests: `tests/smoke.spec.ts` and a kit `playwright.config.ts` (the app's dev server on port 3100 with its own `data/smoke` database), run by `pnpm test:smoke`: public pages open for a visitor, protected pages redirect to sign-in, and each role signs in through the development sign-in and opens every page its access allows, failing on any browser error.

Upgrades: `smithable.lock` records the stack profile an app was generated with; `generate` and operations refuse another one and point to `smithable upgrade`, which migrates the spec (§14), regenerates with this Smithable's profile, reinstalls, and keeps the result only when the type check and tests pass. When they fail it shows the errors in `src/custom/` (the contract the app's own code relied on) and undoes everything.

**Deployment contract.** Every generated app produces an OCI image that:

- listens on `PORT` and serves `GET /health`,
- takes its configuration from env vars and logs to stdout/stderr,
- keeps all irreplaceable state under `/data`: `/data/db/app.db`, `/data/uploads/`, `/data/backups/`,
- says when it next has something to do by itself in `/data/next-due.json`, `{ "v": 1, "next": "2027-01-02T06:00:00.000Z" }` or `next: null`, for a host that puts an app nobody visits to sleep (`docs/design/timed-actions.md` §5). It is only a hint: a host may ignore it, and the app catches up when it starts.

**Deploy and backup targets.** Deployment and backups go through two small interfaces, so self-hosted and paid options are equal peers:

| Interface | Built-in (open source) | Later / paid |
|---|---|---|
| Deploy target | Local Docker, Docker Compose export, remote Docker host over SSH | Smithable Cloud; community targets |
| Backup target | Local directory, any S3-compatible bucket, every second with Litestream (`--continuous`) | Smithable managed backups (EU, verified restores, alerts) |

**Android** (`smithable android`): an ordinary Gradle project in `android/` that opens the published app full screen in the phone's browser (a Trusted Web Activity). It is a wrapper around one address, not an adapter: no page is generated for it. The CLI writes it once from the app's name and look, and it is the owner's from then on; it is not in the spec, since it says where the app is published, not what it does. The site's half of the proof that they belong together is `public/.well-known/assetlinks.json`, which `smithable android --fingerprint` writes and `robots.txt` lets Google's servers read. Building, signing and publishing are the owner's, from their own developer account; the hosted service does none of it yet.

Credentials for targets live in the user's environment or OS keychain, never in the project files. `smithable backup` and `smithable restore` operate on `/data` and work the same for every target.

The initial targets are local Docker and a Docker Compose export. A future scalable mode (PostgreSQL, S3-compatible storage, multiple instances) keeps the same contract. One-click deploy runs Release-level checks first.

### 12.1 Backup integrity

New CLI backups contain `manifest.json` version 1 with normalized relative paths, byte sizes and SHA-256 hashes for the database and uploaded files. A final `complete` object contains the manifest hash. Local destinations use a staging directory followed by rename; S3 destinations publish the manifest first and the completion object last. New names append a random identifier to the timestamp to avoid same-second overwrites. Incomplete versioned destinations are excluded from restore selection.

Restore validates paths, inventory, sizes, checksums and completion before replacing app data. Legacy timestamp-only backups remain readable with an explicit warning that integrity verification is unavailable. Keep the app's credentials and configuration independently: this format captures data, not those recovery dependencies. These checks detect incomplete or changed objects; they do not authenticate an untrusted backup provider.

CLI captures take a SQLite `BEGIN IMMEDIATE` writer hold, use a separate read-only connection for `VACUUM INTO`, and copy uploads into stable staging before releasing the hold. Generated record mutations commit before cleanup; cleanup takes its own immediate writer hold around the current reference check and unlink. Expired-upload sweeping uses the same hold. Their snapshot references therefore remain available throughout capture. Recognized content-addressed blob names are checked against their bytes, rejecting a partial in-progress file rather than preserving a poisoned deduplication hit. Other filesystem writers need their own capture coordination; this procedure does not repair pre-existing missing references.

Capture has a 30-second deadline enforced by a parent process while native database/file work runs in a worker. The deadline sends SIGKILL to its own helper process: ordinary Node exit can wait for a blocked native worker. This releases its SQLite hold. Container cleanup fences delayed execs and validates the helper process identity before stopping it; it confirms exit before removing staging. Capture requires source write access. App writes may wait or return SQLite busy errors during the pause. Outgoing delivery retains its lane guard and retries only acknowledgement persistence after a successful send; a process crash still has the existing at-least-once delivery limit. Container capture temporarily needs another snapshot and uploads copy on its data volume; local capture uses temporary storage. Insufficient space or any capture/copy/cleanup failure prevents completion publication. Copying stable staging to the chosen backup destination happens after the writer hold is released. New manifests record this capture method and deadline; older version-1 manifests remain readable with their original inventory guarantees.

### 12.2 The release review's evidence

Studio's read-only Release review compares current model/page/action access through core's existing access helpers with the last locally recorded successful CLI deployment. Its Review and publish entry shares the review's attention count; only parts needing a look expand by default. A missing local baseline shows current sign-in and access facts. Only local Studio treats its absence as a first local release; access and migration comparisons still need a look without a baseline. Hosted Studio (the service level or project publishing link) keeps the baseline and recovery comparison unavailable, since local record absence says nothing about hosted releases. Unreadable or pending evidence also stays unavailable. A complete effective access-map comparison distinguishes unchanged permissions from an empty added-grants list. A fix can let visitors read more records though no rule changed (a fix file's `opens`): the review compares the fixes in `smithable.lock` with those of the published version (the last local deployment's record, or on a hosted app the commit the service says is live) and says so under Access, also where nothing else can be compared. The publishing continuation opens the existing project page (or self-host documentation locally); it does not claim an enforced staging or production sequence. On the hosted service nothing in the review holds publishing (a kept rule that does not hold asks for its one more yes): its open items are shown, Review itself leads on, the way on says how many are open and its confirmation lists them, and the service's release page keeps its own steps. A self-hosted app's Publish waits while items are open. It lists added grants, changed public conditions and potential migration effects. Without a baseline, valid companions or a supported plugin-free comparison, it says comparison is unavailable. This is a review aid, not a second authorization implementation or a migration simulator; inspect generated SQL and existing records separately.

The security command records its level, completion/outcomes and a starting source fingerprint in separate private records under `data/.smithable/release-review/`; starting a run replaces earlier green evidence with an incomplete result. Short atomic writes share an exclusive lock, and run identities fence older check/deployment completions. Active or interrupted writer locks suppress current green evidence; operators must verify no writer remains before removing an interrupted lock. Deployment inputs are captured before building, known source drift aborts replacement, and an unrecorded/failed deployment remains an unavailable comparison. Studio marks evidence current only when Git-visible project files match. Fingerprints use framed paths and per-file hashes, refuse nonregular files/links and oversized inventories (20,000 files, 32 MB each, 128 MB total), and exclude runtime data independently of Git ignore rules (other Git-ignored settings remain outside source coverage). Unknown revisions, stale results and incomplete checks never establish a current release check. This is local evidence, not a signature or a binding to a hosted image/environment; project owners can edit their own metadata. Hosting supplies its own deployment/recovery evidence.

The view labels editor undo, code rollback and data restore separately. A copied backup is not marked as a verified restore; no local independent restore drill is currently recorded by this interface. Data restore can discard records and uploads newer than its snapshot. Existing undo/snapshot, migration confirmation, code diff and deploy fallback paths remain the actions used; the review itself changes nothing.

### 12.3 The sample runner's replay, and what an app was made with

The existing host sample runner exposes a version 1 scenario format (docs/sample-scenarios.md) rather than a separate runner. Its persisted data binds source/spec revisions, actor roles, a verified reset identity, clocks, seed, versions, exact actions/targets and independent literal outcomes. Fresh-run compatibility precedes reset; cooperative reset/clock/observation adapters are explicit. Replay forces model-free serialized steps, fails on missing/incompatible data and cannot fall back to random work after failure or exhaustion. Reset/observation arguments are detached from pinned expectations. Pause/clear epochs fence later dispatch and verification; drain waits for already-admitted callbacks. This is a test-host contract, not a process supervisor or a production reset mechanism.

Generated lock files may record a host-supplied SHA-256 template-kit revision alongside the existing engine/profile versions. The CLI computes it from a deterministically ordered template inventory. It identifies generation inputs, not proof that deployed/customized files match. Older lock files remain readable with an unknown kit revision. Maintenance review exposes declared dependencies and existing successful staged-upgrade history; development version identifiers stay explicitly uncertain. The generated development clock can freeze an exact replay instant within its existing range and authentication guards; other clocks remain outside that control.

## 13. Smithable's own codebase

Everything is written in TypeScript with a pnpm workspace. Engine packages (`core`, `adapter-tanstack`, `index`) are browser-compatible (§1); the host package (`cli`) uses Node. Start with few packages and split only when a boundary proves itself:

```text
smithable/
  packages/
    core/              manifest schema, parser, validator, IR, operations
    adapter-tanstack/  generator, app kit templates, migrations, index emission
    index/             index build + query API, context builder, plain-language summary
    ai/                providers, routing, policy, prompts
    look-editor/       shared theme draft editor with public, local and Studio host adapters
    cli/               the host: CLI, Studio server (the daemon), MCP server, Git and
                       processes, the preview editor plugin (dev only)
    create-smithable/  `npm create smithable`: runs `smithable new`
  apps/
    studio/            Builder + Studio web app: React + Vite + Tailwind + shadcn/ui
    theme-lab/         the look editor on its own (§11)
  examples/            one spec per starter (crm, …)
  scripts/             embedding, end-to-end tests, benchmarks
  docs/
```

The daemon, the MCP server and the preview editor plugin live in `cli` until one needs its own release cycle or consumers; splitting them is then a move, not a redesign.

Security scanners, Claude Code, Ollama and Docker are all optional external tools. Smithable detects them and never requires them.

The OSS repo contains only code eligible for publication. The hosted service goes in a separate private repo (`smithable-cloud`), which depends on OSS and never the other way round. That covers accounts, project storage, the AI gateway with allowances, publishing and hosting, managed backups, the remote MCP endpoint and billing.

**Hosting of the beta (M15):** AWS Stockholm (`eu-north-1`), described with OpenTofu in `smithable-cloud/infra`, built only from pieces every EU provider has (a VM, S3-compatible storage, DNS), so moving to Hetzner, Scaleway or OVH is a migration, not a rewrite. The data stays in the EU; AWS being a US company (the CLOUD Act) is the known trade-off, revisited if customers ask for sovereignty. One Graviton host runs the service and published apps as containers behind Caddy (TLS), with S3 for projects and backups, within $50 a month.

**Customer data is stored in the EU:** projects, their databases, published apps, backups and the service's own database are stored and processed only in `eu-north-1`. AI calls go to the models the service has configured, which its list of sub-processors names (in the beta so far, an EU-hosted model); a project or an organization that needs it sets the `eu-only` policy, and then its AI calls stay in the EU as well (§9.5). The only thing outside is Route 53's health check, whose alarm lives in `us-east-1` and sees nothing but whether `/health` answers.

**The AWS-specific ops layer** is kept thin and in `smithable-cloud`: OpenTofu in `infra/`, releases and secrets through SSM, alarms through CloudWatch and SNS, the external health check in Route 53, and S3 lifecycle rules. The service itself needs only Docker, a filesystem and an S3-compatible bucket, which is what makes a move to another EU provider a migration of this layer alone.

## 14. Versions and upgrades

Four things change over time, each on its own track:

| What | Example | How it is upgraded |
|---|---|---|
| **Spec format** | `smithable: 0.1` → `0.2` | Automatic, deterministic spec migrations |
| **Smithable** (engine, generator, kit) | 0.4 → 0.5 | Regenerate the generated and kit zones |
| **Stack profile** (the tested set of framework and library versions) | TanStack Start, React, Drizzle, Better Auth versions | Security patches: update freely. Minor and major upgrades: arrive with a Smithable release |
| **Custom code** | `src/custom/**` | Never rewritten automatically. Typecheck, tests and upgrade notes show what needs attention; AI may propose fixes, confined to custom files |

### 14.1 Everything is recorded

- Every spec file carries its format version (`smithable: 0.1`).
- Every app of a stack profile lists **the same packages**, whatever it uses: the sign-in library, the Markdown formatter and the offered hosted fonts are in every `package.json`, and what an app does not import is not in its build. A change to the app therefore never changes what must be installed, so regenerating needs no package registry (a hosted workspace cannot reach one). Only the packages the owner adds for custom code (`packages` in `smithable.context.yml`) and a new stack profile change the list.
- A committed, tool-managed **`smithable.lock`** records the Smithable version, adapter, stack profile and the profile's managed pins that generated the code. The next successful generation records `stackPinsHash` for older projects. Beside the version it holds two fingerprints of the engine's content, `kitRevision` (the templates) and `generatorRevision` (the generator's built code): in a checkout the version never changes, and these tell a newer engine. `rules` numbers the rules by which what a spec leaves unsaid is chosen; it is raised when one changes, so an update writes out what an app from before had, and leaves one made since alone. `fixes` lists the ids of the fixes the engine carried ([fixes/README.md](../fixes/README.md)), so an update can name the ones that are new to the app and what its owner does themselves.
- Generated apps pin exact dependency versions and commit their package lockfile.

### 14.2 Upgrades are ordinary changes

Generation and maintenance report a known difference in `stackPinsHash` on its own line. The hash covers the package manager, managed package groups, overrides and retired override keys. A legacy lock without a hash has unknown pins. The hosted prepared package set uses its own key for the complete project's install inputs.

A known engine, kit, pins or fixes difference on the same stack profile is applied in a [checked runtime commit](design/runtime-preflight.md) before the next operation that generates the app. A failed runtime check leaves the edit unapplied. A successful runtime update stays in history when the edit stops or is undone. A new fix that lets visitors read more records stops it: only `smithable upgrade` brings that one, after a yes. Hosted startup uses the recorded runtime. Standalone `generate`, `run` and `preview` direct the user to `smithable upgrade` when they detect a difference.

`smithable upgrade` goes through the normal change pipeline (§8), so it is checkpointed, tested and undoable:

```text
migrate spec format → update smithable.lock → regenerate generated + kit zones
  → update dependencies to the new stack profile → typecheck → tests
  → try the migration on a copy of the development database
  → checkpoint (or roll back and report) → apply the migration when it only adds
```

- **The records in development.** Before the checkpoint an upgrade's migration runs on a copy of the development database, through the app's own start. When it fails there the upgrade is not kept, and the database was never touched. After the checkpoint a migration that only adds (tables, indexes of plain columns, columns with no default or a plain value) is applied to the database itself, without starting the app; if that fails, or something was added to the database by hand, it waits for the app's next start. One that may delete or change something is left to that start as well, which says what goes and waits for a yes. The upgrade never puts the database back: its commit names a snapshot from before it, as an edit's does, and undo asks before it goes back there. A start that someone edited is not run by the upgrade. Without a development database, as in a fresh clone or a hosted rebuild, nothing is tried or applied (`upgrade-records.ts`).
- **Own code that no longer fits.** When the type check or the tests fail in `src/custom/`, the project is put back and the upgraded files are kept as a commit on the branch `smithable/upgrade-<profile>`, open in `data/.smithable/upgrade` (a Git worktree) with a development database of its own. Git opens a branch in one place only, so its migration does not meet the project's records. The code is mended and committed there; the next `smithable upgrade` in the project takes the changed files of `src/custom/` from it, makes everything else afresh and goes through the same checks, so it is one commit that undo takes back. It stops, with nothing changed, when a file changed on both sides or the folder has something that is not committed, and names what else was changed on the branch, which it does not take. A branch somebody has worked on is never written over. After the upgrade the branch and its folder go, unless something on them was not taken. The hosted service's rebuild keeps none (`kept-upgrade.ts`).

- **Spec migrations** are small, versioned, deterministic transforms (like codemods). From the public launch to 1.0 the format may change, but every change ships with a migration. After 1.0, breaking changes require a major version.
- **Compatibility starts at the public launch (M16).** Until then the format changes in place (it stays `0.1`), and examples, drafts and docs are updated directly: no spec migration is written yet. Apps with records exist already. For them `smithable upgrade` writes out in the spec and the access file what was left to a rule (a record's title, where a unique value is unique, what a role's `actions: all` reaches), and brings along what the kit kept under a renamed name. The title and the grants are written for an app last generated before their rules changed (2026-10-21), as its lock and its history tell, never for a later one: there the rule of today is what the app has. When neither tells, the grants are written, since a right nobody gave is worse than a button lost, and the title is not: both are said, once, with how to have it the other way. The upgrade says what it wrote, and the runtime commit above writes and says the same before it generates such an app; both keep the words in their commit ([older-rules.ts](../packages/cli/src/older-rules.ts)), but carries no renamed name along. Nothing rewrites a spec for any other change of the format. From the launch on, every format change bumps the version and ships a migration.
- **Branches.** Breaking changes land on `main`, from the launch on with a version bump and a migration, never on a long-lived branch. Development uses short-lived branches once there is CI; release branches (e.g. `release/1.x`) only exist to patch versions users still run.
- **Custom code is protected by contracts.** If a regenerated contract changes, affected custom files fail typecheck and the upgrade report lists them. Nothing in `src/custom/` is edited without the user confirming.
- **Security patches of dependencies** (within the stack profile) need no regeneration. `smithable update --security` applies them, and the usual tests run. The versions are chosen first and checked for packages known to be malicious; one that is, or no answer, installs nothing and leaves every version as it was. It is kept unless it made the app worse than the version before it: a failed test, a scan that could not run or a finding that is new refuses it, and what was there before is said and carried along (`worsened` in `packages/cli/src/security.ts`). Each stack profile's allowed patch ranges come from the Smithable release that defined it.
- **Stack profiles** are released on a steady cadence (for example quarterly). Each is tested against all sample apps before release.

### 14.3 Hosted and detached apps

- **Hosted apps** are rebuilt and redeployed automatically when a security patch or base-image update is available, but only if the tests pass. Otherwise the owner is notified. Smithable upgrades are offered to the owner, and applied automatically for security fixes where the owner allows it (smithable-cloud docs/design/fixes-reach-apps.md). Each engine fix that changes what built apps do carries a fix file (`fixes/<id>.yml`: its severity, what could have happened, and what it affects: kit files, spec features, pinned packages; `fixes/README.md`), which CI asks of every change to the kit, the templates or the generator unless labelled `no-fix-file`; `smithable affected <id> --json` says from a project's spec files and package.json alone whether it is affected, and `smithable fixes --json` lists the fixes the engine carries. `smithable upgrade` says whether its database change only adds (the build before it still runs on the migrated schema) or not, in its output and its `Smithable-Upgrade` trailer. As built (M15): every Sunday the service runs `smithable update --security` on each published project (kept only when the Normal checks pass: the workspace image carries the pinned OSV-Scanner, Gitleaks and Semgrep, so no Docker is needed), and publishes it again, with its tests, when that changed something or the base image has a newer version; a failure leaves the running version alone and is shown on the project's page. A project open in Studio waits for the next run. Notifying owners by email comes with the email sign-in.
- **Self-hosted apps** run `smithable upgrade` or `smithable update --security`, then rebuild the container.
- **Detached apps** are ordinary projects and use normal dependency management (for example Renovate or Dependabot).

## 15. Open questions

| Question | Current leaning |
|---|---|
| **Auth library** | Decided in M5: Better Auth (§3.1). Still to confirm with real Google and Facebook accounts before the hosted beta |
| **Preview in the browser** | Decided in M8: Remote VM for now (§10.2). WebContainers once `AsyncLocalStorage` works across `await` there (stackblitz/webcontainer-core#1169); then ask StackBlitz about production licensing |
| **Database escape hatch.** Where do indexes, constraints or column types the spec cannot express go? | A user-owned `src/custom/db/schema.ts` whose tables and indexes are merged with the generated schema |
| **Translations** | Decided (2026-10-15, [design/languages.md](design/languages.md)): `languages` in the spec and a `smithable.content.<language>.yml` per language. A language's texts are keyed by the main text (gettext's model): core's `translationMap` makes `src/generated/` hold them, the kit's `tx(text)` looks one up in the request's language, and a translated app's labels and titles are `tx` getters, so an app in one language is generated as before. Public pages carry the language in the path (`/sv/…`, taken off and put back by the router's `rewrite`, with hreflang alternates, `<html lang>`, the sitemap per language and a switch at the page foot); signed-in pages take it from the switch's cookie, else the person's own (a `language` on the kit's `user` table, set by the switch and by signing up from a page in a language; a new browser of theirs gets it as its cookie). A request middleware runs each request in its page's language (`AsyncLocalStorage`); a mail to a user is written in theirs (`speaking`), one to an address that is no one's in the page's. Studio's Languages tab shows each text beside its words in a language, the empty ones marked, and saves them with `setText`. A language's empty texts get a first draft from the configured model (`smithable translate <language>`, the tab's button): sent in parts, a failed part to the next model, a text with other placeholders than its source left empty, and what arrived saved with `setTexts` as one change that undo takes back |
| **Teams and workspaces** | Later. Records get a group next to their owner, enforced in the same access layer (§3.1) |
| **Re-adopting a detached app** | Not supported initially. It would need the deferred project import |
| **`smithable.ux.yml` vocabulary** | Start minimal (density, column order/visibility, field order, groups) and grow only via §2.4 |
| **Manifest size.** One file or many for large apps? | One file until it hurts, then allow `models/*.yml` includes |
| **Existing project import / compatibility levels** | Deferred. Revisit after the public release |
| **License** | Apache-2.0 for engine, tools and spec; 0BSD for app kit and templates |
| **Other kinds of apps** (desktop, iOS, CLI tools, pipelines…), possibly community-made types in a Git repository stating their grammar, meaning, operations, generators and stack | A different platform for the same app is a new adapter with mostly the same spec (§5); a different kind of thing is a bundle of plugins plus an adapter (§5.1). Community types would be pinned by commit and hash, and their generators (pure functions) sandboxed. An Android wrapper around the web app is there (§12); a native client would be an adapter. Web apps stay the one product until the launch; the order is the public plugin API, a second adapter, then types |
| **In-browser local model (WebGPU)** | Possible later for small intent tasks. Model download size is the obstacle |
