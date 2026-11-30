# A map in the contact section (design)

From the business starter (T1937; Johan's words, 2026-11-30: "where they are (map)"). Today a
contact section shows its address with a "Show on map" link to OpenStreetMap's search: no third
party is called when the page opens, and nothing is drawn. This note proposes a drawn map. Nothing
is built before Fable's read; which tile source the hosted product uses is Johan's choice.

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
- "Open in a map app" stays beside it as an ordinary link, for directions.
- Without WebGL, or when the source does not load, the box falls back to the address and the
  link, with one line saying the map could not be shown.
- Without `map: true` the section is as today: the address and the link. With it, the point and a
  tile source are both required (§2); a section never falls back silently.

## 2. Where each part lives

| What | File | Why there |
| --- | --- | --- |
| The point: `at: { lat: 60.0973, lon: 19.9348 }` beside `address` | `smithable.content.yml` | It is the business's own fact, as its address and phone are, and changes with them. |
| Whether the section draws a map: `map: true` | `smithable.ux.yml`, the section's look | Presentation: the same content can show a link only. |
| The tile source (its style address and attribution) | `smithable.context.yml` | The only companion that may name a technology; a self-hosted app may name its own. |

Coordinates are given, never looked up: no geocoding at build or run time, so generation stays
deterministic and no address is sent anywhere. Studio may later offer to find the point once, as
an edit the person confirms; that is a separate step and not part of this.

Validation: `at` needs two finite numbers in range (lat −90..90, lon −180..180); `map: true`
without `at`, or without a tile source in the context, is refused with the reason; a tile source
must be an `https:` address.

## 3. The five questions (ARCHITECTURE §2.4)

| Growth question | Concrete reason |
| --- | --- |
| Common across applications? | Every starter with a place to visit (barbers, restaurant, painter's office, booking studio, the business starter) has an address and would show a map. |
| Deterministic? | Fixed inputs (a point, a source); one generated component; no lookup, no model. |
| Reduces ambiguity or AI use? | Without it, every app asks a model for a hand-written embed, each with its own privacy behavior. |
| Technology-neutral? | The spec and content hold a point; the library and the tile source are the adapter's and the context's. |
| Better than scoped text plus custom code? | The consent-before-load behavior and the attribution are easy to get wrong in custom code; one kit component gets them right once. |

## 4. Building it

- One kit component, `ContactMap`, loaded only after the click (a dynamic import), so the map
  library adds nothing to a page that never shows it. MapLibre GL is the candidate: open source
  (BSD-3), vector tiles, no key needed by the library itself.
- The generated app depends on the library, never on Smithable packages (rule 4). The component and
  the dependency go only into an app with a `map: true` section: `generate.ts` gates the kit file
  and the package entry, so no other app gets either (a new kit file otherwise goes into every
  app).
- The starters keep the map off (no `map: true`) until the hosted source is chosen.

## 5. Security headers

The kit already sets a Content Security Policy on the production app's pages
(`kit/security.ts`, `pageHeaders`), with allow lists the analytics setting extends today. An app
with `map: true` adds only the context's source host, and only these:

- `connect-src <host>`: the style, tiles, glyphs and sprites are fetched;
- `img-src <host> blob:`: sprites and raster tiles become images;
- `worker-src blob:`: the library runs its tile parsing in a worker made from a blob.

Fonts are glyph files fetched through `connect-src`, so `font-src` stays `'self'`. A
self-hosted source on the app's own host adds only `blob:` to `img-src` and `worker-src`. Every
other app's policy is unchanged.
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

Costs and the comparison of plans are kept in the private documents. Undecided.

## 7. Order

1. This note. 2. The component, source-agnostic, tested against a local stand-in for the tiles,
the starters unchanged. 3. The hosted source, by Johan's choice; then a starter may turn the map
on.
