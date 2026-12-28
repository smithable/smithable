// When Smith may offer an idea unasked, and which one comes next: the memory of an app's ideas and
// its rules, with the time given, so a page and a test ask the same thing.
import { IDEAS, type IdeaId } from "./ideas.js";

/** How often an idea comes unasked. */
export const IDEA_PACE = {
  /** Minutes of the clock in which the owner did something, before the first of a visit. */
  activeMinutes: 5,
  /** Seconds since the owner last did anything: an idea never comes in the middle of something. */
  quietSeconds: 20,
  /** Days from one unasked idea to the next, and from feedback sent, unless one is added. */
  restDays: 7,
  /** This many put away in a row, and none comes unasked until the owner asks or adds one. */
  passes: 2,
} as const;

/** What an app's ideas have met so far. */
export interface IdeaMemory {
  /** Offered unasked: each is once. */
  offered: IdeaId[];
  added: IdeaId[];
  /** Put away with Not now. */
  passed: IdeaId[];
  /** Put away in a row, with none added or asked for between. */
  passes: number;
  /** When the last came unasked; gone when one is added, so the next may come at once. */
  last?: string;
  /** When feedback was last sent from Studio. */
  feedback?: string;
}

/** What was kept, read as far as it can be: a broken file is an app that has met no idea. */
export function ideaMemory(value: unknown): IdeaMemory {
  const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const ids = (list: unknown) => IDEAS.filter((id) => Array.isArray(list) && list.includes(id));
  const time = (key: "last" | "feedback") =>
    typeof v[key] === "string" && !Number.isNaN(Date.parse(v[key])) ? { [key]: v[key] } : {};
  return {
    offered: ids(v.offered),
    added: ids(v.added),
    passed: ids(v.passed),
    passes: typeof v.passes === "number" && v.passes > 0 ? Math.floor(v.passes) : 0,
    ...time("last"),
    ...time("feedback"),
  };
}

/** What happened: an idea came unasked, was added or put away, the owner asked, or sent feedback. */
export type IdeaEvent =
  | { did: "offered" | "added" | "passed"; id: IdeaId }
  | { did: "asked" | "feedback" };

export function rememberIdea(memory: IdeaMemory, event: IdeaEvent, now: Date): IdeaMemory {
  const and = (list: IdeaId[], id: IdeaId) => (list.includes(id) ? list : [...list, id]);
  switch (event.did) {
    case "offered":
      return { ...memory, offered: and(memory.offered, event.id), last: now.toISOString() };
    case "added": {
      const { last: _next, ...rest } = memory;
      return {
        ...rest,
        added: and(memory.added, event.id),
        passed: memory.passed.filter((id) => id !== event.id),
        passes: 0,
      };
    }
    case "passed":
      // Once each: the same one put away in two tabs is one No.
      return memory.passed.includes(event.id)
        ? memory
        : { ...memory, passed: [...memory.passed, event.id], passes: memory.passes + 1 };
    case "asked":
      return { ...memory, passes: 0 };
    case "feedback":
      return { ...memory, feedback: now.toISOString() };
  }
}

/** Whether an idea may come unasked to this app now, whatever the page is doing. */
export function ideaDue(memory: IdeaMemory, now: Date): boolean {
  // A clock set back never holds the ideas longer than the rest itself.
  const rested = (at?: string) =>
    !at || Math.abs(now.getTime() - Date.parse(at)) >= IDEA_PACE.restDays * 86_400_000;
  return memory.passes < IDEA_PACE.passes && rested(memory.last) && rested(memory.feedback);
}

/** The ones that may come unasked: not offered, added or put away before. */
export const unaskedIdeas = (memory: IdeaMemory): IdeaId[] =>
  IDEAS.filter((id) => ![memory.offered, memory.added, memory.passed].some((l) => l.includes(id)));

/** What the page knows of the moment. */
export interface IdeaMoment {
  /** The minutes of the clock in which the owner did something, this visit. */
  activeMinutes: number;
  /** When the owner last did anything. */
  lastAct: number;
  /** An idea was added this visit: the next needs no five minutes more. */
  added: boolean;
  /** A change is made or checked, Smith answers or waits, words are in the box, or something asks for attention. */
  taken: boolean;
}

/** Whether the page is at a moment an idea may come unasked. */
export const quietMoment = (moment: IdeaMoment, now: number): boolean =>
  !moment.taken &&
  (moment.added || moment.activeMinutes >= IDEA_PACE.activeMinutes) &&
  now - moment.lastAct >= IDEA_PACE.quietSeconds * 1000;
