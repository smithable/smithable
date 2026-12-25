import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";

const GOOD = `smithable: 0.1
app: { name: Shop }
models:
  Item:
    fields:
      name: string!
      kind: small | large
      note: text
pages:
  items: { crud: Item }
`;
const AUTH = "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n";
const swap = (text: string, from: string, to: string) => {
  if (!text.includes(from)) throw new Error(`not there: ${from}`);
  return text.replace(from, () => to);
};
const BROKEN = swap(GOOD, "small | large", "Small | large");
const files = (spec: string, more: Partial<ProjectFiles> = {}): ProjectFiles => ({
  spec,
  auth: AUTH,
  ...more,
});
const mend = (from: ProjectFiles, text: string) => applyOperation(from, "editSpec", { text });

test.each([
  ["a wrong value", BROKEN],
  ["YAML that cannot be read", swap(GOOD, "{ crud: Item }", "{ crud: Item")],
  ["an unknown key", `${GOOD}zebra: 1\n`],
])("a smithable.yml with %s is replaced by one without errors", (_, spec) => {
  const result = mend(files(spec, { lastValid: GOOD }), GOOD);
  expect(result).toMatchObject({ ok: true, destructive: false, files: { spec: GOOD } });
});

test("what a mend takes away is told from the last version without errors", () => {
  const without = swap(GOOD, "      note: text\n", "");
  const result = mend(files(BROKEN, { lastValid: GOOD }), without);
  expect(result).toMatchObject({
    ok: true,
    destructive: true,
    effects: [{ kind: "remove-field", model: "Item", field: "note" }],
  });
});

test("with no version without errors to compare with, a mend asks first and says why", () => {
  const result = mend(files(BROKEN), GOOD);
  expect(result).toMatchObject({ ok: true, destructive: true, effects: [] });
  expect(result.ok && result.description).toContain("what this takes away is not known");
});

test.each([undefined, GOOD])(
  "a mend that still has errors is refused with its own",
  (lastValid) => {
    const other = swap(GOOD, "note: text", "note: txet");
    const result = mend(files(BROKEN, lastValid ? { lastValid } : {}), other);
    expect(result).toMatchObject({ ok: false, message: "The new smithable.yml still has errors." });
    const messages = result.ok ? [] : result.diagnostics.map((d) => d.message).join("\n");
    expect(messages).toContain("txet");
    expect(messages).not.toContain("Small");
  },
);

test("no other operation, nor a part of the file, comes over a broken smithable.yml", () => {
  const from = files(BROKEN, { lastValid: GOOD });
  const says = { ok: false, message: expect.stringContaining("smithable.yml has errors") };
  for (const [op, args] of [
    ["addField", { model: "Item", field: "size", type: "int" }],
    ["editSpec", { path: ["app", "name"], value: "Store" }],
    ["editSpec", { file: "smithable.auth.yml", text: AUTH }],
  ] as const)
    expect(applyOperation(from, op, args)).toMatchObject(says);
});

test("a spec whose only fault is a name the app cannot take is compared with itself", () => {
  const spec = `${swap(GOOD, "{ crud: Item }", "{ crud: Item, actions: [return] }")}actions:\n  return: { on: Item, set: { kind: small } }\n`;
  const mended = spec.replaceAll("return", "returnItem");
  expect(mend(files(spec), mended)).toMatchObject({ ok: true, destructive: false, effects: [] });
  const without = swap(mended, "      note: text\n", "");
  expect(mend(files(spec), without)).toMatchObject({
    ok: true,
    destructive: true,
    effects: [{ kind: "remove-field", field: "note" }],
  });
  // Still not a spec other operations work on.
  const rename = applyOperation(files(spec), "renameAction", { from: "return", to: "sendBack" });
  expect(rename.ok).toBe(false);
});

const CONTENT = "smithableContent: 0.1\n";

test("a companion that had errors before a change is said to have had them", () => {
  const add = { model: "Item", field: "size", type: "int" };
  const zebra = files(GOOD, { content: `${CONTENT}zebra: 1\n` });
  const refused = applyOperation(zebra, "addField", add);
  expect(refused).toMatchObject({
    ok: false,
    message: "smithable.content.yml had errors before this change; fix them first.",
  });
  expect(!refused.ok && refused.diagnostics.map((d) => d.message).join()).toContain("zebra");
  // Mended by its own replacement, as before.
  const own = { file: "smithable.content.yml", text: CONTENT };
  expect(applyOperation(zebra, "editSpec", own).ok).toBe(true);
});

test("a change that breaks a companion is told of what it breaks alone", () => {
  const both = `${CONTENT}zebra: 1\nlion: 2\n`;
  const result = applyOperation(files(GOOD, { content: `${CONTENT}zebra: 1\n` }), "editSpec", {
    file: "smithable.content.yml",
    text: both,
  });
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining("would make") });
  const said = result.ok ? "" : result.diagnostics.map((d) => d.message).join("\n");
  expect(said).toContain("lion");
  expect(said).not.toContain('"zebra" in');
});

test("a companion whose YAML cannot be read is refused in words, and mended by its replacement", () => {
  const torn = files(GOOD, { content: `${CONTENT}app: { tagline: "x\n` });
  const add = { model: "Item", field: "size", type: "int" };
  expect(applyOperation(torn, "addField", add)).toMatchObject({
    ok: false,
    message: "smithable.content.yml had errors before this change; fix them first.",
  });
  const own = { file: "smithable.content.yml", text: CONTENT };
  expect(applyOperation(torn, "editSpec", own).ok).toBe(true);
});
