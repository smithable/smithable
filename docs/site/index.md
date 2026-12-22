# Smithable documentation

*Soft to change. Hard as steel.*

Smithable is the app builder that doesn't charge you for its own mistakes. Describe the app you want to **Smith**, its assistant, in your own words or by voice, or give it a website to start from, and a working app with sample records comes back. Tell Smith what to change: he says the change in plain words and makes it when you confirm. In the finished app, **[Ask](ask.md)** answers the people who use it about their records, and does only what their role allows; and an app can offer its records to AI assistants such as Claude Code through **[MCP](assistants.md)**, with a key whose role decides what the assistant may do.

Routine changes use no AI model and cost nothing: adding a phone number to customers takes a second or two. Smithable keeps the app as a compact, technology-neutral specification, `smithable.yml`, and changes it with operations, not by an AI rewriting code. A change is checked before it applies, so it can't break what already works, and a change that fails is rolled back, database included.

The code is ordinary and yours: a normal TanStack Start app with React, Tailwind, shadcn/ui, Drizzle and SQLite, generated from the spec. It has no dependency on Smithable at build time or run time, and a developer can take it over at any time.

- **[Getting started](start.md)**: in the browser [on smithable.ai](start-hosted.md), with nothing to install, within the beta's [limits](limits.md), or [on your own machine](start-local.md) with the command line and Studio, the visual editor.
- **[Starters](starters.md)**: the fifteen apps to begin from, with pictures: a CRM, a booking site, invoicing, a marketplace, records, a status page, tasks and notes an AI assistant keeps, a support desk fed by mail, a food truck with ordering, upcoming stops and catering enquiries, a barbershop booked by its barbers' time, a builder's past projects that visitors ask an estimate from, a painter's jobs shown by surface, a restaurant with seasonal menus, a small business's own site with a contact form, and a product's page that explains a release-planning tool through one public sample.
- **[Why Smithable](why.md)**: what is different about changes, cost, ownership, security and where things run, with the measurements.
- **[Questions and answers](why.md#questions-and-answers)**, at the end of Why Smithable: how it compares, what it can build today, hosting, data, contributing.
- **How-tos:**
  - [Change an app without writing code](change.md): four changes and an undo through operations on the status starter.
  - [Ask your app a question](ask.md): the line under each answer that says what was looked up, and a word Ask could read two ways, explained, on the status starter.
  - [Buttons that change a record](actions.md): standard actions, from setting a field to copying a record with its lines.
  - [Let other programs use your app](api.md): keys, the API's calls and its refusals, on the status starter.
  - [Use your app from an AI assistant](assistants.md): a key for an assistant, Claude Code connected to the app, and what it may and may not do, on the api and booking starters.
  - [Book a person's time](appointments.md): a barber's hours and days off, appointments that never overlap, on the barbers starter.
  - [An app in another language](language.md): Swedish for the booking starter, and what stays English on purpose.
  - [Make a theme](theme.md): a theme of your own as a file, checked for readable colors, and in the [theme lab](https://docs.smithable.ai/theme-lab/index.html) beside a real app.
  - [Your own code](code.md): custom actions and their tests, hooks, custom pages and sections, incoming calls and plugins, for what the spec cannot say.
  - [Where the pictures come from](pictures.md): the image library, pictures made with an AI and real photographs, each with its source.
  - [Mail and calls out](outgoing.md) and [in](incoming.md): an app that mails people and calls other systems when something happens, and turns mail and calls into records.
  - [Integrations](integrations.md): the four ways an app works with other services, and recipes for one service at a time.
  - [Bring records in from a spreadsheet](import.md): a list page's Import, and taking an import back.
  - [Sign in with Google](google-sign-in.md): offering Google beside the default sign-in, a code sent by email.
  - [Run an app on your own machine](self-host.md): deploying, backing up, restoring and updating.
  - [Leaving, tried out](leave.md): a downloaded app run with Docker, changed and tested without Smithable.
- **[The spec reference](../spec/v0.1.md)**: everything `smithable.yml` and its companion files can say, with examples.
- **[AI setup](../ai.md)**: the models behind `smithable ask` and drafting an app from a sentence, local first.
- **[JSON Schema](https://docs.smithable.ai/schema/smithable-0.1.json)** for `smithable.yml`, for autocomplete and checking in your editor, and one for each companion file: [auth](https://docs.smithable.ai/schema/smithable-auth-0.1.json), [ux](https://docs.smithable.ai/schema/smithable-ux-0.1.json), [content](https://docs.smithable.ai/schema/smithable-content-0.1.json), [context](https://docs.smithable.ai/schema/smithable-context-0.1.json), [kept](https://docs.smithable.ai/schema/smithable-kept-0.1.json).

The source is on [GitHub](https://github.com/smithable/smithable), under the Apache-2.0 licence.
