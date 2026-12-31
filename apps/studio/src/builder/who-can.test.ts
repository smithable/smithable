import {
  type AuthIR,
  applyOperations,
  type RoleGrants,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import bookingAuth from "../../../../examples/booking/smithable.auth.yml?raw";
import bookingSpec from "../../../../examples/booking/smithable.yml?raw";
import crmAuth from "../../../../examples/crm/smithable.auth.yml?raw";
import crmSpec from "../../../../examples/crm/smithable.yml?raw";
import supportAuth from "../../../../examples/support/smithable.auth.yml?raw";
import supportSpec from "../../../../examples/support/smithable.yml?raw";
import { operationFor } from "./spec-form";
import {
  actionsKeyQuestion,
  actionsQuestion,
  type GrantEdit,
  granted,
  grantQueue,
  grantQueueOf,
  gridWarnings,
  headerState,
  ownActionsSentence,
  roleActions,
  roleSentence,
  roleWarnings,
  ruleChange,
  ticked,
  visitorSentence,
  warningText,
  withEdits,
} from "./who-can";

const FILES = { booking: [bookingSpec, bookingAuth], crm: [crmSpec, crmAuth] } as const;
const read = (example: keyof typeof FILES, auth?: (text: string) => string) => {
  const [spec, text] = FILES[example];
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const parsed = validateAuth({ path: "smithable.auth.yml", text: auth ? auth(text) : text }, ir);
  return { ir, auth: parsed.auth as AuthIR };
};

test("the booking and CRM files have none of the grid's warnings", () => {
  const booking = read("booking");
  expect(gridWarnings(booking.ir, booking.auth)).toEqual([]);
  const crm = read("crm");
  expect(gridWarnings(crm.ir, crm.auth)).toEqual([]);
});

test("change without see under private access, and a role that opens no page", () => {
  const { ir, auth } = read("booking", (t) =>
    t
      .replace("pages: [my-bookings]", "write: [Booking]")
      .replace(/(admin:\n.*\n)/, "$1  teacher:\n    description: Teaches.\n"),
  );
  expect(gridWarnings(ir, auth)).toEqual([
    { kind: "role-opens-nothing", role: "teacher" },
    { kind: "write-without-read", role: "member", key: "write", model: "Booking" },
    { kind: "role-opens-nothing", role: "member" },
  ]);
});

test("a kind anyone reads all of needs no See too", () => {
  const unseen = (read: string[], readWhere = {}) => {
    const { ir, auth } = readFor(read, readWhere);
    return gridWarnings(ir, auth).filter((w) => w.kind === "write-without-read");
  };
  const readFor = (names: string[], readWhere: object) => {
    const { ir, auth } = read("booking", (t) =>
      t.replace("pages: [my-bookings]", "write: [Booking]"),
    );
    return { ir, auth: { ...auth, public: { ...auth.public, read: names, readWhere } as never } };
  };
  expect(unseen([])).toHaveLength(1);
  expect(unseen(["Booking"])).toEqual([]);
  expect(unseen(["Booking"], { Booking: {} })).toHaveLength(1);
});

test("anyone reading personal data, and a public page whose records anyone cannot read", () => {
  const { ir, auth } = read("booking", (t) =>
    t.replace("    - ClassType\n", "    - Message\n").replace("create: [Message]", "create: []"),
  );
  const warnings = gridWarnings(ir, auth);
  expect(warnings).toContainEqual(
    expect.objectContaining({ kind: "public-personal-data", model: "Message" }),
  );
  expect(warnings).toContainEqual({
    kind: "public-page-closed-records",
    page: "home",
    models: ["ClassType"],
  });
});

test("a value a formula takes from another record is said with where it comes from", () => {
  const w = {
    kind: "public-personal-data" as const,
    model: "Event",
    fields: [
      { field: "email", from: [] },
      { field: "lastSignup", from: [{ model: "Signup", field: "email" }] },
    ],
  };
  expect(warningText(w)).toBe(
    "Anyone on the internet can read email and last signup (a signup's email).",
  );
});

test("a tick writes the grant whole; under all an untick writes the rest", () => {
  const { ir, auth } = read("crm");
  const sales = auth.roles.find((r) => r.name === "sales")?.grants;
  if (!sales || sales === "all") throw new Error("sales has no grants");
  // pages: all leaves out the administrators' team page.
  expect(granted(ir, sales, "pages", "customers")).toBe(true);
  expect(granted(ir, sales, "pages", "team")).toBe(false);
  expect(headerState(ir, sales.pages, "pages")).toBe("all");
  const rest = ticked(ir, sales.pages, "pages", "customers", false);
  expect(rest).not.toContain("customers");
  expect(rest).not.toContain("team");
  expect(headerState(ir, rest, "pages")).toBe("some");
  // Ticked back by hand: every one today, not ones added later.
  const every = ticked(ir, rest, "pages", "customers", true);
  expect(headerState(ir, every, "pages")).toBe("every");
  expect(ticked(ir, ["Customer"], "read", "Customer", false)).toEqual(["none"]);
});

test("the simple view's sentences: each role and visitors in one line (A 166)", () => {
  const { ir, auth } = read("booking");
  const lines = Object.fromEntries(auth.roles.map((r) => [r.name, roleSentence(ir, r.grants)]));
  expect(lines.admin).toBe("May do everything.");
  expect(Object.values(lines).every((l) => /^May .+\.$/.test(l))).toBe(true);
  expect(visitorSentence(auth)).toMatch(/^May open the .+ page/);
});

test("under shared access a role's sentence says every record it sees, as the grid ticks (T3260)", () => {
  const { ir, auth } = read("booking", (t) =>
    t.replace("defaultAccess: private", "defaultAccess: shared"),
  );
  const member = auth.roles.find((r) => r.name === "member")?.grants;
  if (!member || member === "all") throw new Error("member has no grants");
  // The member's own grants read nothing: the record rule alone shows them every record.
  expect(roleSentence(ir, member)).not.toMatch(/see everyone's/);
  expect(roleSentence(ir, member, true)).toMatch(/see everyone's .*bookings/);
  expect(roleSentence(ir, member, true)).not.toBe("May do nothing beyond their own records.");
  for (const model of ir.models.map((m) => m.name))
    expect(granted(ir, member, "read", model, true)).toBe(true);
  expect(granted(ir, member, "write", "Session", true)).toBe(false);
});

test("anyone may sign up as the default role and see every record: a warning at that role (T3260)", () => {
  const shared = (t: string) => t.replace("defaultAccess: private", "defaultAccess: shared");
  const open = read("booking", shared);
  expect(gridWarnings(open.ir, open.auth)).toContainEqual({
    kind: "open-sign-up-reads-all",
    role: "member",
  });
  const none = (edit: (text: string) => string) => {
    const { ir, auth } = read("booking", edit);
    return gridWarnings(ir, auth).filter((w) => w.kind === "open-sign-up-reads-all");
  };
  // Not with an email domain, or under private access.
  expect(
    none((t) =>
      shared(t).replace(
        "providers: [email]",
        "providers: [email]\n  allowedDomains: [stillwater.example]",
      ),
    ),
  ).toEqual([]);
  expect(none((t) => t)).toEqual([]);
});

// T3272: the validator warned of this and the grid did not, as its list covered today's kinds.
test("change on every kind beside a list of what they see is said in words, also when the list names each kind", () => {
  const { ir, auth } = read("crm");
  const role = (read: "all" | string[]) => ({
    ...auth,
    defaultAccess: "private" as const,
    roles: auth.roles.map((r) =>
      r.name === "sales"
        ? { ...r, grants: { pages: "all" as const, write: "all" as const, read } }
        : r,
    ),
  });
  const every = ir.models.map((m) => m.name);
  const warnings = gridWarnings(ir, role(every));
  expect(warnings).toContainEqual({
    kind: "write-all-without-read-all",
    role: "sales",
    key: "write",
  });
  expect(roleWarnings(warnings, "sales")).toEqual([
    "Sales may change every kind of record, also ones added later, but not see them all: tick See for every kind of record too.",
  ]);
  // One line for the grant, whatever kinds are left out of the list.
  expect(roleWarnings(gridWarnings(ir, role(["Customer"])), "sales")).toHaveLength(1);
  expect(roleWarnings(gridWarnings(ir, role("all")), "sales")).toEqual([]);
});

test("a role's unseen kinds are one line beside its sentence, its name in words", () => {
  const warnings = (["Customer", "Order"] as const).map((model) => ({
    kind: "write-without-read" as const,
    role: "supportAgent",
    key: "write" as const,
    model,
  }));
  expect(roleWarnings(warnings, "supportAgent")).toEqual([
    "Support agent may change everyone's customers and orders but not see them: tick See too.",
  ]);
  expect(roleWarnings(warnings, "sales")).toEqual([]);
  expect(warnings[0] && warningText(warnings[0])).toBe(
    "Tick See too, or support agent cannot open the customers they may change.",
  );
});

test("another record rule says what each role loses or gains", () => {
  const { ir, auth } = read("crm");
  const shared = { ...auth, defaultAccess: "shared" as const };
  const lost = ruleChange(ir, shared, "private");
  expect(lost).toEqual([
    "Sales will no longer see everyone's records of any kind, only their own.",
  ]);
  expect(ruleChange(ir, shared, "shared")).toEqual([]);
  const closed = { ...auth, defaultAccess: "private" as const };
  expect(ruleChange(ir, closed, "shared")).toEqual([
    "Sales will see everyone's records of any kind, not only their own.",
  ]);
  // What a grant or anyone's reading gives stays; a public reading with a condition does not.
  const others = ir.models.map((m) => m.name).filter((m) => m !== "Customer" && m !== "Order");
  const kept = {
    ...shared,
    public: { ...auth.public, read: ["Order"], readWhere: {} },
    roles: auth.roles.map((r) =>
      r.name === "sales" ? { ...r, grants: { ...(r.grants as object), read: others } } : r,
    ),
  };
  expect(ruleChange(ir, kept, "private")).toEqual([
    "Sales will no longer see everyone's customers, only their own.",
  ]);
  const where = { ...kept, public: { ...kept.public, readWhere: { Order: { status: "paid" } } } };
  expect(ruleChange(ir, where as AuthIR, "private")).toEqual([
    "Sales will no longer see everyone's customers and orders, only their own and those anyone may read.",
  ]);
});

test("a tick not answered yet shows; a refused one is put back and not sent again in the next", async () => {
  const { ir, auth } = read("crm");
  const start = {
    ...auth,
    roles: auth.roles.map((r) =>
      r.name === "sales" ? { ...r, grants: { pages: "all" as const, create: [] } } : r,
    ),
  };
  const tick = (model: string): GrantEdit => ({
    role: "sales",
    key: "create",
    change: (now) => ticked(ir, now, "create", model, true),
  });
  const creates = (a: AuthIR) => {
    const grants = a.roles.find((r) => r.name === "sales")?.grants;
    return grants && grants !== "all" ? grants.create : undefined;
  };
  const [customer, order] = [tick("Customer"), tick("Order")];
  expect(creates(withEdits(start, [customer, order]))).toEqual(["Customer", "Order"]);
  expect(creates(withEdits(start, [order]))).toEqual(["Order"]);
  expect(withEdits(start, [])).toBe(start);

  const sent: string[][] = [];
  const answer = (ok: boolean) => async (names: string[]) => {
    sent.push(names);
    return ok;
  };
  // Both ticked before the first is answered: refused, then accepted.
  const queue = grantQueue(start);
  await Promise.all([queue.send(customer, answer(false)), queue.send(order, answer(true))]);
  expect(sent).toEqual([["Customer"], ["Order"]]);
  // Accepted ones build on each other before the file is read again; a reading counts from then.
  await queue.send(customer, answer(true));
  expect(sent.at(-1)).toEqual(["Customer", "Order"]);
  queue.read(start);
  await queue.send(order, answer(true));
  expect(sent.at(-1)).toEqual(["Order"]);
  // A write that throws does not hold up the next.
  await expect(
    queue.send(customer, async () => {
      throw new Error("gone");
    }),
  ).rejects.toThrow("gone");
  expect(await queue.send(customer, answer(true))).toBe(true);
});

test("every kind, none and a public list are shown as the operations write them", () => {
  const { auth } = read("crm");
  const grants = (names: string[]) =>
    withEdits(auth, [{ role: "sales", key: "pages", change: () => names }]).roles.find(
      (r) => r.name === "sales",
    )?.grants as RoleGrants;
  expect(grants(["none"]).pages).toEqual([]);
  expect(grants(["all"]).pages).toBe("all");
  const open = withEdits(auth, [{ key: "read", change: (now) => [...(now ?? []), "Order"] }]);
  expect(open.public.read).toEqual([...auth.public.read, "Order"]);
});

test("a grid opened again while a tick is being sent waits for it and keeps it", async () => {
  const { ir, auth } = read("crm");
  const start = withEdits(auth, [{ role: "sales", key: "create", change: () => ["none"] }]);
  const tick = (model: string): GrantEdit => ({
    role: "sales",
    key: "create",
    change: (now) => ticked(ir, now, "create", model, true),
  });
  let answer = (_: boolean) => {};
  const sent: string[][] = [];
  const first = grantQueueOf("crm", start).send(tick("Customer"), (names) => {
    sent.push(names);
    return new Promise((resolve) => {
      answer = resolve;
    });
  });
  // Closed and opened: the file as last read does not have the tick yet.
  const again = grantQueueOf("crm", start);
  again.read(start);
  const second = again.send(tick("Order"), async (names) => {
    sent.push(names);
    return true;
  });
  await Promise.resolve();
  expect(sent).toEqual([["Customer"]]);
  answer(true);
  await Promise.all([first, second]);
  expect(sent.at(-1)).toEqual(["Customer", "Order"]);
  expect(grantQueueOf("another", start)).not.toBe(again);
});

// The support starter with a custom action, and customers added by hand (T3527).
const STANDARD = ["assignToMe", "assignTo", "startWork", "close", "reopen"];
const support = (...grants: { what: string; names: string[] }[]) => {
  const result = applyOperations({ spec: supportSpec, auth: supportAuth }, [
    { op: "addAction", args: { action: "shareCase", input: { supportCase: "SupportCase!" } } },
    {
      op: "setRoles",
      args: { roles: { agent: "", customer: "Has cases." }, defaultRole: "customer" },
    },
    { op: "setDefaultAccess", args: { access: "private" } },
    ...grants.map((grant) => ({ op: "grant", args: { role: "customer", ...grant } })),
  ]);
  if (!result.ok) throw new Error(result.message);
  const ir = validateSpec({ path: "smithable.yml", text: result.files.spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: result.files.auth ?? "" }, ir)
    .auth as AuthIR;
  const runs = (role: string) => {
    const { own, granted } = roleActions(ir, auth, role);
    return { own: own.map((a) => a.name), granted: granted.map((a) => a.name) };
  };
  return { files: result.files, ir, auth, runs };
};
const OWN =
  "On any records of their own they may also run: assign to me, assign to, start work, close and reopen (support cases).";

test("a role's line names what it runs on its own records, and that it runs none (T3527)", () => {
  const adds = { what: "create", names: ["SupportCase"] };
  const before = support(adds);
  expect(before.runs("customer")).toEqual({ own: STANDARD, granted: [] });
  expect(ownActionsSentence(before.ir, before.auth, "customer")).toBe(OWN);
  // The team runs them on every case: nothing more to say.
  expect(ownActionsSentence(before.ir, before.auth, "agent")).toBeUndefined();
  // A customer who may no longer add one still owns the cases they have.
  const kept = support(adds, { what: "create", names: ["none"] });
  expect(kept.runs("customer")).toEqual({ own: STANDARD, granted: [] });
  expect(ownActionsSentence(kept.ir, kept.auth, "customer")).toBe(OWN);

  const after = support(adds, { what: "actions", names: ["none"] });
  expect(after.runs("customer")).toEqual({ own: [], granted: [] });
  expect(after.runs("agent").granted).toEqual(expect.arrayContaining(STANDARD));
  expect(ownActionsSentence(after.ir, after.auth, "customer")).toBe(
    "Run no action, not on their own records either.",
  );
});

test("a change of the actions grant that takes or gives back more than was ticked is asked (T3527)", () => {
  const custom = ["shareCase"];
  const some = support({ what: "actions", names: custom });
  const none = support({ what: "actions", names: ["none"] });
  const takes =
    /^Customers will run no action at all: no longer assign to me, assign to, start work, close or reopen on their own records, and no action added later\./;
  // Stopped with its control, the custom action is named too; unticked by hand, it is not.
  expect(actionsQuestion(some.ir, some.auth, "customer", ["none"])).toContain(
    "nor share case on any record",
  );
  expect(actionsQuestion(some.ir, some.auth, "customer", ["none"], custom)).toMatch(takes);
  const back =
    "Customers run no action today, not on their own records either. This ends that: they may also run assign to me, assign to, start work, close and reopen on their own records again. Undo puts it back.";
  expect(actionsQuestion(none.ir, none.auth, "customer", custom, custom)).toBe(back);
  expect(actionsQuestion(none.ir, none.auth, "customer", ["all"], custom)).toContain(
    "close and reopen on any record again",
  );
  // A role that changes everyone's cases gets that back as well.
  const writes = support(
    { what: "write", names: ["SupportCase"] },
    { what: "actions", names: ["none"] },
  );
  expect(actionsQuestion(writes.ir, writes.auth, "customer", custom, custom)).toContain(
    "close and reopen on any record again",
  );
  // The same kind of grant before and after changes only what was ticked.
  expect(actionsQuestion(some.ir, some.auth, "customer", ["all"], custom)).toBeUndefined();
  expect(actionsQuestion(none.ir, none.auth, "customer", ["none"], custom)).toBeUndefined();
});

test("the settings form writes a role's actions as it shows them, and asks where that changes more (T5767)", () => {
  const file = "smithable.auth.yml";
  const path = ["roles", "customer", "actions"];
  const { ir, files } = support({ what: "actions", names: ["shareCase"] });
  /** The access file after the form has written the key, and what it asks before. */
  const write = (auth: string, value: unknown) => {
    const [op, args] = operationFor(file, path, value) ?? [
      "editSpec",
      { file, path, value: value ?? null },
    ];
    const done = applyOperations({ ...files, auth }, [{ op, args }]);
    if (!done.ok) throw new Error(done.message);
    const text = done.files.auth as string;
    const role = validateAuth({ path: file, text }, ir).auth?.roles.find(
      (r) => r.name === "customer",
    );
    return { text, role, asked: actionsKeyQuestion(ir, auth, path, value) };
  };
  const named = files.auth ?? "";
  expect(write(named, ["shareCase"]).text).toBe(named);
  // The last one taken away: no key, so what they run on their own records stays, unasked.
  const cleared = write(named, undefined);
  expect(cleared.role?.actionsNone).toBeUndefined();
  expect(cleared.role?.grants).not.toHaveProperty("actions");
  expect(cleared.asked).toBeUndefined();
  expect(cleared.text).not.toMatch(/actions: *(none|\[)/);
  // None is its own choice, asked first, and so is leaving it.
  const none = write(named, "none");
  expect(none.role?.actionsNone).toBe(true);
  expect(none.asked).toContain("Customers will run no action at all");
  for (const next of [undefined, ["shareCase"], "all"]) {
    const back = write(none.text, next);
    expect(back.role?.actionsNone).toBeUndefined();
    expect(back.asked).toContain("Customers run no action today");
  }
  expect(actionsKeyQuestion(ir, named, ["roles", "customer", "pages"], undefined)).toBeUndefined();
  // Asked also where the role runs nothing yet, and not where none is what the file says.
  const bare = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Notes }\nmodels: { Note: { fields: { title: string! } } }\npages: { notes: { crud: Note } }\n",
  }).ir as SpecIR;
  const roles = (grants: string) =>
    `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles:\n  admin: all\n  customer: { ${grants} }\n`;
  expect(actionsKeyQuestion(bare, roles("pages: all"), path, "none")).toBe(
    "Customers run no action today. With none they will run no action added later either, not on their own records. Undo puts it back.",
  );
  expect(
    actionsKeyQuestion(bare, roles("pages: all, actions: none"), path, "none"),
  ).toBeUndefined();
  expect(
    actionsKeyQuestion(bare, roles("pages: all, actions: none"), path, undefined),
  ).toBeUndefined();
});

test("the question is about the grant as it is when the tick's turn comes; refused, nothing is written (T3527)", async () => {
  const { ir, auth } = support({ what: "actions", names: ["shareCase"] });
  const queue = grantQueue(auth);
  const asked: string[] = [];
  const written: string[][] = [];
  const send = (change: GrantEdit["change"], answer: boolean) =>
    queue.send({ role: "customer", key: "actions", change }, async (names, now) => {
      const question = actionsQuestion(ir, now, "customer", names, ["shareCase"]);
      if (question) asked.push(question);
      if (question && !answer) return false;
      written.push(names);
      return true;
    });
  const tick = (on: boolean) => (now: RoleGrants["actions"]) =>
    ticked(ir, now, "actions", "shareCase", on);
  // Stopped, then ticked again before the screen has read the file: the tick still asks.
  const answers = await Promise.all([
    send(() => ["none"], false),
    send(() => ["none"], true),
    send(tick(true), false),
    send(tick(true), true),
  ]);
  expect(answers).toEqual([false, true, false, true]);
  expect(written).toEqual([["none"], ["shareCase"]]);
  expect(asked.map((text) => text.slice(0, 24))).toEqual([
    "Customers will run no ac",
    "Customers will run no ac",
    "Customers run no action ",
    "Customers run no action ",
  ]);
});
