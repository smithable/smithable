import type { Paused } from "@smithable/ai";

const euros = (n: number) => (n < 0.01 ? "less than €0.01" : `€${n.toFixed(2)}`);

/** An app whose first draft was kept when the AI's amount ran out while it was being corrected (T7319). */
export function keptDraftText(paused: Paused): string {
  const why =
    paused.reason === "change"
      ? "It used as much AI as one change may."
      : pausedText(paused, { firstBuild: true });
  return `Your app is made, but the AI ran out before its first draft had been corrected. ${why} Look the app over, and ask Smith for what is missing or wrong.`;
}

/** Why free building is paused and when it resumes, with the options that apply here. */
export function pausedText(paused: Paused, { firstBuild = false } = {}): string {
  if (paused.reason === "change")
    return `This ${firstBuild ? "app" : "change"} used as much AI as one change may, so it was stopped before it was done.${firstBuild ? "" : " Your app is as it was before."}`;
  const until = new Date(paused.until).toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const { expected, left } = paused;
  const why =
    paused.reason === "shared"
      ? `Free building is paused for everyone for now; it continues on ${until}.`
      : expected !== undefined && left !== undefined
        ? `This ${firstBuild ? "app" : "change"} is expected to use about ${euros(expected)} of your AI credit, and ${left ? euros(left) : "nothing"} is left${firstBuild ? "" : ", so it was not started"}. Your credit is filled again on ${until}.`
        : `Your free building for this ${paused.reason} is used up; it continues on ${until}.`;
  const rules = firstBuild ? "" : " Changes made by rule, with no model, still work.";
  return `${why}${rules}${paused.invite ? ` Invite someone: ${paused.invite}` : ""}`;
}
