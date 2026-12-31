import type { Paused } from "@smithable/ai";

/** Free building paused, said plainly: why, until when, and that changes by rule still work. */
export function pausedText(paused: Paused): string {
  const until = new Date(paused.until).toLocaleString([], {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const why =
    paused.reason === "shared"
      ? "Free building is paused for everyone for now"
      : `Your free building for this ${paused.reason} is used up`;
  return `${why}; it continues on ${until}. Changes made by rule, with no model, still work.${paused.invite ? ` Invite someone: ${paused.invite}` : ""}`;
}
