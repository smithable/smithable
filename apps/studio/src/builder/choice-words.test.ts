import type { FieldIR } from "@smithable/core";
import { expect, test } from "vitest";
import { choiceValues } from "./ChangeForms";
import { distinctWords } from "./spec-form";

const status = (values: string[]) =>
  ({ name: "status", type: { kind: "choice", values } }) as unknown as FieldIR;

test("a choice typed in words keeps the value it has; a new one is named as before", () => {
  const field = status(["new", "inProgress", "waitingForCustomer"]);
  expect(
    choiceValues({ values: "new, in progress, Waiting for customer, on hold, done" }, field),
  ).toEqual(["new", "inProgress", "waitingForCustomer", "onHold", "done"]);
  expect(choiceValues({ values: "inProgress" }, field)).toEqual(["inProgress"]);
});

test("two values with the same words are told apart by their names", () => {
  const field = status(["inProgress", "in_progress"]);
  expect(choiceValues({ values: "inProgress, in_progress" }, field)).toEqual([
    "inProgress",
    "in_progress",
  ]);
});

test("names are shown in words only where the words are theirs alone", () => {
  expect(distinctWords(["SupportCase", "inProgress", "in_progress"])).toEqual([
    "Support case",
    "inProgress",
    "in_progress",
  ]);
});
