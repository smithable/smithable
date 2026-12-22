import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { acceptsQuestion, indexedProject, partlyRight, requestProject } from "./smith-cases.mjs";

const set = JSON.parse(
  readFileSync(new URL("../docs/benchmarks/smith-requests.json", import.meta.url)),
);
const read = (starter) =>
  indexedProject({
    spec: readFileSync(new URL(`../examples/${starter}/smithable.yml`, import.meta.url), "utf8"),
  });

for (const [id, field] of [
  ["inv-notes-required", "Invoice.notes"],
  ["ki-calories-rename", "Dish.calories"],
]) {
  test(`${id} gets the previous field and target even when it is selected alone`, () => {
    const request = set.requests.find((r) => r.id === id);
    const base = read(request.starter);
    const before = base.files.spec;
    assert.ok(!base.index.concepts.some((c) => c.concept === `field:${field}`));
    const prepared = requestProject(base, request, set.requests);
    assert.ok(prepared.index.concepts.some((c) => c.concept === `field:${field}`));
    assert.equal(
      prepared.conversation.at(-1).request,
      set.requests.find((r) => r.id === request.after).text,
    );
    assert.equal(base.files.spec, before);
  });
}

test("invalid or cyclic history fails before a model is called", () => {
  const base = read("invoicing");
  const request = { id: "loop", starter: "invoicing", after: "loop" };
  assert.throws(() => requestProject(base, request, [request]), /Invalid predecessor/);
  assert.throws(
    () => requestProject(base, { ...request, after: "missing" }, []),
    /Invalid predecessor/,
  );
});

test("a labelled question must offer both concrete readings in different choices", () => {
  const label = set.requests.find((r) => r.id === "bb-sms-confirm").outcome;
  const proposal = {
    kind: "question",
    question: "Who receives the SMS?",
    options: [
      "The owner as with the existing confirmation",
      "The customer, at the appointment phone number",
    ],
  };
  assert.equal(acceptsQuestion(label, proposal), true);
  assert.equal(
    acceptsQuestion(label, { ...proposal, options: ["Please clarify", "Something else"] }),
    false,
  );
  assert.equal(
    acceptsQuestion(label, { ...proposal, options: ["Owner or customer", "Something else"] }),
    false,
  );
  assert.equal(acceptsQuestion({}, proposal), false);
});

test("a request with a possible and an impossible part is right only with each in its place (T4693)", () => {
  const outcome = { operations: ["addField"], model: "Customer", cannot: ["route", "map"] };
  const phone = { op: "addField", args: { model: "Customer" } };
  const can = { operations: [phone] };
  const route = { wants: "The shortest Route", why: "Nothing works one out." };
  const right = (p) => partlyRight(outcome, p).right;
  assert.ok(right({ kind: "plan", can, cannot: [route] }));
  assert.ok(!right({ kind: "change", ...can }));
  assert.ok(!right({ kind: "none", reason: "no" }));
  assert.ok(!right({ kind: "plan", cannot: [route] }));
  assert.ok(!right({ kind: "plan", can: { operations: [phone, phone] }, cannot: [route] }));
  const other = { op: "addField", args: { model: "Order" } };
  assert.ok(!right({ kind: "plan", can: { operations: [other] }, cannot: [route] }));
  assert.ok(!right({ kind: "plan", can, cannot: [{ wants: "a phone number", why: "not a map" }] }));
  assert.ok(!right({ kind: "plan", can, cannot: [{ wants: "a phone number", why: "" }] }));
  assert.ok(!right({ kind: "plan", can, cannot: [route, { wants: "a phone number", why: "" }] }));
});

test("the set of half-possible requests holds at least twenty, on starters there are (T4693)", () => {
  const { requests } = JSON.parse(
    readFileSync(new URL("../docs/benchmarks/honest-plan-requests.json", import.meta.url)),
  );
  const partly = requests.filter((r) => r.kind === "partly");
  assert.ok(partly.filter((r) => r.outcome.operations.length).length >= 20);
  assert.equal(new Set(requests.map((r) => r.id)).size, requests.length);
  for (const r of requests)
    assert.ok(existsSync(new URL(`../examples/${r.starter}/`, import.meta.url)), r.id);
  for (const r of partly) {
    assert.ok(r.outcome.cannot.length, r.id);
    assert.equal(Boolean(r.outcome.model), r.outcome.operations.length > 0, r.id);
  }
});
