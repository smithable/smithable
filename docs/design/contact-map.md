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

The section’s `address` and `at: { lat, lon }` belong in `smithable.content.yml`. Whether to draw the map belongs in the section look in `smithable.ux.yml`. For a local map, the point-confirmation operation records a digest of the displayed address and coordinates alongside the point. Studio and the offline CLI offer the same operation. After a direct edit or for older content without that confirmation, ask the owner to confirm the displayed pair. A spelling correction can retain the point in the same edit; confirming it resumes the existing map immediately, including in an export. A move requires confirmation of the new point. Validate finite coordinates and the supported projection range. Generation and page views never geocode an address. Until confirmation, the directions link searches for the address.

Resolve an omitted source for `map: true` to a local extract. An explicit `map.kind: frame` in `smithable.context.yml` takes precedence even if a local extract exists; explain the selected source and omit the unused extract. Preserve existing frame-specific validation and substitutions. In implicit local mode, a diagnostic names the section, the reason for using the link alone and the next action. Removing the map look disables the renderer. A contact with no address follows the existing kit behaviour for its remaining details.

**Proposed app asset contract.** Keep project inputs under `assets/maps/contact/`, outside the public directory. Index the cut by its confirmed coordinates and requested extent, with the selected source edition, schema and cutter settings pinned in the manifest. The same geometry can serve a renamed section or another section at the same point. Page names, section names and address spelling do not enter the cut key. Store one selected manifest per spatial key in the project revision; the manifest records the actual bounds, content checksum, byte length, source edition and cutter version. An older pinned edition stays usable until an explicit refresh. An incompatible schema, a mismatched point/extent, or a corrupt asset produces a diagnostic and the link-only fallback.

Serve bounded geometries, road classes and plain-text labels from a versioned UTF-8 JSON schema. The business marker stays in app content. Validate geometry types, coordinates, feature and vertex counts, byte length, checksum and asset paths before publication. Emit only the validated assets and notices referenced by active local sections, into a clean generated output directory. Use the content digest in the emitted URL. Bind the expected digest to the generated section and check it before drawing, so a failed cache refresh cannot pair a new point with old bytes. Serve labels as text.

Start with a street-scale cut reaching a proposed 1 km north, south, east and west. Compute offsets in metres on WGS84, round bounds outwards at fixed precision, and split a box that crosses the antimeridian. Fall back to the link for bounds beyond the supported Web Mercator latitude (±85.0511°). Start with a **4 MiB uncompressed ceiling per extract**. An initial town demo measured 2,073,212 bytes raw and 426,874 bytes gzip. Clip boundary features and preserve polygon holes and relevant connecting streets. Simplify dense areas and omit minor detail in a deterministic order, then reduce extent down to a documented minimum covering the pin and its approach. Fall back to the link if that minimum cannot fit. Record the actual bounds for the renderer.

The CLI regenerates from checked-in inputs. An exported app whose point moves uses the address and link until the owner imports a matching manifest, extract and notices from a hosted recut or a local run of the same cutter against a pinned regional snapshot. The first release requires no built-in CLI cutter. Regeneration preserves project inputs and prunes obsolete files from generated output. No hosted account, key or regional database is needed to serve the generated app.

## 2.1 Explicit provider frame

Keep `ContactFrame` behind the existing explicit HTTPS frame configuration. Preserve its address, coordinate and offline Plus Code substitutions. A keyed frame obtains the key through the existing server path. A hosted key stays outside the app repository; a customer-operated export supplies its own key. The placeholder and pin load from the app. State who supplies the frame, offer equally prominent load and decline controls, and link to the app’s privacy notice. Only an affirmative click creates the iframe; declining while a key is in flight must win. **Hide map** removes the frame, and reloading asks again. Preserve its title, narrow sandbox and referrer policy (origin only for a keyed frame, otherwise no referrer). Keep its provider-specific attribution and the ordinary directions link.

## 3. Preparing the file

The hosted service would keep versioned regional OpenStreetMap PBF snapshots in object storage. On refresh, prepare spatially partitioned inputs with complete ways and the relation members needed for polygons. Cache by edition. Select intersecting cells, including boundary overlaps, deduplicate objects, assemble geometries and clip them to the requested bounds. Benchmark Osmium for snapshot preparation and bounded extraction. Weekly refresh is a candidate; regeneration always uses the project’s pinned inputs.

When a map is enabled or an address or point changes, resolve confirmation and first look for a matching extract. Queue a durable, debounced job only if a cut is needed. Identify the job by project, spatial key, selected edition and cutter version. Start with one active cut across the service. Reuse an identical finished result on retry. Finish expensive work outside the project mutation lock. Under the lock, recheck the active revision and that at least one active local section still requests that key and edition. Discard superseded work. Publish data, manifest and notices atomically as derived assets of the originating edit. Group publication with that edit in undo history, so one undo restores the prior selection and its assets. Undo, redo and branch changes must resolve the assets for their own revision; a late job cannot publish into another branch. While a cut is pending or fails, the address and directions remain usable.

There is currently no long-job queue or map source in the service. Measure a representative cut and a dense cut on the proposed worker before choosing production limits: include source retrieval, wall time, peak scratch space, output bytes and concurrent edit/retry behaviour. A small output does not establish a small peak disk requirement. Retain the directions-only experience while the first cut is pending.

## 4. Drawing the map in the generated app

Use Leaflet’s Canvas renderer with the app’s own vector data, palette, marker and system fonts. The cutter delivers sparse label anchors by zoom level; show only visible labels and suppress collisions. Redraw visible shapes and labels when the theme changes. Disable wheel zoom by default, preserve single-finger page scrolling and offer labelled zoom controls and a keyboard skip link. The demo’s Leaflet 1.9.4 JS and CSS measured 162,358 bytes together, about 46 kB gzip. Measure the actual generated app’s incremental bundle as part of implementation. No tile server, remote style, image, sprite or glyph service is needed. The map creates no provider request or map-specific cookie, needs no provider consent prompt and adds no third-party CSP host. Keep outbound links ordinary anchors with prefetch and preconnect disabled. The explicit frame keeps its existing scoped `frame-src` allowance.

Use the existing conditional kit-file table in `packages/adapter-tanstack/src/generate.ts`. Compute the needed modes across the app’s contact sections. Emit `ContactMap`, its dynamic import, CSS and Leaflet dependency only for apps with a usable local map; keep the existing `ContactFrame` gate specific to frame sections. Loading another route should not download map data. On mounting the local section, load its renderer and fetch that section’s immutable asset from the app origin. Several sections may share one library while using different extracts. Generated runtime code imports no Smithable packages.

## 5. Attribution and redistribution

Display **© OpenStreetMap contributors** on the map in both themes and on narrow screens, linked to the OSM copyright page. Ship the derived extract under ODbL 1.0, identify the source edition and modifications in the manifest, and offer the actual machine-readable extract and licence from the map’s credits so downstream users can obtain them. Include the same data, notices and licence with an export. Keep the on-map credit visible on phones and group the data download and licence in a compact credits link. Keep the owner’s independently supplied address and pin separate from the OSM database. [OSM copyright](https://www.openstreetmap.org/copyright) · [OSMF interactive map attribution](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines) · [ODbL §§4.2–4.6](https://opendatacommons.org/licenses/odbl/1-0/)

Retain Leaflet’s copyright notice, BSD-2-Clause conditions and disclaimer in an emitted third-party notices file linked from the credits, including in minified production builds. Draw the marker and map style in the kit using app theme tokens. System fonts require no font files in the export. If the implementation introduces bundled fonts, icons or a third-party style, include their licences and credit before distribution. [Leaflet licence](https://github.com/Leaflet/Leaflet/blob/v1.9.4/LICENSE)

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
4. **Adapter and kit:** implement the theme-aware renderer and dependency gating. Compare link-only, frame-only and local-map bundles. Measure initial draw, pan and theme redraw on a representative mid-range phone using a dense extract; set feature, vertex and label limits from those timings before enabling the default. Check CSP, attribution, keyboard and touch scrolling, missing data and first-party-only connections. Verify that renames and typo corrections reuse a cut, and disabled, removed or frame sections publish no local data.
5. **Release:** generate and export a representative app, disconnect the service and exercise both themes and directions. Enable the first-party default after the hosted and standalone paths pass. Keep the explicit frame’s separate activation decision.
