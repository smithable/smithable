// The drawings an app's sections are drawn with (drawings/<name>.yml, core's drawing.ts): for each,
// a component with its parts in order and a stylesheet of its own, in src/generated/drawings/. Both
// are plain: the numbers and colors of the file, scoped to the drawing's own class.
import {
  type DrawingIR,
  type DrawingNode,
  drawingNamed,
  type LandingSection,
  type PageIR,
  partsOf,
  type SpecIR,
  type UxIR,
  undrawable,
} from "@smithable/core";
import { HEADER } from "./shared.js";

/** The drawing a section is drawn with, where the project has it and it can draw the section. */
export function sectionDrawing(
  ir: SpecIR,
  ux: UxIR,
  page: PageIR,
  section: LandingSection,
  drawings: readonly DrawingIR[] | undefined,
): DrawingIR | undefined {
  const look = section.own ? undefined : ux.pages[page.id]?.looks?.[section.name];
  const drawing = look?.drawing && drawingNamed(look.drawing, drawings);
  return drawing && !undrawable(ir, section, look, drawing) ? drawing : undefined;
}

/** Its component: a name that no model, page or part of the kit has, and no other drawing. */
export const drawingComponent = (name: string) => `Drawing_${name.replace(/-/g, "_")}`;

/** The files of the drawings in use, by path; an app that draws nothing has none. */
export function drawingFiles(
  ir: SpecIR,
  ux: UxIR,
  drawings: readonly DrawingIR[] | undefined,
): Record<string, string> {
  return Object.fromEntries(
    usedDrawings(ir, ux, drawings).flatMap((drawing) => [
      [`src/generated/drawings/${drawing.name}.tsx`, drawingTsx(drawing)],
      [`src/generated/drawings/${drawing.name}.css`, drawingCss(drawing)],
    ]),
  );
}

export const usedDrawings = (
  ir: SpecIR,
  ux: UxIR,
  drawings: readonly DrawingIR[] | undefined,
): DrawingIR[] => {
  const used = new Map<string, DrawingIR>();
  for (const page of ir.pages)
    for (const section of page.sections) {
      const drawing = sectionDrawing(ir, ux, page, section, drawings);
      if (drawing) used.set(drawing.name, drawing);
    }
  return [...used.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
};

/** Each node with the class it is styled by: its kind and its place among its kind. */
function named(item: DrawingNode): Map<DrawingNode, string> {
  const classes = new Map<DrawingNode, string>();
  const count: Record<string, number> = {};
  const walk = (node: DrawingNode) => {
    const kind = node.kind === "words" ? node.part : node.kind;
    count[kind] = (count[kind] ?? 0) + 1;
    classes.set(node, `${kind}-${count[kind]}`);
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(item);
  return classes;
}

/** A color of the drawing's, by its name there. */
const colorOf = (drawing: DrawingIR) => (name: string) => {
  const color = drawing.colors[name];
  if (!color) throw new Error(`The drawing ${drawing.name} has no color "${name}".`);
  return color;
};

function drawingTsx(drawing: DrawingIR): string {
  const classes = named(drawing.item);
  const color = colorOf(drawing);
  const shown = new Set(partsOf(drawing.item));
  const lines = (node: DrawingNode, indent: string): string => {
    const at = ` className="${classes.get(node)}"`;
    switch (node.kind) {
      case "picture":
        return `${indent}<DrawnPicture card={card}${at} />`;
      case "words":
        return `${indent}<DrawnWords card={card} part="${node.part}"${at} />`;
      case "art":
        return `${indent}<svg${at} viewBox="0 0 ${node.size.join(" ")}" aria-hidden="true">
${node.paths
  .map(
    (p) =>
      `${indent}  <path d=${JSON.stringify(p.d)} fill="${p.fill ? color(p.fill) : "none"}"${p.stroke ? ` stroke="${color(p.stroke)}" strokeWidth={${p.width}}` : ""}${p.opacity === 1 ? "" : ` opacity={${p.opacity}}`} />`,
  )
  .join("\n")}
${indent}</svg>`;
      default:
        return `${indent}<div${at}>
${node.children.map((child) => lines(child, `${indent}  `)).join("\n")}
${indent}</div>`;
    }
  };
  const kit = [
    "type Drawn",
    ...(shown.has("picture") ? ["DrawnPicture"] : []),
    "DrawnRecords",
    "DrawnWords",
  ];
  return `${HEADER.replace("smithable.yml", `drawings/${drawing.name}.yml`)}import { ${kit.join(", ")} } from "#/kit/DrawnRecords";

/** What fits: fewer records, a part missing or longer words, and the section is its ordinary self. */
const fits = {
  items: ${drawing.items},
  needs: [${drawing.needs.map((part) => JSON.stringify(part)).join(", ")}],
  limits: { ${Object.entries(drawing.limits)
    .map(([part, most]) => `${part}: ${most}`)
    .join(", ")} },
} as const;

export function ${drawingComponent(drawing.name)}(props: Drawn) {
  return (
    <DrawnRecords
      {...props}
      drawing="${drawing.name}"
      fits={fits}
      draw={(card) => (
${lines(drawing.item, "        ")}
      )}
    />
  );
}
`;
}

const ALIGN = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" };
const SIZE = {
  small: "0.875rem",
  normal: "1rem",
  large: "1.125rem",
  huge: "clamp(1.5rem, 1.25rem + 1.5vw, 2.35rem)",
};
/** The largest letters of an amount of ten characters, and of more: €12,900.00, €125,000.00. */
const LONG_AMOUNT = {
  "[data-long]": "clamp(1.25rem, 1.05rem + 1.1vw, 2rem)",
  '[data-long="more"]': "clamp(1.125rem, 0.95rem + 0.9vw, 1.75rem)",
};
const SHADOW = "drop-shadow(0 1px 1px rgb(0 0 0 / 0.18)) drop-shadow(0 6px 10px rgb(0 0 0 / 0.14))";

/** The outline of a sheet with its corners cut off, `by` pixels. */
const cut = (by: number, topOnly: boolean) =>
  `polygon(${[
    `${by}px 0`,
    `calc(100% - ${by}px) 0`,
    `100% ${by}px`,
    ...(topOnly
      ? ["100% 100%", "0 100%"]
      : [
          `100% calc(100% - ${by}px)`,
          `calc(100% - ${by}px) 100%`,
          `${by}px 100%`,
          `0 calc(100% - ${by}px)`,
        ]),
    `0 ${by}px`,
  ].join(", ")})`;

/** Whether it takes the room it is given: all but art, and a sheet of a width of its own. */
const fills = (node: DrawingNode): boolean =>
  node.kind === "sheet"
    ? !node.width
    : "children" in node
      ? node.children.some(fills)
      : node.kind !== "art";

function drawingCss(drawing: DrawingIR): string {
  const classes = named(drawing.item);
  const color = colorOf(drawing);
  const scope = `.drawn-${drawing.name}`;
  const rules: string[] = [];
  const rule = (selector: string, lines: (string | false | undefined)[], media?: string) => {
    const said = lines.filter(Boolean);
    if (!said.length) return;
    const body = `${scope}${selector} {\n${said.map((line) => `  ${line};`).join("\n")}\n}`;
    rules.push(media ? `@media ${media} {\n${body.replace(/^/gm, "  ")}\n}` : body);
  };
  const { columns, gap, phoneGap } = drawing.grid;
  const across = (n: number) => `grid-template-columns: repeat(${n}, minmax(0, 1fr))`;
  rule("", ["display: grid", across(columns[1]), `gap: ${phoneGap[0]}px ${phoneGap[1]}px`]);
  const middle = Math.min(columns[0], 3);
  if (middle !== columns[1] || gap.join() !== phoneGap.join())
    rule("", [across(middle), `gap: ${gap[0]}px ${gap[1]}px`], "(min-width: 40rem)");
  if (columns[0] !== middle) rule("", [across(columns[0])], "(min-width: 64rem)");
  /** `gap` is that of the stack or row it stands in. */
  const walk = (node: DrawingNode, around: { gap: number; row: boolean }) => {
    const at = ` .${classes.get(node)}`;
    const own: (string | false | undefined)[] = [
      node.place && `align-self: ${ALIGN[node.place]}`,
      // In a row the pictures and the words share what is left, and go to a line of their own
      // where that is too little to read or to see.
      around.row && (fills(node) ? "flex: 1 1 9rem" : "flex: none"),
      around.row && "min-width: 0",
      around.row && "max-width: 100%",
    ];
    switch (node.kind) {
      case "stack":
      case "sheet":
      case "row": {
        const row = node.kind === "row";
        own.unshift(
          "display: flex",
          `flex-direction: ${row ? (node.reverse ? "row-reverse" : "row") : "column"}`,
          `align-items: ${ALIGN[node.align]}`,
          row && "flex-wrap: wrap",
          node.gap > 0 && `gap: ${node.gap}px`,
        );
        if (node.kind === "sheet") {
          const paper =
            node.paper.length > 1
              ? `linear-gradient(${node.paper.map(color).join(", ")})`
              : color(node.paper[0] as string);
          own.push(
            `color: ${color(node.ink)}`,
            `padding: ${node.pad.map((n) => `${n}px`).join(" ")}`,
            node.width && `min-width: min(${node.width[0]}px, 100%)`,
            node.width && `max-width: min(${node.width[1]}px, 100%)`,
            node.shadow === "soft" && `filter: ${SHADOW}`,
          );
          if (node.corner === "cut" || node.corner === "cut-top") {
            // Cut corners cut a border and a shadow too: the edge and the paper are two layers under
            // the words, and the shadow is the whole sheet's.
            own.push("position: relative", "isolation: isolate");
            const layer = (inset: number, background: string) => [
              'content: ""',
              "position: absolute",
              `inset: ${inset}px`,
              "z-index: -1",
              `background: ${background}`,
              `clip-path: ${cut(node.cornerSize, node.corner === "cut-top")}`,
            ];
            if (node.edge) rule(`${at}::before`, layer(0, color(node.edge)));
            rule(`${at}::after`, layer(node.edge ? 1 : 0, paper));
          } else
            own.push(
              `background: ${paper}`,
              node.corner === "round" && `border-radius: ${node.cornerSize}px`,
              node.edge && `border: 1px solid ${color(node.edge)}`,
            );
        }
        rule(at, own);
        for (const child of node.children) walk(child, { gap: node.gap, row });
        // After its parts' own rules: each is as high as what it holds.
        if (row && node.stacks) {
          const phone = "(max-width: 39.99rem)";
          rule(at, ["flex-flow: column", "align-items: stretch"], phone);
          rule(`${at} > *`, ["flex: none"], phone);
        }
        break;
      }
      case "art":
        rule(at, [
          ...own,
          "display: block",
          "flex: none",
          `width: ${node.size[0]}px`,
          `height: ${node.size[1]}px`,
          "max-width: 100%",
          "pointer-events: none",
          // It reaches down into the padding of the sheet after it, over its paper.
          ...(node.into
            ? ["position: relative", "z-index: 1", `margin-bottom: -${node.into + around.gap}px`]
            : []),
        ]);
        break;
      case "picture":
        rule(at, [...own, "display: block", "width: 100%"]);
        rule(`${at} img`, [
          "display: block",
          "width: 100%",
          `aspect-ratio: ${node.ratio.join(" / ")}`,
          "object-fit: cover",
        ]);
        break;
      case "words":
        rule(at, [
          ...own,
          "margin: 0",
          `font-size: ${SIZE[node.size]}`,
          `font-weight: ${node.weight === "bold" ? 700 : 400}`,
          "line-height: 1.3",
          `text-align: ${node.align}`,
          "overflow-wrap: anywhere",
          node.face === "heading" && "font-family: var(--font-heading, inherit)",
          node.tone === "muted" && "color: var(--muted-foreground)",
          node.part === "amount" && "font-variant-numeric: tabular-nums",
        ]);
        if (node.part === "amount" && node.size === "huge")
          for (const [long, size] of Object.entries(LONG_AMOUNT))
            rule(`${at}${long}`, [`font-size: ${size}`]);
    }
    // One record leans after the other, and round again; each hangs from its top.
    if (node.turn?.some(Boolean)) rule(at, ["transform-origin: top"]);
    node.turn?.forEach((degrees, i, all) => {
      if (degrees)
        rule(` > li:nth-child(${all.length}n + ${i + 1})${at}`, [`rotate: ${degrees}deg`]);
    });
  };
  walk(drawing.item, { gap: 0, row: false });
  return `/* Generated by Smithable from drawings/${drawing.name}.yml. Do not edit: this file is overwritten on every change. */
${rules.join("\n")}
`;
}
