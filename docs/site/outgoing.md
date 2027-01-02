# Tell people and other systems

When something happens in an app, it can say so: a mail, a notification or a text to a person, or a call to another system. You write what should happen in `smithable.yml`. The app keeps each message in an outbox, sends it after the change is saved, and tries again when it can't get through.

## 1. Mail a person

```yaml
outgoing:
  bookingMade:
    when: Booking created            # created | changed | deleted, or an action's name
    to: mail
    recipient: owner                 # the record's owner, a role (admin), or an email field
```

- **`when`** is `<Model> created`, `changed` or `deleted`, or the name of a button's action (it fires once the action has run). For a [custom action](code.md) there is no record: a call's body carries the action's input and output, a mail shows them and goes to a role, and `where` and `fields` are refused. Code of your own can queue mail and calls the same way with `tell` and `tellMail` ([your own code](code.md#mail-and-web-calls-from-code)).
- **`where`** (optional) narrows it: `where: { status: shipped }`. A change counts only when the record fits afterwards and did not fit before, so editing an order that is already shipped sends nothing.
- **`fields`** (optional, for `<Model> changed`): only a change of one of these fields counts. `fields: [startsAt]` tells people when a class moves, not when its description is edited.
- **`recipient`** can be:
  - `owner`;
  - a role (every user who has it; while nobody has it, as before the first sign-in, the mail is not sent, now or later, and Activity has a line that says so; in the preview it is kept in the Outbox, as the one that role's development account would get);
  - an `email` field of the record, or one a reference away (`customer.email`);
  - a field that refers to a user;
  - a list field of the record, followed by the owner or an email field of each record in it: `bookings.owner` mails everyone who booked the class, each person once.
- **The mail** has the subject and text from `smithable.content.yml`, then the record's fields as its page shows them, then a link to the record. A mail about an order says what was ordered too, in short: "2 × Sourdough, 1 × Buns, 1 × Rye and 4 more". The person who made the change is not mailed about their own change, except when they made the record: the owner of a new booking gets its mail as a confirmation.

### The mail's words

The subject and text are in `smithable.content.yml`, under the entry's name, and may name the record's values in braces:

```yaml
outgoing:
  bookingMade:
    subject: "Your booking: {session}"
  sessionMoved:
    subject: Your class has a new time
    text: "{by} moved {classType}, a class you booked, from {before.startsAt} to {startsAt}."
```

- **`{startsAt}`** is a field of the record, as its page shows it; **`{session}`** a reference's record by its title, and **`{session.startsAt}`** a field of that record, one reference away at most.
- **`{title}`** is the record's title, **`{link}`** its page's address, on a page the one who gets the mail may open, **`{by}`** the name of the person who made the change, and, on `<Model> changed` only, **`{before.startsAt}`** what a field was.
- An empty value is an empty text. There are no conditions or formats: the value is written as the record page shows it.
- The texts are checked with the rest of the app: a placeholder that is not a field, holds files or something sensitive, lists records other than an order's lines, or names what the recipient may not read is refused, with the reason.

In Studio, the **Content** panel edits these texts, offers the placeholders the entry may use (grouped by reference), shows a mail made from a sample record, and says what is wrong with a placeholder as you type.

What the mail lists under its text is yours too, on the entry in `smithable.yml`:

- **`show: [number, wanted, total]`** lists those fields, in that order (and a call's record carries only them); `show: none` sends the text alone. An order's lines may be named too (`lines`), in a mail; no other list may.
- **`previous: true`**, on `<Model> changed`, adds what the changed fields were: the line reads "Status: ready (was accepted)", and a call's body gets `before` with those fields.

From the command line: `smithable op addOutgoing bookingMade "Booking created" --to mail --recipient owner`.

### A list by the clock

A mail can tell about a list of records instead of one record. Name a timer that runs by the clock, and give the entry a `list`. The booking starter's morning mail, to the owner:

```yaml
outgoing:
  todaysBookings:
    when: morning                    # a timer with every or cron, and no on
    to: mail
    recipient: admin
    list: { model: Booking, when: session.startsAt, within: today, columns: [session, attendee] }
```

The list takes the same keys as a dashboard's list. `within` is `today`, `tomorrow`, or a number of days or weeks, in the app's time zone. The [spec reference](../spec/v0.1.md) has the rest.

### Push to their browsers and phones

`to` takes a channel or a list of them, each reaching the same recipient:

```yaml
outgoing:
  orderPlaced:
    when: Order created
    to: [mail, push]                 # a mail, and a notification on the staff's browsers and phones
    recipient: staff                 # a role: every user who has it
```

- **Who turns it on.** Each person, for themselves: in the settings behind the gear in the menu, **Notifications** lists the entries with `push` that reach them, each off until they turn it on. The first one turned on in a browser asks the browser's permission. On a phone and a laptop, they turn it on in each. Signing out in a browser, or turning the last entry off there, stops it there, so a shared tablet does not keep showing notifications to the next person.
- **Whom it reaches.** People who sign in: the owner, a role's users, or a field that refers to a user. Never an email or a phone field, since there is no browser to reach. An app without sign-in has no push.
- **What it shows** is the title line (the subject from `smithable.content.yml`) and a link to the record. A locked screen shows it to whoever is near, so `smithable validate` warns when a push's subject names an email, a phone, a user or who made the change.
- **On iPhone and iPad** a notification reaches only an app added to the home screen.
- **Keys.** The app makes its own push keys and keeps them, so nothing has to be set; `PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY` and `PUSH_VAPID_SUBJECT` are optional settings that set them instead. New keys end every subscription, and people turn push on again.
- **On smithable.ai** push is not offered at the Strict level, since the browsers' push services (Google's, Apple's, Mozilla's, Microsoft's) are run by companies outside the EU.

### A text message

```yaml
outgoing:
  orderReadyText:
    when: ready                      # the order's "ready" button
    to: sms
    recipient: phone                 # a phone field of the record: the customer's number
```

- **Whom it reaches.** A `phone` field of the record, or one a reference away (`customer.phone`), or people who sign in and gave their own number: in the settings behind the gear in the menu, **Texts to your phone** takes the number, confirms it with a texted code (three codes a day, one a minute), then has a toggle for each text that reaches them. A number must be in international form (`+46…`); another is not sent, and Activity says why. `to: [mail, sms]` needs a recipient both can reach: a person, not an email or a phone field. To mail `customer.email` and text `customer.phone`, write two entries.
- **What it says.** The title line, the entry's subject in `smithable.content.yml`, as for push: a person gets it with a link; a number on a record, whose owner has no account, gets the title line alone.
- **Your provider, your cost.** Texts go through your SMS provider: `SMS_PROVIDER` (`46elks` for now), `SMS_KEY`, `SMS_SECRET` and `SMS_FROM`. Each one is paid to them, so none of the starters sends a text. `SMS_MAX_PER_DAY` caps a day's texts (50 unless set), and ten a day hold per number. Without the settings nothing leaves the machine: each text is written to `data/sms/outbox`, which is how you see them while building.
- **Never a stranger's number from a stranger.** A number on the record is texted only from a signed-in person's change, never a visitor's, a timer's or a payment's: the order is ready, and the customer gets a text. `smithable validate` warns about a phone recipient on a model visitors may create, and about one in an entry that waits for a timer or a payment.
- **Never twice by accident.** A text the provider may have taken (no answer in time) is not sent again by itself: Activity marks it unknown, and **Send again** is your choice.

## 2. Call another system

```yaml
outgoing:
  incidentResolved:
    when: Incident changed
    where: { status: resolved }
    to: statusFeed                   # a name; its address and secret are settings
```

The app posts JSON to the address set for `statusFeed`:

```json
{ "event": "incidentResolved", "model": "Incident", "happened": "changed",
  "at": "2026-10-13T08:00:00.000Z", "record": { "id": 12, "title": "…", "status": "resolved" },
  "mark": "3f0c…" }
```

A call that is tried again can arrive after a later one about the same record, so a receiver orders calls by the body's `at`, not by when they arrive.

The record is as the API shows it. The mark stands for the entry as it is now ([below](#limit-what-a-target-may-be-sent)); a receiver may leave it. Each call carries three headers:

- **`X-Event`**: the entry's name.
- **`X-Signature-256`**: `sha256=` and the HMAC-SHA256 of the body with the target's secret, so the receiver can check the call came from the app.
- **`Idempotency-Key`**: the same on every try of one call, **Send again** included, so a receiver that got it once can tell a repeat.

A receiver checks the signature like this:

```js
import { createHmac, timingSafeEqual } from "node:crypto";
// secret: the target's secret; rawBody: the request's body exactly as it came; signature: its X-Signature-256 header.
const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
const ok = expected.length === signature.length && timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
```

**Repeats and old calls.** A call is tried for a day, and an administrator can send it again later, always with the body of the first try. So a receiver:

- keeps the `Idempotency-Key` of each call it has handled, and answers a repeat with success without acting on it twice;
- does not refuse a call because its `at` is a few minutes old, or it would refuse the calls it missed while it was down;
- keeps the signature too, if it guards against someone capturing a call and sending it again: the signature covers the body, not the `Idempotency-Key`, and the same body always has the same signature.

If you want an age limit as well, set it above a day. Then keys and signatures need to be kept only that long, but a call sent again by hand after that is refused. The body of a call from [your own code](code.md) is what the code gives, so put a time and an id of its own in it if its receiver checks either.

**Settings.** A target's address and secret are two settings named after it: `OUTGOING_STATUSFEED_URL` and `OUTGOING_STATUSFEED_SECRET`.
- On your own server, they are environment variables.
- On smithable.ai, you set them on the project's Connections page.
- Until they are set, the calls wait in the outbox, and `smithable deploy` warns about the target.

### Limit what a target may be sent

An entry can change after you have agreed what the other system gets: *created* becomes *changed*, a condition goes, a field is added. Two settings, both optional, hold a target to what you said yes to:

| Setting | What it does |
|---|---|
| `OUTGOING_STATUSFEED_ONLY` | The marks of the entries that may be sent there, with spaces or commas between them. Nothing else is. |
| `OUTGOING_STATUSFEED_SINCE` | A date and time with its zone, such as `2026-10-13T08:00:00Z`. Nothing that happened before it is sent. |

`smithable validate --explain` lists each entry's mark. It is made of the entry's name and target, what fires it (for a timer, the timer's rule too), its condition, the fields it sends with their types (for a choice, its values too) and whether it sends what they were before. Change any of these and the mark is another, so nothing more goes until you put the new one in the setting. An entry without `show` sends every field, so a new field on the model changes its mark.

- The limits are asked at each try, so a call that has waited is held to the limits of that moment.
- What they stop is not tried again. Activity says why, and **Send again** asks the limits once more.
- With either setting, calls from the app's own code (`tell`) are not sent to that target. With `ONLY`, a custom action's are not either: what they carry is up to the code.
- A setting that is there but empty, or that cannot be read, lets nothing through.

**Which addresses the app will call.** Only http or https. Never the app itself, and in a published app never a private or local network. The check is made on the address the app actually connects to, so a name that later points somewhere else cannot get round it. On smithable.ai, the app reaches the internet only through the service's outgoing gateway, and only for the Connections you added.

## 3. Delivery and its history

- **The outbox:** a mail or call is written in the same step as the change, and sent right after. So a change never waits for another system, and nothing is sent for a change that didn't happen.
- **Retries:** a failed one is tried again after 1, 2, 4… minutes, at most three hours apart, for a day from the first try. Then it is given up and shown as failed in Activity. A mail to an address the mail server says does not exist is given up at once.
- **Activity** (Admin → Activity, for administrators) has a line for every mail and call, and one when the first try of it fails. A call's line says when it was sent, which entry it was and the answer's status.
  - **A target's delivery history is Activity filtered to it:** choose it under *Sent to*, or open `/team/activity?target=statusFeed`. The page then starts with "Calls to statusFeed" and the last call's time and answer, so you see at once whether deliveries work.
  - **Send again:** a mail, call, text or push that was given up has a *Send again* button, and a line says who pressed it. A code for a phone has none: its person asks for a new one.
- **On smithable.ai,** a call the service refuses says why in its line. An address you haven't connected yet waits until you add it on the Connections page.

## 4. In the preview

The preview sends no mail and makes no calls. Mails stay in its outbox, and calls to a target are skipped. Activity shows both as what a published app would do.
