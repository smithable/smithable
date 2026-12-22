# What custom code may use: an approved surface, and the check that holds it (design)

Status: proposed 2026-12-22 (T4650). Nothing is built. Johan's decision the same day: "The custom code should only used approved testable interfaces, hooks etc I think, if it's not already like that, at least for what's built via Studio/MCP (built "by us"). If someone builds their own app on local checkout perhaps we will have less restrictions."

It is not like that today. This note says what the approved surface is, what must be made before it is enough, how it is checked, how an owner steps outside it knowingly, and how it stays the same from one release to the next.

The surface and its check are part of the engine and public: an app that is exported builds and runs without Smithable (rule 4), so everything its code calls is in the app itself.

## 1. What main does today

Read at `23e07d998`.

| | Where | What it says or does |
|---|---|---|
| A | `docs/ARCHITECTURE.md:511` | "Custom files may import anything from `generated/` and `kit/`." No list, and nothing about `#/db` or `#/lib`. |
| B | `packages/cli/src/code.ts:434` | The coder is told: "Read and write data only through the functions in src/generated/*.server.ts." Nothing checks that it did. |
| C | `docs/site/code.md` | An owner is told the opposite: "the code is trusted: it reads and writes the database directly", with an example that does. |
| D | `packages/cli/src/mcp.ts:37` | An agent that works through MCP is told where custom files are and what it may not edit. What they may import is not mentioned. |
| E | `code.ts:draftCode` | What is checked is *where* the coder wrote: only `src/custom/`, in a copy. Then the type check and the tests run. |

**What the examples use.** Of the fourteen files in `examples/*/src/custom`, the ten that are code and not a test or a stylesheet import:

| From | For |
|---|---|
| `#/generated/custom`, `#/generated/actions/<name>` | the types of what the file is given |
| `#/generated/<model>.server` | `list` and `first`, with the viewer |
| `#/lib/viewer.server`, `#/kit/access` | who is asking |
| `#/generated/app`, `#/generated/pages`, `#/kit/page-guard` | the app's zone and currency, a page's own access |
| `#/kit/Landing`, `AppLink`, `contact-href` | drawing |
| `#/kit/now`, `format`, `time-text`, `zoned` | the clock, dates and amounts |
| `react`, `@tanstack/react-start` (`createServerFn`) | |
| **`#/db`, `#/db/schema`, `drizzle-orm`** | three files: a filter (kiosk), a read that must be of one moment (restaurant), several records made all at once or not at all (crm) |

So most code is on a narrow surface already, and the three that are not each lack one thing the data functions do not offer. Those are §3.

**The data functions are not that surface as they are.** `<model>Data` is what the generated pages, the API and the timers share, so beside `list` and `create` it has functions that take no viewer (`computedRows`, `purge`) and arguments that switch a check over to its caller: `update`'s fourth, the name of an action, says that the action has checked access itself. They are right where they are called today. Code written by a model should not have them within reach.

## 2. The surface

Six groups, each with named modules, typed inputs and outputs, and a test of its own. "Use modules" are new; the rest is there today.

| Group | Entry points | May |
|---|---|---|
| **Records** | `#/generated/use/<model>.server`: `list`, `first`, `get`, `create`, `update`, `remove`, `saved` and `toggleSaved` where the model has them | read and write that model, as the caller may |
| **Several at once** | `#/generated/use/together.server`: `together(caller, (use) => …)` | the same, all or nothing |
| **Who is asking** | `currentViewer` (`#/lib/viewer.server`), `guardPage` (`#/kit/page-guard`), `pageAccess` (`#/generated/pages`), `app` (`#/generated/app`), `language`, `now` | read |
| **Hook points** | the types in `#/generated/hooks`, `actions/<name>`, `queries/<name>`, `incoming/<name>` and `custom` | what they are given |
| **Telling** | `tell`, `tellMail` (`#/kit/tell.server`), `sendMail` (`#/kit/mail`) | send through the app's own settings |
| **Drawing** | `PageHeader`, `Section`, `Hero`, `TextSection`, `MediaText`, `RecordCards`, `AppLink`, `SaveButton`, `contactHref`, the text functions of `format`, `time-text` and `zoned`, and `#/components/ui/*` | nothing but draw |

Beside them: `react`, `createServerFn` and `useServerFn` from `@tanstack/react-start`, the hooks for links and routes of `@tanstack/react-router`, `zod`, the packages `smithable.context.yml` declares (`setPackage`), and the project's other files in `src/custom/`. A test may also use `vitest` and `#/kit/testing` (§3.4).

**A use module is a thin file.** It hands the call on to `<model>Data` and has only the arguments a caller outside the generated code should give:

```ts
// src/generated/use/order.server.ts
export const orders = {
  /** The orders this person may read, newest first unless `order` says otherwise. */
  list(caller: Caller, ask?: { where?: OrderWhere; order?: OrderSort; limit?: number }): Promise<Order[]>,
  get(caller: Caller, id: number): Promise<Order | null>,
  create(caller: Caller, values: OrderValues): Promise<Order>,
  update(caller: Caller, id: number, values: Partial<OrderValues>): Promise<Order>,
  remove(caller: Caller, id: number): Promise<void>,
};
```

It has no Drizzle type in it. That is what lets the database under it change without the custom code.

**A caller is handed out, not made up.** Access rests on the first argument, and `Viewer` is an ordinary object type today: `{ role: "admin", … }` type-checks. `Caller` is a `Viewer` with a mark only the generated code can give (a unique symbol that is not exported), and `null` for a visitor. `currentViewer`, an action, a hook and an incoming call give one. Making one up is then a type error, and a cast to it is refused by the check (§4).

**Not on the surface,** with what is used instead:

| Not | Instead |
|---|---|
| `#/db`, `#/db/schema`, `drizzle-orm` | the use modules, `together` |
| `<model>Data` and everything else in `generated/` and `kit/` that is not named above | ask for it to be added (§6) |
| `process.env` | the target of an outgoing entry holds its address and secret as settings; `tell` calls it |
| Node's own modules (`node:fs`, `node:child_process`, …) | nothing: a file is a record's file field |
| `src/custom/auth.ts`, a plugin's folder | they have contracts of their own and are not held to this one |

`fetch` stays. A call that needs its answer at once has no other way, and on a hosted app it leaves through the host's own gate, as today.

## 3. What has to be made first

Without these, refusing `#/db` would only refuse useful code.

1. **A filter by field names.** `list` takes a Drizzle condition. The API already turns `{ status: "open", startsAt: { from: … } }` into one, checked against the model (`whereOf` and `sortOf`, `kit/where.ts`). The use modules take the same object, typed per model. The kiosk's file needs only this.
2. **Several changes, all or nothing.** `together(caller, (use) => { … })` runs its steps in one transaction; `use.orders.update(…)` makes the same checks as the function outside it. The steps are synchronous, as SQLite's transactions are. Hooks, mails and Activity's lines come after the commit, in the steps' order, and none of them when a step fails. Today each data function opens its own transaction, so the part inside it is taken out as a function that is given one. The generator does that in one place already (`eraseIn`). An incoming call's `claim` is the first step of the same thing, so a call is still marked done in the commit of its writes. The restaurant's read of one moment and the crm's series of follow-ups both become this.
3. **A daily job has a caller.** `daily` is called with nothing today, so a job can only use the database. It gets the caller the timers have: the app itself, named as such in Activity. A job may then do what a timer may. This is an access rule and is reviewed as one.
4. **A caller in a test.** `#/kit/testing`: `caller("sales")` gives one with that role and `visitor` is `null`. It is refused outside a test file and throws outside a test run. A test then makes its records the way the app does, and not by an insert that skips the rules.

The three examples and `docs/site/code.md` change with it. The site's example is a merge of two customers, which `together` can say.

## 4. The check

**What it reads.** Each file under `src/custom/`, parsed (`@babel/parser`, which the CLI has), not matched by patterns. It refuses, with the line and what to use instead:

- an import, re-export or `import()` of a module that is not on the surface, or of a name the surface does not have there;
- `import *` of a module of the app, and an `import()` whose address is not a plain text: what it takes cannot be read;
- `require`, `process.env`, `import.meta.env` other than `DEV`, `PROD` and `SSR`;
- a cast to `Caller`;
- `#/kit/testing` or `vitest` in a file that is not a test.

> src/custom/actions/plan.ts:3 uses #/db. Custom code reads and changes records through #/generated/use/order.server, which keeps the access rules.

**Where it lives.** The list is data in the adapter (`surface.ts`), since it names the stack's modules; the generator writes it into the app's `README.md` for whoever writes there. The parser and the check are in the CLI. The app gets no lint tool, no new package and no test about Smithable: an exported app has nothing in it that refers to the check.

**Where it runs:**

| | When | A refusal |
|---|---|---|
| **Smith** (`smithable code`, Ask, Studio) | on the coder's copy, before anything reaches the project | goes back to the coder once, with the lines above; the second time nothing is applied and the person is told why |
| **MCP** | in the result of `smithable_verify`, and in every operation's result while a file is outside | a failed check, `surface`, beside `typecheck`; the agent's file stays, as a failed type check leaves it today |
| **CLI** | `smithable verify`, `smithable validate` | the same check; `validate` reports it as a warning |
| **Studio** | the change's line and the release review | in words, with the file |

The instructions of the coder and of the MCP server carry the list instead of today's one sentence (B) or none (D), so the check is the second thing that stops a mistake and not the first.

**Nothing new from outside.** An app made before this has files that are outside already. The check does not fail them: it lists them. What is refused is a *change by Smith* that leaves a file with an import from outside that it did not have before. A file is never made worse, and an app that has never been checked does not turn red with an update.

**What it is not.** It is not a sandbox. Code that wants to get round it can, and what keeps an app apart from others is the host's own isolation. It keeps honest code on interfaces that are tested, and says when code is not. The words in Studio and in the docs say no more than that.

## 5. An owner's own code

The owner of a local project may go outside. It is said per file, in the file that says how the app is built:

```yaml
# smithable.context.yml
ownCode: [src/custom/actions/merge-customers.ts]   # not held to the approved surface
```

- `freeFile <path>` adds one and `holdFile <path>` takes it out. Both are ordinary changes: one commit, one undo. Neither is offered to a model or an MCP client, in the way of `confirmRule`, and a change by Smith that touches the key is refused.
- The consequence is said before it is done: "This file may use the database directly. Its access rules are then yours to keep, and an update of Smithable may break it."
- `verify` names the files each time: "1 file is outside the approved surface by your choice." It is a passed check with a note, never a silent one.
- Smith does not write in such a file unless the person names it, and says first that its access rules are not checked.
- An agent on the owner's own machine can edit any file, this one too. Then it is in the diff and in what `verify` says. That is as far as it goes on a machine that is the owner's.
- A host may refuse free files when an app is published. The check takes that as an option; the engine's default is to allow them.

**The five questions of ARCHITECTURE §2.4,** since `ownCode` is a new key. *Common:* any app with code of its own may need it. *Deterministic:* a list of paths. *Less ambiguity:* without it, a file outside the surface is either a mistake or a choice, and nobody can tell which. *Neutral:* it names no technology, and stands in the one file that may. *Better than free text:* `guidance` is read by a model and cannot be checked. A comment at the top of the file was the other way: it needs no key, but the coder that writes the file could write it too.

## 6. How it stays the same

- **Each entry has a test that names it.** A test in the adapter goes through `surface.ts`: the module exists in every example app that should have it, exports the name, and is covered by the test the entry names. Its written signatures are kept as a snapshot, so a changed argument fails until someone has decided on it.
- **Adding is free.** A name is added with its test and a line in the CHANGELOG. Smith asking for something that is missing is worth a task: it is how the list grows.
- **Taking away takes two releases of the stack profile.** The old name stays, marked `@deprecated` with what replaces it, until the profile after next. The check says it as a warning first. `smithable upgrade` lists the files that use one, as it lists those that no longer type-check.
- **The rest of `kit/` and `generated/` is ours to change** in any release, as it is today. The difference is that this is now written down, and that code on the surface does not notice.
- An app that is detached keeps the use modules as ordinary files.

## 7. The slices

Each is one pull request with its tests; a slice that changes what ARCHITECTURE §6.4 says changes it there.

1. **The use modules and the caller:** the filter by field names, the marked `Caller`, `caller()` for tests, the kiosk example on them. *Done when* every example app type-checks, a made-up caller does not, and the access tests pass through a use module for every role.
2. **`together`, and the daily job's caller:** the transaction parts taken out of the data functions, `claim` on it, the restaurant and crm examples and the site's page. *Done when* a failing third step leaves no record, no hook run, no mail and no line in Activity. On the sensitive list: it touches access and what is sent.
3. **The list and the check:** `surface.ts` with its own test, the check in the coder's path and in `verify`, the instructions of the coder and of MCP. *Done when* the draft of a scripted coder that imports `#/db` is refused with the right line, the second round is made, nothing is applied after it, and all examples pass.
4. **An owner's own files:** `ownCode`, its two operations, the words in `verify`, Studio and the release review. *Done when* a model and an MCP client cannot reach either operation, and undo takes a freed file back.

Slices 1 and 3 can be made side by side; the check goes on for Smith only when 2 is in, since code that needs a transaction has nowhere to go before that.

## 8. Not in it

- Components ready to use, built on this surface. They are a later step and need it first.
- Limits on what a page may load in the browser: that is the app's content policy.
- Custom sign-in (`src/custom/auth.ts`) and project plugins, which have their own contracts.
- A check of what the code *means*. A rule it should follow has a test, as today (ARCHITECTURE §9.1).
