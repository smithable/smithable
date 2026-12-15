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
import {
  type GrantEdit,
  granted,
  grantQueue,
  grantQueueOf,
  gridWarnings,
  headerState,
  noActionsQuestion,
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

test("a customer role added to the support starter by hand: what it runs on its own cases, and none (T3527)", () => {
  const apply = (auth: string, operations: Parameters<typeof applyOperations>[1]) => {
    const result = applyOperations({ spec: supportSpec, auth }, operations);
    if (!result.ok) throw new Error(result.message);
    return result.files.auth ?? auth;
  };
  const ir = validateSpec({ path: "smithable.yml", text: supportSpec }).ir as SpecIR;
  const rules = (text: string) =>
    validateAuth({ path: "smithable.auth.yml", text }, ir).auth as AuthIR;
  const names = (auth: AuthIR, role: string) => {
    const { own, granted } = roleActions(ir, auth, role);
    return { own: own.map((a) => a.name), granted: granted.map((a) => a.name) };
  };
  const all = ["assignToMe", "assignTo", "startWork", "close", "reopen"];
  // The starter as it is: the team runs them on every case, so there is nothing more to say.
  expect(ownActionsSentence(ir, rules(supportAuth), "agent")).toBeUndefined();

  const bare = apply(supportAuth, [
    {
      op: "setRoles",
      args: { roles: { agent: "", customer: "Has cases." }, defaultRole: "customer" },
    },
    { op: "setDefaultAccess", args: { access: "private" } },
  ]);
  // A role that adds no case owns none.
  expect(ownActionsSentence(ir, rules(bare), "customer")).toBeUndefined();
  const before = apply(bare, [
    { op: "grant", args: { role: "customer", what: "create", names: ["SupportCase"] } },
  ]);
  expect(names(rules(before), "customer")).toEqual({ own: all, granted: [] });
  expect(ownActionsSentence(ir, rules(before), "customer")).toBe(
    "On their own records they may also run: assign to me, assign to, start work, close and reopen (support cases).",
  );
  expect(noActionsQuestion(ir, rules(before), "customer")).toMatch(
    /^Customers will run no action at all: no longer assign to me, assign to, start work, close or reopen on their own records, and no action added later\./,
  );

  const after = apply(before, [
    { op: "grant", args: { role: "customer", what: "actions", names: ["none"] } },
  ]);
  expect(names(rules(after), "customer")).toEqual({ own: [], granted: [] });
  expect(names(rules(after), "agent")).toEqual({ own: [], granted: all });
  expect(ownActionsSentence(ir, rules(after), "customer")).toBe(
    "Run no action, not on their own records either.",
  );
  expect(noActionsQuestion(ir, rules(after), "customer")).toBeUndefined();
});

test("unticking the last action names what else goes, and asks nothing where nothing does (T3527)", () => {
  const { ir, auth } = read("crm");
  const custom = ir.actions.filter((a) => a.custom).map((a) => a.name);
  const { own, granted } = roleActions(ir, auth, "sales");
  const others = [...own, ...granted].filter((a) => !custom.includes(a.name));
  const question = noActionsQuestion(ir, auth, "sales", custom);
  expect(question !== undefined).toBe(others.length > 0);
  for (const name of custom) expect(question ?? "").not.toContain(name);
});
