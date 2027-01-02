# Smithable's AI: setting up models

`smithable ask "<request>"` (and Smith, the assistant in Studio) turns a request in your own words into Smithable operations. The model only proposes; you see the change in plain language and it is applied when you confirm. Nothing it does bypasses the operation pipeline: each change is checked, migrated, committed, and can be undone like any other.

When only a part of a request can be done, the answer is a plan and nothing is changed: what can be done, what cannot and why, and, where custom code could do it, what would be written, where, and what may still not work. A part one model names is not dropped because a stronger model says nothing of it: it is settled only by a step of that model's own answer. Do the part you can (`--part` on the command line) turns the possible part into an ordinary change, shown and confirmed as any other; `--yes` alone never takes a half for the whole. Where a coder is set up ([custom code](#custom-code)), Build the rest (`--build`) has it write what no operation does. A request the models only failed at ends as failed, never as impossible, and names no custom code. Studio shows Report this beside a plan and beside a failure. It opens the feedback panel, and nothing is sent before you press the button there. With nothing ticked the report holds the version, how far Smith got and the names of Smithable's own operations; what you asked, the plan, the app's description and the error each have a box of their own, off at first.

`smithable new <dir> --describe "a booking site for a yoga studio"` starts a project from a sentence. A starter's own description (the text the start page shows for it), or a small edit of one, needs no model: it is read as the starter with a few operations, and the command says so. First the smallest model the policy allows may ask up to three questions (who uses it, what visitors see, what the records hold) and picks the starter to adapt; `--answers "a; b; c"` answers them in order without asking, and `--yes` asks nothing. Either way the model still picks the starter when `--starter` is not given (skipping the questions is not skipping the choice; without a model the starter is the one whose spec shares the most words with the description). The description may be in any language: the questions are asked in it (for `--from`, whose description is the page's text rather than the person's words, in English, the beta's language; when the site is in another language, a fourth question asks which one the app's texts are in, and unanswered they follow the site), and the draft writes the app's name, its landing texts and the labels of its models, fields, choices, actions and pages in that one language, while the names in the spec stay English identifiers. A draft that leaves one of those texts showing its English name goes back to the model with the list, and the plain-language summary quotes the app's texts as they are (a field “Rubrik”, required) rather than bending them by English rules. The words the generated app brings itself (Save, Search, the sign-in page) are English. `smithable clarify "<description>" --json` gives only that step's result, `{ "starter": …, "questions": [{ "question", "options" }] }`, for a program that asks the questions its own way (the hosted service does); a missing or failing model means no questions, never an error. Then the strongest model the policy allows drafts the app as a batch of operations from an empty app that has the starter's access default, with the starter's spec and its roles and access as the example of shape to reuse (its name and sample texts are never taken over), each operation checked as it is applied (docs/design/first-build.md; `SMITHABLE_DRAFT=files` drafts whole spec files adapted from the starter instead). A draft with shared access that anyone could sign up to is made invite-only, with a team page to invite from (the summary says so; `setSignUp anyone` opens it again). What people come to look at before they join (a tool library's tools, a menu, the classes to book) is drafted as public, and records about people never are. A public landing page's button or shortcut to a list of records visitors may read anyway opens that list to them too. A hero's shortcut to a page that stays closed is taken off (its button may still lead to signing in). A draft that is valid but that a visitor would find broken or too open (a public page whose records they may not read, a contact form they cannot send, a person's details open to anyone) goes back to the model with the validator's warnings, once for each new one; what you get is the best the draft has been, a flaw that exposes someone weighing far more than one that only looks broken, and the summary still shows any warning that is left. So does a draft without something its description or its own words promise (contact details, a form for visitors, photos, a page): found by rule, sent back once, and named with the assumptions when it is still missing (docs/design/first-build.md §2.11). A contact detail the description does not give is asked for, never made up. A field that looks like a payment card's number or a password is taken out of a draft by Smithable itself, whatever the description said: no app should store one. A landing page's sections get their items (a features section's points, a FAQ's questions and answers, testimonials) with `setItems`; from a page, the page's own items are the material, rewritten rather than copied. A footer is always the last section: one a draft placed earlier is moved last. From a page, the app is named after the site (the logo's alt text, the header's link home, `og:site_name`, else the shortest part of the page's title), never the title's sentence. The draft is validated like a hand-written spec, summarised in plain language, and used after you confirm. Then the cheapest allowed model drafts a few sample records for each model in one more small request (in the app's language, each unique value once), written as `samples/<Model>.yml`; a model it leaves out, or whose records do not fit, gets generated rows, and the command says once for how many. The starter's own sample records and their pictures are never used there: they are of another business. Only the starter itself, also when no model is set up, keeps its records. `--no-sample-data` starts with no records at all; `SMITHABLE_NO_SAMPLES=1` skips the request and leaves generated rows. Without a model, start from a starter with `--starter` (crm, booking, invoicing, or records for "things and what we know about them").

Models are configured with environment variables, so keys never end up in a project.

An app drafted from a description also gets pictures: the landing page's hero, a mark beside its name (the content file's `logo`, see [the spec reference](spec/v0.1.md)) and a few sample pictures for each model's records, chosen by subject from the Smithable image library (pictures made with an AI for Smithable and CC0 photographs from Wikimedia Commons, served from docs.smithable.ai; the index is fetched once a day and cached under `~/.cache/smithable/images/`). For the hero and the mark, what the description and the app's name say counts most, the names of models and fields little; a model's sample pictures follow its own subject (its name, labels and description: a Dish gets dishes), then the app's, and a model nothing in the library fits gets none rather than an off-topic one (its records name their pictures in their sample file; generated rows share the numbered ones, which must fit each model that has them); among heroes that fit equally well the description and the name choose, so two apps of a kind do not look alike while the same app always gets the same picture; with nothing fitting, none: the landing page shows its text alone on the theme's field, since one picture standing in for every such app shows a subject that is not the app's. An app made from a website (`new --from`) that needs a library hero is held to more: its hero is a picture whose own tags say the site's subject, shown as a concept image, or else the same plain hero, with no placeholder. The mark is chosen the same way among the library's marks (never a starter's monogram, which is that starter's own letter), with a tie-break of its own, and when none fits, none: the app's name and tile are its identity. `SMITHABLE_IMAGE_LIBRARY` gives the library's address when it is served elsewhere (a hosted workspace has no internet, so the service serves it). Each is marked as the library says: `generated: true` for one an AI made, so the app labels the ones that could pass for photographs as made by an AI (by default on the ones that look real and not on drawn ones, `smithable op setAiBadge on` or `off` decides for all; the EU's AI Act asks for it; the spec reference says where), and `generated: false` for a photograph, which has no badge. `public/images/pictures.json` says the same of each picture placed, for the sample records, and `public/images/CREDITS.md` lists each photograph's author, licence and page (CC0 asks for no credit, so no page of the app shows it). A picture the drafted texts name but the app does not have is left out rather than shown broken. Offline, or with `SMITHABLE_NO_PICTURES=1`, the app starts without them, and `smithable new --from <url> --with-pictures` uses the page's own pictures instead (with `--content full` they come by default, under the same question as the texts, unless `--no-pictures`). `smithable content` does all of this and stops before the build, leaving the draft in `.smithable/content/` (`draft.json`, `preview.html`: each pick with the tags it matched, the misses, the sample records); `new --from-draft` builds it, with the same files as `new`. From a page, the sample records are drafted too, from the page's description with its people replaced and the spec alone, never its texts, and get library pictures; that step leaves the hero and the mark alone (the hero is the site's own picture or the concept image above, and the mark is never a library one). `smithable read-page --url <address>` prints the same description `new --from` would draft from, fetching the page the same way, or fails when the page shows too little without JavaScript. For a page fetched elsewhere (the hosted service fetches it with its own guards, since a workspace has no internet), `smithable read-page page.html --url <address>` reads the saved page instead; the service then runs `clarify` and `new --describe` with it, and `--name` with the name the person typed, which wins over the draft's own.

A local `smithable new --from` import uses the headings on each page to order its sections. Sample imports use sample words and generated routes. A new enquiry form accepts submissions from visitors. Check its fields before publishing. The importer looks for a hero picture by trade when the site supplies no usable hero. It reports a failed lookup.

For responsive photos the CLI uses FFmpeg with WebP support on the command path. It writes up to three sizes (480, 960 and 1600 pixels on the long side), each at most 512 KiB. If it cannot resize a photo it reports that and keeps the original, even if it exceeds 512 KiB. Logos and icons keep their original files.

After a build from a site, the local `new --from` measures the site and the app it made (docs/design/from-website-looks.md §5): the structure of every page it read (each block's kind and where its buttons lead, never its words) and of the app's landing pages, with each site page matched to the app page made from it or to none; and, where Playwright is installed, the look of the home and up to two matched pages in light and dark and on a phone, with the type of each role, how each block looks and the space between blocks, read as `theme --from` reads (a visitor, robots.txt obeyed), and the same pages of the app on its own dev server. The sheet goes to `~/.cache/smithable/look-sheets/` (`XDG_CACHE_HOME`), outside the project, since it holds the site's figures. The site's look is read once the app's packages (its Playwright) are installed, and its home page decides the whole app's theme by rule, with no model: the brand colour (the page's `theme-color`, else the logo's colour, the most used button's, the most used strong colour; a grey site keeps the draft's), the headings' colour for text, both made readable where they are not, a dark mode derived where the site has none, the nearest hosted fonts or ones of the same class, and the nearest named heading scale. The space between its blocks gives the landing sections one rhythm, and a table from what is measured of a block (its kind, dark or light, a picture behind the text, its cards' edge) gives the home's section of that kind a named look; a block not in the table changes nothing. After the build each check (a title with a button on the home's first screen, texts hard to read, sizes per heading level, size of the running text, space between lines and between sections, dark mode, the heaviest picture, and on a phone sideways scrolling, a menu that does not fit, what is too small to tap and the size of the running text, the site's pages with none in the app) is marked already passed, improved, regressed or still failing from the two measurements, and kept as figures and sentences in the project's `data/.smithable/from-website.json` (not in Git). The command's last lines, and Smith's first message when Studio is first opened, list what got better with its figures (only the checks marked improved, at most five a part, the rest under "All improvements" in Studio) and, apart, what the app can do; when nothing got better there is no list. Without a browser the site's font pair is kept as before, and one line says the look was not measured. The hosted service does not measure.

In Studio, No code › Content shows the proposal: each picture the library placed, where it sits and the tags it was picked for, the slots with no good match, and each model with sample records. A project whose draft is not yet built opens there. "Another picture" steps the slot to the next picture that fits, with no model call (`pictures.json` keeps the step as `seed`, so a slot never reloaded stays as it was); "New records" asks the configured model for three new records of that one model, under the AI policy and its paused-building refusal, from the app's description and spec only, and shows the usage line; the records keep the model's pictures. Each reload is one change, made under the project's change lock on the history it read, and undo takes it back whole.

## A local model (tier 1)

Any OpenAI-compatible server on your machine works. With [Ollama](https://ollama.com):

```bash
ollama pull qwen2.5:7b
export SMITHABLE_LOCAL_MODEL=qwen2.5:7b
# export SMITHABLE_LOCAL_URL=http://localhost:11434/v1   # the default
# export SMITHABLE_LOCAL_LOCATION=local  # or eu, elsewhere; needed when the address is neither this machine nor a private network
```

Measured on a laptop without a GPU (WSL, 8 cores, 16 GB): `qwen2.5:7b` answers a request in one to two minutes and did 6 of the 7 benchmark tasks ([report](benchmarks/m12-report.md)), with nothing leaving the machine. With a GPU, or a smaller model such as `qwen2.5:3b`, it is much faster. To make sure no other model is used, set `SMITHABLE_AI_POLICY=local-only`.

A local model's answer is streamed, so a slow one is not cut off while it still writes: `smithable new --describe` says its progress every half minute, and a model that sends nothing for five minutes, or is still answering after half an hour, is stopped with a message that names it. When only a local model was asked, the failure also says how to let a hosted model take over, or that the AI policy allows none.

## The Smithable model (tier 2)

An open model on an OpenAI-compatible endpoint, for example Mistral's in the EU:

```bash
export SMITHABLE_MODEL=mistral-small-latest
export SMITHABLE_MODEL_URL=https://api.eu.mistral.ai/v1
export SMITHABLE_MODEL_KEY=…
export SMITHABLE_MODEL_PRICE=0.1/0.3        # euros per million input/output tokens, for the change trace
export SMITHABLE_MODEL_LOCATION=eu          # or elsewhere, if the endpoint is not in the EU
```

`SMITHABLE_MODEL_LOCATION` is `eu` or `elsewhere`. Not set, or any other word, means unknown, and a model whose location is unknown is used only under `best-available` ([Policy](#policy)); otherwise the refusal names the setting. One address needs no word: `https://api.eu.mistral.ai`, Mistral's [regional endpoint](https://docs.mistral.ai/studio-api/regional-inference) for processing in the EU, at a somewhat higher price. For its global endpoint, `api.mistral.ai`, Mistral commits to no location, so that one is `elsewhere`.

On the hosted service, the model calls of one change carry the header `X-Smithable-Change`, so that a change that has begun can be finished when the credit runs out on the way; the service is asked once before the first call. Anywhere else no such header is sent and nothing is asked.

A gateway of your own may have a stronger model behind the same address: Smithable sends the header `X-Smithable-Repair: 1` when an answer could not be used. Say which model that is and where it runs, and a request the first model gives up on is asked there once more:

```bash
export SMITHABLE_MODEL_STRONGER=mistral-large-latest
export SMITHABLE_MODEL_STRONGER_LOCATION=eu   # or elsewhere
```

The AI policy is checked for that model by itself. Under any policy but `best-available`, a stronger model that is not named, or whose location is not said, is never asked: the header is not sent. An `allow:` list names that model too, beside the provider: `allow:smithable,mistral-large-latest`.

An app's first draft asks much more of a model than a change does. Another model behind the same address can make it:

```bash
export SMITHABLE_DESCRIBE_MODEL=mistral-medium-latest
export SMITHABLE_DESCRIBE_PRICE=1.5/7.5      # as SMITHABLE_MODEL_PRICE, for this model
```

Only the draft made from a description or a website goes to it. The questions before it, the example records and every later change stay with `SMITHABLE_MODEL`. `SMITHABLE_MODEL_LOCATION` speaks for the whole address, so for this model too: where the policy does not allow the address, neither model is asked.

Without `SMITHABLE_MODEL_PRICE`, a Mistral model Smithable knows (`mistral-small`, `mistral-medium`, `mistral-large`) is counted at Mistral's list price, in dollars; any other hosted model's cost is said as unknown, never as nothing. A local model costs nothing. The trace shows the tokens in and out and their cost.

For the benchmarks and tests, `SMITHABLE_LLM_CACHE=<folder>` keeps each answer by its request (the model, the instructions, the text and the answer's schema) and answers the same request again from the folder, for nothing. It is never on unless set. A kept answer is not asked again when the model behind a name such as `mistral-medium-latest` changes: empty the folder after a model update. The folder also keeps what was asked (`requests/`, the long instructions once in `parts/`). `SMITHABLE_LLM_REPLAY=1` answers only from the folder and asks no model; `SMITHABLE_LLM_REPLAY=loose` also answers a request whose instructions changed since by the answer kept for the same model and text, which tests what runs after the model but never the model itself.

## When a model is slow, busy or declines

The same holds for every model asked over the network: Smithable's, Claude through Anthropic's API and Claude through Amazon Bedrock. A request is stopped after three minutes without a finished answer. A service that says it is busy (429 or 529; through Bedrock, a throttled or unavailable service) is asked again up to three times, and each try counts against a limit on model calls. When it asks for a wait of more than half a minute, the request ends at once and says until when the service is busy. A model that declines a request is said to have declined it, and what it used is counted. A local model may take half an hour, as long as it is never silent for five minutes.

## A frontier model through Claude Code (tier 3)

If you use [Claude Code](https://claude.com/claude-code), Smithable can use it as its frontier model, with your own subscription: no API key, and Smithable never reads its credentials.

```bash
export SMITHABLE_FRONTIER=claude-code
export SMITHABLE_FRONTIER_MODEL=sonnet     # optional; Claude Code's default otherwise
# With SMITHABLE_AI_POLICY=eu-only Claude is never used: it is not EU-hosted.
```

Smithable runs `claude -p` with no tools, no MCP servers and an empty working directory: it only answers, and cannot read or change the project. An answer that takes more than ten minutes is stopped. Its cost is reported in dollars.

## Claude through Amazon Bedrock (tier 3)

With the `aws` command signed in, Claude runs through Amazon Bedrock with no key in any file. An `eu.` inference profile keeps the request in the EU, so it counts as EU-hosted under `eu-only`:

```bash
export SMITHABLE_FRONTIER=bedrock
export SMITHABLE_FRONTIER_MODEL=eu.anthropic.claude-haiku-5-5   # the newest Haiku: fast and cheap
# export SMITHABLE_FRONTIER_MODEL=eu.anthropic.claude-sonnet-5-5  # stronger, about twenty times the price
# export SMITHABLE_BEDROCK_REGION=eu-north-1                      # or AWS_REGION; eu-north-1 if not set
```

The fixed instructions are cached between calls, and the cost is reported in dollars at Bedrock's EU price. A prompt over 100k tokens is never sent (Haiku 5.5 charges five times as much above it); none of Smithable's requests come near it.

## Claude through Anthropic's API (tier 3)

With an API key from Anthropic, Claude runs through Anthropic's own API. One model, or several cheapest first: a request the first cannot do, or whose answer fails Smithable's checks, goes to the next (a first build starts with the strongest):

```bash
export SMITHABLE_FRONTIER=anthropic
export SMITHABLE_FRONTIER_MODEL=claude-haiku-5-5,claude-sonnet-5-5   # or one of them
export ANTHROPIC_API_KEY=…
# With SMITHABLE_AI_POLICY=eu-only Claude is never used this way: use Bedrock's eu. profiles.
```

The answer's schema is sent as structured output where the API can hold it, the fixed instructions are cached, and the cost is reported in dollars at Anthropic's list price. How the models compare on Smithable's own tasks: [docs/benchmarks/claude-5-5.md](https://github.com/smithable/smithable/blob/main/docs/benchmarks/claude-5-5.md).

## Custom code

Some requests need code, not an operation: ranking customers by churn risk, a custom action's behaviour. A coder writes it, only in `src/custom/`:

```bash
export SMITHABLE_CODER=claude-code         # Claude Code, headless in the project
export SMITHABLE_CODER_MODEL=sonnet        # optional
export SMITHABLE_AI_POLICY=allow:claude-code,smithable  # Claude runs outside the EU: allow it
export SMITHABLE_MODEL_LOCATION=eu         # or elsewhere: a list, too, takes the Smithable model only when this is said
smithable code query:churnRisk "rank by days since the last order"
```

The coder is subject to the same AI policy as every model call: Claude Code counts as outside the EU, so a project with the `eu-only` policy refuses it. A coder of your own (`SMITHABLE_CODER_COMMAND`) says where it runs with `SMITHABLE_CODER_LOCATION=local` or `eu`; if not set, it counts as outside the EU too.

What the coder writes may use only what your app's `README.md` lists under "What your own code may use" ([code](site/code.md)): the functions that keep the access rules, never the database itself. Every file it changes is checked, all of it, before anything reaches your app. If it uses something else, it is told what and gets one more try; after that nothing is applied, and you are told why.

**Building the rest of a plan** is a yes of its own, in Studio and as `smithable ask "…" --build`. The plan says what it adds to the app beside the code (an action, a query and its tile, a page) and gives an estimate: the shortest and the longest of this app's earlier builds of the same kinds, never a model's guess. Fewer than three give no number, a coder that reports no cost leaves it unknown, and the time and cost it took are said when it is done. All of it is written in one copy and becomes one change, which one `smithable undo` takes back; when any of it fails, the app stays as it was.

`smithable ask` runs the coder by itself when its proposal adds a query. `smithable code hooks "email the customer when an order ships"` has it write a hook in `src/custom/hooks.ts`, what happens after a record is created, changed or deleted, or once a day; `ask` points there when a request describes such behaviour. The coder is asked to read only the project, edit only `src/custom/`, and run only the type check (Claude Code runs with `--permission-mode dontAsk` and path-scoped rules, and is stopped after half an hour). It never runs the tests: they execute the code it wrote, so Smithable runs them itself afterwards. Be clear about the boundary: the coder is a program running with your privileges, and those rules are its tool's settings, not a sandbox. What Smithable guarantees is what gets committed: every changed file, ignored file and Git hook is checked, and so are the installed packages, build output and dev database, before any test runs (except the caches the preview's dev server writes, and Smithable's own snapshots and token log). A change anywhere else undoes everything: Git's undo, the hooks put back, build output removed, packages installed again, and a changed dev database named so it can be restored. The type check runs in the coder's copy first: code that fails it there never reaches your app's folder, so an open preview does not show it. A project whose type check needs files outside the app's folder fails there. It runs once more in the app, where another file may have changed meanwhile. The tests run in the app only, because they run the code with your app's own settings and data; what fails there undoes everything. The result is one commit that `smithable undo` reverts. Measured: "Prioritise customers most likely to churn on the dashboard" became a query, a dashboard tile and tested code for $0.45 with Sonnet.

### Telling from your own code

Code in `src/custom/` can tell someone through the same outbox the spec's `outgoing` entries use, so it gets the signing, the retries for a day, Activity's line and "Send again" without writing them:

```ts
import { tell, tellMail } from "#/kit/tell.server";

await tell("crmFeed", { customer: id, merged: true }); // a target the spec's outgoing names (to: crmFeed)
await tellMail("admin", "Customers merged", `#${keep} kept, #${duplicate} merged into it.`); // a role, or an address
```

The target must be one the spec's `outgoing` section calls (`to: crmFeed`), so where the app may call stays the administrator's; its address and secret are the settings `OUTGOING_CRMFEED_URL` and `OUTGOING_CRMFEED_SECRET`. A target whose settings limit what it may be sent (`OUTGOING_CRMFEED_ONLY`, `_SINCE`; [Call another system](site/outgoing.md#limit-what-a-target-may-be-sent)) takes no call from code. A visitor's request (no one signed in) mails a role, never an address; a timer or a daily job may mail either. For a call that needs its answer at once, use `fetch`. A custom action can also be told about without code: `outgoing: { customersMerged: { when: mergeCustomers, to: crmFeed } }` calls the target after the action returns, with its input and output.

## A language's first draft

`smithable translate sv` (and **Draft them with the model** under Languages in Studio's No code > Content) gives the texts still empty in one of the app's other languages to the configured model, 40 texts at a time, and saves what comes back as one change: read them after, since a model's words are a first draft, and `smithable undo` takes them all back. A part that fails goes to the next model the policy allows; the parts that arrived are kept, and the command names the texts still empty and why (the answer was cut off, the model could not be reached, free building is paused). A text whose placeholders, like `{name}`, are not the source's is left empty. Run it again for those that are left. The policy (below) says which model may do it.

## The app's assistant (Ask)

A generated app's **Ask** panel answers questions about its records and makes the changes it is asked for, through the app's own tools and as the person asking: it may do only what their role may. Questions worded the usual way are read by rules in the app itself, with no model and at no cost. For the rest, the app uses the model its host gives it:

```bash
export ASSISTANT_URL=https://api.eu.mistral.ai/v1   # any OpenAI-compatible chat endpoint that can call tools; Mistral's EU one is what a hosted app at Strict or Normal may reach
export ASSISTANT_KEY=…
export ASSISTANT_MODEL=mistral-small-latest      # or claude-haiku-5-5, through a gateway that serves Claude
```

Without them, Ask answers by its rules alone and says when a question needs a model.

On smithable.ai, where a project's AI may run follows its region and, for an EU project, its level. Accounts and projects are **global** unless their owner chooses the EU (the account's page, "Region"); on smithable.eu every account is EU. A global project's Ask uses the best model for the job through Anthropic's own API: Claude Haiku 5.5 for a question, Claude Sonnet 5.5 when an answer's checks fail; Mistral Medium when the service's monthly allowance for Claude is used up. An EU project (every project on smithable.eu, and any project a global account marks EU) is hosted in Sweden, with its data and backups, like every project; its level sets where its AI requests go, set on the app's page under "Where your data and AI may go":

| Level | Ask's model | The app's connections |
|---|---|---|
| **Relaxed** | the global project's models, through Anthropic's API in the US | any service |
| **Normal** (an EU project starts here) | Claude Haiku 5.5 run in the EU where an EU endpoint serves it; Mistral Medium until then | services served from an endpoint in the EU |
| **Strict** | Mistral Small, moving to Mistral Medium when it gets stuck | only services run by EU companies; people sign in with an email code only (no Google or Facebook) |

Strict is about the AI and the services an app uses: it does not make every company behind the service an EU company (the hosting, on AWS, or the mail delivery). At Relaxed, and for a global project, a request to Claude goes through Anthropic's own API and may be processed in the USA, with the question and the records it needs. Projects made before the regions existed are global.

Measured on 134 questions and changes across six starters ([bench-ask](benchmarks/bench-ask-seven-tools.md), [cascade](benchmarks/bench-ask-cascade.md)), with each answer checked against the records:

| Model | Right | Cost per question | Time |
|---|---|---|---|
| Claude Haiku 4.5 | 131 / 134 (98 %) | $0.0061 | 5.9 s |
| Mistral Small | 119 / 134 (89 %) | $0.0006 | 2.9 s |
| Mistral Small, moving to Haiku when stuck (measured before Strict moved to Medium) | 120 / 134 (90 %) | $0.0010 | 3.8 s |
| Claude Sonnet 4.6 | 134 / 134 (100 %) | $0.0179 | 6.3 s |

Almost every wrong answer was stated as fact rather than as doubt, so a cheaper model's misses are not easy to spot: that is why Normal uses Haiku.

## Teaching Smithable a section

For a section of `smithable.yml` Smithable does not know, `smithable teach <section>` has the coder write a project plugin once (see the [spec reference](spec/v0.1.md)). The coder may write only in `smithable/plugins/<section>/`, read only the project, and run only the type check (validating the plugin would run its code). Smithable then declares the plugin, validates it by regenerating, type-checks and tests, or undoes everything. Measured: a `newsletter:` section was taught with Sonnet for about $0.60; regenerating afterwards used no AI.

## Policy

The host sets `SMITHABLE_AI_POLICY`. The project can narrow the choice for building the app with `ai.policy` in `smithable.context.yml`. Both settings must allow a model, including a coder or a stronger model used for a repair. With no file setting, the host decides. A setting that cannot be read allows no model: Studio still opens the project and says so in Smith's notice, and what would ask a model is refused with the same sentence. A staged replacement uses the current project’s policy. On the hosted service the project level supplies the host setting and the gateway also checks that level.

The file can request `best-available`, `eu-only`, `local-only` or `custom`. For `custom`, `ai.allow` names providers. The host can restrict those providers by location or by its own list. If the file omits `ai.allow`, Smithable uses the host’s list or, without one, local models only. Studio disables speech for a named list or a local-only policy. The assistant inside a built app has its own host settings.

The host settings are

| Policy | Allowed |
|---|---|
| `best-available` (default) | Any configured model, the cheapest capable one first |
| `eu-only` | Local models and EU-hosted ones, each known to be so |
| `local-only` | Only models on this machine or a private network |
| `allow:local,smithable` | Only the named providers, wherever they run, once their location is said |

Where a model runs is what its location setting says (`SMITHABLE_MODEL_LOCATION`, `SMITHABLE_LOCAL_LOCATION`). A local model counts as local without one when its address is this machine or a private network: `localhost`, a private number such as `192.168.1.20`, a name without a dot such as `ollama`, or one ending in `.local`, `.internal` or `.home.arpa`. Any other address needs its location said. A model whose location nobody said is unknown, and only `best-available` uses it: `eu-only`, `local-only` and an `allow:` list that names it refuse it until the setting is there, and say which one.

A request worded like an everyday change ("Customers should have a phone number", "Only admins may delete customers", "Show orders first in the menu") becomes operations without any model, in milliseconds and offline; anything that does not resolve to exactly one model, field or page goes to the cheapest allowed tier first. A model gets four chances to repair an answer that does not apply; after that, or when it says no operation can do it while a stronger model is allowed, the request goes to the next tier. An unclear request gets a question back instead of a guess, and a request that needs custom code is said to need it.

A question about the app ("who can delete orders?", "is the schedule public?", "what is a customer?") is answered rather than applied: the common shapes from the spec itself without a model, the rest by the cheapest allowed model in a few sentences.

What each request used (tier, model, tokens, cost, or that the cost is unknown) is shown before you confirm, recorded in the change's commit and shown in Studio's change trace. Context sizes and usage are logged locally to `data/.smithable/token-log.jsonl`, never sent anywhere.
