import type { UxIR } from "@smithable/core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { SiteHeader } from "./SiteHeader";

const render = (header: UxIR["header"], signIn = true) =>
  renderToStaticMarkup(<SiteHeader header={header} signIn={signIn} onChange={() => undefined} />);
const boxes = (html: string) =>
  [...html.matchAll(/<input[^>]*>/g)].map(([box]) =>
    [box.includes("checked") ? "on" : "off", box.includes("disabled") ? "kept" : ""]
      .join(" ")
      .trim(),
  );

test("all three are on from the start, and the staff's address is not needed", () => {
  const html = render(undefined);
  expect(boxes(html)).toEqual(["on", "on", "on"]);
  expect(html).not.toContain("/sign-in");
});

test("without the bar the other two keep their values and wait, and /sign-in is offered", () => {
  const html = render({ bar: false, menu: false });
  expect(boxes(html)).toEqual(["off", "off kept", "on kept"]);
  expect(html).toContain("Copy /sign-in");
});

test("the hint with the bar hidden names no count of choices, with or without sign-in (T4432)", () => {
  for (const signIn of [true, false]) {
    const html = render({ bar: false }, signIn);
    expect(html).toContain("The other choices are kept for when the bar is shown again.");
    expect(html).not.toMatch(/other (two|one|three)/);
  }
});

test("an app without sign-in has no Sign in to hide", () => {
  const html = render({ bar: false }, false);
  expect(boxes(html)).toHaveLength(2);
  expect(html).not.toContain("/sign-in");
});
