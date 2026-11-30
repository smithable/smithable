# A map in the contact section

Keep the address and **Open in Google Maps** together, including when a map is visible. The link opens directions only when the visitor follows it. The next default for a contact section with `map: true` is a street map drawn from a small file in the app’s own repository. The same default serves every region. An explicitly configured provider frame remains an option; activation of the hosted Google frame awaits review of its visitor wording.

## 1. What the visitor sees

The section shows the address as text and the link with the app’s own pin icon. Below them, the map shows nearby streets and a marker at the business’s confirmed point. It uses the app’s light and dark colours. Bound the pan and zoom controls to the neighbourhood covered by the file. On a phone the map fits the column, the address remains selectable and the credit remains visible. Give the map an accessible name, labelled controls and a way to scroll past it by touch or keyboard. Keep directions available when JavaScript is unavailable or drawing fails.

| Section configuration | Result |
| --- | --- |
| Address only, map off | Address and ordinary directions link |
| Map requested, current local extract available | Address, directions link and first-party map |
| Map requested, missing point, pending cut, or missing/stale extract | Address and link; Studio and the CLI explain what is needed |
| Explicit provider frame | Address and link plus the existing consent-before-load placeholder |

## 2. Inputs and export

The section’s `address` and `at: { lat, lon }` belong in `smithable.content.yml`. Whether to draw the map belongs in the section look in `smithable.ux.yml`. The app owner supplies or confirms the point when editing. An address edit invalidates its previous confirmation; even an unchanged point must be confirmed for the new address. Validate finite latitude and longitude and the cutter’s supported projection range. Generation and page views never geocode an address. Without a confirmed point the directions link can still search for the address.

Resolve an omitted source for `map: true` to a local extract. Preserve existing explicit `map.kind: frame` settings in `smithable.context.yml`, including their validation errors. The local fallback changes the present missing-source error only for the implicit first-party mode. A diagnostic names the section, reason and next action. Removing the map look disables the renderer. A contact with no address follows the existing kit behaviour for its remaining details.

**Proposed app asset contract.** Commit a versioned manifest, data and notices under `public/maps/contact/<section-key>/`. Derive the key from the page and section identifiers with a collision-free, path-safe encoding. The manifest identifies the schema, source edition, cutter version and settings, a digest of the confirmed address and point, bounds, and the data file’s checksum and byte length. Serve a fixed-schema UTF-8 JSON file of bounded geometries, road classes and plain-text labels. Keep the business marker in app content. Reject unexpected geometry types, invalid coordinates, excessive lengths or paths outside the asset directory. Serve labels as text.

Start with a street-scale cut around the point (a proposed 1 km radius bounding box) and a **4 MiB uncompressed cap per section**. Cap feature and vertex counts as well as bytes before drawing. An initial town demo measured 2,073,212 bytes raw and 426,874 bytes gzip. The cap is a proposed limit, not a town-wide coverage promise. Clip boundary features and preserve polygon holes and relevant connecting streets. For dense areas, simplify geometry and omit minor detail in a deterministic order, then reduce the extent down to a documented minimum covering the pin and its approach. Fall back to the address and link if that minimum cannot fit. Record the actual bounds for the renderer.

The CLI can generate an exported app using only its checked-in inputs. For the first release, a CLI project without a prepared extract uses the address and link and gets an actionable diagnostic. A project may copy in a valid extract with its matching manifest and notices. No hosted account, API key, regional database or cutter is needed to serve or regenerate the app. Regeneration preserves these project-owned inputs. Changing the point never moves a marker onto an older extract.

## 2.1 Explicit provider frame

Keep `ContactFrame` behind the existing explicit HTTPS frame configuration. Preserve its address, coordinate and offline Plus Code substitutions. A keyed frame obtains the key through the existing server path. A hosted key stays outside the app repository; a customer-operated export supplies its own key. The placeholder and pin load from the app. State who supplies the frame, offer equally prominent load and decline controls, and link to the app’s privacy notice. Only an affirmative click creates the iframe; declining while a key is in flight must win. **Hide map** removes the frame, and reloading asks again. Preserve its title, narrow sandbox and referrer policy (origin only for a keyed frame, otherwise no referrer). Keep its provider-specific attribution and the ordinary directions link.

## 3. Preparing the file

The hosted service would keep versioned regional OpenStreetMap PBF snapshots in object storage. A separate build worker reads the pinned snapshot, uses Osmium to select the neighbourhood and completes/clips geometries before writing the bounded JSON. The app receives only its extract and provenance. Snapshot refresh may start weekly; pin editions so a routine regeneration produces identical bytes. A new source edition becomes effective through an explicit recut.

Trigger a durable, debounced job when a map is enabled or the confirmed address or point changes. Identify work by project, section, input digest, source edition and cutter version. Start with one active cut across the service. Reuse an identical finished result on retry. Finish the expensive work outside the project mutation lock. Under that lock, recheck that the section still exists, still wants a local map and still has the same inputs. Publish manifest, data and licence notices together in one project revision. Discard superseded work. A crash or failure leaves the last complete revision intact; a mismatched map remains hidden. Undo restores the previous content and matching assets together.

There is currently no long-job queue or map source in the service. Measure a representative cut and a dense cut on the proposed worker before choosing production limits: include source retrieval, wall time, peak scratch space, output bytes and concurrent edit/retry behaviour. A small output does not establish a small peak disk requirement. Retain the directions-only experience while the first cut is pending.

## 4. Drawing the map in the generated app

Use Leaflet with the app’s own vector data, palette, marker and system fonts. The demo’s Leaflet 1.9.4 JS and CSS measured 162,358 bytes together, about 46 kB gzip. Measure the actual generated app’s incremental bundle as part of implementation. No tile server, remote style, image, sprite or glyph service is needed. The map creates no provider request or map-specific cookie, needs no provider consent prompt and adds no third-party CSP host. Keep outbound links ordinary anchors with prefetch and preconnect disabled. The explicit frame keeps its existing scoped `frame-src` allowance.

Use the existing conditional kit-file table in `packages/adapter-tanstack/src/generate.ts`. Compute the needed modes across the app’s contact sections. Emit `ContactMap`, its dynamic import, CSS and Leaflet dependency only for apps with a usable local map; keep the existing `ContactFrame` gate specific to frame sections. Loading another route should not download map data. On mounting the local section, load its renderer and fetch that section’s immutable asset from the app origin. Several sections may share one library while using different extracts. Generated runtime code imports no Smithable packages.

## 5. Attribution and redistribution

Display **© OpenStreetMap contributors** on the map in both themes and on narrow screens, linked to the OSM copyright page. Ship the derived extract under ODbL 1.0, identify the source edition and modifications in the manifest, and offer the actual machine-readable extract and licence from the map’s credits so downstream users can obtain them. Include the same data, notices and licence with an export. Keep the owner’s independently supplied address and pin separate from the OSM database. [OSM copyright](https://www.openstreetmap.org/copyright) · [OSMF interactive map attribution](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) · [ODbL §§4.2–4.6](https://opendatacommons.org/licenses/odbl/1-0/)

Retain Leaflet’s copyright notice, BSD-2-Clause conditions and disclaimer with distributed bundles. Draw the marker and map style in the kit using app theme tokens. System fonts require no font files in the export. If the implementation introduces bundled fonts, icons or a third-party style, include their licences and credit before distribution. [Leaflet licence](https://github.com/Leaflet/Leaflet/blob/v1.9.4/LICENSE)

## 6. The five questions (Architecture §2.4)

| Question | Answer |
| --- | --- |
| Common across apps? | Any contact section for a physical business can show an address, directions and a map. |
| Deterministic? | The project pins the point, source edition, cutter settings and asset checksum. |
| Reduces ambiguity or AI use? | A single fallback and explicit provenance remove the need for guessed locations or generated embed code. |
| Technology-neutral? | Content holds the location, UX asks for the map, the adapter chooses the renderer. |
| Better than custom code? | Exports preserve data, attribution, accessible controls and predictable network behaviour across apps. |

## 7. Proposed build order

1. **Contact kit:** ship the directions link beside the address and keep it when either map is visible.
2. **Engine and CLI:** implement the manifest contract, validation and explanation with offline fixtures, including an old explicit frame, an absent/stale asset and two contact sections.
3. **Hosted service:** prototype the regional cutter against that contract, measure resources and publish the selected limits. Add the durable job and atomic project update; exercise cancellation, retries, point changes, section removal and undo.
4. **Adapter and kit:** implement the theme-aware renderer and dependency gating. Compare link-only, frame-only and local-map bundles. Check CSP, attribution, keyboard and phone behaviour, missing data and first-party-only connections in a browser.
5. **Release:** generate and export a representative app, disconnect the service and exercise both themes and directions. Enable the first-party default after the hosted and standalone paths pass. Keep the explicit frame’s separate activation decision.
