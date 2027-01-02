# What custom code may use: an approved surface, and the check that holds it (design)

Status: proposed 2026-12-22 (T4650). All four slices (§7) are built. The decision it answers, of the same day: custom code that Smithable builds, through Studio or MCP, uses only approved interfaces that can be tested. An owner who writes their own code on a local checkout may have fewer limits.

It is not like that today. This note says what the surface is, what must be made before it is enough, how it is checked, how an owner steps outside it knowingly, and how it stays the same from one release to the next.

The surface and its check are part of the engine and public: an exported app builds and runs without Smithable (rule 4), so everything its code calls is in the app itself. No spec construct is added.

## 1. What main does today

Read at `23e07d998`.

| | Where | What it says or does |
|---|---|---|
| A | `docs/ARCHITECTURE.md:511` | "Custom files may import anything from `generated/` and `kit/`." No list, and nothing about `#/db` or `#/lib`. |
| B | `packages/cli/src/code.ts:434` | The coder is told: "Read and write data only through the functions in src/generated/*.server.ts." Nothing checks that it did. |
| C | `docs/site/code.md` | An owner is told the opposite: "the code is trusted: it reads and writes the database directly". Its example merges two customers by hand, which has since become a standard action. |
| D | `packages/cli/src/mcp.ts:37` | An agent that works through MCP is told where custom files are and what it may not edit. What they may import is not mentioned. |
| E | `code.ts:draftCode` | What is checked is *where* the coder wrote: only `src/custom/`, in a copy. Then the type check and the tests run. |

**What the examples use.** `examples/*/src/custom` has ten code files (and three tests and a stylesheet). They import:

| From | For |
|---|---|
| `#/generated/custom`, `#/generated/actions/<name>` | the types of what the file is given |
| `#/generated/<model>.server` | `list` and `first`, with the viewer |
| `#/lib/viewer.server`, `#/kit/access` | who is asking |
| `#/generated/app`, `#/generated/pages`, `#/kit/page-guard` | the app's zone and currency, a page's own access |
| `#/kit/Landing`, `AppLink`, `contact-href` | drawing |
| `#/kit/now`, `format`, `time-text`, `zoned` | the clock, dates and amounts |
| `react`, `@tanstack/react-start` (`createServerFn`, no longer on the list: §4) | |
| **`#/db`, `#/db/schema`, `drizzle-orm`** | three files, each for a reason of its own (below) |

- **Kiosk, `UpcomingStops`:** a condition for `list`.
- **CRM, `schedule-follow-ups`:** several records, all or nothing.
- **Restaurant, `ServiceMenu`:** the menu of today, read on purpose *without* giving visitors the right to read menus that are drafts or still to come. That is an access decision made in code.

The first two are §3. The third is not something a surface should offer (§5).

**The data functions are not the surface as they are.** `<model>Data` is shared by the generated pages, the API and the timers. Beside `list` and `create` it has functions that take no viewer and arguments that hand a check over to whoever calls. Generated code knows which is which. A model that writes custom code should not have to.

## 2. The surface

Six groups, each with named modules, typed inputs and outputs, and a test. "Use modules" are new; the rest is there today.

| Group | Entry points | May |
|---|---|---|
| **Records** | `#/generated/use/<model>.server`: `list`, `first`, `get`, `create`, `update`, `remove`, `saved` and `toggleSaved` where the model has them; the types of its record, values and condition | read and write that model, as the caller may |
| **Several at once** | `#/generated/use/together.server`: `together` | the same, all or nothing |
| **Timer steps** | `#/kit/timer-work.server`: `step`, in apps with a custom clock timer | keep a named block’s value across retries of that timer run |
| **Who is asking** | `currentCaller` and the type `Caller` (`#/generated/use/caller.server`), `guardPage`, `pageAccess`, `app`, `language`, `now` | read |
| **Hook points** | the types in `#/generated/hooks`, `actions/<name>`, `queries/<name>`, `incoming/<name>` and `custom` | what they are given |
| **Starting an action** | `<action>_action` of a custom action (`#/generated/actions/<action>`), in the files of pages and sections only, not their load files | run it as the person who pressed, who may or may not; the server checks that, the input and the limit |
| **Telling** | `tell`, `tellMail` (`#/kit/tell.server`), `sendMail` (`#/kit/mail`) | send through the app's own settings |
| **Drawing** | `PageHeader`; `Section`, `Hero`, `TextSection`, `MediaText`, `RecordCards` and the type `LandingLink` (`#/kit/Landing`); `AiMarked` and the type `PictureKind` (`#/kit/AiMark`), which marks a picture an AI made; `SearchBox`, which waits until typing stops; `AppLink`, `SaveButton`, `contactHref`; the text functions of `format`, `time-text` and `zoned`; `#/components/ui/*` | nothing but draw |

Beside them: `react`; `getRouteApi`, `Link` and the navigation hooks (`@tanstack/react-router`); `zod`; the packages `smithable.context.yml` declares; and the project's other files in `src/custom/`. A test may also use `vitest`, `outbox` (`#/kit/mail`) and `#/kit/testing` (§3.4).

**A page or a section with a load file** receives `data` and `refresh()`. Both use the same page function with the current viewer and the page's access rule, which is checked before `load` runs. Refresh resolves to the new data for that page or section and throws on failure or refusal. A `load` that is refused leaves a section out and refuses a page. The component decides when to update its display. The kiosk's `UpcomingStops` discards late answers and keeps the remaining stops if the connection drops.

**A page or a section that is asked** (`input: { day: date, search: string }` beside `custom`) gets `input` and `setInput()` too, typed by `PageInput` and `SectionInput` in `#/generated/custom`, and its `load(caller, input)` the same values. They are in the page's address, checked by one generated function for the route and the server alike: each is optional, one that is not of its kind counts as not given, and a text has the limit an action's has. One with `address: false` (`adults: { type: bool, address: false }`) is never read from the address, so a link cannot choose it: only the component gives it, `refresh({ adults: true })`, and there a wrong value is refused. What a page shows is `load`; what changes something is an action; a query is a choice of records for a tile or a mail. `.smithable/answers.json` says on the page's entry what it can be asked in its address (`input`) and by its component (`componentInput`).

**A customized page starts from generated code,** so it imports what the generated page does (`#/kit/ModelTable`, the model's own server functions). The generator can make that starting file again at any time. What it imports is allowed in that one file, and nothing more.

**A use module is a thin file.** It hands the call on to `<model>Data` and has only the arguments a caller outside the generated code should give:

```ts
// src/generated/use/order.server.ts
export const orders = {
  /** The orders this person may read, newest first unless `order` says otherwise; all of them without `limit`. */
  list(caller: Caller | null, ask?: { where?: OrderWhere; order?: OrderSort; limit?: number }): Promise<Order[]>,
  get(caller: Caller | null, id: number): Promise<Order | null>,
  create(caller: Caller | null, values: OrderValues): Promise<Order>,
  update(caller: Caller | null, id: number, values: Partial<OrderValues>): Promise<Order>,
  remove(caller: Caller | null, id: number): Promise<void>,
};
```

It has no Drizzle type in it. That is what lets the database under it change without the custom code.

**A caller is handed out, not made up.** Access rests on the first argument, so a type is not enough: an object can be built, copied or changed.

- `currentCaller`, an action, a hook, an incoming call and a daily job give a `Caller`: a frozen copy of who it is. `null` is a visitor, as today.
- In a timer, a daily job or a hook that follows one, `currentCaller` gives whom that runs as (the app itself, or `null` where nobody is named), never a request's person.
- The module that makes them remembers each one it made. A use module refuses any other object, at run time: one written by hand, a copy with another role, one from a test helper outside a test.
- A caller counts only in the request, the incoming call or the job that it was made for, with the hooks that follow from it. One kept in a variable and used in another is refused, also while the first still runs. So neither an administrator's nor the app's own can be saved for later. A timer that a request starts still belongs to that request, as what a page streams after its first answer does: such work keeps its caller.
- In types, `Caller` is a `Viewer` with a mark that a copy loses, so the mistake shows in the type check first. A function that takes a `Viewer` still accepts it: code written before does not change.

**Not on the surface,** with what is used instead:

| Not | Instead |
|---|---|
| `#/db`, `#/db/schema`, `drizzle-orm` | the use modules, `together` |
| `<model>Data`, and anything in `generated/`, `kit/` and `lib/` that is not named above | ask for it to be added (§6) |
| Reading more than the caller may | a rule in the spec; else the owner's own code (§5) |
| `process.env` | an outgoing entry's address and secret are settings; `tell` calls it |
| Node's own modules (`node:fs`, …) | nothing: a file is a record's file field |

`fetch` stays. A call that needs its answer at once has no other way, and on a hosted app it leaves through the host's own gate, as today.

`src/custom/auth.ts` and a plugin's folder have contracts of their own and are not held to this one.

**A custom action with a contract** (`touches`, [intents.md](intents.md) §6) is held to its `writes` here as well: `asCaller` keeps the contract for the whole run of the action, and each `create`, `update` and `remove` of a use module, in `together` too, refuses what it does not name. The modules of an app without a contract are as they were.

## 3. What has to be made first

Without these, refusing `#/db` would only refuse useful code.

1. **A condition by field names.** The API already turns `{ status: "open", startsAt: { from: … } }` into a condition checked against the model (`whereOf` and `sortOf`, `kit/where.ts`), strict bounds too (`over`, `under`), which the kiosk needs. The use modules take an object of the same shape, typed per model.

   As built (`kit/condition.ts`), one thing differs from the API: **a value is the one the record holds.** The API is written for people and programs outside: an amount is `12.50`, a text finds any that contains it, a user is found by a part of their name. In code those are traps: `total: { over: order.total }` would compare 100 times too much, and `email: "a@b.c"` would also find `aa@b.c`. So an amount is in cents, a text is the whole text, a time is a `Date`, a reference is an id, and `null` is an empty field. A yes/no left empty is no, as everywhere in the app, so `false` finds it too. A field that is not there, a value left `undefined`, an unknown bound and a limit below zero are refused, since leaving one out would quietly give more records.

2. **Several changes, all or nothing:** `together(caller, (use) => { … }, { claim? })`.
   - The callback is synchronous, as SQLite's transactions are, and its functions are too: `use.orders.update(…)` returns the record and not a promise. A callback that returns a promise is refused, and the transaction undone.
   - Each step makes the same checks as the function outside it, on the records as they are in that transaction. Its line in Activity and what the spec's outgoing entries queue are written *in* the transaction, as each data function does now: they are there if the change is.
   - Hooks run after the commit, in the steps' order. When one throws, the others still run, and then the first error is thrown, marked as one that came after the change was saved. A single change has that mark today for a record made or changed (`committed`, `generated/hooks.ts`) and not for one deleted; it gets it there too.
   - An incoming call's `claim` is given as an option and runs first in the same transaction, so the call is marked done in the commit of its writes. Today it is a function that is given the transaction. In `together` it is an object that says nothing: it is recognised as one the generated handler made, as a caller is, and only generated code runs what is behind it. Anything else in its place is refused, a function too, so custom code never holds the transaction. A handler written before keeps the function it has.
   - `sendMail`, `tell`, `tellMail` and `fetch` cannot be taken back, so they belong after it. The check refuses them inside the callback. One called from a helper inside it is not seen; the page about code says so.

   As built: each data function's part up to the hook is a function of its own (`createNow`, `updateNow`, `removeNow`) that returns the record and what follows it. It opens its transaction as before, which inside another one is a part of that one, so a change on its own runs what it ran. `create` here and in the use modules lets a field that may be empty be left out, so one added to the spec later breaks no code. `list` and `get` have a form that is given the connection (`listIn`, `getIn`), and `use` has these five per model.
   - **A refused step refuses all of it,** also when the callback catches the error: what comes after it would otherwise be half of what was asked. To add or change, ask with `use.orders.list(…)` first.
   - A use module's own function called inside the callback, and a `together` inside another, are refused, and all of it with them: their hooks would run before the commit.
   - The hooks of one change follow the same rule as those of several: a plugin's runs also when the project's own failed.
   - A `claim` is, to a handler written before, still the function it calls with its own transaction. New code sees a value it can do nothing with but pass on. A call whose hook failed after the commit stays done, so its next delivery is a repeat.

3. **A daily job has a caller.** `daily` is called with nothing today, so a job can act as a visitor or use the database. It gets the caller the timers have: the app itself, named as such in Activity ("daily"). Each job is a run of its own and part of no request, also when a request had started the server's clock for it. This is an access rule and is reviewed as one.

4. **A caller in a test.** `#/kit/testing`: `caller("sales")` gives someone new with that role, added to the test's database. It throws outside a test run, and counts in every request the test makes. A test then makes its records the way the app does, and not by an insert that skips the rules.

`docs/site/code.md` changes with it: its example becomes the CRM's *Schedule follow-ups*, the custom action the starter has.

## 4. The check

**What it reads.** Each file under `src/custom/`, parsed (`@babel/parser`, which the CLI has), not matched by patterns, with every import resolved to the file it means. It refuses, with the line and what to use instead:

- a module that is not on the surface, or a name the surface does not have there, by import or re-export;
- `import *` and `import()` of a module of the app outside `src/custom/`, and an `import()` whose address is not a plain text: what they take cannot be read;
- `require`, `process.env`, and `import.meta.env` other than `DEV`, `PROD` and `SSR`;
- a test, or `#/kit/testing`, imported by a file that is not a test;
- `sendMail`, `tell`, `tellMail` or `fetch` in the callback of `together`.

> src/custom/actions/plan.ts:3 uses #/db. Custom code reads and changes records through #/generated/use/order.server, which keeps the access rules.

**What is not on the surface today** is written down once, by the first `generate` or `upgrade` that has the check: `.smithable/custom-code.json`, committed with the app, lists each file with everything in it that the check would refuse: the modules and names it takes from outside, and each `process.env`, `require` or address that cannot be read. An update therefore turns no app red. The list only gets shorter: what a file no longer has is taken off it. It is no excuse for a file that Smith changes.

**Who is held to what:**

| | When | |
|---|---|---|
| **Smith** (`smithable code`, Ask, Studio) | on the coder's copy, before anything reaches the project | Every file he changes ends on the surface, *whole*: what it used from before goes too. A refusal goes back to the coder once, with the lines above. The second time nothing is applied, and the person is told why. |
| **An agent through MCP** | in `smithable_verify`, and before each operation | A use that is neither on the surface nor on the list fails the check `surface`, beside `typecheck`. No operation is made through MCP until it is gone, and `smithable_validate` warns, as `validate` does. The agent's file is left as it is, since it wrote it itself. |
| **Publishing** | in the release review | The same failure stops the release, whoever wrote the file. The owner either changes it or says that the file is their own (§5). |
| **A person's own edits** | `smithable validate`, `smithable verify` | `validate` warns; `verify` fails the check. Operations go on. |

The instructions of the coder and of the MCP server carry the list, instead of today's one sentence (B) or none (D). The check is the second thing that stops a mistake, not the first.

As built (`packages/adapter-tanstack/src/surface.ts`, `packages/cli/src/surface-check.ts` and `custom-code.ts`):

- The list names what is taken, `#/db/schema dishes` and not only `#/db/schema`: another name from a module that a file used before is a new use.
- An app that has not been generated since the check has no list yet. Nothing can then be told to be new, so `surface` is *not configured* there, and the next change writes the list.
- A generated module that is no longer made (a model or an action that was removed) is left to the type check, which says it better.
- A library that a customized page's starting file imports may be used whole in that page's file: which icons it has follows the page's settings.
- In the callback of `together`, what is called there is refused, also in a function called or handed to a call inside it. A function that is only returned runs after the commit and is let be.
- `import.meta.glob` takes files of `src/custom/` only (a file in `src/components/ui/` also those of its own folder), written out, and none of the tests there.
- `src/custom` that is itself a link is refused as any link in it is. A file of types (`.d.ts`) is read as code when a file takes it other than as a type, since a bundler runs what is in it; the types it takes itself are let be.
- The files in `src/components/ui/` are read too, Smithable's and what the project adds beside them, since custom code may use all of that folder. They are held to the same list, and may also use one another, `#/lib/utils` and `class-variance-authority`, as Smithable's own do. Such a file cannot be taken as the owner's own (§5): its code belongs in `src/custom/`.
- These three were not read by the first version of the check. A list from then (`"version": 1`) is added to once, with what is there in them, by the next `generate` or `upgrade`, which writes version 2; until then they are let be. So this turns no app red either.
- `surface` runs with the depth `tests`. It blocks no other check and no other check but the spec's blocks it.
- In Studio's release review the lines are an open item, and the way on to publishing is closed until they are gone. `smithable deploy` stops at the same check among its release checks.

**Packages.** A declared package is allowed because a person has said yes to it by name and version. Smith may propose one, as a change of its own before the code that needs it. What a package does inside is not read.

**Where it lives.** The list is data in the adapter (`surface.ts`), since it names the stack's modules; the generator writes it into the app's `README.md` for whoever writes there. The parser and the check are in the CLI. The app gets no lint tool, no new package and no test about Smithable.

**What it is not.** It is not a sandbox. Code that wants to get round it can, and what keeps one app apart from another is the host's own isolation. An agent with its own editor on the owner's machine can write anything there, this list too; it is then in the diff. What the check gives is that nothing Smith applies, and nothing that is published, leaves the surface without someone having said so. The words in Studio and in the docs claim no more than that.

## 5. An owner's own code

The owner of a local project may go outside, one file at a time: `smithable own src/custom/actions/merge.ts`, and `--back` to undo it. The file is put under `own` in `.smithable/custom-code.json`, as one commit that `smithable undo` takes back. It is how the project is checked and not what the app is, so it is no key in a spec file.

- What it means is said before it is done: "This file may use the database directly. Its access rules are then yours to keep, and an update of Smithable may break it."
- It is a command for a person. It is not an operation, no model or MCP client is offered it, and the coder cannot write outside `src/custom/`.
- **Smith does not write in such a file.** Asked to, he says that it is the owner's own and why. A file that Smith does change may go on importing one that it imported already, and may not start to.
- `verify` names the files each time: "1 file is outside the approved surface by your choice."
- A host may refuse them when an app is published; the check takes that as an option. The engine's default is to allow them.

**A starter may bring one.** The restaurant's read of today's menu becomes a small file of its own, apart from the section that draws it, with its tests: a draft, a menu still to come and a page the visitor may not open all give nothing. Smith can then change how the menu looks and not what is let out. If more apps need to show a part of what a visitor may not read, that is a rule for the spec and gets a note of its own.

As built (`packages/cli/src/own.ts`):

- What it means is said, and then it asks; without a terminal it needs `--yes`. Only a file of code that the check reads can be one: not a link, nor `src/custom/auth.ts`.
- What the file used before there was a check stays written down while it is the owner's own, so a file given back is held to just what it was.
- `verify` says "by the owner's choice", since an agent reads the same words: "1 file is outside the approved surface by the owner's choice: src/custom/merge.ts." Studio's release review names the files too, and they never hold up publishing.
- Smith's draft is refused when it changes, deletes or replaces such a file, or takes one from a file that did not before: by an import, a re-export, a type or `import.meta.glob`. What another file already passes on from one is not followed.
- An undo through MCP is refused when it would make a file the owner's own again, asked once the project is held. The owner's own undo does it.
- The mark is for the file that was there: when that is gone, the mark goes before anything is written in its place.
- What decides what such a file lets out belongs in it, since Smith may change the files beside it. The restaurant's takes nothing from `src/custom/`.
- The option for a host is `smithable custom-code --no-own`: such files are held to the list as any other.
- A starter brings its mark in `examples/<name>/.smithable/custom-code.json`, for the plain starter only, as its code.

## 6. How it stays the same

- **Each entry has a test that names it.** A test in the adapter goes through `surface.ts`: the module exists in every example app that should have it, exports the name, and is covered by the test the entry names. The written signatures are kept as a snapshot, so a changed argument fails until someone has decided on it.
- **What the generator writes passes.** Every stub, and a customized page of each kind, goes through the check as it is made.
- **Adding is free.** A name is added with its test and a line in the CHANGELOG. When Smith had to give up for something that is missing, that is worth a task: it is how the list grows.
- **Taking away takes two releases of the stack profile.** The old name stays, marked `@deprecated` with what replaces it, until the profile after next. No name is marked so yet, and neither the check nor `smithable upgrade` reads the mark: a file that uses a marked name is not pointed out. Once the name is gone and the file no longer type-checks, `upgrade` prints the lines that fail.
- **The rest of `kit/` and `generated/` is ours to change** in any release, as today. The difference is that this is written down.
- A detached app keeps the use modules as ordinary files.

## 7. The slices

Each is one pull request with its tests, and changes what ARCHITECTURE §6.4 says with it.

1. **The caller and the use modules,** the condition by field names, `caller()` for tests. The kiosk's file, the status page's and the restaurant's two that only read go over to them. *Done when* a built, a copied and a changed caller is refused, and one used in another request than its own; the access tests pass through a use module for every role; and an app with code from before (a `Viewer` parameter, an incoming handler with two arguments, a daily job with none, a plugin's hooks) type-checks and passes unchanged. **Sensitive:** access.
2. **`together`, the daily job's caller and `claim` on it.** The CRM's action and the site's page go over. *Done when* a failing third step leaves no record, no line in Activity, nothing queued and no hook run; a hook that fails after the commit leaves the change, runs the others and is marked; a call delivered twice acts once; a function given as `claim` is refused; and a caller without the right is refused at the step that needs it. **Sensitive:** access and what is sent.
3. **The list and the check,** with what is outside today written down, in the coder's path, `verify`, MCP and the release review. *Done when* a scripted coder's draft that uses `#/db` is refused with the right line and its corrected second one is applied; a second bad one applies nothing; an operation through MCP is refused until the file is right; an app from before stays green; every stub and example passes; and a detached app builds. It can be written beside slice 1, but goes on after slice 2, since code that needs a transaction has nowhere to go before that.
4. **An owner's own files:** `smithable own`, the words in `verify`, Studio and the release review, the restaurant's file. *Done when* no model or MCP client can reach it, Smith refuses to write in such a file or to start importing it, and undo takes it back.

## 8. Not in it

- Components ready to use, built on this surface. They are a later step and need it first.
- Limits on what a page may load in the browser: that is the app's content policy.
- Custom sign-in and project plugins, which have their own contracts.
- A check of what the code *means*. A rule it should follow has a test, as today (ARCHITECTURE §9.1).

## 9. Which writes run which hooks

Read at `0224f5650`, 2026-12-23. The files are in `packages/adapter-tanstack/src`, unless a path says otherwise; a line is where the generator writes the statement or the call. An app is the same on a local checkout and on a host.

**What there is to run** (`hooks.ts:42-51`): `afterCreate`, `afterUpdate` and `afterDelete`, per model of the spec, and `daily`. There is no hook before a change, on purpose (`docs/site/code.md`, Hooks). A plugin has no kinds of its own: its hooks file has the same four, and each event runs the project's and then each plugin's (`hooks.ts:55`). So "runs `afterCreate`" below means both.

### Through the data functions

| Write | Where | Hooks |
|---|---|---|
| A record made: `create`, `createNow`, `createGuarded` | `data.ts:2773`, `2780`, `2811`; insert `3608` | `afterCreate` (`2807`). For one held until it is paid: when it is paid, below |
| The lines of an order page's order, made with it | `data.ts:1557` | **none** for the lines; the order has its `afterCreate` |
| A record changed: `update`, `updateNow` | `data.ts:2880`, `2887`; update `2932` | `afterUpdate` (`2949`) |
| A record deleted, or moved to the trash: `remove`, `removeNow` | `data.ts:2264`, `2269`; statement `2247` | `afterDelete` (`2302`) |
| Several deleted: `removeMany` | `data.ts:2311` | `afterDelete` for each (`2349`) |
| What goes to the trash with a record: `trashWith` | `data.ts:4006`; update `4023` | **none** for them; the record itself has its `afterDelete` |
| Out of the trash: `restore`, and `restoreWith` for what went with it | `data.ts:3884`, `4030`; updates `3909`, `4037` | **none** |
| Gone for good from the trash: `removeForGood`, `erase`, `eraseIn` | `data.ts:3926`, `3937`, `3956`; delete `3971` | **none** |
| The trash's daily emptying: `purge` | `data.ts:3989`, `data/trash-module.ts:35` | **none**; it is a job of its own and not one of `daily` |

These call the functions above and so run what they run:

| Caller | Where |
|---|---|
| The app's forms, lists and pages | `data.ts:574-611`; a place taken `400`, `405`; an order `pages/order.ts:97`; a message kept `pages/record.ts:1099` |
| The owner's Cancel | `occupies.ts:339` (`afterUpdate`) |
| The API | `api/routes.ts:128`, `131` (create), `223`, `377` (update, a file sent), `239` (delete), `260` (restore), `231` (for good) |
| The assistants' tools | `api/tools.ts:523`, `531`, `536`, `186` (restore) |
| Import from a file or a list in the app, and its undo | `import-module.ts:105` (`afterCreate` for each row), `134` (`afterDelete` for each record) |
| An incoming call or mail | `incoming.ts:462`, `463` (`afterCreate`); a reply `586` (`afterCreate`), and what it changes on its record `602` (`afterUpdate`) |
| The project's own code | `use.ts:156-166`; in `together` `191-195`, where the hooks run after the commit (`templates/src/kit/together.server.ts:124`); a custom action with a contract `actions/custom.ts:99`, `109` |
| The development door | `dev-door.ts:199-205` |

### Actions

| Write | Where | Hooks |
|---|---|---|
| A standard action that sets fields | `actions/standard.ts:351` | `afterUpdate`, by `update` |
| One that also adds records | `actions/standard.ts:286`, `289` | `afterUpdate`, then `afterCreate` for each record added (`295`, `296`) |
| Either, on several chosen records | `actions/standard.ts:364` | the same for each record, after the one transaction (`380`) |
| A copy, with its lists' records | `actions/standard.ts:631`, `636` | `afterCreate` for the copy and for each record copied with it (`644`, `645`) |
| A split: the new record | `split.ts:224` | `afterCreate` (`234`) |
| A split: the records that move to it | `split.ts:125` | **none** |
| A split undone: the records that move back, the new one to the trash | `split.ts:125`, `171` | **none** |
| A merge: the records that refer to the others, moved | `merge.ts:527` | none, as decided: "moved, not changed" ([intents.md](intents.md) §3) |
| A merge: the kept record's new values, and a reference between the merged records cleared | `merge.ts:570`, `531` | **none** |
| A merge: the others, and a join record the kept one already has, to the trash or deleted | `merge.ts:556-558`, `536-537` | **none** |
| A merge undone, by the trash's Restore | `merge.ts:741`, `750`, `769`, `784` | **none** |
| A combine: the new record | `merge.ts:676` | **none** |
| A combine: the picked ones removed | `merge.ts:669-670` | **none** |
| A custom action | `actions/custom.ts:302` | none of its own; what its code writes with the use modules runs theirs |

### By itself, and by an administrator

| Write | Where | Hooks |
|---|---|---|
| A timer that runs a standard action | `timers.ts:563` | the action's, as the app itself |
| A timer that runs a custom action | `timers.ts:260` | none of its own; what the code writes with the use modules runs theirs. The timer calls the project's function directly and not the action's generated module, so what that module does around the call is left out (a task of its own) |
| The daily jobs | `hooks.ts:127` | `daily`, the project's and each plugin's, in production only; what a job writes with the use modules runs theirs |
| A payment that makes a held record count | `payments.ts:83` | `afterCreate`, as the app itself, once it is saved (`payments.ts:124`, `templates/src/kit/payments.server.ts:474`); one that throws is logged (`395`) |
| A payment of a record that was there: `paid.set` | `payments.ts:83` | **none** |
| A held record nobody paid for, and what refers to it, removed | `payments.ts:102`, `51` | none, as decided: to the rest of the app it was never there ([payments.md](payments.md) §3.2, §4.5), and it had no `afterCreate` |
| A rejected file taken off its record | `review.ts:102`, `105` | **none** |
| A person removed: their records given to another, or left without | `users.ts:377` | **none** |

### From outside the running app

| Write | Where | Hooks |
|---|---|---|
| `importRecords` (the command line, Studio) | `import.ts:59` | none, as decided ([v0.1.md](../spec/v0.1.md), Importing records) |
| Sample records (`pnpm db:seed`) | `schema.ts:850`, `859`, `864` | **none** |
| A choice's value replaced by a migration | `migrations.ts:60` | **none** |
| A table made anew by a migration, its rows copied | `migrations.ts:49` | none: no value changes |

**The app's own tables** have no hooks, since hooks are per model of the spec (ARCHITECTURE §6.4): people, invitations and keys (`users.ts`, `auth.ts`, `keys.ts`, `generate.ts:314`, `353`, `545`), files waiting for review (`data.ts:1432`, `review.ts:253`), what a person saved or has read (`data.ts:2571`, `1830`), a mail's thread (`incoming.ts:675`, `679`, `outgoing.ts:691`, `700`), calls seen (`incoming.ts:421-499`), a timer's runs (`timers.ts`), and those only the kit writes (Activity, outgoing mail and calls, payments, uploads, sent copies). Code of the owner's own that writes through `#/db` runs none either, as `docs/site/code.md` says.

### Questions

Each is a write above that runs no hook, or not all, where no design note says that this was chosen. `docs/site/code.md` tells owners that hooks run "for changes made through the app (its pages, its API, standard actions)", so for 1 to 8 either the app or that sentence should change.

1. **An order page's lines.** Should each line have `afterCreate`? Records that an action adds, or copies with a list, have it.
2. **What goes to the trash with a record.** Should each have `afterDelete`? [delete-together.md](delete-together.md) lets the outgoing `deleted` event fire for every one, and says nothing of hooks.
3. **Restore.** A hook that reacted to `afterDelete` is never told that the record is back. Should Restore run one of the three, or a new one, or none?
4. **A merge.** The note decides it for the records that move. Should the kept record have `afterUpdate`, and those that go `afterDelete`? And a merge undone?
5. **A combine.** The new record is "as a record they add", but has no `afterCreate`; the picked ones, when removed, no `afterDelete`. Should they?
6. **A split.** Is a record that moves to the new one "moved, not changed", as in a merge? And should a split undone run `afterDelete` for the record that goes to the trash, which had its `afterCreate`?
7. **A payment's `paid.set`** on a record that was there. Should it run `afterUpdate`, as the same fields set by an action do?
8. **A rejected file** taken off its record, and **a person removed** whose records go to another. Should these run `afterUpdate`?
9. **Gone for good.** [trash.md](trash.md) says that emptying the trash mails nobody. Does the same hold for hooks? A record deleted by itself had its `afterDelete` when it went to the trash; one that went with another, or by a merge, a combine or a split undone, never had one.
10. **Sample records, and a choice's value replaced by a migration.** Both are written outside the running app, as `importRecords` is. Is "none" decided for them too?
11. **A hook that throws, among several records.** After `together` the other steps' hooks still run. After several deleted at once (`data.ts:2349`), an action that adds records or runs on several (`actions/standard.ts:295`, `380`) and a copy (`644`), the first that throws stops the hooks of the records after it. Should these do as `together` does?
