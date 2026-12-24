# Logos drawn by rule

An experiment, 2026-12-24, in `apps/logo-lab`. Nothing in the engine, Studio or a generated app uses it. The question: can an app get a good-looking logo, a mark or a whole signature with the name, from rules, its name and a seed? [app-logo.md](app-logo.md) is what apps have today: the name as a wordmark and the initials on a tile, with "lettering styles" named there as a second step. This could be that step.

**Yes, by rule.** Open faces as outlines, a set of solid symbols and about twenty ways to put them together give logos that look made for the name. Each is one SVG of paths, with no font to load, for a light and a dark ground, with a square mark beside it.

![Twenty-four logos the lab drew](logo-generator.png)

The picture is a chosen selection; `scripts/sheet.mjs` prints what comes out unchosen.

## What logos are made of

The guides agree on the kinds (wordmark, lettermark, symbol, the two together, emblem) and name symbol with name as the most used, with the wordmark next. That is design writing, not a count. What they say makes one work became rules here: the name stays readable, a symbol in a letter's place fills the space the letter had, symbol and letters weigh the same, few colours, and it holds when small and on dark.

## How it works

`logos({ name, description, seed, brand?, recipe?, tone?, count? })`: a pure function, no I/O and no dependencies, so it can run in the browser.

1. **Subject** (`subjects.ts`). About ninety subjects, each with its words in English and Swedish, symbols, palettes, tones of lettering, and the treatments that mean something for it. A word of the name weighs more than one of the description; what an app does ("booking") weighs less than what it is about ("yoga"). With no subject only the name's own letters are used: never a symbol picked by chance (app-logo.md, 2026-11-20).
2. **Recipes** (`recipes.ts`), each with a measure of how well it came out for this name:
   - in the lettering: a symbol for a letter, for the dot of an i, or standing on the letters;
   - on the letters: aflame, poured over, snow, water, speed, a low sun, bent block letters;
   - grounds: a round badge, a plate;
   - a mark beside or above the name: symbol, tile, letter with symbol, faceted letter, bars, two initials overlapping, a letter leaving its tile, a rosette.
3. **Choice** (`index.ts`). The seed picks face, palette and symbol over some tries; the best try of each recipe is kept and they are ranked. The same input gives the same bytes.

`scripts/bake.mjs` makes the data from the faces' and symbols' packages; it is run by hand and its output is committed.

## What was measured

- **Reading.** 392 logos of 34 names were read by an OCR (Tesseract). Drips, speed lines, perched symbols and sunsets read at 0.94 or more of the letters, a symbol for a letter at 0.83, plain mark-and-name at 0.78 to 0.89, badges and plates at 0.5. The 18 looked at among the worst were all easy to read by eye, plates most of all, so the figure is an alarm for a recipe that breaks (it found the flames eating the letters' tops: 0.23 before, 0.65 after, on six and three logos), not a ranking.
- **Size.** A logo is 7 to 22 kB of SVG. The data is 2.6 MB, about 0.9 MB compressed: too much for Studio's first load, so it would be loaded when asked for, or by face.
- **Time.** About a quarter of a second for a set, on a loaded machine.

## The other two ways

- **A local image model** (FLUX.2 klein 4B, Apache-2.0, four steps, in a container without network, on the processor). Its fox and lotus are good. It took five minutes for a picture of 384 px on six threads, and three for 512 px on eight. Of the three names it wrote, one was misspelt ("HAROUR CUTS"); the other two were good, one with a fox in each o of Foxglove. It gives pixels on white. So: a source of symbols, not of names, and not on a user's machine without a graphics card.
- **Claude drawing SVG.** Not tried through the API. The thirteen symbols in `scripts/drawn.mjs` (fox, owl, bear, cat, swan, whale, hen, barber pole…) were written by Claude as path data in one go while making this; twelve were usable as they came, the lotus was not. That suggests asking the model for **one symbol on a 256 grid**, a few hundred tokens, and leaving lettering, colour and layout to the rules.

## What it does not do well

- **The subject is found by words.** "Fallowglass" became an ice cream until Swedish *glass* was taken out, and a name that puns or a trade outside the table gets letters only. A model that drafts the app has already read the description: it could name the subject and symbol, with the table as the fallback without one.
- **Taste is in the numbers.** The ranking is hand-set. It should be a row of choices with "more like this", not one logo put in silently.
- **Latin letters only**, those of western Europe. Another script gives no logo, and the app keeps today's wordmark.
- **Long names** (over about 16 letters) suit only the marks beside a name on two lines.
- **Likeness.** Built from common symbols, a logo may look like another's; it is not checked.
- **Licences.** The faces are OFL-1.1 but one (Apache-2.0), the symbols MIT; `NOTICE.md` lists them.

## If it goes on

1. A **Logo** row in Studio's Look tab: eight suggestions, a seed to turn, the theme's primary as `brand`; the chosen one is written as a file through `setLogo`. That needs a place for a wide logo, which app-logo.md §1 rules out today (`logo` is square).
2. The drafting model names subject and symbol.
3. A symbol drawn by Claude when the table has none, checked like any other (one path, on the grid, still clear at 32 px).
4. Fewer faces, those the themes already have first, and the data by face.

## Trying it

    node apps/logo-lab/scripts/sheet.mjs out.html 7 "Ember & Oak|A wood-fired grill"
    node apps/logo-lab/scripts/gallery.mjs out.html
