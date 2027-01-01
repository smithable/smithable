# Keep checking this: a rule the owner confirmed, checked after every change (design)

Status: proposed 2026-12-22 (T4641), the first slice of business scenarios written as examples (T503). Johan's yes the same day to "Keep checking this (Smithable rechecks a business rule after every change)". One slice only: the cancelling deadline in Booking. Built: the file, its operations and the forecast (§9, part 1, T4687), running the rules (part 2, T4688), and Studio's part (part 3, T4689). Builds on [change-verified.md](change-verified.md) (what a change verified) and [booking.md](booking.md) §6 and §7 (the deadlines).

## 1. Why the app's own tests are not enough

An owner's rule: a member can cancel until the class starts, and not after. In the spec it is one line, `capacity.cancelUntil: session.startsAt`.

The generated access test is made from that same line. It protects against a fault in the generator, not against a change of the rule. Measured on the Booking example, with the sessions read by role:

| `cancelUntil` | The app refuses a late cancel | The generated test |
|---|---|---|
| `session.startsAt` | yes | expects that deadline |
| `24 hours before session.startsAt` | yes, a day earlier | expects the new deadline |
| taken out | no | says nothing about it |

The spec is valid and the tests are green in all three. (Booking as it ships has public sessions, and then the test for this deadline is not generated at all: a gap of its own, reported apart from this note.)

So the expectation must be kept apart from the rule, in the owner's words, and must not follow it. That is the whole feature.

## 2. What the owner does

1. **Asks.** Beside the deadline in Studio: *Keep checking this*. (Later: the same from Smith.)
2. **Answers, before seeing what the app does.** Studio makes three moments around the deadline by rule, with no model, and asks each as a question: "A class starts at 18:00. At 17:50, may a member cancel their place? At 18:00, as it starts? At 19:00?" Yes or No to each. The app's present behaviour is not shown or preselected, since a confirmed copy of what the app does would prove nothing.
3. **Confirms** the sentence and the three answers together.
4. **Sees it run.** When an answer is not what the app does, the check fails at once: the first fault it finds may be one that was there already.

After that, each change says in its result whether the rule still holds, and Studio's release review lists it.

## 3. What is written: `smithable.kept.yml`

```yaml
smithableKept: 0.1
rules:
  lateCancel:
    says: A member can cancel until the class starts, and not after.
    about: Booking.capacity.cancelUntil
    as: member
    examples:
      - { at: 10 minutes before session.startsAt, then: allowed }
      - { at: session.startsAt, then: refused }
      - { at: 1 hour after session.startsAt, then: refused }
    confirmed: { of: 9f2c41d07ab3e655, on: 2026-12-22 }
```

A companion file of its own, since its concern is one no other file has: what the owner expects, whatever the app does. In `smithable.yml` an expectation would sit beside the rule it checks, and one edit would change both. It is read, checked and written through the operation layer like the other companions, and undo takes it back.

- `about` names the rule. In this slice only a capacity's `cancelUntil` is accepted; it decides what is tried (the person cancels their own place) and which refusal counts (`cancel-closed`). Any other value is an error that says so.
- An example's `at` is written from the record's own date, never from the rule: "10 minutes before the class starts" means the same after the deadline has moved.
- `confirmed.of` is a fingerprint of everything else in the rule: `says`, `about`, `as` and every example, in order. The host writes it when the owner confirms. Changed in any other way, one word or the target, the rule is unconfirmed, and says so (§5). It is a guard against mistakes, not a signature.

**The five questions** (ARCHITECTURE §2.4), for each key:

| Key | Common | Deterministic | Less AI or ambiguity | Neutral | Better than text and custom code |
|---|---|---|---|---|---|
| `smithableKept` | every app that keeps a rule | the format's version, as in each companion | none is added | yes | an old file is told from a new one |
| `rules` | every app with a rule that matters | a list, compiled by rule | the intent is said once, not guessed at each change | yes | a custom test needs a developer, and does not show in the change's result |
| `says` | every rule | shown only, never read by the compiler | nothing is concluded from it | yes | it is free text, and stays that |
| `about` | first deadlines; each later kind must be asked for by a real app | a closed list, one kind now | it fixes what is tried, so nobody has to describe it | names from the spec | a renamed field is followed |
| `as` | every rule about people | a role of `smithable.auth.yml` | one person, not "users" | yes | a removed role is noticed |
| `examples` | every deadline | a short list, each one test | the rule is shown by cases, not described | yes | a failure is one case, in one sentence |
| `at` | every rule about time | a span and a date field, the spec's own form for deadlines | a moment leaves nothing to read into it | yes | it does not move with the rule |
| `then` | every rule that lets or refuses | two values | yes or no | yes | it can be compared with what happened |
| `confirmed` | every rule | written by the host only | a draft is told from the owner's word | yes | nothing else can tell them apart |
| `confirmed.of` | every rule | a fingerprint | a later edit is seen, not guessed | yes | text cannot show that it was changed |
| `confirmed.on` | every rule | a day, UTC | the owner sees how old their answer is | yes | it stands with the answer, also in an exported app |

No given-when-then language: it would be a second spec. A second kind of `about` is added when a second app needs it.

## 4. How it runs

**Compiled again for each revision.** From the kept rules and the spec of that revision the adapter makes one test per example. It inserts a member, a class and a booking, calls the app's own `bookingData.remove` as that member, and then reads the database again. So it runs the code that serves the page, custom hooks included. The records are made by the generator code the access test uses.

- **The class is placed around the real time**, not the clock around the class: for "10 minutes before", it starts ten minutes from now. For the attempt both clocks are held at that instant, the app's own and JavaScript's `Date` (the test runner can hold it), so "as it starts" is exact for custom code too, and whatever still reads the computer's clock is only a moment off. The deadline's own instant is closed ([booking.md](booking.md) §6), and an example always tries it.
- **What counts is what is stored.** *Allowed* means the call succeeded, and a fresh read finds the booking gone (or in the trash) and its place free. *Refused* means `cancel-closed`, and a fresh read finds the booking as it was. A call that says yes and does nothing is a failure.

**On a fresh, disposable runner.** The run gets a copy of the committed revision, never the folder being worked in, as a coder's draft does today, with the installed packages and its own empty database and data folder. The test file is written in that copy only: it is no part of the app, and the app's own test run never finds it. The copy is thrown away afterwards, and two runs share nothing.

- **Nothing goes out.** The run gets none of the app's secrets or mail settings, mail stays in the copy's outbox, and the runner refuses outgoing connections, name lookups and other programs. It guards against what an app's code does by itself, not against code written to deceive the check. This matters more here than for the app's tests, since it runs unasked after every change. When the app's code tried to connect, every rule of that run is inconclusive and says so, since something left running cannot be told to belong to one example. A package linked from another folder is not part of the revision, so the rules are inconclusive then too.
- **Every example answers.** The run is given the list of examples it must report. One that is missing, skipped or there twice makes its rule inconclusive, as does a report that cannot be read.

**A result belongs to a revision, a place and an engine.** It is kept as change-verified.md §3.2 keeps every result, per commit and place; one made by another engine counts as *not run*. A pass on somebody's computer is never shown for the hosted app.

- With uncommitted edits the state is *not run*, and says why.
- The result has a file of its own beside the revision's other results, written by the run alone and under a lock of its own. So no change, undo or other check waits for a run, and none puts an older answer back. A run marks the file when it starts, and writes its answer only when no other run of the same revision and place has started since: an older run that ends late is dropped. One that never ended is inconclusive.
- A run is started for the revision that was committed, and reads its rules there. After changes one check runs at a time for a project, since each copies the app with its packages. A change made meanwhile waits, and says so. When the run ends, the newest change is next, and those between are passed over, each saying that a newer one came right after. A process that is gone, or has had the turn for six minutes, holds up no later one. `smithable verify --kept` typed by a person does not wait.

**Nothing recorded is replayed.** A recorded scenario belongs to the source it was recorded on and is refused on any other ([sample-scenarios.md](../sample-scenarios.md)); that stays as it is, and this neither reads nor writes one. What lasts here is the example. The test is thrown away and made again.

**After every change, by itself:** the kept rules alone, once the change is committed, in the background. They never roll a change back; undo is one step. Until they are done the state is *not run*. Measured on the Booking example with three examples (2026-12-22, a laptop with 8 cores): 3 seconds from the start of the check to its result with the machine at rest, and up to three quarters of a minute with twice as much work on it as it has cores. The change is answered before it starts. The tests of a run are stopped when 3 minutes have passed since it started, and it is then inconclusive.

**What this changes in change-verified.md**, in the same pull request as the build:

- §3: the check id `kept`, of kind `unit`, with a state per rule in its evidence, and `kept` as something a consequence can be about.
- §3.1 and §2.2, the order: `kept` comes after `tests`, but neither blocks the other, nor `browser`. Only a change that was not committed blocks it. Code that does not compile makes it inconclusive.
- §3.3 and §6, the depth: `kept` belongs to depth `change`, as the one check that is filled in after the answer. The change itself is not slowed; the deeper checks still run only when asked.

## 5. What it says

The `kept` check has the states of change-verified.md §2 and no others. It lists each rule with its own state; the check has the worst of them, in the order failed, inconclusive, not run, passed.

| State | When | What the owner reads |
|---|---|---|
| passed | the rule is confirmed, every example ran on this revision and came out as confirmed, the spec's own deadline gives the same answers, and one of the examples is at that deadline's own instant | "Late cancelling: still as you confirmed (3 of 3)." |
| failed | an example ran and came out the other way | "As the class starts, a member could cancel. You said they may not." |
| inconclusive | it cannot be told: the records could not be made, the run was cut off, the cancel was refused for another reason than the deadline, the rule is not confirmed, something it needs is gone, the examples came out right while the spec now says otherwise (§6), or the deadline now lies between two answers | the reason, and what to do: "The role member is gone. Who should this rule be about now?" |
| not run | no run for this revision yet, or an earlier check failed | "Not checked since your last change." |
| not configured | the app has no kept rule | nothing, or the offer to keep one |

- After an upgrade of the engine a rule is *not run* until it has run again.
- Only *passed* is green. A count never hides a state: "2 rules hold, 1 not checked", never "2 of 2".
- It says what it covers: the app's own code, not a click in a browser.

## 6. When the app changes

**A rename is followed.** `renameModel` and `renameField` rewrite `about` and `at` as they do names in the other files, and a confirmed rule stays confirmed: the operation makes the fingerprint again, and only when it was right before. This is the only way a confirmation outlives an edit.

**Something it needs is gone.** A removed role, model or date field does not stop the change, and does not remove the rule. The change's consequences say it before Apply ("This rule can no longer be checked: …"), and afterwards the rule is inconclusive and asks for review: name the new role or field, or stop keeping the rule. Both are the owner's to say. The operation that removes it also takes `confirmed` out of the rule, so a new role or field under the old name does not bring the old answer back to life: the owner confirms again. (Removed and made again by hand in the files, with no operation between, it cannot be told from the old one; the examples still have to run and hold.)

**The rule itself is gone.** Taking `cancelUntil` out is not that case: a member, a class and a date are still there, so the examples run, and fail. That is what the feature is for.

**The rule is changed on purpose.** The outcome of these examples can be worked out from the spec before Apply. When the owner, or a plan from Smith, moves the deadline to a day before, the consequences say which old answer now conflicts:

> You asked to keep: *A member can cancel until the class starts, and not after.*
> 10 minutes before the class starts: you said a member may cancel. After this change they may not.

There are two answers. **Keep the rule** drops the change. **Change the rule** applies it, and beside the deadline Studio then asks for the sentence again, with the conflicting answers turned and named one by one. Accepting is a step of its own, never part of the plan's Apply, and only the answers shown are changed. The old examples stay, and Studio asks for the ones the new deadline needs: a rule is confirmed only with an example at the deadline's own instant and one before it that is allowed.

The two answers are asked of a change that is proposed. An edit made in Studio's settings is saved at once, as every edit there is: its line in Changes then says which answers the app no longer keeps, the card beside the deadline says so too, and it can be undone.

**A change applied without an answer never shows green.** The forecast is made again from the files each time the state is shown, so nothing about an open question has to be stored or can be lost. Where the spec's deadline and a confirmed answer disagree, the rule fails when the app does what the spec says, and is inconclusive when custom code still gives the old outcome: "The app still does as you confirmed, but its deadline now says otherwise. Which one is right?" It stays so until the owner answers.

**An earlier version applied to the app keeps today's rules** ([apply-old-version.md](apply-old-version.md) §3), as it keeps today's sign-in: they are what the owner expects whatever version it is, and the old one may be the version that breaks them. A name the version had otherwise is followed, all names at once. The preview says what the version does to each rule, and that is part of what is agreed to. When a date takes the name of one that is gone, the answers about the lost date give way where the two would be the same moment.

**A yes belongs to a thing, not to its name.** After any change, whatever made it (an operation, the undo of an earlier change, a version applied), a rule loses its `confirmed` when it was edited since, when its role, model or date is gone, when its date is now on another kind of record, and, for a version applied, when the field or the role was taken away and made again since that version. Several operations in one change can do that between two commits, so one that may have (a whole file or model written, a role left out for a step) counts as having done it, for a version applied and for the undo of such a change alike. So does a version applied in between, or undone. The undo of an earlier change keeps only a yes that stands today, followed through a rename it takes back: one it would bring back was given to an app that has changed since. Only edits by hand with no operation between them cannot be told apart.

**An answer counted from another date than the deadline's** cannot be compared with it. The forecast lists it apart (`unclear`), and a rule with one is never passed by the run alone: it is inconclusive until the owner keeps it again for the new date.

**A deadline moved between two answers is noticed too.** Moved to five minutes before the start, it contradicts none of the three answers, yet it is not what the owner said. No example is at the new instant, so the rule is inconclusive: "The deadline is now 5 minutes before the class starts. At that moment, may a member cancel?" The consequences ask it before Apply.

The forecast can only take green away. It never makes a rule pass: that takes the run.

**Only a person confirms.** `keepRule`, `confirmRule` and `dropRule` are not offered to a model or to an MCP client; a plan that would need one stops at the question. A plan is not told to avoid kept rules either: it is shown what it breaks.

## 7. What it does not do

- Judge whether the rule is wise, legal or complete: it checks three moments.
- Check who may cancel for others, the refund, or the mail that follows. Those are other rules.
- Block a release. A failed rule asks for one more yes in the release review (§8, question 1).
- Write an example with a model. Later a model may draft one from the owner's sentence, never answer it.

## 8. Undecided

1. Does a failed kept rule stop Publish? Built as recommended: no. The release review lists the rules and never counts one as an open item, and where one does not hold, the Publish dialog names it and takes one more yes. The owner may need to publish something urgent.
2. Where it runs on the hosted service. Recommended: in the project's own workspace, where its tests run. That the workspace can hold the copy and refuse outgoing connections is not shown yet; until it is, the hosted service says *not run*, in the change's line and in the release review.
   The same limit applies to running the app's own tests in the background after a change. For now the hosted service runs them when the app is published. Before enabling background tests, show on a real hosted workspace that the copy fits within its memory and disk limits and that the test process cannot make outgoing connections.

## 9. The smallest slice, as proposed tasks

One rule in Booking, one deliberate failure. In this order, each merged by itself:

1. **Core: the file and its operations.** `smithable.kept.yml` as a companion with its schema, `keepRule`, `confirmRule` and `dropRule` kept from models, renames followed, what is gone reported as a warning, the forecast as a pure function with its consequence before Apply. The spec reference and ARCHITECTURE §8 with it. *Done when* unit tests show a rename keeping the rule confirmed, a hand edit of any part making it unconfirmed, a removed role asking for review and staying unconfirmed when it is made again, a moved deadline naming exactly the answer that conflicts, and one moved between two answers asking for its own instant.
2. **Adapter and CLI: compile, run, say.** The test made in a disposable copy with nothing going out, the `kept` check in `verify` and after each operation, one state per rule, and the changes to change-verified.md named in §4. *Done when*, on the Booking example, the rule passes; with `cancelUntil` taken out it fails with the sentence of §5 while every other test of the app is green; a run that is cut off, or that leaves an example out, is inconclusive; a run overtaken by a newer change leaves the newer one not run; an older run that ends late changes nothing; a cancel that says yes and leaves the booking fails; a hook that tries to connect is stopped; a hook that compares `Date.now()` with the deadline is tried at the exact instant; and the time it adds to a change is written in this note.
3. **Studio: keep, see, answer.** The three questions, the rule in the change's line and in the release review, the two answers to a conflict. *Done when* a browser walk keeps the rule, takes the deadline out, reads the failure, undoes it and sees the rule pass again, and at no step shows green for a check that has not run.

Afterwards, and only when an app asks: a second kind of rule, then Smith's part.
