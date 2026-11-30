import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { mapOf, mapProblemIn, validateContext } from "./context-file.js";

const check = (text: string) =>
  validateContext({ path: "smithable.context.yml", text }).map((d) => [d.line, d.message]);

test("smithable.context.yml is checked against its schema, each problem on its key", () => {
  expect(
    check("smithableContext: 0.1\nplugins: [newsletter]\npackages: { chart.js: 4.4.1 }\n"),
  ).toEqual([]);
  expect(check("smithableContext: 0.1\nplugins: newsletter\nstack: next\n")).toEqual([
    [2, 'smithable.context.yml: "plugins" must be a list.'],
    [3, 'smithable.context.yml: Unknown key "stack".'],
  ]);
  expect(check("adapter: tanstack\n")).toEqual([
    [1, 'smithable.context.yml: "smithableContext" is missing.'],
  ]);
  // A hand edit may not ask for a range, a tag or an address: builds would differ.
  expect(
    check("smithableContext: 0.1\npackages: { chart.js: latest, dayjs: ^1, luxon: 3.4 }\n"),
  ).toEqual([
    [2, 'smithable.context.yml: "packages.chart.js" must be an exact version like 4.4.1.'],
    [2, 'smithable.context.yml: "packages.dayjs" must be an exact version like 4.4.1.'],
    [2, 'smithable.context.yml: "packages.luxon" must be a string.'],
  ]);
});

test("an operation cannot leave smithable.context.yml invalid", () => {
  const spec = Object.values(
    import.meta.glob("../../../examples/crm/smithable.yml", {
      query: "?raw",
      import: "default",
      eager: true,
    }),
  )[0] as string;
  const context = "smithableContext: 0.1\nstack: next\n";
  const result = applyOperation({ spec, context }, "setPackage", {
    name: "dayjs",
    version: "1.11.13",
  });
  expect(result).toMatchObject({
    ok: false,
    message: "setPackage would make smithable.context.yml invalid.",
  });
});

test("a map's source names a host, a MAP_ key and the place-holders it knows", () => {
  const map = (m: string) => check(`smithableContext: 0.1\nmap: ${m}\n`).map(([, m]) => m);
  expect(map('{ kind: frame, frame: "https://maps.example.com/?q={pluscode}" }')).toEqual([]);
  expect(
    map('{ kind: frame, frame: "https://maps.example.com/?k={key}", key: SECRET }').join(),
  ).toContain("key");
  expect(map('{ kind: frame, frame: "https://*.example.com/?q={pluscode}" }')).not.toEqual([]);
  expect(map('{ kind: frame, frame: "https://maps.example.com/?y={lat}" }').join()).toContain(
    "{lat} and {lon} together",
  );
  expect(
    map('{ kind: frame, frame: "https://maps.example.com/?q={pluscode}&z={zoom}" }').join(),
  ).toContain("place-holder");
});

test("a map's address has no stray brace and no port beyond 65535", () => {
  const map = (m: string) =>
    check(`smithableContext: 0.1\nmap: ${m}\n`)
      .map(([, m]) => m)
      .join();
  expect(map('{ kind: frame, frame: "https://maps.example.com/?q={address}&z={zoom" }')).toContain(
    "place-holder",
  );
  expect(map('{ kind: frame, frame: "https://maps.example.com:99999/?q={address}" }')).toContain(
    "port",
  );
});

test("mapOf gives only a map every check passes; mapProblemIn says why", () => {
  const ctx = (m: string) => `smithableContext: 0.1\nmap: ${m}\n`;
  const good = ctx(
    '{ kind: frame, frame: "https://maps.example.com/?q={pluscode}&k={key}", key: MAP_KEY }',
  );
  expect(mapOf(good)?.key).toBe("MAP_KEY");
  expect(mapProblemIn(good)).toBeUndefined();
  for (const bad of [
    '{ kind: frame, frame: "https://maps.example.com/?q={pluscode}&k={key}", key: SESSION_SECRET }',
    '{ kind: frame, frame: "https://maps.example.com/?q={pluscode}&k={key}", key: "MAP_A;x" }',
    '{ kind: frame, frame: "https://*.example.com/?q={pluscode}" }',
    '{ kind: frame, frame: "https://maps.example.com/?y={lat}" }',
  ]) {
    expect(mapOf(ctx(bad))).toBeUndefined();
    expect(mapProblemIn(ctx(bad))).toBeTruthy();
  }
  expect(mapProblemIn("smithableContext: 0.1\n")).toBeUndefined();
});
