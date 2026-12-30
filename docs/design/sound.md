# Sound: a recording on a record

Status: the three steps of §8 are built: a file is sent in parts, `sound` is a field type (2026-12-23), and the
reading view has its two keys (2026-12-30).

## 1 What changes for the user

- A record can hold a **sound**: a pronunciation beside a word, a guide's voice at a stop on a tour, a
  piece of music, an interview, a page of a story read aloud.
- It is chosen in the form as a document is, and **played on the record's page**, with the browser's own
  player: play, pause, a place to jump to, the volume.
- In the reading view (`reading-view.md`) a part's sound is heard with the part, and can turn to the next
  one when it ends.

## 2 What the app has today, and why it is not enough

- A `file` field takes documents and pictures. A sound is refused.
- A stored file is always sent whole. A player that jumps to the middle asks for a part of the file. Tried
  in Chromium with a minute's MP3 and an app's own page policy: where only whole files are sent, a jump to
  0:45 lands at the start. Safari is said to refuse to play such a file at all; that has not been tried.

## 3 Where it is written: a type of its own

```yaml
# smithable.yml
models:
  Stop:
    fields:
      name: string!
      voice: sound             # new
```

`sound` holds one stored sound, as `picture` holds one picture. It has no default, is never unique, and
appears in no formula, search, filter, sort, dashboard or calendar, as a document does not.

**Why not every `file` field.** That would need no new word, but:

- Every app with a `file` field would begin to take sounds at its next rebuild, in a field that asks
  for a contract. What a field takes is the owner's choice, and nobody would have made it.
- The app could not know which field to play, and the reading view would have to be told by a key or guess
  from a name. The type says it, as `picture` does.

**Why not `file` with a key, such as `accept: sound`.** It says the same in two words, and a key invites
a list of kinds, which is a choice between file formats and not something an owner thinks in. If a
second kind ever needs it, that is the time.

- **Operations.** `addField Stop voice sound`, and the others as for any field. `changeField` between `file`
  and `sound` keeps what is stored: both keep `file`, `name`, `type` and `size`. What
  is stored is played when it is a sound, and is a link when it is not. Only new files are held to the
  field's new type.
- **Several** in one field (`sounds`) is not added. An album is a list of tracks with names, which is a model.

### The five questions (ARCHITECTURE §2.4)

1. *Common across many applications?* Yes: languages, tours, music lessons, choirs, interviews, oral
   history, stories. Descriptions of new apps already ask for it.
2. *Deterministic?* Yes: one type, one form control, one player.
3. *Does formalizing it reduce AI use or ambiguity?* Yes. By hand it is storage, a check of the kind,
   access and sending parts of a file, and the last is easily left out: it seems to work until somebody
   jumps.
4. *Technology-neutral?* Yes: a sound. No format, player or header is named.
5. *Materially better than free text plus custom code?* Yes: it is read exactly when its record is, is in the
   backup, counts against the storage, and is held for review where the model says so.

## 4 What may be stored

| Kind | Names | Known by its own first bytes |
| - | - | - |
| MP3 | `.mp3` | after any tags, a frame of Layer III whose version, bit rate and sample rate exist |
| M4A | `.m4a` | an MP4 file whose first box names `M4A ` among its brands |
| Ogg | `.ogg`, `.oga`, `.opus` | a first page that starts a Vorbis or an Opus stream |

- **The name and the content must agree**, as for every document. A page or a script behind a sound's tag, an
  AAC named `.mp3`, a film named `.mp3` and a text are refused, in the app's words: "Choose a sound: MP3, M4A
  or Ogg."
- **The check is of the beginning only**, as for the other kinds. A film that calls itself M4A is taken, and
  its sound is played. It can do no more than a sound can (§5).
- **WAV is refused**: a minute of it in stereo is over 10 MB. The words above say what to choose instead.
- **At most 10 MB**, the documents' own limit: about ten minutes at 128 kbit/s, about twenty at 64, which is
  plenty for a voice. A higher limit for sounds alone is not proposed: the app's server decides by the
  address how much it will read, before it knows the kind, so it would hold for every upload.
- **Nothing is changed in the file.** The app decodes no sound. Its tags therefore stay in it, and whoever may
  play it can read them: the title, the maker, and in a phone's own recording sometimes the place. A picture
  loses these when the browser makes it smaller; a sound does not. The form says so under the field: "Sent as
  it is, with what the file says of itself."
- A field of type `file` takes what it takes today, and no sound.
- The same receipts, write limits, review, virus check and removal as for documents ([attachments.md](attachments.md)
  §6, [file-review.md](file-review.md)). The API takes and gives it as it does a document. A sound attached
  to an incoming mail is refused as today, since mail fills `files` fields.
- Sample data has no sounds: the field starts empty.

**Made by a machine.** A voice or a tune made by an AI can pass for a real one, so the form has a box,
"AI-generated", that the person ticks. It is kept with the sound as `generated: true`, the key a picture already
has, and the page then says "AI-generated" in words by the player, in the reading view too. The app never guesses
it. This is new: a picture's mark comes from the image library or a sample file, and no form asks for it today.

## 5 How it is sent and played

**The player** is the browser's own `<audio controls>`, on the record's page and in its form, with the file's
name and size beside it as a link that downloads. No package is added. It loads nothing but the length before
somebody presses play (`preload="metadata"`), never starts by itself, and one that starts stops another on the
same page. A table's cell shows the name, not a player. The kit file is written only into an app that has a `sound`.

**The page's policy needs no change.** `default-src 'self'` already covers media from the app's own address,
and from no other.

**The file's own headers need no change either.** It is sent as every download is: `attachment`, `nosniff`,
its type from the stored file and never from the record, and `Content-Security-Policy: sandbox`. Tried in
Chromium under the app's page policy:

| Sent as | In a page's player | Opened by itself |
| - | - | - |
| `attachment`, `sandbox` (this note) | plays, and jumps to 0:45 | downloads |
| `inline`, `sandbox` | the same | an empty page |
| `inline`, `sandbox allow-same-origin` | the same | plays |

The last row buys one thing, a sound that plays when its address is opened by itself, and pays for it by giving
an uploaded file the app's own origin. The record's page plays it already, so it is not worth it.

**Parts of a file.** Every stored picture and document can then be asked for in parts, not only sounds: a
download that broke off is taken up again the same way.

- One range is answered with 206. Several, or one that cannot be read, get the whole file. Bytes the file does not have
  get 416.
- **Each part is asked for like the whole:** the route looks the record up for this viewer every time, so a part
  is sent exactly when the record can be read. After a sign-out, or once the record is hidden, the next part is refused.
  What the browser already has goes on playing.
- `If-Range` with another version's tag gives the whole new file, so two versions are never joined.
- Only the asked part is read from the disk. `HEAD` gives the length and reads nothing.
- The cache rules stay as they are, also for a record shown only between two times.

**Checkout and hosted:** the same generated files and the same behaviour. On smithable.ai a sound counts against
the app's storage, whose size the service sets (`UPLOADS_MAX_BYTES`), as pictures and documents do. The service's
proxy must pass a range on and leave a sound uncompressed; the build tries that on the service before it is
called done.

## 6 In the reading view

Two additions to the keys of the reading view (`reading-view.md`). They hold for a
record's parts (`record.read`) and for a list's records (`table.read`), there on the page's own model:

| Key | Values | Unsaid |
| - | - | - |
| `sound` | a `sound` field of the parts, or `false` for no sound | the parts' one `sound` field |
| `turn` | also `sound`: a part turns when its sound has ended | `hand`, as before |

- **Off is `false`, never a word**, as for `text` and `picture`: a field may be called `none`, and `sound: none`
  names that field. In the operations it is `--sound f` or `--no-sound`, and `--turn hand|timed|sound`. A sound
  that is taken away, by the operation or with its field, takes `turn: sound` with it.
- **A part still needs a text or a picture.** A model with a `sound` and neither is refused as today: a screen with
  nothing on it is not read, and its record page plays the sound.
- With `parts` on a `pictures` field, `sound` and `turn: sound` are refused, as `text` is: a picture there has no
  fields of its own.
- **Refused, naming the key:** `turn: sound` where there is no `sound` field, or with `sound: false`; and two `sound` fields
  with neither named.

What it does:

- **Play** is there for every view with a `sound`, whatever its `turn`, and starts the part's sound. With `turn: hand` it stops at the part's end. With `turn: sound` the next part
  comes a second later, and its sound starts from its beginning. With `turn: timed` a part stays for its time or until its
  sound has ended, whichever is longer.
- **A part without a sound**, or whose sound cannot be had, waits for a hand with `turn: sound`, and the view says
  so in one line. The browser's own voice is never used in its place. The same line stands where Play is pressed
  with `turn: hand`. With `turn: timed` the part has its time alone.
- **A turn by hand** stops the sound at once. If the parts were being played, the new part's sound starts;
  after several quick presses only the last one's, since a sound starts a third of a second after a turn by hand.
- **One player for all parts**, given the next file. A phone may refuse a second one that no press started. If it
  refuses this one too, the view offers Play again. A sound stopped from outside, by a headset or a call, is paused.
- **Fade.** While a sound is playing it goes on in the dark, and with `turn: sound` so do the parts: that is what
  somebody listening in bed wants. This is the one difference from the silent view, which stops turning. A hidden tab
  is treated in the same way.
- **The screen is kept on** (`awake: true`, the default) while a sound plays, since a sleeping phone may stop the
  page's clock and the next part would never come. The ten minutes run from the last touch or the last sound,
  whichever is later. A sound that waits for the network is not playing.
- **`awake: false` means never**, also while a sound plays: the view asks for no lock at all. The phone then sleeps when its
  own setting says, and the parts may stop there. With `turn: sound` or `timed` `smithable validate --explain` says so in one
  line. It is allowed, since a view for a desk needs no lock.

## 7 What stays out

- **Recording in the app.** It needs the microphone, which the app's headers refuse today, and is a design of
  its own.
- **Sound that goes on from page to page**, playlists, and controls on a locked phone's screen.
- **Reading a text aloud** with a machine's voice, made by the app. The field takes a file somebody has made.
- **Film.** It is larger by far, and needs smaller copies made of it.
- **Cutting, converting, or measuring the length** on the server. The browser says the length when it has it.

## 8 Steps and tests

1. **Parts of a file**, in the kit's file routes and the API. It changes no app's look and is of use by itself.
2. **The type:** core (type, checks, operations, summary, spec reference), the upload check, the form, the player, the API.
3. **The reading view's** two keys, and their rows in Studio.

Tests with step 1: first, middle and last bytes; none, several and unreadable ranges; past the end; `HEAD`; `If-Range`
with the right and another tag; a stranger, a draft, and a record outside its time, each asked for a part.

Tests with step 2:

- An app without a `sound` behaves as before and gets no player: only the kit's shared files differ (the upload file and its
  route, the document input, the form, the words) and one line of the type in `src/generated/uploads.ts`.
- Each kind, with and without tags, and each refusal of §4, from bytes and not from files with the right name. A `file`
  field still refuses all three.
- The headers of §5, for a record whose stored type says something else.
- `changeField` from `file` to `sound` and back, with a PDF and a sound stored.
- In a browser once: chosen in the form, saved, played by a visitor who may read the record, and jumped in. The
  same by one who may not: nothing, and no name of a file.

Tests with step 3:

- The keys, for a record's parts and for a list's records: `sound` unsaid, named, `false`, and naming a field called
  `none`; each refusal of §6, `turn: sound` with `sound: false` among them; `--no-sound`, and a rename of the field.
- By fake clock and a player that is a stand-in: the end of a sound, the last part, a turn in the middle, five quick
  presses, a part without a sound, the dark while a sound plays and after it.
- The screen kept on while a sound plays and ten minutes after it; with `awake: false`, no lock asked for, also while
  one plays.

Not known until tried: Safari and Firefox, and on a real phone whether the next part's sound starts by itself, five
parts in a row, and goes on in the dark.

Uploads are stored data, and the type stays in the apps that use it. Each step is therefore read as a sensitive
change, and does not take the fast way.
