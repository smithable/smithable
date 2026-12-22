import { afterEdit, type Heard } from "./heard";

/**
 * Words heard but not final yet (T4350) sit at the end of Smith's box while they are spoken, and are taken out again
 * before the next interim or the final words go in. The state remembers where they went in (`at`) and what was added
 * (`text`, separator included), and follows the person's own edits of the box like the dictated stretches do: an edit
 * outside them moves them along; one that touches them ends the provisional words (what is left stays as typed) and
 * the rest of that utterance is not shown again until its final words or its end, so nothing typed is lost or doubled.
 */
export interface Interim {
  /** What the words heard so far added to the box, and where; none when nothing is showing. */
  shown?: { at: number; text: string };
  /** A typed edit ended the provisional words: show no more of this utterance until it is final or over. */
  muted: boolean;
}

export const noInterim = (): Interim => ({ muted: false });

function without(request: string, state: Interim): string {
  const { shown } = state;
  return shown && request.startsWith(shown.text, shown.at)
    ? request.slice(0, shown.at) + request.slice(shown.at + shown.text.length)
    : request;
}

/** The box with the words heard so far after what was typed; an empty `heard` takes them out. */
export function heardInterim(
  request: string,
  state: Interim,
  heard: string,
): { request: string; state: Interim } {
  const words = heard.trim();
  if (!words) return { request: without(request, state), state: noInterim() };
  if (state.muted) return { request, state };
  const base = without(request, state);
  const text = `${base && !/\s$/.test(base) ? " " : ""}${words}`;
  return { request: base + text, state: { shown: { at: base.length, text }, muted: false } };
}

/** The box when final words come in: the provisional words out, then the final ones after what was typed. */
export function heardFinal(
  request: string,
  state: Interim,
  text: string,
): { typed: string; request: string; state: Interim } {
  const typed = without(request, state);
  const trimmed = typed.trim();
  return { typed, request: trimmed ? `${trimmed} ${text}` : text, state: noInterim() };
}

/** The state after the person edited the box (`selected` as afterEdit takes it). */
export function afterTypedEdit(
  state: Interim,
  before: string,
  after: string,
  selected?: Heard,
): Interim {
  const { shown } = state;
  if (!shown) return state;
  const kept = afterEdit([[shown.at, shown.at + shown.text.length]], before, after, selected);
  const [only] = kept;
  return kept.length === 1 && only && after.startsWith(shown.text, only[0])
    ? { shown: { at: only[0], text: shown.text }, muted: false }
    : { muted: true };
}
