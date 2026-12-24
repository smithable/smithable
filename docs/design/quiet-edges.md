# Quiet edges: handover

Status: 2026-12-24. The theme key is built and tested; the theme below is chosen but is not a default anywhere. No task number yet. Builds on [theme-lab.md](theme-lab.md).

## What was found

Modern draws every card and divider in the colour of a form field's edge, so a page is full of strong boxes. 58 of the 74 built-in themes already have a paler line (under 3:1 on a card, in light mode). A pale line alone is not enough: filter chips and free times use it too, and nearly disappear.

## What is on this branch

- **`buttons.choices: quiet | edged`**, a theme key. With `edged`, a filter chip and a free time take the `input` colour, a field's edge. Left out, a theme is generated as before. No built-in theme uses it yet.
- Its tests, the regenerated schema and templates, and the notes in the spec, [theme-lab.md](theme-lab.md) and [ARCHITECTURE.md](../ARCHITECTURE.md).
- This page, with the chosen theme at the end.

The generated kit files `Filters.tsx`, `Landing.tsx` and `Slots.tsx` change for every app, so an existing app takes them with `smithable upgrade`.

## What was chosen, and how

Six designs were compared on generated apps, in pictures without names: twelve pairs, one voter.

| Design | Result |
|---|---|
| Quiet edges: pale lines, a soft shadow on cards, a clear edge on what is clicked | Beat today's design twice, the second time with the sides swapped, and beat tinted surfaces. A tie on the Barbers form |
| Editorial page for a craft trade | Beat today's design with good and with weak photos, and the service page. Only its first screen on desktop was judged, and it was never set against quiet edges |
| Service page, the enquiry form right after the opening | Beat today's design on Painter, lost to the editorial page, lost on the CRM list |
| Tinted surfaces | Lost to today's design and to quiet edges |
| Calmer supporting colours | Lost to today's design |

In dark mode the voter refused both today's design (edges too white) and quiet edges (too little contrast). Of three steps in between, the firmest was picked and is in the theme below.

## Measured

| | Today | Quiet edges |
|---|---|---|
| Edge of a free time in Barbers, light | 2.28:1 | 3.79:1 |
| Edge of a filter chip in Painter, light | 3.26:1 | 3.26:1 (1.25:1 without the new key) |
| Line on a card, Painter, light | 3.82:1 | 1.47:1 |
| Line on a card, Painter, dark | 4.08:1 | 2.07:1 (1.19:1 as first tried) |

- **Existing apps:** with an unchanged theme, 8 of 12 pictures before and after are the same to the byte and 4 differ by colour rounding only (Painter, Barbers and CRM, light mode).
- **The chosen theme** was captured on Painter, the Barbers form and the CRM list, on desktop and phone, in light and dark. axe found nothing and no page scrolls sideways. axe does not judge the contrast of borders.
- **Unit tests:** 2,487 pass in core, the adapter and the look editor. The 15 changed snapshots are file hashes of the three kit files.
- **Behaviour**, with the design as first tried, in light mode: keyboard, 200% zoom, 320 px width, an enquiry, a booking and a dialog.

Lint and the Studio build pass (`scripts/verify.sh --lint`). Not done: `pnpm check`, the browser walks, the theme lab build, any browser but Chromium, and a screen reader.

## What is left, in order

1. **Close the gaps a pale line opens.** These use the plain `border` and should use `border-input`: `ImportDialog.tsx:151`, `MergeDialog.tsx:212` and `:381`, `Review.tsx:137` and `ShowWindow.tsx:105` in the kit, `VisitToday.tsx:115` in the Restaurant example ("Get directions") and `UpcomingStops.tsx:149` in Kiosk. They are already weak in most built-in themes. This changes how existing apps look, slightly.
2. **Get this branch ready to merge:** a task number, the sign-off, and the full check on a pull request.
3. **Add `quiet-edges` as a built-in theme and use it for new projects.** Leave Modern as it is: changing it would change every app that uses it. A new name touches `ux/theme.ts`, `theme-library.ts`, `theme-characters.ts`, the ux schema, the count in `theme.test.ts` and `starter-look.test.ts`.

Smaller things seen on the way:

- Mona Sans draws aligned figures with a slashed zero, so an amount can look crossed out. The built-in themes that use it were not checked.
- `input` is checked at 3:1 against the page and a card, not against a `muted` band.
- With `bands: strong`, quiet text is not checked against the stronger band.
- Painter's four services stand three and one on desktop.

## Trying it, and going back

Save the theme below as `quiet-edges.yml`. In an app's folder, with `smithable` built from this branch (an existing app first needs `smithable upgrade`):

```
smithable op addTheme quiet-edges --text @quiet-edges.yml --use
smithable undo
```

To take the key out again later, remove `choices` from any theme that uses it first.

## The pictures and the vote

The captures, the comparison page, the votes and the scripts that made them are not in the repository. They are in `design/results` of the lab folder `lab-20261224-102354-a7kn4m4y`, on the machine the work was done on. `HANDOFF.md` there has the details.

## The theme

```yaml
# quiet-edges: Modern with pale lines and a soft shadow; what is clicked keeps a field's edge. The chosen default.
smithableTheme: 0.1
name: quiet-edges
radius: 10px
shadow: soft
density: comfortable
motion: subtle
chroma: 0.22
modes: both
fonts:
  body: "Inter"
headings:
  weight: 700
  tracking: "tight"
  scale: "regular"
  case: "none"
  align: "start"
  leading: "regular"
labels:
  case: "none"
  tracking: "normal"
surfaces:
  cards: "bordered"
  sections: "open"
  dividers: "light"
  bands: "soft"
buttons:
  shape: "rounded"
  weight: "regular"
  choices: "edged"
pictures:
  corners: "theme"
  frame: "none"
  treatment: "natural"
tables:
  numbers: "normal"
  rows: "lined"
texture: none
light:
  background: "#f6f7fb"
  foreground: "#172033"
  card: "#ffffff"
  card-foreground: "#172033"
  primary: "#4f46e5"
  primary-foreground: "#ffffff"
  secondary: "#e9edf5"
  secondary-foreground: "#172033"
  muted: "#e9edf5"
  muted-foreground: "#536077"
  accent: "#e5e7ff"
  accent-foreground: "#172033"
  border: "#d3d5dc"
  input: "#77839a"
  ring: "#4f46e5"
  sidebar: "#ffffff"
  sidebar-foreground: "#172033"
  destructive: "#b91c1c"
  destructive-foreground: "#ffffff"
  success: "#166534"
  success-foreground: "#ffffff"
  warning: "#854d0e"
  warning-foreground: "#ffffff"
  chart-1: "#4f46e5"
  chart-2: "#0f766e"
  chart-3: "#a16207"
  chart-4: "#9333ea"
  chart-5: "#be123c"
dark:
  background: "#101522"
  foreground: "#edf2ff"
  card: "#192234"
  card-foreground: "#edf2ff"
  primary: "#a5b4fc"
  primary-foreground: "#101522"
  secondary: "#263247"
  secondary-foreground: "#edf2ff"
  muted: "#263247"
  muted-foreground: "#b1bed5"
  accent: "#30395f"
  accent-foreground: "#edf2ff"
  border: "#4d5361"
  input: "#71829d"
  ring: "#a5b4fc"
  sidebar: "#151c2b"
  sidebar-foreground: "#edf2ff"
  destructive: "#fda4af"
  destructive-foreground: "#101522"
  success: "#86efac"
  success-foreground: "#101522"
  warning: "#fde68a"
  warning-foreground: "#101522"
  chart-1: "#a5b4fc"
  chart-2: "#5eead4"
  chart-3: "#fbbf24"
  chart-4: "#f0abfc"
  chart-5: "#fda4af"
```
