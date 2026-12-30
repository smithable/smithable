import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { isUpload, type SpecIR, storesFiles } from "./ir.js";
import { validateSpec } from "./spec.js";

// The `sound` field type (docs/design/sound.md §3).
const spec = (fields: string, rest = "") =>
  `smithable: 0.1\napp: { name: Tour }\nmodels:\n  Stop:\n    fields: { name: string!, ${fields} }\n${rest}pages:\n  stops: { crud: Stop }\n`;
const read = (text: string) => validateSpec({ path: "smithable.yml", text });

test("a sound is a stored file: never unique, no default, in no formula", () => {
  const good = read(spec("voice: sound"));
  expect(good.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const voice = (good.ir as SpecIR).models[0]?.fields.find((f) => f.name === "voice");
  expect(voice && [isUpload(voice), storesFiles(voice)]).toEqual([true, true]);
  for (const bad of ["voice: sound unique", 'voice: "sound = a.mp3"'])
    expect(read(spec(bad)).diagnostics.map((d) => d.code)).toContain("invalid-field");
  expect(
    read(spec('voice: sound, said: "string = UPPER(voice)"')).diagnostics.some(
      (d) => d.severity === "error",
    ),
  ).toBe(true);
});

test("adding one, and changing between file and sound, which loses nothing stored", () => {
  const change = (text: string, name: string, args: Record<string, unknown>) => {
    const result = applyOperation({ spec: text }, name, args);
    if (!result.ok) throw new Error(result.message);
    return result;
  };
  const added = change(spec("text: text"), "addField", {
    model: "Stop",
    field: "voice",
    type: "sound",
  });
  expect(added.files.spec).toContain("voice: sound");
  const to = (from: string, type: string) =>
    change(spec(`voice: ${from}`), "changeField", { model: "Stop", field: "voice", type });
  expect(to("file", "sound").destructive).toBe(false);
  expect(to("sound", "file").destructive).toBe(false);
  expect(to("sound", "files").destructive).toBe(true);
  expect(to("sound", "string").destructive).toBe(true);
});
