# Your own code

Most of an app is generated from its spec and changes with it. When the spec cannot say something, you write code in `src/custom/`. Smithable writes a typed stub there once and never overwrites it, so what you write survives every change to the spec, and the spec still says what the code is for. This page says when to write code and how: a custom action and its test, hooks, custom pages and sections, a custom receiver for incoming calls, and plugins. Its example is the CRM starter's **Schedule follow-ups**.

## Standard or custom action

A button is a standard action when it can be said in the spec, and a custom action when it needs code. A standard action is a button on a record; a custom action is a button in a list page's header that opens a form, or, when its input includes a list of records, a button in the list's selection bar. Try the standard one first: it needs no code, is checked against the spec and stays right as the spec changes.

| | Standard action | Custom action |
|---|---|---|
| **Input** | The record it is pressed on, or the rows ticked on a list. A field left empty in `set` is asked for. | Typed values you declare (`input:`), references to records included, and at most one list of records (`customers: Customer[]`), the rows ticked on a list. There is no current record. |
| **What it does** | Sets fields (a value, a formula, `ME()`), adds one related record, or copies the record with its lists. | Anything the code does: other records, other models, a calculation over many records, a value it returns (`output:`). |
| **Mail and calls** | An [outgoing](outgoing.md) entry with the action's name in `when`: queued, retried for a day, listed in the app's Activity page. | The same: an outgoing entry with its name in `when`, sent once the function returns without an error. In the code itself, `tell` and `tellMail` from `#/kit/tell.server`, which use the same outbox; `sendMail` and `fetch` send straight away, without it. |
| **Who may run it** | Whoever may edit the record, or a role whose `actions` grant names it. | Only the roles whose `actions` grant names it, and administrators. |
| **Where it is** | In `smithable.yml`, under `actions:`. See [buttons on a record](actions.md). | Declared in `smithable.yml`, written in `src/custom/actions/`. |

## A custom action: Schedule follow-ups

The CRM starter declares one, offered on the customers page:

```yaml
actions:
  scheduleFollowUps:
    custom: true
    input: { customer: Customer!, count: int!, everyDays: int! }
    output: { created: int! }
    intent: Plan a series of follow-up notes for a customer, one every so many days.
    rules:
      - The first note is due today; each next one everyDays later.

pages:
  customers:
    crud: Customer
    actions: [mergeCustomers, scheduleFollowUps]
```

`input` uses the same shorthand as fields (`Customer!` is a required reference to a customer), and `output` declares what it returns. `intent` and `rules` say what it is for in words: they go into the stub's comment, into Studio (the visual editor), and to a coder (an AI coding agent such as Claude Code, see [AI setup](../ai.md)) if one writes it. From the command line, typed inputs and no `--on` make an action custom:

```console
$ smithable op addAction scheduleFollowUps customer=Customer! count=int! everyDays=int!
```

Then list it in the customers page's `actions:`. That page gets a **Schedule follow-ups** button in its header, opening a form for the input. Smithable generates the form, the server function that checks access and that the person may read every record the input refers to, and a stub in `src/custom/actions/schedule-follow-ups.ts`:

```ts
export async function scheduleFollowUps(
  input: ScheduleFollowUpsInput,
  _viewer: Caller | null,
): Promise<ScheduleFollowUpsOutput> {
  throw new Error(`scheduleFollowUps is not implemented yet (input: ${JSON.stringify(input)}).`);
}
```

The function gets the input, where a reference arrives as the record's id, and the person running it (the stub's `_viewer`, without the underscore once you use it); it returns the output if one is declared. By the time it runs, the generated server function has checked that this person may run the action and may read every record the input names. To read and change records as that person, hand `viewer` on as it is to the functions in `src/generated/use/`: `orders.list(viewer, { where: { status: "open" } })`, and `get`, `create`, `update` and `remove`. They keep the app's access rules, and refuse a viewer your code made up, copied or kept from another request. `create` takes the fields that must have a value; one that may be empty can be left out, so a field added to the spec later breaks no code.

### Several changes, all or none

Half a series of follow-ups is worse than none, so the starter's version makes them together:

```ts
import { together } from "#/generated/use/together.server";

export async function scheduleFollowUps(
  { customer, count, everyDays }: ScheduleFollowUpsInput,
  viewer: Caller | null,
): Promise<ScheduleFollowUpsOutput> {
  if (count < 1 || count > 52) throw new Error("Plan between 1 and 52 follow-ups at a time.");
  // …
  await together(viewer, (use) => {
    for (let i = 0; i < count; i++)
      use.followUps.create({ customerId: customer, dueOn: daysAfter(today, i * everyDays) });
  });
  return { created: count };
}
```

`use` has `list`, `get`, `create`, `update` and `remove` for each kind of record. They do what the functions of the same names do, for the person given first, and give their answer at once: no `await`, and the function you write is not `async`. A step sees what the steps before it changed. When one is refused, or your function throws, nothing is changed: no record, no line in Activity, no mail queued, and no [hook](#hooks) has run. A refused step cannot be caught and passed over; look first (`use.orders.list(…)`) when a record may be there already. `together` gives back what your function returns.

The hooks run once everything is saved, in the order of the steps. If one throws, the others still run, and then `together` throws that error, though the changes are saved.

A mail or a call to another service cannot be taken back. Send it after `together`, never inside, and not in a function that you call inside: nothing stops that.

Who may run it is a grant: `smithable op grant sales actions scheduleFollowUps` lets the sales role plan them (`roles.sales.actions` in `smithable.auth.yml`). The CRM grants it to no one, so only administrators can.

### On the rows picked

A custom action whose input holds a list of records runs on the rows ticked in a list, once for all of them. One input may be such a list (always required, so it needs no `!`; never of users; and an output holds none):

```yaml
actions:
  setSegment:
    custom: true
    input: { customers: Customer[], segment: string! }
    intent: Move the customers picked to another segment.

pages:
  customers:
    crud: Customer
    actions: [setSegment]
```

The customers page then offers **Set segment** in its selection bar when rows are ticked, not as a header button; the other inputs are asked once, in the same dialog a standard action uses. The function gets the list as ids, each once, and the generated server function has checked that the person may read every one of them before it runs. Activity has one line for the run, with the records it ran on.

Offered to programs (`api.actions` in `smithable.auth.yml`), it runs on the ids a call gives: `POST /api/v1/customers/actions/setSegment` with `{ "ids": [3, 7], "segment": "enterprise" }`, at most a thousand a run ([the API](api.md)). An assistant runs it through its `run` tool the same way, and Ask, when it may change records, proposes it with a card naming the rows, for the person to confirm. Each way goes through the same server function, so access, the reading of every row and the Activity line are the same.

### Its test

A test is yours to write, next to the code, with Vitest: the CRM's is `src/custom/actions/schedule-follow-ups.test.ts`. `caller("admin")` from `#/kit/testing` is someone new signed in with that role, for the test only. With it the test makes a customer the way the app does, calls `scheduleFollowUps({ customer: id, count: 3, everyDays: 7 }, admin)` and checks the three dates; others check that zero follow-ups are refused and that a visitor plans none. The tests call the function directly, so they test the plan, not who may run the action; access is the generated server function's, and has generated tests of its own. Run the app's tests with:

```console
$ pnpm test          # or: smithable test, which also records which rules have a passing test
```

Tests run against an empty database of their own (`data/test`), wiped when the run starts, one test file after another.

`smithable code action:mergeCustomers "…"` asks a coder to write the action instead: it writes the code and a test for each rule, the code must type-check, and Smithable runs the tests and undoes everything if one fails ([AI setup](../ai.md)).

## What your code may use

Code in `src/custom/` imports from an approved list: the functions in `src/generated/use/`, the types of what it is given, `tell` and `sendMail`, the parts that draw a page, React and the router's links and hooks, and your own other files in `src/custom/`. Your app's `README.md` has the whole list. What is on it is tested and keeps working from one version of Smithable to the next; the rest of `src/generated/` and `src/kit/`, and the database itself, may change with any version. A library is on it once you have named it, with its version, under `packages` in `smithable.context.yml`. A page you made with `smithable customize` may also use what its file started with.

`smithable verify --depth tests` checks it and says the line and what to use instead:

```text
Your own code: failed. src/custom/actions/plan.ts:3 uses #/db. Custom code reads and changes records through #/generated/use/order.server, which keeps the access rules.
```

`smithable custom-code` is that check alone. It takes a second, installs nothing, and exits with 1 when there is something to put right, so it fits a commit hook or your own build. With `--no-plugins` it runs none of the project's code, and exits with 2 when the project declares a plugin.

- **Code Smithable writes for you** (`smithable code`, or Smith) is held to the list before any of it reaches your app. If a second try still uses something else, nothing is applied and you are told why.
- **An agent that works through MCP** cannot change the app while its code uses something new that is not on the list.
- **Publishing** stops until it is put right: `smithable deploy` and Studio's release review say which line. Change it, or take the file as your own (below).
- **Your own edits** are not in the way of your work: `smithable validate` warns, and operations go on.

### What an app answers

An app answers at what its spec names, and at nothing else: its pages, what they load, its actions, its API, its incoming calls and its files. `smithable validate --explain` prints the whole list. Your own code adds to it through the spec:

| You want | In `smithable.yml` |
|---|---|
| a page of your own | a page with `custom: Name`; what it shows comes from its load file |
| a page that is asked something, such as a day or a search | `input` on the page |
| a button that changes something | an action with `custom: true`, which [a page of your own may start](#custom-pages-and-sections) |
| an address another service calls | an entry under `incoming` |

A server function in your own code, a file added in `src/routes/`, `src/generated/` or `src/kit/`, or a file there changed by hand is refused. `smithable validate` and `smithable custom-code` name the file and what to do instead, publishing stops, and the app's build stops at a page, an address or a function that is not on the list. The running app holds to the list too: what is not on it is not found, and while you work on the app the answer says what the spec does not name and where it belongs. Changing the app through Smithable goes on meanwhile. Taking a file as your own (below) does not change this.

When you need an address the spec cannot name, [detach the app](leave.md#if-you-leave-smithable-for-good): it is then an ordinary project, which answers at what you like.

What your files used before Smithable had this check stays as it is. The first change writes it down in `.smithable/custom-code.json`, which only gets shorter.

### A file of your own

You may take one file outside the list, on your own computer, when it needs the database itself. It may use what the list leaves out, and it cannot make the app answer at a new address:

```console
$ smithable own src/custom/merge.ts
This file may use the database directly. Its access rules are then yours to keep, and an update of Smithable may break it. Smith does not write in it, nor start to use it from another file.
Make src/custom/merge.ts your own file? [y/N]
```

It is one change, which `smithable undo` takes back, and `smithable own src/custom/merge.ts --back` holds the file to the list again. Commit your other changes first. The choice stands in `.smithable/custom-code.json`, and `smithable verify --depth tests` and the release review name the file each time. Your other files may use what it exports. Keep it small, give it a test, and let it decide by itself what it lets out: Smith may still change your other files, so take no such decision from them. The restaurant starter has one, `src/custom/sections/todays-menu.server.ts`: it gives visitors the menu that is on today, though they may not read menus that are drafts or still to come.

### Which files are yours

`smithable own --list` lists the app's own code: each file in `src/custom/` as written by you or by Smith for you, as Smithable started it, outside the list by your choice, or a link; files of code you added elsewhere in the project (what Git tracks or would; without a Git history of its own only `src/` is read, and that is said); files Smithable made that were changed by hand; and the packages and plugins you added. Where one of these cannot be told, it says so. Studio shows the same list under Map, Your code.

If you host apps for others and allow no such files, `smithable custom-code --no-own` holds them to the list like any other.

The list guards against mistakes. It is not a sandbox: code that wants to get round it can.

## Mail and web calls from code

- **Mail:** `sendMail({ to, subject, text })` from `#/kit/mail` (the app kit: the small library every generated app carries in `src/kit/`) sends at once through the app's mail settings (`SMTP_URL`, or `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER` and `SMTP_PASSWORD`; the sender is `MAIL_FROM`). Without them the mail is written to the outbox folder (`data/mail/outbox`), where a test can read it with `outbox()` from the same file.
- **Web calls:** plain `fetch`. On smithable.ai every call leaves through the service's gateway, which checks where it goes against the app's level and counts it towards the day's limit ([mail and calls out](outgoing.md)).
- **Through the outbox:** `tell` and `tellMail` from `#/kit/tell.server` give your code what an [outgoing](outgoing.md) entry gives: a queue, retries for a day, a line in Activity and **Send again**. `tell(target, body)` calls one of the targets the spec's outgoing section names (`to:`), with the body as JSON, signed with the target's secret; the target's address and secret stay settings, so where the app may call stays the administrator's. `tellMail(to, subject, text)` mails an address or a role (every user who has it); in a visitor's request it mails a role only, never an address, since the code might pass on what a stranger typed. A timer or a daily job may mail an address, and Activity names it. Use `fetch` when the code needs the answer at once.

  ```ts
  import { tell, tellMail } from "#/kit/tell.server";

  await tell("crmFeed", { customer, planned: count });
  await tellMail("admin", "Follow-ups planned", `${count} for customer #${customer}.`);
  ```

- **After the action:** an outgoing entry may also name a custom action in `when` (`followUpsPlanned: { when: scheduleFollowUps, to: crmFeed }`): it is sent once the function returns without an error, with the action's input and output, since there is no record. Its mail goes to a role, and `where` and `fields` are refused ([mail and calls out](outgoing.md)).

## Hooks

A hook runs your code after a record is made, changed or deleted, or once a day. Hooks need nothing in the spec: they are `src/custom/hooks.ts`, typed by the app's models.

```ts
import type { Hooks } from "#/generated/hooks";
import { sendMail } from "#/kit/mail";

export const hooks: Hooks = {
  afterCreate: {
    Order: async (order, viewer) => {
      await sendMail({ to: "sales@example.com", subject: `New order ${order.number}`, text: "…" });
    },
  },
  daily: [async (app) => { /* remind about overdue invoices */ }],
};
```

`afterCreate`, `afterUpdate` and `afterDelete` take the model's name; each hook gets the record (only its `id` after a delete) and the person who made the change. A hook runs on the server, in the same request, after the change is saved: if it throws, the person sees the request fail, though the change is already saved and the other hooks still run. If the app stops between the save and the hook, that hook is not run later: what must not be lost belongs in an [outgoing](outgoing.md) entry, queued in the same step as the change, or in a [timer](timers.md) that looks for what is still undone. Hooks run for changes made through the app (its pages, its API, standard actions), and for those your own code makes with the functions in `src/generated/use/`; writes that go past them do not run them. There are no hooks before a change: a rule that must hold is a [field rule](../spec/v0.1.md) or an action's `when` condition. Daily jobs run once a day in a published app, the first time a day after it first starts with one and then at that hour. A restart between them changes nothing, and an app that was down for some days runs them once when it is back. Each is given who it acts as, the app itself: hand it on to the functions in `src/generated/use/`. It may read and change every record and owns none, so name the owner where a record needs one, and Activity shows its changes as the timer `daily`'s. `smithable code hooks "email the customer when an order ships"` asks a coder to write them, with a test.

## Custom pages and sections

A page or a landing section that none of the built-in page kinds (a list, a calendar, a dashboard…) can make is a component of your own:

```yaml
pages:
  planner: { custom: Planner }
  home:
    landing:
      uptime: { custom: Uptime }
```

```console
$ smithable op addCustomPage planner Planner
$ smithable op addSection home uptime --custom Uptime
```

The stubs are `src/custom/pages/Planner.tsx` and `src/custom/sections/Uptime.tsx`. A page gets `{ page, title, subtitle }` and draws its header with the kit's `PageHeader`; a section gets `{ name, texts, title, text }` and draws itself inside the kit's `Section`, so it looks like the sections around it and its texts are edited in `smithable.content.yml` like theirs. The status starter's **Uptime** section, the last 90 days of each service drawn from its incidents, is one: its arithmetic is a plain function in `uptime.ts` with its own tests.

A page or a section that shows records has them loaded with the page. Beside its component, `src/custom/sections/Uptime.load.server.ts` (for a page, `src/custom/pages/Planner.load.server.ts`) exports `load`, which is given who is asking:

```ts
import type { Caller } from "#/generated/use/caller.server";
import { components } from "#/generated/use/component.server";

export async function load(caller: Caller | null) {
  return { services: await components.list(caller) };
}
```

Run `smithable generate` once after making the file. The page then calls `load` on the server and gives the component what it returns, as `data`:

```tsx
import type { CustomSectionProps } from "#/generated/custom";
import type { load } from "./Uptime.load.server";

type Data = Awaited<ReturnType<typeof load>>;
type Props = CustomSectionProps & { data: Data; refresh: () => Promise<Data> };
```

A page does the same with `CustomPageProps`.

The records are in the page's first HTML, for search engines and for a visitor on a slow phone. The page's own access is checked before `load` runs. A section whose `load` reads what the visitor may not is left out, and the rest of the page shows; a page whose `load` does is refused, like any page they may not open. Any other error in it is the page's, so catch what may fail in a call to another service.

To update a page or a section while it is open, call `await refresh()`. It repeats the page's read as the current viewer and returns the new data, for a section just its own. It throws if access is refused or the read fails. Catch that in the component so what is shown stays in place. The kiosk's `UpcomingStops` ignores late answers, hides expired stops and tries again after 15 seconds if the connection drops.

A page or a section can also be asked for something: a day, a search, a choice. Try a list first: one with `search` and `filters` needs no code. For several kinds of record at once, or sums for a chosen day, say in the spec what it can be asked:

```yaml
pages:
  planner:
    custom: Planner
    input: { day: date, search: string, status: open | closed }
```

From the command line that is `smithable op setPageInput planner day=date search=string`, which gives every input anew. The values are in the page's address, `/planner?day=2026-05-01`, so a link opens the same view, and `load` is given them checked:

```ts
import type { PageInput } from "#/generated/custom";

export async function load(caller: Caller | null, input: PageInput["planner"]) {
  // input.day is "2026-05-01", or undefined when the address says none.
}
```

The component gets the same `input`, and `setInput` to ask for something else:

```tsx
<SearchBox
  value={input.search ?? ""}
  placeholder="Search"
  onSearch={(search) => setInput({ search })}
/>
```

The kit's `SearchBox` waits until typing stops, as on a list. What is shown stays until the new answer is there, and the browser's Back button leaves the page, not the last search. For a section the type is `SectionInput["home.uptime"]`, and two sections of a page that name the same input share its value.

Every input is optional, and a value that is not of its kind counts as not given. An old link with a choice that is gone opens the page without it, unlike a list, which then shows nothing. Show in the page when nothing is chosen, so that nobody takes the whole for a part. An address is seen in the browser's history and in logs, so an input is for choices, never for anything secret or personal.

Some choices should never come from a link: to show what the person has said they want to see, say, which their own browser remembers. Write such an input with `address: false`:

```yaml
pages:
  reader:
    custom: Reader
    input: { strip: int, adults: { type: bool, address: false } }
```

The page's address never gives it, so the first HTML is always without it, whatever the link says, and it is not in the component's `input`. The component gives it when it reads again, and `load` finds it in `input` with the others:

```tsx
const kept = localStorage.getItem("adults") === "yes";
const strips = await refresh({ adults: kept });
```

Give it each time: `refresh()` alone, and a new address, read without it. The server checks it and refuses a value of another kind, where an address's would count as not given. It is a choice, not a right: who may read which records is still what the access rules say. From the command line:

```sh
smithable op setPageInput reader --input '{"strip":"int","adults":{"type":"bool","address":false}}'
```

A page or a section may also start an action of yours. Name the action in the spec, with `custom: true`, and import its function, the action's name with `_action` after it:

```tsx
import { useState } from "react";
import { Button } from "#/components/ui/button";
import { mergeCustomers_action } from "#/generated/actions/merge-customers";

export function MergeButton({ keep, drop }: { keep: number; drop: number }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function merge() {
    setBusy(true);
    setFailed(false);
    try {
      await mergeCustomers_action({ data: { keep, drop } });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={merge} disabled={busy}>
        {busy ? "Merging…" : "Merge"}
      </Button>
      {failed && <p role="alert">The customers were not merged. Try again.</p>}
    </>
  );
}
```

It returns the action's output, if it has one. The server decides who may run it, checks the input and counts it against how often a person may change things, whatever the page sends, so a button shown to somebody without the right is refused and the page has to say so. Show that it is working, and say when it failed, as here. Call `refresh()` after it when the page shows what it changed. Only the files of pages and sections may start an action: a load file reads, and a hook or another action does its work through `#/generated/use/`. A standard action (one that is all in the spec) has its button on the page that lists it under `actions`.

One rule says which to use: what a page shows is `load`; what changes something is an action; a query is a choice of records for a tile or a mail.

A picture from a record goes inside `AiMarked` from `#/kit/AiMark`, with the picture's own `generated` and `kind`: one an AI made then has the same mark as everywhere else in the app.

`smithable customize page:<page>` takes a different route: it moves a generated list page into `src/custom/pages/` as yours to change.

## Incoming calls

An [incoming](incoming.md) entry usually creates or changes a record with `set` and `fields`. For a body those cannot say, `custom: true` hands it to your code:

```console
$ smithable op addIncoming monitor --custom --as staff
```

The stub is `src/custom/incoming/monitor.ts`: `handle(body, caller)` gets the JSON body after the secret or signature was checked, and `caller` is a person with the entry's `as` role, so the data functions apply that role's access. Give it the lowest role that does the job (here staff, not admin); the call is answered `200` when `handle` returns. A delivery can come twice: `handle` gets a third argument, `claim`, to pass on with its changes: `await together(caller, (use) => { … }, { claim })`. The call is then marked done in the same commit, and a later delivery with the same idempotency key is answered as a repeat. Put every change that must happen for the call in it: what `handle` does after it is not done again if it fails. `claim` does nothing for a call with no key: none in the `idempotency-key` header and none from the entry's `id` (a signed call's signature gives it one). If a change is refused, the claim is undone with it and the call can be sent again. Without it, a call that runs long or is cut off may act twice. A `handle` written before works as it did, also one that calls `claim` with its own transaction.

## Plugins

Every built-in part of the spec (a section such as `actions:` or `outgoing:`, a companion file, a page pattern) is a plugin inside Smithable: it brings its schema, its operations (and so its commands, its MCP tools and what the AI may do) and its generator. A project can add one of its own: a folder `smithable/plugins/<key>/` with a `plugin.mjs` that gives a new spec key its schema, operations and generated files (only under `src/generated/plugins/<key>/`), declared in `smithable.context.yml` (the project's file for how it is built). `smithable teach <key>` asks a coder to write it once, then checks it like any change; after that the key is handled with no AI. The built app has no dependency on the plugin's code: what it generated is ordinary code in the app. A public plugin interface for packages comes later, once several real plugins use it ([ARCHITECTURE §5.1](https://github.com/smithable/smithable/blob/main/docs/ARCHITECTURE.md)).

## What stays yours

Smithable never overwrites `src/custom/` or a database migration (`drizzle/`) once written; everything in `src/generated/` is rewritten freely, and `src/kit/` is updated with Smithable. `smithable detach` leaves the app as an ordinary project with no tie to Smithable, your code untouched.
