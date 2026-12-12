# A richer look through themes and scoped plugins

**Proposal.** Start with the product starter. A designer choosing “moving rays” for its hero should see the header, title and action together in the preview. The saved change should be one word in the hero’s existing field setting. A second page can keep a still background. The work of making the light, type and surfaces look good together belongs in the theme and the renderer. The product already uses this division for aurora. (examples/product/smithable.ux.yml:2–18)

## What the core owns

Keep a readable default theme, semantic colour pairs, type roles, page and section identity, inheritance, contrast diagnostics and reversible operations in core. A theme is data that coordinates those choices in both modes. Its author can reuse one theme across pages, tune its palette once and see which pages inherit it. A look plugin contributes a visible treatment that needs its own drawing rules or assets. For example, changing the ink colour uses a theme value. Drawing shafts of light behind that ink requires a renderer. (packages/core/src/theme.ts:156–175, packages/core/src/theme-style.ts:125–136, docs/design/look.md:206–227)

**Registration.** Extend the UX companion with an internal registry of treatments. Each entry supplies a stable value such as `rays`, the setting it belongs to (`field`), eligible targets, a label, a fallback and examples for the visual suite. The adapter supplies the matching renderer. Derive validation and Look panel options from the same entry. Reject duplicate ownership of a setting/value pair, an unavailable renderer or a selection outside its declared targets, with the path and the available choices. Existing project plugins expand or patch ordinary spec. Supporting a new UX value and adapter renderer requires this extension. Prove it with two internal effects before publishing a project interface. Project plugin declarations belong in the context companion and hosted projects use vetted plugins. (docs/ARCHITECTURE.md:408–436, packages/core/src/section-looks.ts:17–39)

**Scope and cost.** A page supplies defaults within its own frame. An explicit section choice wins for that section and an explicit off value suppresses an inherited effect. Resolve each setting once per target. Mount decoration beneath its content, inside a local stacking context, invisible to assistive technology and pointer events. Match both page and section identity so another page can reuse the same section name. Emit assets only for selected effects. (docs/design/smith-style-rules.md:40–52, packages/adapter-tanstack/templates/src/styles.css:154–178, docs/design/look.md:216–220)

| Treatment | First supported target and behaviour |
| --- | --- |
| Aurora | Register the existing rendering under its existing value. Preserve the supported hero, media/text and call-to-action sections, including the inverse band’s contrast check. (packages/core/src/section-looks.ts:30–51, packages/core/src/section-looks.ts:68, packages/core/src/theme.ts:680–702) |
| Moving rays | Add a second field value for a hero. Draw a bounded token-coloured wash over its actual surface, check text against the strongest wash and use a still composition for reduced motion. Keep the header and its actions on their own interactive layer. (packages/adapter-tanstack/templates/src/styles.css:149–174, packages/core/src/theme.ts:688–702) |
| WebGL background | Let a vetted renderer draw a named field such as ripples. Keep the technology in the adapter. Show a static rendition before loading the page-local canvas, retain it for reduced motion and restore it on context loss. Stop animation offscreen and dispose it on navigation. (docs/ARCHITECTURE.md:413–419, CLAUDE.md:34–38, packages/adapter-tanstack/templates/src/styles.css:154–175) |
| Glass cards | Preserve the existing theme choice. Offer a local override only on sections that render cards. Apply translucency to the card backplate so text, images and focus outlines retain full opacity. Choose a readable solid surface when blur is unavailable. (packages/core/src/theme-style.ts:98–109, packages/core/src/section-looks.ts:53–64, docs/design/smith-style-rules.md:58–65) |

## What a project saves

For the proposed rays option, the Look panel calls `setSectionLook home hero field rays`. The resulting excerpt from `smithable.ux.yml` is:

```yaml
pages:
  home:
    sections:
      hero: { layout: plain, field: rays }
```

The existing page selector establishes scope. Show the effective value and its source beside the control. “Inherited” removes the override through the operation, and project Undo restores the previous choice. Keep existing aurora and glass spellings readable indefinitely. Opening an older project performs no migration write. Apply shared theme edits through the existing theme checkpoint and show which pages share the theme. (packages/core/src/sections/ux-operations/landing.ts:77–96, docs/design/look.md:206–228, examples/product/smithable.ux.yml:7–14)

The UX file carries the preset and authored exceptions. Shared role assignments and palette values live once in the theme. Gradients, blur kernels, shaders, font paths, browser selectors and keyframes live in the renderer or asset catalogue. The Look panel offers finite controls and generates no free-form CSS. A designer wanting a new effect contributes a reusable entry. Apply the five DSL questions before adding a key. Fields recur across pages, render deterministically, give a request an unambiguous meaning, describe a visual result in any adapter and can be previewed, tested and undone as one operation. Individual shader parameters lack that case. (docs/ARCHITECTURE.md:147–157, CLAUDE.md:31–39, docs/design/smith-style-rules.md:50–71)

## Type that ships with the app

Extend the theme’s body, heading and label roles with optional card and wordmark faces. Paragraphs inherit body, card copy inherits body, card titles inherit heading, and a text logo inherits heading until a wordmark face is chosen. A logo image keeps its asset. Show each face in context with a long title, a paragraph, a narrow card and the actual wordmark. Keep body readability and supported-weight checks when a role inherits from another. (packages/core/src/theme-style.ts:8–77, docs/design/look-breadth.md:33–37, packages/core/src/section-looks.ts:39–46)

Grow the local catalogue where a starter demonstrates a missing face or script. Keep a versioned source, redistribution terms, required notices, coverage, weights and compressed byte size for each asset. Admit project-supplied local faces through the same checks. Studio can preview the catalogue. For export, resolve roles across all page themes, deduplicate identical files, include only needed styles and script subsets with fallback coverage, and ship notices beside the fonts. Measure the extra WOFF2 bytes for a proposed face and show the total for the starter. Serve same-origin assets with a system fallback so the first render and a detached build work offline once installed. (docs/design/look-breadth.md:16–37, CLAUDE.md:34–38)

## Learning from the studied site

Inspect the rendered page, its HTML structure, computed CSS and individual elements across widths and interaction states. For an overlapping header, for example, record where its background becomes opaque, which surface sits behind its links and whether focus stays visible over the hero. Turn those observations into a small visual target and implement it with our hooks, tokens and composition. Compare the result at the same width, with representative copy and imagery. (docs/design/look-gap.md:5–24, docs/design/look.md:102–119)

Record provenance and permitted uses for any code or asset proposed for reuse. Copy source, font files, video, photos or marks only with applicable permission and carry the required notices. Publicly readable CSS or HTML alone supplies no licence for line-by-line reuse. When permission is unknown, implement the observed behaviour independently and use original or cleared assets. Keep source material out of public fixtures and generated specs. (docs/ARCHITECTURE.md:681, docs/design/look-breadth.md:16–38)

## Starters and free-text builds

Art-direct one complete starter first. Judge the hero, header over the hero, following section and first narrow-screen card together. Match the hierarchy, contrast, image crop and type before adding motion. A working app needs the same care on lists and forms, where readable rows and focus matter more than a decorative field. Save the result as its theme, scoped choices and cleared media. (examples/product/smithable.ux.yml:6–18, docs/design/look-gap.md:15–34)

Reuse the existing closest-starter choice for a free-text site or app. Carry the starter theme to the generated project and map section exceptions only to compatible parts that actually exist in the draft. Offer a few authored variants, for example alternate accent palettes with verified light and dark pairs. Honour an explicit colour request first. Otherwise choose a variant deterministically from the normalized brief and starter revision and persist the resolved choice through operations. Rebuilding the project then gives the same look. With no close match, use the neutral starter and its readable default. (docs/ARCHITECTURE.md:661–677, packages/core/src/theme.ts:456–465, CLAUDE.md:32–36)

## How an option earns its place

Extend the existing theme sheet with one real fixture app and a case for every advertised option. Derive expected cases from registration and fail a cheap coverage check when a case is missing. In the rendered sheet, label each crop with the option, page, section and state. Include a neighbouring untreated section and a second page with the same section name to expose scope leaks. Include text and image cards, keyboard focus, light and dark surfaces, a narrow viewport and the still fallback where applicable. Freeze animated cases at a specified time and include a second frame when movement is the feature. (scripts/theme-sheet.mjs:1–7, docs/design/smith-style-rules.md:40–65)

Run the browser sheet when adding an option or changing its renderer, relevant tokens, fonts or fixtures. Capture every affected option once and reuse the images. A change to a shared renderer invalidates all its consumers. Use representative states and explicit interaction cases to cover every value without multiplying unrelated settings. First a session inspects readability, clipping, motion and containment and fixes defects. Then the human assistant delivers the same inspected sheet for the product owner's visual judgement. Keep the accepted images with their fixture and revision so the next round can show what changed. (scripts/theme-sheet.mjs:1–7, docs/design/look-breadth.md:105–115)

The first implementation decision can follow one comparison: the product hero with its existing aurora and with moving rays, each beside the header and next section. Retain the new option if it improves the complete page at phone and desktop sizes and the second page still renders as authored. That experiment exercises registration, inheritance, scoped generation and visual review before investing in a WebGL renderer. (examples/product/smithable.ux.yml:7–18, packages/adapter-tanstack/templates/src/styles.css:143–174)
