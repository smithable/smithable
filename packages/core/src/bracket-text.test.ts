// A text with a bracket as a default and as a set value: in double quotes it is a text, in every
// place alike; without them it is a formula, and one that is mistyped is refused (T5091).
import { describe, expect, test } from "vitest";
import { validateSpec } from "./spec.js";

const PLACES = ["default", "shorthand", "set", "add", "payment", "incoming"] as const;
type Place = (typeof PLACES)[number];

/** A spec with `value` in one place, on a field of `type`. */
function read(place: Place, value: string, type = "string") {
  const at = (p: Place, other: string) => JSON.stringify(p === place ? value : other);
  const plain = type === "string" ? "x" : "2026-01-01";
  const note =
    place === "default"
      ? `{ type: ${type}, default: ${at("default", "")} }`
      : JSON.stringify(place === "shorthand" ? `${type} = ${value}` : type);
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Calls, currency: EUR }
models:
  Call: { fields: { title: string!, price: money!, state: open | paid, note: ${note}, logs: "Log[]" } }
  Log: { fields: { call: Call!, note: ${type} } }
actions:
  close: { on: Call, set: { note: ${at("set", plain)} }, add: { Log: { note: ${at("add", plain)} } } }
payments:
  paid: { on: Call, amount: price, when: { state: open }, paid: { set: { state: paid, note: ${at("payment", plain)} } } }
incoming:
  hook: { create: Call, set: { title: a, price: 1, note: ${at("incoming", plain)} } }
pages: { calls: { crud: Call } }
`,
  });
  return { ir, errors: diagnostics.filter((d) => d.severity === "error") };
}

describe.each(PLACES)("%s", (place) => {
  test("a text in double quotes is that text, its brackets too", () => {
    const { ir, errors } = read(place, '"Call back (mobile)"');
    expect(errors).toEqual([]);
    expect(JSON.stringify(ir)).toContain('{"kind":"text","value":"Call back (mobile)"}');
  });

  test("without them it is refused, and the hint says how it is written", () => {
    for (const value of ["Call back (mobile)", "Ring (now", "(mobile)"]) {
      const { errors } = read(place, value);
      expect(errors.map((e) => e.code)).toEqual(["invalid-formula"]);
      expect(errors[0]?.hint).toContain(`like '"Call back (mobile)"'`);
    }
  });

  test("a mistyped formula is still refused, with its own hint first", () => {
    const [error] = read(place, "TODYA()").errors;
    expect(error?.message).toContain("Unknown function TODYA.");
    expect(error?.hint).toMatch(/^Did you mean "TODAY"\? A value with a bracket is a formula\./);
    // Where no text fits, nothing is said of one.
    expect(read(place, "TODYA()", "date").errors[0]?.hint).toBe('Did you mean "TODAY"?');
    expect(read(place, "TODAY()", "date").errors).toEqual([]);
  });
});
