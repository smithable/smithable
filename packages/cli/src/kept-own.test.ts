// Each person's records their own where the description has people from outside (T857): a draft
// that made everyone's records shared, when its starter was private, goes back to private for
// members, stays for a team, and is said where the reader cannot tell.

import { describedWith } from "@smithable/ai";
import { applyOperations, modelAccess, validateAuth, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";

// T2940: a closing setDefaultAccess that fails, for one test; every other call is core's own.
const failing = vi.hoisted(() => ({ on: false }));
vi.mock("@smithable/core", async (original) => {
  const core = await original<typeof import("@smithable/core")>();
  return {
    ...core,
    applyOperations: ((...args: Parameters<typeof core.applyOperations>) =>
      failing.on
        ? { ok: false, message: "refused for the test" }
        : core.applyOperations(...args)) as typeof core.applyOperations,
  };
});

import { accessChoice, accessQuestion, keptOwn, keptPrivate } from "./new.js";
import { STARTERS } from "./starters.gen.js";

const marketplace = STARTERS.marketplace as Record<string, string>;
const support = STARTERS.support as Record<string, string>;
/** A draft of the starter that made every record shared, as fb-04's did. */
const shared = (starter: Record<string, string>) => {
  const result = applyOperations(
    { spec: starter["smithable.yml"] ?? "", auth: starter["smithable.auth.yml"] ?? "" },
    [{ op: "setDefaultAccess", args: { access: "shared" } }],
  );
  if (!result.ok) throw new Error(result.message);
  return { ...starter, "smithable.auth.yml": result.files.auth ?? "" };
};
const access = (files: Record<string, string>) => {
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  return ir
    ? validateAuth({ path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" }, ir).auth
        ?.defaultAccess
    : undefined;
};

test("neighbours who sign up see their own records, not each other's (fb-04)", () => {
  const kept = keptOwn(
    shared(marketplace),
    "A tool library where neighbors lend each other tools.",
    marketplace,
  );
  expect(access(kept.files)).toBe("private");
  expect(kept.assumption?.chosen).toBe(
    "Each person sees their own records, and what a role's grants open to it.",
  );
});

test("a team's draft made shared goes back to private until chosen, the question shown (T2560)", () => {
  const description = "A CRM for a small sales team: companies, contacts, deals and follow-ups.";
  const kept = keptOwn(shared(marketplace), description, marketplace);
  expect(access(kept.files)).toBe("private");
  expect(kept.assumption?.chosen).toBe("Each person sees only their own, until you choose.");
  expect(kept.assumption?.options).toEqual(["Everyone who signs in sees all of these"]);
  // Answered shared, the team sees each other's work.
  const answered = keptOwn(shared(marketplace), description, marketplace, "shared");
  expect(access(answered.files)).toBe("shared");
  expect(answered.assumption).toBeUndefined();
});

test("a team's shared draft that cannot be made private says so (T2940)", () => {
  const draft = shared(marketplace);
  failing.on = true;
  try {
    const kept = keptOwn(
      draft,
      "A CRM for a small sales team: companies, contacts, deals and follow-ups.",
      marketplace,
    );
    expect(access(kept.files)).toBe("shared");
    expect(kept.assumption?.chosen).toBe(
      "Everyone who signs in sees all of these: it could not be made private (refused for the test).",
    );
    expect(kept.assumption?.options).toEqual(["Each person sees only their own"]);
  } finally {
    failing.on = false;
  }
});

test("where the reader cannot tell, shared is kept and said", () => {
  const kept = keptOwn(
    shared(marketplace),
    "An inventory app for a small bakery: ingredients, suppliers and stock levels",
    marketplace,
  );
  expect(access(kept.files)).toBe("shared");
  expect(kept.assumption?.chosen).toBe("Everyone who signs in sees all of these.");
});

test("a starter that is shared itself is inherited, not decided: kept", () => {
  const kept = keptOwn(
    support,
    "Customers send us support requests and our agents answer them.",
    support,
  );
  expect(access(kept.files)).toBe("shared");
  expect(kept.assumption).toBeUndefined();
});

const records = STARTERS.records as Record<string, string>;

test("a staff log that does not say whether it is shared stays private, and the question is open (T2505)", () => {
  const kept = keptOwn(
    records,
    "I run a made-up tool rental shop. Staff need a private checkout and returns log for tools. Visitors outside the shop should never see the log.",
    records,
  );
  expect(access(kept.files)).toBe("private");
  expect(kept.assumption?.question).toBe(
    "Should everyone who signs in see all the Item records, or each person only their own?",
  );
  expect(kept.assumption?.chosen).toBe("Each person sees only their own, until you choose.");
  expect(kept.assumption?.options).toEqual(["Everyone who signs in sees all of these"]);
  // What visitors read is the starter's, untouched by this step.
  expect(kept.files["smithable.auth.yml"]).toContain("read: [Item]");
});

test("people from outside keep a private starter private (T2505)", () => {
  const kept = keptOwn(records, "A tool library where neighbors lend each other tools.", records);
  expect(access(kept.files)).toBe("private");
  expect(kept.assumption).toBeUndefined();
});

test("the access question is asked where a team is named, and only an explicit choice opens records (T2505)", () => {
  const staff = "Staff need a checkout and returns log for tools.";
  expect(accessQuestion(staff)?.options).toEqual([
    "Everyone who signs in sees all of these",
    "Each person sees only their own",
  ]);
  // Words that say they share make it worth asking, never shared by themselves.
  expect(accessQuestion("A department shares one repair log among its mechanics.")).toBeDefined();
  // Each record its writer's alone: private, nothing to ask.
  expect(accessQuestion("Staff keep diaries, each visible only to its writer.")).toBeUndefined();
  expect(accessQuestion("I keep a private inventory of the seeds in my cupboard.")).toBeUndefined();
  // Answered: not asked again.
  expect(accessQuestion(staff, "shared")).toBeUndefined();
  // Only the two choices exactly as offered count.
  expect(accessChoice(" everyone who signs in sees all of these ")).toBe("shared");
  expect(accessChoice("Each person sees only their own")).toBe("own");
  expect(accessChoice("everyone")).toBeUndefined();
  expect(accessChoice("Everyone who signs in sees all of these, mostly")).toBeUndefined();
  // Only a choice opens a private starter, said with its switch back.
  const opened = keptOwn(records, staff, records, "shared");
  expect(access(opened.files)).toBe("shared");
  expect(opened.assumption?.options).toEqual(["Each person sees only their own"]);
  // Each their own chosen: kept, nothing left to ask.
  const kept = keptOwn(records, staff, records, "own");
  expect(access(kept.files)).toBe("private");
  expect(kept.assumption).toBeUndefined();
  // The description's own words never do, even the choice's words typed into it.
  const typed = `${staff}\n\nAnswers:\n- Everyone who signs in sees all of these`;
  expect(access(keptOwn(records, typed, records).files)).toBe("private");
});

// Thirty made-up descriptions with the access each should get (T2510, a second reader's cases),
// from the records starter (private, visitors read Item): P each person their own, S shared
// among those who sign in, R visitors read. Words never make records shared: an S
// row is private with the question shown first, to be answered; row 30 is asked: see below.
const rows: [string, "P" | "S" | "R", string][] = [
  ["01", "P", "Each employee keeps a private timesheet for their own hours."],
  ["02", "P", "Staff write private notes after a shift. Only the writer may read a note."],
  [
    "03",
    "P",
    "The crew keeps a log of personal goals. Entries are not visible to other crew members.",
  ],
  ["04", "P", "An office diary for each worker. No other worker can open an entry."],
  [
    "05",
    "P",
    "My team uses this app for individual practice journals. Each journal is private to its author.",
  ],
  ["06", "P", "Our workshop has a log for my own reflections. Only I use it."],
  ["07", "P", "I keep a private inventory of the seeds in my cupboard."],
  ["08", "P", "My recipe collection is just for me."],
  ["09", "P", "A potter keeps a private log of glaze samples for personal reference."],
  ["10", "P", "A one-person archive for my private sketch notes."],
  [
    "11",
    "S",
    "The crew keeps one equipment log. Each shift continues the previous shift's entries.",
  ],
  ["12", "S", "Our inventory is a single list that both stockroom clerks update."],
  ["13", "S", "A department shares one repair log among its signed-in mechanics."],
  ["14", "S", "We keep a register of keys. Both caretakers need the whole register."],
  [
    "15",
    "S",
    "The opener records the oven temperature and the closer initials the same entry after signing in.",
  ],
  ["16", "S", "Two ushers take turns updating a single seating chart after signing in."],
  [
    "17",
    "S",
    "A repair log for the morning and evening shifts. Both shifts update the same tickets.",
  ],
  ["18", "S", "My notes go in our equipment log so both operators can continue the same entry."],
  ["19", "P", "My notes about our rehearsals are a private log for me alone."],
  [
    "20",
    "P",
    "Customers submit their own repair requests. Staff explain the process by phone. Each customer reads only their own request.",
  ],
  [
    "21",
    "S",
    "Customers phone in requests. Staff submit them to one private dispatch log that every dispatcher uses.",
  ],
  ["22", "S", "Staff record phone calls from customers in a private log used by every dispatcher."],
  [
    "23",
    "P",
    "Staff prepare a packing checklist for each trip. It must not be visible to other staff.",
  ],
  ["24", "S", "The team shares one inventory. It is not visible to visitors."],
  ["25", "R", "Anyone can browse the public catalogue of trail markers."],
  ["26", "R", "Visitors can read the bird counts without signing in."],
  ["27", "R", "Our crew maintains a public register of drinking fountains for walkers."],
  ["28", "P", "Customers sign up to view their own invoices. The invoices are private."],
  [
    "29",
    "S",
    "An internal handover log for our duty officers. Everyone on duty works from the same entries.",
  ],
];

test.each(rows)("T2510 row %s: %s", (_id, want, description) => {
  const visible = keptPrivate(records, description).files;
  const kept = keptOwn(visible, description, records);
  if (want === "R") {
    // Closed until it is chosen, however public it sounds (T4951): our question's yes opens it.
    expect(kept.files["smithable.auth.yml"]).not.toContain("read: [Item]");
    const yes = describedWith(description, [
      { question: "Should people see anything without signing in?", answer: "Yes, they can look" },
    ]);
    expect(keptPrivate(records, yes).files["smithable.auth.yml"]).toContain("read: [Item]");
  } else {
    // Never shared from the words: private, and asked where they make it worth asking.
    expect(access(kept.files)).toBe("private");
    // And visitors read none of them: none of these names visitors.
    expect(kept.files["smithable.auth.yml"]).not.toContain("read: [Item]");
    // Asked exactly where the question would be asked before the draft; always for an S row.
    expect(kept.assumption !== undefined).toBe(accessQuestion(description) !== undefined);
    if (want === "S")
      expect(kept.assumption?.options).toEqual(["Everyone who signs in sees all of these"]);
  }
});

test("T2510 row 30: public and private both said is asked, closed until answered", () => {
  const description =
    "The team publishes a public calendar of concerts. Rehearsal notes stay private in a separate paper notebook.";
  const kept = keptPrivate(records, description);
  // A second reader expected the calendar public; the words name both, about different things,
  // so the reader leaves visitors open (its question asked) and a first build stays closed,
  // said as an assumption to switch.
  expect(kept.files["smithable.auth.yml"]).not.toContain("read: [Item]");
  expect(kept.assumption).toBeDefined();
});

// A second reader's later cases (T2510): a team's diaries said to be each writer's own stay
// private, unasked (the safe side).
test.each([
  "Staff keep a private diary with one entry per day. Each diary is visible only to its writer.",
  "Staff use the same template for confidential diaries. Each diary can be read only by its author.",
  "Staff must never share diary entries. An entry belongs to its writer.",
])("a team's own diaries stay private, unasked: %s", (description) => {
  const kept = keptOwn(records, description, records);
  expect(access(kept.files)).toBe("private");
  expect(kept.assumption).toBeUndefined();
  expect(accessQuestion(description)).toBeUndefined();
});

// The choice decides against the words: each answer beside a description that
// points the other way, and an answer's own words that would read the other way.
test.each([
  ["shared", "Staff keep diaries, each visible only to its writer.", "shared"],
  ["own", "The whole crew works from the same shift log.", "private"],
  ["own", "Staff share one repair log among all mechanics.", "private"],
  ["shared", "I keep a private inventory, never shared with anyone.", "shared"],
] as const)("the choice %s decides over the words: %s", (choice, description, want) => {
  const kept = keptOwn(records, description, records, choice);
  expect(access(kept.files)).toBe(want);
});

test("an answer in other words is no choice", () => {
  expect(accessChoice("no, not everyone")).toBeUndefined();
  expect(accessChoice("everyone, except customers")).toBeUndefined();
  const kept = keptOwn(
    records,
    "The whole crew works from the same shift log.",
    records,
    accessChoice("no, not everyone"),
  );
  expect(access(kept.files)).toBe("private");
});

test.each([
  "Staff share the equipment register. Diaries are private to each author.",
  "The team records shift assignments. Customers submit questions by phone.",
])(
  "two kinds of record, or customers beside a team, stay private and are asked: %s",
  (description) => {
    const kept = keptOwn(records, description, records);
    expect(access(kept.files)).toBe("private");
    expect(kept.assumption?.options).toEqual(["Everyone who signs in sees all of these"]);
    expect(accessQuestion(description)).toBeDefined();
  },
);

test("words alone never keep an outside audience's records shared (Fable M10942)", () => {
  // 'share' in the text, no answer (--yes or unattended): private, as before T2505.
  const kept = keptOwn(
    shared(marketplace),
    "Customers share feedback with us and book a visit.",
    marketplace,
  );
  expect(access(kept.files)).toBe("private");
  // Answered shared, it stays shared.
  const answered = keptOwn(
    shared(marketplace),
    "Customers share feedback with us and book a visit.",
    marketplace,
    "shared",
  );
  expect(access(answered.files)).toBe("shared");
});

// T3269 (T2085 finding 5): a description that says both, each their own and some seeing all, is
// asked with a third answer, per role; neither of the two fits it.
test("a description that says both is offered 'it depends on the role' (T3269)", () => {
  const both =
    "A support desk for our coffee machines. Customers should only see their own requests. Staff see all requests and answer them.";
  expect(accessQuestion(both)?.options).toEqual([
    "Everyone who signs in sees all of these",
    "Each person sees only their own",
    "It depends on the role, as the description says",
  ]);
  // Said one way only: the two answers, as before.
  expect(
    accessQuestion("A CRM for a small sales team: companies, contacts, deals.")?.options,
  ).toHaveLength(2);
  expect(accessChoice("it depends on the role, as the description says")).toBe("roles");
  // Answered per role, a shared draft goes back to each person's own; nothing is opened by the
  // answer, and the agent, who may change everyone's records but not read them, is named.
  const kept = keptOwn(shared(support), both, support, "roles");
  expect(access(kept.files)).toBe("private");
  expect(kept.assumption?.chosen).toBe(
    "Per role, as you answered: each person sees their own records, and what a role's grants open to it; agent may change every record but reads only their own: grant read where they should see all.",
  );
  // The per-role answer is not offered again: picked again, its tag would hide the list.
  expect(kept.assumption?.options).toEqual([
    "Everyone who signs in sees all of these",
    "Each person sees only their own",
  ]);
  const ir = validateSpec({ path: "smithable.yml", text: kept.files["smithable.yml"] ?? "" }).ir;
  const auth =
    ir &&
    validateAuth({ path: "smithable.auth.yml", text: kept.files["smithable.auth.yml"] ?? "" }, ir)
      .auth;
  if (!ir || !auth) throw new Error("the kept files do not validate");
  for (const model of ir.models) {
    const read = modelAccess(model, auth).read;
    expect(read.roles).toEqual(["admin"]);
    expect(read.owner).toBe(true);
  }
  // A read grant the draft gave is said, so it is seen before the app is used.
  const granted = applyOperations(
    { spec: support["smithable.yml"] ?? "", auth: shared(support)["smithable.auth.yml"] ?? "" },
    [{ op: "grant", args: { role: "agent", what: "read", names: ["all"] } }],
  );
  if (!granted.ok || granted.files.auth === undefined) throw new Error("the grant did not apply");
  expect(
    keptOwn({ ...support, "smithable.auth.yml": granted.files.auth }, both, support, "roles")
      .assumption?.chosen,
  ).toBe(
    "Per role, as you answered: each person sees their own records, and what a role's grants open to it; agent reads everyone's records.",
  );
  // What visitors read is said too.
  const visible = applyOperations(
    { spec: support["smithable.yml"] ?? "", auth: shared(support)["smithable.auth.yml"] ?? "" },
    [{ op: "setPublic", args: { pages: [], read: ["SupportCase"] } }],
  );
  if (!visible.ok || visible.files.auth === undefined) throw new Error("setPublic did not apply");
  expect(
    keptOwn({ ...support, "smithable.auth.yml": visible.files.auth }, both, support, "roles")
      .assumption?.chosen,
  ).toContain("visitors read every SupportCase record without signing in");
  // The agent changes every record and reads every SupportCase as anyone does: only the rest is
  // said to be read as their own.
  const agent = keptOwn(
    { ...support, "smithable.auth.yml": visible.files.auth },
    both,
    support,
    "roles",
  ).assumption?.chosen;
  expect(agent).not.toContain("may change every record");
  expect(agent).toMatch(/agent may change every (?!SupportCase)\w+/);
  expect(agent).not.toMatch(/may change every[^;:]*SupportCase/);
  // An app with no sign-in cannot keep a per-role answer: nothing is built.
  const product = STARTERS.product as Record<string, string>;
  expect(keptOwn(product, both, product, "roles").refused).toMatch(
    /needs sign-in and access rules, and this draft has no sign-in, so nothing was built\. Say in the description how people sign in, and run it again\./,
  );
  expect(keptOwn({ ...support, "smithable.auth.yml": "" }, both, support, "roles").refused).toMatch(
    /needs sign-in and access rules/,
  );
  // Nothing could be written: said, never quietly kept shared as the answer's doing.
  const draft = shared(support);
  failing.on = true;
  try {
    const refused = keptOwn(draft, both, support, "roles");
    expect(refused.refused).toMatch(
      /^Each person's records could not be made their own \(refused for the test\), so nothing was built\./,
    );
    expect(refused.assumption).toBeUndefined();
  } finally {
    failing.on = false;
  }
});
