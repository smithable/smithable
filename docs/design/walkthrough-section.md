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
| Does it reduce ambiguity or generation work? | Moving “Handoff” carries its caption and sample check together. Changing the Tuesday session changes one example wherever it appears. Neither edit needs a new component or animation. |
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

The adapter should emit a section heading and one ordered list. Each list item contains a figure with a caption that gives the step heading and explanation, and the sample's three fields in reading order. Render all text into the initial document. Keep the samples legible at the page's text size, allow wrapping and use the theme's foreground and background pairs.

For `layered`, a wide, tall screen may show a sticky illustration beside the list. Its cards start close together and separate within that section as the visitor scrolls. Leave normal document scrolling and keyboard navigation alone. Treat the illustration as a decorative copy and hide that copy from assistive technology. Keep each original sample available in the list, including details such as the session's end time. The captions and examples must remain readable even when layered cards overlap.

Start with ordinary inline figures. Enhance only on screen, at least 60rem wide and 34rem tall, with room for the actual text, no reduced-motion preference, and support for the scroll-linked effect. When content wraps beyond the available space, keep the inline list readable and let the illustration yield space or disappear. Phones, short viewports, reduced motion, unsupported renderers and print get the flat list. Reading and scrolling require no JavaScript. No sample takes focus or performs an action.

## Editing and undo

Extend `addSection` for this kind to accept a title and two or three complete steps in one operation. Creating the section writes structure and content together. Extend `setSectionLook` with the two layout values for this kind. Resetting that choice removes the override.

Add one section-specific step operation. The editor sends the page, section, source revision and one action. A replace supplies a complete step at a zero-based index, an insert supplies a step and destination index, a remove supplies its index, and a move supplies its old and final indices. For example, to change the booking time, the editor opens step 1, retains its label, caption, context and value, changes the detail to `10:00–11:15`, and submits a replace. If the time in the caption also changes, save both fields in that replace. Refuse a stale revision, an out-of-range index, an incomplete step or a result outside two to three steps before writing any file.

The base language owns order. A move or removal applies the same permutation or deletion to each translated list in the same change. A translated list, when present, must cover every base position. To insert into a translated list, seed the new position with the base text for editing. A language-specific replace changes only the strings at its position. If the language inherits the whole list, materialize it from the base on first edit. The editor should show inherited or seeded copy for translation. One successful operation makes one history entry. Undoing the time edit restores the earlier detail, and undoing a move restores the previous order in every affected file.

## Implementation boundary and evidence

Current engine references below use `origin/main` at `8d7b007403d1`. The two starter examples were compared on the separate prototype revision. The YAML above is a proposed contract.

| Current behavior | File and line |
| --- | --- |
| The registered landing kinds include custom, gallery and media/text. Walkthrough would need a new kind. A kind option can select the kind under a different section name. | [patterns.ts:115](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/patterns.ts#L115), [patterns.ts:1384](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/patterns.ts#L1384) |
| The landing renderer imports a project's custom component. Both proofs use this path and define their steps in project code. | [landing.ts:599](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/adapter-tanstack/src/pages/landing.ts#L599), prototype [BookingGuide.tsx:5](https://github.com/smithable/smithable/blob/fb352461d8c6017e5b524b736f9b792fff9e98e6/examples/booking/src/custom/sections/BookingGuide.tsx#L5) and [ReleaseWalkthrough.tsx:5](https://github.com/smithable/smithable/blob/fb352461d8c6017e5b524b736f9b792fff9e98e6/examples/product/src/custom/sections/ReleaseWalkthrough.tsx#L5) |
| The editor can add a section of a named kind, write visible text by language and change the layout of a section. The current item operation accepts flat string maps and writes an items list. A nested figure and its ordered step need a typed edit. | [page-operations.ts:1243](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/page-operations.ts#L1243), [content-operations.ts:30](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/content-operations.ts#L30), [ux-operations.ts:864](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/ux-operations.ts#L864), [content-operations.ts:1098](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/content-operations.ts#L1098), [content-operations.ts:1140](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/core/src/sections/content-operations.ts#L1140) |
| An operation can carry the revision its editor opened. Undo records a revert and can refuse a conflicting later change. | [op.ts:108](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/cli/src/op.ts#L108), [undo.ts:308](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/cli/src/undo.ts#L308), [undo.ts:176](https://github.com/smithable/smithable/blob/8d7b007403d13ee4ba9042dc6d00528048d28e8b/packages/cli/src/undo.ts#L176) |

Both prototypes built. The booking walkthrough was exercised on desktop, phone, with reduced motion, with JavaScript disabled and in print. The product browser pass is pending. Before promotion, verify both examples in all five modes, two- and three-step layouts, reading order and zoom with long translated text, and a step edit, reorder and undo across languages.

Pictures, video, live records, forms, calls to action, arbitrary markup, custom animation timing and page-wide effects stay outside this section. The proposal covers a short explanation with a sample at each step. Experiences that need their own interaction can keep using custom code.
