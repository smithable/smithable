// A drawing is data, as a theme is: how the records of one section are laid out and what is drawn
// around them (drawings/<name>.yml in the project). A closed list of parts with numbers in ranges
// and colors by name: never CSS, HTML, a script or an address. The words, pictures, links and
// amounts stay the section's own, each in a slot, and nothing drawn can lie on them.
import { isAlias, isSeq, LineCounter, type ParsedNode, parseDocument, visit } from "yaml";
import { contrast, over } from "./color.js";
import { type At, checkKeys, type Entry, mapEntries, ParseContext, readString } from "./context.js";
import type { Diagnostic } from "./diagnostics.js";
import { didYouMean } from "./suggest.js";

/** The parts of a record's card, as the ordinary section has them (kit/LandingRecordCards.tsx). */
export const DRAWN_PARTS = ["picture", "title", "line", "text", "amount", "badge"] as const;
export type DrawnPart = (typeof DRAWN_PARTS)[number];
export type DrawnWords = Exclude<DrawnPart, "picture">;

const ALIGNS = ["start", "center", "end", "stretch"] as const;
const SIZES = ["small", "normal", "large", "huge"] as const;
const FACES = ["body", "heading"] as const;
const WEIGHTS = ["normal", "bold"] as const;
const TONES = ["plain", "muted"] as const;
/** cut: all four cut off; cut-top: the upper two. */
const CORNERS = ["square", "round", "cut", "cut-top"] as const;
const SHADOWS = ["none", "soft"] as const;

type Align = (typeof ALIGNS)[number];

/** What a part may have wherever it stands. */
interface Placed {
  /** Where it stands across its stack or row. */
  place?: Align;
  /** Degrees it leans, one record after the other and round again. */
  turn?: number[];
}
export type DrawingNode = Placed &
  (
    | { kind: "stack"; children: DrawingNode[]; gap: number; align: Align }
    | {
        kind: "row";
        children: DrawingNode[];
        gap: number;
        align: Align;
        /** The last stands first, though it is read last. */
        reverse: boolean;
        /** Under each other on a phone. */
        stacks: boolean;
      }
    | {
        kind: "sheet";
        children: DrawingNode[];
        gap: number;
        align: Align;
        /** One color, or from the first to the last, top to bottom. */
        paper: string[];
        ink: string;
        pad: [top: number, right: number, bottom: number, left: number];
        corner: (typeof CORNERS)[number];
        cornerSize: number;
        edge?: string;
        shadow: (typeof SHADOWS)[number];
        /** At least and at most this wide. */
        width?: [number, number];
      }
    | {
        kind: "art";
        size: [width: number, height: number];
        /** How far it reaches down into the padding of the sheet after it. */
        into: number;
        paths: { d: string; fill?: string; stroke?: string; width: number; opacity: number }[];
      }
    | { kind: "picture"; ratio: [number, number] }
    | {
        kind: "words";
        part: DrawnWords;
        size: (typeof SIZES)[number];
        face: (typeof FACES)[number];
        weight: (typeof WEIGHTS)[number];
        tone: (typeof TONES)[number];
        align: Exclude<Align, "stretch">;
      }
  );

export interface DrawingIR {
  name: string;
  /** The kind of section it draws. */
  for: "records";
  /** Parts every record shown must have. */
  needs: DrawnPart[];
  /** The fewest records it looks right with. It repeats, so it has no most: the section's own limit decides. */
  items: number;
  /** How long a record's words may be, in characters as a person counts them. */
  limits: Partial<Record<DrawnWords, number>>;
  colors: Record<string, string>;
  grid: {
    columns: [wide: number, phone: number];
    gap: [down: number, across: number];
    phoneGap: [down: number, across: number];
  };
  item: DrawingNode;
}

/** A whole file is small: bigger is no drawing of this kind. */
const MOST_TEXT = 32_768;
const MOST_NODES = 40;
const MOST_DEPTH = 6;
const MOST_COLORS = 8;
const MOST_PATHS = 40;
const LEAST_CONTRAST = 4.5;

export const DRAWING_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
/** What a section's look says to have none (setSectionLook). */
export const NO_DRAWING = ["default", "inherit"];
export const drawingPath = (name: string) => `drawings/${name}.yml`;
export const drawingNamed = (name: string, drawings: readonly DrawingIR[] = []) =>
  drawings.find((d) => d.name === name);

/** The parts an item shows, in reading order. */
export function partsOf(node: DrawingNode): DrawnPart[] {
  if (node.kind === "picture") return ["picture"];
  if (node.kind === "words") return [node.part];
  return "children" in node ? node.children.flatMap(partsOf) : [];
}

/** Reads and checks a drawing. Without a `drawing` in the answer it has errors and cannot be used. */
export function parseDrawing(file: { path: string; text: string }): {
  drawing?: DrawingIR;
  diagnostics: Diagnostic[];
} {
  const counter = new LineCounter();
  const ctx = new ParseContext(file.path, counter);
  if (file.text.length > MOST_TEXT) {
    ctx.errorAtOffset(0, "invalid-value", `A drawing is at most ${MOST_TEXT / 1024} kB of text.`);
    return { diagnostics: ctx.diagnostics };
  }
  const doc = parseDocument(file.text, {
    lineCounter: counter,
    keepSourceTokens: true,
    prettyErrors: false,
  });
  ctx.yamlErrors(doc);
  if (doc.errors.length) return { diagnostics: ctx.diagnostics };
  visit(doc, (_key, node) => {
    if (isAlias(node)) ctx.error(node as never, "invalid-value", "A drawing has no aliases (*).");
  });
  const read = new Reader(ctx);
  const drawing = read.drawing(doc.contents, file.path);
  return ctx.diagnostics.some((d) => d.severity === "error")
    ? { diagnostics: ctx.diagnostics }
    : { drawing, diagnostics: ctx.diagnostics };
}

/** What stands around a part: the sheet it lies on, which learns whether words stand on it. */
interface Around {
  depth: number;
  sheet?: { words: boolean };
}

/** Every color words on this paper are read on: a paper that changes is one of many in between. */
const onPaper = (paper: string[]): string[] =>
  paper.flatMap((to, i) => {
    const from = paper[i - 1];
    return from ? [1, 2, 3, 4, 5, 6, 7, 8].map((n) => over(to, from, n / 8)) : [to];
  });

class Reader {
  private nodes = 0;
  private paths = 0;
  private colors: Record<string, string> = {};
  private used = new Set<string>();
  private shown = new Map<DrawnPart, At>();

  constructor(private readonly ctx: ParseContext) {}

  drawing(root: At, path: string): DrawingIR {
    const { ctx } = this;
    const get = this.keys(root, "the drawing", [
      "smithableDrawing",
      "for",
      "needs",
      "items",
      "limits",
      "colors",
      "grid",
      "item",
    ]);
    if (!get("smithableDrawing"))
      ctx.error(root, "missing-key", 'A drawing starts with "smithableDrawing: 0.1".');
    else this.only(get("smithableDrawing")?.value, '"smithableDrawing"', [0.1]);
    const name = path.replace(/^.*[\\/]/, "").replace(/\.ya?ml$/, "");
    if (!DRAWING_NAME.test(name))
      ctx.error(
        root,
        "invalid-value",
        'A drawing\'s file is named in small letters, digits and single hyphens, like "pinned-cards-v1".',
      );
    else if (NO_DRAWING.includes(name))
      ctx.error(root, "invalid-value", `"${name}" is how a section is said to have no drawing.`);
    this.only(get("for")?.value, '"for"', ["records"]);
    const needs = this.list(get("needs")?.value, '"needs"', 0, DRAWN_PARTS.length).flatMap(
      (node) => this.only(node, 'A part in "needs"', DRAWN_PARTS) ?? [],
    );
    const items = this.number(get("items")?.value, '"items", the fewest records,', 1, 12) ?? 1;
    for (const entry of this.entries(get("colors")?.value, '"colors"')) this.color(entry);
    if (Object.keys(this.colors).length > MOST_COLORS)
      ctx.error(
        get("colors")?.value,
        "invalid-value",
        `A drawing has at most ${MOST_COLORS} colors of its own.`,
      );
    const grid = this.keys(get("grid")?.value, '"grid"', ["columns", "gap", "phoneGap"]);
    const gap = this.pair(grid("gap")?.value, '"gap" of the grid', 0, 96);
    const columns = this.pair(grid("columns")?.value, '"columns"', 1, 6);
    if (columns[1] > 2)
      ctx.error(grid("columns")?.value, "invalid-value", "A phone has one or two columns.");
    const phoneGap = grid("phoneGap");
    const item = this.node(get("item")?.value, { depth: 1 }) ?? {
      kind: "stack",
      children: [],
      gap: 0,
      align: "stretch",
    };
    const limits = this.limits(get("limits")?.value);
    if (!this.shown.has("title"))
      ctx.error(get("item")?.value, "missing-key", 'An item has the record\'s "title".');
    for (const part of needs)
      if (!this.shown.has(part))
        ctx.error(
          get("needs")?.value,
          "invalid-value",
          `"needs" names the ${part}, which no part of the item shows.`,
        );
    for (const [part, at] of this.shown)
      if (part !== "picture" && limits[part] === undefined)
        ctx.error(
          at,
          "missing-key",
          `Say under "limits" how many characters of the ${part} there is room for.`,
        );
    for (const color of Object.keys(this.colors))
      if (!this.used.has(color))
        ctx.warning(get("colors")?.value, "unused-color", `Nothing is drawn in "${color}".`);
    return {
      name,
      for: "records",
      needs,
      items,
      limits,
      colors: this.colors,
      grid: {
        columns,
        gap,
        phoneGap: phoneGap ? this.pair(phoneGap.value, '"phoneGap"', 0, 64) : gap,
      },
      item,
    };
  }

  private limits(node: At): DrawingIR["limits"] {
    const limits: DrawingIR["limits"] = {};
    const words = DRAWN_PARTS.filter((p): p is DrawnWords => p !== "picture");
    const get = this.keys(node, '"limits"', words);
    for (const part of words) {
      const entry = get(part);
      if (entry) limits[part] = this.number(entry.value, `The limit of the ${part}`, 1, 400);
    }
    return limits;
  }

  private color({ key, keyNode, value }: Entry): void {
    const hex = readString(this.ctx, value, `The color "${key}"`);
    if (!/^[a-z][a-z0-9-]{0,23}$/.test(key))
      this.ctx.error(keyNode, "invalid-value", `A color's name is a short word, like "paper".`);
    else if (hex !== undefined && !/^#[0-9a-fA-F]{6}$/.test(hex))
      this.ctx.error(value, "invalid-value", `"${key}" is a color like "#ddc39b".`);
    else if (hex !== undefined) this.colors[key] = hex.toLowerCase();
  }

  /** One of the drawing's own colors, by its name. */
  private colorOf(node: At, what: string): string | undefined {
    const name = readString(this.ctx, node, what);
    if (name === undefined) return undefined;
    if (!Object.hasOwn(this.colors, name)) {
      this.ctx.error(
        node,
        "unknown-color",
        `${what} is one of the drawing's colors, by name; there is no "${name}".`,
        didYouMean(name, Object.keys(this.colors)),
      );
      return undefined;
    }
    this.used.add(name);
    return name;
  }

  private node(node: At, around: Around): DrawingNode | undefined {
    const { ctx } = this;
    this.nodes++;
    if (this.nodes === MOST_NODES + 1)
      ctx.error(node, "invalid-value", `An item has at most ${MOST_NODES} parts.`);
    if (this.nodes > MOST_NODES) return undefined;
    if (around.depth > MOST_DEPTH) {
      ctx.error(node, "invalid-value", `Parts lie at most ${MOST_DEPTH} deep in each other.`);
      return undefined;
    }
    const entries = mapEntries(ctx, node, "A part of the item");
    if (!entries) return undefined;
    const kinds = ["stack", "row", "sheet", "art", "slot"] as const;
    const kind = kinds.find((k) => entries.some((e) => e.key === k));
    if (!kind || entries.filter((e) => (kinds as readonly string[]).includes(e.key)).length > 1) {
      ctx.error(node, "invalid-value", `A part of the item is one of ${kinds.join(", ")}.`);
      return undefined;
    }
    return this[kind](node, around);
  }

  /** `place` and `turn`, which every part may have. */
  private placed(get: Getter): Placed {
    const place = get("place");
    const turn = get("turn");
    return {
      ...(place ? { place: this.only(place.value, '"place"', ALIGNS) } : {}),
      ...(turn
        ? {
            turn: this.list(turn.value, '"turn"', 1, 6).map(
              (n) => this.number(n, "A lean", -3, 3, false) ?? 0,
            ),
          }
        : {}),
    };
  }

  private children(get: Getter, kind: "stack" | "row" | "sheet", around: Around): DrawingNode[] {
    const at = get(kind);
    const what = `"${kind}"`;
    const nodes = this.list(at?.value, what, 1, 12);
    const align = (get("align")?.value as { value?: unknown } | undefined)?.value;
    const children = nodes.map((child) => this.node(child, { ...around, depth: around.depth + 1 }));
    // Art that reaches into what follows it lies on that sheet's empty top, never on its words.
    children.forEach((child, i) => {
      if (child?.kind !== "art" || child.into === 0) return;
      const next = children[i + 1];
      const sheet = next?.kind === "sheet" && kind === "stack" ? next : undefined;
      const room = sheet?.pad[0] ?? 0;
      // A sheet that leans turns about the middle of its top, and comes up to meet the art the more
      // the further it is from there: half the art's width when both stand in the middle, and up to
      // half the sheet's own when either does not. A sheet without a width may be of any.
      const lean = Math.max(0, ...(sheet?.turn ?? []).map(Math.abs));
      const across = sheet?.place ?? align ?? "stretch";
      const middle =
        (child.place ?? align) === "center" &&
        (across === "center" || (across === "stretch" && !sheet?.width));
      const side = middle ? child.size[0] : sheet?.width?.[1];
      if (lean && side === undefined) {
        this.ctx.error(
          nodes[i],
          "invalid-value",
          "It reaches into a sheet that leans, and is not over its middle: give both place: center, or the sheet a width.",
        );
        return;
      }
      const reach = child.into + Math.ceil(Math.sin((lean * Math.PI) / 180) * ((side ?? 0) / 2));
      if (reach > room)
        this.ctx.error(
          nodes[i],
          "invalid-value",
          room
            ? `It reaches ${reach} into the sheet under it, which has ${room} free at its top${reach > child.into ? " and leans" : ""}.`
            : "Only art in a stack, right over a sheet, can reach into what follows it.",
        );
    });
    return children.filter((child) => child !== undefined);
  }

  private lay(get: Getter) {
    const gap = get("gap");
    const align = get("align");
    return {
      gap: gap ? (this.number(gap.value, '"gap"', 0, 64) ?? 0) : 0,
      align: (align && this.only(align.value, '"align"', ALIGNS)) ?? "stretch",
    };
  }

  private stack(node: At, around: Around): DrawingNode {
    const get = this.keys(node, "a stack", ["stack", "gap", "align", "place", "turn"]);
    return {
      kind: "stack",
      ...this.placed(get),
      ...this.lay(get),
      children: this.children(get, "stack", around),
    };
  }

  private row(node: At, around: Around): DrawingNode {
    const get = this.keys(node, "a row", [
      "row",
      "gap",
      "align",
      "reverse",
      "phone",
      "place",
      "turn",
    ]);
    const phone = get("phone");
    const reverse = get("reverse");
    return {
      kind: "row",
      ...this.placed(get),
      ...this.lay(get),
      reverse: !!reverse && this.only(reverse.value, '"reverse"', [true, false]) === true,
      stacks: !!phone && this.only(phone.value, '"phone"', ["row", "stack"]) === "stack",
      children: this.children(get, "row", around),
    };
  }

  private sheet(node: At, around: Around): DrawingNode {
    const { ctx } = this;
    const get = this.keys(node, "a sheet", [
      "sheet",
      "paper",
      "ink",
      "pad",
      "corner",
      "cornerSize",
      "edge",
      "shadow",
      "width",
      "gap",
      "align",
      "place",
      "turn",
    ]);
    const given = get("paper")?.value;
    const paper = (isSeq(given) ? this.list(given, '"paper"', 2, 3) : [given]).flatMap(
      (n) => this.colorOf(n, '"paper"') ?? [],
    );
    const ink = this.colorOf(get("ink")?.value, '"ink"');
    const pad = this.numbers(get("pad")?.value, '"pad"', 4, 0, 96) as [
      number,
      number,
      number,
      number,
    ];
    const option = <T extends string>(key: string, values: readonly T[], unsaid: T): T => {
      const entry = get(key);
      return (entry && this.only(entry.value, `"${key}"`, values)) ?? unsaid;
    };
    const corner = option("corner", CORNERS, "square");
    const cornerSize = get("cornerSize");
    const size = cornerSize ? (this.number(cornerSize.value, '"cornerSize"', 0, 40) ?? 0) : 0;
    const width = get("width");
    const wide = width && this.pair(width.value, '"width"', 24, 480);
    if (width && wide && wide[0] > wide[1])
      this.ctx.error(
        width.value,
        "invalid-value",
        `"width" is the least and then the most: [${wide[1]}, ${wide[0]}].`,
      );
    const sheet = { words: false };
    const children = this.children(get, "sheet", {
      depth: around.depth,
      sheet,
    });
    if (ink && paper.length && sheet.words) {
      const ratio = Math.min(
        ...onPaper(paper.map((name) => this.colors[name] ?? "")).map((on) =>
          contrast(this.colors[ink] ?? "", on),
        ),
      );
      if (ratio < LEAST_CONTRAST)
        ctx.error(
          get("ink")?.value,
          "low-contrast",
          `"${ink}" on this paper has a contrast of ${(Math.floor(ratio * 10) / 10).toFixed(1)} to 1 where it is least; words need ${LEAST_CONTRAST}.`,
        );
    }
    return {
      kind: "sheet",
      ...this.placed(get),
      ...this.lay(get),
      children,
      paper,
      ink: ink ?? "",
      pad,
      corner,
      cornerSize: size,
      ...(get("edge") ? { edge: this.colorOf(get("edge")?.value, '"edge"') } : {}),
      shadow: option("shadow", SHADOWS, "none"),
      ...(wide ? { width: wide } : {}),
    };
  }

  private art(node: At): DrawingNode {
    const get = this.keys(node, "art", ["art", "size", "into", "place"]);
    const into = get("into");
    const size = this.pair(get("size")?.value, '"size"', 4, 480);
    if (Number((into?.value as { value?: unknown } | undefined)?.value) > size[1])
      this.ctx.error(
        into?.value,
        "invalid-value",
        `It is ${size[1]} high, and can reach no further.`,
      );
    return {
      kind: "art",
      ...this.placed(get),
      size,
      into: into ? (this.number(into.value, '"into"', 0, 96) ?? 0) : 0,
      paths: this.list(get("art")?.value, '"art"', 1, MOST_PATHS).map((n) => this.path(n)),
    };
  }

  private path(node: At) {
    const { ctx } = this;
    this.paths++;
    if (this.paths === MOST_PATHS + 1)
      ctx.error(node, "invalid-value", `A drawing has at most ${MOST_PATHS} paths.`);
    const get = this.keys(node, "a path", ["d", "fill", "stroke", "width", "opacity"]);
    const d = readString(ctx, get("d")?.value, '"d"') ?? "";
    // The letters and numbers of an SVG path and nothing else: it is written into the app's code.
    if (d && !/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9 ,.-]{1,2000}$/.test(d))
      ctx.error(
        get("d")?.value,
        "invalid-value",
        '"d" is an SVG path: M, L, H, V, C, S, Q, T, A, Z and numbers.',
      );
    const fill = get("fill");
    const stroke = get("stroke");
    if (!fill && !stroke)
      ctx.error(node, "missing-key", 'A path has a "fill", a "stroke" or both, by color name.');
    const width = get("width");
    const opacity = get("opacity");
    return {
      d,
      ...(fill ? { fill: this.colorOf(fill.value, '"fill"') } : {}),
      ...(stroke ? { stroke: this.colorOf(stroke.value, '"stroke"') } : {}),
      width: width ? (this.number(width.value, '"width"', 0.25, 24, false) ?? 1) : 1,
      opacity: opacity ? (this.number(opacity.value, '"opacity"', 0.05, 1, false) ?? 1) : 1,
    };
  }

  private slot(node: At, around: Around): DrawingNode | undefined {
    const { ctx } = this;
    const entries = mapEntries(ctx, node, "a slot") ?? [];
    const named = entries.find((e) => e.key === "slot")?.value;
    const part = this.only(named, '"slot"', DRAWN_PARTS);
    if (!part) return undefined;
    if (this.shown.has(part)) {
      ctx.error(named, "invalid-value", `The ${part} has a slot already: each part is shown once.`);
      return undefined;
    }
    this.shown.set(part, named);
    if (part === "picture") {
      const get = this.keys(node, "the picture's slot", ["slot", "ratio", "place", "turn"]);
      return {
        kind: "picture",
        ...this.placed(get),
        ratio: this.pair(get("ratio")?.value, '"ratio"', 1, 21),
      };
    }
    if (around.sheet) around.sheet.words = true;
    const get = this.keys(node, `the ${part}'s slot`, [
      "slot",
      "size",
      "face",
      "weight",
      "tone",
      "align",
      "place",
      "turn",
    ]);
    const option = <T extends string>(key: string, values: readonly T[], unsaid: T): T => {
      const entry = get(key);
      return (entry && this.only(entry.value, `"${key}"`, values)) ?? unsaid;
    };
    const tone = option("tone", TONES, "plain");
    if (tone === "muted" && around.sheet)
      ctx.error(
        get("tone")?.value,
        "invalid-value",
        "Words on a sheet are in its ink: muted is the theme's, for words outside one.",
      );
    return {
      kind: "words",
      part,
      ...this.placed(get),
      size: option("size", SIZES, "normal"),
      face: option("face", FACES, part === "title" ? "heading" : "body"),
      weight: option("weight", WEIGHTS, "normal"),
      tone,
      align: option("align", ["start", "center", "end"], "start"),
    };
  }

  private entries(node: At, what: string): Entry[] {
    return mapEntries(this.ctx, node, what) ?? [];
  }

  private keys(node: At, where: string, allowed: readonly string[]): Getter {
    const known = checkKeys(this.ctx, this.entries(node, where), where, { allowed });
    return (key) => known.find((e) => e.key === key);
  }

  private list(node: At, what: string, least: number, most: number): ParsedNode[] {
    if (!isSeq(node)) {
      this.ctx.error(node, "expected-list", `${what} must be a list.`);
      return [];
    }
    if (node.items.length < least || node.items.length > most)
      this.ctx.error(node, "invalid-value", `${what} has ${least} to ${most} entries.`);
    return node.items.slice(0, most) as ParsedNode[];
  }

  private only<T extends string | number | boolean>(
    node: At,
    what: string,
    values: readonly T[],
  ): T | undefined {
    const value = (node as { value?: unknown } | null | undefined)?.value;
    const found = values.find((v) => v === value);
    if (found === undefined)
      this.ctx.error(node, "invalid-value", `${what} is one of ${values.join(", ")}.`);
    return found;
  }

  private number(
    node: At,
    what: string,
    least: number,
    most: number,
    whole = true,
  ): number | undefined {
    const value = (node as { value?: unknown } | null | undefined)?.value;
    if (
      typeof value === "number" &&
      value >= least &&
      value <= most &&
      (!whole || Number.isInteger(value))
    )
      return value;
    this.ctx.error(
      node,
      "invalid-value",
      `${what} is a ${whole ? "whole " : ""}number from ${least} to ${most}.`,
    );
    return undefined;
  }

  private numbers(node: At, what: string, count: number, least: number, most: number): number[] {
    const given = this.list(node, what, count, count).map(
      (n) => this.number(n, `Each number of ${what}`, least, most) ?? least,
    );
    return Array.from({ length: count }, (_, i) => given[i] ?? least);
  }

  private pair(node: At, what: string, least: number, most: number): [number, number] {
    return this.numbers(node, what, 2, least, most) as [number, number];
  }
}

type Getter = (key: string) => Entry | undefined;
