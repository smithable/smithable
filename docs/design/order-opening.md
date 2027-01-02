# Opening and closing for orders

A kitchen runs out of bread at noon. Staff close orders until tomorrow and write
“Sold out today.” A customer with a basket sees the message and the next opening.
The basket stays in the tab. When the kitchen restocks early, staff can open again.

## One decision for a period of time

```yaml
models:
  Opening:
    fields:
      state: { type: open | closed, default: none }
      from: datetime!
      until: datetime
      note: text
pages:
  menu:
    order:
      from: Dish
      into: Order
      opening: Opening
      hours: { mon-fri: "11:00-20:00" }
```

As with a schedule's `away`, the value names an ordinary model. Its four stored
fields are an optional choice of open or closed, the required start, the optional
end and optional public text. Resolve them by type and requiredness. Refuse an
incompatible model or public access to it. Only the active message is public.
The editor labels the note “Shown to customers” for both states.

A record without a state carries a message only. “New winter menu” can stay up
all week without opening the shop at night. Show the winning decision’s note
if given, otherwise the latest active message, using the same tie break.

Consider decisions that have started and have no end or end strictly later.
Use the one that began last. Break ties by greatest record id. Otherwise
use the weekly hours in `app.timezone`, or always open if omitted. To say when
the state changes, consider starts, ends and weekly boundaries in order. Skip
boundaries that leave it unchanged. A closure ending at midnight on Saturday
in the example means “Open again Monday at 11:00”. Show a date for a distant
opening. Never promise a time when none is known.

## What staff see

> yes, they can always override that, and they can also switch between automatic open on open hours or manual so they always select when they open and close.

- **By the opening hours.** Open or close now until the next change of hours
  (the default when available), local midnight, the same time tomorrow or
  indefinitely. Calculate calendar boundaries in the app's zone across clock
  changes. A planned closure has a future start and an end after it.
- **By hand.** A decision without an end holds across weekly changes. A timed
  exception can temporarily cover it. Switching back to hours ends all active
  decisions and keeps messages and future closures. Opening now ends a planned
  closure already under way. Warn first, e.g. “This ends the closing until Friday”.
  Each press runs in one transaction,
  ending superseded decisions and recording the new one. Serialize concurrent
  presses so the last wins, even within a clock tick. At most one decision
  without an end may remain. Keep ordinary record history and write checks.

> It should be very clear on the pages where they look for orders if orders are open or not.

Above the order list, each order and dashboards listing orders, show a sign
and words such as “Orders are open until 20:00” or “Orders are closed. Open
again Friday at 11:00”. Show the source and note. Keep the status in view on a
phone on arrival. Only staff with create and write access to the opening model
get controls. Check those grants on the server for every press. Refresh on a
boundary, on return to the tab and periodically for changes by a colleague.

### The staff's sign

The status is a sign with two sides, Open and Closed, above the heading. The side
that holds is filled. Beside it stands why, in one sentence:

- “Orders are open until 22:00, by the opening hours.”
- “Orders are closed until 11:00 tomorrow. Closed by Aino Virtanen today at 13:40.”,
  and under it “Customers see: …” with the text.
- Without a known end there is no time: “Opening hours not active - change by hand.”,
  “No opening hours set.”, or who closed and when.

Pressing the other side asks for how long, with what follows from each choice, and for
a message. **Customize** has the message, by the opening hours or by hand, and the
closings ahead. What the dialog promises is worked out with the same rule the menu uses,
on the records as the press would leave them.

The sign is shown to whoever may read all of the model's records. Who can only read gets
the state and no buttons; visitors and customers get nothing. A press reads the records
in its own transaction, so of two at once the later holds. It writes ordinary records
through the model's own functions: rights, history and hooks are those of any change.
A planned closing that is taken away ends where it would have begun and stays in the history.

A decision's own text goes with the decision. “Sold out today” is gone when the shop
opens again, while a message posted by itself stays until it is changed.

## What customers see

> On the order page I think there could be a message from the shop shown as a notification where it says the reason for why not being open that the owner can put in.
> This is especially for when not open during regular open hours, but it can always be used and should perhaps even say that it's closed for orders by default if we don't have that already.

Show the note as plain text in the menu and details status area, even when open.
Always say “Closed for orders” when closed, even without a note. Refresh both
steps like the staff view. The order page returns the effective state, its next
change and the current note alongside its usual choices and earliest time.
Never send customers the records, history or future notes.

> I suppose at least ordering is disabled?

Disable adding, continuing and sending while closed. Check again in the order
insert's transaction, including for a basket started earlier. Refusal refreshes
the status and keeps the basket. No lines, charge or notification follow.
A retry of an already accepted order still returns its receipt.

Always enforce lead time for a requested time. A closing record covering that
time rules it out. Give the next opening when known. An opening record permits
pickup outside weekly hours up to its end, or without a time limit if indefinite.
While taking orders outside hours on a timed opening, keep pickup within that
opening. Keep the existing allowance for pickup at the weekly closing instant
unless an explicit closure applies. Use the same rules for the earliest hint.

> Also I think opening hours should be optional (low prio if needs a separate task).

Hours remain optional. Existing pages without `opening` work as before. Smith
and Studio use `setOrder menu --opening Opening` to attach the model, creating
it if missing. Detaching with `--opening none` keeps the records. The kiosk and
new order apps start with the key and no decisions, following their hours.

## The five questions in [Architecture §2.4](../ARCHITECTURE.md#24-growing-the-dsl)

1. Cafés, farm shops and bakeries all need to stop or resume orders at short notice.
2. Start, end, record id and the app clock determine the result for every instant.
3. One binding makes the menu, staff pages and final write agree without asking AI.
4. The key names a model and requires only choices, times and text.
5. A custom banner alone cannot protect a pending order. Sharing the rule with
   the transaction also keeps the pickup hint and the refusal consistent.

## From the first draft

An owner says “I also need to be able to close a day when I'm ill”. The first draft
made a model of closed days and a page to write them on, and did not name the model
in the order page's `opening`. The owner wrote a closed day, and orders for it came in.

**Nothing is connected by code on a guess.** A rule that looked for closed days in the
owner's words was built and taken out. Every reading of it found a sentence it took
wrongly, and the price is high: connecting shows the note of the winning record to
every customer, and a log of incidents can have the same four fields. Three things
take its place.

1. **The model is told how.** The drafting guidance describes `addOrderPage`, and says
   that a shop which closes on some days, or whose owner wants to be able to close it,
   gets `setOrder` with `opening: "Opening"`. That step makes the model. The draft adds
   no model and no page of closed days itself. Smith is told for a later request that
   when an order page names no model, no record stops an order, so never to say that one
   does, and to offer to connect it. What Smith reads of an order page says its hours and
   what closes it, or that nothing does. Tried on three shops that close, twice each, the
   drafting model made the connection every time, and `setOrder` made the model.
2. **One last step checks the finished draft**, in every way of drafting, whoever made
   the connection. It reads the structure and the access rules, never words, and sets a
   page's `opening` to none unless both hold:
   - *`setOrder` made the model, for this.* While a draft is made, a `setOrder` that names
     a model that is there, and that no order page goes by, is refused for that part before
     it is applied. So a page only ever goes by a model made by that very step, and a log
     that was asked for stays as it was, its choice and its readers with it. At the end the
     model must still have the fields `setOrder` gave it, and nothing else may use it: no
     page, field or action of the draft. So the notes of a log, whatever it is called, never
     reach customers by a draft. A draft written as whole files has no steps. It keeps the
     connection only where the starter it began from had the same page go by the same model,
     with the model unchanged and nothing else using it.
   - *Only staff hold the key.* Nobody who signs up by themselves may create, write or
     delete its records. This is the effective right of the default role, as the app
     enforces it: “all” or a named grant. (Changing a record of one's own takes the right
     to add one, which is counted.) Sign-up
     is open when `selfSignUp` holds and no `allowedDomains` are written. An empty list
     lets nobody new in, in the app as here.
3. **A person decides the rest.** `validate` notes an order page with no `opening` beside
   a model that has the shape for one, and offers `setOrder`. The note says that
   customers will read the text of the record that holds. This is also the way back after
   step 2. That note and the sentence below are all that ever happens to a log of incidents.

Visitors never hold the key. `validate` refuses an `opening` whose model is in
`public.read` or `public.create`, or an app without sign-in, as an error: a draft cannot
be finished with one, and no later step can add it, in whatever order they come.
`setOrder --opening` on a model that is there takes it out of `public.read`, and refuses
it while it is in `public.create`, since records visitors made would open and close the
shop. It lets the choice be empty, so that a message can stand alone. In an app that runs,
`validate` warns where step 2's second test fails, and changes nothing.

**What the person is told** is read from the finished draft, not from how it was made.
For each order page that goes by nothing, while a model with the shape of openings stands
in the draft that no order page goes by, one sentence comes first among the draft's
choices. It is the same pair that `validate` notes, found by the same function. It gives
the page, the model and why they are not connected:

- *Not only staff hold the key.* “Closed days do not stop orders on the page Order yet:
  anyone who signs up may add openings, and could then open or close the shop.” It names
  the rights that are held: add, change or delete. Where visitors may add to the model,
  they are named first. The offer: let only staff do that, look through what visitors may
  have added, then connect them.
- *There is no sign-in.* “… nobody signs in to the app, and only staff may open and close
  the shop.” The offer begins with turning it on.
- *Nobody has said what the model is.* “Closed days do not stop orders on the page Order
  yet: nobody has said that openings are the shop's closed days.” The offer: connect them.
- *Several such models.* The sentence names them all, with the rights held on each, and
  there is one offer for each. The person chooses; nothing is guessed.

A log of that shape may be private. So every offer says plainly what connecting does: “Connect
incidents to the page Order: their notes are then shown to every customer.” It is never offered
without “let only staff …” first for a model that anyone but staff may write in.

This tells of every such model, asked for or not, in every way of drafting. A model of
another shape that a `setOrder` named is not found this way.

Connecting later says both things again, whoever asks for it and by whatever way. The
answer to `setOrder --opening` on a model that is there names what customers will read,
and, while the rights are open, that anyone who signs up can open or close the shop.

A page that stays connected gets none. The draft's own choices may say that closed days
stop orders, which is then untrue. They are not searched for words. Where a page is told
of, the draft's choices about pages are left out, and the sentence stands in their place: a
choice too few is a smaller fault than a wrong promise.

Left out on purpose:

- Closing sign-up, or taking rights from a role, to keep the connection. Who may sign in
  and what they may do is the owner's to say, and customers may be meant to sign up.
- A question to the owner before the draft. The note and the sentence come at the moment
  there is an app to look at.
- A domain in `allowedDomains` where anyone can get an address. The owner named it.

Done when these hold: the six saved drafts of shops that close stay connected and
unchanged by step 2; a draft with open sign-up is not connected and says so, for each of
the three rights, whoever connected it and in every way of drafting; a log of incidents
with the four fields is not connected in a draft, with a page or without, named `Opening`
or not and whatever the description says; where others than staff may write in it, only the
safe offer is made; with two order pages and two logs, each page is told of and both logs
are named; a draft cannot add the model to `public.create` before or
after connecting; and in one new draft of a shop that closes, run as an app, an order for
the closed day is refused.
