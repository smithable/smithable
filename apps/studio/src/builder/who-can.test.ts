import { type AuthIR, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import bookingAuth from "../../../../examples/booking/smithable.auth.yml?raw";
import bookingSpec from "../../../../examples/booking/smithable.yml?raw";
import crmAuth from "../../../../examples/crm/smithable.auth.yml?raw";
import crmSpec from "../../../../examples/crm/smithable.yml?raw";
import {
  granted,
  grantSlot,
  gridWarnings,
  headerState,
  roleSentence,
  roleWarnings,
  ruleChange,
  ticked,
  visitorSentence,
  warningText,
  withPending,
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
  expect(ruleChange(ir, where as AuthIR, "private")[0]).toContain("customers and orders");
});

test("a tick not answered yet shows, and the next one of that grant is written on top of it", () => {
  const { ir, auth } = read("crm");
  expect(withPending(auth, {})).toBe(auth);
  const first = { [grantSlot("sales", "create")]: ["Customer"] };
  const grantsOf = (a: AuthIR) => {
    const grants = a.roles.find((r) => r.name === "sales")?.grants;
    if (!grants || grants === "all") throw new Error("sales has no grants");
    return grants;
  };
  const shown = grantsOf(withPending(auth, first));
  expect(granted(ir, shown, "create", "Customer")).toBe(true);
  expect(ticked(ir, shown.create, "create", "Order", true)).toEqual(["Customer", "Order"]);
  expect(grantsOf(withPending(auth, { [grantSlot("sales", "pages")]: ["none"] })).pages).toEqual(
    [],
  );
  expect(grantsOf(withPending(auth, { [grantSlot("sales", "write")]: ["all"] })).write).toBe("all");
  expect(withPending(auth, { [grantSlot(undefined, "read")]: ["Order"] }).public.read).toEqual([
    "Order",
  ]);
});
