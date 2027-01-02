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
 * The words before the gap in an answer a model offered with one ("Here is the number: …"), for
 * the box: what goes in the gap only the person knows, so it is never sent as it stands (T7333).
 * Undefined for a whole answer.
 */
export function beforeGap(option: string): string | undefined {
  const at = option.search(/\.{3}|…|_{3,}|<[^<>]+>|\[[^[\]]*\]/);
  return at < 0 ? undefined : option.slice(0, at).trimEnd();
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
  // The look's word is the object the request ends on (Fable's read of #1808): "change the
  // font", "I want a different theme", "change the app's look or theme", "change the font to
  // something else". A word of the look elsewhere ("add another picture field", "the photos
  // page") is another request, and anything named after it ("to Inter", "to semibold") a value.
  const prefix =
    "(?:i (?:want|would like) to |i['’]d like to |can (?:i|you) |let me |please |help me |i want |i would like |i['’]d like )?";
  const verb = "(?:(?:change|switch|pick|choose|edit|update|try|set|swap|see|show me|use) )";
  const owner = "(?:(?:the|my|our|its|this|a|an) )?(?:(?:app|site)['’]s )?";
  const fresh = "(?:another|a different|a new|some other|other|new|different) ";
  const tail =
    "(?: or (?:the )?themes?)?(?: of (?:the|my|this|our) (?:app|site))?(?: (?:to|into) (?:something else|something different|another one|a different one|a new one|another))?";
  for (const [about, words] of LOOK_WORDS) {
    const noun = `(?:${words})`;
    const asked = new RegExp(
      `^${prefix}(?:${verb}(?:${owner}|${fresh})|${verb}?${fresh})${noun}${tail}$`,
    );
    if (asked.test(said)) return about;
  }
  return undefined;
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
        ? "Here is the look: pick a theme or a color, or tell me which color."
        : about === "theme"
          ? "Here is the look: pick a theme, or tell me which one."
          : "Here is the look: the theme, the font and the pictures. Pick one, or tell me what to change.";
}
