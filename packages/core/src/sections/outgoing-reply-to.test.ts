// Where a reply to an outgoing mail goes (`replyTo`): an email field of the entry's own record.
import { expect, test } from "vitest";
import { applyOperation } from "../apply.js";
import { validateSpec } from "../spec.js";

const spec = (entry: string) => `smithable: 0.1
app: { name: Joinery }
models:
  Customer:
    fields: { name: string!, email: email! }
  Enquiry:
    fields: { customer: Customer, email: string!, writer: email!, phone: phone }
pages:
  enquiries: { crud: Enquiry }
actions:
  tidy: { custom: true }
timers:
  morning: { every: day, at: "07:00" }
outgoing:
  asked: ${entry}
`;
const read = (entry: string) => {
  const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text: spec(entry) });
  const errors = diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
  return { entry: ir?.outgoing[0], errors: errors.join() };
};
const mail = "when: Enquiry created, to: mail, recipient: admin";

test("replyTo is an email field of the record, by its type and never its name", () => {
  expect(read(`{ ${mail}, replyTo: writer }`)).toMatchObject({
    errors: "",
    entry: { replyTo: "writer" },
  });
  expect(read(`{ ${mail} }`).entry).not.toHaveProperty("replyTo");
  // A text field called email, a phone, another record's address, a field that is not there.
  for (const wrong of ["email", "phone", "customer"])
    expect(read(`{ ${mail}, replyTo: ${wrong} }`).errors).toContain("is not one");
  expect(read(`{ ${mail}, replyTo: sender }`).errors).toContain("does not have");
  expect(read(`{ ${mail}, replyTo: customer.email }`).errors).toContain("does not have");
});

test("only a mail about a record has one", () => {
  expect(
    read("{ when: Enquiry created, to: push, recipient: admin, replyTo: writer }").errors,
  ).toContain("no mail");
  expect(read("{ when: Enquiry created, to: office, replyTo: writer }").errors).toContain(
    "no mail",
  );
  expect(read("{ when: tidy, to: mail, recipient: admin, replyTo: writer }").errors).toContain(
    "has none",
  );
  expect(
    read(
      "{ when: morning, to: mail, recipient: admin, list: { model: Enquiry, columns: [writer] }, replyTo: writer }",
    ).errors,
  ).toContain("replyTo");
});

test("it is set and taken away, follows a renamed field, and keeps the field it names", () => {
  const apply = (text: string, op: string, args: Record<string, unknown>) =>
    applyOperation({ spec: text }, op, args);
  const start = spec(`\n    when: Enquiry created\n    to: mail\n    recipient: admin`);
  const set = apply(start, "setOutgoingBody", { outgoing: "asked", replyTo: "writer" });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.spec).toContain("    replyTo: writer\n");
  expect(apply(start, "setOutgoingBody", { outgoing: "asked", replyTo: "phone" })).toMatchObject({
    ok: false,
  });
  const renamed = apply(set.files.spec, "renameField", {
    model: "Enquiry",
    from: "writer",
    to: "sender",
  });
  if (!renamed.ok) throw new Error(renamed.message);
  expect(renamed.files.spec).toContain("    replyTo: sender\n");
  expect(apply(set.files.spec, "removeField", { model: "Enquiry", field: "writer" })).toMatchObject(
    { ok: false },
  );
  // Told by a call instead, no mail is left to reply to.
  const called = apply(set.files.spec, "setOutgoingTo", { outgoing: "asked", to: "office" });
  if (!called.ok) throw new Error(called.message);
  expect(called.files.spec).not.toContain("replyTo");
  const off = apply(set.files.spec, "setOutgoingBody", { outgoing: "asked", replyTo: "none" });
  if (!off.ok) throw new Error(off.message);
  expect(off.files.spec).toBe(start);
});
