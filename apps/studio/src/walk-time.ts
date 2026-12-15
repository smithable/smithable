/** How long a walk's line stays before the next stop: time to say it, or to read it. */
export const readingTime = (text: string) => 2500 + 350 * text.split(/\s+/).length;

/** The longest a voice still speaking holds a stop after that: one that never says it is done. */
export const VOICE_MS = 30_000;

/**
 * One stop of Smith's walk (T3184): calls `next` once its line has had time to be read, and not
 * before a voice that is saying it has finished (T3212: a slow voice was cut at the next stop).
 */
export function stayAt(text: string, next: () => void) {
  let read = false;
  let speaking = false;
  const go = () => {
    clearTimeout(timer);
    next();
  };
  let timer = setTimeout(() => {
    read = true;
    if (speaking) timer = setTimeout(go, VOICE_MS);
    else go();
  }, readingTime(text));
  return {
    voice(now: boolean) {
      const fell = speaking && !now;
      speaking = now;
      if (read && fell) go();
    },
    stop: () => clearTimeout(timer),
  };
}
