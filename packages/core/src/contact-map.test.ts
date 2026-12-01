import { expect, test } from "vitest";
import {
  confirmationOf,
  contactMapProblems,
  frameAddress,
  frameHost,
  isConfirmed,
  plusCode,
} from "./contact-map.js";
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
  // A cell's edge stays in its own cell, not lost to floating point (1440003 units, not 1440002).
  expect(plusCode(0, 0.000375)).toBe("6FG22222+25");
});

test("a map is refused without its source or its place", () => {
  const at = content({ at: { lat: 60.1, lon: 19.9 } });
  expect(contactMapProblems(ux, at, undefined, "ux")[0]?.message).toContain("no map source");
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
