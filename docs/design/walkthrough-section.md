# A walkthrough section

Status: proposed, not scheduled

A visitor choosing a first class wants to see how a class becomes a booking. A reader following a release wants to see how a scope decision becomes a handoff check and then a release note. In both cases the visitor needs an ordered explanation and a small example at each step. The proposed `walkthrough` section would let the author edit that explanation and choose whether its examples separate into layers as the page scrolls.

The request for “the website example that transitions into a layered view” motivates the layered presentation. “Everything matches the theme color” calls for the page's own surface, text and accent colors. “Some concepts can be worth including in other starters” is the reason to compare the release plan with a booking. The header, hero background, changes of background between sections and pictures crossing the page are separate design decisions.

## Does this belong in the DSL?

The [five questions in ARCHITECTURE §2.4](../ARCHITECTURE.md#24-growing-the-dsl) apply to the explanation as well as its presentation.

| Question | Evidence and consequence |
| --- | --- |
| Is it common across applications? | “Choose a class → Pick a session → Find your booking” and “Scope → Handoff → Release note” both pair each step with one concrete example. Two different starters justify a proposal. Demand beyond those two is still an open question. |
| Can it be implemented deterministically? | Source order fixes the reading order. Each step has the same five strings. Both layouts render the same list. Screen space, motion preference and display support decide whether the optional layers appear. |
| Does it reduce ambiguity or generation work? | Moving “Handoff” carries its caption and sample check together. Editing the session figure updates both its inline and illustrated copies. Neither edit needs a new component or animation. |
| Is it technology-neutral? | “Layered” describes how the examples appear. A renderer with only text or print can reproduce the complete explanation in order. The author supplies no scroll ranges, transforms or script. |
| Is it materially better than free text plus custom code? | Both prototypes have their own step arrays, card markup and fallback styling. One editable list would remove that duplication and give both starters the same undo and translation behavior. An interactive simulation still merits a custom section. |

## Source for the two starters

Each block contains three YAML documents, labeled with their destination files. Merge each fragment into its file at the indicated page. The two examples opt into layering. Omitting `layout` gives `stacked`.

**Booking** places the guide after the class list. Each figure shows a sample of what the visitor should look for.

```yaml
# smithable.yml
pages:
  home:
    landing:
      bookingGuide: { walkthrough: }
---
# smithable.content.yml
pages:
  home:
    bookingGuide:
      title: How to book a class
      steps:
        - label: Choose a class
          caption: Foundations teaches the basic postures in a 60-minute class.
          figure: { context: Class, value: Foundations, detail: "Beginner · 60 minutes" }
        - label: Pick a session
          caption: The schedule shows when that class meets. In this example, choose Tuesday at ten.
          figure: { context: Session, value: Tuesday, detail: "10:00–11:00" }
        - label: Find your booking
          caption: After you book, open My bookings to see the class and time together.
          figure: { context: My bookings, value: Foundations, detail: "Tuesday · 10:00" }
---
# smithable.ux.yml
pages:
  home:
    sections:
      bookingGuide: { layout: layered }
```

The empty kind option in the booking fragment selects a kind under another name. The product fragment uses the kind itself as the section name.

**Product** places the walkthrough after the hero. All three examples follow the same offline-reading feature.

```yaml
# smithable.yml
pages:
  home:
    landing:
      walkthrough: {}
---
# smithable.content.yml
pages:
  home:
    walkthrough:
      title: Follow a release from decision to delivery
      steps:
        - label: Scope
          caption: Save individual guides for offline reading. Shared collections wait for another release.
          figure: { context: Scope sheet, value: Offline guides, detail: "Include · Save to device" }
        - label: Handoff
          caption: Review opens a saved guide in airplane mode. Support repeats that check from Library.
          figure: { context: Handoff sheet, value: Airplane-mode check, detail: "Review → Support" }
        - label: Release note
          caption: Readers choose Save to device while connected, then open the saved guide from Library.
          figure: { context: Release note, value: Read a guide offline, detail: "Library · Saved guides" }
---
# smithable.ux.yml
pages:
  home:
    sections:
      walkthrough: { layout: layered }
```

Require a nonblank title and two or three ordered steps. Each step requires a nonblank label, caption and all three plain-text figure fields. The context names the kind of example, the value identifies it and the detail gives the reader a distinguishing fact. A figure is inert sample content. Only the layout varies, with the values `stacked` and `layered`.

## Reading and scrolling

The adapter should emit a section heading and one ordered list. Each list item has a step heading one level below the section heading (normally h3 below h2), its explanation in a paragraph, and an in-flow figure. Use the context as the figure caption, with the value and detail in separate text blocks. Render all text into the initial document. Keep the samples legible at the page's text size, allow wrapping and use the theme's foreground and background pairs.

For `layered`, a wide, tall screen may show a sticky illustration beside the list. Its cards start close together and separate within that section as the visitor scrolls. Leave normal document scrolling and keyboard navigation alone. Treat the illustration as a decorative copy and hide that copy from assistive technology. Keep each original sample available in the list, including details such as the session's end time. The illustration occupies its own column and never covers the list.

Start with ordinary inline figures. Enhance only on screen, at least 60rem wide and 34rem tall, with no reduced-motion preference and support for the scroll-linked effect. Give both grid columns a shrinkable minimum and wrap long words. The inline list grows to its content. Clip decorative transforms to the illustration column so neither zoom nor a long translation can obscure the original or widen the page. Phones, short viewports, reduced motion, unsupported renderers and print get the flat list. Reading and scrolling require no JavaScript. No sample takes focus or performs an action.

## Editing and undo

Extend `addSection` for this kind to accept a title and two or three complete steps in one operation. Creating the section writes structure and content together. Extend `setSectionLook` with the two layout values for this kind. Resetting that choice removes the override.

Add one step operation. The editor sends the page, section, project revision, optional language (defaulting to the base language) and one action. A replace supplies a complete step at a zero-based index, an insert supplies a step and destination index, a remove supplies its index, and a move supplies its old and final indices. For example, to switch the booking sample to Wednesday, replace step 1 with the revised caption and figure value together. Step 2's confirmation detail is separate authored copy and needs its own edit if the author wants the two examples to agree.

Edit the title through the existing language-aware `setText` operation. A missing translated title falls back to the base title. A base title edit preserves explicitly translated titles for independent editing. Setting or clearing the title affects only that key. Creating, normalizing or undoing a translated step list must preserve its sibling title.

Only the base language may insert, remove or move. Other languages may replace the strings at an existing index. In a translation file, an absent list inherits every step. A present list has the same length as the base list, with either a complete translation or a null (inherit) at each index. To restore inheritance, a translator may replace a step with null. On the first translation edit, fill the other positions with nulls. Remove a list whose entries are all null. Render an inherited step in the base language and mark its language in the output. A base insert adds a null at the same position in every translated list. Moves and removals permute or delete the corresponding positions. Creating the section needs no translated files.

Before replacing a base step, show which existing translations would become stale. Require a decision for each affected language in that operation: supply an updated translation, explicitly keep the current wording, or restore inheritance. An omitted decision leaves the operation unapplied. This keeps dates and times reviewable without erasing independently authored translations.

Under the project lock, compare the revision, validate the entire result, then apply all affected files as one history entry. A stale revision, out-of-range index, incomplete step or count outside two to three refuses the edit. A write failure must restore the pre-edit files. Undo restores the previous content and order across languages, including absence of a translation list before its first edit. Creating a stacked walkthrough and subsequently changing its layout make two entries: undo the layout choice to return to stacked, then undo creation to remove the section.

## Implementation boundary and evidence

Current engine references below use `origin/main` at `8d7b007403d1`. The two starter examples were compared on the separate prototype revision. The YAML above is a proposed contract.

| Current behavior | File and line |
| --- | --- |
| The registered landing kinds include custom, gallery and media/text. Walkthrough would need a new kind. A kind option can select the kind under a different section name. | [patterns.ts:115](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/patterns.ts#L115), [patterns.ts:1384](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/patterns.ts#L1384) |
| The landing renderer imports a project's custom component. Both proofs use this path and define their steps in project code. | [landing.ts:599](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/adapter-tanstack/src/pages/landing.ts#L599), prototype [BookingGuide.tsx:5](https://github.com/smithable/smithable/blob/fb352461d8c6017e5b524b736f9b792fff9e98e6/examples/booking/src/custom/sections/BookingGuide.tsx#L5) and [ReleaseWalkthrough.tsx:5](https://github.com/smithable/smithable/blob/fb352461d8c6017e5b524b736f9b792fff9e98e6/examples/product/src/custom/sections/ReleaseWalkthrough.tsx#L5) |
| The editor can add a section of a named kind, write visible text by language and change the layout of a section. The current item operation accepts flat string maps and writes an items list. A nested figure and its ordered step need a typed edit. | [page-operations.ts:1243](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/page-operations.ts#L1243), [content-operations.ts:30](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/content-operations.ts#L30), [ux-operations.ts:864](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/ux-operations.ts#L864), [content-operations.ts:1098](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/content-operations.ts#L1098), [content-operations.ts:1140](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/content-operations.ts#L1140) |
| An operation can carry the project revision its editor opened, which covers working source files and translations. Undo records a revert and can refuse a conflicting later change. | [project-revision.ts:6](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/cli/src/project-revision.ts#L6), [op.ts:108](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/cli/src/op.ts#L108), [undo.ts:308](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/cli/src/undo.ts#L308), [undo.ts:176](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/cli/src/undo.ts#L176) |

Both prototypes built. The booking walkthrough was exercised on desktop, phone, with reduced motion, with JavaScript disabled and in print. The product browser pass is pending. Before promotion, verify both examples in all five modes, two- and three-step layouts, reading order and zoom with long translated text, and a step edit, reorder and undo across languages.

Pictures, video, live records, forms, calls to action, arbitrary markup, custom animation timing and page-wide effects stay outside this section. The proposal covers a short explanation with a sample at each step. Experiences that need their own interaction can keep using custom code.
