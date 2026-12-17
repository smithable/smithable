import { sentences } from "./words";

/**
 * Smith's voice is a little faster than the browser's own at the speed shown as 1.0x (Johan,
 * 2026-12-05: "slightly faster and that should still say 1.0x"): the chosen speed (1, 1.5, 2) is
 * kept and shown as it is, and multiplied by this as it is handed to the voice.
 */
export const VOICE_PACE = 1.15;
/** Above twice the browser's speed voices start to slur or clip a sentence's end. */
const FASTEST = 2;

/** The rate the voice is given for a chosen speed. */
export const voiceRate = (speed: number) => Math.min(speed * VOICE_PACE, FASTEST);

/** Keep the current sentence until it finishes, including when a browser loses a paused voice. */
export function playback(
  synth: SpeechSynthesis,
  changed: (speaking: boolean) => void,
  blocked: () => void,
) {
  let queue: SpeechSynthesisUtterance[] = [];
  let current: SpeechSynthesisUtterance | undefined;
  let paused = false;
  // The browser refused to play: what was waiting is dropped and nothing more is taken until the
  // person turns the voice on again (resume), so a later touch of the page never lets out lines
  // said while the button showed it off (T2368).
  let held = false;
  const next = () => {
    if (paused || current) return;
    current = queue[0];
    if (!current) return changed(false);
    const utterance = current;
    utterance.onstart = () => {
      if (current === utterance && !paused) changed(true);
    };
    utterance.onend = () => {
      if (current !== utterance || paused) return;
      queue.shift();
      current = undefined;
      next();
    };
    utterance.onerror = (event) => {
      if (current !== utterance || paused) return;
      if (event.error === "not-allowed") {
        held = true;
        queue = [];
        current = undefined;
        changed(false);
        return blocked();
      }
      current = undefined;
      queue.shift();
      next();
    };
    synth.speak(utterance);
  };
  return {
    get busy() {
      return queue.length > 0;
    },
    speak(text: string, voice: SpeechSynthesisVoice, rate: number, volume = 1) {
      if (held) return;
      for (const piece of sentences(text)) {
        const utterance = new SpeechSynthesisUtterance(piece);
        utterance.voice = voice;
        utterance.lang = voice.lang;
        utterance.rate = voiceRate(rate);
        utterance.volume = volume;
        queue.push(utterance);
      }
      next();
    },
    pause() {
      paused = true;
      synth.pause();
      changed(false);
    },
    resume() {
      paused = false;
      held = false;
      synth.resume();
      if (current && synth.speaking) {
        changed(true);
      } else {
        // Some browsers discard paused audio. Replay only its unfinished sentence.
        if (current) {
          const restart = new SpeechSynthesisUtterance(current.text);
          restart.voice = current.voice;
          restart.lang = current.lang;
          restart.rate = current.rate;
          restart.volume = current.volume;
          queue[0] = restart;
          current = undefined;
          synth.cancel();
        }
        next();
      }
    },
    stop() {
      current = undefined;
      queue = [];
      paused = false;
      synth.cancel();
      synth.resume();
      changed(false);
    },
  };
}
