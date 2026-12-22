import { applyOperations, type ProjectFiles, validateAuth, validateSpec } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { KeepRule } from "./KeepRule";
import { firstQuestions, keepChange } from "./keep-rule";

const files = (
  until = "session.startsAt",
  roles = "member: { pages: [bookings], create: [Booking] }",
): ProjectFiles => ({
  spec: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, startsAt: datetime!, capacity: int! } }
  Booking:
    fields: { session: Session!, note: text }
    capacity: { per: session, max: session.capacity${until && `, cancelUntil: ${until}`} }
pages: { bookings: { crud: Booking } }
`,
  auth: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: staff
roles: { admin: all, staff: { pages: [bookings] }, ${roles} }
`,
});
const appOf = (f: ProjectFiles) => {
  const ir = validateSpec({ path: "smithable.yml", text: f.spec }).ir;
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: f.auth ?? "" }, ir).auth;
  if (!ir || !auth) throw new Error("the app is not valid");
  return { ir, auth };
};
const shown = (f: ProjectFiles, kept = f.kept, hosted = false) =>
  renderToStaticMarkup(
    <KeepRule model="Booking" kept={kept} app={appOf(f)} hosted={hosted} run={async () => true} />,
  );
const kept = () => {
  const start = files();
  const questions = firstQuestions("Booking", "member", appOf(start)).map((q, i) => ({
    ...q,
    answer: i ? ("refused" as const) : ("allowed" as const),
  }));
  const says = "A member can cancel until the class starts.";
  const change = keepChange(
    { name: "late", model: "Booking", as: "member", says },
    questions,
    undefined,
  );
  const result = applyOperations(start, change.operations);
  if (!result.ok) throw new Error(result.message);
  return result.files.kept as string;
};

test("beside a deadline that holds somebody it is offered, and beside none it is not", () => {
  expect(shown(files())).toContain("Keep checking this");
  expect(shown(files(""))).toBe("");
});

test("a kept rule says how it stands, and never that it holds: that is the run's to say", () => {
  const rule = kept();
  const fine = shown(files(), rule);
  expect(fine).toContain("A member can cancel until the class starts.");
  expect(fine).toContain("You confirmed it on");
  expect(fine).toContain("Answer again");
  expect(fine).toContain("It is tried after every change.");
  // Nothing is promised where no rule is tried.
  for (const there of [shown(files(), rule, true), shown(files(), undefined, true)]) {
    expect(there).toContain("Rules are not checked on the hosted service yet.");
    expect(there).not.toContain("tried after every change");
  }
  const moved = shown(files("1 day before session.startsAt"), rule);
  expect(moved).toContain("says otherwise than your answers");
  expect(moved).toContain("Change the rule");
  // Without the deadline, or the role, the rule stays in sight and can be put away.
  const gone = shown(files(""), rule);
  expect(gone).toContain("No deadline for cancelling applies to a member now.");
  expect(gone).toContain("Stop checking it");
  expect(gone).not.toContain("Answer again");
  expect(shown(files(undefined, "guest: { pages: [bookings] }"), rule)).toContain(
    "The role member is gone.",
  );
  expect(shown(files(), rule.replace("class", "lesson"))).toContain("It waits for your answers.");
});
