import { expect, test } from "vitest";
import { LookCommit, NOT_CONFIRMED } from "../../../packages/look-editor/src/look-commit";

const label = (frame: string): [string, string] => [frame, "/tasks"];
const stale = {
  phase: "stale-css",
  hydrated: true,
  css: "boot:old0000099",
  endpoint: "boot:new0000011",
};

test("a frame whose CSS is a generation behind is loaded once more, then confirms; twice behind is a failure naming it (T3026)", () => {
  const commit = new LookCommit<string>("boot:new0000011", 0);
  commit.track("wide", ...label("wide"));
  commit.step("wide", "stale-css", stale);
  expect(commit.retry("wide")).toBe(true);
  // Loaded again after the server dropped the old CSS: it binds and confirms.
  commit.step("wide", "bound");
  expect(commit.done("wide")).toBe(true);

  const twice = new LookCommit<string>("boot:new0000011", 1000);
  twice.track("wide", ...label("wide"));
  twice.step("wide", "stale-css", stale);
  expect(twice.retry("wide")).toBe(true);
  twice.step("wide", "stale-css", stale);
  expect(twice.retry("wide")).toBe(false);
  const line = twice.failure(4500);
  expect(line.startsWith(NOT_CONFIRMED)).toBe(true);
  expect(line).toContain(
    "After 3.5 s, expected new00000: wide /tasks: stale-css, hydrated, CSS old00000, endpoint new00000.",
  );
  // A frame not hydrated says so, and another failure than stale CSS is not loaded again.
  const cold = new LookCommit<string>("boot:new", 0);
  cold.track("phone", ...label("phone"));
  cold.step("phone", "hydration", { phase: "hydration", hydrated: false, css: "", endpoint: "" });
  expect(cold.retry("phone")).toBe(false);
  expect(cold.failure(30000)).toContain(
    "phone /tasks: hydration, not hydrated, CSS none, endpoint none.",
  );
});

test("a frame replaced while the save waits is not waited for; its replacement is loaded and confirms (T3026)", () => {
  const commit = new LookCommit<string>("boot:new", 0);
  commit.track("wide", ...label("wide"));
  commit.track("phone", ...label("phone"));
  expect(commit.done("phone")).toBe(false);
  // "wide" is replaced by "wide-2" on screen: the old one is dropped, the new one tracked once.
  expect(commit.follow(["wide-2", "phone"], label)).toEqual({ settled: false, fresh: ["wide-2"] });
  expect(commit.follow(["wide-2", "phone"], label)).toEqual({ settled: false, fresh: [] });
  expect(commit.done("wide-2")).toBe(true);
  expect(commit.follow(["wide-2", "phone"], label).settled).toBe(true);
  // Frames gone before any confirmed never count as a commit.
  const empty = new LookCommit<string>("boot:new", 0);
  empty.track("wide", ...label("wide"));
  expect(empty.follow([], label)).toEqual({ settled: false, fresh: [] });
});

test("the failure line stays bounded with many frames", () => {
  const commit = new LookCommit<string>("boot:new", 0);
  for (let i = 0; i < 40; i++) commit.track(`frame-${i}`, `frame-${i}`, `/a/long/path/${i}`);
  expect(commit.failure(1).length).toBeLessThanOrEqual(600);
});

test("the last tracked frame done is not settled while a new frame on screen is unchecked (T3026)", () => {
  const commit = new LookCommit<string>("boot:new", 0);
  const label = (f: string): [string, string] => [f, "/"];
  commit.track("a", ...label("a"));
  expect(commit.done("a")).toBe(true);
  const { settled, fresh } = commit.follow(["a", "b"], label);
  expect(settled).toBe(false);
  expect(fresh).toEqual(["b"]);
  commit.done("b");
  expect(commit.follow(["b"], label).settled).toBe(true);
  expect(commit.follow([], label).settled).toBe(false);
});

test("a confirmed frame that loads a new document is waited for again (T3026)", () => {
  const commit = new LookCommit<string>("boot:new", 0);
  commit.track("a", "Page", "/");
  commit.track("b", "Page", "/x");
  commit.done("a");
  commit.revoke("a", "Page", "/y");
  expect(commit.done("b")).toBe(false);
  expect(commit.done("a")).toBe(true);
});
