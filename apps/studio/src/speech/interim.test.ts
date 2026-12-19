import { expect, test } from "vitest";
import { afterTypedEdit, heardFinal, heardInterim, noInterim } from "./interim";

test("words grow in the box while spoken, and the final words take their place (T4350)", () => {
  let box = "show";
  let state = noInterim();
  for (const heard of ["or", "orders", "orders from"]) {
    ({ request: box, state } = heardInterim(box, state, heard));
    expect(box).toBe(`show ${heard}`);
  }
  // The recognizer settles on its final words; what was typed stays, the interim words are not doubled.
  const done = heardFinal(box, state, "orders from today");
  expect(done).toMatchObject({ typed: "show", request: "show orders from today" });
  // The next phrase starts after the final words; ending with nothing heard leaves them alone.
  ({ request: box, state } = heardInterim(done.request, done.state, "and"));
  expect(box).toBe("show orders from today and");
  expect(heardInterim(box, state, "").request).toBe("show orders from today");
});

test("an empty box takes the words as they are, and final words go after what is typed (T4350)", () => {
  expect(heardInterim("", noInterim(), " hello ").request).toBe("hello");
  expect(heardInterim("typed ", noInterim(), "hello").request).toBe("typed hello");
  expect(heardFinal("", noInterim(), "hello").request).toBe("hello");
  expect(heardFinal("typed  ", noInterim(), "more").request).toBe("typed more");
});

test("typing before the provisional words moves them along and keeps both (T4350)", () => {
  let { request: box, state } = heardInterim("show", noInterim(), "orders");
  const typed = `please ${box}`;
  state = afterTypedEdit(state, box, typed, [0, 0]);
  box = typed;
  ({ request: box, state } = heardInterim(box, state, "orders today"));
  expect(box).toBe("please show orders today");
  expect(heardFinal(box, state, "orders today").request).toBe("please show orders today");
});

test("deleting only the provisional copy of a repeated word keeps the typed word (T4350)", () => {
  // `show orders` typed, `orders` heard: the box reads `show orders orders`.
  let { request: box, state } = heardInterim("show orders", noInterim(), "orders");
  expect(box).toBe("show orders orders");
  // The person deletes the trailing provisional word.
  state = afterTypedEdit(state, box, "show orders", [11, 18]);
  box = "show orders";
  // Whatever the recognizer does next, the typed word stays, and no more of this utterance shows.
  expect(heardInterim(box, state, "orders again").request).toBe("show orders");
  expect(heardInterim(box, state, "").request).toBe("show orders");
  expect(heardFinal(box, state, "invoices").request).toBe("show orders invoices");
  // After the utterance is over the words show again.
  const over = heardInterim(box, state, "");
  expect(heardInterim(over.request, over.state, "next").request).toBe("show orders next");
});

test("typing inside the provisional words ends them without losing the typed letters (T4350)", () => {
  let { request: box, state } = heardInterim("show", noInterim(), "orders");
  // A letter typed in the middle of `orders`.
  state = afterTypedEdit(state, box, "show orXders", [8, 8]);
  box = "show orXders";
  expect(state.shown).toBeUndefined();
  expect(heardInterim(box, state, "orders now").request).toBe("show orXders");
  expect(heardFinal(box, state, "orders now").request).toBe("show orXders orders now");
});
