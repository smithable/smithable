/**
 * Whether the event stream's opening asks for the project again. After a reconnect it does:
 * whatever changed meanwhile was not heard. At the start the project is being read already, and
 * the two may reach Studio's server in either order: only when both carry the same `at` (what the
 * server had told its pages by then) was nothing missed between them. A first read that failed
 * carries none.
 */
export function streamOpened(catchUp: () => void) {
  let openings = 0;
  let stream: string | undefined;
  let read: { at: string | undefined } | undefined;
  const compare = () => {
    if (stream !== undefined && read && read.at !== stream) catchUp();
  };
  return {
    open() {
      if (++openings > 1) catchUp();
    },
    /** The opened stream's `at`; a later opening's says nothing, since that one asks anyway. */
    at(at: string) {
      if (openings > 1 || stream !== undefined) return;
      stream = at;
      compare();
    },
    /** The first read ended, with the project's `at` or without. */
    read(at: string | undefined) {
      read = { at };
      compare();
    },
  };
}
