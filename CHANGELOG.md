# Changelog

One section per release of the `smithable` packages. Each section has a **Breaking** heading. It names which of the three contracts a change hits (see [CONTRIBUTING.md](.github/CONTRIBUTING.md#compatibility)):

- **the spec**: `smithable.yml` and its companions, versioned by the file's `smithable:` line;
- **the engine**: operations, CLI flags and the MCP tools, versioned by the packages' semver;
- **the app's API**: `/api/v1` in each generated app.

The entries are filled in from the merged pull requests at each release. A fix that changes what built apps do names its fix file (`fixes/<id>.yml`, [fixes/README.md](fixes/README.md)).

## Unreleased

- A firm's own details are written once: `business` in the content file (name, address, phone, email, hours) is shown by contact sections, the footer's line and the privacy page wherever they say none of their own. `setBusiness` and Studio's Content tab change them, `validate --explain` says where each is shown, and Smith asks for them when an app still names a starter's made-up firm. The Business and Painter starters use it. An app without it is generated as before.
- A rule can be kept in `smithable.kept.yml`, a new companion file: until when a member may cancel, in the owner's words, with their answer for a few moments (`keepRule`, `confirmRule`, `dropRule`, for people only). Before a change is applied, Smithable says which of those answers it would turn, or asks about a deadline moved to a moment without an answer. Renames are followed; a rule whose role or date is gone asks to be confirmed again. The rules are not yet run against the app.
- Smith asks before it opens a page to visitors whose records they may not read: open the records too, or keep them closed. What visitors would find broken or too open is said in plain words before Apply and before Publish, and when a change is about who may do what, its summary comes from the plan and never from the model.
- A message sent from "Contact the owner" on a record's page is kept before its mail is sent. When the mail cannot go, the sender is thanked all the same, Activity says on the kept record that the mail was not sent, and an app with an outbox tries it again. A message the app keeps nowhere is refused in one plain sentence. The mail server's own words, which could name the owner's address, are no longer shown. A message sent twice by one form is one record and one mail; two people who write the same words are two (fix `contact-mail-after-record`).
- Generated apps use nodemailer 10.6.9, for two more published advisories where a mail could go to another domain than the one its address shows: a second `<…>` after the mailbox, and a domain joined across a line break or an address split at an escaped `@` (fix `nodemailer-envelope-domain`). The release is taken before it is a day old, as the first release-age exception: the pin and lock checks and every app's `pnpm-workspace.yaml` exempt exactly `nodemailer@10.6.9`, a version a published advisory names as its fix and that was read before it was listed; for everything else the strict one-day policy stays as it was.
- Generated apps use nodemailer 10.6.8, for two published advisories where a recipient address could be read with a different domain: an empty `""` or `<>` after an address joined the next word onto its domain, and a domain the international-name check refused could be rewritten into a different one (fix `nodemailer-recipient-domain`).
- A record page's contact block may keep its messages without mailing them itself (`contact: { keep: Enquiry }`), and a landing page's contact form may add to the same model without asking which record it is about. An outgoing mail may say where a reply goes (`replyTo`, an email field of the record). The Painter starter uses both: visitors ask for a quote from the front page or from a job, whoever runs the app gets each enquiry by mail with the phone number in it, and Reply answers the visitor. Its invented customer quotes are gone.
- An open phone menu closes when the screen becomes wide, and stays closed when it narrows again (fix `phone-menu-viewport`).
- Call-to-action headings stay above their buttons during lively landing-page entrances (fix `cta-entry-heading-overlap`).
- A theme's brand face also applies when the footer shows the app name on its own. Named brand, card and label faces use the weights the font supplies (fix `named-theme-font-roles`).
- A public page with a section of records visitors may not read shows the rest of the page and leaves that section out; the whole page answered with an error. The records stay closed (fix `section-not-readable`).
- Ask in generated apps can take dictation: a microphone beside the question box, off unless the app's owner switches it on (`assistant: { dictation: true }` in `smithable.ux.yml`, or the Who can tab's "Ask's dictation"; `setAssistantDictation`). Nothing listens until a person presses it; the first press says where the voice goes (the browser's maker) and listens only after Start; what is heard is added to the editable question and never sent by itself; it stops on close, on a change of person, on send and when the switch goes off. The spec's `assistant` gains `dictation`: absent means off, so no existing app changes. Fix file: `ask-takes-dictation-when-switched-on`.
- Ask in generated apps opens with an empty box and two to four questions to try above it (a count of the first kinds, a number split by a field: the rules read them, so trying one costs nothing), made from what the person may read; they go once something is asked, and an owner's own placeholder text still shows. Ask's server answers the single question `?` with them, without a model call and without counting a question.
- Ask in generated apps is the shared chat panel: it opens as a coloured-header panel above its button, with your question on the right, and the page behind it stays in use. The strip along the foot of every page that held the button is gone: the button floats, tucks to the window's edge where it would cover a control while the page scrolls, and a form's Save row, an order's total and the consent bar keep their own end clear of it (fix `ask-floats-no-bottom-row`). Hooks: `data-kit="ask-panel"` is new; Ask is a region named by the app's Ask name, no longer a dialog.
- A change that stops on Smithable's side (a runtime update's install, routes or checks, generation) now offers Report this in Studio, beside Troubleshoot and Dismiss, and the notice says a plain sentence first with the technical text folded under it. A refusal of the person's own input still has only Dismiss.
- A form in a generated app waits for the pictures and documents still being added to it: its button says Adding… and saves once they are in. Two such fields filled at the same time, and words typed meanwhile, all stay. When one of several files is refused, the others are kept and the refused one is named (fix `form-waits-for-files`).
- Removing a custom query or action cleans up the untouched stub Smithable originally created. If custom code still imports a type that would go away, generation names the file and how to keep or remove it (fix `custom-contract-stubs`).
- Studio's microphone notice names a company only for a browser it knows for certain (Chrome, Edge, Safari); Opera, Samsung Internet, Vivaldi, Brave and other browsers built on Chrome are told "your browser's maker" instead of Google.
- Every app's `pnpm-workspace.yaml` says the install's release-age policy itself: a version is taken only when a day old, an install with no old enough version fails instead of taking a younger one and writing an exception, and a release whose age the registry does not say fails too (fix `release-age-strict`). The release-age check names the exact UTC time a young release becomes eligible and the minutes left, rounded up.
- A migration made after the computer's clock was put back is no longer skipped without a word. A new migration is always stamped later than the one before; a change counts as migrated only when every journal entry is in the database, and an app whose applied history does not fit its journal stops, naming the first migration affected, instead of starting on an incomplete schema (fix `migration-clock-skipped`).
- An enquiry in the painter and business starters is answered from its page: the visitor's address and number are links, their words can no longer be edited, and the team writes a note of its own that visitors are never asked for or shown. In every app, a fixed or read-only email address or phone number is a link, and a record with no field left to change is shown as text without a Save button (fix `fixed-contact-links`).
- The foot of a public site is the page's own background, flat, all the way down, with the thin line above it; the fade towards grey and the three grey pools stay only in a site whose looks have a field that moves (aurora, rays), the same on every page of the site (fix `flat-foot`).
- Studio and generated apps show numbered voices, with language or region when the choices differ. The voice you saved still plays (fix `numbered-voice-labels`).
- The generated privacy page says that what is written in a contact form on a record's page is mailed, to whom, and where a copy is kept; it said mail was only for signing in and invitations. It also tells of the mail a custom action sends when the action names no record. An app that sends any of these also names the mail service it is set to use, when that is a well-known one. This adds sentences to the privacy page, so owners who have reviewed theirs are asked to review it again (fix `privacy-contact-mail`).
- The search, the filters and the sort above a list stand in one row. On a computer each filter is a small button that opens its panel, and those that `filters.shown` does not name wait behind a filter icon that counts the ones in use ("More filters" is gone). On a phone there are three round buttons, and every filter is in a sheet. A date filter is one control: a period fills the two dates, and the button says the period or the dates (fix `list-toolbar`).
- A filter on a field that the read rule fixes for a viewer is not drawn for them: visitors who read only listed records get no Listed filter (fix `list-toolbar`).
- The app's name in the public header is set larger in a narrow or low heading face, such as Instrument Serif or Zilla Slab, where it looked small; in a wide face it keeps its size (fix `header-name-size`).
- A page open to visitors that lists records they may not read shows them the refusal (401, "Please sign in first."); it answered with an error. On a public dashboard, calendar or list, only what comes from such records is left out: a dashboard's tile (never shown as 0), a calendar's day columns and its records' lengths (an hour then), a filter's choices. A dashboard page of your own code (`src/custom/pages`) that is open to visitors gets such a tile's value as `undefined` for them (fix `closed-list-refusal`).
- On a wide screen the wash over a cover or photo hero's picture clears slowly at first past the text, so no crease shows on a pale picture (fix `hero-wash-crease`).
- In apps with Ask, the three stars' colours fill the button's circle about once a minute, for six seconds, and fade back. It stands still for whoever asks their system for less motion, and while the page is out of view (fix `ask-circle-colours`).
- `smithable run`, `smithable preview`, `smithable static`, Studio's preview and the theme lab reach the app's dev server on a machine whose only IPv6 address is its loopback, such as a Docker container. The server is told to listen on 127.0.0.1 (Studio's on `--host` when that is given), and a port that another program holds on ::1 is refused by name; before, it listened on ::1 only and the command gave up after two minutes. The address shown is still `localhost`. `smithable run` opens the port its own server says it took, never another program's.
- `smithable run` tells the app the port it really got. With port 3000 taken, sign-in and the links in the app's mail still pointed to 3000. An address set in `BETTER_AUTH_URL`, in the environment or in the project's `.env`, stays.
- In an app without sign-in, the address of a page or a New form that is not open to visitors shows the refusal (403); it sent them to a sign-in page the app does not have (fix `no-sign-in-refusal`).
- The picture chosen for a new app's hero follows its subject: a word such as lesson, course, class or booking no longer picks one by itself, so driving lessons get a road and not a music room. An app with nothing but such a word gets the plain hero.
- `setSectionPicture` with a `library:` picture also makes its 480, 960 and 1600 wide copies, where the picture is wider and FFmpeg is installed, so a phone loads a small file, as with a website's hero.
- A full session no longer offers a visitor "Sign in to book": it says that it is full, with a plain sign-in link for someone who has booked already (fix `full-session-visitor-sign-in`).
- The public site's top bar can be left out, or only its page menu or its Sign in (`header: { bar, menu, signIn }` in `smithable.ux.yml`, `setSiteHeader`, three switches in Studio's Look). Without the bar a page leads home by the site's name above its title, and the footer lists the pages. Nothing is hidden unless you say so; the restaurant example now has no bar.
- In a date filter, a side that is open says so: To shows No end for Upcoming, and From shows No start for Past. It showed an empty date, as if one were missing (fix `open-date-side`).
- A list whose date filter is on Upcoming has the soonest first, and on Past the latest first, until its viewer sorts it. A `table.sort` on another field is kept (fix `period-order`).
- Cards in a landing section on the inverse or the primary band take the band's colours. They kept the page's card colour under the band's text, which could not be read (fix `band-cards-readable`).
- The red of a required mark, an error message or a delete button on the inverse or the primary band is the band's own, which reads (the page's red measured 1.4:1 to 2.1:1 there) (fix `band-error-red`).
- A list's sort icon no longer keeps its tip on screen after an order is chosen: it goes, and comes back on a new hover or when the keyboard reaches the icon again (fix `sort-tip-after-choice`).
- In Instrument Serif the app's name in the public header is set one step larger, so it looks as large as in a heavy face (fix `header-name-instrument-serif`).
### Breaking

- **The engine**: Smithable is built for and tested on Node 26, the long-term version since October 2026 (it was Node 24), and the packages say so (`engines`). Node 26 comes without Corepack, so install pnpm yourself: `npm install -g pnpm`. A generated app takes Node 26 in its Dockerfile, where pnpm is installed at the version `package.json` pins, and the Node 26 types. An app whose packages were installed under another Node version cannot open its database until `pnpm rebuild better-sqlite3` is run in its folder.

- A theme's quieter text is now checked on its own cards too (4.5:1, as on the page), and a theme of glass cards is checked as its glass is painted (its colour at 65% over what is behind, as the browser composites it) and opaque, as it is drawn for a reader who asks for less transparency: a project theme that read before may now be warned of, or refused where the contrast is an error. The built-in neo-brutalism's dark quieter text is a step lighter (#a3a3a3), so it reads on its cards and under either glass look.

- **The spec**: a theme's glass cards (`surfaces.cards: glass`) stand under a hairline edge in the card's text colour with a layered shadow in the primary's tint, the `glass-frosted` look's, in place of the theme's own shadow, and blurred without raising the colours behind (it saturated them): one visible change for an app on a glass theme, its tint and the check of its text as before. A section that draws cards and a landing page may now say `cards: glass-frosted | glass-clear | none`, and a landing page's header `look: translucent | floating-glass`; glass whose text would not read is refused (`glass-contrast`), as are `translucent` with `position: scrolling` and `floating-glass` with `compact: scroll`.

- **The spec**: a section's `field` whose text would not read where it is strongest is refused (`field-contrast` was a warning), checked with the band under it, and aurora's dark field is checked at its streaks over the wash (half the primary, it was 35%); the built-in themes all read. A project whose field did not read stops generating with the section, page and mode named: set that field to `none` (`setSectionLook <page> <section> field none`), choose a softer look, or a theme or brand colour that reads on it. Fields are look plugins now (`rays-soft`, `rays-bold` are new, and a landing page may give its sections a `field`); the `editorial` theme gives a plain hero `rays-soft`. In the app, the kit's `data-aurora` hook is `data-field-tone`, and a field's layer says its look (`data-field-layer="aurora"`).

- **The app's API**: in an app with a time zone (`app.timezone`), a date and time without an offset is read in that zone (it was the server's), only ISO on a day the calendar has is taken (`2026-11-28 10:00`, a date alone, `2026-02-30` and hour 24 are refused), and times come back with the zone's offset instead of `Z`, the same instant (fix `api-times-in-zone`). An app without a time zone reads a date and time without an offset as UTC (it was the server's zone) and takes only ISO on a real day too; a trashed record's `deletedAt` carries the zone's offset like the other times, and stored milliseconds are given back (fix `api-times-strict`).

- **The engine**: `setAiBadge` takes `on`, `off` or `default` (it took `shown: true|false`), and switching the badge off while a realistic AI picture is placed needs `--acknowledged`. **The spec**: `aiBadge` unsaid no longer means on: it means by each picture's `kind` (a drawn picture is not badged); an app that wants every AI picture badged says `aiBadge: true`. Pictures without a `kind`, every app's today, are badged as before.

- **The engine**: `smithable report --always` and Studio's Always send are gone: every error report is shown in full and sent by hand. Someone who chose always before is asked again.

- **The spec**: a name, a label, a title or a subject is one line, in every spec file; the longer texts (descriptions, intents, rules, a section's text, help, answers, quotes) may still run over several. Control characters, the line breaks U+2028, U+2029 and U+0085, and the characters that reverse text's direction are refused anywhere.

- Backup capture now briefly holds SQLite writes and requires source write access. A 30-second deadline bounds capture; staged uploads receive content-address checks.

- Backup data containing symbolic links is refused. New CLI backups use a versioned file inventory and completion marker; restores verify file hashes before changing data and prefer complete versioned backups. Legacy backups remain explicitly selectable with a verification warning. These checks detect accidental corruption, not a malicious storage provider.

### Fixes

- A form's submit button waits until its page is ready, what was typed or ticked before then is kept, and forms are sent by POST (fix `forms-wait-until-ready`).
- A change of a booking that names the field its places are counted by without a value no longer passes as a cancellation: it could take a place in a full session (fix `full-session-unnamed-status`).
- The form for a new record asks the right to add before it opens, by the rule that shows the list's New button: someone who may not add gets the app's refusal (403) at its address, and a visitor is asked to sign in, where the form could be filled in and was refused when sent (fix `new-form-asks-right`).
- A correct app passes its own checks in more cases (fix `own-checks-pass`). Its type check: a merge of a model nothing refers to, a split or a merge without a trash, a custom action without a record, a field locked whatever the record says. Its access tests: a role that changes everyone's records but may not read one they refer to, a customer's own message in a conversation, a locked field of a model with a trash. And an app without sign-in and trash is built with the bar its list needs to merge records or run a custom action on those picked.
- An app without sign-in passes its own type check again, and can be built when one of its models refers to another; its trash, merges, splits, copies and actions that add records no longer name an owner no record has (fix `no-sign-in-builds`).
- Lively landing pages do less style work near the bottom while finishing text and divider animations (fix `landing-entry-restyle`).
- Lively landing pages finish bringing text and dividers into place when a visitor reaches the bottom (fix `landing-entry-finishes`).
- Generated apps clear optional record choices when the user deletes the text, start a fresh search immediately when the list reopens, and offer a way forward from a page error (fix `kit-search-and-route-recovery`).
- Generated apps distinguish failed record searches from empty results, respect reduced motion on landing pages, give visitors a next step after generic errors, and announce sign-in failures (fix `kit-search-motion-feedback`).
- Ask uses three stars aligned with the panel title. The stars and gradient rim adapt to the page colour in both modes (`ask-icon-contrast`).
- Smith's walk through a new app's pages waits until the preview has signed in (he named pages while it showed the sign-in form) and for his voice to finish a line, ends when his panel is closed, and says a page's description as it is written.
- Studio's preview signs in again when the app itself goes to its sign-in page because the session was lost; before, it stayed on that page until it was loaded again, and Look waited for it. After Sign out it stays there as before.
- Generated apps: the sign-in page's buttons work again where a sign-in worked but the page is still there (the browser did not keep the session), and after Back from Google or Facebook where the browser shows the page as it was left; before, they stayed off until the page was loaded again (fix `sign-in-buttons-back`).
- Studio's Look opened while the preview is still starting or signing in waits for it, then opens the page the preview goes on to. It took the sign-in page, or said that the preview was unavailable until it was connected again.
- A new app from the Barbers starter mails the shop's administrators and the customer when an appointment's time, barber or service changes and when it is cancelled, never the person who did it. Apps already made are not changed.
- In a new app from the Barbers starter, Confirm and Cancel are the shop's (`actions: none` for the customer); the customer's own Cancel booking, until 12 hours before, is as it was. Apps already made are not changed. `smithable validate --explain` names the record's owner for an action only where a role runs it as the owner, and says which roles.

- The round appearance button in a public page's footer says what a click does ("Appearance: System. Switch to Light"), and a click made before the page has read the saved choice goes on from that choice (fix `appearance-button-next`).

- Hero rays repeat evenly and the left aurora wash is softer on phones. Bodoni Moda and Bricolage Grotesque headings give f and i more space and Bungee headings use a smaller size (`landing-fields-and-type`).

- A landing page's compact header is solid, so page text no longer shows through it as it scrolls under (fix `compact-header-solid`).

- Sample website imports can match a hero to an offering named in the navigation. Studio’s Content view now offers another picture for a library hero on an imported site. Replacing it updates the credit and asks for a fresh review before publication.

- Field contrast checks skip a call to action’s hidden field when it has a background picture. The dark aurora check includes the extra streaks only on pages that can show the site frame.

- New drafts start with the chosen starter’s theme. Both draft formats describe the built-in presets in gallery order and can change the look when the description calls for it. Website imports retain their own styling path.

- The Product starter’s release plan now loads its row highlight from the app stylesheet so it works under the production content policy.

- Compact navigation now uses the solid surface and text colours of an inverse landing section while over it. Headings no longer show through the controls (fix `compact-navigation-inverse`).

- Generated apps show Ask as a round, icon-only button on phones, with its accessible name and space below the page content (`fixes/ask-hint-phone.yml`).
- Generated apps use nodemailer 10.6.7 and inherit its recipient address parsing fixes (`fixes/nodemailer-recipient-parsing.yml`).
- A theme's brand face (`fonts.brand`) no longer breaks the app's name inside a word in the sidebar and the menu drawer: there the name prefers breaks between words, and its size steps down, to 0.875rem at least, by its words' estimated widths in that face (the face's mean letter widths); a word still too wide then wraps inside, never running out of the sidebar, by CSS alone from each face's measured letter widths (`FONT_ADVANCE`, `scripts/font-advance.mjs`). A theme with no brand face changes nothing.
- Generated apps: the mail library nodemailer 10.6.6 (from 10.4.1), for two published advisories, one where a message's inline images were kept for later messages and one where a download's headers followed a redirect to another site; with it the stack's patch releases that were behind (better-auth 1.7.30, srvx 1.0.10, tailwind-merge 3.7.3, @types/node 24.19.5 and the fonts) (`fixes/nodemailer-attachments-redirects.yml`).
- An image-free landing hero has a larger heading that follows the app's theme and wraps long titles on phones (fix `image-free-hero-heading`).

- Generated apps with a conversation: its message counts and unread marks take only the messages the viewer may read, as the messages' own model reads them (`fixes/thread-counts-read-rule.yml`).
- Generated apps with push: turning notifications on asks the browser in the tap itself, as Safari wants, and an iPhone or iPad browser is told to add the app to the home screen first (`fixes/push-iphone.yml`).
- Studio's Look keeps its preview in the mode chosen there (Light or Dark) while a draft is open. On a device in the other mode the preview could turn back when the page behind it kept something in the browser, such as its scroll. Closing Look gives the app its own mode back.
- Studio's Who can says which actions a role runs on its own records without a grant (a customer closing their own case), and can stop all of a role's actions after saying what goes. Unticking a role's last custom action, or ticking one after all were stopped, says what else changes and asks first.

- A starter that comes unchanged for a description (no model set up, or the draft failed) says which of its public lists visitors can save with Export CSV, in the CLI and in Studio. `export: false` is described as what it is: it takes the button away and does not change who may read the records.
- New drafts leave Export CSV off public lists and keep team assignment actions away from submitters in a private request workflow. Picture lists explain what the description field is for (fix `picture-description-label`).

- On a public record page, a related list's Add button shows only to whoever may open the form it leads to; a visitor goes to a public order page into that model instead, when there is one, and `smithable validate` warns when visitors may add a model that no public page lets them add (`fixes/visitor-add-closed.yml`).
- `validate` counts a choice a visitor picks as the app's (`public-create-stage`) also where a timer reads it that runs an action setting a field, or that an outgoing entry goes out on: the visitor's pick would start it.

- A signed-in person whose role may add a record but runs none of the actions that set its stage (a role with `actions: none`, or one the actions do not name and that does not own what it adds) starts the record where its workflow does: the stage takes its default, else its first value, whatever the request sent, as a visitor's already did. A locked stage is the lock's. No fix file: the rule is in the generated server, and every app gets it on its next build.

- A public landing page with a form leads visitors there from its hero's and its call to action's button (labelled Contact us, or the section's own button text) when the page those would open is only for members; after the form is sent, the thanks are scrolled into view and focused ([fixes/landing-visitor-action.yml](fixes/landing-visitor-action.yml)).
- A custom incoming call's `handle` gets a third argument, `claim`, to pass as the guard of its write: the call is then marked done in that write's commit and a second delivery writes nothing; a `handle` with two arguments works as before (fix `incoming-custom-claim`).
- An incoming call repeated while the first is still being handled is answered 409 with Retry-After instead of as done, an id left pending by a stopped process is taken again after ten minutes, and a record's id is marked done in the record's own commit, only while its call still holds it; `incoming_seen` gains a `done` column (default true), added by the app's next migration (fix `incoming-pending-repeat`).
- An action or a copy is refused, with a line asking to look at the record again, when the record changed between its read and its write: whether it fits, and what it writes, are worked out on the record as it is when written (fix `action-stale-record`).
- A record's page refuses to save or delete the record when it changed since the page showed it, and asks to look at it again; the change made meanwhile is kept (fix `form-stale-record`). The page is loaded afresh on each visit, never shown from an earlier visit's copy (fix `form-stale-cache`). Save and Delete wait while the page is still fetching the record, so a copy loaded on hover is never sent (fix `form-preload-stale`).
- A timer's run does its write at most once for each due time: the run is marked as acting in the same commit as its write, a run left so by a stopped process is not taken again, and one failing after it is given up rather than tried again; a clock timer's condition is checked again inside its write (fix `timer-once-per-occurrence`).
- Two files sent at once through the API to the same list of pictures or files both stay on the record; the list and its limit are read in the change's own transaction (fix `api-upload-append`).
- A timer acts on a record only if it still fits and is still due at that time when its run is taken, and a run taken over after it stalled no longer writes over the newer run's result (fix `timer-occurrence`).
- An incoming call keeps its id once its record is made, even when the app's hook or a reply's change to its record fails after, so a retry does not make it twice; a reply's thread is checked again once its attachments are saved (fix `incoming-kept-once-made`).
- A mail's reply is checked against its thread once more inside its own save: a record changed in between refuses it, and the service's retry reads the thread afresh (fix `reply-thread-in-insert`).
- A timer's run checks inside its own write that the run is still its own and the record still due then: one taken over by a later tick writes nothing (fix `timer-claim-in-write`).
- Custom action forms compile when they contain text inputs or choose records from models only used by action inputs (fix `custom-action-inputs`).

- **The engine**: two quick clicks, on two filters, on two chips of one filter or on a calendar's next or previous arrow, both count (the second dropped the first). `Filters` gives `onChange` a second argument that works out the change alone from the values in force (fix file `quick-clicks`).

- **Lists**: Import is offered to the roles that may add a record and read everyone's on that list, no longer to a member on a list of their own records; `import: true | false` on a crud page says it either way, and `smithable validate --explain` shows who is offered it (fix `list-import-own-records`).

- Generated apps no longer repeat a card's title as its description when the title is taken from the record's only long text field (`fixes/card-title-not-repeated.yml`).
- A generated app whose `SMTP_URL` is not an address holds its mail in the outbox and logs why, instead of failing the change that sent it (`fixes/smtp-url-not-an-address.yml`).
- A signed call to a generated app's incoming address is known by what is signed (the id its entry names, else the signature), never by the Idempotency-Key header the signature leaves out, so a replay with a new header is not acted on again (`fixes/signed-incoming-replay.yml`).
- Linked card images in generated apps zoom slightly on hover and keyboard focus when the device supports hover and reduced motion is off (`fixes/link-card-image-motion.yml`).
- Generated apps can build and run a record action that asks for an app-filled field, such as a follow-up date (`fixes/app-filled-action-inputs.yml`).
- Generated apps keep the sign-out and site menu buttons inside a narrow landing header by shortening the app name as needed (`fixes/landing-header-phone-actions.yml`).
- Generated apps: on a phone, a landing page's header puts its "Open …" link in the site menu when there is one, and otherwise lets it shorten, so a long app name no longer makes the page scroll sideways (`fixes/landing-header-phone-width.yml`).
- Generated apps: a cards view, and a landing page's cards, draw the picture placeholder only when a record shown has a picture; records without any show as text cards, not a row of empty slots (`fixes/empty-picture-slots.yml`).
- Generated apps: a picture an AI made carries one badge, the EU's worded label "AI GENERATED" in English, the EU's icon joined to the app's own words in other languages, the icon alone on small pictures; photographs under a strong-colour theme keep their own colours (`fixes/ai-badge-one-mark.yml`).
- Generated apps: a record page's contact block that keeps its messages in a model with fields of its own asks those fields in the model's form, and its texts can be set in the content file (`fixes/contact-block-kept-fields.yml`).
- Generated apps: a refused change is said in words on every surface that changes records (rows edited in place, actions, the selection bar, merge and split, replies, restore, API keys, the contact form), not only in the record form; a mail with nobody to send to no longer refuses a change over a value it cannot work out (`fixes/kit-refusal-words.yml`).
- Generated apps: the mark on a picture an AI made is the EU's common icon for AI-generated content, drawn in the app kit; a picture across the page has the words beside it (`fixes/eu-ai-icon.yml`).

- Generated apps: a mail, push or sms may name a worked-out field of its record (`{total}` in its text, or in `show`): it is worked out in the change's own transaction, with the lines it sums, and written as the record page writes it; one with no value refuses the change, and nothing is changed or sent (`fixes/mail-worked-out-values.yml`).

- Generated apps: text in a theme's primary colour (links, eyebrows, the active menu item, a day's number) is darkened or lightened until it reads at 4.5:1, while buttons keep the theme's primary; a record's rows edited in place stack one value under another on a phone, and a dashboard tile's title wraps there instead of being cut (`fixes/readable-primary-text.yml`).
- Generated apps: the build leaves out the sample pictures nothing in the app names (those `public/images/pictures.json` records as samples, unchanged); the owner's own pictures, the hero, the mark and any picture a page names still ship (`fixes/unused-sample-pictures.yml`).
- Generated apps: Ask and the inspector can pause and resume answer playback, sample a voice, and choose the speaking speed; Ask keeps its mark at the lower left of its label (`fixes/ask-sound-controls.yml`).
- Generated apps and Studio: the box under "?" in the chat's AI notice lies on top of everything, whole in the window, where the chat's scrolling thread could cut it off; a click beside it closes it too (`fixes/which-ai-on-top.yml`). In Studio, an app that is done being made while the box is open opens once it is closed.

- Embedded contact forms keep Send below the fields; full-page editors retain sticky Save controls, and page titles follow their theme's letter spacing (`fixes/contact-form-layout.yml`). Theme checks flag invisible field edges in both modes.

- Generated apps: the privacy page states what the app's files and its running settings show (the assistant, signing in with Google, the payment provider, public forms, mail and calls coming in, services records go to, the owner's own functions, the AI model and the SMS provider as set now) and what only the maker knows (keeps, services, custom), and says when its operator reviewed it (`reviewPrivacyPage`; `validate` warns `privacy-unreviewed`, `privacy-missing`, `privacy-custom`). **Its sentences changed: owners are asked to review their privacy page again.**
- Generated apps: the mail library nodemailer 10.4.1 (from 10.1.7), for two published advisories where an address with an unusual domain or a comment was read differently from how it was shown; with it better-auth 1.7.22 and vite 8.3.8, patch releases (`fixes/nodemailer-address-parsing.yml`).
- Generated apps: adding or changing a record whose reference names a record that does not exist is refused as bad input that names the field, in the API, Ask and the forms, instead of as a record still in use (`fixes/missing-reference.yml`).
- Generated apps: the page of one article finds it and the ones just newer and older in the query, a row each (`fixes/article-neighbours.yml`).
- Generated apps read less: a settings or onboarding page reads the one record it shows, a page of articles reads that page in the query, and a list's conversation counts are counted in the query (`fixes/bounded-reads.yml`).
- Operations: replacing a list written one item per line (`setPublic --read` on the booking starter) wrote a file that did not parse and was refused; it is now written as `[a, b]` on the key's line. A list's comment on its line goes with the old items, and a list set to what it already is stays as it was.
- Generated apps: Ask counts the questions the host's model answers per person (30 a quarter of an hour); a private picture or document is asked for again each time instead of kept an hour; an API key's last use is written at most once a minute; the users page counts in SQL (`fixes/kit-hardening.yml`). A field named like a built-in property of objects (`constructor`, `toString`) is read as a name everywhere; Studio's preview takes select mode and highlighting only from Studio.

- On a generated app's users page, only an administrator makes or removes an administrator, and a role that manages users gives only the roles within its own rights (`fixes/users-page-roles.yml`).

- A mail that a generated app finds a thread for only by the `[app #id]` tag in its subject joins it only from the record's own address or one already in its thread; from anyone else it starts a new one (`fixes/mail-tag-sender.yml`).

- The generated apps count an IPv6 address by its /64 in their limits, and keep signed-in people's counts apart from strangers', where a flood of new keys pushes out keys counted once instead of refusing everyone new (`fixes/limits-by-network.yml`).

- Text from the spec is written into the generated apps' code as text wherever it goes: comments, strings, template literals, the page's markup and the README's commands (`fixes/spec-text-in-code.yml`).

- The generated apps' sign-in library, better-auth, moves from 1.7.15 to 1.7.18 for its published security fixes (`fixes/better-auth-1-7-18.yml`), with tailwind 4.3.5.

### The spec

- `closesChanges: true` in a model's `capacity`, beside `cancelUntil`: from that time on a booking's owner can no longer move it to another session either, which gave the place back after the deadline; the roles that change everyone's go on. `setCapacity`, a drafted app and the booking starter write it on new places; an app without the key keeps its moves, and its summary and `validate --explain` say so. In every app the exact moment of `closes` and `cancelUntil` is now closed on the server too, as its pages already said (it was open for that one millisecond).
- `closesChanges: true` in a model's `occupies`, beside `cancelUntil`: from that time on the booking's owner can no longer move or delete it either, only change its notes and contact details; the roles that change or delete everyone's go on. `setOccupies`, a drafted app and the Barbers starter write it on a new booking; an app without the key works as before, and its summary and `validate --explain` say what its customers can still do.
- A theme names two more fonts (look plugins step 3): `fonts.brand`, the app's name where the header and footer show it as text, and `fonts.cards`, a card's title and its figures. Each falls to the headings' face, so no theme of today changes. Four faces at most in one theme, since each is a download for the visitor: a fifth is refused with that reason, by the operations that add or change a theme and at generation. Studio's Look tab and the theme lab show both. The kit's card carries `data-slot="card"`, nothing visible.
- A record's mail may hold `{pay}`: a link of each recipient's own to a page where someone without an account pays the record, through the payments entry that pays an existing record of the mail's model (`validate --explain` names it). The page shows the entry's description and the amount bound when the mail was written, nothing else of the record, and works for 60 days while the record fits, is unpaid and asks for that amount (docs/design/payments.md §4.1).

### The engine

- A website's menu words and picture labels are no longer taken for people when the whole phrase is built as a service's name ("Theory Test", "Class Booking Discounts", "Driver Instructor Training"), so an app with a model `Booking` can be built from such a site (`--from`). Any other label, and one with a sign of a person, is replaced as before, with every word of it.
- A website's sample records keep a service's own name ("Motorway Lesson") where it was replaced by a sample person because a picture's label held one of its words. Only the whole name counts, in a record the spec shows to be a service with no field for a person, and only when nothing on the site named a person so. Every other text is replaced as before.
- An app made from a website (`--from`) with a place name in one of its labels no longer stops on the app's own time zone (`Europe/London`), nor on the phrases "Pass Plus", "Pay As You Learn" and "Show Me Tell Me".
- A draft from a website with its details replaced (`--from`) keeps the names of its models, fields and pages when a picture's label or a heading holds the same word: `Booking` stays `Booking` beside a label such as "Class Booking Discounts". Visible texts are replaced as before. The last check lets the engine's own words pass, and still stops an app whose names hold a word of a person's name.

- Local website imports turn heading blocks into ordered landing sections on both content tracks, choose a main action and look for a hero picture by trade. Website photos get smaller screen sizes when a WebP encoder is available.

- A generated app reads `MAIL_MODE`: `outbox` (or any value but `testers` and `all`) keeps every mail in the outbox even with SMTP settings, and Import says beside its preview whether the addresses in the file are mailed (held, only testers, or all). Without `MAIL_MODE` nothing changes (docs/site/self-host.md).
- `setFieldDefault` and `setFieldRange` set a field's default and its bounds, and `setFieldRules --sequence` numbers a whole-number field in turn; Studio's "What it does" writes those keys through them.
- Studio's "What it does" writes a kind of record's keys through their own operations: what it and its fields mean (setMeaning), the trash, the owner, what names a record, review, a field's rules, a conversation's fields, a capacity, a schedule, whose time a booking takes and fields unique together, each with that operation's checks and words in the history; setMeaning, setTrash, setOwner, setNamedBy, setReview, setFieldRules, setThread, setCapacity, setSchedule, setOccupies and setUnique list the keys they set. A page's search, filters, sort choice, default filter, export, favorites, own records only, contact block, period and meaning go the same way, through setSearch, setFilters, setSortable, setDefaultFilter, setExport, setFavorites, setMine, setContact, setPeriod and setMeaning. A section taken away and which records it shows go through removeSection and setSectionWhere, and a page's look keys (its table's columns, totals, view, sort and row actions, which filters show and how, a calendar's colour, view and filters, the frame, the width, a record's pictures and what it shows first, a form's field order and columns) through their own operations. A timer, an outgoing mail, a payment or an incoming call taken away, a timer's keys, an outgoing mail's recipients, a payment's model, amount, description, what it sets and who refunds, and what an action means go through removeTimer, removeOutgoing, removePayment, removeIncoming, setTimer, setOutgoingTo, setPayment and setMeaning. The whole app's look (the AI badge, the menu's layout and active look, the chrome, the assistant's voice, the theme's preset, colours, font, density and motion) goes through setAiBadge, setMenuLayout, setMenuActive, setChrome, setAssistantVoice and setTheme. Who can, the sign-in and roles file: who may sign up, the providers, the email domains, the administrators, a role's description and the new users' role, who gets Ask and whether it may change things, and what other programs reach with a key go through setSignUp, setProviders, setDomains, setAdmins, setRoles, setAssistant and setApi.

### The app's API

- A key whose role may set a field that refers to a user can look people up by name, as the role's form lists them: `GET /api/v1/users?name=` and the `people` tool, two letters or more, at most ten, each as id and name only. Other keys get a 404 and no such tool (docs/design/api-only.md §3.6).
- User references accept the string identifiers returned by reads, including updates through the API and assistant conversions. Ordinary model references retain integer identifiers; generated OpenAPI descriptions distinguish the two.

## 0.1.1 (2026-10-13)

### Breaking

None.

### The engine

- New apps get Ask on for everyone who signs in: the starters and the blank a first draft starts from have `assistant: { for: signed-in }` in `smithable.auth.yml`. An app without the block is unchanged.
- Outgoing calls to other services carry an `Idempotency-Key` header, the same on every try, so a receiver can tell a repeat. Behind the hosted service's egress proxy, a call to an address not yet connected says to connect it on the project's Connections page, and its retries go on (#568).
- Activity can be filtered to one outgoing target ("Sent to"): its deliveries under "Calls to <target>", with Send again for a call given up (#569).
- A new docs page, "Tell people and other systems", on outgoing mail and signed calls to other services (#570).
- Mail and calls into an app: a new `incoming` section in `smithable.yml` gives an app addresses (`/incoming/<name>`) that other services call, each adding a record from the call's JSON as a chosen role, or handing it to the app's own code; the caller's secret is the setting `INCOMING_<NAME>_SECRET`, and a repeat (by `Idempotency-Key`) is not acted on twice (#541). With `mail: true`, each mail passed on becomes a record, its attachments kept and reviewed as uploads are (#543). The section is new, so existing apps are unchanged. The docs page "Mail and calls into your app" says how.

### Security

- A record's links to related records show their titles only to people who may read those records (#553; fix `related-titles-access`).
- A record takes a new picture or document only with the receipt its upload gave to the same person for that field (#559; fix `upload-receipts`).
- `smithable security`: a check that cannot run to its end now fails as "could not check" instead of passing (#554).
- Outgoing calls to other services (the targets under `outgoing`) connect only to an address that was checked; behind an egress proxy (as on smithable.ai), calls go through it (#555; fix `outgoing-checked-address`).
- Request limits: the app's limit on changes per address keeps a bounded number of addresses, and Studio refuses request bodies over 20 MB (#556; fix `request-limit-memory`).
- Files uploaded but never saved on a record are removed a day later, and an app's stored files can be capped with the `UPLOADS_MAX_BYTES` setting (#563; fix `unsaved-uploads`).

Apps you host yourself get these only when regenerated with this version; apps on smithable.ai get them with the next release.

### The packages

- Each package has a README, so its page on npm says what it is and links to smithable.ai, the documentation and the repository. The READMEs appear on npm from this release on.

## 0.1.0 (2026-10-11)

The first public release. Spec version `0.1`, API `v1`.

### Breaking

None. This is the first release.

### What is in it

- **The spec and operations.** One technology-neutral `smithable.yml` with companion files for sign-in and roles, presentation, visible text and implementation policy, plus JSON Schemas for each. Every change is an operation with a check, a migration and a commit, and every one can be undone and redone. Plugins can add sections, operations and generators.
- **Generated apps.** An ordinary TanStack Start app with React, Tailwind, shadcn/ui, Drizzle and SQLite, with no dependency on Smithable. The output is byte-identical for the same input. Each app ships its own tests, a container with a `/data` volume, `robots.txt`, a sitemap and a privacy page.
- **Page patterns.** Lists with search, filters, sort and paging; record pages with related lists and "Add <child>"; dashboards; a calendar; booking with capacity; articles; calculators; a catalog with pictures and favorites; pages that show only the viewer's own records; a trash with restore; CSV import and export.
- **Access.** Roles and grants in `smithable.auth.yml`. Sign-in by email code or by an outside provider you bring keys for. Invitations and a users page. Public pages limited by a condition. Rate limits. Audit, access and app logs with one trace id per request, Activity, and each record's history.
- **Programs and assistants.** Keys, `/api/v1` with an OpenAPI description, and seven tools at `/mcp` for AI assistants. "Ask" in the app, and an administrator's inspector that answers as a chosen role.
- **Seven starters.** CRM, booking, invoicing, marketplace, records, status page and an API app, each with sample records and its own mark. Each starter's own description builds it with no model.
- **Studio.** Builder (no code) and Code mode on one live preview: a Look tab with thirteen preset themes and project themes, a spec editor with completion and problems shown in the text, Undo and Redo, a guide, the preview's outbox, and phone layouts.
- **AI, only where it is needed.** Routine changes need no model. `smithable new --describe`, `ask`, `code` and `teach` use the cheapest capable model you configure. Where a model may run is a setting (local only, EU only, best available).
- **Running and keeping it.** `build`, `security` (fast, normal, release), `deploy` (Docker, SSH, Compose), `backup` and `restore` to a folder or an S3 bucket (including point in time), `upgrade`, `update --security` and `detach`.
- **Languages.** The app kit's words are in language files: English and Swedish.
