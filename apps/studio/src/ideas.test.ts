// When Smith offers an idea unasked, and what his column shows of one: with a clock the test sets.
import { IDEA_PACE, IDEAS, type Idea, type IdeaId } from "@smithable/index";
import { beforeEach, expect, test, vi } from "vitest";
import { asksForIdea, type IdeaHost, type IdeaView, ideaVisit } from "./ideas";

const idea = (id: IdeaId, more: Partial<Idea> = {}): Idea => ({
  id,
  offer: `the ${id}`,
  what: "What.",
  why: "Why.",
  choices: [{ steps: [{ op: "setTrash", args: { model: "Job", trash: true } }] }],
  changes: ["Give Job a trash"],
  ...more,
});
let clock: number;
let taken: boolean;
let view: IdeaView | undefined;
let host: IdeaHost & { [K in "idea" | "did" | "usedUp" | "add"]: ReturnType<typeof vi.fn> };
beforeEach(() => {
  clock = Date.parse("2026-12-26T09:00:00Z");
  taken = false;
  view = undefined;
  host = {
    idea: vi.fn(async () => ({ idea: idea("trash") })),
    did: vi.fn(async () => ({ ok: true })),
    usedUp: vi.fn(async () => false),
    add: vi.fn(async () => true),
    taken: () => taken,
    now: () => clock,
    show: (next) => {
      view = next;
    },
  };
});
const wait = (seconds: number) => {
  clock += seconds * 1000;
};
/** An owner at work: something done in each of so many minutes. */
function work(visit: ReturnType<typeof ideaVisit>, minutes: number) {
  for (let i = 0; i < minutes; i++) {
    visit.acted();
    wait(60);
  }
}

test("the first comes after five active minutes, at a quiet moment, and is told to be kept", async () => {
  const visit = ideaVisit(host);
  work(visit, IDEA_PACE.activeMinutes - 1);
  // The page open and nothing done is no active minute, however long.
  wait(3600);
  await visit.look();
  expect(host.idea).not.toHaveBeenCalled();
  visit.acted();
  wait(IDEA_PACE.quietSeconds - 1);
  await visit.look();
  expect(view).toBeUndefined();
  wait(1);
  await visit.look();
  expect(view).toMatchObject({ kind: "offer", idea: { id: "trash" } });
  expect(host.did).toHaveBeenCalledWith("offered", "trash");
  // Nobody answers: it stays, and no other comes beside it.
  work(visit, 30);
  await visit.look();
  expect(host.idea).toHaveBeenCalledTimes(1);
});

test("many acts in one minute are one active minute", async () => {
  const visit = ideaVisit(host);
  for (let i = 0; i < 50; i++) {
    visit.acted();
    wait(1);
  }
  wait(600);
  await visit.look();
  expect(host.idea).not.toHaveBeenCalled();
});

test("never while a change runs or Smith waits, also when it began while an idea was looked for", async () => {
  const visit = ideaVisit(host);
  work(visit, 6);
  taken = true;
  wait(3600);
  await visit.look();
  expect(host.idea).not.toHaveBeenCalled();
  taken = false;
  host.idea.mockImplementationOnce(async () => {
    taken = true;
    return { idea: idea("trash") };
  });
  await visit.look();
  expect(view).toBeUndefined();
  expect(host.did).not.toHaveBeenCalled();
  // At the next quiet moment it comes, with no more minutes to work.
  taken = false;
  await visit.look();
  expect(view?.kind).toBe("offer");
});

test("not with the AI allowance used up, nor when its time has not come; then not asked at every look", async () => {
  const visit = ideaVisit(host);
  host.usedUp.mockResolvedValueOnce(true);
  work(visit, 6);
  await visit.look();
  expect(host.idea).not.toHaveBeenCalled();
  host.idea.mockResolvedValue({ none: "not now" });
  work(visit, 6);
  await visit.look();
  await visit.look();
  expect(host.idea).toHaveBeenCalledTimes(1);
  expect(view).toBeUndefined();
});

test("after one is added the next is looked for at the next quiet moment", async () => {
  const visit = ideaVisit(host);
  await visit.ask();
  await visit.add();
  expect(host.add).toHaveBeenCalledWith(idea("trash").choices[0]?.steps, "Add the trash");
  expect(host.did).toHaveBeenCalledWith("added", "trash");
  expect(view).toEqual({ kind: "said", text: "Done: the trash. Undo takes all of it back." });
  visit.stirred();
  host.idea.mockResolvedValue({ idea: idea("saved") });
  await visit.look();
  expect(view?.kind).toBe("said");
  wait(IDEA_PACE.quietSeconds);
  await visit.look();
  expect(view).toMatchObject({ kind: "offer", idea: { id: "saved" } });
});

test("a refused change keeps the idea and is not one added; the answer picked is the change made", async () => {
  const visit = ideaVisit(host);
  const asks = idea("due", {
    question: "When is one finished?",
    choices: [
      { label: "open", steps: [{ op: "addTile", args: { n: 1 } }] },
      { label: "done", steps: [{ op: "addTile", args: { n: 2 } }] },
    ],
  });
  host.idea.mockResolvedValue({ idea: asks });
  host.add.mockResolvedValueOnce(false);
  await visit.ask();
  await visit.add(1);
  expect(host.add.mock.calls[0]?.[0]).toEqual([{ op: "addTile", args: { n: 2 } }]);
  expect(view).toEqual({ kind: "idea", idea: asks });
  expect(host.did).not.toHaveBeenCalled();
});

test("asked for, the next each time, until there are no more; then from the start", async () => {
  const visit = ideaVisit(host);
  const left: IdeaId[] = [IDEAS[0], IDEAS[1]];
  host.idea.mockImplementation(async (ask: { seen: IdeaId[] }) => {
    const next = left.find((id) => !ask.seen.includes(id));
    return next
      ? { idea: idea(next), ...(next === IDEAS[1] ? { passed: true } : {}) }
      : { none: "no more" };
  });
  await visit.ask();
  expect(view).toMatchObject({ kind: "idea", idea: { id: IDEAS[0] } });
  await visit.ask();
  expect(view).toMatchObject({ idea: { id: IDEAS[1] }, passed: true });
  await visit.ask();
  expect(view).toMatchObject({ kind: "said", text: expect.stringContaining("no more ideas") });
  await visit.ask();
  expect(view).toMatchObject({ idea: { id: IDEAS[0] } });
});

test("Show me works it out again: an app that has it by now is told so, and the offer goes", async () => {
  const visit = ideaVisit(host);
  work(visit, 6);
  await visit.look();
  host.idea.mockResolvedValueOnce({ none: "has it" });
  await visit.open();
  expect(host.idea).toHaveBeenLastCalledWith({ do: "show", id: "trash" });
  expect(view).toEqual({ kind: "said", text: "The app already has this." });
});

test("Not now puts it away and says nothing more", async () => {
  const visit = ideaVisit(host);
  work(visit, 6);
  await visit.look();
  await visit.pass();
  expect(view).toBeUndefined();
  expect(host.did).toHaveBeenLastCalledWith("passed", "trash");
});

test("the words that ask for an idea, and those that ask for something else", () => {
  for (const text of [
    "Do you have an idea for my app?",
    "do you have any more ideas",
    "Any suggestions for this app?",
    "give me an idea",
  ])
    expect(asksForIdea(text), text).toBe(true);
  for (const text of ["add a page for ideas", "Do you have an idea why this fails?", "ideas: crud"])
    expect(asksForIdea(text), text).toBe(false);
});
