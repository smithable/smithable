// Smithable app kit: the id a form gives what it sends. A second press after a lost answer sends
// the same id, and the server answers with what the first one made (once.server.ts).

export const ONCE_HEADER = "x-sent-once";

/** The headers that name one submission. */
export type Once = { [ONCE_HEADER]: string };

export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join("-");

/** One for each thing sent: made when the form opens, and anew once it has gone through. */
export const newOnce = (): Once => ({ [ONCE_HEADER]: newId() });
