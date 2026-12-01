// A contact section's map (docs/design/contact-map.md): the checks across the ux, content and
// context files, and the frame's address filled in at generation, deterministically.

import type { ContentIR } from "./content.js";
import type { MapSetting } from "./context-file.js";
import type { Diagnostic } from "./diagnostics.js";
import { sha256Hex } from "./sha256.js";
import type { UxIR } from "./ux.js";

/** Each section whose look says map: true, by page and name. */
export function mapSections(ux: UxIR | undefined): { page: string; section: string }[] {
  return Object.entries(ux?.pages ?? {}).flatMap(([page, p]) =>
    Object.entries(p.looks ?? {})
      .filter(([, look]) => look.map === true)
      .map(([section]) => ({ page, section })),
  );
}

/** A map needs its place in the content and its source in the context; never a silent fallback. */
export function contactMapProblems(
  ux: UxIR | undefined,
  content: ContentIR | undefined,
  map: MapSetting | undefined,
  file: string,
): Diagnostic[] {
  return mapSections(ux).flatMap(({ page, section }) => {
    const texts = content?.pages[page]?.sections?.[section];
    const needsAddress = map?.frame.includes("{address}");
    const needsAt = map && /\{(pluscode|lat|lon)\}/.test(map.frame);
    const missing = !map
      ? `smithable.context.yml names no map source ("map: { kind: frame, frame: https://… }")`
      : needsAddress && !texts?.address?.trim()
        ? `its frame's address takes {address}, and the section has no address in smithable.content.yml`
        : needsAt && !texts?.at
          ? `the section has no place in smithable.content.yml ("at: { lat: …, lon: … }")`
          : undefined;
    return missing
      ? [
          {
            severity: "error" as const,
            code: "map-incomplete",
            message: `The map of ${section} on ${page}: ${missing}.`,
            hint: "Give the place and the source, or take map: true away.",
            file,
            line: 1,
            column: 1,
          },
        ]
      : [];
  });
}

/**
 * The owner's confirmation of an address and a point (docs/design/contact-map.md §2): the SHA-256
 * of the compact JSON array [address with LF line endings, lat, lon]. A changed address or a moved
 * point no longer matches, so the owner confirms again; nothing is inferred.
 */
export const confirmationOf = (address: string, lat: number, lon: number): string =>
  sha256Hex(JSON.stringify([address.replace(/\r\n?/g, "\n"), lat, lon]));

/** Whether a section's place is confirmed for the address it shows now. */
export const isConfirmed = (place: {
  address?: string;
  at?: { lat: number; lon: number; confirmedFor?: string };
}): boolean =>
  !!place.at?.confirmedFor &&
  place.at.confirmedFor === confirmationOf(place.address ?? "", place.at.lat, place.at.lon);

const CODE = "23456789CFGHJMPQRVWX";

/** The Open Location Code (Plus Code) of a point, ten digits: about 14 metres a side. */
export function plusCode(lat: number, lon: number): string {
  // Whole units of 1/8000 degree, the tenth digit's size, so each digit is an integer's; rounded
  // to six places first, as the reference encoder does, so a cell's edge is not lost to floating
  // point.
  const units = (v: number) => Math.floor(Math.round(v * 8000 * 1e6) / 1e6);
  let y = Math.min(units(Math.max(-90, Math.min(90, lat)) + 90), 180 * 8000 - 1);
  let x = units(lon + 180) % (360 * 8000);
  if (x < 0) x += 360 * 8000;
  let digits = "";
  for (let i = 0; i < 5; i++) {
    digits = `${CODE[y % 20]}${CODE[x % 20]}${digits}`;
    y = Math.floor(y / 20);
    x = Math.floor(x / 20);
  }
  return `${digits.slice(0, 8)}+${digits.slice(8)}`;
}

/**
 * The frame's address for a section: the place filled in, each part encoded; {key} stays for
 * the server, which fills it from its own setting (the key is never in the app's files).
 */
export function frameAddress(
  map: MapSetting,
  place: { at?: { lat: number; lon: number }; address?: string },
): string {
  const at = place.at;
  return map.frame
    .split("{pluscode}")
    .join(at ? encodeURIComponent(plusCode(at.lat, at.lon)) : "")
    .split("{lat}")
    .join(at ? String(at.lat) : "")
    .split("{lon}")
    .join(at ? String(at.lon) : "")
    .split("{address}")
    .join(encodeURIComponent((place.address ?? "").split("\n").join(", ")));
}

/** The frame's host, for the security header's frame-src. */
export const frameHost = (map: MapSetting) =>
  map.frame
    .match(/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]{1,5})?(?=[/?])/)?.[0]
    ?.replace(/^.*:(\d+)$/, (h, p) => (Number(p) > 65535 ? "" : h)) ?? "";
