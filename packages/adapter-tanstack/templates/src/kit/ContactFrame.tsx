// Smithable app kit: a contact section's map from a provider's own page in a frame
// (docs/design/contact-map.md §2.1). Nothing of the provider is loaded before the visitor
// chooses it: no frame, no picture, no font, no preconnect. The choice lasts for the visit only
// (nothing stored), and "Hide map" takes the frame away again.

import { MapPin } from "lucide-react";
import { useRef, useState } from "react";
import { w } from "./words";

export function ContactFrame({
  src,
  host,
  place,
  keyed,
  privacy,
  notice,
  show,
  skip,
  hide,
}: {
  /** The frame's address with the place filled in; {key} where the server's key goes. */
  src: string;
  /** Who draws the map, as the notice names it. */
  host: string;
  /** The place, for the frame's title. */
  place: string;
  /** Fetches the provider's key from the server, when the address takes one. */
  keyed?: () => Promise<string>;
  /** The app's privacy page, linked from the notice. */
  privacy?: string;
  notice?: string;
  show?: string;
  skip?: string;
  hide?: string;
}) {
  const [state, setState] = useState<"asking" | "loading" | "shown" | "skipped" | "failed">(
    "asking",
  );
  const [address, setAddress] = useState("");
  // A visitor who carries on while the key is on its way has said no: the late key is dropped.
  const declined = useRef(false);
  const load = async () => {
    setState("loading");
    try {
      const key = keyed ? await keyed() : "";
      if (declined.current) return;
      if (keyed && !key) throw new Error("no key");
      setAddress(src.split("{key}").join(encodeURIComponent(key)));
      setState("shown");
    } catch {
      if (!declined.current) setState("failed");
    }
  };
  if (state === "skipped") return null;
  if (state === "failed")
    return (
      <p data-kit="contact-map" className="text-sm text-muted-foreground">
        {w.mapFailed}
      </p>
    );
  if (state === "shown")
    return (
      <div data-kit="contact-map" className="space-y-2">
        <iframe
          src={address}
          title={w.mapOf(place)}
          className="aspect-[4/3] w-full rounded-lg border-0"
          // Only what the provider's page needs to draw the map and open its own link.
          sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          // A key limited to the app's sites is checked by the referrer: the origin, never the path.
          referrerPolicy={keyed ? "strict-origin" : "no-referrer"}
          loading="lazy"
        />
        <button
          type="button"
          onClick={() => {
            setAddress("");
            setState("skipped");
          }}
          className="inline-flex min-h-11 items-center text-sm text-primary-text underline-offset-4 hover:underline"
        >
          {hide ?? w.mapHide}
        </button>
      </div>
    );
  return (
    <div
      data-kit="contact-map"
      className="flex flex-col items-start gap-3 rounded-lg border border-line bg-muted/40 p-5"
    >
      <MapPin aria-hidden className="size-6 text-primary-text" />
      <p className="text-sm">
        {notice ?? w.mapNotice(host)}
        {privacy && (
          <>
            {" "}
            <a href={privacy} className="text-primary-text underline underline-offset-4">
              {w.privacy}
            </a>
          </>
        )}
      </p>
      {/* Two equal choices: the same size and weight. */}
      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={state === "loading"}
          onClick={() => void load()}
          className="min-h-11 rounded-md border border-line px-4 text-sm font-medium"
        >
          {show ?? w.mapShow}
        </button>
        <button
          type="button"
          onClick={() => {
            declined.current = true;
            setState("skipped");
          }}
          className="min-h-11 rounded-md border border-line px-4 text-sm font-medium"
        >
          {skip ?? w.mapSkip}
        </button>
      </div>
    </div>
  );
}
