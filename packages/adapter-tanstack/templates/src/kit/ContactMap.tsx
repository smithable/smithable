// Smithable app kit: a contact section's own map (docs/design/contact-map.md §4 and §5). Drawn in
// the app from data the app serves itself: nothing is asked of any other site, so there is no
// notice to accept. The drawing code (Leaflet) loads only when the section is shown.

import { lazy, Suspense, useEffect, useId, useState } from "react";
import { w } from "./words";

const Draw = lazy(() => import("./ContactMapDraw"));

export function ContactMap({
  src,
  sha256,
  point,
  bounds,
  place,
}: {
  /** The data, on the app's own origin, named by its digest. */
  src: string;
  /** The data's SHA-256: the map draws nothing else. */
  sha256: string;
  point: { lat: number; lon: number };
  bounds: { south: number; west: number; north: number; east: number };
  place: string;
}) {
  const after = useId();
  // Leaflet needs a browser: the drawer loads only once the page runs there, never on the server.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return (
    <div data-kit="contact-map" className="space-y-2">
      <a
        href={`#${after}`}
        className="sr-only focus:not-sr-only focus:inline-block text-sm text-primary-text underline"
      >
        {w.mapPast}
      </a>
      <section
        aria-label={w.mapOf(place)}
        className="relative aspect-[4/3] w-full overflow-hidden rounded-lg border border-line bg-muted"
      >
        <Suspense fallback={null}>
          {mounted && (
            <Draw
              key={sha256}
              src={src}
              sha256={sha256}
              point={point}
              bounds={bounds}
              place={place}
            />
          )}
        </Suspense>
        {/* The credit stays on the map, in both themes and on phones (§5). */}
        <a
          href="https://www.openstreetmap.org/copyright"
          rel="noreferrer"
          className="absolute right-0 bottom-0 z-[500] rounded-tl bg-background/85 px-1.5 py-0.5 text-[11px] text-foreground"
        >
          {w.mapCopyright}
        </a>
      </section>
      <details className="text-xs text-muted-foreground">
        <summary className="inline-flex min-h-11 cursor-pointer items-center">
          {w.mapCredits}
        </summary>
        <ul className="space-y-1 pb-2">
          <li>
            <a href={src} download className="underline underline-offset-4">
              {w.mapData}
            </a>
          </li>
          <li>
            <a href="/maps/NOTICES.txt" className="underline underline-offset-4">
              {w.mapLicences}
            </a>
          </li>
        </ul>
      </details>
      <span id={after} tabIndex={-1} />
    </div>
  );
}
