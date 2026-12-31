# Plan: splitting the adapter's data.ts (T2959)

`packages/adapter-tanstack/src/data.ts` is 4200 lines, the largest file left in the repository. The splits of 2026-12-10 (#1739, #1751, #1758, #1761, #1764) left it alone because it writes sign-in, sessions and access rules into every generated app. This is a plan for splitting it. No code changes with it.

Line numbers below are main at `63437eae4`. `data.ts:N` means `packages/adapter-tanstack/src/data.ts` line N.

## What the file is

data.ts writes four kinds of generated file for each model, plus one per app:

| Generator | Writes | Called from |
|---|---|---|
| `modelSchemaModule` (data.ts:124) | `src/generated/<model>.schema.ts`: the form schema | generate.ts:1310 |
| `modelModule` (data.ts:198) | `src/generated/<model>.ts`: the record's UI and its server functions | generate.ts:1309 |
| `dataModule` (data.ts:665) | `src/generated/<model>.server.ts`: the data object every read and write goes through | generate.ts:1317 |
| `trashModule` (data.ts:3910) | `src/generated/trash.server.ts`: the daily emptying of the trash | generate.ts:1284 |

#1739 already split `dataModule`'s body into 45 block functions, each taking a context object (`TrashBlock`, `OwnersBlock` and so on). `dataModule` is now 598 lines that build shared values and then call the blocks from one template (data.ts:1216–1261). So most of what follows moves functions that already exist. It does not take functions apart.

Other modules that import from data.ts (all through `./data.js`; nothing outside the adapter does, and `src/index.ts` re-exports nothing from it):

| Importer | Names |
|---|---|
| generate.ts:43 | dataModule, isMarkdown, modelModule, modelSchemaModule, trashModule |
| actions.ts:19 | checksLoaded, hasLocks, textBounds |
| merge.ts:18 | checksLoaded, hasLocks |
| outgoing.ts:26, calculators.ts:14, pages/order.ts:5 | fieldUi |
| pages/record.ts:25 | cancelNames, isMessageModel, reserveElement, savedToggle, trashNames |
| pages/list.ts:24 | savedToggle, trashNames |
| pages/calendar.ts:14 | reserveElement |
| access-test.ts:22 | systemKeys |
| pages/record/trash.ts (in open #1764) | trashNames |

data.ts also exports `COMPUTED_ROWS`, `VISITOR_ROWS`, `TEXT_MAX`, `refinement`, `placesOn` and `reserveNames`, which no other module imports. They stay exported, so a comparison of the exports between main and the branch stays exact.

## 1. Map of the file

The last column says whether the block writes sign-in, sessions or access rules into the generated app, and which lines do it. In this column:

- **Sessions** means generated code that reads the session (`currentViewer()`), or the per-viewer write limit (`writeAllowed`).
- **Sign-in** means code that depends on `hasSignIn`/`signedIn`, or on who the viewer is (owner, `personOf`, proven address, per-person marks).
- **Access** means generated rules: `readable`/`scoped`, `readScope`, `check`, `allows`, `AccessDenied`, role lists, `REVIEWERS`, `ours`, and hidden owners or references.

"None" means the block writes nothing of the three. It may still be called from code that does.

### Top of the file and model-level generators

| Lines | Block | What it does | Sign-in, sessions, access |
|---|---|---|---|
| 1–96 | imports | core, auth, formulas, keys, merge, names, occupies, outgoing, pages/document, payments, shared | none |
| 98 | section comment | | |
| 100–108 | `columnsOf` | a list's default columns (core's `defaultColumns`). Lines 100–103 are an orphan doc comment left above the real one at 104. | none |
| 110–114 | `trashNames` | names of a model's trash server functions | none |
| 116–117 | `TRASH_SHOWN` | the most rows a trash view shows (1000) | none |
| 119–183 | `modelSchemaModule` | the form schema: drizzle-zod insert schema, refinements, omitted and app-filled keys | **Sign-in/access:** 127 (visitors' shorter text limits), 132–135 and 140–143 (a required owner may be left out; the server sets it), 153 (`ownerId` never taken from a form when people sign in), 156 (trash and payment-hold columns never settable, via `systemKeys`) |
| 185–196 | `needsRecordOptions` | whether other records pick this model's records | none |
| 198–533 | `modelModule` | the record's UI object and every server function the pages call | **Sessions:** 293, 308, 316, 334, 389, 409, 416, 434, 441 (`currentViewer()`); 387–392 (`writer()`: `currentViewer` plus `writeAllowed(viewer, getRequestHeaders())`); 356, 361, 421, 483, 487, 492, 497, 502, 515, 520, 529 (writes go through `writer()`). **Sign-in:** 323 (a capacity only with sign-in), 345 (`signedIn`), 411 (cancel only with sign-in), 453–455 (read marks only with sign-in), 464–465 (owner passed to `allows` only with sign-in). **Access:** 309 and 317 (who chooses the owner: `write.roles`), 335 (`canRead`), 344 (`canBook`), 370 (the access kit import), 400 (the `ours` roles), 430 (the delete rule), 435 (`canCreate`), 464–465 (`canWrite`, `canDelete`), 467 (payments for the viewer), 471 (`canAdd`) |
| 535–538 | `savedToggle` | name of the save toggle | none |
| 540–544 | `cancelNames` | names of Cancel's server functions | none |
| 546–548 | `timesName` | name of the free-times server function | none |
| 550–554 | `relationTarget` | the model a reference points to | none |
| 556–561 | `placesOn` | the model whose capacity counts places on this one | none |
| 563–581 | `reserveElement` | the `<Reserve>` element on a record or calendar page | **Sign-in:** 573 (the block only where people sign in). It adds no rule; the server functions check. |
| 583–587 | `reserveNames` | names of the reservation server functions | none |
| 589–616 | `localized` | a UI object whose texts are read through `tx`. Lines 589–592 are `dataModule`'s orphan doc comment. | none |
| 618–654 | `defaultOrder` | order of formula defaults (T1383) | none |
| 656–660 | `fits` | one `where` entry as SQL text | none of its own. Its output is part of the public read condition (2306) and the capacity counts (949, 3084). |
| 662–663 | `withClause` | the `with:` clause text | none |

### `dataModule`, the assembler (665–1262)

| Lines | Part | Sign-in, sessions, access |
|---|---|---|
| 665–690 | parameters, names, order page, formula defaults | none |
| 691–720 | `signedIn`, `owner`, `capped`, `paged`, `ownedAuto`, `ownerField`, `ownerRequired`, `ownerLabel`, `mailsOwner` | **Sign-in:** 691, 705, 708–714, 716–720 |
| 721–774 | search: `stored`, `searched`, `among` (739 puts `readable(viewer)` into a name search), `nameWords`, `wordCode` | **Access:** 739 |
| 775–870 | page kinds, `withReferences`, `liveList`, `listWith`, `others`, `getWith` (830: a related list read through its own `readable`), `shownOne`, `compute`, `asListed` (859–861: `veiled`) | **Access:** 830, 846, 849, 859–861 |
| 871–908 | `referenced`, `filteredBy`, `access` (885: `modelAccess`), capacity, `occ`, `holds`, `listed`, `held`, `veils` | **Access:** 885, 900–908 |
| 909–945 | `drizzle`: which drizzle functions the module imports | decides imports for access conditions: 927, 941 |
| 946–991 | capacity snippets: `capacityCounted`, `capacityMax`, `deadlineOf`, `closedCheck` (978–984), `capacityCheck` | **Access:** 980 (past `closes`, only `write.roles`) |
| 992–997 | `rowOwner`, `ownerValue`, `counted` | **Sign-in:** 992, 996 (`personOf`/`ownerFor`) |
| 998–1046 | record rules: `label`, `lockOf` (1005–1006: the through reference locked), `locks`, `needs`, `choiceDefaults`, `ruled`, `loadComputed`, `self`, `sided` | **Access:** 1046 (a message model's side) |
| 1048–1080 | `titleKey`, `mails`, `tell`, `queue`, `payEntry`, `insertAudited` (the call to `insertFunction`) | through `insertFunction` (below) |
| 1081–1170 | favorites, thread read marks (1084: only with sign-in), trash group, `uiOf`, `roots`, `dataOf`, `usesOr`/`anyOf`, `pointers`, `usedBy` (1135), `pointsAt`, `eraseMembers` (1152), the late `drizzle` pushes (1162–1170) | **Sign-in:** 1084 |
| 1171–1215 | `unmerge`, upload keys, `selectOwner` (1179: the owner column only with sign-in), `stillShown`, `dropPictures`, `read` | **Sign-in:** 1179 |
| 1216–1261 | the template: imports first, then each block | **Access:** 1220 (`reviewFunctions`, `accessExports`), 1221 (`shownTo`), 1224 (`ownerFor`/`chooses`/`ownerLike` in the data object), 1225 (`readFunctions`, `ownFunctions`), and every block below |

### The block functions (1264–3903)

Each block's interface sits directly above it and moves with it.

| Lines | Block | What it writes in the app | Sign-in, sessions, access |
|---|---|---|---|
| 1264–1268 | `TRASH_CONSTANTS` | `TRASH_DAYS`, `DAY` | none |
| 1270–1283 | `HIDE_REFS` | `hideRefs`: blanks a reference the viewer may not read | **Access:** the whole constant |
| 1285–1290 | `DataBlock` | shared interface (model, n, signedIn) | type only |
| 1292–1410 | `ownersAndReferences` | `chooses`, `asAddress`, `ownerFor`, `ownerLike`, `checkFiles`, `checkReferences` | **Sign-in/access:** 1316 (`chooses`: `write.roles`), 1326–1342 (`ownerFor` by address; 1329–1330 refuses an address that is not proven), 1348–1361 (`ownerLike`), 1371–1384 (`ownerFor` for a user owner; 1372 and 1382 `write.roles`), 1392–1397 (upload receipts), 1307–1311 and 1404–1406 (`canRead` on every reference, `AccessDenied`) |
| 1412–1512 | `reviewFunctions` | `queueReviews`, `veiled` | **Access:** 1447 (a reviewer's file is not queued), 1477 (`REVIEWERS` see everything), 1486–1494 (the owner sees their own). **Sign-in:** 1438, 1458, 1461–1464 (`tellReviewers` only with sign-in) |
| 1514–1564 | `orderLines` | an order's lines in its transaction | **Access:** 1543 (the item read through `readable(viewer)`), 1553 (`checkCreate`). **Sign-in:** 1554 (`ownerId: personOf(viewer)`) |
| 1566–1797 | `apiFunctions` | `find`, `measure`, `holder`, `measureBy`, `computedRows`, `named`, `titles`, `whyNone`, `fitting` | **Access:** 1605, 1627, 1688 (`readScope` and `AccessDenied`), 1748, 1759, 1776, 1790 (`readable`), 1791 (`whereOf`'s own condition, only with sign-in). Reads the module constant `COMPUTED_ROWS` (1732–1737). |
| 1799–1864 | `threadFunctions` | `markRead`, `threadCounts`, `unread` | **Sign-in:** 1822–1825 (per-person marks by `viewer.id`), 1839–1860 (the viewer's own messages are never unread) |
| 1866–1933 | `articleFunctions` | `articleRows`, `around` | **Access:** 1898 (`readScope`), 1900 (`readable`) |
| 1935–1992 | `pickFunctions` | `pickCount`, `pick` | **Access:** 1949, 1959 (`readScope`), 1950, 1968, 1972, 1983 (`readable`, `shownRefs`) |
| 1994–2082 | `pagedConstants` | `FILTERABLE`, `SORTABLE`, `NUMBERS`, `MONEY`, `COMPUTED`, `titlesOf`, `BY` | **Access:** 2071 (`titlesOf` names only the records the viewer may read) |
| 2084–2149 | `optionsFunctions` | `titled`, `options` | **Access:** 2110, 2124, 2143 (`readable`), 2120, 2132 (`readScope`) |
| 2151–2290 | `deleteFunctions` | `remove`, `removeMany` | **Access:** 2180 (past `cancelUntil`, only `delete.roles`), 2222–2225 (`readable`, `AccessDenied`, `check(delete)`), 2229–2232 (read and checked again in the transaction), 2259–2261 (`allows(delete)`), 2267–2268. **Sign-in:** 2208 (`deletedBy: personOf`), 2232, 2257, 2268 |
| 2292–2358 | `readFunctions` | `readable`, `unheld`, `scoped`: **the read rule** | **Access/sign-in:** all of it. 2304–2308 (public `where`), 2311 (own, or through the parent), 2312–2316 (own or public; nothing without sign-in), 2321 (trash, payment hold, review hold), 2327–2343 (`REVIEWERS`, owner), 2351–2355 (scope) |
| 2360–2408 | `pageFunction` | `page` | **Access:** 2389 (`readScope`), 2390 (`readable`) |
| 2410–2485 | `usedByFunction` | `usedBy`: what points to a record | none. It counts every record, not only the readable ones. That is delete-together.md's design, and this split does not change it. |
| 2487–2518 | `savedFunctions` | `saved`, `toggleSaved` | **Sign-in:** 2500, 2504 (the viewer's own marks). **Access:** 2511 (`canRead`, `AccessDenied`) |
| 2520–2556 | `candidatesFunction` | `candidateIds` | **Access:** 2535, 2540 |
| 2558–2585 | `reviewNotesFunction` | `reviewNotes` | **Access/sign-in:** 2568–2575 (reviewers and the owner only) |
| 2587–2668 | `getFunctions` | `get`, `getIn` | **Access:** 2625–2634 (`everyone`: which totals count records the viewer may not read), 2643 (`readable`), 2650–2655 (each related list's `shownTo`), 2662–2663 (`veiled`). **Sign-in:** 2620 |
| 2670–2699 | `rootInTrashFunction` | `rootInTrash` | none |
| 2701–2760 | `createFunctions` | `create`, `createGuarded` | **Access:** 2731 (`check(create)`; a visitor creates only by paying; unheld only for `write.roles`), 2733–2738 (the visitor cap, which reads `VISITOR_ROWS`) |
| 2762–2867 | `updateFunction` | `update` | **Access:** 2812–2817 (`readable`, `AccessDenied`, `check(write)`), 2820–2829 (ownership never passes to someone who does not choose it), 2834–2835, 2843 (checked again on the record as it is now), 2846–2847 (a record that changed hands is refused) |
| 2869–2903 | `canReadFunctions` | `canRead`, `canReadAll` | **Access:** 2884, 2896 |
| 2905–2946 | `ownFunctions` | `own`, `whose` | **Sign-in/access:** 2928–2931 (own by proven address), 2934–2936 (`addressOwner`), 2941–2943 (own through the parent's `readable`) |
| 2948–2994 | `shownRefsFunction` | `shownRefs` | **Access:** 2985–2989 (each reference through its model's `readable`) |
| 2996–3021 | `placesFunctions` | `places`, `mine` | **Sign-in:** generated only with sign-in (1228). 3016–3018 (`ownCondition`) |
| 3023–3209 | `writeChecksFunction` | `checkCreate`, `checkUpdate`, the `queueReviews` member | **Access:** 3097–3109 (the thread's side: `ours`, `AccessDenied`), 3148 (past `cancelUntil`, only `write.roles`), 3165, 3168 (`checkFiles`, `checkReferences`) |
| 3211–3235 | `missingReferenceFunction` | `missingReference` | none |
| 3237–3262 | `firstFunctions` | `first`, `firstIn` | **Access:** 3253, 3255 |
| 3264–3284 | `formulaDefaultsFunction` | `withFormulaDefaults` | none |
| 3286–3289 | `NamesBlock` | shared interface (n) | type only |
| 3291–3307 | `ownerOfFunction` | `ownerOf` | **Access:** 3301 |
| 3309–3333 | `listFunction` | `list` | **Access:** 3326, 3328 |
| 3335–3361 | `accessExports` | `<model>Access`, `ours`, `REVIEWERS` | **Access:** 3348 (**the model's access rules as a literal**), 3352, 3358 |
| 3363–3518 | `insertFunction` | the insert in `create`'s transaction | **Sign-in:** 3386–3392 (`personOf` for ME() defaults), 3394–3400 (`ownerId`/`ownerFor`). **Access:** 3422–3443 (what a visitor may not set; 3440 refuses one), 3448–3486 (a role that runs no stage action starts at the stage's start; `actionAccess`), 3511 (`AccessDenied`) |
| 3520–3612 | `importsFunction` | the data module's imports | **Access:** 3578 (the access kit's names). **Sign-in:** 3602 (`tellReviewers` only with sign-in) |
| 3614–3625 | `countFunction` | `count` | **Access:** 3620, 3621 |
| 3627–3637 | `shownToFunction` | `shownTo` | **Access:** 3632–3635 (who owns a record only for its owner and `read.roles`) |
| 3639–3648 | `usesFunction` | `uses` | none |
| 3650–3903 | `trashFunctions` | `trash`, `trashed`, `restore`, `removeForGood`, `erase`, `eraseIn`, `purge`, `trashWith`, `restoreWith` | **Access:** 3710 (`scoped`, `unheld`), 3711, 3744, 3761, 3803 (`allows(delete)`), 3841 (all or nothing unless the app), 3881 (`trashWith`). **Sign-in:** 3712–3719 (who deleted it, by name), 3883 (`deletedBy: personOf`). 3868 erases as the app (`erase(null, old, true)`). |

### The tail (3905–4200)

| Lines | Block | What it does | Sign-in, sessions, access |
|---|---|---|---|
| 3905–3948 | `trashModule` | `trash.server.ts`: the daily purge | none in the module itself. It calls `purge`, which bypasses access as the app (3868). |
| 3950–3955 | `wordFits` | a search word's condition | none |
| 3957–3962 | `namedThrough` | whether a name reads a reference | none |
| 3964–3982 | `firstPart` | a composed name's first part, for ordering | none |
| 3984–3985 | `isMarkdown` | | none |
| 3987–4059 | `fieldUi` | a field's UI description | none (it shows `locked`/`byApp`, but enforces nothing) |
| 4061–4062 | `COMPUTED_ROWS` | 10 000 | none |
| 4064–4065 | `VISITOR_ROWS` | 10 000, the visitor cap's default | **Access:** the value `createFunctions` writes (2734–2737) |
| 4067–4071 | `TEXT_MAX` | text limits (`publicText` for visitors) | none |
| 4073 | orphan doc comment | belongs to `textBounds` | |
| 4074–4078 | `hasLocks` | whether a change check takes `what`/`frees` | none of its own. 4077: a through owner's reference is locked. |
| 4080–4091 | `checksLoaded` | whether rules name a computed field | none |
| 4093–4104 | `textBounds` | a text's zod bounds | none |
| 4106–4151 | `refinement` | zod refinements | none, but security-relevant: 4113 (an upload must be in the model's own folder), 4121–4122 (only http(s) URLs) |
| 4153–4167 | `oursRoles` | the roles on our side of a conversation | **Access:** the whole function |
| 4169–4180 | `isMessageModel` | whether a model has a side | **Access:** decides whether the side rule is written (1046, 396) |
| 4182–4192 | `systemKeys` | trash and payment-hold columns | close to access: what a form, the API or an action can never give (156, 3184, 3195). Without it a form could clear a payment hold. |
| 4194–4200 | `withoutSystem` | given values without those keys | the same as `systemKeys` |

## 2. The proposed split, in order

The method is the one used in #1761 and #1764:

- The code moves line for line. No edits inside a moved function, no renamed names, no new abstraction.
- The parts go under `packages/adapter-tanstack/src/data/`. data.ts stays the file others import from, and it re-exports what it exported, so no importer changes.
- data.ts keeps main's imports first, in main's order. The parts come after them, behind a re-export so Biome does not sort them in. A module whose names all moved stays as a bare import.
- No part imports `../data.js`, not even a type, and no part imports a Node module.
- Only definitions move. Every call in `dataModule` stays where it is, with the same arguments. This matters because the calls have an order: `usedByFunction` (1135) and `eraseMembers` (1152) set `usesOr` through `anyOf`, `uiOf` fills `labelledKinds`, and `importsFunction` must run first in the template (1216) so that it sees those sets complete. #1739 left `eraseMembers` in `dataModule` for this reason.
- One commit per part.

Why no step can change the generated app: every generator is a pure function from the IR to a string. If a function's text is the same and it is called with the same arguments in the same order, its string is the same. The checks in section 4 prove all three for each step.

Steps 0a and 0b come first. Then steps 1–7 move what writes none of sign-in, sessions or access. Steps 8–17 move what does.

### Step 0a: put the parts on the sensitive list (its own pull request, first)

`scripts/sensitive-paths.txt:18` lists `packages/adapter-tanstack/src/data.ts`, but not a `data/` folder. As soon as code moves out, a later change to `readable`, `ownerFor` or `check(...)` in `data/*.ts` would merge without the approver's read. So before any move, add

```
packages/adapter-tanstack/src/data/**
```

next to line 18. `merge-green.sh` reads the list from main, not from the pull request, so this must be **merged** before step 1 merges. The change touches `scripts/sensitive-paths.txt`, which is itself on the list, so it needs the approver. The glob does not catch `src/pages/data.ts` (the data page), which is a different file.

### Step 0b: fill the test gaps first (a test-only pull request)

See section 4. One new test file and its snapshot; no code changes.

### Steps 1–7: parts that write no sign-in, sessions or access rules

| Step | New file | What moves (data.ts lines) | Its imports | Why the app cannot change |
|---|---|---|---|---|
| 1 | `data/server-names.ts` | `trashNames` 110–114, `savedToggle` 535–538, `cancelNames` 540–544, `timesName` 546–548, `reserveNames` 583–587 | core: `pascal`, `plural`, `type ModelIR` | They return names only. data.ts re-exports `trashNames`, `savedToggle`, `cancelNames` and `reserveNames`, and imports `timesName` (used by `modelModule` 407, and by `fieldUi` until step 2). |
| 2 | `data/fields.ts` | `isMarkdown` 3984–3985, `fieldUi` 3987–4059, `TEXT_MAX` 4067–4071, `textBounds` with its doc comment 4073 and 4093–4104, `refinement` 4106–4151 | core: `FILES_MAX`, `type FieldIR`, `humanize`, `kebab`, `type ModelIR`, `PICTURES_MAX`, `type SpecIR`, `USER_MODEL`, `type UxIR`; `../occupies.js`: `occupying`; `../shared.js`: `code`, `dataKey`, `literal`, `shownTitleKey`, `type Texts`; `./server-names.js`: `timesName` | Pure functions of a field. All five are re-exported. The orphan comment at 4073 goes above `textBounds`, the function it describes; `hasLocks` keeps its own comment, as #1761 step 4 did. |
| 3 | `data/record-rules.ts` | `hasLocks` 4074–4078, `checksLoaded` 4080–4091, `systemKeys` 4182–4192, `withoutSystem` 4194–4200 | core: `type ModelIR` | Pure functions of a model. `hasLocks`, `checksLoaded` and `systemKeys` are re-exported; data.ts imports `systemKeys` and `withoutSystem` (156, 3184, 3195). `systemKeys` is close to access (it keeps the payment hold unsettable), so it goes here, under the glob from step 0a, and its moved text is compared line by line like any other. |
| 4 | `data/helpers.ts` | `fits` 656–660, `withClause` 662–663, `wordFits` 3950–3955, `namedThrough` 3957–3962, `firstPart` 3964–3982 | core: `type ModelIR`, `type SpecIR`, `type UxIR`, `USER_MODEL`; `../names.js`: `linesParts`, `nameFunction`; `../shared.js`: `composedName`, `modelNamed`, `titleField` | These return SQL or code text from their arguments. `fits` feeds the public read condition (2306), but its text does not change, so neither does its output. |
| 5 | `data/trash-module.ts` | `trashModule` 3905–3948 | core: `kebab`, `type SpecIR`; `../shared.js`: `HEADER`, `modelNamed`, `names`, `references`, `type Texts` | A file of its own (`trash.server.ts`) whose text reads nothing else in data.ts. Re-exported for generate.ts. |
| 6 | `data/delete-together.ts` | `TRASH_CONSTANTS` 1264–1268, `UsedByBlock` and `usedByFunction` 2410–2485, `RootsBlock` and `rootInTrashFunction` 2670–2699 | core: `type GroupEdge`, `looseReferrers`, `type ModelIR`, `type SpecIR`; `../shared.js`: `inert`, `modelNamed`, `names`, `tableRef`, `templateText`, `titleField`, `type Texts` | Generator functions called from `dataModule` (1135, 1219, 1224) at the same places with the same `uiOf` and `anyOf`, so `usesOr` and `labelledKinds` are set as before. |
| 7 | `data/write-values.ts` | `defaultOrder` 618–654, `MissingReferenceBlock` and `missingReferenceFunction` 3211–3235, `FormulaDefaultsBlock` and `formulaDefaultsFunction` 3264–3284, `UsesBlock` and `usesFunction` 3639–3648 | core: `fieldsUsed`, `type FieldIR`, `USER_MODEL`; `../shared.js`: `dataKey`, `modelNamed`, `tableRef` | What a write fills in (formula defaults), names when the database refuses it (the missing reference), and whether a file is still used. None of them reads the viewer. |

After step 7, data.ts is about 500 lines shorter (roughly 3700). None of these steps touches a line that #1752 changes (see section 5).

### Steps 8–17: parts that write sign-in, sessions or access (sensitive route)

Each of these moves code that writes access rules. The way the code moves is the same as in steps 1–7, but the review is different (section 3).

| Step | New file | What moves | Its imports (besides core and `../shared.js`) | Why the app cannot change |
|---|---|---|---|---|
| 8 | `data/blocks.ts` and `data/reads.ts` | blocks.ts: `DataBlock` 1285–1290, `NamesBlock` 3286–3289. reads.ts: `HIDE_REFS` 1270–1283, `ReadBlock` and `readFunctions` 2292–2358, `CanReadBlock` and `canReadFunctions` 2869–2903, `ShownRefsBlock` and `shownRefsFunction` 2948–2994, `shownToFunction` 3627–3637 | `./blocks.js` (types), `./helpers.js` (`fits`), `../names.js` (`linesFunction`, `nameFunction`) | The read rule, word for word. Called from 1221, 1224 and 1225 as before. **Wait for #1752** (it changes `readFunctions`). |
| 9 | `data/owners.ts` | `OwnersBlock` and `ownersAndReferences` 1292–1410, `OwnBlock` and `ownFunctions` 2905–2946, `ownerOfFunction` 3291–3307 | `./blocks.js` | Who owns a new record, and the viewer's own records. Called from 1223, 1225 and 1229 as before. |
| 10 | `data/lists.ts` | `ListBlock` and `listFunction` 3309–3333, `PageBlock` and `pageFunction` 2360–2408, `FirstBlock` and `firstFunctions` 3237–3262, `CandidatesBlock` and `candidatesFunction` 2520–2556, `countFunction` 3614–3625, `ArticlesBlock` and `articleFunctions` 1866–1933, `PickBlock` and `pickFunctions` 1935–1992, `OptionsBlock` and `optionsFunctions` 2084–2149 | `./blocks.js`, `./helpers.js` (`withClause`, `firstPart`), `../names.js` | Every list-shaped read, each starting from `readScope` and `readable`. **Wait for #1752** (it changes `articleFunctions`). |
| 11 | `data/api.ts` | `ApiBlock` and `apiFunctions` 1566–1797, `PagedBlock` and `pagedConstants` 1994–2082, `COMPUTED_ROWS` 4061–4062 | `./blocks.js`, `./helpers.js` (`withClause`) | `COMPUTED_ROWS` moves with the only function that reads it, so no part imports it from data.ts. data.ts re-exports it. |
| 12 | `data/get.ts` | `GetBlock` and `getFunctions` 2587–2668 | `./blocks.js`, `./helpers.js`, `../formulas.js` (`aggregatedLists`) | One record as the viewer may read it. |
| 13 | `data/reviews.ts` | `ReviewsBlock` and `reviewFunctions` 1412–1512, `ReviewNotesBlock` and `reviewNotesFunction` 2558–2585 | `./blocks.js` | The file review's queue and veils. |
| 14 | `data/marks.ts` | `ThreadBlock` and `threadFunctions` 1799–1864, `SavedBlock` and `savedFunctions` 2487–2518 | (core and shared only) | One person's read marks and saved records. |
| 15 | `data/places.ts` | `relationTarget` 550–554, `placesOn` 556–561, `reserveElement` 563–581, `PlacesBlock` and `placesFunctions` 2996–3021 | `../auth.js` (`hasSignIn`), `./server-names.js` (`reserveNames`) | data.ts re-exports `placesOn` and `reserveElement`, and imports `relationTarget` for `modelModule` (324). |
| 16 | `data/create.ts` and `data/update.ts` | create.ts: `CreateBlock` and `createFunctions` 2701–2760, `InsertBlock` and `insertFunction` 3363–3518, `OrderLinesBlock` and `orderLines` 1514–1564, `VISITOR_ROWS` 4064–4065. update.ts: `UpdateBlock` and `updateFunction` 2762–2867, `WriteChecksBlock` and `writeChecksFunction` 3023–3209 | create.ts: `./blocks.js`, `../payments.js` (`describeCode`), `../formulas.js` (`aggregatedLists`). update.ts: `./blocks.js`, `./helpers.js` (`fits`), `./record-rules.js` (`withoutSystem`), `../formulas.js` (`withFormulasName`), `../occupies.js` (`movingKeys`) | `insertFunction` is still called at 1063, before the template, as now. `VISITOR_ROWS` moves with its only reader, and data.ts re-exports it. |
| 17 | `data/delete.ts`, `data/trash.ts`, `data/schema-module.ts` | delete.ts: `DeleteBlock` and `deleteFunctions` 2151–2290. trash.ts: `TRASH_SHOWN` 116–117, `TrashBlock` and `trashFunctions` 3650–3903. schema-module.ts: `modelSchemaModule` 119–183 | trash.ts and delete.ts: `./blocks.js`, `./helpers.js` (`withClause`). schema-module.ts: `../auth.js` (`hasSignIn`), `./fields.js` (`refinement`), `./record-rules.js` (`systemKeys`) | data.ts re-exports `modelSchemaModule` for generate.ts. Three commits. |

What stays in data.ts after step 17 is about 1300 lines; section 3 lists it. Each step from 8 on is its own pull request, or at most two steps in one, so each review stays readable.

## 3. What stays in data.ts, and what needs the sensitive route

### Stays

- **`modelModule` (198–533)**, with the helpers only it uses: `columnsOf` 100–108, `needsRecordOptions` 185–196 (`dataModule` reads it too), `localized` 589–616, `oursRoles` 4153–4167 and `isMessageModel` 4169–4180 (both of which `dataModule` reads too). It writes the sessions of every generated app: `currentViewer()` in every server function, and `writer()` (387–392) with `writeAllowed` and the request headers. It also writes the access of every page's buttons (`canCreate`, `canWrite`, `canDelete`, `canAdd`, the owner choices). It is one template of 336 lines whose parts are not declarations, so it does not come apart without new named pieces. #1764 skipped `detailRoute` and `SECTION_GENERATORS` for the same reason.
- **`dataModule` (665–1262)**. It builds the values several blocks read and holds the order the blocks are called in (section 2). #1739 explains why its remaining values cannot leave without a function that returns several values.
- **`importsFunction` (3520–3612)**. It must be the template's first call, and it reads `drizzle`, `others` and `labelledKinds` after the other blocks have filled them. Its definition could move, but keeping it beside `dataModule` keeps that order where a reader sees it. It also writes the access kit's import (3578).
- **`accessExports` (3335–3361)**. It writes `export const <model>Access: ModelAccess = …` (3348), the model's access rules themselves, along with `ours` and `REVIEWERS`. It is 27 lines; the gain from moving it is small, and the file reviewers know for access should keep it.
- The imports, the re-exports, and the `type Tx` line inside the template.

### Needs the sensitive route

Every step changes data.ts itself (lines leave it), and data.ts is on `scripts/sensitive-paths.txt`. So by the list, **every** step needs the approver's approve, or approving reads from two model families other than the author's. Steps 1–7 can be checked mechanically: lines out, the same lines in, nothing that writes a rule. For them the reader confirms the comparisons and the snapshot.

Steps 8–17 need more, because they carry the rules themselves. A reviewer should open each moved function beside main's and confirm the text is identical, rather than trusting a green snapshot alone. Each step also needs `scripts/gate.sh` to exit 0 on the local machine, not only CI. The reason: the snapshot is byte-exact only for the 15 examples, and section 4 lists the access branches no example reaches. Until step 0b is in, a slip in one of those branches would pass every check.

`modelSchemaModule` (step 17) also needs the sensitive route. It decides that a form never sets `ownerId` (153) and which owner fields may be left out (132–143).

## 4. How to prove each step changes nothing

### What already covers it

- **`generate.test.ts`'s snapshot** (`src/__snapshots__/generate.test.ts.snap`). For every example (15; `product` has no models), it records the hash and the full text of every generated file. That is 44 data modules, 44 model modules, 44 schema modules and `trash.server.ts` (crm). It must pass without `-u`, and `git diff --stat` must not show the `.snap` file. The determinism test beside it runs too.
- **`pnpm build` (`tsc -b`)** catches a missing import, an interface left behind, or a name both moved and kept.
- **The three comparisons #1764 ran after every commit**, against a build of main:
  - load order: every adapter module in main's build as the entry point, compared in the order main's modules are evaluated;
  - exports: data.js, generate.js and index.js compared with main's at run time, each name, each value and every function's text;
  - lines: every line of main's data.ts is in data.ts or its parts, as many times, imports aside.

  The lines comparison is the one that matters most here. The moved generators are not exported on main, so the exports comparison cannot see their text, but the lines comparison does. These scripts are not in the repository. Step 0b should commit them once (for example `scripts/split-compare.mjs`), since this is their fifth use and the readers of steps 8–17 need to run them themselves.
- **Tests that generate their own specs and check the output for substrings.** They catch a lost branch, but they are not byte-exact: `owner-shapes.test.ts` (address and through owners, visitors), `file-review.test.ts` (`veiled`), `rows-action.test.ts` (`canReadAll`), `document.test.ts` (`getIn`, `endLinks`), `record-rules.test.ts` (`loaded`), `public-where.test.ts`, `capacity.test.ts`, `delete-together.test.ts`, `thread.test.ts`, `sequence.test.ts`, `pay-link.test.ts`, `spec-combinations.test.ts`, `generator-cases.test.ts`.

### The gaps

I counted, over the snapshot's 44 data modules and 44 model modules, which of the generated branches appear at least once. These appear in **no** example, so the byte-exact guard does not cover them:

| Branch | Where it is generated |
|---|---|
| no sign-in at all, in a data module (`product`, the one `signIn: none` example, has no models) | `ownOrPublic` 2312–2313, `selectOwner` 1179, `given = values` 3394–3397, every `signedIn ? … : …` |
| address owner: `chooses`, `ownerFor` with the proof, `ownerLike`, `own` by proven address, `whose`; `ownerOptions` for an address | 1313–1361, 2925–2936, 312–319 |
| through owner: `own` through the parent | 2938–2943 |
| a required user owner: `ownerFor`'s refusal | 1370–1380 |
| a public create of an address-owned model (the cap counted from the audit log) | 2735 |
| a visitor refused by a required person field; a role's stage reset | 3440, 3511; 3448–3486 |
| pay to create: `askPayment`, the held record, the payment gate in `create`, `payHeldAt` in `readable`, the paid reservation, payments on `get` | 3493–3509, 2731, 2321, 353–359, 466–468 |
| thread read marks: `markRead`, `threadCounts`, `unread`, and `markRead` on `get` | 1808–1864, 453–455 |
| an optional reviewed field: `veiled` | 1471–1507, 859–861, 2662 |
| `canReadAll` (a custom action on rows) | 2888–2900 |
| documents sending links: `endLinks`, `removeCopies` | 2235, 2271, 3774–3778, 3844, 3885, 3891–3895 |
| a list's totals row | 2392–2397 |
| a rule naming a computed field (`loaded`) | 1037–1040, 2851, 3059 |

**The test to add first (step 0b): `src/data-shapes.test.ts`.** It generates a handful of small specs, mostly reusing the spec strings these tests already have (`owner-shapes`, `thread`, `file-review`, `pay-link`, `rows-action`, `record-rules`, `document`, `public-where`), plus one `signIn: none` app with references, a trash and a list page. For each spec it calls `generateApp` and puts the full text of every data module, model module and schema module (`src/generated/*.server.ts`, `*.schema.ts`, and the model's `.ts`) into `toMatchSnapshot()`, the way `generate.test.ts` does.

The specs should together reach every row of the table above. To check that they do, rerun the marker count on the new snapshot: every row should then appear at least once. This is a test-only change, so the gate runs only those tests. It goes in before step 1, so that every later step is compared against it.

The tests do not cover the app running. The gate's example apps run the generated access tests (`access-test.ts`), but for a change whose snapshot is unchanged the gate runs `booking` alone (docs/development.md, the gate's plan). That is enough here: if every generated file is byte-identical, a running app cannot differ.

## 5. Risks

**Load order.** data.ts loads ten adapter modules (1–96). Every part's imports are core, `../shared.js`, `../names.js`, `../occupies.js`, `../formulas.js`, `../payments.js` and `../auth.js`, which data.ts has already loaded before the parts, or another part. So no module loads earlier than on main. Three things can still break this, and #1751 hit the second:

- **A main import left with no value use.** After each step, check which of data.ts's main imports still has a value use. Today each of the ten keeps one through `modelModule`, `dataModule` or `importsFunction`, but check again after each step.
- **Biome turns an import into `import type`.** A type-only import loads nothing, so the module would then load later than on main. Keep a bare import beside it.
- **Biome sorts the parts in among main's imports.** The re-export placed between them prevents this.

**Circular imports.** Cycles already exist through data.ts:

- data → merge → data (`checksLoaded`, `hasLocks`)
- data → merge → actions → data
- data → outgoing → data (`fieldUi`)
- data → outgoing → api → actions → data
- data → payments → outgoing → data

They work because no module reads another's export at load time. Every top-level value in the parts is a literal or a function: `TRASH_SHOWN`, `TRASH_CONSTANTS`, `HIDE_REFS`, `COMPUTED_ROWS`, `VISITOR_ROWS`, `TEXT_MAX`, `timesName`, `fits`, `withClause`. Keep it that way: a part must not compute a top-level value from an import.

The importers (merge, actions, outgoing, calculators, the pages) keep importing from `./data.js` in this track. Pointing them at a leaf part (`data/fields.js`, `data/record-rules.js`) would later break the data ↔ merge and data ↔ outgoing cycles, but it changes load order. If it is done, it should be a separate change with its own comparison.

**No part may import `../data.js`.** That would make a new cycle with a temporal dead zone at run time: a part would read a const of a module still loading. It is the reason `COMPUTED_ROWS` and `VISITOR_ROWS` move with their only readers (steps 11 and 16).

**The formatter.** Adding `export` takes no moved declaration's first line over 100 characters. The only one near the limit is `localized` (597, 98 characters), and it stays in data.ts. Orphan doc comments sit at 100–103, 589–592 and 4073; the plan above says where each goes.

**Open pull requests that touch the file** (`gh pr list`, 11 open on 2026-12-10):

- **#1752** (T2917, a model's show window; open, marked SENSITIVE) changes data.ts in five places:
  - the list server function in `modelModule` (433–436);
  - `drizzle` (941);
  - `articleRows` (1897–1900);
  - `readFunctions` (2316–2370, the new `shown`, `onShow` and `reading`);
  - `importsFunction` (3578).

  It also changes the snapshot. Steps 1–7 touch none of those lines and can go before it. Steps 8 (`readFunctions`) and 10 (`articleFunctions`) should start only after #1752 has merged; otherwise its author has to move each hunk into `data/reads.ts` and `data/lists.ts` by hand. The line comparison would catch a hunk placed wrong, but not one dropped in a rebase. Since #1752 changes the read rule, the safer order is: #1752 first, then steps 8–17 on top of it.
- **#1764** (T2958, adapter splits of generate.ts and pages/record.ts; open) does not change data.ts. Its new `pages/record/trash.ts` imports `trashNames` from `../../data.js`, which the re-export keeps working. Its generate.ts imports the generators from `./data.js` and keeps doing so. Whichever of the two merges second must run the load-order comparison against the new main, because the module graph will have changed.
- No other open pull request touches data.ts or `scripts/sensitive-paths.txt`.

**Other things that name data.ts:**

- `scripts/benchmark-expensive-paths.mjs:104` hashes data.ts as evidence of the source a benchmark ran on. After the split that hash covers only part of the code. Add `packages/adapter-tanstack/src/data/` to its list in the last step.
- `docs/ARCHITECTURE.md:522` names `data` among the generator's modules. A line saying its blocks are under `data/` belongs in the last step. #1764 added `generate/` without one, so this is optional.
