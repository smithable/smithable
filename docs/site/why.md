# Why Smithable

You tell Smith, Smithable's assistant, what app you want, in your own words or by voice, or give it a website to start from, and you get a working app. You keep changing it the same way. The people who use the finished app ask it about their records in their own words, and AI assistants can work with it through MCP. Routine changes use no model and cost nothing, because the app is described in a short file and changed by operations that are checked before they apply and can be undone. And what you get is ordinary code that is yours. Who builds it: [About Smithable](https://smithable.ai/about).

## Smith, Ask and assistants

- **Smith** is the assistant in Studio. He presents a new app in a few sentences, asks about what a draft had to assume, shows the change you ask for in plain words and makes it when you confirm; you can talk to him instead of typing. Everyday requests are read by rules, with no model; the rest goes to a model ([getting started](start-hosted.md#change-it-in-the-browser), [on your own machine](start-local.md#a-first-app)).
- **Ask** is the panel in the finished app where the people who use it ask about its records and have changes made, in their own words, as themselves: it may do only what their role may. Questions worded the usual way are read by rules in the app, at no cost ([Ask your app a question](ask.md)).
- **MCP:** an app can offer its records to AI assistants such as Claude Code as tools at `/mcp`. An assistant gets a key with a role, and may do what that role may, no more ([Use your app from an AI assistant](assistants.md)).

## A supported change is protected

Adding a field, a page, a role or a rule is an operation, not a conversation with a model. Each one is protected in the same ways:

- **Validated.** The change is checked against the whole spec before anything is written. If it does not fit, nothing is applied, and the error says why.
- **Regenerated the same way.** The same spec always gives exactly the same code, so nothing drifts or is left half-updated.
- **Migrated with the records kept.** The database is migrated so existing records survive. A change that would lose data, such as removing a field, says what it loses and asks first.
- **Checked, and it says what was not.** Each change counts the values of every stored column it touches, before and after; one lost that the change did not set out to remove rolls it back. Every app carries generated tests, but a change does not run them, nor the type check, unless you ask: `--verify tests` on the change, or `smithable verify --depth tests` (**Test it** in Studio) on the version you have ([what was checked](change.md#6-what-was-checked)).
- **Reversible, within limits.** `smithable undo` takes the last change back, the development database included, and can be run again to go further back. That undo is for building. A live app's records come back from its backups (`smithable restore`), not from undo.

Your own code is a boundary. Code in `src/custom/` is never overwritten, and when a change leaves it with a type that no longer fits, the type check says so when it is run; a change of behaviour under the same types it does not see. Smithable leaves your code as it is. These protections cover the changes Smithable supports. What you write yourself is yours to keep working, with the type check, and the tests you write for it, to tell you when you run them that it no longer fits.

## Most changes cost nothing

Routine work never calls a model. In the [M7 benchmark](https://github.com/smithable/smithable/blob/main/docs/benchmarks/m7-report.md), Smithable's operations did six of seven everyday tasks on a CRM in eleven seconds for zero tokens (the seventh, a search, has no operation yet). A coding agent did all seven for $3.15 and 3.6 million tokens. With Smithable's operations offered to the agent as tools, its cost fell to between a third and a seventh on the tasks an operation covers. None of the setups broke a task that had worked before. The agent edited the code directly, so the spec no longer matched its app: its app still worked, but the next change made from the spec cannot see those edits. M7 is one small app, one run per setup.

When a request does need interpretation, the cheapest capable model gets a small slice of the spec and answers with operations, never with code. In [M12](https://github.com/smithable/smithable/blob/main/docs/benchmarks/m12-report.md), a small hosted open model made the same seven everyday changes for about €0.002 in all, seven of seven in its latest runs; a 7-billion-parameter model on a laptop's CPU did six, offline. A model varies from run to run, and earlier runs did fewer while the instructions were being fixed. Building a first version from a description is a different task, measured on its own: [M12's first builds](https://github.com/smithable/smithable/blob/main/docs/benchmarks/m12-model-comparison.md). Every change shows what handled it and what it cost.

## The app is yours

A generated app is a normal TanStack Start application with React, Tailwind, shadcn/ui, Drizzle and SQLite, written the way a developer who knows that stack would write it. It has no dependency on Smithable at build time or run time: no SDK, no runtime, no license key. It ships as a container with a `/data` volume, carries its own tests, and runs anywhere a container runs.

When you want to continue without Smithable, `smithable detach` removes what only Smithable used, as changes to review and commit as one, and leaves an ordinary project behind. The app kit copied into every app is licensed under 0BSD, so a generated app owes nothing to this repository.

## Access rules are code, not hope

Who may read, create, change or delete each kind of record is declared in `smithable.auth.yml`, enforced by the generated server functions, and covered by generated tests. A rule that is not implemented is shown as not implemented, never assumed. Every write is validated against a schema derived from the spec. Production builds send security headers and a Content Security Policy with a per-request nonce, run as a non-root user on a distroless image with pinned dependencies, and `smithable security` runs a dependency audit, a secrets scan, static analysis and a container scan whose findings are reported, never suppressed.

## Runs where you want it

Everything in the open-source product runs on your own machine, with no account: the engine, the CLI, Studio and the MCP server (tools for AI agents such as Claude Code). A local model through Ollama keeps a request from ever leaving your network. The hosted service is built on the open-source product, never the other way round, and where an app's data and model calls may go is a setting (the AI policy on your machine, the account's region on the hosted service), not a plan.

## Designed, not improvised

Looks come from the [built-in themes](theme.md) in light and dark, a brand color the palette is derived from with readable contrast, and a library of page patterns: lists, records, forms, dashboards, calendars, articles, calculators, landing pages. Presentation lives in `smithable.ux.yml`, apart from what the app does, so a change of look never touches a rule.

## What it is not

Smithable is not a prompt-to-code tool that edits arbitrary code, not a programming language in YAML, and not a way to import an existing project. It supports one stack, done well. When the spec cannot say something, the answer is a small piece of ordinary code in `src/custom/`, which Smithable never overwrites.

## Questions and answers

Checked against the code on 2026-12-10. Where something is not built yet, this part says so.

### How is this different from Lovable, Bolt, v0 or Replit?

Those tools have a model write and rewrite the application's code from your prompts. Smithable keeps a short description of the application, `smithable.yml`, and generates the code from it. Routine changes are operations that need no model, are checked, migrate the records and can be undone; a model comes in where you ask for what rules cannot do, such as turning a request in your own words into operations, which it proposes and you confirm, or drafting a new app from a description or a web page (`smithable new --describe` or `--from`). The result is an ordinary application a developer can read, and changes that are cheap, checked and can be undone. The reasoning and the measurements are on [Why Smithable](why.md).

### Does my app depend on Smithable?

No. A generated app has no Smithable package at build time or run time; a test in this repository fails if one appears. It is a TanStack Start app with React, Tailwind, shadcn/ui, Drizzle and SQLite. `smithable detach` turns the project into an ordinary one when you want to stop using Smithable, and the app kit copied into it is licensed under 0BSD.

### Do I need an AI model?

No. Everything in [Getting started on your own machine](start-local.md) works without one: starters, Studio, every operation, deploy, backup. Smith reads everyday requests by rules, for free, and Ask in an app answers questions worded the usual way without one. A model adds the rest:

- Smith's requests that no rule reads, and `smithable ask "<request>"`, which turn your words into operations;
- Ask's answers to the questions its rules do not read, with the model the app's host gives it;
- `smithable code` and `smithable teach`, which write your own code in `src/custom/` and a section of your own;
- `smithable translate <language>`, a first draft of an app's texts in another of its languages;
- `smithable new --describe`, which drafts an app from a sentence, and `smithable new --from <url>`, which drafts one from a web page.

You can run a local model with Ollama, a hosted model with your own key, or none. See [AI setup](../ai.md).

### What does it cost to run?

The software is free and open source under Apache-2.0. Operations cost nothing. A model call costs what your provider charges: in the benchmarks, seven everyday changes to a CRM with a small hosted model cost about €0.002 in all, and a local model costs nothing but time. Those are one small app's measurements, and a model's results vary from run to run; a first build from a description is measured apart ([Why Smithable](why.md#most-changes-cost-nothing)). Every change in Studio and the CLI shows what handled it and what it cost.

### Can I host it myself?

Yes. `smithable deploy --target docker` runs the release checks and builds a container that keeps its data in a `/data` volume; `--target compose` writes a `compose.yaml`, and `--target ssh://user@host` deploys to a remote Docker host. `smithable backup` copies the database and the uploaded files to a folder or an S3-compatible bucket, and `smithable restore` brings them back, to a point in time when continuous backup is on.

### Is there a hosted version?

<!-- asked as: what does it cost, price, pay, hosting cost -->

Yes, and what you build stays yours: a private beta at [smithable.ai](https://smithable.ai), by invitation, with a free two-hour sandbox that needs no sign-up; [ask for an invite](https://smithable.ai/invite-request) if you want to keep what you build. Invited testers keep their apps, publish them on their own domain, and can download everything (code, history and data) or hand an app to a developer or another account at any time. Pricing and plans are not set; the beta is free.

### Where does my data live?

On your machine, when you run Smithable yourself. On the hosted service, it is stored in Sweden (AWS Stockholm), with backups in the same region. Model calls go to the models the service lists as its [sub-processors](https://smithable.ai/legal/sub-processors). An account is global unless its owner makes it an EU account (**Region** on the account page, [getting started](start-hosted.md)); every app is hosted in Sweden either way, and an EU app's AI requests stay in the EU unless its level is Relaxed, while a Relaxed or a global app's may go to the USA ([the levels](../ai.md#the-apps-assistant-ask)). The hosted service's privacy notice and terms are drafts until the public beta; they will say what is kept and for how long.

### What can it build today?

Business applications with records, relations, formulas, status workflows, roles and access rules, custom actions, dashboards with numbers and charts, calendars, bookings with capacity, one person's time and appointments that never overlap ([appointments](appointments.md)), orders, payments on the provider's own page (Stripe or Mollie), articles with pictures and Markdown, calculators, landing pages, invitations and user management; and marketplaces, with several pictures per record, filters and sorting on lists, favorites, "my" pages that show only your own records, and contacting a record's owner. Records come in from a spreadsheet, and an import can be taken back for a day ([import](import.md)); deleted records can wait in a trash; timers do things at a time ([timers](timers.md)); an app can be in other languages ([languages](language.md)); and a drafted app gets its pictures from the [image library](pictures.md). Fifteen [starters](starters.md) show the range, among them a CRM, a booking site, an invoicing app, a marketplace (Torget), a plain records app, a status page, an app for programs and assistants, a support desk fed by mail, a food truck's orders, a barbershop's appointments, a small business's own site and a product's page. An app mails people, sends browser push notifications and calls other systems when something happens ([mail and calls out](outgoing.md)), and takes mail and calls in ([mail and calls in](incoming.md)).

### Will search engines find my public pages?

Yes, but only your public pages. A public app also gets a privacy page written from itself (`legal: privacy`): who runs it, what it stores and why, cookies, mail, logs, your rights, in the app's language and kept true as the app changes; you fill in who you are. Every app answers `/robots.txt` from the `public` block of `smithable.auth.yml`: the public pages and their pictures are allowed, everything behind sign-in is refused, and with no public pages, everything is. With public pages the app also serves `/sitemap.xml`, listing them and a public blog's published posts with their dates, and robots.txt names it. Each page's tab says its name and the app's; a `description` under the page in `smithable.content.yml` is what a search engine shows under the link. Article pages carry Open Graph tags for links shared elsewhere.

### What happens when the spec cannot say what I need?

You write ordinary code in `src/custom/`, which Smithable never overwrites: a custom action's implementation, a page with its own component, a section, a stylesheet. The generated data functions apply the access rules for you. `smithable teach` lets a project add a construct of its own, and a construct that many projects need becomes part of the spec through a design note and the five questions in [ARCHITECTURE §2.4](../ARCHITECTURE.md#24-growing-the-dsl).

### Is it production-ready?

It is a beta. The engine is tested on every change against every example: generated, type-checked, built, served and regenerated, and Studio driven in a real browser. Until 1.0, only the latest release is supported, the spec is version 0.1 and may change with a migration path ([CHANGELOG.md](../../CHANGELOG.md) names every breaking change and the contract it breaks), and releases are on npm since 0.1.0. Treat it the way you would treat any 0.x tool: good for real internal tools and small sites, with your own backups.

### Why YAML, and why one stack?

YAML because non-developers can read it and a model can write it reliably, and because a spec with positions, comments and a JSON Schema fits editors as they are. One stack because an ordinary, idiomatic application for one stack is worth more than a mediocre one for five; a second adapter comes when the first is proven, and the spec is kept neutral so that it can.

### How do I contribute or report a problem?

Issues and pull requests on [GitHub](https://github.com/smithable/smithable); [CONTRIBUTING.md](../../.github/CONTRIBUTING.md) says what to read first and how changes are checked. Vulnerabilities go to security@smithable.ai, as [SECURITY.md](../../.github/SECURITY.md) explains, not to a public issue.
