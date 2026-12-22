import { expect, test } from "vitest";
import {
  applyOperation,
  applyOperations,
  type OperationResult,
  operationsFor,
  type ProjectFiles,
} from "./apply.js";
import { validateAuth } from "./auth.js";
import { YamlEditor } from "./edit.js";
import {
  forecastKept,
  isConfirmed,
  type KeptRule,
  keptDeadline,
  keptFingerprint,
  keptQuestions,
  keptRoles,
  momentPhrase,
  momentText,
  readMoment,
  renameKept,
  validateKept,
} from "./kept-rules.js";
import { forModels, refusedArgs } from "./operation.js";
import { validateSpec } from "./spec.js";
import { verificationBefore } from "./verification.js";

const spec = (cancelUntil = "      cancelUntil: session.startsAt\n") => `smithable: 0.1
app: { name: Studio }
models:
  Session:
    fields:
      title: string!
      startsAt: datetime!
      endsAt: datetime
      capacity: int!
  Booking:
    fields:
      session: Session!
      note: text
    capacity:
      per: session
      max: session.capacity
${cancelUntil}pages:
  sessions: { crud: Session }
  bookings: { crud: Booking }
`;
const MEMBER = "  member: { pages: [bookings], create: [Booking] }\n";
const auth = (roles = MEMBER) => `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: staff
roles:
  admin: all
  staff: { pages: [bookings], read: [Booking], delete: [Booking] }
${roles}`;
const ON = "2026-12-22";
/** An example as the file and the operation write it. */
const ex = (at: string, answer: string) => ({
  at,
  // biome-ignore lint/suspicious/noThenProperty: the file's own word, a text and never called.
  then: answer,
});
const LATE = {
  name: "lateCancel",
  about: "Booking.capacity.cancelUntil",
  as: "member",
  says: "A member can cancel until the class starts, and not after.",
  examples: [
    ex("10 minutes before session.startsAt", "allowed"),
    ex("session.startsAt", "refused"),
    ex("1 hour after session.startsAt", "refused"),
  ],
};

function run(files: ProjectFiles, op: string, args: Record<string, unknown>) {
  const result = applyOperation(files, op, args);
  if (!result.ok)
    throw new Error([result.message, ...result.diagnostics.map((d) => d.message)].join("\n"));
  return result;
}
const refusal = (files: ProjectFiles, op: string, args: Record<string, unknown>) => {
  const result = applyOperation(files, op, args);
  return result.ok ? "applied" : result.message;
};
const app = (files: ProjectFiles) => {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  if (!ir) throw new Error("the spec is not valid");
  return {
    ir,
    auth: validateAuth({ path: "smithable.auth.yml", text: files.auth ?? "" }, ir).auth,
  };
};
const rule = (files: ProjectFiles): KeptRule => {
  const { rules, diagnostics } = validateKept({
    path: "smithable.kept.yml",
    text: files.kept ?? "",
  });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return rules[0] as KeptRule;
};
const codes = (files: ProjectFiles) =>
  validateKept({ path: "smithable.kept.yml", text: files.kept ?? "" }, app(files)).diagnostics.map(
    (d) => `${d.severity} ${d.code}`,
  );
const said = (files: ProjectFiles, result: OperationResult) =>
  verificationBefore(files, result, {
    base: "b",
    environment: { where: "local", engine: "0", adapter: "0" } as never,
    depth: "change",
  })
    .consequences.filter((c) => c.about === "kept")
    .map((c) => c.says);
const consequences = (files: ProjectFiles, op: string, args: Record<string, unknown>) =>
  said(files, run(files, op, args));
/** The app with the rule kept, and confirmed as the owner was shown it. */
function kept(start: ProjectFiles = { spec: spec(), auth: auth() }): ProjectFiles {
  const { files } = run(start, "keepRule", LATE);
  return run(files, "confirmRule", { name: "lateCancel", of: keptFingerprint(rule(files)), on: ON })
    .files;
}
const deadline = (value: string | null) => ({
  path: ["models", "Booking", "capacity", "cancelUntil"],
  value,
});

test("the three moments to ask about follow from the deadline, and can be confirmed", () => {
  const asked = (until: string) => {
    const files = { spec: spec(`      cancelUntil: ${until}\n`), auth: auth() };
    const at = keptDeadline({ ...LATE, examples: [] }, app(files));
    if (!at) throw new Error("no deadline");
    const moments = keptQuestions(at).map(momentText);
    // Answered as the deadline has it, the rule can be kept and confirmed.
    const examples = moments.map((m, i) => ex(m, i ? "refused" : "allowed"));
    const waiting = run(files, "keepRule", { ...LATE, examples }).files;
    const of = keptFingerprint(rule(waiting));
    const done = run(waiting, "confirmRule", { name: "lateCancel", of, on: ON }).files;
    expect(forecastKept(rule(done), app(done))).toEqual({
      missing: [],
      conflicts: [],
      unclear: [],
    });
    return moments;
  };
  expect(asked("session.startsAt")).toEqual(LATE.examples.map((e) => e.at));
  expect(asked("1 day before session.startsAt")).toEqual([
    "2 days before session.startsAt",
    "1 day before session.startsAt",
    "session.startsAt",
  ]);
  expect(asked("2 hours before session.startsAt")[0]).toBe("3 hours before session.startsAt");
  expect(asked("30 minutes before session.startsAt")[0]).toBe("40 minutes before session.startsAt");
});

test("a rule is about a role that books and is held by the deadline", () => {
  const roles = (files: ProjectFiles) => {
    const { ir, auth: who } = app(files);
    return who ? keptRoles("Booking", { ir, auth: who }) : [];
  };
  // Staff and admin may delete every booking; a guest makes none.
  const guest = `${MEMBER}  guest: { pages: [bookings] }\n`;
  expect(roles({ spec: spec(), auth: auth(guest) })).toEqual(["member"]);
  expect(roles({ spec: spec(""), auth: auth() })).toEqual([]);
});

test("a rule is kept, then confirmed, in a file of its own", () => {
  const start: ProjectFiles = { spec: spec(), auth: auth() };
  const waiting = run(start, "keepRule", LATE).files;
  expect(waiting.spec).toBe(start.spec);
  expect(isConfirmed(rule(waiting))).toBe(false);
  expect(codes(waiting)).toEqual(["warning kept-rule-unconfirmed"]);
  const files = kept();
  expect(files.kept).toMatchInlineSnapshot(`
    "smithableKept: 0.1
    rules:
      lateCancel:
        says: A member can cancel until the class starts, and not after.
        about: Booking.capacity.cancelUntil
        as: member
        examples:
          - at: 10 minutes before session.startsAt
            then: allowed
          - at: session.startsAt
            then: refused
          - at: 1 hour after session.startsAt
            then: refused
        confirmed:
          of: e5e5a7335d92e939
          on: 2026-12-22
    "
  `);
  expect(isConfirmed(rule(files))).toBe(true);
  expect(codes(files)).toEqual([]);
  expect(forecastKept(rule(files), app(files))).toEqual({
    missing: [],
    conflicts: [],
    unclear: [],
  });
  // No rule left: the file says so, and is still one.
  const none = run(files, "dropRule", { name: "lateCancel" }).files;
  expect(none.kept).toBe("smithableKept: 0.1\n");
  expect(codes(none)).toEqual([]);
});

test("a rename keeps the rule confirmed: the model, the reference, the date", () => {
  let files = kept();
  files = run(files, "renameModel", { from: "Booking", to: "Place" }).files;
  files = run(files, "renameModel", { from: "Session", to: "Lesson" }).files;
  files = run(files, "renameField", { model: "Lesson", from: "startsAt", to: "begins" }).files;
  files = run(files, "renameField", { model: "Place", from: "session", to: "lesson" }).files;
  const now = rule(files);
  expect(now.about).toBe("Place.capacity.cancelUntil");
  expect(now.examples.map((e) => e.at)).toEqual([
    "10 minutes before lesson.begins",
    "lesson.begins",
    "1 hour after lesson.begins",
  ]);
  expect(isConfirmed(now)).toBe(true);
  expect(now.confirmed?.on).toBe(ON);
  expect(forecastKept(now, app(files))).toEqual({ missing: [], conflicts: [], unclear: [] });
  // A field of the same name on another model is not the rule's.
  const other = run(kept(), "renameField", { model: "Booking", from: "note", to: "startsAt" });
  expect(rule(other.files)).toEqual(rule(kept()));
});

test("a rename does not confirm what was edited by hand before it", () => {
  const files = kept();
  const edited = { ...files, kept: files.kept?.replace("not after", "never after") as string };
  const renamed = run(edited, "renameModel", { from: "Booking", to: "Place" }).files;
  expect(rule(renamed).about).toBe("Place.capacity.cancelUntil");
  expect(isConfirmed(rule(renamed))).toBe(false);
});

test("a hand edit of any part makes the rule unconfirmed", () => {
  const files = kept();
  const edits: [string, (editor: YamlEditor) => void][] = [
    ["says", (e) => e.set(["rules", "lateCancel", "says"], "Anything goes.")],
    ["as", (e) => e.set(["rules", "lateCancel", "as"], "staff")],
    ["about", (e) => e.set(["rules", "lateCancel", "about"], "Session.capacity.cancelUntil")],
    ...([0, 1, 2] as const).flatMap((i): [string, (editor: YamlEditor) => void][] => {
      const old = LATE.examples[i] as ReturnType<typeof ex>;
      const list = ["rules", "lateCancel", "examples"];
      const turned = old.then === "allowed" ? "refused" : "allowed";
      return [
        [`answer ${i}`, (e) => e.setItem(list, i, ex(old.at, turned))],
        [`moment ${i}`, (e) => e.setItem(list, i, ex("3 days before session.startsAt", old.then))],
        [`gone ${i}`, (e) => e.removeItem(list, i)],
      ];
    }),
    [
      "one more",
      (e) =>
        e.appendItem(
          ["rules", "lateCancel", "examples"],
          ex("1 day before session.startsAt", "allowed"),
        ),
    ],
    [
      "the order",
      (e) =>
        e.set(
          ["rules", "lateCancel", "examples"],
          [1, 0, 2].map((i) => ({ ...(LATE.examples[i] as object) })) as never,
        ),
    ],
  ];
  for (const [what, edit] of edits) {
    const editor = new YamlEditor(files.kept as string);
    edit(editor);
    expect(isConfirmed(rule({ ...files, kept: editor.text })), what).toBe(false);
  }
  // A comment or the day is no part of what was confirmed.
  expect(isConfirmed(rule({ ...files, kept: `# mine\n${files.kept}` }))).toBe(true);
});

test("a removed role asks for review, and made again does not bring the old answer back", () => {
  const files = kept();
  const without = { file: "smithable.auth.yml", text: auth("") };
  expect(consequences(files, "editSpec", without)).toEqual([
    "You asked to keep: “A member can cancel until the class starts, and not after.” This rule can no longer be checked. The role member is gone.",
  ]);
  const removed = run(files, "editSpec", without);
  expect(removed.description).toContain(
    "the kept rule lateCancel can no longer be checked and must be confirmed again (role member)",
  );
  expect(codes(removed.files)).toEqual(["warning kept-rule-stuck"]);
  expect(rule(removed.files).confirmed).toBeUndefined();
  // Said once: the next change brings nothing new.
  expect(consequences(removed.files, "editSpec", deadline("session.endsAt"))).toEqual([]);
  const again = run(removed.files, "editSpec", { file: "smithable.auth.yml", text: auth() }).files;
  expect(codes(again)).toEqual(["warning kept-rule-unconfirmed"]);
  expect(isConfirmed(rule(again))).toBe(false);
});

test("a removed date or model does not stop the change, whatever takes it", () => {
  const files = kept();
  // The deadline is moved to another date first: a date the spec itself needs cannot go.
  const moved = run(files, "editSpec", deadline("session.endsAt")).files;
  expect(isConfirmed(rule(moved))).toBe(true);
  for (const [op, args] of [
    ["removeField", { model: "Session", field: "startsAt" }],
    ["changeField", { model: "Session", field: "startsAt", type: "string" }],
  ] as const) {
    const result = run(moved, op, args);
    expect(rule(result.files).confirmed, op).toBeUndefined();
    expect(rule(result.files).examples, op).toHaveLength(3);
    expect(codes(result.files), op).toEqual(["warning kept-rule-stuck"]);
    expect(result.description, op).toContain("(date session.startsAt)");
  }
  // Without its capacity the rule still stands (the app then lets everyone cancel); without its
  // model it does not.
  const free = run(files, "editSpec", { path: ["models", "Booking", "capacity"], value: null });
  expect(isConfirmed(rule(free.files))).toBe(true);
  const closed = run(free.files, "editSpec", {
    file: "smithable.auth.yml",
    text: auth()
      .replaceAll("[bookings]", "[sessions]")
      .replace(/(, )?(read|create|delete): \[Booking\]/g, ""),
  });
  expect(isConfirmed(rule(closed.files))).toBe(true);
  const gone = run(closed.files, "editSpec", {
    text: free.files.spec
      .replace(/ {2}Booking:[\s\S]*?(?=pages:)/, "")
      .replace(/ {2}bookings:.*\n/, ""),
  });
  expect(rule(gone.files).confirmed).toBeUndefined();
  expect(codes(gone.files)).toEqual(["warning kept-rule-stuck"]);
});

test("a role taken away and made again in one batch is said before Apply", () => {
  const files = kept();
  const result = applyOperations(files, [
    { op: "editSpec", args: { file: "smithable.auth.yml", text: auth("") } },
    { op: "editSpec", args: { file: "smithable.auth.yml", text: auth() } },
  ]);
  if (!result.ok) throw new Error(result.message);
  expect(isConfirmed(rule(result.files))).toBe(false);
  expect(said(files, result)).toEqual([
    "You asked to keep: “A member can cancel until the class starts, and not after.” It must be confirmed again.",
  ]);
});

test("a date now on another kind of record is not the one the yes was about", () => {
  const two = spec().replace(
    "  Booking:\n",
    "  Lesson:\n    fields:\n      title: string!\n      startsAt: datetime!\n      capacity: int!\n  Booking:\n",
  );
  const files = kept({ spec: two, auth: auth() });
  const swap = { path: ["models", "Booking", "fields", "session"], value: "Lesson!" };
  expect(consequences(files, "editSpec", swap)).toEqual([
    "You asked to keep: “A member can cancel until the class starts, and not after.” It must be confirmed again.",
  ]);
  const swapped = run(files, "editSpec", swap);
  expect(rule(swapped.files).confirmed).toBeUndefined();
  expect(swapped.description).toContain("the kept rule lateCancel must be confirmed again");
  // The same record under a new name is the same.
  const renamed = run(files, "renameModel", { from: "Session", to: "Class" }).files;
  expect(isConfirmed(rule(renamed))).toBe(true);
});

test("an old yes is never made right by a later name", () => {
  const files = kept();
  const ir = app(files).ir;
  const edited = new YamlEditor(files.kept as string);
  edited.set(["rules", "lateCancel", "about"], "Place.capacity.cancelUntil");
  renameKept(
    edited,
    { model: (n) => (n === "Place" ? "Booking" : n), field: (_, n) => n },
    { ...ir, models: ir.models.map((m) => (m.name === "Booking" ? { ...m, name: "Place" } : m)) },
  );
  expect(edited.get(["rules", "lateCancel", "about"])).toBe("Booking.capacity.cancelUntil");
  expect(edited.has(["rules", "lateCancel", "confirmed"])).toBe(false);
  // Nor does it wait in the file: any operation after a hand edit takes it out.
  const later = run(
    { ...files, kept: files.kept?.replace("as: member", "as: staff") as string },
    "addField",
    { model: "Session", field: "room", type: "string" },
  );
  expect(rule(later.files).confirmed).toBeUndefined();
});

test("an answer counted from another date than the deadline's is not taken for agreement", () => {
  const start: ProjectFiles = { spec: spec(), auth: auth() };
  const waiting = run(start, "keepRule", {
    ...LATE,
    examples: [...LATE.examples, ex("session.endsAt", "refused")],
  }).files;
  const files = run(waiting, "confirmRule", {
    name: "lateCancel",
    of: keptFingerprint(rule(waiting)),
    on: ON,
  }).files;
  expect(forecastKept(rule(files), app(files)).unclear.map((c) => c.index)).toEqual([3]);
  const [says] = consequences(files, "editSpec", deadline("session.endsAt"));
  expect(says).toContain("counts from another date than your answers");
  const moved = run(files, "editSpec", deadline("session.endsAt")).files;
  const forecast = forecastKept(rule(moved), app(moved));
  expect(forecast.asks).toBeUndefined();
  expect(forecast.unclear.map((c) => c.index)).toEqual([0, 1, 2]);
});

test("a deadline moved again asks again, whatever else the change holds", () => {
  const day = run(kept(), "editSpec", deadline("1 day before session.startsAt")).files;
  expect(consequences(day, "editSpec", deadline("2 days before session.startsAt"))).toEqual([
    "You asked to keep: “A member can cancel until the class starts, and not after.” The deadline is now 2 days before the session starts. At that moment, may a member cancel?",
  ]);
  const five = run(kept(), "editSpec", deadline("5 minutes before session.startsAt")).files;
  const batch = applyOperations(five, [
    { op: "renameField", args: { model: "Booking", from: "note", to: "memo" } },
    { op: "editSpec", args: deadline("5 minutes before session.endsAt") },
  ]);
  expect(said(five, batch)[0]).toContain("The deadline is now 5 minutes before the session ends.");
});

test("a deadline moved names exactly the answer that conflicts", () => {
  const files = kept();
  expect(consequences(files, "editSpec", deadline("1 day before session.startsAt"))).toEqual([
    "You asked to keep: “A member can cancel until the class starts, and not after.” 10 minutes before the session starts: you said a member may cancel. After this change they may not.",
  ]);
  const moved = run(files, "editSpec", deadline("1 day before session.startsAt")).files;
  // The answer stays the owner's: the file is as it was, and the forecast says it each time.
  expect(moved.kept).toBe(files.kept);
  const forecast = forecastKept(rule(moved), app(moved));
  expect(forecast.conflicts.map((c) => c.index)).toEqual([0]);
  expect(momentText(forecast.asks as never)).toBe("1 day before session.startsAt");
  // What was so already is not said again by a change that does not touch it.
  expect(
    consequences(moved, "addField", { model: "Session", field: "room", type: "string" }),
  ).toEqual([]);
});

test("a deadline moved between two answers asks for its own instant", () => {
  const files = kept();
  const asked =
    "You asked to keep: “A member can cancel until the class starts, and not after.” The deadline is now 5 minutes before the session starts. At that moment, may a member cancel?";
  expect(consequences(files, "editSpec", deadline("5 minutes before session.startsAt"))).toEqual([
    asked,
  ]);
  const moved = run(files, "editSpec", deadline("5 minutes before session.startsAt")).files;
  expect(forecastKept(rule(moved), app(moved))).toEqual({
    missing: [],
    conflicts: [],
    unclear: [],
    asks: { ref: "session", field: "startsAt", minutes: -5 },
  });
  // A rename beside the open question does not ask it again.
  expect(
    consequences(moved, "renameField", { model: "Session", from: "startsAt", to: "begins" }),
  ).toEqual([]);
  // Another date cannot be compared with the answers: nothing conflicts, and its instant is asked.
  expect(consequences(files, "editSpec", deadline("session.endsAt"))[0]).toContain(
    "The deadline is now as the session ends. At that moment, may a member cancel?",
  );
});

test("a deadline taken out, or a role it does not hold, turns every no", () => {
  const files = kept();
  const turned = consequences(files, "editSpec", deadline(null));
  expect(turned).toHaveLength(1);
  expect(turned[0]).toContain(
    "As the session starts: you said a member may not cancel. After this change they may. 1 hour after the session starts: you said a member may not cancel. After this change they may.",
  );
  expect(turned[0]).not.toContain("10 minutes");
  const open = {
    file: "smithable.auth.yml",
    text: auth(MEMBER.replace(" }", ", read: [Booking], delete: [Booking] }")),
  };
  expect(consequences(files, "editSpec", open)).toEqual(turned);
});

test("only what the owner can mean is confirmed", () => {
  const start: ProjectFiles = { spec: spec(), auth: auth() };
  const waiting = run(start, "keepRule", LATE).files;
  const of = keptFingerprint(rule(waiting));
  const confirm = (files: ProjectFiles, print = keptFingerprint(rule(files))) =>
    refusal(files, "confirmRule", { name: "lateCancel", of: print, on: ON });
  expect(confirm(waiting, "0123456789abcdef")).toContain("not as it was shown");
  // Turned since it was shown: the old fingerprint is no yes to it.
  const turned = run(waiting, "keepRule", { ...LATE, says: "Never." }).files;
  expect(confirm(turned, of)).toContain("not as it was shown");
  const moved = run(waiting, "editSpec", deadline("5 minutes before session.startsAt")).files;
  expect(confirm(moved)).toContain(
    "no answer for the deadline's own moment (5 minutes before session.startsAt)",
  );
  const late = run(start, "keepRule", { ...LATE, examples: LATE.examples.slice(1) }).files;
  expect(confirm(late)).toContain("no moment before the deadline");
  const gone = run(waiting, "editSpec", deadline(null)).files;
  expect(confirm(gone)).toContain("Booking has no deadline for cancelling");
  // An answer the app does not give is confirmed all the same: that is what the check then finds.
  const strict = run(start, "keepRule", {
    ...LATE,
    examples: [ex("1 day before session.startsAt", "allowed"), ...LATE.examples.slice(1)].map(
      (e, i) => (i === 1 ? ex(e.at, "allowed") : e),
    ),
  }).files;
  expect(confirm(strict)).toBe("applied");
});

test("the answers given before stay; one at the same moment is turned in its place", () => {
  const files = run(kept(), "editSpec", deadline("1 day before session.startsAt")).files;
  const changed = run(files, "keepRule", {
    ...LATE,
    says: "A member can cancel until a day before.",
    examples: [
      ex("24 hours before session.startsAt", "refused"),
      ex("10 minutes before session.startsAt", "refused"),
      ex("2 days before session.startsAt", "allowed"),
    ],
  });
  expect(changed.description).toContain("it must be confirmed again");
  expect(rule(changed.files).examples).toEqual([
    { at: "10 minutes before session.startsAt", answer: "refused" },
    { at: "session.startsAt", answer: "refused" },
    { at: "1 hour after session.startsAt", answer: "refused" },
    { at: "24 hours before session.startsAt", answer: "refused" },
    { at: "2 days before session.startsAt", answer: "allowed" },
  ]);
  expect(forecastKept(rule(changed.files), app(changed.files))).toEqual({
    missing: [],
    conflicts: [],
    unclear: [],
  });
  expect(
    refusal(changed.files, "confirmRule", {
      name: "lateCancel",
      of: keptFingerprint(rule(changed.files)),
      on: ON,
    }),
  ).toBe("applied");
  // A comment on an answer that stays is kept, also when a stale one goes.
  const noted = run(kept(), "editSpec", deadline("session.endsAt")).files;
  const gone = run(
    {
      ...noted,
      kept: noted.kept
        ?.replace("1 hour after session.startsAt", "session.endsAt")
        .replace("- at: session.endsAt", "- at: session.endsAt # asked twice") as string,
    },
    "removeField",
    { model: "Session", field: "startsAt" },
  ).files;
  const kept2 = run(gone, "keepRule", {
    ...LATE,
    examples: [ex("1 hour before session.endsAt", "allowed")],
  }).files;
  expect(kept2.kept).toContain("- at: session.endsAt # asked twice");
  expect(rule(kept2).examples.map((e) => e.at)).toEqual([
    "session.endsAt",
    "1 hour before session.endsAt",
  ]);
  // The same words and answers again change nothing, the owner's yes included.
  expect(run(kept(), "keepRule", LATE).files.kept).toBe(kept().kept);
});

test("a rule that cannot be tried is not kept", () => {
  const start: ProjectFiles = { spec: spec(), auth: auth() };
  const keep = (args: object, files = start) => refusal(files, "keepRule", { ...LATE, ...args });
  expect(keep({ as: "guest" })).toContain("The role guest is not there.");
  expect(keep({ about: "Visit.capacity.cancelUntil" })).toContain("Visit is not there");
  expect(keep({ about: "Session.capacity.cancelUntil", examples: LATE.examples })).toContain(
    "not there",
  );
  expect(keep({ about: "Booking.capacity.closes" })).not.toBe("applied");
  expect(keep({ examples: [ex("10 minutes before session.title", "allowed")] })).toContain(
    "The date session.title is not there.",
  );
  expect(keep({ examples: [ex("soon", "allowed")] })).toContain('"soon" is not a moment');
  expect(
    keep({
      examples: [
        ex("60 minutes before session.startsAt", "allowed"),
        ex("1 hour before session.startsAt", "refused"),
      ],
    }),
  ).toContain("the same moment as another");
  expect(keep({ as: "staff" })).toContain("staff may delete every Booking record at any time");
  expect(keep({}, { spec: spec(""), auth: auth() })).toContain(
    "Booking has no deadline for cancelling",
  );
});

test("only a person keeps, confirms or drops a rule", () => {
  for (const name of ["keepRule", "confirmRule", "dropRule"]) {
    const op = operationsFor([]).find((o) => o.name === name);
    if (!op) throw new Error(`no ${name}`);
    expect(forModels(op), name).toBe(false);
    expect(refusedArgs(op, { name: "lateCancel" }, "model"), name).toContain("a person's choice");
    expect(refusedArgs(op, { name: "lateCancel" }, "person"), name).toBeUndefined();
  }
  // Nor through the edit of a whole file.
  expect(refusal(kept(), "editSpec", { file: "smithable.kept.yml", text: "" })).not.toBe("applied");
});

test("a file written wrong is an error that says where", () => {
  const read = (text: string) =>
    validateKept({ path: "smithable.kept.yml", text }).diagnostics.map(
      (d) => `${d.line} ${d.code}`,
    );
  const one = (body: string) => `smithableKept: 0.1\nrules:\n  late:\n${body}`;
  const good =
    "    says: Yes.\n    about: Booking.capacity.cancelUntil\n    as: member\n    examples:\n      - { at: session.startsAt, then: refused }\n";
  expect(read(one(good))).toEqual([]);
  expect(read("rules: {}\n")).toEqual(["1 unsupported-version"]);
  expect(read("smithableKept: 0.2\n")).toEqual(["1 unsupported-version"]);
  expect(read("- a\n")).not.toEqual([]);
  expect(read("")).not.toEqual([]);
  expect(read(one(good.replace("cancelUntil", "closes")))).toEqual(["5 invalid-value"]);
  expect(read(one(good.replace("refused", "maybe")))).toEqual(["8 invalid-value"]);
  expect(read(one(good.replace("at: session.startsAt", "at: noon")))).toEqual(["8 invalid-value"]);
  expect(read(one(good.replace("    as: member\n", "")))).toEqual(["3 missing-key"]);
  expect(read(one(`${good}    why: x\n`))).toEqual(["9 unknown-key"]);
  expect(read(one(`${good}    confirmed: { of: abc, on: ${ON} }\n`))).toEqual(["9 invalid-value"]);
  expect(read(one(`${good}      - { at: session.startsAt, then: allowed }\n`))).toEqual([
    "9 duplicate-example",
  ]);
  expect(read(one(good.replace(/examples:[\s\S]*/, "examples: []\n")))).toEqual(["7 missing-key"]);
  expect(read(one(good).replace("late:", "Late rule:"))).toEqual(["3 invalid-name"]);
  expect(read(one(good.replace("Yes.", '"a\\u202eb"')))).toEqual(["4 text-control-character"]);
});

test("a moment is read, written and said", () => {
  const all = [
    ["session.startsAt", "session.startsAt", "as the session starts"],
    [
      "1 day before session.startsAt",
      "1 day before session.startsAt",
      "1 day before the session starts",
    ],
    [
      "90 minutes after session.startsAt",
      "90 minutes after session.startsAt",
      "90 minutes after the session starts",
    ],
    ["48 hours before trip.date", "2 days before trip.date", "2 days before the trip date"],
    ["trip.date", "trip.date", "at the trip date"],
  ] as const;
  for (const [text, written, said] of all) {
    const moment = readMoment(text);
    if (!moment) throw new Error(text);
    expect([momentText(moment), momentPhrase(moment)]).toEqual([written, said]);
  }
  for (const text of [
    "",
    "startsAt",
    "0 minutes before a.b",
    "1 week before a.b",
    "before a.b",
    "1.5 hours after a.b",
    "99999999999999999 days after a.b",
  ])
    expect(readMoment(text), text).toBeUndefined();
});

test("a date that takes the name of one that is gone does not stop the rename", () => {
  const both = run(kept(), "keepRule", {
    ...LATE,
    examples: [...LATE.examples, ex("session.endsAt", "refused")],
  }).files;
  const moved = run(both, "editSpec", deadline("session.endsAt")).files;
  const noted = {
    ...moved,
    kept: moved.kept?.replace("at: session.endsAt", "at: session.endsAt # the end") as string,
  };
  const gone = run(noted, "removeField", { model: "Session", field: "startsAt" }).files;
  const taken = run(gone, "renameField", { model: "Session", from: "endsAt", to: "startsAt" });
  // The live answer stays, its comment with it; the others wait for the owner's yes.
  expect(taken.files.kept).toContain("at: session.startsAt # the end");
  expect(rule(taken.files).examples.filter((e) => e.at === "session.startsAt")).toHaveLength(1);
  expect(rule(taken.files).confirmed).toBeUndefined();
  expect(codes(taken.files)).not.toContain("duplicate-example");
  // Turning an answer keeps the comment on its line too.
  const turned = run(taken.files, "keepRule", {
    ...LATE,
    examples: [ex("session.startsAt", "allowed")],
  }).files;
  expect(turned.kept).toContain("at: session.startsAt # the end");
});
