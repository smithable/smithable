// Smithable app kit: where a reply to an outgoing mail goes (`replyTo` in smithable.yml).

/**
 * A record's email field as the one address a reply goes to. The value may be a visitor's, so
 * anything but a single plain address (a line break, a second address, a name beside it) is left
 * out, and the mail goes without it.
 */
export function oneAddress(value: unknown): string | undefined {
  const text = typeof value === "string" ? value : "";
  return text.length <= 254 &&
    /^[^\s\p{C}@<>()[\],;:"\\]+@[^\s\p{C}@<>()[\],;:"\\]+\.[^\s\p{C}@<>()[\],;:"\\]+$/u.test(text)
    ? text
    : undefined;
}
