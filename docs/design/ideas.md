# Smith has an idea for the app (design)

An idea is a prepared change the app could do without: something new, where a note
([advice.md](advice.md)) says that something is half done. Smith offers ideas in Studio, asked for
or by himself, and an idea is added as any change is, through the operation layer.

## 1. What the owner meets

- **Asked for.** "Do you have an idea for my app?" is one of the suggested topics, and the same
  words in the box do the same. Smith answers at once, every time, with one idea. Asked again he
  gives the next, until he has no more for now. Ideas put away before come last ("You passed on this
  one before"). The app's notes are named in one line after the idea; "What should I do next?" still
  gives those first.
- **By himself**, one line where his answers are: "I have an idea for this app: a calendar of the
  sessions. Do you want to see it?", with **Show me** and **Not now**. No window opens and nothing
  moves.
- **Show me** says what it adds, what in the app made him think of it, and what it changes in this
  app, by the app's own names, with a picture from an example app that says so. Nothing has changed
  yet. The idea is worked out again on the app as it is then: one that no longer fits goes, and
  Smith says that the app already has it.
- **Add it** is one change, with one line in Changes, and Undo takes all of it back.
- **Not now** puts the idea away for this app.

## 2. The ideas

An idea is an id, its sentences, the steps that add it, and at most one question whose answers come
from the spec (`packages/index/src/ideas.ts`). A rule finds it from the shape of the spec: types,
references, pages and access. **No rule reads what a record or a field is called**; a test gives an
app other names, misleading ones too, and every answer must stay the same.

| Idea | When the spec has | Adds |
| - | - | - |
| A calendar | records with one date people plan by, shown as a list, on no calendar | `addCalendarPage` |
| What is due | such a date with a choice or a yes/no, a dashboard, no list of what is due; asks which value means finished | `addTile`, a list |
| A mail every Monday | a list of what is due on the dashboard, sign-in, no timer on a clock | `addTimer` and `addOutgoing`, to the app's administrators and nobody else |
| A chart by month | an amount or a number beside a date, a dashboard, no chart | `addTile`, a sum by the date |
| A copy with its lines | records with lines that cannot be without them, no action that copies | `addAction` |
| A trash | records that others point to and somebody may delete | `setTrash`, on them and what must go with them |
| Hearts | a list with pictures that people read and do not keep | `setFavorites` |
| A time to appear and to go | records with a picture that visitors read | `setWindow` |

A date filled in with today by itself says when something was, not when it will be, so it gives no
calendar and nothing that is due.

**An idea is tried before it is offered**: its steps are applied to the files in memory, and one the
operations refuse, or that would lose data, is not offered. No model is called to find, show or add
an idea.

## 3. When one comes unasked

The figures are in one place, `IDEA_PACE` in `packages/index/src/idea-offers.ts`.

- **The first after five active minutes.** An active minute is a minute of the clock in which the
  owner wrote to Smith, made or undid a change, or clicked or typed in the preview. They are counted
  in the page, for the visit, and neither kept nor sent. The preview tells Studio only that it is
  used, not where or what.
- **At a quiet moment:** nothing is made or checked, Smith neither answers nor waits, his box is
  empty, he is in view, and the last thing the owner did is twenty seconds old.
- **The next a week later**, or as soon as one is added. Each is offered unasked once for an app.
- **Two put away in a row**, with none added or asked for between, end the unasked ones until the
  owner asks for one or adds one.
- **Never** with an error in the spec, a build unfinished, a fault or a fix that asks for attention,
  a limit reached, for a week after feedback was sent from Studio, or to a guest of a sandbox.

Asked for, only the errors, the unfinished build and the guest hold.

## 4. What is kept

`data/.smithable/ideas.json` in the project, outside the spec files and out of Git: the ids of the
ideas offered, added and put away, the time of the last one that came unasked, and the time feedback
was last sent. It is Studio's own, whoever runs Studio may read it, and it is sent nowhere.
