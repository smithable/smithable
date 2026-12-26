import { expect, test } from "vitest";
import { applyOperation, applyOperations, type ProjectFiles } from "./apply.js";
import { verificationBefore } from "./verification.js";

// What visitors read by a value (`Post: { where: { status: published } }`) when the field's values
// or the condition change.
const raw = import.meta.glob("../../../examples/{booking,status}/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const example = (name: string): ProjectFiles => {
  const file = (suffix: string) => raw[`../../../examples/${name}/smithable${suffix}.yml`];
  return {
    spec: file("") as string,
    auth: file(".auth"),
    content: file(".content"),
    ux: file(".ux"),
  };
};
const booking = example("booking");
const values = (type: string, ...renames: string[]) => ({
  model: "Post",
  field: "status",
  type,
  renames,
});
const context = {
  base: "b",
  environment: { where: "local" as const, engine: "test" },
  depth: "change" as const,
};
const access = (files: ProjectFiles, result: ReturnType<typeof applyOperation>) => {
  if (!result.ok) throw new Error(result.message);
  return verificationBefore(files, result, context)
    .consequences.filter((c) => c.about === "access")
    .map((c) => c.says);
};
/** The access lines of files edited by hand. */
const edited = (before: ProjectFiles, from: string, to: string) => {
  expect(before.auth).toContain(from);
  return access(before, {
    ok: true,
    files: { ...before, auth: before.auth?.replace(from, to) },
    added: [],
    removed: [],
    description: "",
    destructive: false,
    effects: [],
  });
};

test("a public value is not renamed onto one visitors do not read", () => {
  const folded = applyOperation(booking, "changeField", values("draft | live", "published=draft"));
  expect(folded).toMatchObject({
    ok: false,
    message:
      'Visitors read Post only where status is published; this would let them read the records where status is draft too. If they may, change "read" under "public" in smithable.auth.yml first.',
  });
  // Nor both onto a new one.
  expect(
    applyOperation(
      booking,
      "changeField",
      values("live | archived", "draft=live", "published=live"),
    ),
  ).toMatchObject({ ok: false, message: expect.stringContaining("where status is draft too") });
  // A condition of several values, one of them onto the value it leaves out.
  const status = example("status");
  const auth = status.auth?.replace(
    /Incident: \{ where: .*\}/,
    "Incident: { where: { status: [identified, resolved] } }",
  );
  expect(auth).not.toBe(status.auth);
  expect(
    applyOperation({ ...status, auth }, "changeField", {
      model: "Incident",
      field: "status",
      type: "investigating | monitoring | resolved",
      renames: ["identified=monitoring"],
    }),
  ).toMatchObject({ ok: false, message: expect.stringContaining("status is monitoring too") });
});

test("a value renamed to a new one, or onto one visitors read too, is followed", () => {
  const live = applyOperation(booking, "changeField", values("draft | live", "published=live"));
  expect(live).toMatchObject({ ok: true });
  expect(live.ok && live.files.auth).toContain("Post: { where: { status: live } }");
  expect(access(booking, live)).toEqual([
    "Visitors now read Post records where status is live, no longer where status is published.",
  ]);
  const status = example("status");
  const both = applyOperation(status, "changeField", {
    model: "Incident",
    field: "status",
    type: "investigating | monitoring | resolved",
    renames: ["identified=monitoring"],
  });
  expect(both.ok && both.files.auth).toContain(
    "Incident: { where: { status: [investigating, monitoring, resolved] } }",
  );
});

test("the rule changed first, the fold goes through and says what opens", () => {
  const files = applyOperation(booking, "setPublicWhere", {
    model: "Post",
    where: { status: "published | draft" },
  });
  if (!files.ok) throw new Error(files.message);
  expect(access(booking, files)).toEqual([
    "Visitors now read Post records where status is published or draft, no longer where status is published.",
  ]);
  const folded = applyOperation(
    files.files,
    "changeField",
    values("draft | live", "published=draft"),
  );
  expect(folded).toMatchObject({ ok: true });
});

test("records given a public value are named, though the condition stays", () => {
  const given = applyOperation(
    booking,
    "changeField",
    values("published | archived", "draft=published"),
  );
  expect(access(booking, given)).toEqual([
    "Visitors can now read the Post records whose status was draft.",
  ]);
  // In a batch too, the field renamed on the way.
  const batch = applyOperations(booking, [
    { op: "renameField", args: { model: "Post", from: "status", to: "stage" } },
    {
      op: "changeField",
      args: { ...values("published | archived", "draft=published"), field: "stage" },
    },
  ]);
  expect(access(booking, batch)).toEqual([
    "Visitors now read Post records where stage is published, no longer where status is published.",
    "Visitors can now read the Post records whose stage was draft.",
  ]);
});

test("a public condition edited by hand is named: another value, none, one where there was none", () => {
  const rule = "- Post: { where: { status: published } }";
  expect(edited(booking, rule, "- Post: { where: { status: [published, draft] } }")).toEqual([
    "Visitors now read Post records where status is published or draft, no longer where status is published.",
  ]);
  expect(edited(booking, rule, "- Post")).toContain(
    "Visitors can now read every Post record, not only where status is published.",
  );
  const open = { ...booking, auth: booking.auth?.replace(rule, "- Post") };
  expect(edited(open, "- Post", rule)).toContain(
    "Visitors can now read Post records only where status is published, no longer every one.",
  );
  // Written another way, it is the same condition.
  expect(edited(booking, rule, "- Post: { where: { status: [published] } }")).toEqual([]);
});

test("what lets visitors read more asks; what only narrows or renames does not", () => {
  const asks = (files: ProjectFiles, result: ReturnType<typeof applyOperation>) => {
    if (!result.ok) throw new Error(result.message);
    return verificationBefore(files, result, context)
      .consequences.filter((c) => c.asks)
      .map((c) => c.says);
  };
  const where = (files: ProjectFiles, status: string) => {
    const result = applyOperation(files, "setPublicWhere", { model: "Post", where: { status } });
    if (!result.ok) throw new Error(result.message);
    return result;
  };
  const both = where(booking, "published | draft");
  expect(asks(booking, both)).toHaveLength(1);
  expect(asks(both.files, where(both.files, "published"))).toEqual([]);
  // Another value in its place: what was closed opens.
  expect(asks(booking, where(booking, "draft"))).toHaveLength(1);
  const change = (type: string, ...renames: string[]) =>
    asks(booking, applyOperation(booking, "changeField", values(type, ...renames)));
  expect(change("draft | live", "published=live")).toEqual([]);
  expect(change("published | archived", "draft=published")).toEqual([
    "Visitors can now read the Post records whose status was draft.",
  ]);
});
