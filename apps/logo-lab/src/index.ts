// Logos from a name, a description and a seed: the same three give the same files.
import { type Layer, type Mode, type Palette, svg } from "./draw.ts";
import { type Brief, markFor, RECIPES } from "./recipes.ts";
import { FONTS, type Match, PALETTES, subjectsOf, type Tone } from "./subjects.ts";

export interface Request {
  name: string;
  description?: string;
  /** Another number, other logos. */
  seed?: number;
  /** The brand's own colour takes the main one's place. */
  brand?: string;
  /** Only this recipe. */
  recipe?: string;
  tone?: Tone;
  count?: number;
}
export interface Logo {
  recipe: string;
  note: string;
  subject?: string;
  /** The word of the text that said the subject. */
  because?: string;
  font: string;
  /** How well it suits, about 0 to 1. */
  score: number;
  svg: Record<Mode, string>;
  /** The square mark. */
  mark: Record<Mode, string>;
}

function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
/** Mulberry32. */
function randomOf(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .flatMap((w) => w.match(/[\p{L}\p{N}]/u)?.[0] ?? [])
    .slice(0, 2)
    .join("")
    .toUpperCase();

const TRIES = 6;
const PLAIN: { palettes: string[]; tones: Tone[] } = {
  palettes: ["signal", "violet", "mint", "slate", "reef", "mono"],
  tones: ["clean", "bold", "tech", "soft"],
};

/** The logos that suit, the best first, no two by one recipe. */
export function logos(req: Request): Logo[] {
  const { name, description = "", seed = 1, count = 8 } = req;
  if (!initialsOf(name)) return [];
  const matches = subjectsOf(name, description).slice(0, 3);
  const top = matches[0]?.score ?? 0;
  const near = matches.filter((m) => m.score >= top * 0.5);
  const best = new Map<string, Omit<Logo, "svg" | "mark"> & { brief: Brief; layers: Layer[] }>();
  const said = `${name} ${description}`.toLowerCase();
  for (const [recipe, { make, needs, without, line }] of Object.entries(RECIPES)) {
    if (req.recipe && req.recipe !== recipe) continue;
    if (without === "symbol" && near.length) continue;
    // Whether a symbol suits a letter is no matter of chance: those recipes try each one.
    const eachSymbol = ["swap", "dot", "perch"].includes(recipe);
    const tries = eachSymbol ? near.reduce((n, m) => n + m.subject.symbols.length, 0) : TRIES;
    for (let i = 0; i < tries; i++) {
      const random = randomOf(hash(`${name}\n${seed}\n${recipe}\n${i}`));
      const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
      // The best subject for the first tries, one close behind it for the others.
      let nth = i;
      let m: Match | undefined = near[i < 4 ? 0 : i % near.length];
      if (eachSymbol)
        for (m = near[0]; m && nth >= m.subject.symbols.length; m = near[near.indexOf(m) + 1])
          nth -= m.subject.symbols.length;
      const subject = m?.subject;
      if (needs === "symbol" && !subject) break;
      if (needs && needs !== "symbol" && !subject?.treatments.includes(needs)) continue;
      const tone = req.tone ?? pick(subject?.tones.length ? subject.tones : PLAIN.tones);
      const place = eachSymbol
        ? nth
        : subject
          ? Math.min(
              subject.symbols.length - 1,
              Math.floor(random() ** 1.6 * subject.symbols.length),
            )
          : 0;
      const symbolId = subject?.symbols[place];
      const base = PALETTES[pick(subject?.palettes ?? PLAIN.palettes)] as Palette;
      const palette: Palette = req.brand ? [base[0], req.brand, base[2]] : base;
      const brief: Brief = {
        name,
        initials: initialsOf(name),
        ...(subject ? { subject } : {}),
        ...(symbolId ? { symbol: symbolId } : {}),
        tone,
        font: pick(FONTS[tone]),
        palette,
        random,
      };
      const draft = make(brief);
      if (!draft) continue;
      // The subject's first symbol says it plainest; a treatment has none to lose by.
      const score =
        draft.fit -
        (needs === "symbol" ? (symbolId && said.includes(symbolId) ? -0.08 : place * 0.02) : 0) -
        (m && m.subject !== near[0]?.subject ? 0.05 : 0) +
        random() * 0.05 -
        (line ? Math.max(0, name.length - 13) * 0.015 : 0);
      if ((best.get(recipe)?.score ?? -1) >= score) continue;
      best.set(recipe, {
        recipe,
        note: draft.note,
        ...(subject ? { subject: subject.id, because: m?.word as string } : {}),
        font: brief.font,
        score,
        brief,
        layers: draft.layers,
      });
    }
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || (a.recipe < b.recipe ? -1 : 1))
    .slice(0, count)
    .map(({ brief, layers, ...logo }) => {
      const id = hash(`${name}\n${seed}\n${logo.recipe}`).toString(36);
      const frame = { title: name, palette: brief.palette };
      const both = (of: Layer[], more: { id: string; pad?: number; square?: boolean }) => {
        const file = (mode: Mode) =>
          svg(of, { ...frame, ...more, mode, id: `${more.id}${mode[0]}` });
        return { light: file("light"), dark: file("dark") };
      };
      return {
        ...logo,
        svg: both(layers, { id: `l${id}`, pad: 20 }),
        mark: both(markFor(brief), { id: `m${id}`, square: true }),
      };
    });
}
