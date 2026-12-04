import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { test } from "node:test";
import { groups } from "./full-groups.mjs";

test("every example is in exactly one group, the slowest alone", () => {
  const examples = readdirSync(new URL("../examples/", import.meta.url), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  const g = groups(examples);
  assert.deepEqual(g.flatMap((x) => x.split(" ")).toSorted(), examples.toSorted());
  assert.ok(g.includes("crm") && g.includes("booking"));
  assert.ok(g.every((x) => x.split(" ").length <= 3));
});

test("a new example lands in a group without any change to the list", () => {
  const g = groups(["crm", "booking", "a", "b", "c", "d", "new-one"]);
  assert.deepEqual(g, ["crm", "booking", "a b c", "d new-one"]);
});

test("a missing slowest example is not invented", () => {
  assert.deepEqual(groups(["a"]), ["a"]);
});
