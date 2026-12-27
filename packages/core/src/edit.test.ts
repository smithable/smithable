import { describe, expect, test } from "vitest";
import { YamlEditor } from "./edit.js";

const spec = `# CRM
smithable: 0.1

models:
  Customer:
    fields:
      name: string!          # the company name
      notes: text            # free text
      email: email unique
    rules:
      - Be nice.

pages: { customers: { crud: Customer } }
navigation: [customers]
`;

/** Lines added and removed between two texts, counting repeated lines correctly. */
function diff(before: string, after: string) {
  const count = (lines: string[]) => {
    const m = new Map<string, number>();
    for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  };
  const a = count(before.split("\n"));
  const b = count(after.split("\n"));
  const minus = (x: Map<string, number>, y: Map<string, number>) =>
    [...x].flatMap(([l, n]) => Array<string>(Math.max(0, n - (y.get(l) ?? 0))).fill(l));
  return { added: minus(b, a), removed: minus(a, b) };
}

describe("YamlEditor changes only what it targets", () => {
  test("add a field to a block mapping", () => {
    const e = new YamlEditor(spec);
    e.add(["models", "Customer", "fields"], "website", "url");
    expect(diff(spec, e.text)).toEqual({ added: ["      website: url"], removed: [] });
    expect(e.text).toContain("      email: email unique\n      website: url\n    rules:");
  });

  test("add a model with a block of fields", () => {
    const e = new YamlEditor(spec);
    e.add(["models"], "Invoice", { fields: { number: "string! unique", total: "money!" } });
    expect(diff(spec, e.text).added.sort()).toEqual(
      ["  Invoice:", "    fields:", "      number: string! unique", "      total: money!"].sort(),
    );
    expect(e.text).toContain(
      "      - Be nice.\n  Invoice:\n    fields:\n      number: string! unique\n      total: money!\n\npages:",
    );
  });

  test("add to a flow mapping keeps it on one line", () => {
    const e = new YamlEditor(spec);
    e.add(["pages"], "orders", { crud: "Order" });
    expect(e.text).toContain("pages: { customers: { crud: Customer }, orders: { crud: Order } }");
  });

  test("add creates missing mappings", () => {
    const e = new YamlEditor("smithable: 0.1\napp:\n  name: X\n");
    e.add(["models", "Customer", "fields"], "name", "string!");
    expect(e.text).toBe(
      "smithable: 0.1\napp:\n  name: X\nmodels:\n  Customer:\n    fields:\n      name: string!\n",
    );
  });

  test("rename a key keeps its value and comment", () => {
    const e = new YamlEditor(spec);
    e.renameKey(["models", "Customer", "fields", "notes"], "remarks");
    expect(diff(spec, e.text)).toEqual({
      added: ["      remarks: text            # free text"],
      removed: ["      notes: text            # free text"],
    });
  });

  test("replace a scalar keeps the comment and its alignment", () => {
    const e = new YamlEditor(spec);
    e.set(["models", "Customer", "fields", "name"], "string! unique");
    expect(e.text).toContain("      name: string! unique          # the company name");
    expect(diff(spec, e.text).removed).toEqual(["      name: string!          # the company name"]);
  });

  test("replace a scalar with a block mapping and back", () => {
    const e = new YamlEditor(spec);
    e.set(["models", "Customer", "fields", "email"], { type: "email!", unique: true });
    expect(e.text).toContain(
      "      email:\n        type: email!\n        unique: true\n    rules:",
    );
    e.set(["models", "Customer", "fields", "email"], "email unique");
    expect(e.text).toBe(spec);
  });

  test("replace a flow list", () => {
    const e = new YamlEditor(spec);
    e.set(["navigation"], ["customers", "orders"]);
    expect(diff(spec, e.text)).toEqual({
      added: ["navigation: [customers, orders]"],
      removed: ["navigation: [customers]"],
    });
  });

  test("remove an entry removes its whole lines", () => {
    const e = new YamlEditor(spec);
    e.remove(["models", "Customer", "fields", "notes"]);
    expect(diff(spec, e.text)).toEqual({
      added: [],
      removed: ["      notes: text            # free text"],
    });
    e.remove(["models", "Customer", "rules"]);
    expect(e.text).toContain("      email: email unique\n\npages:");
  });

  // The parser ends a mapping whose last value is left empty, with a comment after it, inside the next line (T5994).
  test("an entry that ends in an empty value with a comment leaves the next entry as it is", () => {
    const text =
      "pages:\n  home:\n    landing:\n      faq:\n      footer: # who is behind it\n  # About b.\n  b: 1\n  c: 2\n";
    const edited = (edit: (e: YamlEditor) => void) => {
      const e = new YamlEditor(text);
      edit(e);
      return e.text;
    };
    const rest = "  # About b.\n  b: 1\n  c: 2\n";
    expect(edited((e) => e.remove(["pages", "home"]))).toBe(`pages:\n${rest}`);
    expect(edited((e) => e.set(["pages", "home"], 1))).toBe(`pages:\n  home: 1\n${rest}`);
    expect(edited((e) => e.add(["pages", "home"], "route", "/"))).toBe(
      text.replace("  # About b.", "    route: /\n  # About b."),
    );
    expect(edited((e) => e.move(["pages"], "home", { after: "b" }))).toBe(
      "pages:\n  # About b.\n  b: 1\n  home:\n    landing:\n      faq:\n      footer: # who is behind it\n  c: 2\n",
    );
  });

  test("a value set on a key left empty stands a space after its colon (T5994)", () => {
    const set = (text: string, path: string[]) => {
      const e = new YamlEditor(text);
      e.set(path, "x");
      return e.text;
    };
    expect(set("a:\n  f:\n  g: 1\n", ["a", "f"])).toBe("a:\n  f: x\n  g: 1\n");
    expect(set("a:\n  f:    # why\n  g: 1\n", ["a", "f"])).toBe("a:\n  f: x    # why\n  g: 1\n");
    expect(set("a:\n  f: &v # why\n  g: *v\n", ["a", "f"])).toBe("a:\n  f: &v x # why\n  g: *v\n");
    expect(set("a:\n  f: !!str &v\n", ["a", "f"])).toBe("a:\n  f: !!str &v x\n");
    const tag = "!<tag:yaml.org,2002:str>";
    expect(set(`a:\n  f: ${tag} &v # why\n`, ["a", "f"])).toBe(`a:\n  f: ${tag} &v x # why\n`);
    expect(set(`a: { f: ${tag} , g: 1 }\n`, ["a", "f"])).toBe(`a: { f: ${tag} x , g: 1 }\n`);
    expect(set('a:\n  "f": &v\n  # why\n  g: 1\n', ["a", "f"])).toBe(
      'a:\n  "f": &v x\n  # why\n  g: 1\n',
    );
    // A no-break space is a letter of the anchor's name.
    expect(set("a:\n  f: &v\u00a0 # why\n", ["a", "f"])).toBe("a:\n  f: &v\u00a0 x # why\n");
    expect(set("a:\r\n  f:\r\n  g: 1\r\n", ["a", "f"])).toBe("a:\r\n  f: x\r\n  g: 1\r\n");
    expect(set("a: { f:, g: 1 }\n", ["a", "f"])).toBe("a: { f: x, g: 1 }\n");
    expect(set("a: { f: , g: 1 }\n", ["a", "f"])).toBe("a: { f: x , g: 1 }\n");
  });

  test("remove takes the comment right above an entry with it, not one set apart", () => {
    const text =
      "a: 1\n\n# About b,\n# on two lines.\nb:\n  # About x.\n  x: 1\n  y: 2\n# About c.\n\nc: 3\n";
    const e = new YamlEditor(text);
    e.remove(["b", "x"]);
    expect(e.text).toBe("a: 1\n\n# About b,\n# on two lines.\nb:\n  y: 2\n# About c.\n\nc: 3\n");
    e.remove(["b"]);
    expect(e.text).toBe("a: 1\n\n# About c.\n\nc: 3\n");
    e.remove(["c"]);
    expect(e.text).toBe("a: 1\n\n# About c.\n");
  });

  test.each<[string, string, (string | number)[], string]>([
    [
      "the first key of the first item",
      "l:\n  - a: 1\n    b: 2\n  - a: 3\n",
      [0, "a"],
      "l:\n  - b: 2\n  - a: 3\n",
    ],
    ["the first key of the only item", "l:\n  - a: 1\n    b: 2\n", [0, "a"], "l:\n  - b: 2\n"],
    [
      "the first key of a later item",
      "l:\n  - a: 1\n  - a: 2\n    b: 3\nz: 1\n",
      [1, "a"],
      "l:\n  - a: 1\n  - b: 3\nz: 1\n",
    ],
    [
      "a first key with a block of its own",
      "l:\n  - a:\n      x: 1\n      y: [1, 2]\n    b: 2\n",
      [0, "a"],
      "l:\n  - b: 2\n",
    ],
    [
      "a first key with a block of text",
      "l:\n  - a: |\n      one\n\n      two\n    b: 2\n",
      [0, "a"],
      "l:\n  - b: 2\n",
    ],
    [
      "a first key with a flow value over two lines",
      "l:\n  - a: { x: 1,\n      y: 2 }\n    b: 2\n",
      [0, "a"],
      "l:\n  - b: 2\n",
    ],
    ["a first key with no value", "l:\n  - a:\n    b: 2\n", [0, "a"], "l:\n  - b: 2\n"],
    [
      "a first key, its own comment with it and every other kept",
      "l:\n  # The item.\n  - a: { x: 1 } # its own\n    # About b.\n    b: 2 # two\n  # The next.\n  - a: 3\n",
      [0, "a"],
      "l:\n  # The item.\n  - # About b.\n    b: 2 # two\n  # The next.\n  - a: 3\n",
    ],
    [
      "a first key with a block and a comment after it",
      "l:\n  - a:\n      x: 1\n    # About b.\n    b: 2\n",
      [0, "a"],
      "l:\n  - # About b.\n    b: 2\n",
    ],
    ["a first key before an empty line", "l:\n  - a: 1\n\n    b: 2\n", [0, "a"], "l:\n  - b: 2\n"],
    [
      "a first key after a wide marker",
      "l:\n  -   a: 1\n      b: 2\n",
      [0, "a"],
      "l:\n  -   b: 2\n",
    ],
    [
      "a list not indented under its key",
      "l:\n- a: 1\n  b: 2\n- a: 3\n",
      [0, "a"],
      "l:\n- b: 2\n- a: 3\n",
    ],
    [
      "a list in a list",
      "l:\n  - - a: 1\n      b: 2\n    - a: 3\n",
      [0, 0, "a"],
      "l:\n  - - b: 2\n    - a: 3\n",
    ],
    [
      "a list in an item",
      "l:\n  - m:\n      - a: 1\n        b: 2\n    n: 3\n",
      [0, "m", 0, "a"],
      "l:\n  - m:\n      - b: 2\n    n: 3\n",
    ],
    [
      "a later key",
      "l:\n  - a: 1\n    b: 2\n    c: 3\n  - a: 4\n",
      [0, "b"],
      "l:\n  - a: 1\n    c: 3\n  - a: 4\n",
    ],
    [
      "a first key below its marker",
      "l:\n  -\n    a: 1\n    b: 2\n",
      [0, "a"],
      "l:\n  -\n    b: 2\n",
    ],
    [
      "the only key",
      "l:\n  - a: 1 # one\n  # The next.\n  - a: 2\n",
      [0, "a"],
      "l:\n  - {}\n  # The next.\n  - a: 2\n",
    ],
    [
      "the only key, with a block, at the end of the text",
      "l:\n  - a: 2\n  - a:\n      x: 1",
      [1, "a"],
      "l:\n  - a: 2\n  - {}",
    ],
    [
      "the only key below its marker",
      "l:\n  -\n    a: 1\n  - a: 2\n",
      [0, "a"],
      "l:\n  -\n    {}\n  - a: 2\n",
    ],
    [
      "a key of a flow item",
      "l:\n  - { a: 1, b: 2 }\n  - { a: 3 }\n",
      [0, "a"],
      "l:\n  - { b: 2 }\n  - { a: 3 }\n",
    ],
  ])("remove %s in a list (T3704)", (_, text, at, left) => {
    const path = ["l", ...at] as string[];
    const e = new YamlEditor(text);
    const wanted = e.get([]) as { l: unknown };
    let item: unknown = wanted.l;
    for (const key of at.slice(0, -1)) item = (item as Record<string, unknown>)[key];
    delete (item as Record<string, unknown>)[String(at.at(-1))];
    e.remove(path);
    expect(e.text).toBe(left);
    expect(e.get([])).toEqual(wanted);
    // What is left can be edited on.
    e.add(path.slice(0, -1), "new", 9);
    expect(e.get([...path.slice(0, -1), "new"])).toBe(9);
    e.remove([...path.slice(0, -1), "new"]);
    expect(e.get([])).toEqual(wanted);
  });

  test("pruning leaves an emptied item in its place", () => {
    for (const items of ["  - a: 1\n  - a: 2\n", "  - { a: 1 }\n  - { a: 2 }\n"]) {
      const e = new YamlEditor(`l:\n${items}`);
      e.removeAndPrune(["l", "0", "a"], 0);
      expect(e.get([])).toEqual({ l: [{}, { a: 2 }] });
    }
  });

  test("remove from a flow mapping", () => {
    const e = new YamlEditor("a: { x: 1, y: 2, z: 3 }\n");
    e.remove(["a", "y"]);
    expect(e.text).toBe("a: { x: 1, z: 3 }\n");
    e.remove(["a", "z"]);
    expect(e.text).toBe("a: { x: 1 }\n");
  });

  test("values that need quoting are quoted", () => {
    const e = new YamlEditor("a: 1\n");
    e.add([], "b", "yes: no");
    e.add([], "c", "#tag");
    expect(e.text).toBe(`a: 1\nb: "yes: no"\nc: "#tag"\n`);
  });

  test("the booking draft keeps every untouched line", () => {
    const text = Object.values(
      import.meta.glob("./edit.fixture.yml", {
        query: "?raw",
        import: "default",
        eager: true,
      }),
    )[0] as string;
    const e = new YamlEditor(text);
    e.add(["models", "Instructor", "fields"], "email", "email");
    expect(diff(text, e.text)).toEqual({ added: ["      email: email"], removed: [] });
  });
});

test("a section added and taken out again leaves the file as it was", () => {
  const between = "a: 1\n\nb:\n  x: 1\n\nc: 2\n";
  for (const [text, left] of [
    [between, "a: 1\n\nc: 2\n"],
    ["a: 1\n\n# About b.\nb:\n  x: 1\n\n# About c.\nc: 2\n", "a: 1\n\n# About c.\nc: 2\n"],
    ["a: 1\n\nb:\n  x: 1\n", "a: 1\n"],
    // Nothing parted it on one side: nothing more goes.
    ["a: 1\nb:\n  x: 1\n\nc: 2\n", "a: 1\n\nc: 2\n"],
    ["a: 1\n\nb:\n  x: 1\nc: 2\n", "a: 1\n\nc: 2\n"],
  ] as const) {
    const e = new YamlEditor(text);
    e.removeAndPrune(["b", "x"], 0);
    expect(e.text).toBe(left);
  }
  // The blank lines of a text that keeps them are its own.
  for (const text of ["a: |+\n  x\n\nb:\n  x: 1\n\nc: 2\n", "a: |+\n  x\n\nb:\n  x: 1\n"]) {
    const e = new YamlEditor(text);
    e.removeAndPrune(["b", "x"], 0);
    expect(e.get(["a"])).toBe("x\n\n");
  }
});

test("setItem replaces one list item on its line", () => {
  const e = new YamlEditor("rules:\n  - First rule.   # note\n  - Second rule.\n");
  e.setItem(["rules"], 0, { id: "first", rule: "First rule." });
  expect(e.text).toBe("rules:\n  - { id: first, rule: First rule. }   # note\n  - Second rule.\n");
});

test("keys that YAML cannot write plainly are quoted, others are not", () => {
  const editor = new YamlEditor("allowBuilds:\n  esbuild: true\n");
  editor.add([], "overrides", { "@esbuild-kit/core-utils>esbuild": "0.25.12" });
  editor.add(["allowBuilds"], "better-sqlite3", true);
  expect(editor.text).toBe(
    'allowBuilds:\n  esbuild: true\n  better-sqlite3: true\noverrides:\n  "@esbuild-kit/core-utils>esbuild": 0.25.12\n',
  );
  expect(editor.get(["overrides", "@esbuild-kit/core-utils>esbuild"])).toBe("0.25.12");
});

test("setItem replaces an item written as a key with options, keeping its comment and the next item", () => {
  const editor = new YamlEditor(`public:
  read:
    - Component
    # every state is public today
    - Incident: { where: { status: [a, b] } }   # the states
    - IncidentUpdate
    - Last: { where: { ok: true } }
other: 1
`);
  editor.setItem(["public", "read"], 1, { Incident: { where: { status: ["b"] } } });
  editor.setItem(["public", "read"], 3, "Last");
  expect(editor.text).toBe(`public:
  read:
    - Component
    # every state is public today
    - { Incident: { where: { status: [b] } } }   # the states
    - IncidentUpdate
    - Last
other: 1
`);
});

test("a long text stays on its line, plain or quoted, and reads back the same", () => {
  // Found by bench-m12: setApp with a model's long description made invalid YAML.
  const plain =
    "Simple invoicing for freelancers. Each user manages their own clients, their invoices and the payments that come in.";
  const quoted = `${plain.replace("Simple", "Simple: ")} And more.`;
  const editor = new YamlEditor("app:\n  name: Invoicely\n  description: Short.\n");
  editor.set(["app", "description"], plain);
  editor.add(["app"], "tagline", quoted);
  expect(editor.text.split("\n")).toHaveLength(5);
  expect(editor.get(["app", "description"])).toBe(plain);
  expect(editor.get(["app", "tagline"])).toBe(quoted);
});

test("a text with line breaks stays on its line through set, add and setItem, and reads back the same", () => {
  const two = "First paragraph.\n\nSecond: with a colon, and a comma.";
  const editor = new YamlEditor(
    "app:\n  name: Shop\n  description: Short.\nrules:\n  - First rule.\n",
  );
  editor.set(["app", "description"], two);
  editor.add(["app"], "tagline", two);
  editor.setItem(["rules"], 0, { rule: two });
  expect(editor.text.split("\n")).toHaveLength(7);
  expect(editor.get(["app", "description"])).toBe(two);
  expect(editor.get(["app", "tagline"])).toBe(two);
  expect((editor.get(["rules"]) as { rule: string }[])[0]?.rule).toBe(two);
});

describe("YamlEditor moves an entry", () => {
  test("a block entry moves with its comment line, nothing else changes", () => {
    const e = new YamlEditor(spec);
    e.move(["models", "Customer", "fields"], "email", { before: "name" });
    expect(e.text).toContain(
      "    fields:\n      email: email unique\n      name: string!          # the company name\n      notes: text",
    );
    const back = new YamlEditor(e.text);
    back.move(["models", "Customer", "fields"], "email", { after: "notes" });
    expect(back.text).toBe(spec);
  });

  test("a flow entry moves by rewriting the mapping", () => {
    const e = new YamlEditor("pages: { a: { crud: A }, b: { crud: B }, c: { crud: C } }\n");
    e.move(["pages"], "c", { before: "a" });
    expect(Object.keys(e.get(["pages"]) as object)).toEqual(["c", "a", "b"]);
  });

  test("refuses what is not there, and both or neither direction", () => {
    const e = new YamlEditor(spec);
    expect(() => e.move(["models", "Customer", "fields"], "nope", { before: "name" })).toThrow();
    expect(() => e.move(["models", "Customer", "fields"], "name", { before: "nope" })).toThrow();
    expect(() => e.move(["models", "Customer", "fields"], "name", {})).toThrow();
    expect(() =>
      e.move(["models", "Customer", "fields"], "name", { before: "notes", after: "notes" }),
    ).toThrow();
    expect(e.text).toBe(spec);
  });
});

test("appendItem adds a block list item at the end, from an empty document or a flow list too", () => {
  const list = new YamlEditor("- name: Maja\n  role: customer\n# a comment after\n");
  list.appendItem([], { name: "Tomas", role: "visitor", pace: 5 });
  expect(list.text).toBe(
    "- name: Maja\n  role: customer\n- name: Tomas\n  role: visitor\n  pace: 5\n# a comment after\n",
  );
  const empty = new YamlEditor("");
  empty.appendItem([], { name: "Maja", persona: "Books: a lot, often" });
  expect(empty.text).toBe('- name: Maja\n  persona: "Books: a lot, often"\n');
  const comments = new YamlEditor("# people\n");
  comments.appendItem([], { name: "Maja" });
  expect(comments.text).toBe("# people\n- name: Maja\n");
  const flow = new YamlEditor("# tags\ntags: [a, b] # two\n");
  flow.appendItem(["tags"], "c");
  expect(flow.text).toBe("# tags\ntags:\n  - a\n  - b\n  - c # two\n");
  const root = new YamlEditor("# all\n[a, b]\n");
  root.appendItem([], "c");
  expect(root.text).toBe("# all\n- a\n- b\n- c\n");
  const nested = new YamlEditor("- name: Maja\n  tags:\n    - x\n# after\n");
  nested.appendItem([], { name: "Tomas" });
  expect(nested.text).toBe("- name: Maja\n  tags:\n    - x\n- name: Tomas\n# after\n");
  expect(() => new YamlEditor("name: x\n").appendItem([], "y")).toThrow("not a list");
});

test("removeItem takes a block list item with its lines, or an item of a flow list", () => {
  const list = new YamlEditor("- name: Maja\n  role: customer\n- name: Tomas\n  role: visitor\n");
  list.removeItem([], 0);
  expect(list.text).toBe("- name: Tomas\n  role: visitor\n");
  const dashed = new YamlEditor("-\n  name: Maja\n-\n  name: Tomas\n");
  dashed.removeItem([], 1);
  expect(dashed.text).toBe("-\n  name: Maja\n");
  const flow = new YamlEditor("tags: [a, b, c]\n");
  flow.removeItem(["tags"], 1);
  expect(flow.text).toBe("tags: [a, c]\n");
  expect(() => list.removeItem([], 4)).toThrow("has no item 5");
});

test("adding inside adjacent nested flow-map closers preserves the intended parent and siblings", () => {
  const source =
    "# keep\npages: {about: {sections: {intro: {text: true}}}, other: {landing: {hero: {}}}} # tail\n";
  const editor = new YamlEditor(source);
  editor.add(["pages", "about", "sections"], "story", { mediaText: null });
  expect(editor.get(["pages", "about", "sections", "story"])).toEqual({ mediaText: null });
  expect(editor.has(["pages", "about", "story"])).toBe(false);
  expect(editor.get(["pages", "other"])).toEqual({ landing: { hero: {} } });
  expect(editor.text.startsWith("# keep\n")).toBe(true);
  expect(editor.text.endsWith("# tail\n")).toBe(true);
});

test("comment ranges follow YAML syntax rather than quote-looking plain text", () => {
  const source =
    '# leading\nplain: Say "hello # plain comment\napostrophe: Rock \'n roll # apostrophe comment\nquoted: "a # literal" # quoted comment\nmultiline: "first\n  # still a scalar\n  last" # multiline comment\nblock: |\n  # block scalar text\nflow: {key: value} # flow comment\n# trailing\n';
  const editor = new YamlEditor(source);
  const comments = editor.commentRanges().map((range) => source.slice(range.start, range.end));
  expect(comments).toEqual([
    "# leading",
    "# plain comment",
    "# apostrophe comment",
    "# quoted comment",
    "# multiline comment",
    "# flow comment",
    "# trailing",
  ]);
  expect(editor.text).toBe(source);
  editor.set(["plain"], "A different value");
  const updated = editor.text;
  expect(editor.commentRanges().map((range) => updated.slice(range.start, range.end))).toEqual(
    comments,
  );
});

describe("set replaces a list", () => {
  const auth = `public:
  pages: [home, schedule, blog]    # the landing page, the schedule, the blog
  read:
    - ClassType
    - Session
    - Post: { where: { status: published } }   # published posts only
  create: [Message]                # the contact form
`;

  test("a block list becomes a flow list and the next key stays on its line", () => {
    const e = new YamlEditor(auth);
    e.set(["public", "read"], ["ClassType", "Session"]);
    expect(e.text).toBe(`public:
  pages: [home, schedule, blog]    # the landing page, the schedule, the blog
  read: [ClassType, Session]
  create: [Message]                # the contact form
`);
  });

  test("a flow list drops the comment that described the old one", () => {
    const e = new YamlEditor(auth);
    e.set(["public", "pages"], ["home", "schedule"]);
    expect(e.text.split("\n")[1]).toBe("  pages: [home, schedule]");
  });

  test("the same list keeps its comment", () => {
    const e = new YamlEditor(auth);
    e.set(["public", "create"], ["Message"]);
    expect(e.text).toBe(auth);
  });
});

test("set replaces a block text with one line without joining the next key", () => {
  const e = new YamlEditor("about: |\n  Two\n  lines\nnext: 1\n");
  e.set(["about"], "One line");
  expect(e.text).toBe("about: One line\nnext: 1\n");
});
