import {
  applyOperations,
  forecastKept,
  type ProjectFiles,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import {
  type App,
  againQuestions,
  firstQuestions,
  keepChange,
  keptRules,
  leaving,
  notKeepable,
  type Question,
  questionText,
  ruleName,
  sentenceOf,
  turnedQuestions,
} from "./keep-rule";

const files = (until: string, kept?: string): ProjectFiles => ({
  spec: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, startsAt: datetime!, endsAt: datetime!, capacity: int! } }
  Booking:
    fields: { session: Session!, note: text }
    capacity: { per: session, max: session.capacity, cancelUntil: ${until} }
pages: { bookings: { crud: Booking } }
`,
  auth: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: member
roles: { admin: all, member: { pages: [bookings], create: [Booking] } }
`,
  ...(kept ? { kept } : {}),
});
const appOf = (f: ProjectFiles): App => {
  const ir = validateSpec({ path: "smithable.yml", text: f.spec }).ir;
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: f.auth ?? "" }, ir).auth;
  if (!ir || !auth) throw new Error("the app is not valid");
  return { ir, auth };
};
const answered = (questions: Question[], ...answers: ("allowed" | "refused")[]) =>
  questions.map((q, i) => ({ ...q, answer: answers[i] ?? q.answer })) as Question[];
/** The change applied as Studio sends it: the kept file it leaves. */
function applied(f: ProjectFiles, change: ReturnType<typeof keepChange>): ProjectFiles {
  const result = applyOperations(f, change.operations);
  if (!result.ok) throw new Error(result.message);
  return result.files;
}
const START = "session.startsAt";

test("three questions, none of them answered, and the sentence comes from the answers", () => {
  const questions = firstQuestions("Booking", "member", appOf(files(START)));
  expect(questions.map((q) => questionText(q.moment, "member"))).toEqual([
    "10 minutes before the session starts, may a member cancel?",
    "As the session starts, may a member cancel?",
    "1 hour after the session starts, may a member cancel?",
  ]);
  expect(questions.every((q) => q.answer === undefined)).toBe(true);
  expect(sentenceOf(questions, "member")).toBe("");
  expect(notKeepable(questions)).toBe("Answer each question first.");
  expect(sentenceOf(answered(questions, "allowed", "refused", "refused"), "member")).toBe(
    "A member can cancel until the session starts, and not after.",
  );
  expect(sentenceOf(answered(questions, "allowed", "allowed", "allowed"), "member")).toBe(
    "A member can still cancel 1 hour after the session starts.",
  );
  // No deadline says these: the owner writes the sentence, or cannot keep the rule yet.
  expect(sentenceOf(answered(questions, "allowed", "refused", "allowed"), "member")).toBe("");
  expect(notKeepable(answered(questions, "refused", "refused", "refused"))).toContain("nobody");
  for (const odd of [
    ["refused", "allowed", "allowed"],
    ["allowed", "refused", "allowed"],
  ] as const)
    expect(notKeepable(answered(questions, ...odd))).toContain("cannot say that");
});

test("a rule is kept and confirmed in one change, as it was on the screen", () => {
  const start = files(START);
  const questions = answered(
    firstQuestions("Booking", "member", appOf(start)),
    "allowed",
    "refused",
    "refused",
  );
  const says = sentenceOf(questions, "member");
  const name = ruleName([], "Booking");
  const day = new Date("2026-12-22T23:30:00Z");
  const kept = applied(
    start,
    keepChange({ name, model: "Booking", as: "member", says }, questions, undefined, day),
  );
  const [rule] = keptRules(kept.kept);
  expect(rule).toMatchObject({ name: "cancelBooking", says, confirmed: { on: "2026-12-22" } });
  expect(rule && forecastKept(rule, appOf(kept)).conflicts).toEqual([]);

  // The deadline moved a day earlier: the one answer in conflict is turned, the others stay, and
  // the new deadline's own moments are asked.
  const moved = files("1 day before session.startsAt", kept.kept);
  if (!rule) throw new Error("no rule");
  const turned = turnedQuestions(rule, forecastKept(rule, appOf(moved)), appOf(moved));
  expect(turned.map((q) => [q.moment.minutes, q.answer, q.turned])).toEqual([
    [-2880, undefined, undefined],
    [-1440, undefined, undefined],
    [-10, "refused", true],
    [0, "refused", undefined],
    [60, "refused", undefined],
  ]);
  const all = answered(turned, "allowed", "refused");
  expect(sentenceOf(all, "member")).toBe(
    "A member can cancel until 1 day before the session starts, and not after.",
  );
  const again = applied(
    moved,
    keepChange(
      { name: rule.name, model: "Booking", as: "member", says: "One day." },
      all,
      rule,
      day,
    ),
  );
  const [now] = keptRules(again.kept);
  expect(now).toMatchObject({ says: "One day.", confirmed: { on: "2026-12-22" } });
  expect(now && forecastKept(now, appOf(again))).toEqual({
    missing: [],
    conflicts: [],
    unclear: [],
  });
  // Asked again, no old answer is shown as if it were today's.
  expect(againQuestions(now ?? rule, appOf(again)).some((q) => q.answer)).toBe(false);
});

test("a rule another window changed since is not written over, nor put away", () => {
  const start = files(START);
  const ask = (until: string) =>
    answered(
      firstQuestions("Booking", "member", appOf(files(until))),
      "allowed",
      "refused",
      "refused",
    );
  const base = { name: "late", model: "Booking", as: "member" };
  const first = applied(start, keepChange({ ...base, says: "Mine." }, ask(START), undefined));
  const [shown] = keptRules(first.kept);
  const theirs = applied(first, keepChange({ ...base, says: "Theirs." }, ask(START), shown));
  const late = applyOperations(
    theirs,
    keepChange({ ...base, says: "Mine again." }, ask(START), shown).operations,
  );
  expect(late).toMatchObject({
    ok: false,
    message: expect.stringContaining("not as it was shown"),
  });
  // One made meanwhile under a form that saw none is not confirmed as this one either.
  const none = applyOperations(
    theirs,
    keepChange({ ...base, says: "New." }, ask("1 day before session.startsAt"), undefined)
      .operations,
  );
  expect(none.ok).toBe(false);
  // Nor where it answers the very same moments, each the other way.
  const same = ask(START).map((q) => ({ ...q, answer: "allowed" as const }));
  expect(
    applyOperations(theirs, keepChange({ ...base, says: "New." }, same, undefined).operations),
  ).toMatchObject({ ok: false, message: expect.stringContaining("already") });
});

test("answers about another date than the deadline's are named before they go", () => {
  const start = files(START);
  const questions = answered(
    firstQuestions("Booking", "member", appOf(start)),
    "allowed",
    "refused",
    "refused",
  );
  const kept = applied(
    start,
    keepChange(
      { name: "late", model: "Booking", as: "member", says: "Mine." },
      questions,
      undefined,
    ),
  ).kept;
  const [rule] = keptRules(kept);
  if (!rule) throw new Error("no rule");
  expect(leaving(rule, appOf(start))).toEqual([]);
  expect(leaving(rule, appOf(files("session.endsAt", kept)))).toEqual([
    "10 minutes before the session starts, may a member cancel? You said yes.",
    "As the session starts, may a member cancel? You said no.",
    "1 hour after the session starts, may a member cancel? You said no.",
  ]);
});

test("a name another rule has is not taken over", () => {
  const other = {
    name: "cancelBooking",
    says: "",
    about: "Seat.capacity.cancelUntil",
    as: "member",
    examples: [],
  };
  expect(ruleName([other], "Booking")).toBe("cancelBooking2");
  expect(ruleName([other], "Seat")).toBe("cancelBooking");
});
