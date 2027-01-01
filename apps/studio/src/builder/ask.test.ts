import type { Part } from "@smithable/index";
import { expect, test } from "vitest";
import type { TraceEntry } from "../api";
import { plainAskFailure } from "../refusal";
import {
  answerFirst,
  answerOf,
  feedbackRequest,
  followUp,
  lookLine,
  lookRequest,
  peopleCommand,
  threadLines,
} from "./Ask";
import { accessWords } from "./Ready";
import { askConversation, keptWith, type Said, unheard } from "./Thread";

test("each line of the thread is new once, in whatever order things come (T7285)", () => {
  const at = (minute: number) => `2027-01-01T10:0${minute}:00Z`;
  const change = (id: string, minute: number, over: Partial<TraceEntry> = {}): TraceEntry =>
    ({ id, at: at(minute), request: id, description: id, number: minute, ...over }) as TraceEntry;
  const said = (reply: string, minute: number) => ({ at: at(minute), request: "Hi", reply });
  // As the panel does: the log there at first is heard, and the kept conversation as it comes.
  const heard = new Set<string | Said>(["first"]);
  const keep = (kept: Said[]) => {
    for (const line of kept) heard.add(line);
  };
  const spoken = (trace: TraceEntry[], lines: Said[]) =>
    unheard(threadLines(trace, lines), heard).map((l) => l.reply);
  const first = change("first", 1);
  expect(spoken([first], [])).toEqual([]);
  // A change before the kept conversation has come is said; the conversation, when it comes, not.
  const second = change("second", 3);
  expect(spoken([second, first], [])).toEqual(["Done: second"]);
  const old = [said("Old", 0), said("Older words", 4)];
  keep(old);
  expect(spoken([second, first], old)).toEqual([]);
  // A reply is said once, also when the server's time puts it before a change already said.
  expect(spoken([second, first], [...old, said("Reply", 5)])).toEqual(["Reply"]);
  const kept = [...old, said("Reply", 2)];
  keep(kept);
  expect(spoken([second, first], kept)).toEqual([]);
  // The same words once more are a line of their own, and a change dated earlier is new too.
  expect(spoken([second, change("late", 2), first], [...kept, said("Reply", 6)])).toEqual([
    "Done: late",
    "Reply",
  ]);
  // An undo writes on the change's line, which is not said again; what it undid is.
  const undo = change("undo", 7, { isUndo: true, undoes: 3, description: "Undid: second" });
  const undone = change("second", 3, { undone: true });
  expect(spoken([undo, undone, first], kept)).toEqual(["Undid: second"]);
});

test("a reply is said once, whether its save comes back before or after the page shows it (T7285)", () => {
  const line = (reply: string, at: string): Said => ({ at, request: "Hi", reply });
  for (const faster of [true, false]) {
    const heard = new Set<string | Said>();
    const spoken = (lines: Said[]) => unheard(threadLines([], lines), heard).map((l) => l.reply);
    // The same words stand there from before, and two replies are written one after the other.
    const own = [line("Same", "5"), line("Next", "6")];
    const first = faster ? [] : spoken(own);
    const kept = keptWith([line("Same", "1"), line("Same", "2"), line("Next", "3")], own);
    for (const l of kept) if (!own.includes(l)) heard.add(l);
    expect([...first, ...spoken(kept)]).toEqual(["Same", "Next"]);
    expect(kept.map((l) => l.at)).toEqual(["1", "2", "3"]);
  }
});

test("retry omits the unanswered attempt from the model's history without deleting it from the thread", () => {
  const said = [
    { at: "2027-01-01T10:00:00Z", request: "What is shown?", reply: "The front page." },
    {
      at: "2027-01-01T10:01:00Z",
      request: "Add hours",
      reply: plainAskFailure({ message: "" }, true),
    },
  ];
  const visible = threadLines([], said);
  expect(visible).toEqual(said);
  expect(askConversation(visible)).toEqual([
    { request: "What is shown?", reply: "The front page." },
  ]);
});

test("while Smith's question waits only an answer is taken; anything else asks it again (T2467)", () => {
  const a = {
    part: "app" as const,
    question: "Who can use this app?",
    chosen: "Invited people",
    options: ["Invited people", "Anyone with the link"],
  };
  expect(answerOf(a, "Keep it.")).toBe("Invited people");
  expect(answerOf(a, "anyone with the link")).toBe("Anyone with the link");
  expect(answerOf(a, "Invited people!")).toBe("Invited people");
  expect(answerOf(a, "Add a date to orders")).toBeUndefined();
  expect(answerFirst("Who can use this app? Invited people. Anyone with the link")).toBe(
    "Please answer my question first. Who can use this app? Invited people. Anyone with the link",
  );
});

test("words that lean on the last request go with it; anything else stands alone", () => {
  const asked = { text: "Add a date to orders", at: Date.now(), question: false };
  expect(followUp("yes", asked)).toBe("Add a date to orders (yes)");
  expect(followUp("the second one", asked)).toBe("Add a date to orders (the second one)");
  expect(followUp("also for customers", asked)).toBe("Add a date to orders (also for customers)");
  // Smith asked a question: a short answer goes with it for five minutes; a long line that does
  // not lean stands alone.
  const question = { ...asked, question: true, at: Date.now() - 3 * 60_000 };
  expect(followUp("on orders", question)).toBe("Add a date to orders (on orders)");
  expect(followUp("the placing date of each order, please", question)).toBe(
    "the placing date of each order, please",
  );
  expect(followUp("yes", { ...asked, at: Date.now() - 3 * 60_000 })).toBe("yes");
  // A request of its own, or a short line long after.
  expect(followUp("Customers should have a website", asked)).toBe(
    "Customers should have a website",
  );
  expect(followUp("orders please", { ...asked, at: Date.now() - 120_000 })).toBe("orders please");
  expect(followUp("yes", undefined)).toBe("yes");
});

test("Smith lets the sample users run and stops them; other lines are requests", () => {
  expect(peopleCommand("Let them run")).toBe("run");
  expect(peopleCommand("please let the sample users run!")).toBe("run");
  expect(peopleCommand("start the people")).toBe("run");
  expect(peopleCommand("stop")).toBeUndefined();
  expect(peopleCommand("stop", true)).toBe("pause");
  expect(peopleCommand("stop them")).toBe("pause");
  expect(peopleCommand("Pause the sample users.")).toBe("pause");
  expect(peopleCommand("stop showing prices")).toBeUndefined();
  expect(peopleCommand("let customers book")).toBeUndefined();
  // Trying everything; "let them run" after it is sensible again (the last word wins).
  expect(peopleCommand("Try everything.")).toBe("everything");
  expect(peopleCommand("let the sample users try everything")).toBe("everything");
  expect(peopleCommand("try everything on the orders page")).toBeUndefined();
});

test("Smith opens Leave feedback by rule, with the words after feedback:", () => {
  expect(feedbackRequest("I want to leave feedback")).toBe("");
  expect(feedbackRequest("leave feedback")).toBe("");
  expect(feedbackRequest("I'd like to give some feedback.")).toBe("");
  expect(feedbackRequest("Feedback: the list is slow")).toBe("the list is slow");
  expect(feedbackRequest("Add a feedback model")).toBeUndefined();
  expect(feedbackRequest("feedback")).toBeUndefined();
});

test("the thread answers only what was asked of Smith; a change made with Studio's controls stays in the history (T2367)", () => {
  const entry = (n: number, description: string, more: Partial<TraceEntry> = {}): TraceEntry =>
    ({
      id: `c${n}`,
      description,
      at: `2026-12-05T20:0${n}:00.000Z`,
      engine: "generator",
      tokens: 0,
      undone: false,
      isUndo: false,
      files: [],
      rewritten: [],
      snapshot: false,
      number: n,
      ...more,
    }) as TraceEntry;
  const trace = [
    entry(5, "Undid: Set what reminder carries", { isUndo: true, undoes: 4 }),
    entry(4, "Set what reminder carries"),
    entry(3, "Undid: Add field phone", { isUndo: true, undoes: 2 }),
    entry(2, "Add field phone", { request: "add a phone to customers", undone: true }),
    entry(1, "Set the hero's layout"),
  ];
  expect(threadLines(trace, []).map((l) => l.reply)).toEqual([
    "Add field phone (undone)",
    "Undid: Add field phone",
  ]);
});

test("a change of the look that names nothing opens the look's controls, by rule; one that names a value is proposed (Johan, 2026-12-05)", () => {
  // The chips Smith offered, joined to the last request as Studio sends them on.
  expect(
    lookRequest("I want to make a change (Change the app's look or theme) (Change the font)"),
  ).toBe("font");
  expect(lookRequest("Change the font")).toBe("font");
  expect(lookRequest("I want a different theme")).toBe("theme");
  expect(lookRequest("can you change the pictures?")).toBe("pictures");
  expect(lookRequest("change the colours")).toBe("colours");
  expect(lookRequest("change the look")).toBe("look");
  // A value named: a proposal, not the controls.
  expect(lookRequest("change the font to Inter")).toBeUndefined();
  expect(lookRequest("use the dusk theme")).toBeUndefined();
  expect(lookRequest("change the colours to blue")).toBeUndefined();
  expect(lookRequest("change the font size to 18px")).toBeUndefined();
  expect(lookRequest("make the font bigger")).toBeUndefined();
  expect(lookRequest("Change the font to semibold")).toBeUndefined();
  expect(lookRequest("change the font to extra small")).toBeUndefined();
  expect(lookRequest("change the theme to my brand's")).toBeUndefined();
  expect(lookRequest("change the font to something else")).toBe("font");
  expect(lookRequest("change the illustrations to woodcuts")).toBeUndefined();
  expect(lookRequest("change the illustrations to a new woodcut")).toBeUndefined();
  expect(lookRequest("change the illustrations to something else")).toBe("pictures");
  expect(lookRequest("change the illustrations to a new one")).toBe("pictures");
  expect(lookRequest("change the font to another one")).toBe("font");
  expect(lookRequest("change the typography to something else")).toBe("font");
  expect(lookRequest("I'd like to change the font")).toBe("font");
  expect(lookRequest("I’d like a different theme")).toBe("theme");
  expect(lookRequest("make the header #2563eb")).toBeUndefined();
  // A word of the look that is not the request's object: another request (Fable's read).
  expect(lookRequest("add a new page with photos of the team")).toBeUndefined();
  expect(lookRequest("add another picture field to products")).toBeUndefined();
  expect(lookRequest("change the title of the photos page")).toBeUndefined();
  expect(lookRequest("update the style field on products")).toBeUndefined();
  expect(lookRequest("set the design page as home")).toBeUndefined();
  expect(lookRequest("change the look of the app")).toBe("look");
  // Not about the look, or not a change.
  expect(lookRequest("add a phone field to customers")).toBeUndefined();
  expect(lookRequest("which font does the app use?")).toBeUndefined();
  expect(lookLine("font")).toMatch(/Font/);
});

test("who can do what is said by rule from the parts the short presentation leaves out", () => {
  const part = (p: Part["part"], text: string): Part => ({
    part: p,
    text,
    concepts: [],
    expression: "happy",
  });
  expect(
    accessWords([
      part("app", "This is X."),
      part("roles", "Roles."),
      part("visitors", "Visitors."),
      part("signedIn", "Signed in."),
    ]),
  ).toBe("Roles. Visitors. Signed in.");
  expect(accessWords([part("app", "This is X.")])).toBe(
    "Nothing in the app says yet who can do what.",
  );
});
