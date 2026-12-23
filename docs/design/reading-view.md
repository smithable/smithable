# Reading view: a record's parts, one screen at a time

Status: proposed 2026-12-23, not built. Design only. Merging this note settles the keys in §3; the
build is a task of its own.

## 1 What changes for the user

- A record made of parts in an order, such as a recipe's steps, an exercise programme, a guided tour or
  a picture story, can be **read one part at a time**: a picture, a text or both fill the window, with
  nothing of the app's menu around them.
- The reader turns the parts with the arrow keys, a swipe or two buttons, or lets them turn by
  themselves at a pace they choose.
- The view can take the whole screen, keeps the screen from going to sleep while someone reads, and
  can offer to go dark when nobody has touched it for a while.
- The record page stays. The view is one more way to show what is on it, and is there only where the
  app's look says so.

## 2 What the app has today, and why it is not enough

- A record page shows related records as a table, a conversation or rows edited in place
  (`record.lists`). All three show many at once, small, inside the app's frame.
- `record.pictures: top` shows a record's own pictures large, one at a time, without a text to each.
- An [articles page](articles.md) shows one long text. It has no parts.
- So a cook with flour on their hands scrolls a table on a phone that goes to sleep.

## 3 Where it is written

In `smithable.ux.yml` only: the view changes how a record is shown, never what the app keeps or does.

```yaml
# smithable.yml: nothing new
models:
  Recipe:
    fields: { title: string!, steps: Step[] }
  Step:
    fields: { recipe: Recipe!, place: int!, text: text, photo: picture }

# smithable.ux.yml
pages:
  recipes:
    record:
      read:                    # new; without it there is no reading view
        parts: steps           # the list whose records are the parts
        order: place           # the parts' field that puts them in order
```

| Key | Values | Unsaid |
| - | - | - |
| `parts` | a list field of the page's model, or its `pictures` field (each picture a part) | required |
| `order` | a stored number, date or date-time field of the parts, `-` before it for the largest or latest first | the order they were added in |
| `text` | a `string`, `text` or `markdown` field of the parts, or `none` | the parts' one `text` or `markdown` field |
| `picture` | a `picture` field of the parts, or `none` | the parts' one `picture` field |
| `turn` | `hand`, or `timed`: the view also offers Play, and the parts then turn by themselves | `hand` |
| `seconds` | 5 to 120: how long a part stays, until the reader chooses another pace; only with `turn: timed` | 20 |
| `fade` | `true` or `false`: whether the view offers Fade (§4) | `false` |
| `awake` | `true` or `false`: whether the screen is kept on while someone reads (§4) | `true` |

- **Nothing is read from a name.** `parts` is always written. `text` and `picture` follow from the
  fields' types, as an articles page's parts do. Two that could be meant is an error that names the
  key; none of either kind is an error too, since a part would have nothing to show.
- **`order` unsaid is not guessed**, also when the parts have one number field: the number may be
  minutes or grams. `smithable validate --explain` says "in the order they were added; `order` names a
  field". Parts that share a value, or have none, come in the order they were added, those with none last.
- **`--explain` gives every key** its value and whether it was written or is the default.
- With `parts` on a `pictures` field, `order`, `text` and `picture` are refused: the pictures have an
  order of their own and no text.
- `record.lists` is untouched. The list is still shown on the record page, as a table or as rows to
  edit, which is where the parts are written.
- **Short form:** `read: steps` is `read: { parts: steps }`.
- **Leading with it:** `record.first: read`, beside today's `form` and `thread`. The page then opens in
  the view for everyone who may not change the record. Closing it shows the record page. Whoever may
  change the record gets the page first, as today. Unsaid, the page opens as today with a Read button in its
  title row.
- **Operations.** `setRecordRead <page> <parts> [--order f] [--text f] [--picture f] [--turn hand|timed]
  [--seconds n] [--fade true|false] [--awake true|false]`; `none` in place of the parts removes it. An
  option left out stays as it is, and an empty one goes back to the default. Renames and removals of
  a field are followed, as for `record.lists`.
- The view's words (Read, Next, Previous, Play, Pause, Full screen, Fade, Close, "3 of 12") are the
  kit's, in the app's language.

### The five questions (ARCHITECTURE §2.4)

1. *Common across many applications?* Yes: recipes, instructions, exercises, tours, courses, checklists
   read aloud and picture stories are all a record with parts in an order, and they are read on a
   phone, often with the hands busy.
2. *Deterministic?* Yes: field names in, one element out. No model takes part.
3. *Does formalizing it reduce AI use or ambiguity?* Yes. Written by hand the view is several hundred
   lines, most of them about what is easy to get wrong: focus, Escape in and out of full screen, a
   screen lock that is granted after the view was closed.
4. *Technology-neutral?* Yes: parts, an order, how they turn. No browser call and no component is named.
5. *Materially better than free text plus custom code?* Yes: renames are followed, the parts keep their
   own access rule because the page's own read is used (§5), and a fix reaches every app at a rebuild.

## 4 What the generated app does

One kit file, `src/kit/Reading.tsx`, written only into an app that has a `read`. No package is added. An app
without one is generated byte for byte as before.

**The view.** A native `<dialog>`, opened as a modal: what lies behind can be neither seen nor reached,
and the focus goes back when it closes. Picture above text on a phone, beside it on a wide screen. The
text is ordinary text, so it can be enlarged, translated and read aloud; a long one scrolls inside its
part and starts at the top. Pictures are shown whole and carry the AI mark where they do on the record
page. The colours are the theme's.

**The address** holds the part, `?part=3`, so a reload stays and a link can point at a part. One that is
no whole number, or is outside the parts, opens the first. Turning replaces the address, so Back leaves
the view instead of leafing through it.

**Turning by hand.** Arrow keys, a swipe sideways, and Previous and Next, always in sight and at least 44
pixels. In a language written from right to left, all four are mirrored. There is no way past the first
or the last part. A turn is told to a screen reader ("3 of 12" and the text), except while the parts turn by themselves.

**Turning by itself** (`turn: timed`).

- It never starts on its own: only at Play. Pause stands in the same place, and Space does the same.
- The reader sets the pace beside it (5, 10, 20, 30, 60 or 120 seconds, and the spec's own `seconds` when it
  is another). The choice is kept in the browser's storage for this app. It is the only thing the view stores.
- A turn by hand starts the part's time anew. A hidden tab pauses the time.
- After the last part it stops, with "Again".

**Full screen** is a button, shown only where the browser says it can (`document.fullscreenEnabled`). An
iPhone's Safari does not offer it for a page, and Studio's preview frame does not allow it: there the
view fills the window, and nothing says that something is missing. Escape first leaves full screen,
which the browser itself does, and then closes the view. Close leaves both.

**The screen is kept on** (`awake`) with the browser's own wake lock.

- Asked for when the view opens, and held until ten minutes after the last touch, key or turn, those
  that come by themselves included. So a phone left on the table does go to sleep.
- Let go when the view closes or the tab is hidden, and asked for again when the tab is shown.
- An answer that comes after the view was closed, or after the time ran out, is given back at once.
- Where the browser has no such lock, or refuses it (at a low battery, for example), nothing is said and
  nothing else changes.

**Fade** (`fade: true`) is a button too, off each time the view opens.

- With Fade on, the view goes slowly to black when nobody has touched it for two minutes, over twenty
  seconds. The parts then stop turning, so the reader's place is kept.
- A touch or a key in the dark lights the page and does nothing else: nobody turns a part by finding
  the phone in the dark.
- Pressing Fade also asks for full screen where there is one, since a browser grants it only at a press.
- It is paint, not the lamp: on a screen whose black is not dark a faint glow is left. The words in the
  app do not promise more.

**Less motion.** Parts change without an animation when the device asks for it, and Fade goes dark
in one step. Otherwise a turn is a short cross-fade, under the theme's `motion`.

**Without scripts** (`smithable static`, print) the record page is what it is today, its list included.

**Checkout and hosted:** the same generated file and the same behaviour. The security headers of the
app's own server and of the hosted service leave full screen and the wake lock to the page itself. Both
need a secure address: `localhost` and `https` are, a computer's number on the home network is not, and there
the screen is not kept on.

## 5 Access

- **No new way to read anything.** The view gets the record and the list the record page has already read
  for this viewer. The list holds only the records the viewer may read by the parts' own rule. A part they may
  not read is not there, and is not counted in "3 of 12".
- A picture is fetched at its own address, which asks the same rule, as on the record page.
- **A part follows its own rule, not its record's**, as every related record does today. When visitors
  may read only some of the records (`Recipe: { where: { status: published } }`) and all of the parts, the
  parts of a draft can be read by other ways into the app, with or without this view. `smithable validate`
  warns where a page with `read` shows that pair (`parts-without-rule`), and names the parts' model.
- No server function, no route and no table is added.

## 6 What stays out

- **Turning from record to record.** Where each screen is a record of its own, such as a picture a day with
  its caption, the parts are not a list of one record but the page's list, with its filters and its order. The same component could show it, but the key belongs to
  the list (`table`), the parts are read a page at a time, and the reader's place is a record's address.
  It is the likely next step, and is not promised by these keys.
- **Sound.** A voice that reads a part, and turns to the next when it ends, needs sound files in the
  app first. `turn` can then get a third value, and Fade lets the voice go on in the dark. Until then the
  browser's own voice is not used as a stand-in.
- **A page that bends or flips.** It would need a package, or much code, for a look.
- **Remembering where each reader was.** That is stored state about a person. The address keeps the place
  across a reload.
- **Parts of parts**, a part with several pictures, and buttons or questions inside a part.

## 7 Steps and tests

1. **Core:** the key and `first: read`, the checks and the warning, `setRecordRead`, `--explain`, renames, the spec
   reference. **Adapter and kit:** the view and the Read button. The recipe above as a test fixture.
2. **Studio:** a "Reading view" row in the page's Look, with the same choices. It is offered only on a page whose
   model has a list or pictures to read.

Tests with step 1:

- An app without the key is generated as before, and so is one whose key was set and removed.
- Each refusal of §3, and each default as `--explain` says it. A rename of the list and of the `order` field.
- The parts in order: equal values, a part with no value, and the largest first.
- A part the viewer may not read is neither shown nor counted, for a visitor and for a member.
- `first: read` opens the view for a visitor and the page for the one who may change the record.
- `?part=` as `0`, `-1`, `1e2`, `true` and one past the last.
- By fake clock: the pace, a turn by hand in the middle of a part, a hidden tab, the last part; the wake lock held,
  refused, given late, and let go after ten minutes; the dark, and the touch that only lights.
- In a browser once: keys, a swipe, Escape in and out of full screen, the focus back on Read, less motion.

Only a real phone can show whether the screen stays on for ten minutes, and what is left of the browser's bars.

The key stays in the apps that use it, so taking the change back would leave it behind. The build is
therefore read as a change to the spec, and does not take the fast way.
