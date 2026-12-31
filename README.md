<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/site/brand/wordmark-dark.svg">
    <img src="docs/site/brand/wordmark.svg" alt="Smithable" width="420">
  </picture>
</h1>

<p align="center"><em>Soft to change. Hard as steel.</em></p>

<p align="center">
  <a href="https://github.com/smithable/smithable/actions/workflows/ci.yml?query=branch%3Amain"><img src="https://github.com/smithable/smithable/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main"></a>
  <a href="https://www.npmjs.com/package/smithable"><img src="https://img.shields.io/npm/v/smithable" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache--2.0-blue" alt="Licence: Apache-2.0"></a>
  <img src="https://img.shields.io/badge/node-26-339933" alt="Node 26">
</p>

Smithable makes web apps from what you tell it. Describe the app to **Smith**, its assistant, in your own words or by voice, or give it a website to start from, and a working app with sample records comes back. Then tell Smith what to change: he says the change in plain words and makes it when you confirm. In the finished app, **Ask** answers the people who use it about their records, in their own words, and does only what their role allows. And an app can offer its records to AI assistants such as Claude Code through **MCP**, at `/mcp`, with a key whose role decides what the assistant may do.

Routine changes use no model and cost nothing, because **Smithable understands the application.** It keeps the app as a compact, technology-neutral specification, `smithable.yml`, and changes it with deterministic operations, not by an AI rewriting code. Adding a phone number to customers is one operation, in milliseconds, for no tokens; a request that needs interpretation goes to the cheapest capable model with a small slice of the spec. A supported change is checked, migrated with the records kept and can be undone, and the app's own tests run when you ask for them (`smithable verify --depth tests`); most cost nothing (in the [M7 benchmark](docs/benchmarks/m7-report.md), one CRM, one run per setup).

The code is ordinary and yours: a full-stack web application generated from the spec, the way a developer who knows its stack would write it, clean enough for a developer to take over and with no dependency on Smithable. Why this matters and who it is for: [docs/VISION.md](docs/VISION.md).

**Status:** beta. The engine, CLI, Studio and MCP server in this repository work on their own, on your machine, with no account. The hosted service (smithable.ai, a private beta) lives in a separate repository and builds on them: we can run it, but it's all yours.

**Quick start** (Node 26 and pnpm, `npm install -g pnpm`):

```sh
npx smithable@latest new my-crm
cd my-crm
npx smithable@latest studio
```

**Try it in the browser:** [the theme lab](https://docs.smithable.ai/theme-lab/) puts a theme on a starter's real pages, with no install and no sign-in; the hosted beta is at [smithable.ai](https://smithable.ai).

Built by Åland IT AB, in the Åland Islands, Finland.

**Documentation:** [docs.smithable.ai](https://docs.smithable.ai): [getting started](https://docs.smithable.ai/start.html), [the fifteen starters](https://docs.smithable.ai/starters.html) (seven of them shown on smithable.ai), [changing an app without code](https://docs.smithable.ai/change.html), [running an app on your own machine](https://docs.smithable.ai/self-host.html) and the [spec reference](https://docs.smithable.ai/spec.html).

![The marketplace starter, Torget: a catalog with search, filters and photos](docs/site/starters/marketplace-1.webp)

## What a generated app is

A [TanStack Start](https://tanstack.com/start) app with React, Tailwind, shadcn/ui, [Drizzle](https://orm.drizzle.team) and SQLite, written the way a developer who knows that stack would write it. It has no dependency on Smithable at build time or run time, ships as a container with a `/data` volume, carries its own tests, and can be detached at any time.

## Try it

Node 26 and pnpm (`npm install -g pnpm`), then:

```sh
npm install -g smithable                        # or run any command once with npx smithable@latest (not the agent tools)
smithable --version                             # smithable 0.1.1 (spec 0.1)
smithable new my-crm                            # a CRM from the starter, with sample data
smithable new torget --starter marketplace      # or business, booking, invoicing and others
smithable new dogs --describe "a site to show my dogs"   # up to three questions, then a draft (needs a model, docs/ai.md)
smithable new cafe --from https://example.com            # a page as the description; --with-pictures takes its pictures
cd my-crm && smithable studio                   # the editor, with Smith, in the browser
```

Agent tools need Smithable installed: `npm install -g smithable`, because an app's `.mcp.json` runs `smithable mcp`.

From inside a project, the everyday commands:

```sh
smithable op addField Customer taxId string     # a deterministic change: spec, migration, forms, tables
smithable ask "Customers should have a website" # in your own words; confirmed before it applies
smithable undo                                  # takes back the last change, database included
smithable mcp                                   # the same operations as tools for Claude Code, Cursor, …
smithable deploy --target docker                # release checks, then the container
```

To work on Smithable itself, from a clone: `pnpm install`, `pnpm build`, then `node packages/cli/dist/bin.js` in place of `smithable` ([CONTRIBUTING.md](.github/CONTRIBUTING.md)).

The fifteen starters, with pictures: [docs.smithable.ai/starters](https://docs.smithable.ai/starters.html). `smithable --help` lists everything. Models for `ask`, `code`, `teach` and `translate` are set up with environment variables: [docs/ai.md](docs/ai.md). `deploy`, `security --level release` and the container tests need Docker; [running an app on your own machine](https://docs.smithable.ai/self-host.html) covers deploying, backups and updates.

## The repository

| Path | What it is |
|---|---|
| `packages/core` | The engine: spec schema, parser, validator, IR, operations, plugin interface. Runs in the browser and Node |
| `packages/adapter-tanstack` | The generator for the TanStack stack, and the app kit it copies into apps |
| `packages/index` | The implementation index, the context builder for AI, the plain-language summary |
| `packages/ai` | Model providers, the AI policy, requests to operations |
| `packages/look-editor` | The theme editor that Studio and the theme lab share |
| `packages/cli` | The `smithable` command, the Studio server, the MCP server, deploy and backup targets |
| `packages/create-smithable` | `npm create smithable`, which starts an app with `smithable new` (on npm, like the other packages) |
| `apps/studio` | The editor: Smith, the preview, and the No code and Code views (called Builder and Studio in the source), one web app served by `smithable studio` |
| `apps/theme-lab` | The theme lab, where a theme is made on a real app's pages |
| `examples/` | The starters' apps, one folder each ([the starters](https://docs.smithable.ai/starters.html)) |
| `docs/` | The pages of [docs.smithable.ai](https://docs.smithable.ai) (`docs/site/`), [vision](docs/VISION.md), [architecture](docs/ARCHITECTURE.md), [roadmap](docs/ROADMAP.md), the [spec reference](docs/spec/v0.1.md), [AI setup](docs/ai.md), [how things were built and measured](docs/as-built.md), benchmarks and research |

## Working on it

`pnpm check` is the gate: lint, build, unit tests, then every example generated, type-checked, built, served and regenerated, and Studio driven in a real browser. Before a change to the engine, the examples or the scripts it runs, run it locally through `scripts/gate.sh`, which lets only one full gate run on a machine at a time; for docs and tooling, CI's run on the pull request is the gate. `CLAUDE.md` holds the rules that keep the design honest, such as: `smithable.yml` is authoritative, every change goes through operations, generated apps never depend on Smithable, generation is byte-identical, and every change can be undone. How to contribute, and what to read first: [CONTRIBUTING.md](.github/CONTRIBUTING.md); conduct: [CODE_OF_CONDUCT.md](.github/CODE_OF_CONDUCT.md).

## Other projects by us

- [sampleusers](https://github.com/smithable/sampleusers): simulated users that try a product the way people would and check it against its own docs, with evidence; Smithable is its first real user, checked every night.
- [sassato](https://github.com/smithable/sassato): a local task and state coordinator for coding agents and people. Each worker gets a durable role and recovers its tasks, decisions, inbox and work in progress after a session reset; one SQLite file, no server.

## License

Smithable is licensed under [Apache-2.0](LICENSE). The app kit and templates that are copied into every generated app are licensed under [0BSD](packages/adapter-tanstack/KIT-LICENSE), so a generated app carries no obligations from this repository. Contributions are accepted with a [DCO sign-off](.github/CONTRIBUTING.md); vulnerabilities go to [security@smithable.ai](.github/SECURITY.md).
