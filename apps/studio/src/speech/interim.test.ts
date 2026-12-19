import { expect, test } from "vitest";
import { withFinal, withInterim, withoutInterim } from "./interim";

test("interim words follow what is typed and are replaced as they change (T4350)", () => {
  const first = withInterim("show the", "", "orders");
  expect(first).toEqual({ request: "show the orders", shown: " orders" });
  const second = withInterim(first.request, first.shown, "orders from today");
  expect(second).toEqual({ request: "show the orders from today", shown: " orders from today" });
  expect(withInterim(second.request, second.shown, "")).toEqual({ request: "show the", shown: "" });
});

test("an empty box takes the words as they are, with no space first (T4350)", () => {
  expect(withInterim("", "", " hello ")).toEqual({ request: "hello", shown: "hello" });
  expect(withInterim("typed ", "", "hello")).toEqual({ request: "typed hello", shown: "hello" });
});

test("words typed while speaking are kept, before or after the interim words (T4350)", () => {
  // Typed in front of what was heard, and after it.
  expect(withoutInterim("please show orders", " orders")).toBe("please show");
  expect(withoutInterim("show orders now", " orders")).toBe("show now");
  expect(withInterim("show orders now", " orders", "orders today")).toEqual({
    request: "show now orders today",
    shown: " orders today",
  });
  // Nothing of it left (the box was cleared or replaced): the words are not taken from anywhere else.
  expect(withoutInterim("a new request", " orders")).toBe("a new request");
  expect(withoutInterim("kept", "")).toBe("kept");
});

test("words grow in the box while spoken, and the final words take their place (T4350)", () => {
  let box = "show";
  let shown = "";
  for (const heard of ["or", "orders", "orders from"]) {
    ({ request: box, shown } = withInterim(box, shown, heard));
    expect(box).toBe(`show ${heard}`);
  }
  // The recognizer settles on its final words; what was typed stays, the interim words are not doubled.
  const done = withFinal(box, shown, "orders from today");
  expect(done).toEqual({ typed: "show", request: "show orders from today" });
  // The next phrase starts again after the final words, and ending with nothing heard leaves them alone.
  ({ request: box, shown } = withInterim(done.request, "", "and"));
  expect(box).toBe("show orders from today and");
  expect(withInterim(box, shown, "").request).toBe("show orders from today");
  // Final words into an empty box, and into one that ends in spaces.
  expect(withFinal("", "", "hello").request).toBe("hello");
  expect(withFinal("typed  ", " x", "more").request).toBe("typed more");
});
