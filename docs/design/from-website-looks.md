# From a website: keep who the business is, improve how it looks, and say how

Status: proposal 2026-12-13 (w5), not scheduled. From Johan's words of 2026-12-13: when an
award-listed site is rebuilt the aim is to get as close to it as possible, but a site made
from a business's own website should improve its looks where it can, since no company will switch
to a site that looks the same unless it is offered a list of improvements, some of which cannot
be seen on a first look. Copying a look closely stays with the look studies
([look-plugins.md](look-plugins.md) §6, §7). Builds on [look.md](look.md), the theme import of
`smithable theme --from`, and the named looks of [look-plugins.md](look-plugins.md) §5.

Johan's words (2026-12-13), and where each is met:

- "When we make awwwards sites we want to get as close as possible" - unchanged: the look studies
  of look-plugins.md §6, §7; out of scope here (§6).
- "but from website we should actually make improvements to the looks where we can" - §2, by rule
  from what is measured, with what is never changed in §2.8.
- "No company will want to switch to a same looking site unless we can offer bullet points of
  improvements" - §3, the list on the first screen after the build.
- "that cannot be seen, but that is harder to show in first impression" - §3's second part (speed,
  accessibility, mobile, editing), each with its figures; §4 checks the figures.

His earlier words on the daily runs ("local businesses first, one per day"; "common business site
and common trades") are the run of §4, unchanged.

Nothing here names a site. The daily runs that this note draws on keep their sites, texts,
pictures and builds outside this repository, and so do the sheets proposed below.

## 1. What the path does today with the source's look

`smithable new <dir> --from <url>` reads the site as a visitor and drafts the app from it. Of the
site's look it takes very little, and only on the full-content track:

- **The pages are read as raw HTML** (up to three link levels, `packages/cli/src/site-fetch.ts`
  27-97); no browser and no computed styles. External stylesheets are not read.
- **The sample track reads no look at all**: the layout hints stay empty
  (`packages/cli/src/new.ts` 289), and the site's facts become the description of a generic
  local-business app (`new.ts` 405-406). The daily local-business run uses this track.
- **The full-content track** reads layout hints from the first five pages
  (`packages/cli/src/website-layout.ts` 92-157): the body and heading fonts from inline styles and
  inline `<style>` rules only (97-114), up to sixteen heading blocks with two paragraphs and three
  buttons each (115-136), a dark overlay where the first block has a dark gradient (39-44, 142),
  and which side a picture sits on (72-89, 143-149).
- **Colours are never taken.** The palette is whatever the drafting model picks with its
  `setTheme` step (`packages/ai/src/draft-operations.ts` 84). Radius, shadow, density and motion
  come from that theme too (`website-layout.ts` 206, 219-233).
- **Fonts** (full track): the heading font is matched to a hosted font by name
  (`website-layout.ts` 196-200, through `matchSiteFont`); the body font is the site's unless it is
  a display face (207-208); the pair becomes a theme `website-type` set on the landing page
  (216, 235-254; written in `new.ts` 841-844, 902-905).
- **Sections** (full track): the model is told to keep the section order, picture and prose
  become a media-and-text section, prose a text section (`packages/cli/src/website-generation.ts`
  870); a section's picture side and a hero's dark overlay are set only where exactly one source
  block has the same title (`website-layout.ts` 159-188, `new.ts` 827-840). Which of the site's
  pages become pages is left to the model; no code maps them.
- **The hero picture**: the site's own picture marked as a hero, else its first picture that is
  not a logo or icon, else a library concept picture; a hero never shows a placeholder
  (`website-generation.ts` 1083-1212). Pictures are written at the size they came
  (`packages/cli/src/pictures.ts` 412). The logo becomes the app's logo (1242-1252).
- **Rules that change the look**: none that improve it. The heading weight is clamped to what the
  font has (`website-layout.ts` 211-215) and a display face is never the body (208). The contrast
  rules that exist (the primary to 3:1, text from 4.5:1 up to 13:1;
  `packages/cli/src/theme-from.ts` 232-233, 255-257) sit in `themeFromLook`, which only
  `smithable theme --from` calls (`packages/cli/src/cli.ts` 318), with the browser reader that
  measures colours, corners, shadows and fonts (`theme-from.ts` 14-25, 288).
- **What the owner is told about the look**: nothing, unless the heading font failed ("The source
  heading font could not be applied. Kept the draft theme.", `new.ts` 846). The last lines say
  "Created … Open it in Studio" (`new.ts` 1324-1326).
- **No score** compares the made site with the source, in either direction; the theme lab's
  "fidelity" check compares the lab with a starter, not with a site.

So today the made site is neither close to the source nor better than it by rule: it is the
draft theme the model chose, with the site's fonts on the full track.

## 2. Improvements that can be made by rule

The principle: **measure the source, keep its identity, and change only what a rule can show to
be better**, each change with its reason in words. Identity is the name, the logo, the colours
that work, the pictures the owner may use, the order of what the business says. Everything below
runs without a model, from figures, so the same site gives the same improvements.

The measuring is the browser reader `theme --from` already has, run on the home page and two
other pages (light and dark where the site has both), extended to read what §2.1 to §2.7 need.
Its sheet stays outside the repository, like look-plugins.md §7's look sheets.

### 2.1 Colours: keep them where they work, fix them where they do not

- The brand colour is the site's most used saturated colour (the reader's `primary`); it is kept
  as the primary, moved only until it stands 3:1 from the page and carries 4.5:1 text, as
  `themeFromLook` already does. A colour moved is an improvement to report ("the brand green
  darkened slightly so its buttons pass the contrast check").
- Text is raised to 4.5:1 on its background, and further where the tokens derived from it would
  not read (the existing 4.5 to 13 steps).
- A site with no dark mode gets one derived from its light colours (already done by
  `themeFromLook`); that is reported as new.
- A site whose colours fail and cannot be moved without losing the hue (a pale yellow brand)
  keeps the hue on surfaces and gets a darker shade of it for text and buttons.

### 2.2 Type: one scale, a pair that is checked

- The source's sizes per role (body, h1 to h3, small) are read and compared with the theme's
  named scales; the nearest scale wins. Two headings of the same level at different sizes, or a
  body under 16 px on a phone, are what the scale fixes, and each is reported.
- The pair: the source's faces are matched to hosted fonts by `matchSiteFont`. A heading face with
  no match keeps the site's class (serif, sans, slab, display) through the font table's nearest of
  that class, not the theme's default. A body in a display face is replaced (already done).
- Line length and leading come from the theme; a source with lines over about 90 characters or a
  leading under 1.3 is told it got shorter lines and more air.

### 2.3 Spacing and density

The source's section padding and the gap between blocks are read and mapped to the theme's named
densities. Uneven spacing (sections that differ by more than a step) becomes one density; that is
seen, but reported only as "even spacing between sections", since it is not something an owner
asked for.

### 2.4 A hero

Every made home gets a hero with one main button. Where the site has a hero picture, it is used;
where it has none, a picture from the library chosen for the business's trade (the gap the daily
run of 2026-12-13 found: none was chosen, and the CLI could not choose one afterwards). The hero's
main button is the site's main action (a quote, a booking, a call), read from the buttons the
layout hints already keep; the run found a hero with no button.

### 2.5 Pictures

Pictures are resized and encoded for the screen they are shown on (a few widths per picture, as
the library's pictures have), with a size cap, and given a description where the site had none
and the picture work can write one. Each is reported together as a count ("12 pictures made 70 %
smaller for phones"), since the owner sees the effect only as speed.

### 2.6 Mobile

The made app is responsive by construction; what is reported is what the source lacked, measured
on a phone-sized viewport: sideways scrolling, tap targets under 44 px, text under 16 px, a menu
that does not fit. Those that the source had and the app has not are the improvements.

### 2.7 A named look per section

Where the source's sections have a recognisable kind (a hero with an overlay, a band of cards, a
quote, a gallery), the section gets the named look of look-plugins.md §5 nearest to it, from a
table in the code (no model). Where the source has none, the starter's looks stay. This is the one
step that changes what a section looks like beyond the theme, and it only ever picks among named
looks.

### 2.8 What is not changed

The business's name, logo, words (on the full track), the pictures it may use, its colours'
hues, and the order of its sections. No rule invents a feature, a page or a claim.

## 3. Telling the owner what was improved

The improvements are recorded while the app is made, as data (a list of entries with a kind, the
before and after figures, and one sentence), in the project's own folder, so Studio and the CLI
read the same list and it can be shown again later.

- **On the first screen after the build** (Studio's first view, and the CLI's last lines), a
  short list in two parts:
  - **What you can see**: colours that now pass the contrast check, one type scale, the hero and
    its button, even spacing, the dark mode.
  - **What you cannot see at once**: speed (pictures made smaller, with the figure), accessibility
    (contrast fixed in N places, descriptions added to N pictures), mobile (what no longer
    overflows or is too small), editing (every text and picture can be changed in Studio or by
    asking Smith, the site has sign-in and forms that keep what is sent).
- At most five lines in each part, the largest first; the rest behind "All improvements".
- Each line in plain words, never a token or a figure without its meaning ("text easier to read:
  contrast raised from 3.1 to 4.6 on 14 elements").
- Nothing is claimed that was not measured: an improvement without its before figure is not
  listed.

## 4. The daily run scores better-than-source

T2108's daily local-business run builds one site a day and improves it with operations until no
operation makes it better. Today it judges "better" by eye. With this note:

1. **Measure both**: the source and the made app, with the same reader, on the same viewports.
2. **Score each improvement of §2** as met, not met or not applicable, from the two sheets
   (contrast passing, one scale, a hero with a button, pictures under the cap, no overflow on a
   phone, every source page that had its own content has a page). The day's score is the share
   met; a regression (something the source had and the app lost) counts against it.
3. **Identity kept**: the brand hue within a small distance, the logo, the section order. A fail
   here is a gap even when the score is high.
4. **The list of §3 is checked** against the sheets: every line has its figures.

The three gaps of the run of 2026-12-13, and where they land:

- **The source's own sections got no page of their own** (a service overview with its areas,
  references, careers with its own form were folded into the home's generic cards or dropped).
  A rule for the sample track: a page of the source with its own heading blocks and more than a
  short paragraph becomes a landing page with those blocks as sections, and a form on it becomes a
  model and a contact section. This is §2.8's "order of its sections" at page level.
- **No hero picture for the trade**: §2.4, and a CLI way to choose a library picture for a section
  (`setSectionPicture` takes a library picture by concept or id).
- **The CLI's wording**: `setTexts` refuses to start a new section's item list without naming
  `setItems`, which does; `setHeroButtons … none` returns the first button to its default page
  where the help says it takes the button away. Both are small CLI tasks.

## 5. Order

1. Run the browser reader of `theme --from` inside `new --from` (both tracks), and keep its sheet
   outside the project; nothing changes in the made app yet.
2. Colours (§2.1) and type (§2.2) from the sheet, with the improvement list recorded (§3's data).
3. The list on Studio's first screen and the CLI's last lines (§3).
4. Hero (§2.4), source pages as pages (§4's first gap), pictures (§2.5).
5. The daily run's score (§4), so the steps after it are measured.
6. Mobile (§2.6), spacing (§2.3), named looks per section (§2.7).

The CLI wording points of §4 are independent and small; they can go first.

## 6. Out of scope

- Copying a look closely (the award-site studies, look-plugins.md §6, §7).
- The full-content track's rules on what material may be used; this note changes how the made site
  looks, not what it may take.
- Rewriting the business's texts for tone; the sample track's texts stay samples.
