# A map in the contact section (design)

From the business starter (T1937; Johan's words, 2026-11-30: "where they are (map)"). Today a
contact section shows its address with an "Open in Google Maps" link to Google Maps' search
(Johan, 2026-11-30, H292): a plain link, so nothing loads from Google before the visitor clicks,
and nothing is drawn. This note proposes a drawn map, from
one of two kinds of source: map tiles the app draws itself (§2), or a map provider's own page in a
frame (§2.1). Nothing is built before Fable's read; which source the hosted product uses is Johan's
choice (for global and relaxed EU apps, a provider's frame, once T1955 has checked it; §6).

## 1. What the visitor sees

- In place of the map link, a box the width of the contact details with a still placeholder: the
  address, a pin and the button "Show map". Nothing outside the app is loaded until the visitor
  clicks it. The placeholder is the app's own markup, not a picture of a map.
- The placeholder says who is contacted: a line under the button, "The map comes from
  <the source's host>", since the click sends the visitor's address (their IP) to that host. The
  sentence is content (`mapNotice` in the section's texts), with that default.
- After the click, the map is drawn at the given point with one marker, zoomed to the street, with
  the tile source's attribution in its corner. The choice is kept for the visit only (no cookie,
  nothing stored), so the next page load is again without a third-party request.
- "Open in Google Maps" stays under the address as an ordinary link, for directions.
- Without WebGL, or when the source does not load, the box falls back to the address and the
  link, with one line saying the map could not be shown.
- Without `map: true` the section is as today: the address and the link. With it, the point and a
  tile source are both required (§2); a section never falls back silently.

## 2. Where each part lives

| What | File | Why there |
| --- | --- | --- |
| The point: `at: { lat: 60.0973, lon: 19.9348 }` beside `address` | `smithable.content.yml` | It is the business's own fact, as its address and phone are, and changes with them. |
| Whether the section draws a map: `map: true` | `smithable.ux.yml`, the section's look | Presentation: the same content can show a link only. |
| The source: its kind, and for tiles their style address and attribution, for a frame its address | `smithable.context.yml` | The only companion that may name a technology; a self-hosted app may name its own. |

Coordinates are given, never looked up: no geocoding at build or run time, so generation stays
deterministic and no address is sent anywhere. Studio may later offer to find the point once, as
an edit the person confirms; that is a separate step and not part of this.

Validation: `at` needs two finite numbers in range (lat −90..90, lon −180..180); `map: true`
without the place it needs (`at`, or for a frame that takes an address, `address`), or without a
source in the context, is refused with the reason; a source must be an `https:` address.

### 2.1 Two kinds of source

```yaml
# smithable.context.yml
map:
  kind: frame            # or tiles; unsaid, from the app's region setting (below)
  frame: https://<the provider's embed address>
  tiles: { style: https://…/style.json, attribution: "© OpenStreetMap contributors" }
```

- **Tiles**: the app draws the map with its own component and a library (§4), from the style,
  tiles, fonts and sprites at the context's address.
- **Frame**: the provider's own map page in an `<iframe>`, with the place in its address. The app
  draws nothing; the provider's page draws the map, its marker and its attribution.
- The same placeholder, notice and click apply to both (§1): before the click there is no frame
  element at all, not a hidden one, and the notice names the frame's host. After the click the
  frame is made, with a title naming the place.
- **The frame's placeholder** says more than the host: who draws the map; that the provider gets
  the visitor's address on the net and the page's address, and may set cookies; and two equal
  choices, "Show map" and "Carry on with the address", the same size and weight. The text is
  content, with a default per kind the owner can change, and links to the app's privacy page.
- **Nothing of the provider before the click**, in any form: no thumbnail, font, preconnect or
  prefetch. The pin picture in the placeholder is the app's own.
- **After the click**, a visible "Hide map" removes the frame element; the map stays off for the
  rest of the visit.
- **The frame's attributes**: a `sandbox` with only what the map needs (scripts and same-origin
  for the provider's page, popups for its own "open in maps" link), and a referrer policy of
  `strict-origin` where the provider checks a key by the referrer (the origin only, never the
  path), else `no-referrer`. Both are tested.
- **What the owner gives**: the point (`at`), in both kinds. For a provider whose embed takes a
  Plus Code, the code is computed from `at` at generation (deterministic, no lookup), so no
  address search is sent; the address form stays as the fallback for a provider without one.
- **The key**: a hosted app uses the service's own key, given by the service's context and never
  written into the app's repository; an exported app needs the owner's own. `map: true` with a
  frame and no key, for a provider that needs one, is refused with the reason.
- A record of the visitor's agreement to load the map: undecided.
- **Which kind by default** (undecided: H288) follows from the app's region setting (the AI policy, rule 3): an app
  that keeps to the EU (`eu-only` and `local-only`, the Strict and Normal levels) takes tiles; one
  on `best-available` (global, and the Relaxed EU level) takes the frame. The explicit
  `map.kind` in the context overrides it, and `--explain` says which kind the section uses and
  why (`kind: frame, from the app's best-available policy`, or `kind: tiles, said in
  smithable.context.yml`). The default never names a provider by itself: the address comes from
  the context, or for the hosted product from the service's own context. The notice and the click
  apply to every app whatever its region.

## 3. The five questions (ARCHITECTURE §2.4)

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Every starter with a place to visit (barbers, restaurant, painter's office, booking studio, the business starter) has an address and would show a map. |
| Deterministic? | Fixed inputs (a point, a source); one generated component; no lookup, no model. |
| Reduces ambiguity or AI use? | Without it, every app asks a model for a hand-written embed, each with its own privacy behavior. |
| Technology-neutral? | The spec and content hold a point; the library and the tile source are the adapter's and the context's. |
| Better than scoped text plus custom code? | The consent-before-load behavior and the attribution are easy to get wrong in custom code; one kit component gets them right once. |

## 4. Building it

- For a frame, one small kit component, `ContactFrame`: the placeholder, then an `<iframe>`
  on the click. No library and no dependency.
- For tiles, one kit component, `ContactMap`, loaded only after the click (a dynamic import), so the map
  library adds nothing to a page that never shows it. MapLibre GL is the candidate: open source
  (BSD-3), vector tiles, no key needed by the library itself.
- The generated app depends on the library, never on Smithable packages (rule 4). The component and
  the dependency go only into an app with a `map: true` section: `generate.ts` gates the kit file
  and the package entry, so no other app gets either (a new kit file otherwise goes into every
  app).
- The starters keep the map off (no `map: true`) until the hosted source is chosen and checked.

## 5. Security headers

The kit already sets a Content Security Policy on the production app's pages
(`kit/security.ts`, `pageHeaders`), with allow lists the analytics setting extends today. An app
with `map: true` adds only the context's source host, and only these:

- `connect-src <host>`: the style, tiles, glyphs and sprites are fetched;
- `img-src <host> blob:`: sprites and raster tiles become images;
- `worker-src blob:`: the library runs its tile parsing in a worker made from a blob.

Fonts are glyph files fetched through `connect-src`, so `font-src` stays `'self'`. A
self-hosted source on the app's own host adds only `blob:` to `img-src` and `worker-src`.

A frame adds only `frame-src <the frame's host>`, and none of the three above: the provider's
page loads its own tiles inside the frame, under its own policy. Every other app's policy is
unchanged: no `frame-src` entry without a frame map.
- Before the click nothing names the source: no style, tiles, sprites or fonts, and no
  `preconnect`, `dns-prefetch` or prefetched chunk pointing at it; the directions link is an
  ordinary link with no prefetch.
- Generation is deterministic; the drawn map is not, since a hosted source may change its tiles
  or style at the same address. Self-hosted, the assets are pinned with the app.
- Tests: a fresh load and a reload make no connection to another host before the click (a browser
  step watching connections, not only requests), `--explain` names the source, the validation
  messages.

## 6. Tile sources

Terms must allow use by a hosted product serving many apps. To confirm against each source's
current terms before the choice:

- **The OpenStreetMap Foundation's tile services** (its raster and vector services have separate
  policies): for light use, with no promise of service, and heavy users are asked to use another
  source. Not suitable as the hosted default.
- **Self-hosted vector tiles** (a Protomaps basemap build as one PMTiles archive on our own
  storage, which must answer range requests with CORS): no third party only if the style, fonts and
  sprites are hosted with it. The attribution is the build's own (OSM under the ODbL, and Natural
  Earth or other sources some builds include); the ODbL's share-alike terms and the licences of
  the style, fonts and sprites are to be checked. Fits the EU settings best.
- **OpenFreeMap**: free hosted OSM vector tiles without a key, run on donations, with no promise
  of service; free access is not a right for a hosted product serving many apps. Its software can
  be self-hosted, which is then the option above.
- **Commercial hosts** (MapTiler, Stadia Maps, Thunderforest, among others): keys, quotas, terms
  per plan.

- **A map provider's frame** (Google's embed, for global and relaxed EU apps): the provider's
  terms, whether coordinates may be given, whether a key is needed, and what the click must say
  first: to confirm (T1955).

Costs and the comparison of plans are kept in the private documents. Undecided for the EU
settings.

## 7. Order

1. This note. 2. The frame component behind `map: true`, tested against a local stand-in page, with no hosted
key and no default switched on; the starters unchanged. The tiles component waits on H288. 3. The hosted source, by Johan's choice; then a starter may turn the map
on.
