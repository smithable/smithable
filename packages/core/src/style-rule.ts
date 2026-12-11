import { sha256Hex } from "./sha256.js";

/**
 * A style rule Smith or a person writes into src/custom/styles.css (docs/design/smith-style-rules.md):
 * one selector over the kit's hooks and declarations from an allow-list, each value held to its
 * range and units. What is not allowed is refused with the part named, never clamped. The CSS
 * written is serialised from the parsed rule only, so the CLI, Studio and Smith check it alike.
 */

export const STYLE_HOOKS = ["page", "kit", "part", "field", "section"] as const;
export type StyleHook = (typeof STYLE_HOOKS)[number];
/** One compound of the selector: the hooks on one element. */
export type StyleCompound = { hook: StyleHook; value: string }[];
export type StyleWhere =
  | { kind: "everywhere" }
  | { kind: "page"; page: string }
  | { kind: "section"; page: string; section: string };
export type StyleDeclaration = { property: string; value: string };
export type StyleRule = {
  selector: StyleCompound[];
  /** One of the kit's breakpoints or a colour scheme, when the rule holds only there. */
  media?: string;
  declarations: StyleDeclaration[];
};
export type StyleRefusal = { ok: false; part: string; reason: string };
export type StyleChecked = { ok: true; rule: StyleRule; where: StyleWhere } | StyleRefusal;

/** The at-rules a rule may sit in: the kit's breakpoints (Tailwind's) and the colour scheme. */
export const STYLE_MEDIA = [
  "(max-width: 639px)",
  "(min-width: 640px)",
  "(min-width: 768px)",
  "(min-width: 1024px)",
  "(prefers-color-scheme: dark)",
  "(prefers-color-scheme: light)",
];

/** The theme's colour variables (src/theme.css), so a colour follows light and dark. */
export const STYLE_COLOR_VARIABLES = [
  ...["background", "foreground", "card", "card-foreground", "border", "input", "ring", "hover"],
  ...["primary", "primary-foreground", "primary-hover", "primary-text"],
  ...["secondary", "secondary-foreground", "muted", "muted-foreground"],
  ...["accent", "accent-foreground", "destructive", "destructive-foreground", "destructive-hover"],
  ...["success", "success-foreground", "warning", "warning-foreground"],
  ...["sidebar", "sidebar-foreground", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5"],
];

/**
 * The bounds, in the units the kit uses. Type size is in rem only, so a part's size never
 * compounds into the parts inside it; spacing at its most leaves a phone's 390 px most of its width.
 */
export const STYLE_BOUNDS = {
  fontSize: { least: 0.75, most: 2.5, unit: "rem" },
  spacing: { least: 0, most: 3, unit: "rem" },
  borderWidth: { least: 0, most: 8, unit: "px" },
  radius: { least: 0, most: 2, unit: "rem" },
  shadowOffset: { least: -24, most: 24, unit: "px" },
  shadowBlur: { least: 0, most: 48, unit: "px" },
  shadowSpread: { least: -8, most: 8, unit: "px" },
  lineHeight: { least: 1, most: 2, unit: "" },
  /** Opacity's floor: two rules nested inside the kit's most faded part (0.5) keep 0.3. */
  opacity: { least: 0.8, most: 1, unit: "" },
} as const;
type Bound = { least: number; most: number; unit: string };

type Check = (value: string) => string | undefined;

const NUMBER = /^(-?(?:\d+(?:\.\d+)?|\.\d+))([a-z%]*)$/;

function length(bound: Bound, name: string): Check {
  return (value) => {
    const m = NUMBER.exec(value);
    if (!m) return `${name} must be a number in ${bound.unit || "no unit"}`;
    const n = Number(m[1]);
    const unit = m[2] as string;
    if (unit !== bound.unit && !(n === 0 && unit === ""))
      return `${name} is in ${bound.unit || "no unit"}, not ${unit || "no unit"}`;
    if (n < bound.least || n > bound.most)
      return `${name} must be from ${bound.least}${bound.unit} to ${bound.most}${bound.unit}`;
    return undefined;
  };
}

/** 1 to `most` space-separated values, each held to the check. */
function several(check: Check, most: number): Check {
  return (value) => {
    const parts = value.split(/\s+/);
    if (parts.length > most) return `at most ${most} values`;
    for (const part of parts) {
      const wrong = check(part);
      if (wrong) return wrong;
    }
    return undefined;
  };
}

function color(value: string): string | undefined {
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return undefined;
  if (value === "transparent" || value === "currentColor") return undefined;
  const v = /^var\(--([a-z0-9-]+)\)$/.exec(value);
  if (v)
    return STYLE_COLOR_VARIABLES.includes(v[1] as string)
      ? undefined
      : `--${v[1]} is not one of the theme's colours`;
  const mix = /^color-mix\(in (?:oklab|oklch), (.+) (\d{1,3})%, (.+)\)$/.exec(value);
  if (mix && Number(mix[2]) <= 100) return color(mix[1] as string) ?? color(mix[3] as string);
  return "a colour is a theme variable like var(--primary), a hex colour, or color-mix of those";
}

/** Text's colour: one with nothing see-through in it, so a rule never hides the text it colours. */
function textColor(value: string): string | undefined {
  const wrong = color(value);
  if (wrong) return wrong;
  if (/transparent|#(?:[0-9a-f]{4}|[0-9a-f]{8})\b/i.test(value))
    return "text's colour may not be see-through: no transparent, no hex colour with alpha";
  return undefined;
}

/** The comma-separated arguments of a function, respecting nested parentheses. */
function args(text: string): string[] | undefined {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") depth--;
    else if (text[i] === "," && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
    if (depth < 0) return undefined;
  }
  out.push(text.slice(start).trim());
  return depth === 0 ? out : undefined;
}

/** The space-separated words of a value, a function's parentheses kept whole. */
function words(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let word = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (word) out.push(word);
      word = "";
    } else word += ch;
  }
  if (word) out.push(word);
  return out;
}

function gradient(value: string): string | undefined {
  const m = /^(linear|radial)-gradient\((.*)\)$/.exec(value);
  if (!m) return undefined;
  const stops = args(m[2] as string);
  if (!stops || stops.length < 2) return "a gradient needs at least two colours";
  const first = stops[0] as string;
  const lead =
    m[1] === "linear"
      ? /^(?:to (?:top|bottom|left|right)(?: (?:top|bottom|left|right))?|-?\d{1,3}deg)$/
      : /^(?:circle|ellipse)(?: at (?:center|top|bottom|left|right))?$/;
  for (const stop of lead.test(first) ? stops.slice(1) : stops) {
    const [c, at, ...rest] = stop.split(/\s+(?=\d+%$)/);
    if (rest.length || (at !== undefined && Number.parseInt(at, 10) > 100))
      return `the stop "${stop}" is not a colour and a percentage`;
    const wrong = color(c as string);
    if (wrong) return wrong;
  }
  return "";
}

function background(value: string): string | undefined {
  const g = gradient(value);
  if (g !== undefined) return g || undefined;
  return color(value);
}

function shadow(value: string): string | undefined {
  if (value === "none") return undefined;
  const shadows = args(value);
  if (!shadows || shadows.length > 2) return "at most two shadows";
  for (const one of shadows) {
    const parts = words(one);
    if (parts[0] === "inset") parts.shift();
    const lengths = parts.filter((w) => NUMBER.test(w));
    const colors = parts.filter((w) => !NUMBER.test(w));
    if (lengths.length < 2 || lengths.length > 4 || colors.length !== 1)
      return "a shadow is offsets, blur and spread in px, and one colour";
    const checks = [
      length(STYLE_BOUNDS.shadowOffset, "a shadow's offset"),
      length(STYLE_BOUNDS.shadowOffset, "a shadow's offset"),
      length(STYLE_BOUNDS.shadowBlur, "a shadow's blur"),
      length(STYLE_BOUNDS.shadowSpread, "a shadow's spread"),
    ];
    for (const [i, w] of lengths.entries()) {
      const wrong = (checks[i] as Check)(w);
      if (wrong) return wrong;
    }
    const wrong = color(colors[0] as string);
    if (wrong) return wrong;
  }
  return undefined;
}

const oneOf =
  (...words: string[]): Check =>
  (value) =>
    words.includes(value) ? undefined : `one of ${words.join(", ")}`;

const spacing = length(STYLE_BOUNDS.spacing, "spacing");
const borderWidth = length(STYLE_BOUNDS.borderWidth, "a border's width");
const borderStyle = oneOf("solid", "dashed", "dotted", "none");

function border(value: string): string | undefined {
  const parts = words(value);
  if (parts.length > 3) return "a border is a width, a style and a colour";
  for (const word of parts) {
    const wrong = NUMBER.test(word) ? borderWidth(word) : borderStyle(word) && color(word);
    if (wrong) return wrong;
  }
  return undefined;
}

/** The allow-list: a look's properties and what each value may be. Anything else is refused. */
export const STYLE_PROPERTIES: Record<string, Check> = {
  color: textColor,
  "background-color": color,
  background,
  "border-color": color,
  "border-width": several(borderWidth, 4),
  "border-style": borderStyle,
  border,
  "border-radius": several(length(STYLE_BOUNDS.radius, "a radius"), 4),
  "box-shadow": shadow,
  padding: several(spacing, 4),
  "padding-block": several(spacing, 2),
  "padding-inline": several(spacing, 2),
  "padding-top": spacing,
  "padding-right": spacing,
  "padding-bottom": spacing,
  "padding-left": spacing,
  gap: several(spacing, 2),
  "font-size": length(STYLE_BOUNDS.fontSize, "type size"),
  "font-weight": oneOf(
    "normal",
    "bold",
    "100",
    "200",
    "300",
    "400",
    "500",
    "600",
    "700",
    "800",
    "900",
  ),
  "font-style": oneOf("normal", "italic"),
  "line-height": length(STYLE_BOUNDS.lineHeight, "line height"),
  opacity: length(STYLE_BOUNDS.opacity, "opacity"),
};

const NAME = /^[a-z][a-z0-9_-]*$/i;
const refuse = (part: string, reason: string): StyleRefusal => ({ ok: false, part, reason });

function parseSelector(text: string): { ok: true; selector: StyleCompound[] } | StyleRefusal {
  const selector: StyleCompound[] = [];
  for (const word of text.trim().split(/\s+/)) {
    const compound: StyleCompound = [];
    let rest = word;
    while (rest) {
      const m = /^\[data-([a-z]+)="([^"]*)"\]/.exec(rest);
      if (!m)
        return refuse(
          rest,
          'a selector names only the kit\'s hooks, like [data-part="title"]: no classes, elements, pseudo-classes or *',
        );
      const hook = m[1] as StyleHook;
      if (!STYLE_HOOKS.includes(hook))
        return refuse(
          m[0],
          `data-${hook} is not one of the kit's hooks (${STYLE_HOOKS.map((h) => `data-${h}`).join(", ")})`,
        );
      if (!NAME.test(m[2] as string)) return refuse(m[0], "a hook's value is a name");
      compound.push({ hook, value: m[2] as string });
      rest = rest.slice(m[0].length);
    }
    selector.push(compound);
  }
  if (selector.length > 4) return refuse(text, "at most four parts, each inside the one before");
  return { ok: true, selector };
}

function whereOf(selector: StyleCompound[]): { ok: true; where: StyleWhere } | StyleRefusal {
  const pages = selector.flatMap((c, i) =>
    c.filter((h) => h.hook === "page").map((h) => ({ ...h, i })),
  );
  const sections = selector.flatMap((c, i) =>
    c.filter((h) => h.hook === "section").map((h) => ({ ...h, i })),
  );
  if (pages.length > 1) return refuse("data-page", "a rule names one page");
  if (pages[0] && (pages[0].i !== 0 || (selector[0] as StyleCompound).length > 1))
    return refuse(
      "data-page",
      'a page\'s rule starts with the page alone: [data-page="…"] then what is on it',
    );
  if (sections.length > 1) return refuse("data-section", "a rule names one section");
  if (sections[0] && !pages[0])
    return refuse(
      "data-section",
      "a section's name may be used on another page too: start with its page",
    );
  if (sections[0])
    return {
      ok: true,
      where: { kind: "section", page: pages[0]?.value as string, section: sections[0].value },
    };
  if (pages[0]) return { ok: true, where: { kind: "page", page: pages[0].value } };
  return { ok: true, where: { kind: "everywhere" } };
}

/**
 * Parses and checks a rule's CSS text: `selector { property: value; … }`, optionally inside one
 * `@media` of STYLE_MEDIA. Comments, `!important`, `url(`, other at-rules and anything off the
 * allow-list are refused with the part named.
 */
/** The longest rule text checked: one rule set is far shorter, and the checks stay quick. */
export const STYLE_RULE_MAX = 2000;

export function checkStyleRule(text: string): StyleChecked {
  const source = text.trim();
  if (source.length > STYLE_RULE_MAX)
    return refuse(
      `${source.slice(0, 40)}…`,
      `a rule is at most ${STYLE_RULE_MAX} characters; this one has ${source.length}`,
    );
  for (const [needle, reason] of [
    ["/*", "comments are not written into the stylesheet"],
    ["!important", "!important is not allowed: the file's rules already win over the kit's"],
    ["url(", "no url(…): a rule changes looks only, from nothing outside"],
    ["\\", "no escapes"],
    ["<", "no markup"],
  ] as const)
    if (source.toLowerCase().includes(needle)) return refuse(needle, reason);
  let media: string | undefined;
  let body = source;
  if (body.startsWith("@")) {
    // Parsed by position, not one pattern: no regular expression here can be made to run slowly.
    const open = body.indexOf("{");
    const m =
      body.startsWith("@media ") && open > 0 && body.endsWith("}")
        ? [body, body.slice(7, open).trim(), body.slice(open + 1, -1)]
        : undefined;
    if (!m)
      return refuse(
        body.slice(0, body.search(/[\s{]/)),
        "the only at-rule is @media with one of the kit's breakpoints or a colour scheme",
      );
    if (!STYLE_MEDIA.includes(m[1] as string))
      return refuse(m[1] as string, `the media must be one of ${STYLE_MEDIA.join(", ")}`);
    media = m[1];
    body = (m[2] as string).trim();
  }
  const m = /^([^{}]+)\{([^{}]*)\}$/.exec(body);
  if (!m)
    return refuse(body.slice(0, 40), "one rule set: a selector and its declarations in braces");
  const parsed = parseSelector(m[1] as string);
  if (!parsed.ok) return parsed;
  const where = whereOf(parsed.selector);
  if (!where.ok) return where;
  const declarations: StyleDeclaration[] = [];
  for (const line of (m[2] as string)
    .split(";")
    .map((l) => l.trim())
    .filter(Boolean)) {
    const colon = line.indexOf(":");
    const name = line.slice(0, colon).trim();
    const raw = line.slice(colon + 1).trim();
    if (colon < 0 || !/^[a-z-]+$/i.test(name) || !raw)
      return refuse(line, "a declaration is property: value");
    const property = name.toLowerCase();
    const value = raw.split(/\s/).filter(Boolean).join(" ");
    const check = STYLE_PROPERTIES[property];
    if (!check)
      return refuse(
        property,
        `${property} is not a look a rule may change (allowed: ${Object.keys(STYLE_PROPERTIES).join(", ")})`,
      );
    const wrong = check(value);
    if (wrong) return refuse(`${property}: ${value}`, wrong);
    // A plain colour is written as background-color: the shorthand would take a variable as an image.
    const as =
      property === "background" && !/^(?:linear|radial)-gradient\(/.test(value)
        ? "background-color"
        : property;
    if (declarations.some((x) => x.property === as)) return refuse(property, `${as} is set twice`);
    declarations.push({ property: as, value });
  }
  if (!declarations.length) return refuse(m[1]?.trim() ?? "", "the rule changes nothing");
  return {
    ok: true,
    rule: { selector: parsed.selector, ...(media ? { media } : {}), declarations },
    where: where.where,
  };
}

const selectorText = (selector: StyleCompound[]) =>
  selector.map((c) => c.map((h) => `[data-${h.hook}="${h.value}"]`).join("")).join(" ");

/**
 * The CSS of a checked rule. A shadow is written apart and never on a focused control
 * (:not(:focus-visible)), so the kit's focus ring, itself a shadow, is kept.
 */
export function serializeStyleRule(rule: StyleRule): string {
  // A rule is plain data and may have changed since it was checked: each part is checked again.
  const bad =
    (rule.media !== undefined && !STYLE_MEDIA.includes(rule.media)) ||
    !rule.declarations.length ||
    !rule.selector.length ||
    rule.selector.length > 4 ||
    // Every slot, holes included (some() and whereOf skip a deleted compound).
    Array.from(rule.selector).some(
      (c) =>
        !Array.isArray(c) ||
        !c.length ||
        Array.from(c).some((h) => !h || !STYLE_HOOKS.includes(h.hook) || !NAME.test(h.value)),
    ) ||
    !whereOf(rule.selector).ok ||
    rule.declarations.some((d) => {
      const check = Object.hasOwn(STYLE_PROPERTIES, d.property)
        ? STYLE_PROPERTIES[d.property]
        : undefined;
      return (
        !check ||
        check(d.value) !== undefined ||
        /[;{}]/.test(d.value) ||
        (d.property === "background" && !d.value.includes("gradient("))
      );
    });
  if (bad) throw new Error("The style rule is not a checked one.");
  const sel = selectorText(rule.selector);
  const block = (s: string, ds: StyleDeclaration[], pad: string) =>
    `${pad}${s} {\n${ds.map((d) => `${pad}  ${d.property}: ${d.value};\n`).join("")}${pad}}\n`;
  const pad = rule.media ? "  " : "";
  const plain = rule.declarations.filter((d) => d.property !== "box-shadow");
  const shadows = rule.declarations.filter((d) => d.property === "box-shadow");
  const sets = [
    ...(plain.length ? [block(sel, plain, pad)] : []),
    ...(shadows.length ? [block(`${sel}:not(:focus-visible)`, shadows, pad)] : []),
  ].join("");
  return rule.media ? `@media ${rule.media} {\n${sets}}\n` : sets;
}

/** The rule's hash, of its serialised CSS: what Apply carries and the command checks. */
export const styleRuleHash = (rule: StyleRule): string => sha256Hex(serializeStyleRule(rule));
/** The rule set's id in its marker line. */
export const styleRuleId = (rule: StyleRule): string => `r${styleRuleHash(rule).slice(0, 12)}`;

export const STYLE_BLOCK_START =
  "/* smithable:style-rules start: written by Smithable, one rule set a request */";
export const STYLE_BLOCK_END = "/* smithable:style-rules end */";
const RULE_MARK = /^\/\* smithable:rule (r[0-9a-f]{12}) \*\/$/;

type Block =
  | { ok: true; start: number; end: number; rules: { id: string; from: number; to: number }[] }
  | { ok: false; line: number; reason: string };

/** Finds the marked block in styles.css: none, or one well-formed pair. */
function findBlock(text: string): Block | undefined {
  const lines = text.split("\n");
  let offset = 0;
  let start: number | undefined;
  let end: number | undefined;
  const rules: { id: string; from: number }[] = [];
  for (const [i, raw] of lines.entries()) {
    const line = raw.replace(/\r$/, "");
    if (line.includes("smithable:style-rules start")) {
      if (line !== STYLE_BLOCK_START || start !== undefined)
        return { ok: false, line: i + 1, reason: "the start marker is there twice, or changed" };
      start = offset;
    } else if (line.includes("smithable:style-rules end")) {
      if (line !== STYLE_BLOCK_END || start === undefined || end !== undefined)
        return { ok: false, line: i + 1, reason: "an end marker without its start, or twice" };
      end = offset;
    } else if (line.includes("smithable:rule ")) {
      const m = RULE_MARK.exec(line);
      if (!m || start === undefined || end !== undefined)
        return { ok: false, line: i + 1, reason: "a rule's marker outside the block, or changed" };
      rules.push({ id: m[1] as string, from: offset });
    }
    offset += raw.length + 1;
  }
  if (start === undefined && end === undefined) return undefined;
  if (end === undefined)
    return { ok: false, line: lines.length, reason: "the block's end marker is missing" };
  return {
    ok: true,
    start: start as number,
    end,
    rules: rules.map((r, i) => ({ ...r, to: rules[i + 1]?.from ?? end })),
  };
}

export type StylesEdit = { ok: true; text: string } | { ok: false; reason: string };

/** styles.css with the rule added to the marked block (made at the end when there is none); the file's other bytes kept. */
export function withStyleRule(text: string, rule: StyleRule): StylesEdit {
  const block = findBlock(text);
  if (block && !block.ok)
    return {
      ok: false,
      reason: `src/custom/styles.css line ${block.line}: ${block.reason}; nothing was written`,
    };
  const id = styleRuleId(rule);
  if (block?.rules.some((r) => r.id === id))
    return { ok: false, reason: `the rule is already applied (${id})` };
  const entry = `/* smithable:rule ${id} */\n${serializeStyleRule(rule)}`;
  if (!block) {
    const gap = text === "" || text.endsWith("\n") ? "" : "\n";
    return {
      ok: true,
      text: `${text}${gap}${text === "" ? "" : "\n"}${STYLE_BLOCK_START}\n${entry}${STYLE_BLOCK_END}\n`,
    };
  }
  return { ok: true, text: text.slice(0, block.end) + entry + text.slice(block.end) };
}

/** styles.css without the rule set `id`; the block's markers and the file's other bytes kept. */
export function withoutStyleRule(text: string, id: string): StylesEdit {
  const block = findBlock(text);
  if (block && !block.ok)
    return {
      ok: false,
      reason: `src/custom/styles.css line ${block.line}: ${block.reason}; nothing was written`,
    };
  const found = block?.rules.find((r) => r.id === id);
  if (!found) return { ok: false, reason: `there is no applied rule ${id}` };
  // Only the rule set its id names: an entry changed by hand, or a marker lost, is refused.
  const body = text.slice(text.indexOf("\n", found.from) + 1, found.to);
  if (`r${sha256Hex(body).slice(0, 12)}` !== id)
    return {
      ok: false,
      reason: `the rule ${id} was changed by hand or lost its neighbour's marker; edit the file yourself`,
    };
  return { ok: true, text: text.slice(0, found.from) + text.slice(found.to) };
}

/** styles.css with Smithable's marker lines taken out and the rules kept, for a detached app. */
export function withoutStyleMarkers(text: string): string {
  return text
    .split("\n")
    .filter((raw) => {
      const line = raw.replace(/\r$/, "");
      return line !== STYLE_BLOCK_START && line !== STYLE_BLOCK_END && !RULE_MARK.test(line);
    })
    .join("\n");
}

/** The ids of the applied rules, in order; a refusal when the markers are broken. */
export function styleRuleIds(
  text: string,
): { ok: true; ids: string[] } | { ok: false; reason: string } {
  const block = findBlock(text);
  if (block && !block.ok)
    return { ok: false, reason: `src/custom/styles.css line ${block.line}: ${block.reason}` };
  return { ok: true, ids: block?.rules.map((r) => r.id) ?? [] };
}

/** The applied rules with their text, in order, for Studio's list; a refusal when the markers are broken. */
export function appliedStyleRules(
  text: string,
): { ok: true; rules: { id: string; css: string }[] } | { ok: false; reason: string } {
  const block = findBlock(text);
  if (block && !block.ok)
    return { ok: false, reason: `src/custom/styles.css line ${block.line}: ${block.reason}` };
  return {
    ok: true,
    rules: (block?.rules ?? []).map((r) => ({
      id: r.id,
      css: text.slice(text.indexOf("\n", r.from) + 1, r.to).trim(),
    })),
  };
}
