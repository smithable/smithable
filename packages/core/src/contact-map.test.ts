import { expect, test } from "vitest";
import {
  confirmationOf,
  contactMapProblems,
  frameAddress,
  frameHost,
  isConfirmed,
  MAP_CUT_SCHEMA,
  MAP_MAX_FEATURES,
  MAP_MAX_LABELS,
  MAP_MAX_VERTICES,
  mapCutPath,
  mapSourceFindings,
  mapSources,
  mapSourcesExplained,
  overMapLimits,
  plusCode,
  type ReadFile,
  readMapCut,
} from "./contact-map.js";
import type { ContentIR } from "./content.js";
import type { MapSetting } from "./context-file.js";
import { sha256Hex } from "./sha256.js";
import type { UxIR } from "./ux.js";

const ux = { pages: { home: { looks: { visit: { map: true } } } } } as unknown as UxIR;
const content = (section: Record<string, unknown>) =>
  ({ pages: { home: { sections: { visit: section } } } }) as unknown as ContentIR;
const keyed: MapSetting = {
  kind: "frame",
  frame: "https://maps.example.com/embed?q={pluscode}&key={key}",
  key: "MAP_KEY",
};
const byAddress: MapSetting = { kind: "frame", frame: "https://maps.example.com/?q={address}" };

test("Plus Codes match the reference encoder's", () => {
  expect(plusCode(47.36559, 8.524997)).toBe("8FVC9G8F+6X");
  expect(plusCode(20.3700625, 2.7821875)).toBe("7FG49QCJ+2V");
  expect(plusCode(-90, -180)).toMatch(/^22222222\+22$/);
  // A cell's edge stays in its own cell, not lost to floating point (1440003 units, not 1440002).
  expect(plusCode(0, 0.000375)).toBe("6FG22222+25");
});

test("a map is refused when its frame lacks the place its address takes", () => {
  const at = content({ at: { lat: 60.1, lon: 19.9 } });
  // No source in the context is a local cut: no refusal here, a warning from mapSourceFindings.
  expect(contactMapProblems(ux, at, undefined, "ux")).toEqual([]);
  expect(contactMapProblems(ux, content({}), keyed, "ux")[0]?.message).toContain("no place");
  expect(contactMapProblems(ux, at, byAddress, "ux")[0]?.message).toContain("{address}");
  expect(contactMapProblems(ux, at, keyed, "ux")).toEqual([]);
  expect(contactMapProblems(ux, content({ address: "Torggatan 1" }), byAddress, "ux")).toEqual([]);
  expect(contactMapProblems(ux, content({ address: "  " }), byAddress, "ux")[0]?.message).toContain(
    "{address}",
  );
  // An address and a Plus Code together need both.
  const both: MapSetting = {
    kind: "frame",
    frame: "https://maps.example.com/?q={address}&c={pluscode}",
  };
  expect(
    contactMapProblems(ux, content({ address: "Torggatan 1" }), both, "ux")[0]?.message,
  ).toContain("no place");
  // No section asks for a map: nothing to check.
  expect(contactMapProblems({ pages: {} } as unknown as UxIR, undefined, undefined, "ux")).toEqual(
    [],
  );
});

test("the frame's address is filled at generation, the key left to the server", () => {
  expect(frameAddress(keyed, { at: { lat: 47.36559, lon: 8.524997 } })).toBe(
    "https://maps.example.com/embed?q=8FVC9G8F%2B6X&key={key}",
  );
  expect(frameAddress(byAddress, { address: "Torggatan 1\nMariehamn" })).toBe(
    "https://maps.example.com/?q=Torggatan%201%2C%20Mariehamn",
  );
  expect(frameHost(keyed)).toBe("https://maps.example.com");
  // Only a named host goes into the security header: no wildcard, credentials or place-holder.
  for (const frame of [
    "https://*.example.com/x",
    "https://a@maps.example.com/x",
    "https://{key}.example.com/x",
    "https://maps.example.com;script-src/x",
  ])
    expect(frameHost({ kind: "frame", frame })).toBe("");
});

test("no port beyond 65535 reaches the security header", () => {
  expect(frameHost({ kind: "frame", frame: "https://maps.example.com:99999/x" })).toBe("");
  expect(frameHost({ kind: "frame", frame: "https://maps.example.com:8443/x" })).toBe(
    "https://maps.example.com:8443",
  );
});

test("a confirmation names the address and the point; a change to either no longer matches", () => {
  const address = "Storgatan 1\r\nMariehamn";
  const sum = confirmationOf(address, 60.0973, 19.9348);
  expect(sum).toMatch(/^[0-9a-f]{64}$/);
  expect(sum).toBe(confirmationOf("Storgatan 1\nMariehamn", 60.0973, 19.9348));
  const at = { lat: 60.0973, lon: 19.9348, confirmedFor: sum };
  expect(isConfirmed({ address, at })).toBe(true);
  expect(isConfirmed({ address: "Storgatan 2\nMariehamn", at })).toBe(false);
  expect(isConfirmed({ address, at: { ...at, lat: 60.0974 } })).toBe(false);
  expect(isConfirmed({ address, at: { lat: 60.0973, lon: 19.9348 } })).toBe(false);
});

// Offline fixtures (docs/design/contact-map.md §7 step 2): files as the host reads them.
const fileOf = (text: string): ReadFile => ({
  text,
  // The fixtures are ASCII: a character is a byte.
  bytes: text.length,
  sha256: sha256Hex(text),
});
const address = "Storgatan 1\nMariehamn";
const placed = (lat: number, lon: number, confirmed = true) => ({
  address,
  at: { lat, lon, ...(confirmed ? { confirmedFor: confirmationOf(address, lat, lon) } : {}) },
});
const data = '{"type":"FeatureCollection","features":[]}';
const cutFor = (lat: number, lon: number, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    schema: MAP_CUT_SCHEMA,
    point: { lat, lon },
    extent: 1000,
    bounds: { south: lat - 0.01, west: lon - 0.02, north: lat + 0.01, east: lon + 0.02 },
    asset: `${sha256Hex(data)}.json`,
    sha256: sha256Hex(data),
    bytes: data.length,
    source: { edition: "osm-2026-11-01", licence: "ODbL-1.0" },
    cutter: "fixture/1",
    ...over,
  });
const project = (files: Record<string, string>) => (file: string) =>
  file in files ? fileOf(files[file] as string) : undefined;
const withData = (files: Record<string, string>) =>
  project({ ...files, [`assets/maps/contact/${sha256Hex(data)}.json`]: data });
const one = (
  section: Record<string, unknown>,
  map: MapSetting | undefined,
  read: (f: string) => ReadFile | undefined,
) => mapSources(ux, content(section), map, read)[0]?.source;

test("a local cut is used only when the point is confirmed and the manifest and its data match", () => {
  const cut = mapCutPath(60.0973, 19.9348);
  expect(cut).toBe("assets/maps/contact/60.097300_19.934800_1000m.json");
  const good = withData({ [cut]: cutFor(60.0973, 19.9348) });
  expect(one(placed(60.0973, 19.9348), undefined, good)).toMatchObject({
    kind: "local",
    manifest: cut,
  });
  // Absent: no cut, then no data.
  expect(one(placed(60.0973, 19.9348), undefined, project({}))).toMatchObject({
    kind: "link",
    reason: `there is no cut for its point (${cut})`,
  });
  expect(
    one(placed(60.0973, 19.9348), undefined, project({ [cut]: cutFor(60.0973, 19.9348) })),
  ).toMatchObject({
    reason: expect.stringContaining("is missing"),
  });
  // Stale: another point in the manifest, bytes that changed, an older schema.
  for (const [files, reason] of [
    [{ [cut]: cutFor(60.0974, 19.9348) }, "another point or extent"],
    [{ [cut]: cutFor(60.0973, 19.9348, { bytes: 3 }) }, "does not match its manifest"],
    [{ [cut]: cutFor(60.0973, 19.9348, { schema: "smithable-map-cut/0" }) }, "schema"],
    [
      { [cut]: cutFor(60.0973, 19.9348, { asset: "../../secret.json" }) },
      "not named by its sha256",
    ],
    [{ [cut]: "{" }, "not JSON"],
    [
      { [cut]: cutFor(60.0973, 19.9348, { bounds: { south: 60, west: 19, north: 95, east: 20 } }) },
      "not a box",
    ],
    [
      { [cut]: cutFor(60.0973, 19.9348, { bounds: { south: 60, west: 19, north: 61, east: 19 } }) },
      "not a box",
    ],
  ] as const)
    expect(one(placed(60.0973, 19.9348), undefined, withData(files))).toMatchObject({
      kind: "link",
      reason: expect.stringContaining(reason),
    });
  // Data whose digest matches but which is no feature collection.
  const odd = "[1,2,3]";
  expect(
    one(
      placed(60.0973, 19.9348),
      undefined,
      project({
        [cut]: cutFor(60.0973, 19.9348, {
          asset: `${sha256Hex(odd)}.json`,
          sha256: sha256Hex(odd),
          bytes: odd.length,
        }),
        [`assets/maps/contact/${sha256Hex(odd)}.json`]: odd,
      }),
    ),
  ).toMatchObject({ reason: expect.stringContaining("not a feature collection") });
  // Data over a drawing limit: the link alone, saying which.
  const point = (name?: string) => ({
    type: "Feature",
    properties: name ? { name } : {},
    geometry: { type: "Point", coordinates: [19.93, 60.09] },
  });
  for (const [features, said] of [
    [Array.from({ length: MAP_MAX_FEATURES + 1 }, () => point()), "features, over"],
    [Array.from({ length: MAP_MAX_LABELS + 1 }, (_, i) => point(`n${i}`)), "labels, over"],
    [
      [
        {
          type: "Feature",
          properties: {},
          geometry: {
            type: "LineString",
            coordinates: Array.from({ length: MAP_MAX_VERTICES + 1 }, () => [19.93, 60.09]),
          },
        },
      ],
      "vertices, over",
    ],
  ] as const) {
    const big = JSON.stringify({ type: "FeatureCollection", features });
    expect(
      one(
        placed(60.0973, 19.9348),
        undefined,
        project({
          [cut]: cutFor(60.0973, 19.9348, {
            asset: `${sha256Hex(big)}.json`,
            sha256: sha256Hex(big),
            bytes: big.length,
          }),
          [`assets/maps/contact/${sha256Hex(big)}.json`]: big,
        }),
      ),
    ).toMatchObject({ kind: "link", reason: expect.stringContaining(said) });
  }
  expect(overMapLimits([point("a"), point()])).toBeUndefined();
  // Shapes the map does not draw, and coordinates nested past any geometry.
  expect(
    overMapLimits([{ type: "Feature", geometry: { type: "GeometryCollection", geometries: [] } }]),
  ).toContain("does not draw");
  expect(
    overMapLimits([
      { type: "Feature", geometry: { type: "LineString", coordinates: [[[[[[1, 2]]]]]] } },
    ]),
  ).toContain("not a geometry");
  // Not confirmed, or confirmed for another address: the link alone, and how to confirm.
  expect(one(placed(60.0973, 19.9348, false), undefined, good)).toMatchObject({
    reason: "its point is not confirmed",
    next: expect.stringContaining("setContactPlace"),
  });
  expect(
    one({ ...placed(60.0973, 19.9348), address: "Storgatan 2" }, undefined, good),
  ).toMatchObject({
    reason: "its point was confirmed for another address or point",
  });
});

test("an explicit frame wins over a local cut, as an old project's frame did", () => {
  const cut = mapCutPath(60.0973, 19.9348);
  const good = withData({ [cut]: cutFor(60.0973, 19.9348) });
  // An old frame project: at without confirmedFor, the frame unchanged.
  expect(one(placed(60.0973, 19.9348, false), keyed, project({}))).toEqual({
    kind: "frame",
    host: "https://maps.example.com",
  });
  const sources = mapSources(ux, content(placed(60.0973, 19.9348)), keyed, good);
  expect(sources[0]?.source).toMatchObject({ kind: "frame", unusedCut: cut });
  expect(mapSourcesExplained(sources)).toEqual([
    `Map of visit on home: the provider's frame from https://maps.example.com (smithable.context.yml map); the cut ${cut} is not used.`,
  ]);
  expect(mapSourceFindings(sources, "content")).toEqual([]);
});

test("two contact sections: each gets its own source; one point's cut serves both", () => {
  const two = {
    pages: { home: { looks: { visit: { map: true }, office: { map: true } } } },
  } as unknown as UxIR;
  const texts = {
    pages: {
      home: { sections: { visit: placed(60.0973, 19.9348), office: placed(59.33, 18.07, false) } },
    },
  } as unknown as ContentIR;
  const read = withData({ [mapCutPath(60.0973, 19.9348)]: cutFor(60.0973, 19.9348) });
  const sources = mapSources(two, texts, undefined, read);
  expect(sources.map((s) => [s.section, s.source.kind])).toEqual([
    ["visit", "local"],
    ["office", "link"],
  ]);
  expect(mapSourcesExplained(sources)[0]).toBe(
    "Map of visit on home: the local cut assets/maps/contact/60.097300_19.934800_1000m.json (osm-2026-11-01, ODbL-1.0).",
  );
  const findings = mapSourceFindings(sources, "smithable.content.yml");
  expect(findings.map((d) => [d.severity, d.code, d.message])).toEqual([
    [
      "warning",
      "map-link-only",
      "The map of office on home shows the address and its link alone: its point is not confirmed.",
    ],
  ]);
  // A renamed section at the same point reads the same cut: names are not in its key.
  const renamed = { pages: { home: { looks: { find: { map: true } } } } } as unknown as UxIR;
  const again = {
    pages: { home: { sections: { find: placed(60.0973, 19.9348) } } },
  } as unknown as ContentIR;
  expect(mapSources(renamed, again, undefined, read)[0]?.source.kind).toBe("local");
});

test("a manifest's long or multi-line words are refused, so nothing unbounded is printed", () => {
  const long = "x".repeat(121);
  for (const edition of [long, "a\nb"]) {
    const cut = cutFor(60.0973, 19.9348, { source: { edition, licence: "ODbL" } });
    expect(readMapCut(cut)).toMatchObject({ problem: expect.stringContaining("edition") });
  }
});

test("a manifest with no schema is a problem, not a throw", () => {
  expect(readMapCut("{}")).toMatchObject({ problem: expect.stringContaining("schema") });
});
