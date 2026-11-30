import { expect, test } from "vitest";
import { contactMapProblems, frameAddress, frameHost, plusCode } from "./contact-map.js";
import type { ContentIR } from "./content.js";
import type { MapSetting } from "./context-file.js";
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
});

test("a map is refused without its source or its place", () => {
  const at = content({ at: { lat: 60.1, lon: 19.9 } });
  expect(contactMapProblems(ux, at, undefined, "ux")[0]?.message).toContain("no map source");
  expect(contactMapProblems(ux, content({}), keyed, "ux")[0]?.message).toContain("no place");
  expect(contactMapProblems(ux, at, byAddress, "ux")[0]?.message).toContain("{address}");
  expect(contactMapProblems(ux, at, keyed, "ux")).toEqual([]);
  expect(contactMapProblems(ux, content({ address: "Torggatan 1" }), byAddress, "ux")).toEqual([]);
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
});
