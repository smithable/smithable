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
