# The plugin and companion interface (design)

Status: 2026-12-24, checked against the code. There are **two tiers** with different interfaces: built-in sections register `SpecSection` objects (`SECTIONS` in `packages/core/src/spec.ts`), project plugins are `SpecPlugin` objects (`packages/core/src/plugin.ts`). One interface for both is **not built**. Of §4, parts of steps 1–5 and 7 and step 6 are built, mostly in other shapes than first designed; each part below says what is there and what is not built. The decision this design prepares: how built-in features, companion files, page patterns and project plugins register through one interface, so that the public plugin API is "publish what we already use" (ARCHITECTURE §5.1) and a new page pattern or section kind touches one module in core and one in the adapter instead of about eight places.

A host never injects a plugin: the CLI and Studio load what the project declares (`smithable validate` also what it is asked to), and hosted workspaces load none.

## 1. Where we are

`SpecSection` (`packages/core/src/section.ts`): a top-level key of `smithable.yml` with its JSON Schema, a parser into the IR, its operations and `follow`. `SECTIONS` (`spec.ts`) lists the built-ins. `OPERATIONS` (`apply.ts`) is the flat list of the rule, formula example, access and spec operations, then the companions', then the sections'.

`SpecPlugin` (`packages/core/src/plugin.ts`): a project plugin is one ES module without imports. `expand` returns ordinary spec entries under models, actions, queries or pages, merged as if hand-written, so the built-in generators and access rules apply. `generate` may write files only under `src/generated/plugins/<key>/`. The CLI loads plugins with `require`, Studio's tab with a dynamic import of `/api/plugins/<key>.mjs`; they are declared in `smithable.context.yml`. `smithable teach <key>` has a model write one.

## 2. Goals and non-goals

Goals (what is not built of them is said in §3):

1. One registration shape for built-in sections, companions and plugins. Composition, not special cases: `OPERATIONS`, the JSON Schema, the Builder summary and the rename cascades are all folded from the registrants.
2. Page patterns and landing section kinds become registries, in core and in the adapter.
3. Plugins gain operations, a summary, patching of existing entries, and behaviour hooks, in that order of value.
4. Every step keeps generation byte-identical for the examples and leaves the spec grammar unchanged, so it can land before M16 without a spec migration.

Non-goals (for now): publishing the API, npm plugins, plugin-defined field types, a second adapter. The API stays private until a second adapter or several real plugins exist (ARCHITECTURE §5.1).

## 3. The shape

### 3.1 Spec sections

```ts
export interface SpecSection<K extends SectionKey = SectionKey> {
  key: K;
  required: boolean;
  schema: JsonSchema;
  parse(ctx: ParseContext, node: ParsedNode | null | undefined, parsed: Partial<SpecIR>): SpecIR[K];
  operations?: AnyOperation[];
  /** Keeps this section in step with what an operation did elsewhere, or refuses the change. */
  follow?(spec: YamlEditor, effect: Effect, ir: SpecIR): Refusal | Note | undefined;
}
```

After an operation, `applyOperation` hands each of its `Effect`s to every section's and companion's `follow`; a refusal fails the operation. Not built: `summarize` on a section (the summary is `summarize` in `packages/index/src/summary.ts`), and separate `onRename`/`onRemove` hooks.

### 3.2 Companions

```ts
export interface Companion {
  key: Exclude<keyof Editors, "spec" | "themes" | "translations">;
  file: string;
  /** A new file's text; without it the file is never created. */
  empty?: string;
  check(text: string, ir: SpecIR, files?: ProjectFiles): Diagnostic[];
  operations: AnyOperation[];
  follow?(editor: YamlEditor, effect: Effect, ir: SpecIR): Refusal | Note | undefined;
}
```

`COMPANIONS` (`companion.ts`) lists ux, content, auth, context, people and kept. Rule, spec and access operations are listed on their own in `OPERATIONS`, not on the `app` section. Not built: a companion's version key, schema and `summarize` on the registrant, and an `Editors` keyed by companion (it is a fixed interface).

### 3.3 Page patterns and landing sections

`PagePattern` (`patterns.ts`): `kind`, `schema`, `example`, `parse`, `models`, `manages?`, `icon?`, `inMenu`, `routes?`, `access?`, `parts?`, `queries?`, `reads?`, `forms?`, `operations?` and `follow?`; `PAGE_PATTERNS` has one entry per kind. `PageIR.pattern` stays a discriminated union. A landing section kind is a row in `LANDING_SECTIONS` (`patterns/sections.ts`) saying what it may be given.

Not built: a `LandingSectionKind` registrant of its own (schema, parser, models, texts), a plugin registering a pattern, and the end of every special case: `ux.ts`, `content.ts` and `sections/pages.ts` still name some kinds.

### 3.4 Adapter registrants

`SectionGenerator` (`packages/adapter-tanstack/src/shared.ts`) is `{ key, kit?, files(ctx) }`, listed in `SECTION_GENERATORS` (`generate.ts`), the plugins' folders among them. `PAGE_GENERATORS` (`pages/index.ts`) has `kit?` and `routes(page, ctx)` per page pattern. `kit` lists the kit files a registrant needs, so "only what is used" (§6.3) follows from them. Not built: a registrant per landing section kind, and `Landing.tsx` split into one file per kind (it is one file).

Builders that return the pieces to compose have replaced `literal(…).replace`, the `texts=` injection and the merging of the dashboard's grids. Rewrites of generated or kit text by string or regex are still in:

- `generate.ts`: `withoutReplyTo`, `withoutSignIn`, the inverse header's removal, `personTime`, `outboxStart` and `translatedApp`;
- `shared.ts` `dropUnused` and `generate/imports.ts`: imports taken out or added by what a file names;
- `generate/kit.ts`: the word and format files per language;
- `pages/index.ts` `pageRoutes`: a page's own parts put into its `index.tsx`;
- `pages/custom.ts`: a page's route turned into a component of the project's own;
- `data.ts`: keys added into select objects, and fragments renamed and re-indented; `pages/charts.ts` re-indents one tag.

The byte-identity test over the examples is the guard when these change.

### 3.5 Plugins v2

```ts
export interface SpecPlugin {
  for?: number;                                                  // the version of this interface
  key: string;
  description: string;
  schema: JsonSchema;
  expand?(value): Record<string, Record<string, unknown>>;      // new entries
  patch?(value): Patch[];                                        // additions to existing entries
  generate?(value, ir): { path: string; content: string }[];
  operations?: AnyOperation[];
  follow?(value, effect: PluginEffect): { value; note?: string } | { refusal: string } | undefined;
  summarize?(value): string[];
}
export type Patch =
  | { add: "field"; model: string; field: string; type: unknown }
  | { add: "section"; page: string; section: string; value?: unknown }
  | { add: "menu"; page: string; menu?: string; position?: number };
```

Not built: the patch kinds `public` and `text`; keys on models and pages (a plugin has one top-level key); a `hooks` member (§3.6 uses a generated file instead).

Each plugin's patches are applied to the document after its `expand`: a missing target or a clash is an error at the plugin's section, and a patch only adds. That is what makes a taught plugin safe to regenerate without AI.

`follow` keeps the section in step with a rename or a removal elsewhere, as a built-in section's does, but it is given its own value and a list of effects of its own (`PluginEffect`), not an editor or the IR. `runOperation` calls it after the built-in sections and before the companions. What it is held to is in [plugin-version-and-follow.md](plugin-version-and-follow.md) §3.

The module imports nothing, so it exports either the plugin or a factory that receives a small API (`PluginApi`: `OperationError`, `didYouMean`, `identifier`, `kebab`, `refTo`):

```ts
export default (api: PluginApi) => ({ key: "newsletter", …, operations: [ { name: "addList", schema, summary, positional, describe, destructive: () => false, apply(editors, args, ir) { if (…) throw new api.OperationError("…", { hint: "…", plain: "…" }); editors.spec.add([…]); return []; } } ] });
```

`operationsFor(plugins)` joins a plugin's operations to the built-in ones, so they appear in `smithable op`, the MCP tool list and what the AI is offered. A name already taken is prefixed with the plugin key (`newsletter:addList`). A form in Studio that runs an operation by name: not built.

### 3.6 Behaviour hooks in generated apps

The one thing neither `expand` nor custom actions cover is "when a record changes, do something". Rather than a new spec construct per case, the adapter generates one hook file, `src/generated/hooks.ts` (`hooks.ts`). It imports `src/custom/hooks.ts` (a stub created once) and each plugin's `src/generated/plugins/<key>/hooks.ts`, each exporting `hooks: Hooks`:

```ts
export interface Hooks { afterCreate?: …; afterUpdate?: …; afterDelete?: …; daily?: … }  // the first three by model
```

The generated data functions call `afterChange` and `afterDelete` after the write, in the same request; each source's hook runs, also after another one failed. `daily` runs from the production server's timer. This passes ARCHITECTURE §2.4 as a mechanism (it adds no grammar). A jobs construct that generates onto it: not built.

## 4. Migration, in order

Each step is one change with a guard that must be green before and after. The guards are as planned; "Built" says what of the change is in the code.

| Step | Change | Guard | Built |
|---|---|---|---|
| 1 | Follow hooks on `SpecSection`; the cascades leave `model-operations.ts` for the sections and companions that own each reference | `apply.test.ts` cascade cases (C6), byte-identical `examples/` output, `summary.test.ts` | `follow`; `summarize` on a section not built |
| 2 | `Companion` registry; `apply.ts` loops over registrants; operations leave `app` | `smithable.schema.json` unchanged (the schema test), all spec and companion fixtures, `pnpm test:apps` | Yes, with the shape in §3.2 |
| 3 | Page pattern and landing section registries in core | IR snapshot tests, the invalid-spec fixtures' line numbers | Patterns; landing kinds are a table (§3.3) |
| 4 | Adapter split per section, pattern and section kind; builders instead of regex | `generate.test.ts` byte identity over every example, `pnpm test:apps` | Sections and patterns; section kinds not built, rewrites left (§3.4) |
| 5 | Plugin factory form, `patch`, `operations`, `summarize` | the newsletter teach test extended with a subscribe section on the home page and an `addList` operation visible in `smithable op`, the MCP tool list and Studio | Yes, with the three patch kinds in §3.5 |
| 6 | Hooks file, also for plugins | a test app whose `afterCreate` hook writes a row; the smoke tests | Yes |
| 7 | Forms from schema annotations (`x-smithable: { ref: "model" \| "field" \| "page" \| … }`) | `pnpm test:studio` | The annotations, read by the command line's completion; Studio forms built from them not built |

## 5. Constraints that must hold

- Engine rule (§1): registrants and plugins are pure and browser-safe. Operations edit `YamlEditor`s and throw `OperationError`; no I/O.
- Determinism: `patch` and `generate` must be functions of their inputs. A byte-identity test over plugin output: not built.
- Trust (§5.1): a plugin runs code. Locally it is trusted like a dependency; hosted workspaces load none, those written by `teach` included (running vetted plugins there: not built). Plugin operations get the same argument check (`checkJson`) as built-ins, so MCP and the AI cannot pass unknown arguments.
- Companions never mix concerns: a plugin patches only `smithable.yml` (a patch of default texts for its own keys is not built), and nothing outside `smithable.context.yml` names technology.

## 6. Open questions

- Plugin versioning: the version of the interface a plugin is made for, and a `follow` for plugins, are built as designed in [plugin-version-and-follow.md](plugin-version-and-follow.md). The version of the plugin itself: a taught plugin is pinned by its file in the project; an npm plugin would need `smithable.lock` to record its version. Later.
- Should `PageIR.pattern` become `{ kind: string; [key: string]: unknown }` for plugin patterns, or stay a closed union with a registry for behaviour? Leaning: closed union until a plugin pattern exists.
- Hooks in the preview: `daily` needs a scheduler in the dev server. A "run now" button in Studio may be enough; not built.
