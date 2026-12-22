# When Smith cannot do it: try harder, then an honest plan (design)

Status: proposed 2026-12-22 (T4649). Nothing is built. Johan's decision the same day: "If Smith interprets the message as a change request, but can't figure it out, he should try harder, according to the model escalation pattern. If the model still thinks that this is not doable with core smithable, then it will suggest custom work and estimate build time and cost and what might not work still. On failure or if Smith gives up, the user gets the option to report the issue/feature request."

No spec construct is added: this is what Smith answers, not what an app is. Builds on ARCHITECTURE §9.1 and §9.2 and on [change-verified.md](change-verified.md) §4.1 (a plan is tied to its base).

## 1. What main does today

Read at `80b824d9f`. All lines are in `packages/ai/src/propose.ts` unless named.

**He climbs already** when a model cannot be reached or answers no JSON (from 427), when its answer still fails the checks after four repairs (415, `REPAIRS` in `provider.ts:564`), and when it says "cannot" and another provider is left (463–469).

**What is missing:**

| | Where | What happens |
|---|---|---|
| A | 467, 422 | The ladder's steps are *providers*. A host may give the engine one address that stands for several models. Its small model is then also the last, so its "cannot" ends the request. The mark that asks such an address for its stronger model (`repair`, sent as `X-Smithable-Repair`) is set only after an answer that failed the checks. |
| B | 477–478, 511–512 | A plan that changes nothing, or changes something else than what was named, ends the request at the first model that makes it, also when a stronger one is left. |
| C | 520–527 | A plan that does a part of what was asked is offered like a whole one. What it leaves out is said only if the model happens to write it in `note`. |
| D | 467, 534–535 | The end is one sentence. "Custom code" may be mentioned; nothing says what it would take, and there is no next step. |
| E | `packages/cli/src/ask.ts:549–571`, `code.ts:391` | Custom code is written only for a place that exists (a query, an action, a page, the hooks), after the change was applied, and nothing is said before of time or cost. |
| F | `apps/studio/src/Report.tsx`, `Feedback.tsx` | A failed *operation* can be reported, and feedback written by hand. Smith giving up offers neither. |

## 2. He tries harder

A model has **given up** when it says "cannot", when its plan changes nothing or something else, when its answers keep failing the checks, or when it says that its plan leaves out a part of the request (§3). Whichever it is, the next step gets the request, until the strongest allowed one has answered.

- **A step is a model, not an address.** A provider can say that a stronger model stands behind it (`stronger: true`; a host sets it beside the model's address). Then it is asked once more with the mark it already understands. A provider that does not say so is not asked twice: the same model would only be paid again.
- **The stronger model gets the claim, not the verdict:** "A smaller model said this cannot be done, because …. Check that against the operations." It may agree.
- **Once up, never down, at most once a step.** The best partial plan found so far is kept, for §3.
- **A question still goes to the person at once.** Asking is no giving up.
- **The AI policy bounds the ladder, as now** (`route`, `provider.ts:522`): no step goes to a model the policy leaves out. When the policy is why he stopped, he says so as a fact, once: "Your setting keeps this app's AI in the EU; I used the strongest model it allows." He never asks anybody to loosen it.
- **It is seen.** Studio says "Looking closer…" during the second step, and the usage line counts every call, as now.

## 3. The honest plan

When the strongest allowed model has given up, or its plan leaves something out, the answer is a plan.

Every answer with operations gains one field the model must fill: `leaves`, what the request asks that these operations do not do, one line each, empty when they do it all. With a line in it the answer is never offered as an ordinary change.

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
- **Building** runs today's `writeCode`, one place at a time: in a copy, only in `src/custom/`, kept only when the type check and the tests pass, and one undo takes it back. A failed build changes nothing and ends in §5.
- **Rules check what rules can.** The operations in `can` pass every check a change passes. `cannot` and `risks` must not be empty, and `place` is from the list. Whether `leaves` is complete no rule can tell: a model can miss a part and not know it. So this is measured, on a fixed set of requests with a known impossible part (§9, task 2), and the note's promise is no wider than that: he says what he knows he left out.

The command line prints the same plan and asks the same two questions; `--yes` answers neither. Applying the part is a choice of its own there (`--part`), so a script never takes a half for a whole.

## 4. The estimate

**A model never makes a number.** It names the places; the numbers come from builds that happened.

- **On a person's own machine:** from this app's history. Each build already leaves its time and its cost in its commit (`Smithable-Duration` and `Smithable-AI`, `code.ts:247–255`). The estimate is the shortest and the longest of the builds of the same kind of place, with their number. The cost is what the person's own model provider would charge by its list price; a subscription may charge differently, and it says so.
- **From a host:** a host may hand the engine its own figures in the same shape. Where they come from is the host's to say; the engine holds none.
- **Fewer than three builds of the kind:** no number. "I have too few earlier builds to say how long." An invented range would look like knowledge.

```ts
interface Estimate {
  minutes: [number, number];
  cost?: { from: number; to: number; currency: Currency };
  /** How many builds it is made from, and whose. */
  of: number;
  source: "this app" | "host";
}
```

It is always a range, always with its basis, under the word *Estimate*, and never a price or an offer. The time is that of the build, not of a person who reads and tries it afterwards; the plan says that too. When the build is done the real time and cost stand beside the estimate. Failed builds count in neither, so the plan also says how many of them there were: "6 earlier builds, 2 more failed."

## 5. Reporting it

Offered as one button on a plan, on a failure and on a failed build. It opens the feedback panel that exists, with a kind: *something is broken* or *something is missing*. Nothing is written or sent before the person presses Send, and the whole text is shown first, as now.

**With nothing ticked** it holds the kind, Smithable's version, how far he got (no model, a small one, the strongest allowed; gave up, failed, build failed), and the names of the operations and of the kinds of place involved. These are Smithable's own words, none of the app's.

**Each its own box, off at first,** since each can carry the person's words or their business: what I asked Smith; his plan (it repeats the request in other words); the app's spec files; the error. The person's own comment is optional here: the report says something without it. Addresses of people are taken out as they are now, and records, uploads and custom code are never part of it.

**Where it goes** is where feedback goes today (`packages/cli/src/report.ts`):

| | |
|---|---|
| Studio on a person's own machine | a GitHub issue opens, filled in. The panel says that it is public before the button. Or a mail. |
| A hosted service | the service's own address for reports, never a public place. What it does with them is said in its own terms. |

A person who chose never to be asked for reports gets no button here; feedback stays in the menu. The fields sent follow the design for usage data when that is decided; where the two differ, that one holds.

## 6. Questions: T3290 and T3291

**A choice is bound to its plan (T3291).** The buttons send the plan's id and which choice it was, not words. The host keeps the plan with its base and its operations, and refuses the choice when the app has changed since, as change-verified.md §4.1 has it. A typed "yes, build it" opens the plan again; it starts nothing, since words can be read in two ways and this spends money. T3291 makes this for questions, and the plan uses the same id: it is built first.

**Questions after the first draft (T3290).** A draft leaves parts out too: what it could only assume, and what it could not do. Both come after the draft, in this order: open assumptions as questions, one at a time, with the private choice standing until they are answered; then one plan for what could not be done, with the same four parts as here. A draft is never held up by either.

## 7. What it does not do

- Promise that the plan is complete, or that the build will succeed.
- Build custom code by itself, or as the way round a refusal: what an access or a safety check refuses is not offered as custom work.
- Send anything unasked, or learn from what is reported: that is not the engine's.
- Rank or name models to the person beyond what the usage line says today.

## 8. Undecided

1. How many times may he climb on one request where three steps exist (local, small, strongest)? Recommended: through all of them; "cannot" is rare, and the person sees that he is looking closer.
2. Is *Build the rest* shown when `work` needs an account with another service? Recommended: yes, with that said first among the risks, and the build stops where the key is missing.

## 9. The smallest slice, as proposed tasks

In this order, each merged by itself:

1. **The ladder (gaps A and B).** `stronger` on a provider and its setting, one more step on every way of giving up in §2, the claim in the prompt, the policy's sentence, "Looking closer…". *Done when* tests with stand-in models show each way of giving up reaching the stronger model once, behind one address and behind two; a policy that leaves it out never reaching it; and a provider without `stronger` asked once.
2. **The plan (gaps C and D).** `leaves` in the answer's schema, `kind: "plan"`, its view in Studio and on the command line, nothing applied without its yes. No estimate, no Build button. *Done when* a request with one possible and one impossible part gives both in the right place, applying the part changes only that, and a fixed set of at least twenty such requests is in the benchmark with its result written here.
3. **The report (gap F).** The button and the panel's kind, the boxes off. *Done when* a walk reads what is sent with nothing ticked and finds none of the app's or the person's words in it.
4. **Building it, with an estimate (gap E).** After T3291, whose id it uses: *Build the rest*, the estimate from the app's own builds, the real figures beside it afterwards. *Done when* a stand-in coder builds a place from a plan, one undo takes it back, two earlier builds give no number and three give a range.
