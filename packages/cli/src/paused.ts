import type { Paused } from "@smithable/ai";

/** Why free building is paused and when it resumes, with the options that apply here. */
export function pausedText(paused: Paused, { firstBuild = false } = {}): string {
  const until = new Date(paused.until).toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const why =
    paused.reason === "shared"
      ? "Free building is paused for everyone for now"
      : `Your free building for this ${paused.reason} is used up`;
  const rules = firstBuild ? "" : " Changes made by rule, with no model, still work.";
  return `${why}; it continues on ${until}.${rules}${paused.invite ? ` Invite someone: ${paused.invite}` : ""}`;
}
