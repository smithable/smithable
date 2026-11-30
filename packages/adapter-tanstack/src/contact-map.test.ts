import {
  applyOperation,
  type MapSetting,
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

function generate(map: MapSetting | undefined, withLook: boolean) {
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
