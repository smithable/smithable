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

test("a file a read has shown is not sent again; a change after it is", () => {
  let file: { until: string } | undefined = { until: "a" };
  const sent: unknown[] = [];
  const beta = betaObserver(
    () => file,
    (value) => sent.push(value),
  );
  beta.read();
  beta.sample();
  expect(sent).toEqual([]);
  file = { until: "b" };
  beta.sample();
  expect(sent).toEqual([{ until: "b" }]);
});
