# A small core, and every richer look as a look plugin

Status: proposal 2026-12-12 by Fable, not scheduled. Written apart from a second proposal on the
same question, then compared with it; the first step of §10, the scope rules of §3.4 and the
sheet of §8 take the second proposal's form, and §5 follows Johan's answer on where numbers go. §10's order is filled from the first
look sheet (the measuring script, §7). It changes one rule of look-breadth.md §3 and leaves
look.md §1.6 standing.

## 1. What was asked

Johan, 2026-12-12, on the product starter after its motion work, word for word (the studied
site's name is left out of this repository and stands as "[the studied site]"):

> I'm done. It's a bit cool, but doesn't look great. It's a 3-4 out of 10, where [the studied
> site] was like a 9 of 10 IMO. Not sure what to do actually. I want Smithable to be able to look
> as great, but for some reason it's often very hard for a session to "copy" the looks of a site,
> even one open source, so that we look as good. Ask Fable for advice. Our backgrounds and areas
> with opacity, or even the top menu looks much better at [the studied site]. But in general when
> we compare an awwwards site our version will not look nearly as good. Partly due to fonts,
> partly due to colors, shadows, opacity, animations but sometimes other context like video,
> images, real logos or whatever. It's very important that we can look great and I think we
> should allow more variations and be more able to "steal" a beautiful's site look more closely.
> We don't need to copy line by line of anything, but look at how they did it and make sure we
> can do something very close to it in our way.

And the same day, on the first advice, word for word:

> Regarding the look. Yes, I tihnk Fable's proposals sounds good, but I want to take it further,
> I see no reason why not to look at the css, html and UI elements as well when it helps.
> Especially if it's using the same tech as we do, or even more so when it's open source, but
> even when it's not, I approve that we use fonts, CSS, and other code, but I don't want us to
> copy line by line or anything like that, unless we can according to license. My biggest worry
> is that we get a cluttered spec files or custom CSS due to this, so have to think about part.
> One thing I have been thinking about is to break look out into some pluggable as well. Not sure
> why but for me it makes sense to have a core Smithable and ANY extra thing you do is by theme
> and plugis, but still you will the UI settings like we do. But for example one plugin could be
> WebGL backgrounds. Another could be to get aurora like background on a section, or rays of
> light that subtly moves. Or glass like cards with texts or images. Especially if we keep stuff
> by page or by section things SHOULD not break. And sometimes it's just that the fonts are
> better at the beautiful sites, so see what we can do there as well. Perhaps more fonts are
> needed and more local fonts, like one font for cards, one for headings, one for logo, one for
> paragraphs etc. I suggest Fable makes a suggestions on how to do this, and also let [a second session] do it
> in parallel and then compare the results. We must ensure as good results as possible for
> starters (easiest), from website and app generation by free text (here looks could perhaps
> come from the closest starters but we randomize some stuff for variation, like colors etc.).
> If we do plugins for something specific like more pages or more page sections or something
> like that, the test suite could generate screenshots for all options we support so I could go
> through and see that everything renders correctly, but first the sessions have a look at it
> ofc.

And on the one point where the two proposals differed (numbers in the theme, or names only),
word for word:

> perhaps we kind of keep themes as they are, and they are global, then you can further go to a
> page/section or some specific elements that support a speciifc "look". There we have a few
> named ones to pick from, but with advanced settings you can go further and choose between the
> ranges. How does that sound?

That is the shape of §3 and §5.

§9 says for each ask where it is met.

## 2. Why a close match is out of reach today

A theme says most of its look as a choice from a short list, by look-breadth.md §3: "a choice
from a fixed set … never a CSS value from the file". The lists are short where the eye is most
sensitive:

| What | What can be said today | Where |
|---|---|---|
| Shadow | one of five fixed strings | `SHADOWS`, `packages/core/src/theme.ts:81` |
| Glass | on or off; its opacity is one constant, 0.65, its blur and edge the kit's | `GLASS_OPACITY`, `theme.ts:386`; `surfaces.cards`, `theme-style.ts:100` |
| Something behind a section | one field, `aurora`: two washes of the primary | `FIELDS`, `packages/core/src/section-looks.ts:17` |
| Heading size, tracking | four steps, three steps | `theme-style.ts:85-87` |
| Fonts | 22 faces, in three roles: body, heading, labels | `FONTS`, `theme-style.ts:8`; the roles, `theme-style.ts:206` |
| Motion | three steps for the whole app | `motion`, `theme.ts:64` |
| The header's material | the card colour with a line under it, or laid over the first section; no translucent or floating one | the kit's `styles.css` |

A designed page sits between these steps and uses things no list has (a moving light, a mesh of
three colours, a floating glass menu). A session that tries to match it picks the nearest step
for every property, and twenty nearest steps add up to a different look. The second problem is
where a new thing goes: today each one is new keys in core, new CSS in the one kit stylesheet
every app gets, and new lines in a starter's ux file. That does not scale to many looks.

## 3. The shape: the theme stays, looks are added

| Layer | Holds | Scope |
|---|---|---|
| **Theme** | as today: colour tokens and their floor, the type scale, radius, spacing, shadow and motion steps, cards and header by name; plus fonts per role (§4) | global: the whole app, or a page that names another theme |
| **Look** (new) | one richer thing for one place: a field behind a section, what a section's cards are made of, the header's material and shape, a page's backdrop. A few named ones to pick from; ranges under Advanced (§5) | a page, a section, or an element that supports it |
| **Look plugin** (new) | the code behind a kind of look: its named looks, its options with their ranges, its floor check, its sample | us first, a project later (§3.3) |

The app's `smithable.ux.yml` says the theme's name as today, and on a page or section a look by
name (`field: rays-soft`). That is one word per choice. Numbers appear in a spec file only when
someone has opened Advanced, and then once, in one block (§5). **No CSS is ever written in a
spec file.** A theme already carries defaults per section kind (`ThemeUxDefaults`,
`packages/core/src/theme-default-schema.ts:15`), so a starter whose theme says "a hero has the
rays field" needs no line in its ux file at all.

### 3.1 What a look plugin is

One entry in one registry in core (`LOOK_PLUGINS`), the way section kinds and page patterns
register today (ARCHITECTURE §5.1), plus its files in the kit. An entry says:

- **its name and its slot**: where it may be chosen. Four slots, each the key the ux file uses:
  `field` (behind one section's content), `cards` (what a section's cards are made of),
  `header` (the header's material and shape), `backdrop` (behind a whole page). Each slot has
  its own rules of layout (§3.2);
- **its options**: each a choice from a list or a number in a range with a unit, and a default.
  Its named looks are named sets of options (`rays-soft`);
- **its envelope**: the lightest and darkest it can put behind text, over every option value
  and every moment of its motion. A plugin that cannot bound this (a photo behind it, a shader
  with free colour) says so, and then text over it always gets an opaque or tinted backing from
  the kit that holds the floor by itself;
- **its still form**: what it shows with reduced motion, without WebGL or on a slow device. Every
  plugin has one, and it is what the screenshots and the first paint show;
- **its files**: CSS, and script where it needs one, generated into an app **only when a look
  the app uses needs them**, in a fixed order. Moving aurora's rules out of the one stylesheet
  changes that file once for every app; an app must render as before (the generate snapshot and
  the theme sheet show it). After that step a new plugin changes no byte of an app that does
  not use it;
- **its sample**: one section with fixed text, used by the option sheets (§8) and the lab.

The first entries are things we have: `aurora` moves from `FIELDS` into the registry unchanged
(same name, same rendering), and today's `glass` cards become a `cards` plugin with the named
looks and ranges of §5. Then the new ones, by the order of §10: rays of light that drift, a
translucent header and a floating one, a mesh gradient field, and a field drawn by a shader.

### 3.2 Why things should not break

- **A field or a backdrop is decoration only.** It draws inside the layer the kit already puts
  behind a section's content (`[data-field-layer]`, the kit's `styles.css:169`; today that
  layer is as wide as the window, `styles.css:176`, and stays so), taking no clicks, with paint
  containment. It cannot move, resize or restyle anything, and sets no text size.
- **A cards look** sets a card's own background, edge, shadow and blur, nothing else: not its
  size, padding or content.
- **A header look** picks one of the kit's header shapes (bar, laid over, floating) and a
  material. The shape is the kit's: it owns the height, the room the first section leaves under
  a header laid over it (`styles.css:150`), wrapping and the menu on a phone, focus order and
  what takes clicks. A plugin cannot give a header a geometry the kit does not have.
- Its CSS is scoped to its own attribute. It reads the theme's tokens and writes none.
- **Contrast is checked on what is really stacked, not per look.** Two looks that each pass can
  fail together (a translucent header over a moving mesh; glass cards over a strong field). So
  core checks every *resolved use*: for each page and each mode it has, the theme that page
  uses, the section's band, its field, its cards look and the header over it, against every
  foreground there (text, muted text, links, button labels), at the worst point of the
  envelopes (§3.1). It runs on every operation that changes any of these, a project look
  edited later included, and at generation, and refuses with the place and the pair named.
  Where one layer is unbounded the backing of §3.1 is used. The tests include a pair that
  passes apart and is refused together.
- A script plugin starts when its section is on screen and stops when it leaves. One WebGL
  canvas is live on a page at a time; a second one shows its still form. No WebGL, a lost
  context, reduced motion or data saving: the still form.
- No library: a shader field is one fragment shader and about a hundred lines in the kit, with a
  size limit per plugin stated in its entry (10 kB compressed to start). The generated app still
  depends on nothing of ours (rule 4), and the code is plain to read.
- Deterministic: the same theme and spec give the same files (rule 6). What moves, moves in the
  browser from a fixed start.

### 3.3 Built-in first, a project's own later

ARCHITECTURE §5.1 says no public plugin API before real use. So the registry is internal first,
and all plugins are ours, in the kit, read and tested by us. When five or more are built on it, a
project's own look plugin (a folder under `smithable/plugins/`, written once with Smith's help
by "Teach Smithable") is the second use, with the same entry and the same checks. Until then,
the way out for a look nothing gives stays the style rule (smith-style-rules.md).

### 3.4 The settings stay the settings

A look is a setting like any today. Studio's Look tab shows, for the page, section or element
selected, the looks that fit it, by name with a small preview; "Advanced" under it opens the
ranges (§5). All of it goes through the ux file's existing operations, with undo. A page gives a
default for its sections, a section's own choice wins, and `none` switches an inherited look
off (§5 has the grammar). Smith tries, in order: a theme choice, a named look, a range under Advanced, and last a
style rule.

### 3.5 Shapes behind a hero's headline

The owner's ask: "can we make image less heroes like "Make time slow down" ... for the user to try
this out would be nice I think as an option to using picture, or when we have no good pictures for
example", and, of the numbered drafts, "I like 02, 04, 12 the most, but all except perhaps 06 are
good, and we could include all in a picker I think. I didn't like the dark colors." The softer dark
colours were then answered "yes, looks fine", with "not sure if we follow theme colors anyway".

The first three, `shapes-horizon` (02), `shapes-slopes` (04) and `shapes-fan` (12), are one
plugin, `hero-shapes`, a `field` look on a plain hero, so they come with what a field has: the
operation, its check at generation, the page's default and the plugin's own stylesheet only in an
app that uses one. They differ from the other fields in three ways, named in the registry (`washed`):

- **The field is the primary**, across the hero's whole width, and the text on it is the primary's
  own text colour, as a cover hero's brand wash is; in dark mode 35% of the primary over the page's
  background and the page's own text. The shapes mix from that towards the text colour, so every
  colour comes from the theme and follows a change of it.
- **No text stands on a shape.** On a wide screen they begin where the 48rem text column ends (the
  headline's width) and fade in over a quarter of the window; below `lg` they fill a strip at the
  hero's foot, under the text, the facts, the shortcuts and the arrow. The pair that is checked is
  therefore the theme's own, with 2% of a tint of headroom at the column's edge: a theme whose pair
  does not read refuses them, as it does any field.
- **The picture is kept.** Choosing a shape sets the layout to `plain` and the field, in one
  change; the hero's picture stays in the content, and a picture layout takes the field away and
  shows it again. The Studio form offers them beside the layouts. Nothing chooses a shape by itself:
  an app that says none has the plain headline, and no shape is the fallback for a missing picture.

Not here: the other nine drafts (a look is a name in the registry and its CSS, so they can follow),
cut-out objects with matching shapes, and the choice of what a new app gets.

## 4. Fonts

- **A font per role.** Today body, heading and labels. Added: `brand` (the app's name where the
  header and footer show it as text) and `cards` (a card's title and figures). Header brand and
  cards fall back to headings, and heading and labels to body. The footer keeps its body face
  until the theme names a brand face. Named brand, card and label faces use available weights
  without browser-synthesized bold. At
  most four faces in one theme, since each is a download for the visitor; a fifth is refused
  with that reason.
- **More fonts.** From 22 to about 60, picked so that every class a designed site uses has three
  or more to choose from (geometric, grotesque and humanist sans, old-style, transitional and
  high-contrast serif, slab, mono, condensed display, soft display, script). Open licence only,
  variable where the face has it, hosted by the app itself as today. A font is one row in one
  table (name, package, weights, class, display-only or not, and the proportions §7 matches by),
  added by a script that reads the licence from the package and refuses any that is not open.
  Only the faces a theme names are installed in an app.
- **The owner's own font** (later, its own step): a font file the owner uploads to the project
  and names in the theme, for a role. The owner states that they hold the licence. It is the one
  case where a face is outside the list.
- **Matching a site's fonts.** An open-licence face on the reference is added to the table and
  used as it is. Any other is matched by the nearest in the table by class and proportions, and
  the type settings (size, tracking, leading, weight) close most of what is left.

## 5. Named looks first, ranges under Advanced

Each look plugin offers **a few named looks** (`rays-soft`, `rays-bold`, `glass-frosted`,
`glass-clear`, `floating-glass`). That is all most people see, and all a spec file says.

**Advanced** opens the plugin's ranged options for the page, section or element one is standing
on: a slider or a choice per option, inside its checked range, with the preview beside it. What
is tuned is saved as a **named look of the project**, once, in one `looks:` block of
`smithable.ux.yml`; the section still says one word:

```yaml
looks:                         # only present when someone has used Advanced
  dusk:                        # this project's own look, a mesh field
    from: mesh-calm            # the named look it started from; only what differs is written
    colors: [primary, accent, chart-3]     # tokens, so both modes and the check follow
    share: 30                  # percent of the section the colour covers
    period: 24                 # seconds for one drift
  panel:
    from: glass-frosted
    opacity: 0.5               # 0 to 1
    blur: 20                   # px
header: { look: floating-glass }   # app-wide: a built-in named look, under each page's own (the header's other keys stay a page's)
pages:
  home:
    field: rays-soft           # the page's default for its sections
    sections:
      hero:    { field: dusk }           # the project's look, by name
      pricing: { field: none, cards: panel }   # none switches the inherited field off
      faq:     {}                        # inherits rays-soft, if its kind takes a field
```

- **One word per slot, one name space.** The value of `field`, `cards`, `header` or
  `backdrop` is a built-in named look, a project look, or `none`. A project look may not take a
  built-in's name (refused, with the clash named), and its slot is that of the look it is
  `from`, so a field look on `cards` is refused.
- **Inheritance**: app, then page, then section; the nearest wins; `none` stops it. A section
  kind that does not take a slot (a kind with no field layer, or no cards) skips what it would
  inherit for it, silently; naming that slot on it directly is refused.
- **Editing a look used in several places.** Studio and Smith ask: everywhere it is used (with
  the count), or only here. "Only here" makes a second project look and points this one place at
  it. Sliders change that entry in place, so repeated edits never add copies.
- **Kept small by the operations.** An option equal to the value it is `from` is not written; a
  project look with nothing left that differs is replaced by the built-in's name; one that
  nothing uses any more is removed with the operation that dropped its last use, and comes back
  on undo. Rename changes the entry and every use in one operation; delete is refused while it
  is used.
- A tuned look is used by name wherever it fits, so ten sections with the same tuned glass are
  one entry and ten words, not ten sets of numbers.
- **Ranges and units** are part of each option's schema (opacity 0.35 to 0.9; blur 0 to 40 px;
  a field's share 5 to 60 percent; a period 8 to 60 seconds). A key the plugin does not have, or
  a number outside its range, is refused with the range in the message. No positions, no sizes,
  no free CSS (look.md §1.6 stands). The words are about what is seen: no option or look is
  named after how it is drawn (the shader field is not called by its renderer).
- Ranges, and not free values, are what let contrast be checked at the worst case, Studio
  offer a slider, and a script write a look from measured figures (§7).
- A tuned look that a starter needs becomes a named look of the plugin itself, so every app can
  pick it and the starter's files carry no numbers.
- **What stays in the theme.** Heading size and tracking, the type scale and the motion step
  are not looks: they stay global, named choices of the theme, and get more names where the
  look sheet (§7) shows a gap. A cards look carries its own shadow, since that is part of what
  the card is made of.

**Each option earns its place.** A range is not there because one site had the figure. An option
enters a plugin only with, in its pull request: two different starters or apps that need
different values of it; its fixed mapping to output; what is unclear without it; and why a named
look or a style rule does not do (the five questions of ARCHITECTURE §2.4). A plugin starts
with named looks only; its options open one by one as that is shown.

## 6. Taking a look from a site

What a session may do, from Johan's words above:

1. **Read** the page as a visitor does: its HTML, CSS, how its elements are built, what moves.
2. **Take the figures and the technique** freely: sizes, ratios, colours, layers, durations, how
   an effect is made (two gradients and a blur, a shader with moving noise).
3. **Take code or a font file only where its licence allows**, and then as the licence asks
   (its notice kept, the source named in the plugin's header). Otherwise write our own from the
   technique. No line-by-line copy without such a licence.
4. **Never** the reference's text, pictures, logos, marks or name, and a theme made this way has
   a name of its own and is not made to pass for a named company's brand.
5. A reference that is someone's site is not named in this repository, its pull requests or
   commits, and its measured sheet and screenshots stay outside it. (A source whose licence asks
   to be named is named, as point 3 says.)

**Where what is taken lands.** A technique becomes a look plugin or a new range in one; figures
become a theme. Never a stylesheet in a starter, and never lines in a spec file. If the thing is
worth having once, it is worth having as a plugin every app can choose, and it gets the checks of
§3.2 and a sheet of §8.

## 7. Matching by measuring

A session copies a look badly from a screenshot because a picture gives it no figures. The
measuring script (its own task, in work) reads a page in a browser and writes a **look sheet**:
faces, sizes, weights, tracking and leading per role; colours and their shares; every gradient's
colours, stops and area; shadows; radii; opacity and blur of translucent surfaces; the header's
height and material; durations and curves of what moves. The same script reads our page. The
difference of the two sheets, largest first, is the work list.

1. Measure the reference, write its sheet (outside this repository).
2. `scripts/look-match.mjs <sheet>` writes candidate looks and theme choices: each figure to a
   plugin option, clamped to the range, each face to the table's nearest. Every mapping is a
   table in the script, as theme-import.mjs has for the catalogs. No model is asked.
3. Generate, measure ours, compare. A person or a session changes only what the list names.
4. What stays among the largest differences and has no key is a gap: a task for a plugin or a
   range, not a one-off.

## 8. Where looks come from, and how they are checked

- **Starters first.** Each starter has its own theme, made as above and judged by Johan. They
  are where a great look is easiest, and every plugin is first used by one.
- **An app or site from free text** takes the look of the closest starter (the choice the start
  already makes) and varies it once, at creation, from a seed: the primary's hue within the
  bounds the floor allows, a different preset of the same plugins, a font pair from the same
  class pair. The result is written as the project's own theme file, so it is a file like any
  other afterwards: the same input and seed give the same app, and nothing is random later.
- **Option sheets.** The existing theme sheet (`scripts/theme-sheet.mjs`) is extended: for each
  plugin, its sample with every named look, every value of each choice option and both ends of
  every ranged option, in both modes,
  with an untreated neighbour section and a second page using the same section name to show a
  leak of scope. The cases are derived from the registry, and a cheap check fails when a look
  has no case. By script, with no model. It runs when a plugin's own files
  change and before a round is shown, not on every pull request. A session reads the sheets
  first and fixes what is wrong; then they are shown to Johan.
- **Tests.** Per plugin: its entry's schema and the contrast refusals (§3.2) as unit tests, its
  still form in the generate snapshot when a starter uses it. A plugin with a script gets one
  short browser check in the run that already exists: it moves, it shows its still form with
  reduced motion and after a lost context, and it stops off screen. A plugin of CSS alone gets
  no browser step.

What this does not fix (look-gap.md §2): composition and content come first. A film behind a
hero, real customer logos and photography made for the page are content the owner brings or the
picture work supplies; a page with every plugin and weak content still reads as a template.

## 9. Where each ask is met

| Asked | Met by |
|---|---|
| "keep themes as they are, and they are global" | §3's first row; §5's "What stays in the theme" |
| "go to a page/section or some specific elements that support a speciifc 'look' … a few named ones to pick from" | §3's second row; the four slots (§3.1); the grammar of §5 |
| "with advanced settings you can go further and choose between the ranges" | §5, Advanced and the project's `looks:` block |
| "let [a second session] do it in parallel and then compare the results" | done before this text: the status line says what was taken from the second proposal |
| "I want Smithable to be able to look as great" | §3 to §7; §8's last paragraph names what stays open |
| "Our backgrounds and areas with opacity, or even the top menu looks much better" | the `field`, `cards` and `header` slots (§3.1), each with named looks and ranges under Advanced (§5) |
| "Partly due to fonts, partly due to colors, shadows, opacity, animations" | §4; the looks of §5 for glass, shadow on cards and motion per section |
| "but sometimes other context like video, images, real logos" | not here: §8's last paragraph |
| "we should allow more variations" | several named looks per plugin and ranges under Advanced (§5); the seeded variation (§8) |
| "be more able to 'steal' a beautiful's site look more closely" | §6 and §7 |
| "look at the css, html and UI elements as well"; "use fonts, CSS, and other code"; "copy line by line … unless we can according to license" | §6 points 1 to 3; §4's last point for fonts |
| "My biggest worry is that we get a cluttered spec files or custom CSS" | §3 and §5: one word per choice, often nothing (theme defaults); tuned numbers once, in one block, reused by name; no CSS in a spec file; §6: what is taken lands as a plugin or a named look, never as a stylesheet |
| "a core Smithable and ANY extra thing you do is by theme and plugis, but still you will the UI settings" | §3's layers; §3.4 |
| "WebGL backgrounds … aurora like background on a section, or rays of light … glass like cards" | §3.1's first entries; §3.2 for the limits of a shader field |
| "keep stuff by page or by section things SHOULD not break" | the four slots (§3.1) and §3.2 |
| "more fonts … more local fonts, like one font for cards, one for headings, one for logo, one for paragraphs" | §4 |
| "as good results as possible for starters (easiest), from website and app generation by free text … closest starters but we randomize some stuff" | §8 |
| "the test suite could generate screenshots for all options we support … first the sessions have a look" | §8, option sheets |

## 10. Order

Each step is one pull request across core and the kit, with its schema, `docs/spec/v0.1.md`,
its tests (§8) and its controls in the lab and Studio's Look tab. Each new key says how it
passes the five questions of ARCHITECTURE §2.4 in its pull request.

1. The registry, with `aurora` moved into it rendering as before, the check of resolved uses
   (§3.2), files generated only when used, and one
   new field, moving rays, tried on the product starter's hero beside aurora (with the header
   and the next section, phone and desktop) before anything larger is built.
2. Glass and the header as plugins with their named looks and Advanced ranges (Johan named
   translucent areas and the top menu first).
3. Fonts: the two new roles, then the table grown by script.
4. The option sheets, before the mesh field. After building, run
   `node scripts/theme-sheet.mjs --options --out <new-folder-outside-the-checkout>`
   through the heavy job wrapper. Use `OPTION_SHEET_MODULES` to point to a prepared app's
   node_modules. The run makes one Product app with a page per named field, glass card,
   header and hosted heading face. Every page has the same long action, plain hero without
   media and following cards. Compare with the untreated page at 1440 and 390 pixels,
   light and dark with reduced motion. Each PNG shows one complete page. This is a manual
   browser run outside the units job.
5. The mesh field.
6. More named steps in the theme for heading size, tracking and motion, where the look sheet
   shows a gap (§5, what stays in the theme).
7. `scripts/look-match.mjs`; the product starter matched again and shown beside the earlier one.
8. The shader field. The seeded variation for free-text apps.
9. A project's own look plugin; the owner's own font.

Steps 2 to 6 are reordered by the first look sheet's ten largest differences between the
product starter and its reference, each marked as closed by a plugin, a range, content, or
nothing here.

## 11. Out of scope

Free CSS in a theme or a spec file; positions; sizes; a style for one element; film and logo content; a
page editor; a model choosing values at generation time; a public plugin API.
