import { expect, test } from "vitest";
import { validateAuth } from "./auth.js";
import type { SpecIR } from "./ir.js";
import { type KeptFound, keptCheck, keptResult } from "./kept-check.js";
import { type KeptRule, keptFingerprint } from "./kept-rules.js";
import { validateSpec } from "./spec.js";
import { checkOf, setCheck, unverified } from "./verification.js";

const app = (cancelUntil = "      cancelUntil: session.startsAt\n", role = "member") => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, startsAt: datetime!, endsAt: datetime, capacity: int! } }
  Booking:
    fields: { session: Session! }
    capacity:
      per: session
      max: session.capacity
${cancelUntil}pages:
  bookings: { crud: Booking }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: ${role}
roles:
  admin: all
  ${role}: { pages: [bookings], create: [Booking] }
`,
    },
    ir,
  ).auth;
  return { ir, auth };
};
const answers = {
  says: "A member can cancel until the class starts, and not after.",
  about: "Booking.capacity.cancelUntil",
  as: "member",
  examples: [
    { at: "10 minutes before session.startsAt", answer: "allowed" },
    { at: "session.startsAt", answer: "refused" },
    { at: "1 hour after session.startsAt", answer: "refused" },
  ],
} satisfies Omit<KeptRule, "name">;
const rule: KeptRule = {
  name: "lateCancel",
  ...answers,
  confirmed: { of: keptFingerprint(answers), on: "2026-12-22" },
};
const found = (...all: (KeptFound["found"] | undefined)[]): KeptFound[] =>
  all.flatMap((one, index) => (one ? [{ rule: "lateCancel", index, found: one }] : []));
const held = found("allowed", "refused", "refused");

test("a rule passes only when every example ran, came out as confirmed and the spec agrees", () => {
  expect(keptResult(rule, app(), held)).toEqual({
    rule: "lateCancel",
    asked: rule.says,
    state: "passed",
    says: "Late cancel: still as you confirmed (3 of 3).",
  });
});

test("an example that comes out the other way fails, in the owner's terms", () => {
  const late = keptResult(rule, app(""), found("allowed", "allowed", "refused"));
  expect(late.state).toBe("failed");
  expect(late.says).toBe("As the session starts, a member could cancel. You said they may not.");
  const early = keptResult(rule, app(), found("refused", "refused", "refused"));
  expect(early.says).toBe(
    "10 minutes before the session starts, a member could not cancel. You said they may.",
  );
  // Yes without doing it fails, whichever answer was expected.
  for (const index of [0, 1] as const) {
    const none = held.map((f, i) => (i === index ? { ...f, found: "nothing" as const } : f));
    expect(keptResult(rule, app(), none).says).toMatch(/their place was still taken/);
  }
  // What failed is said, whatever else could not be told; a report that misses one tells nothing.
  expect(keptResult(rule, app(), found("unclear", "allowed", "refused")).state).toBe("failed");
  expect(keptResult(rule, app(), found("allowed", "allowed")).state).toBe("inconclusive");
});

test("what cannot be told is never a pass", () => {
  const state = (...args: Parameters<typeof keptResult>) => {
    const { state, says } = keptResult(...args);
    return `${state}: ${says}`;
  };
  expect(state(rule, app(), undefined)).toBe("not-run: Not checked since your last change.");
  // Missing, or there twice, or one the rule does not have.
  for (const odd of [
    found("allowed", "refused"),
    [...held, ...found("allowed")],
    [...held, { rule: "lateCancel", index: 3, found: "refused" as const }],
  ])
    expect(state(rule, app(), odd)).toMatch(/^inconclusive: The check did not try every moment/);
  expect(
    state(rule, app(), [
      ...found("allowed", "refused"),
      { rule: "lateCancel", index: 2, found: "unclear", says: "the app tried to connect out." },
    ]),
  ).toBe("inconclusive: 1 hour after the session starts: the app tried to connect out.");
  expect(state({ ...rule, says: "Another sentence." }, app(), held)).toMatch(/not confirmed/);
  expect(state(rule, app(undefined, "guest"), held)).toMatch(
    /^inconclusive: The role member is gone/,
  );
  // The app does as confirmed and the spec says otherwise: custom code, and a question.
  expect(state(rule, app(""), held)).toMatch(/^inconclusive: Booking has no deadline/);
  expect(state(rule, app("      cancelUntil: 1 day before session.startsAt\n"), held)).toMatch(
    /Which one is right/,
  );
  expect(state(rule, app("      cancelUntil: 5 minutes before session.startsAt\n"), held)).toBe(
    "inconclusive: The deadline is now 5 minutes before the session starts. At that moment, may a member cancel?",
  );
  expect(state(rule, app("      cancelUntil: session.endsAt\n"), held)).not.toMatch(/^passed/);
});

test("the check has the worst of its rules' states and counts every one", () => {
  expect(keptCheck([]).state).toBe("not-configured");
  const passed = keptResult(rule, app(), held);
  expect(keptCheck([passed])).toMatchObject({ state: "passed", says: passed.says });
  const open = { ...keptResult(rule, app(), undefined), rule: "other" };
  const both = keptCheck([passed, open]);
  expect(both.state).toBe("not-run");
  expect(both.says).toContain("1 not checked, 1 holds");
  const failed = keptResult(rule, app(""), found("allowed", "allowed", "allowed"));
  expect(keptCheck([passed, open, failed])).toMatchObject({
    state: "failed",
    evidence: { ran: 2, failed: 1, rules: [passed, open, failed] },
  });
});

test("the kept check blocks nothing, and only a change that was not committed blocks it", () => {
  const of = () => unverified("", { where: "local", engine: "1" }, "browser");
  const v = setCheck(of(), "kept", "failed", "It does not hold.");
  expect(checkOf(v, "browser").reason).not.toMatch(/blocked/);
  for (const id of ["dependencies", "typecheck", "tests"] as const) {
    const after = setCheck(of(), id, "failed", "No.");
    expect(checkOf(after, "kept").reason, id).not.toMatch(/blocked/);
    expect(checkOf(after, "browser").reason, id).toBe(`blocked by ${id}`);
  }
  expect(checkOf(setCheck(of(), "migrate", "failed", "No."), "kept").reason).toBe(
    "blocked by migrate",
  );
});
