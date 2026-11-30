# A map in the contact section (design)

From the business starter (T1937; Johan's words, 2026-11-30: "where they are (map)"). Today a
contact section shows its address with a "Show on map" link to OpenStreetMap's search: no third
party is called when the page opens, and nothing is drawn. This note proposes a drawn map. Nothing
is built before Fable's read; which tile source the hosted product uses is Johan's choice.

## 1. What the visitor sees

- In place of the map link, a box the width of the contact details with a still placeholder: the
  address, a pin and the button "Show map". Nothing outside the app is loaded until the visitor
  clicks it. The placeholder is the app's own markup, not a picture of a map.
- After the click, the map is drawn at the given point with one marker, zoomed to the street, with
  the tile source's attribution in its corner. The choice is kept for the visit only (no cookie,
  nothing stored), so the next page load is again without a third-party request.
- "Open in a map app" stays beside it as an ordinary link, for directions.
- Without coordinates, or when the app's context names no tile source, the section is as today:
  the address and the link.

## 2. Where each part lives

| What | File | Why there |
| --- | --- | --- |
| The point: `at: { lat: 60.0973, lon: 19.9348 }` beside `address` | `smithable.content.yml` | It is the business's own fact, as its address and phone are, and changes with them. |
| Whether the section draws a map: `map: true` | `smithable.ux.yml`, the section's look | Presentation: the same content can show a link only. |
| The tile source (its style address and attribution) | `smithable.context.yml` | The only companion that may name a technology; a self-hosted app may name its own. |

Coordinates are given, never looked up: no geocoding at build or run time, so generation stays
deterministic and no address is sent anywhere. Studio may later offer to find the point once, as
an edit the person confirms; that is a separate step and not part of this.

Validation: `at` needs both numbers in range (lat −90..90, lon −180..180); `map: true` without
`at` is refused with the reason; a tile source must be an `https:` address.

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
- The generated app depends on the library, never on Smithable packages (rule 4).
- Tests: the placeholder makes no request before the click (a browser step counting requests to
  other hosts), `--explain` names the source, the validation messages.

## 5. Tile sources

Terms must allow use by a hosted product serving many apps. To confirm against each source's
current terms before the choice:

- **openstreetmap.org's own tiles**: their tile usage policy is for light use, gives no promise of
  service, and asks heavy users to use another source. Not suitable as the hosted default.
- **Self-hosted vector tiles** (Protomaps' single-file format, served from our own storage): OSM
  data under the ODbL with attribution; no third party at all, the request stays with the app's
  own host. Fits the EU settings best.
- **OpenFreeMap**: free hosted OSM vector tiles without a key, run on donations.
- **Commercial hosts** (MapTiler, Stadia Maps, Thunderforest, among others): keys, quotas, terms
  per plan.

Costs and the comparison of plans are kept in the private documents. Undecided.
