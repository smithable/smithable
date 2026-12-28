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
  not a logo or icon (`website-generation.ts` 1087-1089), else a library concept picture: asked
  only when the landing page has a hero, gallery or media-and-text section, taken only with a
  source address and a full credit, and an error in the lookup leaves the list empty without a
  word (1092-1125); a hero never shows a placeholder (1157-1212). So a run can end with no hero
  picture and nothing said. Pictures are written at the size they came
  (`packages/cli/src/pictures.ts` 412). The logo becomes the app's logo
  (`website-generation.ts` 1242-1252).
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

Two readers, on both tracks:

- **The look**: the browser reader `theme --from` already has, run on the home page and two
  other pages (light and dark where the site has both), extended to read what §2.1 to §2.7 need.
  Its sheet stays outside the repository, like look-plugins.md §7's look sheets.
- **The structure**: the layout reader of the full track (`sourceLayout`), run on every page the
  crawl read, on the sample track too. On the sample track it keeps only structure: the page
  inventory (address, heading count, whether it has a form), each block's kind (picture and
  prose, cards, a form, a list) and each button's target (a page of the site, a form, a phone or
  mail link). Its words are not kept; the sample track writes its own, as today.

**How the look reader reads, and when it cannot.** It reads as `theme --from` does: as a
visitor, with Smithable's own user agent, after robots.txt allows the page, and it stops at a
refusal (`packages/cli/src/theme-from.ts` 315-333). It needs a browser, which the CLI has only
where Playwright is installed (334-340). Where none is, `new --from` does what it does today,
says in one line that the look was not measured and how to install the browser, and lists no
improvements (§3 claims nothing unmeasured). The structure reader needs no browser and runs
either way. Whether the hosted service runs a browser for this, and where, is a separate
decision, outside this note; §5's order is for the local CLI first.

**Where a figure cannot decide.** Some choices are not figures: the brand colour, the main
action, the trade, an unknown font's class, a picture's description. Each has an explicit order
of what is trusted, and a stated default when nothing matches, reported as "kept the default":

- *Brand colour*: the `theme-color` meta tag, else the logo's dominant saturated colour, else
  the background of the most used button, else the most used saturated colour of the page; a
  site with none of these (all grey) keeps the starter's primary, reported as such.
- *Main action*: the button that appears in the header or the first block and leads to a form
  page, a booking, or a phone link; with several, the one on the most pages, and on a tie the
  first in the home page's document order; with none, the starter's.
- *Trade*: matched by a table of trade words against the site facts' fields and navigation labels
  (`SiteFacts`, `packages/cli/src/site-facts.ts` 34-43); with no match, or two trades tied, the
  library's general pictures, said as such.
- *A font with no hosted match*: its generic family in the CSS stack (`serif`, `sans-serif`,
  `monospace`) chooses the class; with none, the theme's own.
- *Picture descriptions*: the site's `alt` where it has one; writing one needs the picture work's
  model, so it is a model step the owner allows, not a rule.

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

As built: the empty space between the content of blocks that follow each other (not at a hero, whose
height is its own, nor where a dark ground meets a light one) on the site's home. Its middle value gives every landing section one `rhythm`:
compact to 80 px, airy from 155 px, else the sections' own. Fewer than three such spaces say nothing.
The check passes when the widest and the narrowest differ by at most 72 px.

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

As built: each page read is opened once more on a 390 by 844 touch screen. A link inside a sentence
is not a tap target; a page with no word for phones is laid out wide, and its sizes are told as the
phone shows them.

### 2.7 A named look per section

Where the source's sections have a recognisable kind (a hero with an overlay, a band of cards, a
quote, a gallery), the section gets a named look of look-plugins.md §5 from a table in the code
(no model). The table's keys are measured features only: the block's kind, whether its
background is dark or light, whether it has a picture behind the text, and whether its cards have
a shadow or a border. One key gives one named look; a key not in the table keeps the starter's
look. There is no "nearest": the table either has the key or it does not. This is the one
step that changes what a section looks like beyond the theme, and it only ever picks among named
looks.

As built (`LOOKS` in look-rules.ts): a dark hero with a picture behind its text takes the photo
layout with the dark overlay, and a dark block without a picture the inverse band, but not a form (the red
of its marks and errors is faint there). The sections of
the app's home are paired with the blocks of the site's home by kind, in order. No band follows
another (each fades from the page and back), and a site that is dark all over gets none. A look that a section
does not take, or that leaves a text hard to read in the app's colours, is left out.

### 2.8 What is not changed

The business's name, logo, words (on the full track), the pictures it may use, its colours'
hues, and the order of its sections. No rule invents a feature, a page or a claim.

## 3. Telling the owner what was improved

An improvement is reported only after **the made app is measured** with the same reader as the
source, on the same viewports: the plan (what a rule set out to change) is not the result. Until
the built app has been measured, the list says nothing.

The improvements are recorded while the app is made, as data (a list of entries with a kind, the
before and after figures, and one sentence), in the project's own folder, so Studio and the CLI
read the same list and it can be shown again later.

- **On the first screen after the build** (Studio's first view, and the CLI's last lines), a
  short list in two parts:
  - **What you can see**: colours that now pass the contrast check, one type scale, the hero and
    its button, even spacing, the dark mode.
  - **What you cannot see at once**: speed (pictures made smaller, with the figure), accessibility
    (contrast fixed in N places, descriptions added to N pictures), mobile (what no longer
    overflows or is too small). Each is a measured before and after.
- Apart from both, **what the new site can do**: every text and picture can be changed in Studio
  or by asking Smith, forms keep what is sent, there is sign-in where the app has it. These are
  the app's abilities, not measured improvements: a visitor's view of the source cannot show what
  its owner could edit, so they are never worded as "better than before".
- At most five lines in each part, the largest first; the rest behind "All improvements".
- Each line in plain words, never a token or a figure without its meaning ("text easier to read:
  contrast raised from 3.1 to 4.6 on 14 elements").
- Nothing is claimed that was not measured: an improvement without its before figure is not
  listed.

## 4. The daily run scores better-than-source

T2108's daily local-business run builds one site a day and improves it with operations until no
operation makes it better. Today it judges "better" by eye. With this note:

1. **Measure both**: the source and the made app, with the same reader, on the same viewports.
2. **Mark each check of §2** from the two sheets (contrast passing, one scale, a hero with a
   button, pictures under the cap, no overflow on a phone, every source page with its own content
   has a page) as one of four: *already passed* (the source passed, the app passes), *improved*
   (the source failed, the app passes), *regressed* (the source passed, the app fails), *still
   failing* (both fail). A check that does not apply is left out.
3. **The day's result** is three counts, never one share: improved, regressed, still failing.
   Any regression makes the day a gap whatever the rest says. An operation that leaves any check
   *regressed* that was not before is undone (`smithable undo`) and written down as a gap, even
   when it also improved another; the run then tries the next operation. The run stops when the
   last operation kept made no check pass that did not (a *regressed* one put right counts too).
4. **Identity kept**: the brand hue within a small distance, the logo, the section order. A fail
   here is a gap even when the counts are good.
5. **The list of §3 is checked** against the sheets: every line is an *improved* check with its
   figures; an *already passed* check is never listed as an improvement.

Built as `node scripts/from-website-score.mjs <app> -- <operation> …` (docs/development.md), one
operation a run: the app alone is measured before and after it (the site's figures are those the
build kept), and it is undone or kept by point 3; one that cannot be measured is undone too. The hero, the heaviest picture (at most 512 KB, as
the import writes them) and the site's pages without one in the app are checks beside §2's. On the
sample track the logo is not judged: the site's pictures are not used there unless asked for.

The three gaps of the run of 2026-12-13, and where they land:

- **The source's own sections got no page of their own** (a service overview with its areas,
  references, careers with its own form were folded into the home's generic cards or dropped).
  A rule for the full track, from the structure reader of §2 (every page the crawl read): a page
  of the source with its own heading blocks becomes a landing page with a section per block, of
  the block's kind, in the source's order; a form on it becomes a model and a contact section.
  This is §2.8's "order of its sections" at page level. The sample track has none of the source's
  words, and no samples are written per block yet, so a page or section there would hold only
  filler. It places what a visitor can use: the sections the draft wrote, in the source's order
  and with their own words, and a form where the draft has no public one. Other pages are not
  made; the build says how many, and the sheet says why (T3720).
- **No hero picture for the trade**: §2.4, and a CLI way to choose a library picture for a section
  (`setSectionPicture` takes a library picture by concept or id).
- **The CLI's wording**: `setTexts` refuses to start a new section's item list without naming
  `setItems`, which does; `setHeroButtons … none` returns the first button to its default page
  where the help says it takes the button away. Both are small CLI tasks.

## 5. Order

1. Run both readers of §2 inside `new --from` (both tracks), on the source and on the made app,
   and keep the sheets outside the project; nothing changes in the made app yet. On the made app
   the structure reader reads every page of the app, and the sheet maps each source page to the
   app page made from it (or to none), so §4's page check sees a page that was dropped.
2. Colours (§2.1) and type (§2.2) from the sheet, each check marked from the two sheets (§4's
   four marks) and recorded as §3's data.
3. The list on Studio's first screen and the CLI's last lines (§3), from the measured marks only.
4. Hero (§2.4), source pages as pages (§4's first gap), pictures (§2.5).
5. The daily run's score (§4), so the steps after it are measured (built 2026-12-16).
6. Mobile (§2.6), spacing (§2.3), named looks per section (§2.7) (built 2026-12-16), with "All
   improvements" behind five lines a part.

The CLI wording points of §4 are independent and small; they can go first.

## 6. Out of scope

- Copying a look closely (the award-site studies, look-plugins.md §6, §7).
- The full-content track's rules on what material may be used; this note changes how the made site
  looks, not what it may take.
- Rewriting the business's texts for tone; the sample track's texts stay samples.
