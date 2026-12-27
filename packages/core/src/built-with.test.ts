// The footer's line "Built with Smithable" (docs/ARCHITECTURE.md §2.4, T4988).
import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { validateSpec } from "./spec.js";
import { validateUx } from "./ux.js";

const spec = `smithable: 0.1
app: { name: Site }
pages:
  home: { route: /, landing: { hero: } }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
const read = (text: string) => {
  if (!ir) throw new Error("no ir");
  return validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${text}` }, ir);
};

test("the line is there only when the file says true", () => {
  expect(read("").ux?.builtWith).toBeUndefined();
  expect(read("builtWith: false\n").ux?.builtWith).toBeUndefined();
  expect(read("builtWith: true\n").ux?.builtWith).toBe(true);
  expect(read("builtWith: Smithable\n").diagnostics).toHaveLength(1);
});

test("setBuiltWith on writes the key and off takes it away, the rest of the file kept", () => {
  const ux = "smithableUx: 0.1\n# Ours.\nchrome: dark\n";
  const on = applyOperation({ spec, ux }, "setBuiltWith", { value: "on" });
  if (!on.ok) throw new Error("setBuiltWith on was refused");
  expect(on.files.ux).toBe(`${ux}builtWith: true\n`);
  const off = applyOperation(on.files, "setBuiltWith", { value: "off" });
  expect(off.ok && off.files.ux).toBe(ux);
  expect(applyOperation({ spec, ux }, "setBuiltWith", { value: "maybe" }).ok).toBe(false);
  // A file that says false in its own hand: on changes that line, off takes it away.
  const no = "smithableUx: 0.1\nbuiltWith: false\nchrome: dark\n";
  const said = applyOperation({ spec, ux: no }, "setBuiltWith", { value: "on" });
  expect(said.ok && said.files.ux).toBe(no.replace("false", "true"));
  const gone = applyOperation({ spec, ux: no }, "setBuiltWith", { value: "off" });
  expect(gone.ok && gone.files.ux).toBe("smithableUx: 0.1\nchrome: dark\n");
});
