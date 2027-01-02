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
wrongly, and the price is high: connecting shows the notes of the winning record to
every customer, and a log of incidents can have the same four fields. Three things
take its place.

1. **The model is told how.** The drafting guidance describes `addOrderPage`, and says
   that a shop which closes on some days, or whose owner wants to be able to close it,
   gets `setOrder` with `opening: "Opening"`, and no model or page of closed days beside
   it, since no order goes by those. Smith is told the same for a later request: when an
   order page names no model, no record stops an order, so never say that one does, and
   offer to connect it. What Smith reads of an order page says its hours and what closes
   it, or that nothing does. Tried on three shops that close, twice each, the drafting
   model made the connection itself every time.
2. **One last step checks who holds the key.** It runs on the finished draft, in every
   way of drafting, whoever made the connection, and reads the access rules alone. Where
   anyone may sign up (`selfSignUp` with no `allowedDomains`) into a default role that
   may create, write or delete the model's records, the page's `opening` is set to none.
   The draft then says, as the first of its choices: “Closed days do not stop orders yet,
   since anyone who signs up could close the shop. Let only staff add, change and delete
   them, then connect them.” The records and their model stay. `validate` warns of the
   same three rights in an app that runs, and changes nothing there.
3. **A person decides the rest.** `validate` notes an order page with no `opening` beside
   a model that has the shape for one, and offers `setOrder`. The note says that
   customers will read the text of the record that holds. This is also the way back after
   step 2, and all that ever happens to a log of incidents.

`setOrder --opening` on a model that is there fits it: the choice may be empty, so that a
message can stand alone, and the model leaves `public.read`. It refuses one that visitors
may add to (`public.create`), since records they made would open and close the shop.

What the draft says of itself is not searched for words either. Where step 2 took the
connection away, its sentence comes first and is pinned. Where no order page names a
model and nothing was taken away, the guidance alone keeps the draft from promising it.

Left out on purpose:

- Closing sign-up, or taking rights from a role, to keep the connection. Who may sign in
  and what they may do is the owner's to say, and customers may be meant to sign up.
- A question to the owner before the draft. The note and the sentence come at the moment
  there is an app to look at.

Done when these hold: the six saved drafts of shops that close stay connected and
unchanged by step 2; a draft with open sign-up is not connected and says so, for each of
the three rights, whoever connected it and in every way of drafting; a log of incidents
with the four fields is never connected by code, whatever the description says; and in
one new draft of a shop that closes, run as an app, an order for the closed day is refused.
