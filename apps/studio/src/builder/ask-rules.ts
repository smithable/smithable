import { FONTS, THEME_PRESETS } from "@smithable/core";

/**
 * What a line says to the sample users, when it is that: let them run, or stop them. A bare
 * "stop" is theirs only while they run; otherwise it is said to Smith.
 */
export function peopleCommand(
  text: string,
  running = false,
): "run" | "everything" | "pause" | undefined {
  const said = text
    .toLowerCase()
    .replace(/^(please|ok|okay|now)[, ]+/, "")
    .replace(/[\s.!]+$/, "")
    .replace(/,? please$/, "");
  const who = "(them|the sample users|the people|sample users|people)";
  if (
    new RegExp(
      `^(let ${who} (run|go|loose)|(start|run) ${who}|show (me )?${who} (using|in use)( it| the app)?)$`,
    ).test(said)
  )
    return "run";
  // Trying everything (sample-users.md §3a): every move's variants, for faults.
  if (/^(try|test) everything$/.test(said) || new RegExp(`^let ${who} try everything$`).test(said))
    return "everything";
  if (new RegExp(`^(stop|pause) ${who}$`).test(said)) return "pause";
  if (running && /^(stop|pause)$/.test(said)) return "pause";
  return undefined;
}

/**
 * The words that lean on the last request go with it (studio-v3.md §2): a short line ("yes",
 * "the second one") or one that begins with a word that needs what came before, within a
 * minute of it, or within five when Smith had asked a question. A longer line that does not
 * lean stands alone, even after a question. By pattern, no model.
 */
export function followUp(
  text: string,
  last: { text: string; at: number; question: boolean } | undefined,
): string {
  if (!last) return text;
  const short = text.split(/\s+/).length <= 3;
  const leaning =
    /^(yes|no|ok|also|and|but|it|that|this|them|those|the (first|second|third|last|other)( one)?)\b/i.test(
      text,
    );
  const age = Date.now() - last.at;
  const recent = age < 60_000 || (last.question && age < 5 * 60_000);
  return (short || leaning) && recent ? `${last.text} (${text})` : text;
}

/**
 * A request to leave feedback, read by rule (A 242): the words to start the panel with (empty for
 * "I want to leave feedback"), or undefined when it is not one.
 */
export function feedbackRequest(text: string): string | undefined {
  // "palaute:" is feedback in Finnish (T731); Swedish says feedback too.
  const words = /^(?:feedback|palaute)\s*:\s*([\s\S]+)$/i.exec(text);
  if (words) return (words[1] ?? "").trim();
  if (
    /^(?:i(?:'d| would)? (?:want|like) to |can i |let me |i want to |please )?(?:leave|give|send) (?:you |some |my )?feedback[.!?]*$/i.test(
      text,
    )
  )
    return "";
  return undefined;
}

/** What a request about the look is about, when it names nothing to change it to. */
export type LookAbout = "font" | "theme" | "colours" | "pictures" | "look";

const COLOUR_WORDS =
  /\b(red|orange|yellow|green|teal|cyan|blue|navy|indigo|purple|violet|pink|magenta|brown|beige|black|white|grey|gray|gold|silver|dark|light|warm|cool|calm|bright|muted|pastel)\b|#[0-9a-f]{3,8}\b/i;

/**
 * A request to change the app's look (theme, font, colours, pictures) that names no font, theme or
 * colour, read by rule (Johan, 2026-12-05): Smith opens the look's controls and says so, rather
 * than a model meeting a change it cannot make ("This changes nothing"). A request that names a
 * value ("use the Inter font", "make it blue") is not one: it goes on to be proposed. A follow-up
 * Studio joined to the last request ("… (Change the font)") is read by its last answer.
 */
export function lookRequest(text: string): LookAbout | undefined {
  const last = /\(([^()]+)\)\s*$/.exec(text)?.[1] ?? text;
  const said = last
    .toLowerCase()
    .replace(/[\s.!?]+$/, "")
    .trim();
  if (said.split(/\s+/).length > 10) return undefined;
  const names = [...FONTS, ...THEME_PRESETS].some((n) =>
    new RegExp(`\\b${n.toLowerCase().replace(/[-\s]+/g, "[-\\s]?")}\\b`).test(said),
  );
  // A size, a weight or a number is a change of its own (a style), proposed as asked; so is
  // anything named after "to" ("to semibold"), unless it names nothing ("to something else").
  const detail =
    /\b(sizes?|bigger|smaller|larger|small|large|tiny|huge|bold(er)?|semi-?bold|thin|italic|weight|heavy|condensed|serif|sans|mono(space)?|uppercase|px|rem|em|pt)\b|\d/;
  const nouns = LOOK_WORDS.map(([, words]) => words).join("|");
  const named = new RegExp(
    `\\b(?:${nouns})\\s+(?:to|into)\\s+(?!(?:something|another|a different|a new|some other|one)\\b)\\S`,
  );
  if (names || COLOUR_WORDS.test(said) || detail.test(said) || named.test(said)) return undefined;
  const changing =
    /^(?:i (?:want|would like) to |i['’]d like to |can (?:i|you) |let me |please |help me )?(?:change|switch|pick|choose|edit|update|try|set|swap|see|show me)\b|\b(?:another|a different|a new|other)\b/.test(
      said,
    );
  if (!changing) return undefined;
  return LOOK_WORDS.find(([, words]) => new RegExp(`\\b(?:${words})\\b`).test(said))?.[0];
}

/** The words for each part of the look, in the order they are told apart. */
const LOOK_WORDS: [LookAbout, string][] = [
  ["font", "fonts?|typefaces?|typography|lettering"],
  ["pictures", "pictures?|images?|photos?|illustrations?"],
  ["colours", "colou?rs?|palette"],
  ["theme", "themes?"],
  ["look", "look|style|design|appearance"],
];

/** Smith's line as he opens the look's controls for a request about it. */
export function lookLine(about: LookAbout): string {
  return about === "font"
    ? "Here is the look: pick a font under Font, or tell me which one."
    : about === "pictures"
      ? "Here is the look: the pictures are under Pictures. Pick a kind and a style, or tell me what you want."
      : about === "colours"
        ? "Here is the look: pick a theme or a colour, or tell me which colour."
        : about === "theme"
          ? "Here is the look: pick a theme, or tell me which one."
          : "Here is the look: the theme, the font and the pictures. Pick one, or tell me what to change.";
}
