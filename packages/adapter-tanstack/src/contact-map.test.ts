import {
  applyOperation,
  MAP_CUT_SCHEMA,
  type MapCut,
  type MapSetting,
  sha256Hex,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const spec = `smithable: 0.1
app: { name: Workshop }
pages:
  home:
    route: /
    landing:
      hero: {}
      contact: {}
`;

const content = `smithableContent: 0.1
pages:
  home:
    contact:
      address: |
        Torggatan 1
        Mariehamn
      at: { lat: 47.36559, lon: 8.524997 }
`;

const keyed: MapSetting = {
  kind: "frame",
  frame: "https://maps.example.com/embed?q={pluscode}&key={key}",
  key: "MAP_KEY",
};

function generate(
  map: MapSetting | undefined,
  withLook: boolean,
  mapCuts?: Record<string, { cut: MapCut; data: string }>,
) {
  const { ir } = validateSpec({ path: "smithable.yml", text: spec });
  if (!ir) throw new Error("Invalid spec fixture");
  const { auth } = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  );
  const words = validateContent({ path: "smithable.content.yml", text: content }, ir);
  if (!auth || !words.content) throw new Error(JSON.stringify(words.diagnostics));
  const look = applyOperation({ spec, content }, "setSectionLook", {
    page: "home",
    section: "contact",
    key: "map",
    value: "true",
  });
  if (!look.ok || !look.files.ux) throw new Error("Cannot set map: true");
  const ux = validateUx({ path: "smithable.ux.yml", text: look.files.ux }, ir).ux;
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: words.content,
    ...(withLook ? { ux } : {}),
    ...(map ? { map } : {}),
    ...(mapCuts ? { mapCuts } : {}),
  });
  return (path: string) => files.find((f) => f.path === path)?.content;
}

test("a map: true section gets the provider's frame, its key from the server, its host in the policy", () => {
  const at = generate(keyed, true);
  const route = at("src/routes/index.tsx") ?? "";
  expect(route).toContain("<ContactFrame");
  expect(route).toContain('src="https://maps.example.com/embed?q=8FVC9G8F%2B6X&key={key}"');
  expect(route).toContain("keyed={() => mapKey()}");
  expect(at("src/generated/map-key.ts")).toContain("process.env.MAP_KEY");
  expect(at("src/kit/ContactFrame.tsx")).toContain(
    'referrerPolicy={keyed ? "strict-origin" : "no-referrer"}',
  );
  expect(at("src/kit/ContactFrame.tsx")).toContain(
    'sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"',
  );
  expect(at("src/routes/__root.tsx")).toContain('frame: ["https://maps.example.com"]');
  // The server's require-corp would block a provider's page: a page with a map embeds without it.
  expect(at("src/kit/security.ts")).toContain('{ "Cross-Origin-Embedder-Policy": "unsafe-none" }');
  // The key itself is never in the app's files.
  expect(route).not.toContain("MAP_KEY");
});

test("without the look or the setting, no frame, no kit file, no frame-src", () => {
  for (const at of [generate(keyed, false), generate(undefined, true)]) {
    expect(at("src/routes/index.tsx")).not.toContain("ContactFrame");
    expect(at("src/kit/ContactFrame.tsx")).toBeUndefined();
    expect(at("src/generated/map-key.ts")).toBeUndefined();
    expect(at("src/routes/__root.tsx")).not.toContain("frame:");
  }
});

test("generateApp itself refuses a map that is not valid: a key outside MAP_, code, a frame off the pattern", () => {
  for (const key of ["SESSION_SECRET", "MAP_A; globalThis.x"])
    expect(() => generate({ ...keyed, key }, true)).toThrow("MAP_");
  for (const frame of ["https://*.example.com/?q={pluscode}", "javascript:alert(1)//?q={pluscode}"])
    expect(() => generate({ kind: "frame", frame }, true)).toThrow("named host");
});

const data = '{"type":"FeatureCollection","features":[]}';
const sha = sha256Hex(data);
const cut: MapCut = {
  schema: MAP_CUT_SCHEMA,
  point: { lat: 47.36559, lon: 8.524997 },
  extent: 2000,
  bounds: { south: 47.356, west: 8.511, north: 47.375, east: 8.538 },
  asset: `${sha}.json`,
  sha256: sha,
  bytes: 40,
  source: { edition: "2026-11-30", licence: "ODbL-1.0" },
  cutter: "test",
};

test("a section with a local cut draws its own map: the data under its digest, the notices, no frame", () => {
  const at = generate(undefined, true, { "home/contact": { cut, data } });
  const route = at("src/routes/index.tsx") ?? "";
  expect(route).toContain("<ContactMap");
  expect(route).toContain(`src="/maps/${sha}.json"`);
  expect(route).toContain(`sha256="${sha}"`);
  expect(route).not.toContain("ContactFrame");
  expect(at(`public/maps/${sha}.json`)).toBe(data);
  expect(at("public/maps/NOTICES.txt")).toContain("Volodymyr Agafonkin");
  expect(at("public/maps/NOTICES.txt")).toContain("Open Database License 1.0");
  // Leaflet is imported by the drawer alone, which the light file loads only when shown.
  expect(at("src/kit/ContactMapDraw.tsx")).toContain('import L from "leaflet"');
  expect(at("src/kit/ContactMap.tsx")).toContain('lazy(() => import("./ContactMapDraw"))');
  expect(at("src/kit/ContactMap.tsx")).not.toContain("leaflet");
  // Nothing from another site: no frame-src, no provider in the policy.
  expect(at("src/routes/__root.tsx")).not.toContain("frame:");
  // Every app lists Leaflet (one install for a profile); only this one imports it.
  expect(JSON.parse(at("package.json") ?? "{}").dependencies.leaflet).toBe("1.9.4");
});

test("a named frame wins over a cut; without the look, nothing of the local map is emitted", () => {
  const cuts = { "home/contact": { cut, data } };
  const framed = generate(keyed, true, cuts);
  expect(framed("src/routes/index.tsx")).toContain("<ContactFrame");
  for (const at of [framed, generate(undefined, false, cuts), generate(undefined, true)]) {
    expect(at("src/routes/index.tsx")).not.toContain("<ContactMap");
    expect(at("src/kit/ContactMap.tsx")).toBeUndefined();
    expect(at("src/kit/ContactMapDraw.tsx")).toBeUndefined();
    expect(at(`public/maps/${sha}.json`)).toBeUndefined();
    expect(at("public/maps/NOTICES.txt")).toBeUndefined();
    expect(JSON.parse(at("package.json") ?? "{}").dependencies.leaflet).toBe("1.9.4");
  }
});

test("a digest that is not 64 hex characters names no file and draws nothing", () => {
  const bad = { ...cut, sha256: "../../src/x" };
  const at = generate(undefined, true, { "home/contact": { cut: bad, data } });
  expect(at("src/routes/index.tsx")).not.toContain("<ContactMap");
  expect(at("src/kit/ContactMap.tsx")).toBeUndefined();
  expect(at("public/maps/../../src/x.json")).toBeUndefined();
});

test("bytes that are not the digest's, or a shape the map does not draw, publish nothing", () => {
  const other = '{"type":"FeatureCollection","features":[{}]}';
  const odd = JSON.stringify({
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: {}, geometry: { type: "GeometryCollection", geometries: [] } },
    ],
  });
  for (const local of [
    { cut, data: other },
    { cut: { ...cut, sha256: sha256Hex(odd), asset: `${sha256Hex(odd)}.json` }, data: odd },
  ]) {
    const at = generate(undefined, true, { "home/contact": local });
    expect(at("src/routes/index.tsx")).not.toContain("<ContactMap");
    expect(at("src/kit/ContactMap.tsx")).toBeUndefined();
    expect(at(`public/maps/${local.cut.sha256}.json`)).toBeUndefined();
  }
});
