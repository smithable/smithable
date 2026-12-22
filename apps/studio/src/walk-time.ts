/** How long a walk's line stays before the next stop: time to say it, or to read it. */
export const readingTime = (text: string) => 2500 + 350 * text.split(/\s+/).length;

/** The longest a voice still speaking holds a stop after that: one that never says it is done. */
export const VOICE_MS = 30_000;

/** The longest a stop waits for the preview to show its page before its line's time starts. */
export const SHOW_MS = 15_000;

/**
 * One stop of Smith's walk (T3184): calls `next` once its line has had time to be read, and not
 * before a voice that is saying it has finished (T3212: a slow voice was cut at the next stop).
 * That time starts once the preview shows the stop's page, or when it has had SHOW_MS: a slow
 * page was passed before it showed (T4520).
 * Once gone on, or left, it is over: what the voice does after that is another stop's.
 */
export function stayAt(text: string, next: () => void) {
  let read = false;
  let speaking = false;
  let over = false;
  let reading = false;
  const stop = () => {
    over = true;
    clearTimeout(timer);
  };
  const go = () => {
    if (over) return;
    stop();
    next();
  };
  const startReading = () => {
    if (over || reading) return;
    reading = true;
    clearTimeout(timer);
    timer = setTimeout(() => {
      read = true;
      if (speaking) timer = setTimeout(go, VOICE_MS);
      else go();
    }, readingTime(text));
  };
  let timer = setTimeout(startReading, SHOW_MS);
  return {
    voice(now: boolean) {
      const fell = speaking && !now;
      speaking = now;
      if (read && fell) go();
    },
    /** The preview shows the stop's page. */
    shown: startReading,
    stop,
  };
}
