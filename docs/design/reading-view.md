# Reading view: a record's parts, or a list's records, one screen at a time

Status: the three steps of §7 are built: `record.read`, `table.read` and their rows in Studio.

## 1 What changes for the user

- A record made of parts in an order, such as a recipe's steps, an exercise programme, a guided tour or a
  picture story, can be **read one part at a time**: a picture, a text or both fill the window, with
  nothing of the app's menu around them.
- A list whose records are each one screen, such as a picture a day with its caption or a deck of
  exercises, can be read the same way: the next screen is the next record of the list, in the list's own
  order and filters.
- The reader turns the screens with the arrow keys, a swipe or two buttons, or lets them turn by
  themselves at a pace they choose.
- The view can take the whole screen, keeps the screen from going to sleep while someone reads, and can
  offer to go dark when nobody has touched it for a while.
- The record page and the list stay. The view is one more way to show what is on them, and is there only
  where the app's look says so.

## 2 What the app has today, and why it is not enough

- A record page shows related records as a table, a conversation or rows edited in place
  (`record.lists`). All three show many at once, small, inside the app's frame.
- `record.pictures: top` shows a record's own pictures large, one at a time, without a text to each.
- An [articles page](articles.md) shows one long text. It has no parts.
- So a cook with flour on their hands scrolls a table on a phone that goes to sleep.

## 3 Where it is written

### 3.1 A record's parts: `record.read`

In `smithable.ux.yml` only: the view changes how a record is shown, never what the app keeps or does.

```yaml
# smithable.yml: nothing new
models:
  Recipe:
    fields: { title: string!, steps: "Step[]" }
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
| `text` | a `string`, `text` or `markdown` field of the parts, or `false` for no text | the parts' one `text` or `markdown` field |
| `picture` | a `picture` field of the parts, or `false` for no picture | the parts' one `picture` field |
| `sound` | a `sound` field of the parts, or `false` for no sound ([sound.md](sound.md) §6) | the parts' one `sound` field |
| `turn` | `hand`; `timed`: the view also offers Play, and the parts then turn by themselves; or `sound`: a part turns when its sound has ended | `hand` |
| `seconds` | 5 to 120: how long a part stays, until the reader chooses another pace; only with `turn: timed` | 20 |
| `opens` | `button`: a Read button in the title row; `page`: the page opens in the view (below) | `button` |
| `fade` | `true` or `false`: whether the view offers Fade (§4) | `false` |
| `awake` | `true` or `false`: whether the screen is kept on while someone reads (§4) | `true` |

- **Nothing is read from a name.** `parts` is always written. `text` and `picture` follow from the
  fields' types, as an articles page's parts do. Two that could be meant is an error that names the key;
  none of either kind is an error too, since a part would have nothing to show.
- **`order` unsaid is not guessed**, also when the parts have one number field: the number may be minutes
  or grams. `smithable validate --explain` says "in the order they were added; `order` names a field".
  Parts that share a value, or have none, come in the order they were added, those with none last.
- **Off is `false`, never a word.** A field may be called `none`, so `text: none` names that field. In
  YAML `false` without quotes is a truth value and never a field's name; in an operation it is a flag of
  its own.
- **`--explain` gives every key** its value and whether it was written or is the default.
- With `parts` on a `pictures` field, `order`, `text`, `picture`, `sound` and `turn: sound` are refused: the
  pictures have an order of their own, no text and no sound.
- `record.lists` is untouched. The list is still shown on the record page, as a table or as rows to edit,
  which is where the parts are written.
- **Short form:** `read: steps` is `read: { parts: steps }`.
- **`opens: page`** is for everyone who may not change the record. Closing the view shows the record
  page. Whoever may change the record gets the page first, with the button.
- **Operation.** `setRecordRead <page> <parts>` with any of `--order f`, `--text f` or `--no-text`,
  `--picture f` or `--no-picture`, `--sound f` or `--no-sound`, `--turn hand|timed|sound`, `--seconds n`,
  `--opens button|page`, `--fade true|false`, `--awake true|false`. `setRecordRead <page> --off` removes the
  view. An option left out stays as it is, and an empty one goes back to the default. Renames and removals
  of a field are followed, as for `record.lists`.
- The view's words (Read, Next, Previous, Play, Pause, Full screen, Fade, Close, "3 of 12") are the
  kit's, in the app's language.

### 3.2 A list's records: `table.read`

```yaml
# smithable.ux.yml
pages:
  pictures:
    table:
      sort: -shownOn
      read: { picture: picture, text: caption }     # new; each record is one screen
```

- `text`, `picture`, `sound`, `turn`, `seconds`, `opens`, `fade` and `awake` mean what they do in §3.1, and are
  read and refused in the same way, here on the page's own model. `read: true` leaves them all unsaid.
- There is no `parts` and no `order`: the records are the list's, in the order and with the filters and
  the search the reader has on it. The order nobody has changed is `table.sort`, as today.
- The record's name stands over its text, when the model has a name by its own rule. A number is not
  shown as one.
- **It opens** from a Read button over the list, at the first record, and from the same button on a
  record's page, at that record, in the list as it is unfiltered: a filter the page sets by itself
  (`defaultFilter`) is turned off for it. With `opens: page` the list page opens
  in the view, at the first record, for everyone who may not add to the list. Closing it shows the list.
- A page may have both keys. The list's view turns from record to record and never goes into a record's
  parts. A record's page then has one Read button, for its parts: two of the same name would not say
  which is which.
- A list page the app has made its own (custom code) places the view itself, as it does the rest of the
  page.
- `setListRead <page>` takes the options of `setRecordRead` that apply, and `--off`.

### 3.3 The five questions (ARCHITECTURE §2.4)

1. *Common across many applications?* Yes: recipes, instructions, exercises, tours, courses and picture
   stories are all a record with parts in an order; a picture a day, flash cards and a portfolio are
   lists read one record at a time. Both are read on a phone, often with the hands busy.
2. *Deterministic?* Yes: field names in, one element out. No model takes part.
3. *Does formalizing it reduce AI use or ambiguity?* Yes. Written by hand the view is several hundred
   lines, most of them about what is easy to get wrong: focus, Escape in and out of full screen, a screen
   lock that is granted after the view was closed.
4. *Technology-neutral?* Yes: what is on a screen, in which order, how it turns. No browser call and no
   component is named.
5. *Materially better than free text plus custom code?* Yes: renames are followed, every record keeps its
   own access rule because the page's own read is used (§5), and a fix reaches every app at a rebuild.

## 4 What the generated app does

Three kit files, written only into an app that has a `read`, and the same for both keys: `src/kit/Reading.tsx`
is the view, `src/kit/sounding.ts` plays the parts' sounds ([sound.md](sound.md) §6), and `src/kit/turning.ts`
decides when a part turns, when the screen is kept on and when it goes dark, apart from the screen so that a
test can run it by a fake clock. No package is added. An app without a `read` gets none of them. The view's
words stand among the kit's own in the app's language, which every app carries, so that file has a few lines
more; nothing else of such an app differs.

**The view.** A native `<dialog>`, opened as a modal: what lies behind can be neither seen nor reached,
and the focus goes back when it closes. Picture above text on a phone, beside it on a wide screen. The
text is ordinary text, so it can be enlarged, translated and read aloud; a long one scrolls inside its
part and starts at the top. Pictures are shown whole and carry the AI mark where they do on the record
page. The colours are the theme's.

**The address** holds the part, `?_part=3`, so a reload stays and a link can point at a part. One that is
no whole number, or is outside the parts, opens the first. Turning replaces the address, so Back leaves
the view instead of leafing through it.

In a list the address is the list's own, with its filters, search and order, and the record: `&_read=41`. A
record that is not in that list, or that the viewer may not read, gives the list page, and says nothing of
why. What is no record's number is as if it was not said. The view follows the records as they stand: the
one shown may move in the list meanwhile, and when it is taken away its neighbours lead on. Records come
some at a time. A turn to one that is still on its way is made when it comes, once, however often it was
asked for.

Both keys begin with an underscore because a list's filters stand in the address under their fields' own
names, and no field's name can begin with one: a yes/no field called `read` keeps `?read=true`. The
view's key is taken out before the filters are read, and changing a filter closes the view.

**Turning by hand.** Arrow keys, a swipe sideways, and Previous and Next, always in sight and at least 44
pixels. In a language written from right to left, all four are mirrored. There is no way past the first
or the last part. A turn is told to a screen reader ("3 of 12" and the text), except while the parts turn
by themselves.

**Turning by itself** (`turn: timed`).

- It never starts on its own: only at Play. Pause stands in the same place, and Space does the same when
  no other button has the focus.
- The reader sets the pace beside it (5, 10, 20, 30, 60 or 120 seconds, and the spec's own `seconds` when
  it is another). The choice is kept in the browser's storage for this app. It is the only thing the view
  stores.
- A turn by hand starts the part's time anew. A hidden tab pauses the time.
- After the last part it stops, with "Again".

**Full screen** is a button, shown only where the browser says it can (`document.fullscreenEnabled`). An
iPhone's Safari does not offer it for a page, and Studio's preview frame does not allow it: there the
view fills the window, and nothing says that something is missing. Escape first leaves full screen, which
the browser itself does, and then closes the view. Close leaves both.

**The screen is kept on** (`awake`) with the browser's own wake lock.

- Asked for when the view opens, which a browser may refuse without a press, and held until ten minutes
  after the last touch, key or turn, those that come by themselves included. So a phone left on the table
  does go to sleep.
- Let go when the view closes or the tab is hidden, and asked for again when the tab is shown.
- An answer that comes after the view was closed, or after the time ran out, is given back at once.
- Refused, it is asked for again at the next touch or key, never in a loop. One asked for just as the tab
  was hidden is asked for once more when it is shown. The browser may let go by itself, so the view
  listens.
- Where the browser has no such lock, or refuses it (at a low battery, for example), nothing is said and
  nothing else changes.

**Fade** (`fade: true`) is a button too, off each time the view opens.

- With Fade on, the view goes slowly to black when nobody has touched it for two minutes, over twenty
  seconds. The parts then stop turning, so the reader's place is kept. A turn that comes by itself does
  not count as a touch. A sound goes on in the dark ([sound.md](sound.md) §6). Fade is for whoever may fall
  asleep, and is pressed for that. Whoever reads with their hands busy leaves it off, and the screen stays
  lit.
- A touch or a key in the dark lights the page and does nothing else: nobody turns a part by finding the
  phone in the dark.
- Pressing Fade also asks for full screen where there is one, since a browser grants it only at a press.
- It is paint, not the lamp: on a screen whose black is not dark a faint glow is left. The words in the
  app do not promise more.

**What is easy to get wrong**, met when such a view was built and tried in Chromium, and so part of the
design:

- The app's own cross-fade between pages runs at every change of address and takes no press meanwhile. It
  is off for a turn, and the short fade between parts is the view's own.
- The first tap after a swipe often brings no click. When none has come 80 ms after a tap, the view
  presses the button itself, and a click that comes later is dropped. A button under a swiping finger is
  not pressed.
- The touch that lights the dark brings a click of its own, which must not press what lies under it. Nor
  may a held key's repeats turn a part.
- A screen reader's click comes with neither finger nor key. It counts, and in the dark it only lights.
- The focus starts on Play, or on Next where there is no Play, not on Close, or Space would close the
  view.
- Full screen is asked for on an element inside the dialog, not on the dialog. A browser may close the
  dialog at Escape although the view said no, so its `close` is listened to as well.

**Less motion.** Parts change without an animation when the device asks for it, and Fade goes dark in one
step. Otherwise a turn is a short cross-fade, under the theme's `motion`.

**Without scripts** (`smithable static`, print) the record page is what it is today, its list included.

**Checkout and hosted:** the same generated file and the same behaviour. The security headers of the
app's own server and of the hosted service leave full screen and the wake lock to the page itself. Both
need a secure address: `localhost` and `https` are, a computer's number on the home network is not, and
there the screen is not kept on.

## 5 Access

- **No new way to read anything.** The view gets the record and the list the record page has already read
  for this viewer. The list holds only the records the viewer may read by the parts' own rule. A part
  they may not read is not there, and is not counted in "3 of 12".
- **A list is asked one thing it is not asked today:** the records after and before a given one. It is
  the list's own read, with the same rule for this viewer and the same filters and order, equal values as
  the list has them, twenty at a time. The table and the view have one order, the server's: the table does not
  sort its page once more. Records without a value come last. A list by a text or a computed field, which no
  query sorts as people do ("Part 2" before "Part 10"), is sorted whole on the server, once for each page and each
  twenty; what the viewer may see of its records is asked some hundreds at a time, however long the list
  is. A record is never looked up first and checked afterwards, so the
  answer for one the viewer may not read is the same as for one that does not exist. The count is the
  list's own.
- The view holds on to the record, not to its number in the list: one that is added or taken away
  meanwhile neither repeats a screen nor skips one.
- A picture is fetched at its own address, which asks the same rule, as on the record page.
- **A part follows its own rule, not its record's**, as every related record does today. When visitors
  may read only some of the records (`Recipe: { where: { status: published } }`) and all of the parts,
  the parts of a draft can be read by other ways into the app, with or without this view. `smithable
  validate` warns where a page with `read` shows that pair (`parts-without-rule`), and names the parts'
  model.
- `record.read` adds no server function. Neither key adds a route or a table.

## 6 What stays out

- **A text per language.** `table.read` shows one text field. A record that keeps its texts as related
  records, one for each language, shows none of them here. Whether it should is undecided.
- **A random record**, and other ways through a list than its order.
- **A page that bends or flips.** It would need a package, or much code, for a look.
- **Remembering where each reader was.** That is stored state about a person. The address keeps the place
  across a reload.
- **Parts of parts**, a part with several pictures, and buttons or questions inside a part.

## 7 Steps and tests

1. **A record's parts.** Core: `record.read`, the checks and the warning, `setRecordRead`, `--explain`,
   renames, the spec reference. Adapter and kit: the view and the Read button. The recipe above as a test
   fixture.
2. **A list's records.** `table.read` and `setListRead`, the read of the records after and before one,
   and the same view. It comes second because it touches the data functions, while step 1 only shows what
   is already read; the view itself is then tried.
3. **Studio:** a "Reading view" row in the page's Look for each key, with the same choices. It is offered
   only where the model has something to show.

Tests with step 1:

- An app without the key is generated without the view, and so is one whose key was set and removed.
- Each refusal of §3, and each default as `--explain` says it. A rename of the list and of the `order`
  field.
- A text field called `none`, named and turned off, in the file and by the operation.
- The parts in order: equal values, a part with no value, and the largest first.
- A part the viewer may not read is neither shown nor counted, for a visitor and for a member.
- `opens: page` opens the view for a visitor and the page for the one who may change the record.
- A field name that begins with an underscore is refused, which is what keeps the view's keys free.
- `?_part=` as `0`, `-1`, `1e2`, `true` and one past the last.
- By fake clock: the pace, a turn by hand in the middle of a part, a hidden tab, the last part; the wake
  lock held, refused, given late, and let go after ten minutes; the dark, and the touch that only lights.
- In a browser once: keys, a swipe, Escape in and out of full screen, the focus back on Read, less
  motion, and each line of "What is easy to get wrong".

Tests with step 2: a link in a list filtered by a yes/no field called `read`, opened, turned, closed and
opened again, with the filter as it was;  the next and the previous across a page's end, with a filter, a
search, equal values and an empty value; a record the viewer may not read in the middle, for a visitor
and a member; `_read=` naming one that is outside the filter, unreadable and missing, all three with the
same answer; a record added and one removed while reading.

Only a real phone can show whether the screen stays on for ten minutes, and what is left of the browser's
bars.

The keys stay in the apps that use them, so taking the change back would leave them behind. Each step is
therefore read as a change to the spec, and does not take the fast way.
