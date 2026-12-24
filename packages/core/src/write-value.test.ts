import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { EditError, YamlEditor, type YamlValue } from "./edit.js";
import { writeValue } from "./write-value.js";

/** The text after `value` is written at `loyalty`, which must then read back as `value`. */
function written(text: string, value: YamlValue): string {
  const yaml = new YamlEditor(text);
  writeValue(yaml, ["loyalty"], value);
  expect(parse(yaml.text).loyalty).toEqual(value);
  return yaml.text;
}

const block = `# Our shop
models:
  Customer: { fields: { name: string! } }   # people

# Points for the regulars
loyalty:   # the club
  # Who
  model: Customer   # who earns points
  level: tier       # the field that says how fast

  rates:  # points per krona
    gold: 2     # the best
    # Most have this one
    silver: 1   # the rest
  shown:
    # First the name
    - name   # on the card
    - tier   # beside it
    # The last
    - since  # small
  # End of the club
pages: { customers: { crud: Customer } } # one page
`;
const blockValue = {
  model: "Customer",
  level: "tier",
  rates: { gold: 2, silver: 1 },
  shown: ["name", "tier", "since"],
};

const flowText = `models: { Customer: { fields: { name: string! } } } # people
loyalty: { # the club
    model: Customer, # who earns points
    level: tier, # the field
    rates: { gold: 2, silver: 1 }, # per krona
    shown: [
      name, # on the card
      tier, # beside it
      since # small
    ] # the end
  } # done
pages: { customers: { crud: Customer } } # one page
`;

for (const [style, text] of [
  ["block", block],
  ["flow", flowText],
] as const) {
  describe(`writeValue in ${style} style`, () => {
    /** Writes the value and expects only these replacements in the text. */
    const expectOnly = (value: YamlValue, ...changes: [string, string][]) => {
      let want: string = text;
      for (const [from, to] of changes) {
        expect(want.split(from)).toHaveLength(2);
        want = want.replace(from, to);
      }
      expect(written(text, value)).toBe(want);
    };

    test("the same value changes nothing, also with its keys in another order", () => {
      expectOnly(blockValue);
      expectOnly(Object.fromEntries(Object.entries(blockValue).reverse()));
    });

    test("a text and a number are changed in their place", () => {
      expectOnly({ ...blockValue, model: "Member" }, ["model: Customer", "model: Member"]);
      expectOnly({ ...blockValue, rates: { gold: 3, silver: 1 } }, ["gold: 2", "gold: 3"]);
    });

    test("a renamed key keeps its place, and a change in its value too", () => {
      expectOnly({ ...blockValue, rates: { best: 2, silver: 1 } }, ["gold: 2", "best: 2"]);
      expectOnly({ ...blockValue, rates: { silver: 1, best: 2 } }, ["gold: 2", "best: 2"]);
      expectOnly({ ...blockValue, rates: { best: 5, silver: 1 } }, ["gold: 2", "best: 5"]);
      const { rates, shown, ...rest } = blockValue;
      expectOnly(
        { ...rest, points: { ...rates, gold: 4 }, shown },
        ["rates:", "points:"],
        ["gold: 2", "gold: 4"],
      );
    });

    test("a list item is changed as an item", () => {
      expectOnly(
        { ...blockValue, shown: ["name", "level", "since"] },
        style === "block" ? ["- tier", "- level"] : ["      tier", "      level"],
      );
    });

    test("a key is added after the last", () => {
      expectOnly(
        { ...blockValue, rates: { ...blockValue.rates, bronze: 0 } },
        style === "block"
          ? ["silver: 1   # the rest\n", "silver: 1   # the rest\n    bronze: 0\n"]
          : ["silver: 1 }", "silver: 1, bronze: 0 }"],
      );
      expectOnly(
        { ...blockValue, limit: { most: 9, per: ["day", "a, b"] } },
        style === "block"
          ? [
              "- since  # small\n",
              '- since  # small\n  limit:\n    most: 9\n    per: [day, "a, b"]\n',
            ]
          : ["] # the end\n", '], # the end\n    limit: { most: 9, per: [day, "a, b"] }\n'],
      );
    });

    test("a key is removed with its line", () => {
      const { level: _, ...value } = blockValue;
      expectOnly(
        value,
        style === "block"
          ? ["  level: tier       # the field that says how fast\n", ""]
          : ["    level: tier, # the field\n", ""],
      );
      expectOnly(
        { ...blockValue, rates: { gold: 2 } },
        style === "block"
          ? ["    # Most have this one\n    silver: 1   # the rest\n", ""]
          : [", silver: 1", ""],
      );
    });

    test("a list item is added where it belongs, and removed", () => {
      const list = style === "block";
      expectOnly(
        { ...blockValue, shown: ["name", "tier", "email", "since"] },
        list
          ? ["    # The last\n", "    - email\n    # The last\n"]
          : ["      since", "      email,\n      since"],
      );
      expectOnly(
        { ...blockValue, shown: ["name", "tier", "since", "email"] },
        list
          ? ["- since  # small\n", "- since  # small\n    - email\n"]
          : ["since # small\n", "since, # small\n      email\n"],
      );
      expectOnly(
        { ...blockValue, shown: ["name", "since"] },
        list ? ["    - tier   # beside it\n", ""] : ["      tier, # beside it\n", ""],
      );
      expectOnly(
        { ...blockValue, shown: ["name", "tier"] },
        list ? ["    - since  # small\n", ""] : ["      since # small\n", ""],
      );
    });
  });
}

describe("writeValue where the kind of a value changes", () => {
  test("a text becomes a mapping and the other way, with the comment on the key's line", () => {
    const text = "loyalty:\n  level: tier # how fast\n  model: Customer\n";
    const nested =
      "loyalty:\n  level: # how fast\n    field: tier\n    by: {}\n  model: Customer\n";
    const value = { level: { field: "tier", by: {} }, model: "Customer" };
    expect(written(text, value)).toBe(nested);
    expect(written(nested, { level: "tier", model: "Customer" })).toBe(text);
  });

  test("an empty value, a list and a mapping", () => {
    const text = "loyalty:\n  a:   # none yet\n  b: {} # b\n  c: [] # c\n  d:\n    - 1 # one\n";
    expect(written(text, { a: "x", b: { k: 1 }, c: [1, "y"], d: [] })).toBe(
      "loyalty:\n  a: x   # none yet\n  b: # b\n    k: 1\n  c: [1, y] # c\n  d: []\n",
    );
    expect(written("loyalty: { a, b:, c: 1 }\n", { a: 1, b: "x", c: null })).toBe(
      "loyalty: { a: 1, b: x, c: null }\n",
    );
    expect(written("loyalty: Customer # who\n", "Member")).toBe("loyalty: Member # who\n");
  });

  test("a text over several lines", () => {
    const text = "loyalty:\n  text: |\n    One\n    two\n\n  # The model\n  model: A\n";
    expect(written(text, { text: "One", model: "A" })).toBe(
      "loyalty:\n  text: One\n\n  # The model\n  model: A\n",
    );
    expect(written(text, { text: "a\nb", model: "A" })).toContain('  text: "a\\nb"\n\n  # The');
  });
});

describe("writeValue in lists of mappings", () => {
  const text = `loyalty:
  - model: Customer # c
    # How fast
    level: tier     # l
  # The orders
  - model: Order    # o
`;

  test("a value and a key inside an item", () => {
    expect(written(text, [{ model: "Member", level: "tier" }, { model: "Order" }])).toBe(
      text.replace("Customer", "Member"),
    );
    expect(written(text, [{ level: "tier" }, { model: "Order", level: "size" }])).toBe(
      `loyalty:
  - # How fast
    level: tier     # l
  # The orders
  - model: Order    # o
    level: size
`,
    );
  });

  test("an item before, between and after, and several removed", () => {
    const [first, second] = parse(text).loyalty;
    const added = written(text, [{ a: 1, b: { c: 2 } }, first, "x", second, null]);
    expect(added).toBe(
      text
        .replace("  - model: C", "  - a: 1\n    b:\n      c: 2\n  - model: C")
        .replace("  # The orders", "  - x\n  # The orders")
        .concat("  - null\n"),
    );
    expect(written(added, [first, second])).toBe(text);
  });

  test("after an item left empty", () => {
    const text = "loyalty:\n  a:\n    - 1\n    - # none\n# The pages\npages: {}\n";
    expect(written(text, { a: [1, null, 2], b: 3 })).toBe(
      text.replace("- # none\n", "- # none\n    - 2\n  b: 3\n"),
    );
    expect(written(text, { a: 1 })).toBe("loyalty:\n  a: 1\n# The pages\npages: {}\n");
  });

  test("lists in lists", () => {
    expect(written("loyalty:\n  - - a # a\n    - b # b\n", [["x", "a", "b", "c"]])).toBe(
      "loyalty:\n  - - x\n    - a # a\n    - b # b\n    - c\n",
    );
    expect(written("loyalty:\n  - - a # a\n    - b # b\n", [["b"]])).toBe(
      "loyalty:\n  - - b # b\n",
    );
    expect(written("loyalty: [[a, b], { k: 1 }, m: 1]\n", [["b"], { k: 2 }, { m: 2 }])).toBe(
      "loyalty: [[b], { k: 2 }, { m: 2 }]\n",
    );
  });
});

describe("writeValue keeps the YAML sound", () => {
  test("keys that are quoted or numbers, and texts that need quotes", () => {
    expect(written('loyalty: {"a":1,"b":"x"}\n', { c: 1, b: "y, z" })).toBe(
      'loyalty: {"c":1,"b":"y, z"}\n',
    );
    expect(written("loyalty:\n  2024: a # y\n  2025: b\n", { 2024: "c", 2026: "b" })).toBe(
      'loyalty:\n  2024: c # y\n  "2026": b\n',
    );
    expect(written("loyalty:\n  a: x\n", { a: "yes: no # maybe" })).toBe(
      'loyalty:\n  a: "yes: no # maybe"\n',
    );
  });

  test("commas and comments in brackets", () => {
    expect(written("loyalty: [a, b,]\n", ["a", "b", "c"])).toBe("loyalty: [a, b, c]\n");
    expect(written("loyalty: [a, # one, two\n  b]\n", ["b"])).toBe("loyalty: [ # one, two\n  b]\n");
    expect(written("loyalty: [a, # one,\n  b]\n", ["a"])).toBe("loyalty: [a, # one,\n  ]\n");
    expect(written("loyalty: [\n  a, # a\n  b, # b\n  ]\n", ["a", "b", "c"])).toBe(
      "loyalty: [\n  a, # a\n  b, # b\n  c,\n  ]\n",
    );
  });

  test("a file without a last line break", () => {
    expect(written("loyalty:\n  a: 1 # one", { a: 1, b: 2 })).toBe(
      "loyalty:\n  a: 1 # one\n  b: 2",
    );
  });

  test("an alias gets a value of its own, and one that would change elsewhere is refused", () => {
    const text = "models: &m [a] # m\nloyalty:\n  one: *m # 1\n  two: *m\n";
    expect(written(text, { one: ["a", "b"], two: ["a"] })).toBe(
      text.replace("one: *m", "one: [a, b]"),
    );
    const shared = "loyalty:\n  one: &m [a] # 1\nother: *m\n";
    const yaml = new YamlEditor(shared);
    expect(() => writeValue(yaml, ["loyalty"], { one: ["b"] })).toThrow(EditError);
    expect(() => writeValue(yaml, ["loyalty"], { one: "b", two: 1 })).toThrow(EditError);
    expect(() => writeValue(yaml, ["nothing"], "b")).toThrow("Nothing at nothing.");
    expect(yaml.text).toBe(shared);
  });
});
