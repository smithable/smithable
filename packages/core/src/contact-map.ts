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

/** A frame needs the place its address takes; never a silent fallback. */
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
    // No source in the context: a local cut, whose findings are warnings (mapSourceFindings).
    const missing = !map
      ? undefined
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

/** A local map's cut (docs/design/contact-map.md §2): its manifest's form and limits. */
export const MAP_CUT_SCHEMA = "smithable-map-cut/1";
/** Where a project keeps its cuts, outside public/: a manifest per point and extent, and its data. */
export const MAP_FOLDER = "assets/maps/contact";
/** The street-scale cut's reach from the point, north, south, east and west. */
export const MAP_EXTENT_METRES = 1000;
/** The ceiling for one cut's data, uncompressed. */
export const MAP_MAX_BYTES = 4 * 1024 * 1024;
/**
 * What one cut may draw (contact-map.md §7, step 4): an extract at these ceilings draws, pans,
 * zooms and changes theme with no task over 50 ms on a CPU slowed fourfold (T2024).
 */
export const MAP_MAX_FEATURES = 6000;
export const MAP_MAX_VERTICES = 30000;
export const MAP_MAX_LABELS = 40;
/** Web Mercator's supported latitude: beyond it, the link alone. */
const MERCATOR_LAT = 85.0511;

/** What a cut's features exceed of the drawing limits, or undefined when they fit. */
// Point markers are labels, counted as such; the other shapes are drawn on the canvas.
const DRAWN_GEOMETRIES = new Set([
  "Point",
  "LineString",
  "MultiLineString",
  "Polygon",
  "MultiPolygon",
]);

export function overMapLimits(features: unknown[]): string | undefined {
  if (features.length > MAP_MAX_FEATURES)
    return `${features.length} features, over ${MAP_MAX_FEATURES}`;
  let vertices = 0;
  let labels = 0;
  // A MultiPolygon nests four deep; anything deeper is not a geometry the map draws.
  const count = (c: unknown, depth: number): boolean => {
    if (!Array.isArray(c) || depth > 4) return false;
    if (typeof c[0] === "number") {
      vertices++;
      return true;
    }
    for (const inner of c) if (!count(inner, depth + 1)) return false;
    return true;
  };
  for (const f of features) {
    const feature = f as {
      geometry?: { type?: unknown; coordinates?: unknown };
      properties?: { name?: unknown };
    };
    const type = feature?.geometry?.type;
    if (typeof type !== "string" || !DRAWN_GEOMETRIES.has(type))
      return `a feature whose geometry is ${String(JSON.stringify(type ?? null)).slice(0, 40)}, which the map does not draw`;
    if (!count(feature.geometry?.coordinates, 1))
      return "a feature whose coordinates are not a geometry";
    if (feature?.geometry?.type === "Point" && typeof feature.properties?.name === "string")
      labels++;
  }
  if (vertices > MAP_MAX_VERTICES) return `${vertices} vertices, over ${MAP_MAX_VERTICES}`;
  if (labels > MAP_MAX_LABELS) return `${labels} labels, over ${MAP_MAX_LABELS}`;
  return undefined;
}

/** A cut the generator may publish: its data is the bytes its digest names, within the limits. */
export function drawableCut(local: { cut: MapCut; data: string } | undefined): boolean {
  if (!local || local.cut.sha256 !== sha256Hex(local.data)) return false;
  try {
    const features = (JSON.parse(local.data) as { features?: unknown }).features;
    return Array.isArray(features) && overMapLimits(features) === undefined;
  } catch {
    return false;
  }
}

/** A cut's manifest: what was cut, from where and by what, and the bytes it names. */
export interface MapCut {
  schema: typeof MAP_CUT_SCHEMA;
  point: { lat: number; lon: number };
  extent: number;
  bounds: { south: number; west: number; north: number; east: number };
  /** The data's file in MAP_FOLDER: its SHA-256 and .json, so the name changes with the bytes. */
  asset: string;
  sha256: string;
  bytes: number;
  source: { edition: string; licence: string };
  cutter: string;
}

/** A cut's key: the point and the extent alone, never a page, a section or the address. */
export const mapCutKey = (lat: number, lon: number, extent = MAP_EXTENT_METRES): string =>
  `${lat.toFixed(6)}_${lon.toFixed(6)}_${extent}m`;

/** The manifest's file for a point, relative to the project. */
export const mapCutPath = (lat: number, lon: number): string =>
  `${MAP_FOLDER}/${mapCutKey(lat, lon)}.json`;

/** A file as the host read it: its text, its length in bytes and its SHA-256 hex. */
export interface ReadFile {
  text: string;
  bytes: number;
  sha256: string;
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
// A manifest word is printed in diagnostics and --explain: short and one plain line.
const word = (v: unknown): v is string =>
  typeof v === "string" &&
  v.trim() !== "" &&
  v.length <= 120 &&
  ![...v].some(
    (c) => c < " " || c === "\u007f" || c === "\u0085" || c === "\u2028" || c === "\u2029",
  );

/** A manifest's text read as a cut, or what is wrong with it. */
export function readMapCut(text: string): { cut: MapCut } | { problem: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { problem: "its manifest is not JSON" };
  }
  const m = (raw ?? {}) as Record<string, unknown>;
  if (m.schema !== MAP_CUT_SCHEMA)
    return {
      problem: `its manifest's schema is ${(JSON.stringify(m.schema) ?? "nothing").slice(0, 60)}, not ${MAP_CUT_SCHEMA}`,
    };
  const point = (m.point ?? {}) as Record<string, unknown>;
  const bounds = (m.bounds ?? {}) as Record<string, unknown>;
  const source = (m.source ?? {}) as Record<string, unknown>;
  if (!finite(point.lat) || !finite(point.lon)) return { problem: "its manifest has no point" };
  if (!finite(m.extent) || m.extent <= 0) return { problem: "its manifest has no extent" };
  const { south, west, north, east } = bounds;
  if (
    !finite(south) ||
    !finite(west) ||
    !finite(north) ||
    !finite(east) ||
    south >= north ||
    south < -MERCATOR_LAT ||
    north > MERCATOR_LAT ||
    Math.abs(west) > 180 ||
    Math.abs(east) > 180 ||
    west === east
  )
    return { problem: "its manifest's bounds are not a box on the globe" };
  if (typeof m.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(m.sha256))
    return { problem: "its manifest's sha256 is not 64 lowercase hex digits" };
  if (m.asset !== `${m.sha256}.json`)
    return { problem: "its manifest's asset is not named by its sha256 (<sha256>.json)" };
  if (!Number.isInteger(m.bytes) || (m.bytes as number) <= 0)
    return { problem: "its manifest's bytes is not a whole number" };
  if (!word(source.edition) || !word(source.licence))
    return { problem: "its manifest names no source edition and licence" };
  if (!word(m.cutter)) return { problem: "its manifest names no cutter" };
  return { cut: m as unknown as MapCut };
}

/** Where a section's map comes from, or why it shows the address and its link alone. */
export type MapSource =
  | { kind: "frame"; host: string; unusedCut?: string }
  | { kind: "local"; manifest: string; cut: MapCut }
  | { kind: "link"; reason: string; next: string };

/**
 * A section's map source (docs/design/contact-map.md §2): an explicit frame in the context wins;
 * otherwise a local cut, used only when the point is confirmed for the address and its manifest
 * and bytes match it. Never a silent fallback: the link alone says why and what to do.
 */
export function mapSourceOf(
  place: { address?: string; at?: { lat: number; lon: number; confirmedFor?: string } },
  map: MapSetting | undefined,
  read: (file: string) => ReadFile | undefined,
): MapSource {
  const at = place.at;
  const manifest = at ? mapCutPath(at.lat, at.lon) : undefined;
  if (map)
    return {
      kind: "frame",
      host: frameHost(map),
      ...(manifest && read(manifest) ? { unusedCut: manifest } : {}),
    };
  const link = (reason: string, next: string): MapSource => ({ kind: "link", reason, next });
  const confirm = "confirm the point (setContactPlace <page> <section> <lat> <lon>)";
  if (!at || !manifest) return link("the section has no point", confirm);
  if (!place.address?.trim())
    return link("the section has no address", "write its address, then " + confirm);
  if (!isConfirmed(place))
    return link(
      at.confirmedFor
        ? "its point was confirmed for another address or point"
        : "its point is not confirmed",
      confirm,
    );
  if (Math.abs(at.lat) > MERCATOR_LAT)
    return link(
      "its point is beyond the map's latitude (±85.0511°)",
      "move the point if it is wrong; such a place shows the address and link",
    );
  const importCut = `import a cut for this point as ${manifest} with its data`;
  const file = read(manifest);
  if (!file) return link(`there is no cut for its point (${manifest})`, importCut);
  const parsed = readMapCut(file.text);
  if ("problem" in parsed) return link(`${manifest}: ${parsed.problem}`, importCut);
  const { cut } = parsed;
  if (cut.point.lat !== at.lat || cut.point.lon !== at.lon || cut.extent !== MAP_EXTENT_METRES)
    return link(`${manifest} is for another point or extent`, importCut);
  const { south, west, north, east } = cut.bounds;
  const inside = west <= east ? at.lon >= west && at.lon <= east : at.lon >= west || at.lon <= east;
  if (at.lat < south || at.lat > north || !inside)
    return link(`${manifest}'s bounds do not hold its point`, importCut);
  if (cut.bytes > MAP_MAX_BYTES)
    return link(`${manifest}'s data is over ${MAP_MAX_BYTES} bytes`, importCut);
  const data = read(`${MAP_FOLDER}/${cut.asset}`);
  if (!data) return link(`its data ${MAP_FOLDER}/${cut.asset} is missing`, importCut);
  if (data.bytes !== cut.bytes || data.sha256 !== cut.sha256)
    return link(`its data ${MAP_FOLDER}/${cut.asset} does not match its manifest`, importCut);
  let shape: unknown;
  try {
    shape = JSON.parse(data.text);
  } catch {
    shape = undefined;
  }
  const collection = shape as { type?: unknown; features?: unknown } | undefined;
  if (collection?.type !== "FeatureCollection" || !Array.isArray(collection.features))
    return link(`its data ${MAP_FOLDER}/${cut.asset} is not a feature collection`, importCut);
  const over = overMapLimits(collection.features);
  if (over) return link(`its data ${MAP_FOLDER}/${cut.asset} has ${over}`, importCut);
  return { kind: "local", manifest, cut };
}

/** Each map section's source, with the place it reads; for findings and --explain. */
export function mapSources(
  ux: UxIR | undefined,
  content: ContentIR | undefined,
  map: MapSetting | undefined,
  read: (file: string) => ReadFile | undefined,
): { page: string; section: string; source: MapSource }[] {
  return mapSections(ux).map(({ page, section }) => ({
    page,
    section,
    source: mapSourceOf(content?.pages[page]?.sections?.[section] ?? {}, map, read),
  }));
}

/**
 * The cuts the generator draws, by "<page>/<section>", with their data's text: only sections
 * whose source is local (a confirmed point, a matching manifest and data, no frame named).
 */
export function localMapCuts(
  sources: ReturnType<typeof mapSources>,
  read: (file: string) => ReadFile | undefined,
): Record<string, { cut: MapCut; data: string }> {
  const cuts: Record<string, { cut: MapCut; data: string }> = {};
  for (const { page, section, source } of sources) {
    if (source.kind !== "local") continue;
    const data = read(`${MAP_FOLDER}/${source.cut.asset}`);
    if (data?.sha256 === source.cut.sha256)
      cuts[`${page}/${section}`] = { cut: source.cut, data: data.text };
  }
  return cuts;
}

/** A line per map section saying where its map comes from (validate --explain). */
export const mapSourcesExplained = (sources: ReturnType<typeof mapSources>): string[] =>
  sources.map(({ page, section, source }) => {
    const which = `Map of ${section} on ${page}`;
    if (source.kind === "frame")
      return `${which}: the provider's frame from ${source.host || "its address"} (smithable.context.yml map)${source.unusedCut ? `; the cut ${source.unusedCut} is not used` : ""}.`;
    if (source.kind === "local")
      return `${which}: the local cut ${source.manifest} (${source.cut.source.edition}, ${source.cut.source.licence}).`;
    return `${which}: the address and its link alone, because ${source.reason}; to show the map, ${source.next}.`;
  });

/** A warning per map section that shows the link alone, naming the reason and the next step. */
export const mapSourceFindings = (
  sources: ReturnType<typeof mapSources>,
  file: string,
): Diagnostic[] =>
  sources.flatMap(({ page, section, source }) =>
    source.kind === "link"
      ? [
          {
            severity: "warning" as const,
            code: "map-link-only",
            message: `The map of ${section} on ${page} shows the address and its link alone: ${source.reason}.`,
            hint: `To show the map, ${source.next}.`,
            file,
            line: 1,
            column: 1,
          },
        ]
      : [],
  );
