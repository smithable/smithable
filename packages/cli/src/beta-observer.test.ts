import { expect, test } from "vitest";
import { betaObserver } from "./beta.js";

test("a beta file read between two absent samples is taken away by the next sample (T2655)", () => {
  let file: { until: string } | undefined;
  const sent: unknown[] = [];
  const beta = betaObserver(
    () => file,
    (value) => sent.push(value),
  );
  beta.sample();
  expect(sent).toEqual([]);
  file = { until: "2026-12-09" };
  expect(beta.read()).toEqual({ until: "2026-12-09" });
  file = undefined;
  beta.sample();
  expect(sent).toEqual([null]);
  beta.sample();
  expect(sent).toEqual([null]);
});

test("one page's read never keeps the removal back from a page shown the file before", () => {
  let file: { until: string } | undefined = { until: "a" };
  const sent: unknown[] = [];
  const beta = betaObserver(
    () => file,
    (value) => sent.push(value),
  );
  beta.sample();
  expect(sent).toEqual([{ until: "a" }]);
  file = undefined;
  // Another page reads the project before the next sample: it sees no file.
  expect(beta.read()).toBeUndefined();
  beta.sample();
  expect(sent).toEqual([{ until: "a" }, null]);
});

test("nothing new, nothing sent; a change is sent once", () => {
  let file: { until: string } | undefined = { until: "a" };
  const sent: unknown[] = [];
  const beta = betaObserver(
    () => file,
    (value) => sent.push(value),
  );
  beta.sample();
  beta.read();
  beta.sample();
  expect(sent).toEqual([{ until: "a" }]);
  file = { until: "b" };
  beta.sample();
  beta.sample();
  expect(sent).toEqual([{ until: "a" }, { until: "b" }]);
});
