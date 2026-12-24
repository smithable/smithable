# A version on the plugin interface, and `follow` for a plugin (design)

Status: 2026-12-24, built: every step of §4. §1 says how it was before that. It adds two members to `SpecPlugin`, `for` and `follow`. The interface as it is stands in [plugin-interface.md](plugin-interface.md) and is not repeated here. What §1 says was run against the engine of that day, except where it says "read".

**Checkout only.** Both members are read where a plugin is loaded: the CLI, the MCP server and local Studio. Hosted workspaces stay without plugins: they load none, so nothing here runs there, and nothing here is a step towards it.

## 1. What failed before

A project has a plugin of its own, for a section that names a model and one of its fields:

```yaml
models:
  Customer:
    fields: { name: string!, tier: gold | silver }
pages:
  customers: { crud: Customer }
loyalty:
  model: Customer   # who earns points
  level: tier       # the field that says how fast
```

The plugin expands it into a model `Point` with a reference `customer: Customer!`, and generates a file that reads `level`.

| Operation | What happens | Why |
|---|---|---|
| `renameModel Customer Member` | Refused: `Could not rename model "Customer" in "loyalty".` | The expansion's nodes carry the place of the plugin's key, so the rename looks for "Customer" in the word `loyalty` (`renameReferences`, `rename.ts`). |
| The same, where the plugin adds a field to `Customer` by `patch` instead | Refused: `renameModel would make smithable.yml invalid`, with "The loyalty plugin adds a field to Customer, which smithable.yml does not have." | The section still says `Customer` when the spec is read again. |
| `renameField Customer tier level` | **Goes through**, and `loyalty.level` still says `tier` | Nothing in the expansion names the field, so nothing notices. The generated file reads a field that is gone. |
| `removeField Customer tier` | **Goes through** in the same way | The same. |
| `renameField`, where the plugin expands an action that sets the field | Refused: `actions.promote.set is not a mapping.` | The built-in `follow` finds the action in the IR and edits it in `smithable.yml`, where it is not written. |

The person cannot get round the refused rename one step at a time: with the section changed first, or the model first, the spec is invalid in between. Changing both in one edit of the file works, but the engine reads that as one model removed and another added, so it is a destructive change that loses the customers.

So `follow` alone is not enough. The first and the last row fail before any plugin would be asked, and need step 1 of §4.

## 2. `for`: the version a plugin is made for

**Built** (steps 2 and 6 of §4).

```ts
/** The version of the plugin interface this plugin is written for. */
for?: number;
```

**What is counted.** A whole number of its own, `PLUGIN_INTERFACE`, next to `PLUGIN_API` in core. It is neither the engine's version, which changes with every release, nor the spec's `smithable: 0.1`, which is about the file and not about code. It goes up by one with every change a plugin can notice, an addition too: an older engine ignores a member it does not know, so a plugin that relies on `follow` must be able to say so. A second number, `PLUGIN_INTERFACE_OLDEST`, is the oldest the engine still runs. It moves only when something a plugin used is taken away or changes its meaning, and that is a **Breaking** changelog entry.

**What the number promises.** The members of `SpecPlugin` and what they take and return, the kinds of `Patch`, the helpers in `PluginApi`, the keywords `checkJson` checks, and the shape of a plugin's hooks file. **Not** the inside of `SpecIR`, which `generate` and operations are handed; not the `Editors` an operation gets beyond what the teach prompt names; not the generated code a plugin's files import, which belongs to one adapter. Those change too often for the number to mean anything if it counted them. The spec document says this in as many words, so an author knows what may still break.

**On a mismatch.** `resolvePlugin` decides, so the CLI and Studio's tab give the same answer:

| `for` | The engine |
|---|---|
| Between the oldest and the current | Loads the plugin. It is handed only what its version had: no effect of a newer kind reaches its `follow`. |
| Newer than the current | Refuses: "The loyalty plugin is made for version 3 of the plugin interface; this Smithable has version 2. Update Smithable." |
| Older than the oldest | Refuses: "The loyalty plugin is made for version 1 of the plugin interface; this Smithable runs version 2 and later." The hint names the changelog entry that says what to change. |
| Missing | Read as 1, so every plugin written before this loads as it does today. Once the oldest is above 1 it is refused, as in the row above. |
| Not a whole number from 1 up | Refuses, and says what it must be. |
| Below 2, on a plugin that has a `follow` | Refuses: "`follow` needs `for: 2`." Otherwise the plugin would seem to work, and do nothing on an engine of version 1. |

It refuses and never only warns. A plugin's output is the spec's models and the app's code, so running one on a guess can cost data, and a refused plugin changes nothing. The price is that the project cannot be changed until the plugin is mended, as with a plugin that is missing today.

**A factory** (`export default (api) => …`) runs before its `for` can be read. If it throws, the error says which version of the interface this Smithable has, beside the plugin's own message.

## 3. `follow`: a plugin's value kept in step

**Built** (step 6 of §4), in `packages/core/src/plugin-follow.ts`.

```ts
/** Keeps the section's value in step with a rename or a removal elsewhere in the spec. */
follow?(value: unknown, effect: PluginEffect): { value: unknown; note?: string } | { refusal: string } | undefined;

export type PluginEffect =
  | {
      kind: "rename-model" | "rename-page" | "rename-action" | "rename-query";
      from: string;
      to: string;
    }
  | { kind: "rename-field"; model: string; from: string; to: string }
  | { kind: "remove-field"; model: string; field: string }
  | { kind: "remove-page"; page: string }
  | { kind: "remove-section"; page: string; section: string }
  | { kind: "remove-action"; action: string }
  | { kind: "remove-query"; query: string };
```

The three answers are: here is the new value, with a note for the confirmation if there is something to say; the change cannot be made, and why; or nothing, when the effect does not concern the plugin. For the example:

- `rename-model` from `Customer`: the value with `model: Member`.
- `rename-field` of `Customer.tier`: the value with `level` changed.
- `remove-field` of `Customer.tier`: a refusal, "Loyalty reads Customer.tier to say how fast points are earned; choose another field for it first."

It differs from a built-in section's `follow(spec, effect, ir)` in three ways, all for the sake of a contract that can be kept:

- **It gets the value, not an editor.** The plugin cannot touch anything but its own section, and needs no knowledge of `YamlEditor`.
- **It gets no `ir`.** The IR is outside what the version promises (§2). A section that names a field names its model too, or can.
- **It gets its own list of effects,** without the ones meant for the host (an import, pictures to place) and without what only a migration needs (`storage`).

**What the engine does with it,** in `runOperation` (`apply.ts`), for each effect in turn:

1. After the built-in sections and before the companions, each plugin whose key is in the spec gets a copy of its section's value as it is now, changes by earlier effects included.
2. A refusal fails the operation, as a section's does, and nothing is written. An error thrown inside `follow` does the same, as "The loyalty plugin failed: …"; it never ends the process.
3. A new value is written **only where it differs**: a changed text or number in its place, a renamed key as a rename, a list item as an item. Writing the whole section anew would lose the comments in it, as the one after `model: Customer` above.
4. The spec is then read again with the plugins, as after every operation. That holds the new value to the plugin's own schema, and its expansion to the grammar.
5. **What the plugin stores must be the same before and after**, once the operation's own renames are counted: the models it expands and their stored fields, and the stored fields it patches in. If not, the operation is refused. A plugin that names its model after another (`CustomerPoint`) would otherwise give it a new name on a rename, and the migration drops the old table and makes an empty one (read, not run), in an operation that says it loses nothing. The message names the model and says to give it a name that does not depend on the section's value.

`follow` is pure, like `expand`: the same value and effect give the same answer, since Studio's tab shows a change before the CLI makes it. In a batch it runs for each step. An undo needs nothing, as it brings the whole file back.

**What it does not cover.**

- A plugin without `follow` works as today: a rename that breaks its expansion is refused at its section, and one that only its generated files notice goes through unseen. The teach prompt therefore asks for `follow` whenever the section names something in the spec.
- A whole model taken out by an edit of the file gives no effect for the model itself. The spec is read again, and an expansion that names the model is an error at the plugin's section, as today.
- An effect that does not exist yet reaches plugins when it is added to `PluginEffect`, which puts the version up by one.

## 4. Build steps

Each is one change with its own tests, in this order. Steps 1 and 3 mend faults of today and are worth having without the rest. Apps without plugins generate the same bytes after every step.

| Step | Change | Done when |
|---|---|---|
| 1 | **Built.** What a plugin added is not looked for in the text. `applyPlugins` reports the entries and fields it added; a reference inside them is left out of what `renameReferences` rewrites, and a built-in `follow` may look them up in the IR but does not edit them or refuse for them. | In §1's example `renameModel` no longer says `Could not rename`: it is refused at the plugin's section, as in the `patch` row. `renameField` with the expanded action is refused there too, not with `is not a mapping`. A plugin whose key is also the name of a model keeps its key when that model is renamed. |
| 2 | **Built.** `for`, `PLUGIN_INTERFACE` and `PLUGIN_INTERFACE_OLDEST`, both 1, and the refusals of §2 but the last, in `resolvePlugin`. `smithable teach` asks for `for: 1`. The spec document says what the number promises. | A test for each row of the table in §2 but the last; a plugin without `for` still loads. |
| 3 | **Built.** Studio's tab says why a plugin did not load. Before, the import in `usePlugins` (`apps/studio/src/engine.ts`) had no answer to a failure, so the tab waited for its plugins for ever (read, not run). | A plugin that is refused shows its message in the tab, the same as in the CLI. |
| 4 | **Built.** A function in core that writes a changed value into a section only where it differs (§3, point 3). | Tests for a text, a renamed key, a list item, a key added and one removed, in block and in flow style; every comment outside the changed place is kept. |
| 5 | **Built.** A function in core that compares what plugins store before and after, with an operation's renames counted (§3, point 5). | Tests: a renamed target with a fixed model name passes, a name made from the value is reported, and so is a dropped field. |
| 6 | **Built.** `follow` and `PluginEffect`, called from `runOperation` with steps 4 and 5; `PLUGIN_INTERFACE` becomes 2, and the last row of §2's table. | §1's example with a `follow`: both renames go through with the section in step and its comments kept, the removal is refused with the plugin's words, and `CustomerPoint` is refused. A `follow` that throws refuses the operation. A plugin with `for: 1` behaves as before. |
| 7 | **Built.** `smithable teach` asks for `for: 2`, and for a `follow` when the section names something in the spec, with the example here. The spec document, plugin-interface.md and the changelog say what is built. | A test finds both in the prompt, and a plugin with a `follow` passes the teach step of `scripts/test-apps.mjs`. |

## 5. Open questions

- **Choice values.** Renaming a choice (`gold` to `best`) is also a rename a section may need to follow. It is a `change-field` effect today, with more in it than a plugin needs. Left out until a plugin wants it; adding it puts the version up by one.
- **A plugin without `follow` whose section still holds the old name.** The engine could say so in the confirmation ("loyalty still says tier"), by looking for the exact name among the section's values. It would sometimes be wrong, since a word can match by chance. Not proposed here.
- **Getting out of a refused version.** `smithable teach` refuses a key that has a plugin, so today the way is to mend the file by hand. Should teach be able to write a new one over the old?
