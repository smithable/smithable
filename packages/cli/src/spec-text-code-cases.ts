// Text in the spec stays text in the generated app: every string value of every example's spec
// files is given a text built to end a comment, a string or a template literal and start code,
// as far as validation accepts it; then the app is generated, each TypeScript file is read
// into tokens, and the marker word must never be code (an identifier) or a pragma in a comment,
// only part of a string, a template's text or a comment. Other files are checked by their kind.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  type SpecIR,
  sectionImages,
  validateAuth,
  validateContent,
  validateContext,
  validateSpec,
  validateUx,
  YamlEditor,
} from "@smithable/core";
import { describe, expect, test } from "vitest";
import { contextFacts } from "./privacy-review.js";

const EXAMPLES = join(import.meta.dirname, "../../../examples");
// The free texts of smithable.context.yml (adapter, database, conventions, guidance) are read by
// models, never written into the app. What the generator takes from it is held to a pattern or a
// list: exact package versions, an analytics id, the payment provider, and the AI policy the app
// card reads.
const FILES = [
  "smithable.yml",
  "smithable.auth.yml",
  "smithable.content.yml",
  "smithable.ux.yml",
  "smithable.context.yml",
];
const MARK = "zq9x";
// Three: one that may stand on one line, one with line breaks (for the texts that allow them),
// and a short one for the texts with a length limit, which the long ones would not reach.
const PAYLOADS = [
  `A */ ${MARK}; /* \` \${${MARK}} \` " ' {${MARK}} <${MARK}> </${MARK}> \\ @${MARK} ${MARK}`,
  `A\n${MARK};\n// \` \${${MARK}} */ ${MARK}`,
  `*/"${MARK}`,
];

type Doc = Record<string, unknown>;
type Docs = Record<string, Doc>;
type Path = (string | number)[];
type Leaf = { file: string; path: Path };

const SCHEMAS: Record<string, string> = {
  "smithable.yml": "smithable.schema.json",
  "smithable.auth.yml": "smithable.auth.schema.json",
  "smithable.content.yml": "smithable.content.schema.json",
  "smithable.ux.yml": "smithable.ux.schema.json",
  "smithable.context.yml": "smithable.context.schema.json",
};

/** The paths a schema takes free text at ("*" a name, "[]" an item): no enum or pattern. */
function textPaths(file: string): string[][] {
  const schema = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../core/schema", SCHEMAS[file] as string), "utf8"),
  );
  const resolve = (node: Doc | undefined): Doc | undefined => {
    let n = node;
    for (let i = 0; n?.$ref && i < 20; i++)
      n = String(n.$ref)
        .replace(/^#\//, "")
        .split("/")
        .reduce<Doc | undefined>((a, k) => a?.[k] as Doc | undefined, schema);
    return n;
  };
  const out = new Set<string>();
  const walk = (raw: Doc | undefined, path: string[]) => {
    const n = resolve(raw);
    if (!n || path.length > 10) return;
    const types = ([] as unknown[]).concat(n.type ?? []);
    if (types.includes("string") && !n.enum && !n.pattern && n.const === undefined)
      out.add(JSON.stringify(path));
    for (const [k, v] of Object.entries((n.properties as Doc) ?? {})) walk(v as Doc, [...path, k]);
    if (n.additionalProperties && typeof n.additionalProperties === "object")
      walk(n.additionalProperties as Doc, [...path, "*"]);
    for (const v of Object.values((n.patternProperties as Doc) ?? {}))
      walk(v as Doc, [...path, "*"]);
    if (n.items && !Array.isArray(n.items)) walk(n.items as Doc, [...path, "[]"]);
    for (const k of ["oneOf", "anyOf", "allOf"])
      for (const v of (n[k] as Doc[]) ?? []) walk(v, path);
  };
  walk(schema, []);
  return [...out].map((p) => JSON.parse(p));
}

const at = (doc: unknown, path: Path): unknown =>
  path.reduce<unknown>((a, k) => (a && typeof a === "object" ? (a as Doc)[k] : undefined), doc);

/**
 * Every place a file may hold free text: the strings it has, and the schema's text keys it lacks
 * where their names exist (a name at "*" from the file itself or the same place in
 * smithable.yml). Only the content file gains new entries above them; elsewhere a key is added
 * only where its parent is, so nothing is switched on.
 */
function leaves(file: string, docs: Docs): Leaf[] {
  const doc = docs[file] as Doc;
  const out = new Map<string, Leaf>();
  const add = (path: Path) => out.set(JSON.stringify([file, path]), { file, path });
  const walk = (value: unknown, path: Path) => {
    if (typeof value === "string") add(path);
    else if (Array.isArray(value)) for (const [i, v] of value.entries()) walk(v, [...path, i]);
    else if (value && typeof value === "object")
      for (const [k, v] of Object.entries(value)) walk(v, [...path, k]);
  };
  walk(doc, []);
  const main = docs["smithable.yml"];
  const expand = (pattern: string[], path: Path): Path[] => {
    if (!pattern.length) return [path];
    const [head, ...rest] = pattern as [string, ...string[]];
    if (head === "[]") return [];
    if (head !== "*") return expand(rest, [...path, head]);
    const names = new Set<string>();
    for (const source of [at(doc, path), at(main, path)])
      if (source && typeof source === "object" && !Array.isArray(source))
        for (const k of Object.keys(source)) names.add(k);
    return [...names].flatMap((k) => expand(rest, [...path, k]));
  };
  for (const pattern of textPaths(file))
    for (const path of expand(pattern, [])) {
      if (at(doc, path) !== undefined) continue;
      if (file !== "smithable.content.yml" && typeof at(doc, path.slice(0, -1)) !== "object")
        continue;
      add(path);
    }
  return [...out.values()].filter(
    (l) => !(l.path.length === 1 && String(l.path[0]).startsWith("smithable")),
  );
}

/** The files with the payload at each of `set`, written as JSON (which is YAML), a value a line. */
function withPayload(docs: Docs, set: Leaf[], payload: string): Record<string, string> {
  const copy: Docs = structuredClone(docs);
  for (const { file, path } of set) {
    let node = copy[file] as Doc;
    path.slice(0, -1).forEach((k, i) => {
      if (!node[k] || typeof node[k] !== "object")
        node[k] = typeof path[i + 1] === "number" ? [] : {};
      node = node[k] as Doc;
    });
    node[path[path.length - 1] as string] = payload;
  }
  return Object.fromEntries(Object.entries(copy).map(([f, d]) => [f, JSON.stringify(d, null, 1)]));
}

interface Read {
  ir: SpecIR;
  auth: AuthIR;
  content?: ReturnType<typeof validateContent>["content"];
  ux?: ReturnType<typeof validateUx>["ux"];
  errors: { file: string; line: number }[];
}

/**
 * A few recent results by key. The halving in accepted() mostly changes one file at a time, so
 * the others read as before: each result is kept by the texts it was read from.
 */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
function memo<T>(size: number) {
  const kept = new Map<string, T>();
  return (key: string, make: () => T): T => {
    const hit = kept.get(key);
    if (hit !== undefined) return hit;
    // Frozen, so a later reader that changed a kept result would fail here, not pass on stale data.
    const made = deepFreeze(make());
    kept.set(key, made);
    if (kept.size > size) kept.delete(kept.keys().next().value as string);
    return made;
  };
}
const specOf = memo<ReturnType<typeof validateSpec>>(8);
const authOf = memo<ReturnType<typeof validateAuth>>(8);
const contentOf = memo<ReturnType<typeof validateContent>>(8);
const uxOf = memo<ReturnType<typeof validateUx>>(8);

/** The files read as the CLI reads them, with the lines of their errors. */
function read(texts: Record<string, string>): Read {
  const errorsOf = (file: string, ds: { severity: string; line: number }[]) =>
    ds.filter((d) => d.severity === "error").map((d) => ({ file, line: d.line }));
  const s = texts["smithable.yml"] ?? "";
  const spec = specOf(s, () => validateSpec({ path: "smithable.yml", text: s }));
  const errors = errorsOf("smithable.yml", spec.diagnostics);
  const ir = spec.ir as SpecIR;
  if (!spec.ir) return { ir, auth: undefined as unknown as AuthIR, errors };
  const t = texts["smithable.auth.yml"] ?? "";
  const a = authOf(JSON.stringify([s, t]), () =>
    validateAuth({ path: "smithable.auth.yml", text: t }, ir),
  );
  errors.push(...errorsOf("smithable.auth.yml", a.diagnostics));
  const c = texts["smithable.content.yml"];
  // A background picture can replace a field, so it participates in the UX cache key.
  const content = c
    ? contentOf(JSON.stringify([s, t, c]), () =>
        validateContent({ path: "smithable.content.yml", text: c }, ir, undefined, a.auth),
      )
    : undefined;
  if (content) errors.push(...errorsOf("smithable.content.yml", content.diagnostics));
  const u = texts["smithable.ux.yml"];
  const images = sectionImages(content?.content);
  const ux = u
    ? uxOf(JSON.stringify([s, t, u, images]), () =>
        validateUx({ path: "smithable.ux.yml", text: u }, ir, [], a.auth, images),
      )
    : undefined;
  if (ux) errors.push(...errorsOf("smithable.ux.yml", ux.diagnostics));
  const x = texts["smithable.context.yml"];
  if (x)
    errors.push(
      ...errorsOf(
        "smithable.context.yml",
        validateContext({ path: "smithable.context.yml", text: x }),
      ),
    );
  return { ir, auth: a.auth as AuthIR, content: content?.content, ux: ux?.ux, errors };
}

/**
 * Where each value stands in withPayload's text (JSON with one value a line), by its path: its
 * first line and its last. A text is read once for all its values: a large example asks for
 * thousands of them in a round.
 */
const linesOf = memo<Map<string, [number, number]>>(8);
function lines(text: string): Map<string, [number, number]> {
  return linesOf(text, () => {
    const found = new Map<string, [number, number]>();
    let line = 1;
    const walk = (value: unknown, p: Path) => {
      const first = line;
      if (value && typeof value === "object") {
        const entries = Object.entries(value);
        for (const [k, v] of entries) {
          line++;
          walk(v, [...p, Array.isArray(value) ? Number(k) : k]);
        }
        if (entries.length) line++;
      }
      found.set(JSON.stringify(p), [first, line]);
    };
    walk(JSON.parse(text), []);
    return found;
  });
}
function lineOf(text: string, path: Path): number {
  return lines(text).get(JSON.stringify(path))?.[0] ?? 0;
}

/** A part of a file the payload made (the file has none there) with values under it. */
interface Made {
  file: string;
  part: Path;
  values: Leaf[];
}

/**
 * The topmost part over a value that the file does not have itself and that an error names: a
 * section's texts on a page without that section, say. Such a part is refused whole.
 */
function refusedPart(docs: Docs, texts: Record<string, string>, bad: Set<string>, l: Leaf) {
  const at = lines(texts[l.file] as string);
  let node: unknown = docs[l.file];
  for (let n = 1; n < l.path.length; n++) {
    const key = l.path[n - 1] as string;
    node = node && typeof node === "object" ? (node as Doc)[key] : undefined;
    if (node !== undefined) continue;
    const part = l.path.slice(0, n);
    if (bad.has(`${l.file}:${at.get(JSON.stringify(part))?.[0]}`)) return part;
  }
  return undefined;
}

/**
 * The values that take the payload with every file valid: all at first; then those on a line
 * with an error are left out, until none is; the rest file by file, by halving, with the parts
 * only the payload makes tried apart (below). Which values come out is an outcome of the order
 * they are tried in where two exclude each other; the test needs them valid together, and many.
 */
function accepted(docs: Docs, all: Leaf[], payload: string): Leaf[] {
  let set = all;
  for (let round = 0; round < 8; round++) {
    const texts = withPayload(docs, set, payload);
    const { errors } = read(texts);
    if (!errors.length) return set;
    const bad = new Set(errors.map((e) => `${e.file}:${e.line}`));
    const next = set.filter(
      (l) => !bad.has(`${l.file}:${lineOf(texts[l.file] as string, l.path)}`),
    );
    if (next.length === set.length) break;
    set = next;
  }
  const kept: Leaf[] = [];
  const tryAdd = (part: Leaf[], byLine = true) => {
    if (!part.length) return;
    const texts = withPayload(docs, [...kept, ...part], payload);
    const { errors } = read(texts);
    if (!errors.length) {
      kept.push(...part);
      return;
    }
    if (part.length === 1) return;
    if (byLine) {
      // A value alone on a line with an error is left out at once, as in the rounds above.
      // Values that share such a line are tried again by halving, so a valid one is kept.
      const bad = new Set(errors.map((e) => `${e.file}:${e.line}`));
      const lineKey = (l: Leaf) => `${l.file}:${lineOf(texts[l.file] as string, l.path)}`;
      const onBad = new Map<string, Leaf[]>();
      const rest: Leaf[] = [];
      // A value that a deeper one of this try has written over (a text where the deeper one
      // needs a part) is not judged by the error on its line: it is tried again without those,
      // and they after it.
      const through = new Set<string>();
      for (const l of part)
        for (let n = 1; n < l.path.length; n++)
          through.add(JSON.stringify([l.file, l.path.slice(0, n)]));
      const written = part.filter(
        (l) => through.has(JSON.stringify([l.file, l.path])) && bad.has(lineKey(l)),
      );
      const writers = part.filter((l) =>
        written.some(
          (w) =>
            w.file === l.file &&
            l.path.length > w.path.length &&
            w.path.every((k, i) => l.path[i] === k),
        ),
      );
      const apart = new Set([...written, ...writers]);
      for (const l of part) {
        if (apart.has(l)) continue;
        const key = lineKey(l);
        if (bad.has(key)) onBad.set(key, [...(onBad.get(key) ?? []), l]);
        else rest.push(l);
      }
      if (rest.length < part.length) {
        tryAdd(rest);
        for (const shared of onBad.values()) if (shared.length > 1) tryAdd(shared, false);
        tryAdd(written);
        tryAdd(writers);
        return;
      }
    }
    const half = Math.ceil(part.length / 2);
    tryAdd(part.slice(0, half), byLine);
    tryAdd(part.slice(half), byLine);
  };
  // File by file, in the order they are read: a file is read only when those before it are
  // valid, so its errors show only once their values are settled.
  for (const file of Object.keys(docs)) {
    let mine = set.filter((l) => l.file === file);
    // The parts only the payload makes and the file refuses are set aside with their values, a
    // whole part on one error. A large example's content file has thousands of such values, and
    // tried one by one each cost a read of the files.
    const aside = new Map<string, Made>();
    for (let round = 0; round < 8; round++) {
      const texts = withPayload(docs, [...kept, ...mine], payload);
      const { errors } = read(texts);
      if (!errors.length) break;
      const bad = new Set(errors.map((e) => `${e.file}:${e.line}`));
      const next: Leaf[] = [];
      for (const l of mine) {
        const part = refusedPart(docs, texts, bad, l);
        if (!part) {
          next.push(l);
          continue;
        }
        const key = JSON.stringify(part);
        const made = aside.get(key) ?? { file, part, values: [] };
        made.values.push(l);
        aside.set(key, made);
      }
      if (next.length === mine.length) break;
      mine = next;
    }
    tryAdd(mine);
    // The values set aside, one of each part in a read: what is wrong inside one such part does
    // not depend on another, so an error within a part refuses that part's value and no other.
    // The rest is read once more before it is kept; an error anywhere else, or in that second
    // read, sends the round's values the long way (tryAdd), as before.
    const parts = [...aside.values()];
    for (let n = 0; parts.some((p) => n < p.values.length); n++) {
      const tried = parts.filter((p) => n < p.values.length);
      const values = tried.map((p) => p.values[n] as Leaf);
      const texts = withPayload(docs, [...kept, ...values], payload);
      const at = lines(texts[file] as string);
      const ranges = tried.map((p) => at.get(JSON.stringify(p.part)));
      const refused = new Set<Leaf>();
      let elsewhere = false;
      for (const e of read(texts).errors) {
        const i =
          e.file === file ? ranges.findIndex((r) => r && e.line >= r[0] && e.line <= r[1]) : -1;
        if (i < 0) elsewhere = true;
        else refused.add(values[i] as Leaf);
      }
      const rest = values.filter((v) => !refused.has(v));
      if (!elsewhere && !read(withPayload(docs, [...kept, ...rest], payload)).errors.length)
        kept.push(...rest);
      else tryAdd(values);
    }
  }
  return kept;
}

/** The places in a file where the marker is code: identifiers and JSX names that hold it. */
function markerAsCode(path: string, source: string): string[] {
  let tokens: {
    type: { label: string } | string;
    value?: unknown;
    loc: { start: { line: number } };
  }[];
  let comments: { value: string; loc: { start: { line: number } } }[];
  try {
    const file = parse(source, {
      sourceType: "module",
      plugins: path.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
      tokens: true,
    });
    tokens = file.tokens as typeof tokens;
    comments = (file.comments ?? []) as typeof comments;
  } catch (error) {
    return [`does not parse: ${(error as Error).message}`];
  }
  // A pragma (@jsxImportSource, @ts-nocheck) is an instruction to the build, even in a comment.
  const pragmas = comments
    .filter((c) => c.value.toLowerCase().includes(`@${MARK}`))
    .map((c) => `line ${c.loc.start.line}: a pragma in a comment`);
  return [
    ...pragmas,
    ...tokens
      .filter((t) => {
        const label = typeof t.type === "string" ? t.type : t.type.label;
        return (
          (label === "name" || label === "jsxName") &&
          typeof t.value === "string" &&
          t.value.toLowerCase().includes(MARK)
        );
      })
      .map(
        (t) =>
          `line ${t.loc.start.line}: ${source.split("\n")[t.loc.start.line - 1]?.trim().slice(0, 160)}`,
      ),
  ];
}

/**
 * Where the marker is out of place in a generated file of any kind: code in a script; a broken
 * JSON file; a line of its own in a line-by-line file (a Dockerfile, an ignore list); in a
 * Markdown code block, which people copy into a shell, any word with more than a name's characters; CSS outside a string or a comment; inside
 * an SVG tag outside a quoted value.
 */
function markerOutOfPlace(path: string, source: string): string[] {
  const lower = source.toLowerCase();
  if (/\.(ts|tsx|mts|mjs|js)$/.test(path)) return markerAsCode(path, source);
  if (!lower.includes(MARK)) return [];
  if (/\.(json|webmanifest)$/.test(path)) {
    try {
      JSON.parse(source);
      return [];
    } catch (error) {
      return [`does not parse: ${(error as Error).message}`];
    }
  }
  if (path.endsWith(".md"))
    return source
      .split(/^```/m)
      .filter((_, i) => i % 2 === 1)
      .flatMap((block) => block.toLowerCase().split(/\s+/))
      .filter((word) => word.includes(MARK) && !/^[a-z0-9:/._=-]+$/.test(word))
      .map((word) => `in a code block: ${word.slice(0, 120)}`);
  if (path.endsWith(".css")) {
    const bare = lower
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, "");
    return bare.includes(MARK) ? ["outside a string or a comment"] : [];
  }
  if (path.endsWith(".svg") || path.endsWith(".html"))
    return (lower.match(/<[^>]*>/g) ?? [])
      .map((tag) => tag.replace(/"[^"]*"|'[^']*'/g, ""))
      .filter((tag) => tag.includes(MARK))
      .map((tag) => `in a tag: ${tag.slice(0, 120)}`);
  return lower
    .split(/\r?\n|\r/)
    .filter((line) => line.trimStart().startsWith(MARK))
    .map((line) => `a line of its own: ${line.slice(0, 120)}`);
}

export function specTextExamples(): string[] {
  return readdirSync(EXAMPLES, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => FILES.slice(0, 2).every((f) => exists(join(EXAMPLES, name, f))));
}

function exists(path: string): boolean {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
}

export function checkSpecText(example: string) {
  describe(example, () => {
    const docs: Docs = Object.fromEntries(
      FILES.filter((f) => exists(join(EXAMPLES, example, f))).map((f) => [
        f,
        new YamlEditor(readFileSync(join(EXAMPLES, example, f), "utf8")).get([]) as Doc,
      ]),
    );
    const all = Object.keys(docs).flatMap((file) => leaves(file, docs));

    test.each(PAYLOADS.map((p, i) => [["on one line", "with line breaks", "short"][i], p]))(
      "a text %s stays text in the generated code",
      (_, payload) => {
        const set = accepted(docs, all, payload);
        const texts = withPayload(docs, set, payload);
        const spec = read(texts);
        expect(spec.errors).toEqual([]);
        // Every accepted place holds the payload in the files that were read: none is counted
        // that a deeper one has written over.
        const written = Object.fromEntries(
          Object.entries(texts).map(([file, text]) => [file, JSON.parse(text)]),
        );
        expect(
          set
            .filter((l) => at(written[l.file], l.path) !== payload)
            .map((l) => `${l.file}: ${l.path.join(".")}`),
        ).toEqual([]);
        const files = generateApp(spec.ir, {
          smithableVersion: "0.0.0",
          auth: spec.auth,
          content: spec.content,
          ux: spec.ux,
          ...contextFacts(texts["smithable.context.yml"]),
          packages: written["smithable.context.yml"]?.packages,
          cardFiles: Object.entries(texts).map(([name, text]) => ({ name, text })),
        });
        const problems = files.flatMap((f) =>
          markerOutOfPlace(f.path, f.content).map((p) => `${f.path} ${p}`),
        );
        expect(problems).toEqual([]);
        // The payload reached the app at all: else the test proves nothing.
        expect(set.length).toBeGreaterThan(0);
      },
      300_000,
    );
  });
}
