import { IDEA_PACE, type Idea, type IdeaId, quietMoment } from "@smithable/index";
import type { IdeaAnswer } from "./api";

/** What Smith's column shows of ideas. */
export type IdeaView =
  /** One that came unasked: a line, until it is looked at or put away. */
  | { kind: "offer"; idea: Idea }
  | { kind: "idea"; idea: Idea; passed?: true; adding?: true }
  | { kind: "looking" }
  | { kind: "said"; text: string };

/** What the ideas need of the rest of Studio. */
export interface IdeaHost {
  idea: (
    ask: { do: "ask"; seen: IdeaId[] } | { do: "offer" } | { do: "show"; id: IdeaId },
  ) => Promise<IdeaAnswer>;
  did: (did: "offered" | "added" | "passed", id: IdeaId) => Promise<unknown>;
  /** Whether the AI allowance is used up or paused: that has the owner's attention first. */
  usedUp: () => Promise<boolean>;
  /** Makes the change, as any other; whether it is in. */
  add: (
    operations: { op: string; args: Record<string, unknown> }[],
    label: string,
  ) => Promise<boolean>;
  /** Something has the owner's attention: a change made or checked, Smith, a window, a fault. */
  taken: () => boolean;
  now: () => number;
  show: (view: IdeaView | undefined) => void;
}

/** Whether words sent to Smith ask for an idea and nothing more: answered by rule, no model. */
export const asksForIdea = (text: string): boolean =>
  /^(do you have|have you got|got|give me|any) ((an|another|any|more) )*(ideas?|suggestions?)( for (my|this|the) app)?[?.!]?$/i.test(
    text.trim(),
  );

const NONE = {
  guest: "Ideas are for the app's owner.",
  errors: "The app's files have an error. That comes first: once it is mended, ask me again.",
  "no more": "I have no more ideas for this app for now.",
  "not now": "I have no more ideas for this app for now.",
  "has it": "The app already has this.",
};
const lost = (error: unknown): IdeaView => ({
  kind: "said",
  text: `I could not look for an idea (${(error as Error).message}). Ask me again.`,
});

/**
 * Smith's ideas during one visit to an app's Studio: how much the owner has done, which is counted
 * here alone and neither kept nor sent, and what the column shows.
 */
export function ideaVisit(host: IdeaHost) {
  const minutes = new Set<number>();
  let lastAct = host.now();
  let added = false;
  let looking = false;
  let view: IdeaView | undefined;
  /** Those shown when asked, so asking again gives the next. */
  let seen: IdeaId[] = [];
  const show = (next: IdeaView | undefined) => {
    view = next;
    host.show(next);
  };
  const quiet = () => {
    const taken = host.taken() || (view !== undefined && view.kind !== "said");
    return quietMoment({ activeMinutes: minutes.size, lastAct, added, taken }, host.now());
  };
  const kept = (did: "offered" | "added" | "passed", id: IdeaId) =>
    // Not kept: at worst it is offered once more.
    host.did(did, id).catch(() => undefined);
  return {
    /** The owner did something in Studio: an idea waits until that is over. */
    stirred() {
      lastAct = host.now();
    },
    /** The owner worked on the app: wrote to Smith, changed something, used the preview. */
    acted() {
      lastAct = host.now();
      // The count only has to reach its goal.
      if (minutes.size < IDEA_PACE.activeMinutes) minutes.add(Math.floor(lastAct / 60_000));
    },
    /** Now and then: offers an idea when the moment is right and the app's own pace allows it. */
    async look() {
      if (looking || !quiet()) return;
      looking = true;
      try {
        const idea = (await host.usedUp()) ? undefined : (await host.idea({ do: "offer" })).idea;
        // Something may have begun while it was looked for: then at the next quiet moment.
        if (idea && !quiet()) return;
        // Offered, or not its time: looked for again after as much work as before the first.
        added = false;
        minutes.clear();
        if (!idea) return;
        show({ kind: "offer", idea });
        await kept("offered", idea.id);
      } catch {
        // Nobody asked: nothing is said.
      } finally {
        looking = false;
      }
    },
    /** "Do you have an idea for my app?" */
    async ask() {
      if (view?.kind === "looking" || (view?.kind === "idea" && view.adding)) return;
      show({ kind: "looking" });
      try {
        const { idea, passed, none } = await host.idea({ do: "ask", seen });
        if (idea) {
          seen = [...seen, idea.id];
          show({ kind: "idea", idea, ...(passed ? { passed } : {}) });
        } else {
          // Asked once more, they begin again.
          if (none === "no more") seen = [];
          show({ kind: "said", text: NONE[none ?? "no more"] });
        }
      } catch (error) {
        show(lost(error));
      }
    },
    /** Show me: the idea on the app as it is now, which may have changed since it was offered. */
    async open() {
      if (view?.kind !== "offer") return;
      const { id } = view.idea;
      show({ kind: "looking" });
      try {
        const { idea, none } = await host.idea({ do: "show", id });
        show(idea ? { kind: "idea", idea } : { kind: "said", text: NONE[none ?? "has it"] });
      } catch (error) {
        show(lost(error));
      }
    },
    async pass() {
      if (view?.kind !== "offer" && view?.kind !== "idea") return;
      const { id } = view.idea;
      show(undefined);
      await kept("passed", id);
    },
    /** Add it, with the answer picked when it asks one. */
    async add(answer = 0) {
      if (view?.kind !== "idea" || view.adding) return;
      const { idea } = view;
      const choice = idea.choices[answer];
      if (!choice) return;
      show({ ...view, adding: true });
      const done = await host.add(choice.steps, `Add ${idea.offer}`).catch(() => false);
      if (!done) {
        // Why is said where every change's refusal is.
        show({ kind: "idea", idea });
        return;
      }
      show({ kind: "said", text: `Done: ${idea.offer}. Undo takes all of it back.` });
      added = true;
      await kept("added", idea.id);
    },
    /** The owner went on to something else: what is only said goes, an idea stays. */
    clear() {
      if (view?.kind === "said") show(undefined);
    },
  };
}
export type IdeaVisit = ReturnType<typeof ideaVisit>;
