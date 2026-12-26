import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { type IdeaView, type IdeaVisit, ideaVisit } from "./ideas";
import { isPreviewMessage } from "./preview";

/** Smith's ideas as his column takes them. */
export type Ideas = IdeaVisit & {
  view: IdeaView | undefined;
  /** Set by the column while Smith answers, waits for an answer, or words are in his box. */
  smithTaken: { current: boolean };
};

/**
 * The ideas of this visit to the app `identity` names, outliving the column's moves. `taken`: what
 * else than Smith has the owner's attention. `change`: the newest change, made or undone.
 */
export function useIdeas({
  identity,
  taken,
  change,
  run,
}: {
  identity: string;
  taken: boolean;
  change: string | undefined;
  run: (name: string, args: Record<string, unknown>) => Promise<boolean>;
}): Ideas {
  const [view, setView] = useState<IdeaView>();
  // Taken until the column, drawn after this, says otherwise: hidden, it would offer to nobody.
  const smithTaken = useRef(true);
  smithTaken.current = true;
  const now = useRef({ taken, run });
  now.current = { taken, run };
  const [visit, setVisit] = useState<{ of: string; visit: IdeaVisit }>();
  const started = visit?.of === identity ? visit.visit : undefined;
  let current = started;
  if (!current) {
    current = ideaVisit({
      idea: api.idea,
      did: api.ideaDid,
      usedUp: async () => {
        const usage = await api.modelUsage();
        return (
          "window" in usage && Boolean(usage.paused?.is || (usage.window?.remaining ?? 1) <= 0)
        );
      },
      add: (operations, label) => now.current.run("batch", { operations, label }),
      taken: () =>
        now.current.taken || smithTaken.current || document.visibilityState !== "visible",
      now: Date.now,
      show: setView,
    });
    setVisit({ of: identity, visit: current });
    if (view) setView(undefined);
  }
  const ideas = current;
  useEffect(() => {
    const stirred = () => ideas.stirred();
    const used = (e: MessageEvent) => {
      if (isPreviewMessage(e) && e.data.type === "used") ideas.acted();
    };
    document.addEventListener("pointerdown", stirred, true);
    document.addEventListener("keydown", stirred, true);
    window.addEventListener("message", used);
    const timer = setInterval(() => void ideas.look(), 5_000);
    return () => {
      document.removeEventListener("pointerdown", stirred, true);
      document.removeEventListener("keydown", stirred, true);
      window.removeEventListener("message", used);
      clearInterval(timer);
    };
  }, [ideas]);
  const known = useRef(change);
  useEffect(() => {
    // The first read is not a change made now.
    if (known.current !== undefined && change !== known.current) ideas.acted();
    known.current = change;
  }, [ideas, change]);
  return { ...ideas, view, smithTaken };
}
