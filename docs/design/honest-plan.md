# When Smith cannot do it: try harder, then an honest plan (design)

Status: proposed 2026-12-22 (T4649). Built: the check for a stand-in text (§2, T4771), the ladder (§9, task 1), the plan (§9, task 2, with its measure in §10), the report (§5) and building the rest with its estimate (§3 and §4, T4695). Johan's decision the same day: "If Smith interprets the message as a change request, but can't figure it out, he should try harder, according to the model escalation pattern. If the model still thinks that this is not doable with core smithable, then it will suggest custom work and estimate build time and cost and what might not work still. On failure or if Smith gives up, the user gets the option to report the issue/feature request."

No spec construct is added: this is what Smith answers, not what an app is. Builds on ARCHITECTURE §9.1 and §9.2 and on [change-verified.md](change-verified.md) §4.1 (a plan is tied to its base).

## 1. What main does today

Read at `80b824d9f`. All lines are in `packages/ai/src/propose.ts` unless named.

**He climbs already** when a model cannot be reached or answers no JSON (from 427), when its answer still fails the checks after four repairs (415, `REPAIRS` in `provider.ts:564`), and when it says "cannot" and another provider is left (463–469). A plan that changes something else than what was named goes back once, and then ends the request (505–513). A service that has paused building ends it at once (428), which is right: no other model there would answer.

**What is missing:**

| | Where | What happens |
|---|---|---|
| A | 467, 422 | The ladder's steps are *providers*. A host may give the engine one address that stands for several models. Its small model is then also the last, so its "cannot" ends the request. The mark that asks such an address for its stronger model (`repair`, sent as `X-Smithable-Repair`) is set only on a second round, after an answer that could not be used. A "cannot" gets no second round. |
| B | 477–478, 511–512 | A plan that changes nothing ends the request at the first model that makes it, and one that changes something else does after its second round, also when a stronger provider is left. |
| C | 520–527 | A plan that does a part of what was asked is offered like a whole one. What it leaves out is said only if the model happens to write it in `note`. |
| D | 467, 534–535 | The end is one sentence. "Custom code" may be mentioned; nothing says what it would take, and there is no next step. |
| E | `packages/cli/src/ask.ts:549–571`, `code.ts:391` | Custom code is written only for a place that exists (a query, an action, a page, the hooks), after the change was applied, and nothing is said before of time or cost. |
| F | `packages/cli/src/report.ts:134`, `apps/studio/src/shared.tsx:1125`, `Feedback.tsx:21` | A failed *operation* or a stuck preview can be reported, and feedback written by hand. Smith giving up offers neither. |

## 2. He tries harder

A model has **given up** when it says "cannot", when its plan changes nothing or something else, when a text in it is only a stand-in such as "placeholder" (built: `packages/ai/src/placeholder.ts`), when its answers keep failing the checks, or when it says that its plan leaves out a part of the request (§3). Whichever it is, the next step gets the request, until the strongest allowed one has answered.

- **A step is a model, not an address.** A provider may name the stronger model behind it: `stronger: { model, location }`, set by the host beside the address. When that step is allowed, the address is asked again with the mark it already understands. A provider that names none is not asked again: the same model would only be paid twice.
- **Every step passes the AI policy by itself,** the one behind an address too. `route` (`provider.ts:522`) checks a provider's own location today; the same check is made of `stronger.location` before the mark is ever sent, the repair rounds of today included. A location that is not said is not allowed under any policy but `best-available`. The host answers for what it says, as it does for a provider's location now.
- **Each model gives up once.** Where a repair round has already reached the stronger model, that was its turn, and it is not asked again for the same reason. All steps there are get their turn; "cannot" is rare, and the person sees that he is looking closer.
- **The stronger model gets the claim, not the verdict:** "A smaller model said this cannot be done, because …. Check that against the operations." It may agree.
- **What one model named as left out stays named.** The next answer must account for each such part: done, by which of its operations, or still left. One it says nothing of counts as left. A gap once seen cannot vanish because a later answer is silent about it.
- **A question still goes to the person at once.** Asking is no giving up. A paused service still ends the request, and says so.
- **When the policy is why he stopped,** he says so as a fact, once: "Your setting keeps this app's AI in the EU; I used the strongest model it allows." He never asks anybody to loosen it.
- **It is seen.** Studio says "Looking closer…" during a further step, and the usage line counts every call, as now.

## 3. The honest plan

A plan needs a **named gap**: a part of the request that a model checked against the operations and says they cannot do. It comes from a "cannot" with its reason, or from a part left out. When the strongest allowed model ends there, the answer is a plan.

**Failing is not a gap.** Answers that keep failing the checks, a plan that changes nothing or something else, and a model that cannot be reached say that Smith did not manage it, not that Smithable cannot. Then the answer stays `failed`, in plain words ("I didn't manage to make this change. It may still be possible."), with the report (§5) and a way to say it differently, and never with custom work: nobody should pay to build what one operation does. When some parts have a named gap and the rest failed, the plan covers the named ones and says that the rest was not settled.

Every answer with operations gains one field the model must fill: `leaves`, what the request asks that these operations do not do, one line each, empty when they do it all. With a line in it, its own or one carried from an earlier step (§2), the answer is never offered as an ordinary change.

**An action whose code nobody has written does no part.** `addAction` with neither `set`, `merge` nor `split` makes a place for code, and nothing happens until somebody writes it. So such a step, and a timer or another step that cannot stand without it, is taken out of the answer and named as left out, with the action's intent as the part and `action` as the place of the custom work (`packages/ai/src/unwritten-actions.ts`). What tells it is what the action is in the app after the step, never its words. The steps beside it stay as the part that can be done, and a stronger model is asked as for any named part. The action also says where its code goes and the step that adds it, so *Build the rest* can offer it. Once a timer was left out beside one, the plan offers no *Build the rest* while any part is left, whatever a later model says of it in its own words: the action alone would be built, and nothing would run it. The plan then tells the work and does not offer to build it. A person who writes the code themselves still adds the action with the operation itself (`smithable op addAction`).

**Work says which part it is for** (T5217). Where a coder can write the code, each piece of work carries `for`: the places, from 1, of its parts in the same answer's `leaves`. A left-out action gets its own. No words are compared to tell whose a piece is:

- What a later model names for a part takes the place of the earlier work for that part. A part it names no work for keeps its own, and one that is done takes its own away.
- One check decides the offer. *Build the rest* is offered when every part left is a leaf of the newest answer, by its number or in its very words, no two parts are said in the same words, every piece of work the answer names is for a leaf it has, and each part has work that names it: the answer's own, or the earlier work for that same part.
- An answer that names no part at all is no new plan: the last one that did is judged, and its offer stands.
- Everything else withholds it: a part the newest answer says nothing of while it names others, one it says in other words, one that became two and has no work for each, a number that points at no part. The plan then tells the parts and the work and does not offer to build. One more question costs less than a build that leaves a part out.
- The numbers are read against the leaves as the model gave them, before a left-out action adds its own. Work without a number is for the one part there is; with several parts nobody can tell whose it is, and the offer is withheld.

```ts
| {
    kind: "plan";
    /** What Smithable can do of it now: checked like any change, not applied. */
    can?: { operations: Operation[]; files: ProjectFiles; note?: string };
    /** Each part it cannot do, in the person's terms, and why. Never empty. */
    cannot: { wants: string; why: string }[];
    /** Custom work that would do those parts, by the places custom code has today. */
    work: { does: string; place: "query" | "action" | "page" | "hooks" }[];
    /** What may still not work once it is built. Never empty when there is work. */
    risks: string[];
    estimate?: Estimate;   // §4
    usage: Usage[];
  }
```

What the person reads:

> **I can do a part of this.** Customers get a delivery date, and the list sorts by it.
> **I can't do this part:** the route between the stops. Smithable has nothing that works out a route.
> **It could be built as custom code:** an action that asks a map service for the order of the stops.
> **What may still not work:** addresses the service does not find; it needs an account there, which costs money by their prices.
> **Estimate:** 10 to 25 minutes, from 6 earlier builds like it.
>
> [Do the part you can] [Build the rest] [Report this] [Leave it]

- **Nothing is applied without its own yes.** *Do the part you can* shows the ordinary preview with its consequences and Apply. *Build the rest* is a second yes. One never implies the other.
- **`work` may be empty.** Where none of the places fits, he says "I don't know a way to build this in this app", and there is no Build button and no estimate. More places are for the note about interfaces for custom code, not for this one.
- **No coder set up:** the plan is shown, without the Build button, and says what a developer would have to write.
- **Building is one change, however many places it has.** Today each `writeCode` makes its own commit, so a second place that fails would leave the first behind. Here all places are written in one copy, only in `src/custom/`, and become one commit when the type check and the tests pass with all of them. One undo takes it back. A failed build changes nothing and ends in §5.
- **A place that is not there yet is added with its code** (T4695). A plan names a kind of place, and code is written in one that exists. So where a coder is set up and the AI policy lets it run, he also says where each piece goes (`at`: `action:planRoute`, `hooks`), the `steps` that add the place and show it, and the parts it is for (`for`). The steps are only `addQuery`, an `addTile` that shows a query, a custom `addAction` and `addCustomPage`: none of them changes what is stored or who may do what, and each must be of a place the plan names. They are checked as a change is, shown with the plan ("Building it also does this to the app"), made in the coder's copy first, and go into the same commit as the code. A piece with no such place, or with any other step, gives no Build button. Without a coder he is not asked, so the prompt is the one §10 measured.
- **Every place is written, or none is.** A build whose code leaves one of its places as the empty file it started from is refused, also when a later piece put it back. The type check runs in the coder's copy first, as for all custom code (`code.ts`, T4896), so what fails it there never reaches the app; it runs once more in the app, and then the tests, which run the code, and what they refuse is put back.
- **After the part, the rest.** The part's own change moves the app, so the plan is bound to the app with the part in it, and what is left is offered again, worked out anew: the part may be what the rest builds on. Any other change ends the plan.
- **An older build is not undone while its code is there.** Undo of the newest change takes back all of a build. When something else has changed since, undoing the build is refused, as for any code in `src/custom/` that a place's removal would leave without its types: nothing changes, and the answer names the file to remove first. A build undone is not redone, since a redo would bring the places without their code: he builds it again.
- **Rules check what rules can.** The operations in `can` pass every check a change passes. `cannot` and `risks` must not be empty, and `place` is from the list. Whether `leaves` is complete no rule can tell: a model can miss a part and not know it. So this is measured, on a fixed set of requests with a known impossible part (§9, task 2), and the note's promise is no wider than that: he says what he knows he left out.

The command line prints the same plan and asks the same two questions; `--yes` answers neither. Applying the part is a choice of its own there (`--part`), so a script never takes a half for a whole. Building the rest is another (`--build`).

## 4. The estimate

**A model never makes a number.** It names the places; the numbers come from builds that happened.

- **On a person's own machine:** from this app's history. Each build that succeeded has its time and what the coder reported as its cost in its commit (`Smithable-Duration` and `Smithable-AI`, `code.ts:247–255`). The estimate is the shortest and the longest of the builds of the same kind of place, with their number.
- **The cost is only what a coder reported.** A coder that reports none (a command does not, and its commit says 0, `code.ts:143`) has an unknown cost, never zero: "I don't know what it costs." The plan says that the figure is the coder's own, and that a bill may differ.
- **From a host:** a host may hand the engine its own figures in the same shape. Where they come from is the host's to say; the engine holds none. Not built: no host has a coder yet, and `source` comes with it.
- **Alike is the same kinds of place:** a build of an action and a page is compared with others of an action and a page, never with the sum of two.
- **Fewer than three builds of the kind:** no number. "I have too few earlier builds to say how long." An invented range would look like knowledge.

```ts
interface Estimate {
  minutes: [number, number];
  /** Left out when any of the builds has no reported cost. */
  cost?: { from: number; to: number; currency: Currency };
  /** How many of this app's builds it is made from. */
  of: number;
  /** How many more failed; left out when none was ever written down here. */
  failed?: number;
}
```

It is always a range, always with its basis, under the word *Estimate*, and never a price or an offer. The time is that of the build, not of a person who reads and tries it afterwards; the plan says that too. When the build is done the real time and cost stand beside the estimate. A failed build leaves no commit, so nothing counts them today. Each attempt's kinds, outcome and time are written with the app's local data (`data/.smithable/builds.jsonl`, never sent); from then the plan can say "6 earlier builds, 2 more failed". Until there is such a record it says that failed builds are not counted.

## 5. Reporting it

Offered as one button on a plan, on a failure and on a failed build. It opens the feedback panel that exists, with a kind: *something is broken* or *something is missing*. Nothing is sent before the person presses Send, and the whole text is shown first, as now.

**That holds without exception.** A hosted app's failed *operation* sends a record without content by itself today (`sendFailure`, `report.ts:81`). Smith giving up, a plan and a failed build never take that way: they are not recorded as such failures. And what is sent here is what the person saw and ticked, whatever is decided about usage data elsewhere; that design may ask for less here, never for more, and it brings no consent of its own to this panel.

**With nothing ticked** it holds the kind, Smithable's version, how far he got (no model, a small one, the strongest allowed; gave up, failed, build failed), and the names of the operations and of the kinds of place involved. These are Smithable's own words, none of the app's.

**Each its own box, off at first,** since each can carry the person's words or their business: what I asked Smith; his plan (it repeats the request in other words); the app's spec files; the error. The person's own comment is optional here: the report says something without it. Addresses of people are taken out as they are now, and records, uploads and custom code are never part of it.

**Where it goes** is where feedback goes today (`packages/cli/src/report.ts`):

| | |
|---|---|
| Studio on a person's own machine | a GitHub issue opens, filled in. The panel says that it is public before the button. Or a mail. |
| A hosted service | the service's own address for reports. What it does with them is said in its own terms. Today the code falls back to a public issue when no address is set (`sendFeedback`, `report.ts:249`); on a service (`SMITHABLE_HOSTED_LEVEL` is set) that must not happen: with no address, there is no button. |

A person who chose never to be asked for reports gets no button here; feedback stays in the menu. The names of the fields follow the design for usage data when that is decided.

Built (`packages/cli/src/smith-report.ts`) for a plan and for a failure, in Smith's chat and in the creation wizard. A failed build has the same button; its report says that it was a build, and of which kinds of place. A service is sent the kind `feedback`, which it knows, with a sentence of Smithable's as the comment when the person wrote none.

## 6. Questions: T3290 and T3291

**A choice is bound to its plan (T3291).** The buttons send the plan's id and which choice it was, not words. The host keeps the plan with its base and its operations, and refuses the choice when the app has changed since, as change-verified.md §4.1 has it. A typed "yes, build it" opens the plan again; it starts nothing, since words can be read in two ways and this spends money. T3291 makes this for questions, and the plan uses the same id: it is built first.

**Questions after the first draft (T3290).** A draft leaves parts out too: what it could only assume, and what it could not do. Both come after the draft, in this order: open assumptions as questions, one at a time, with the private choice standing until they are answered; then one plan for what could not be done, with the same four parts as here. A draft is never held up by either.

## 7. What it does not do

- Promise that the plan is complete, or that the build will succeed.
- Build custom code by itself, or as the way round a refusal: what an access or a safety check refuses is not offered as custom work.
- Send anything unasked, or learn from what is reported: that is not the engine's.
- Rank or name models to the person beyond what the usage line says today.

## 8. Undecided

1. Is *Build the rest* shown when `work` needs an account with another service? Recommended: yes, with that said first among the risks, and the build stops where the key is missing.

## 9. The smallest slice, as proposed tasks

In this order, each merged by itself. T3291 comes between 1 and 2, since every choice on a plan uses its id.

1. **The ladder (gaps A and B).** `stronger` with its model and location, checked against the policy; one more step on "cannot", on a plan that changes nothing and on one that changes something else; the claim in the prompt; the policy's sentence; "Looking closer…". Answers that leave a part out come with task 2. *Done when* tests with stand-in models show each of these reaching the stronger model once, behind one address and behind two; a stronger model the policy leaves out, or one without a location under `eu-only`, never reached, by a repair round either; and a provider that names none asked no more than today.
2. **The plan (gaps C and D).** `leaves` in the answer's schema and in the ladder, with what was named carried along; `kind: "plan"`, its view in Studio and on the command line; nothing applied without its yes, bound to the plan's id. No estimate, no Build button. *Done when* a request with one possible and one impossible part gives both in the right place, also when the stronger model is silent about the impossible one; applying the part changes only that; answers that only fail the checks end as `failed`, without custom work; and a fixed set of at least twenty such requests is in the benchmark with its result written here.
3. **The report (gap F).** The button and the panel's kind, the boxes off. *Done when* a walk reads what is sent with nothing ticked and finds none of the app's or the person's words in it, nothing is sent when Smith gives up and the panel is not used, and a service without an address shows no button.
4. **Building it, with an estimate (gap E).** *Build the rest* as one commit, the record of attempts, the estimate from the app's own builds, the real figures beside it afterwards. *Done when* a stand-in coder builds two places from a plan and one undo takes both back; a second place that fails leaves nothing of the first; two earlier builds give no number and three give a range; and a coder that reports no cost gives none.

## 10. How often both parts are named (task 2's measure)

`docs/benchmarks/honest-plan-requests.json`: 22 requests with one part an operation does and one that none does, in English, Swedish and Finnish, on nine of the example apps, and four beside them (three wholly possible, one wholly impossible). Right is a plan with exactly the possible part's operations, each once and on its model, and with gaps whose own words are about the impossible part alone. Asked on 2026-12-22 as the hosted service answers, a small model and then a better one ([the run](../benchmarks/bench-smith-honest-plan.md)):

| | Right | Of |
|---|---|---|
| One possible and one impossible part | 19 | 22 |
| Wholly possible: an ordinary change, no plan | 3 | 3 |
| Wholly impossible: nothing offered to apply | 1 | 1 |

The three that were not:

- **Two of one kind: an action still to be written, offered as the whole.** "Check every minute that their websites answer" and "post every invoice to our accounting system each night" came back as a timer and an action whose code nobody has written. The note says that code is needed, but the part is not named as left out, so it is an ordinary change. This is the gap that remains: whether an action with nothing but an intent does a part is for a rule or the prompt to say, and it touches every request for custom code, not only these.
- **One with a step more.** Both parts were named rightly, and the plan also locked the new field on sent invoices, as the app's other invoice fields are. The judge counts any other step as wrong.

This is the second run. The first, under a judge that did not look at the model or at repeated steps, had 19 of 22 too, and found a fault: where the possible part was so already, the rule for "Already done" dropped the part named beside it. That is repaired, and the request is right now; its label was wrong as well and says so. One request had two readings ("a reference field") and was reworded, and is one of the two misses above.

So a named part is not lost any more, and a part no model names still is: two requests in 22 here, on a small set written by the same hand as the rules. Nothing in the product should promise more than §3 does.
