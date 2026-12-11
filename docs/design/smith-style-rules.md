# A look the controls cannot give: Smith writes a style rule

Status: proposed, not scheduled

Someone asks Smith for a look: "make the price in the table bold", "a softer shadow on the
cards on the home page". Most such requests are a theme value or a section's look, and Smith
proposes that operation as today. Some are not: the app has no setting for them. Today Smith
answers that it cannot be done and points at `src/custom/styles.css`
(`packages/ai/src/propose.ts`, the `none` answer), which leaves the person to write CSS by hand.

This note proposes that Smith writes that rule itself, shows it before it is applied, and keeps
it where the person's own CSS already lives. The second half is about what Studio knows of what
the person has looked at, since a style rule is only as safe as the pages and screen sizes it
was seen on.

## What stays as it is

- The manifest holds no CSS. `docs/ARCHITECTURE.md` (the landing sections) rules out custom CSS
  in the spec, and nothing here changes that: a style rule is not a spec word, and no companion
  file gains one.
- A control comes first. Smith proposes a style rule only when no operation gives the look
  (rule 3: deterministic before AI). When a later release adds the setting, the rule is still
  the person's and stays until they remove it.
- `src/custom/styles.css` is the person's file, never overwritten, and wins over the kit's
  styles (the generated README, "Custom styles"). The hooks a rule may rely on are the ones
  that section lists: `data-page`, `data-kit`, `data-part`, `data-field`, `data-section`.

## The rule

One request gives one rule set: one selector and its declarations.

**Where it applies.** Smith asks each time, before it writes anything: everywhere, or only the
page or section the person has selected. The answer decides the selector's first part
(`[data-page="orders"]`, `[data-section="hero"]`, or none). There is no remembered default; a
rule that reaches further than the person meant is the commonest way a look breaks.

**What it may aim at.** Only the kit's hooks, combined by descendant: a page, a kit component,
a part, a field, a section. No class names, no element order, no `:has()` reaching outside the
part, no `*`. A selector that matches nothing in the running preview is refused with the reason.

**What it may change.** Looks only: colour, background (colours and gradients, no images),
border, radius, shadow, spacing inside a part, type size, weight and style, opacity above a
floor. Colours are the theme's own variables where one fits, so the rule follows light and dark.

**What it may not.** Anything that moves or hides: `display`, `position`, `visibility`,
`width` and `height`, `overflow`, `z-index`, `transform`, `content`; `@import`, `url(…)` to
anywhere, `!important`, an at-rule other than the kit's own breakpoints and
`prefers-color-scheme`. The list is an allow-list in code, checked on the parsed rule, not a
filter on Smith's text: what is not on it is refused, and Smith says which part and offers the
nearest thing it may do.

## Before it is applied

The rule is shown in the preview first, not written. The preview gets it as a style element
Studio adds through the preview's own message channel (`apps/studio/src/shared.tsx`), so
nothing on disk changes and closing the proposal leaves no trace.

Applying is a notification bar over the preview, not a button in the chat:

- it says what the rule changes and where (everywhere, or the page or section named);
- it asks the person to look through the whole app before applying, and lists what they have
  seen with the rule on and what they have not (see the next section);
- it shows warnings when there are any, each in a line: text whose contrast against its
  background falls under the floor the theme check uses (`packages/core/src/theme-fit.ts`), in light or in dark; a screen size the rule was
  not seen on; a page the selector matches that was not opened;
- it has two actions: apply, and discard.

A warning does not stop the person. They own the look; the bar's work is that they apply it
knowing what was not checked.

## Where it is kept, and undoing it

Applied rules live in `src/custom/styles.css`, between two marker comments, one rule set per
request with a comment line above it giving the request's words and date. What is outside the
markers is the person's own and is never read for meaning or changed.

Writing it is a host command, as `smithable customize` is (`packages/cli/src/customize.ts`): it
refuses on uncommitted changes, writes the file and makes a checkpoint, so one request is one
undo. The engine packages stay free of disk access (rule 8); the allow-list and the selector
grammar are in core so that the CLI, Studio and Smith check a rule the same way.

Studio lists the applied rules under the theme's settings, each with its words, where it
applies and a remove action (the same command, the other way). After a kit update, a rule whose
selector no longer matches anything in the app is listed as "no longer applies" and offered for
removal; it is never removed silently.

## What the person has looked at

Studio records, for the app's current version, which pages were shown in the preview and at
which of its three widths (desktop, tablet 820, phone 390: `apps/studio/src/shared.tsx`). It is
a record of the preview's own navigation messages: page name and width, nothing of what a page
showed and nothing typed into it. It is kept with the project's local Studio state, not in the
manifest, and starts again when the app's version changes in a way that touches the page.

It is used in two places:

1. The notification bar above: "seen with this rule on" is that record, counted from the
   moment the proposal was shown.
2. The release review (`apps/studio/src/release-review.ts`): a new part, a suggestion and never
   a blocker, listing pages changed since the last release that were not opened, and pages
   opened at one width only. Each line opens that page at that width.

The record says what was shown, not that it was right. The review's wording keeps to that:
"not opened on a phone", never "not tested".

## Order of work

1. The allow-list and selector grammar in core, with its tests; the host command that writes
   and removes a rule; the README's "Custom styles" section names the marked block.
2. Smith proposes a rule when no operation fits, asks where it applies, and Studio previews it
   without writing; the notification bar with contrast and "selector matches nothing" checks.
3. The record of pages and widths seen; the bar's "not seen" warnings; the release review's
   suggestion.
4. The list of applied rules in Studio, with remove and "no longer applies".

Steps 1 and 2 are useful alone. Step 3 is small beside them and is what makes a rule's
warnings worth reading; step 4 can follow once people have rules to list.

## Open

- Whether a rule may be aimed at one record's row (a `data-record` hook does not exist today);
  proposed: no, a look that depends on a record's values is a spec matter.
- Whether hover and focus states may be styled; proposed: yes for colour and shadow only, and
  never the focus ring.
