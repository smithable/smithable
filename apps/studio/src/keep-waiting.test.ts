import { expect, test } from "vitest";
import type { Project } from "./api";
import { keepWaiting } from "./keep-waiting";

const project = (over: Partial<Project> = {}) =>
  ({ name: "shop", revision: "r1", files: { spec: "a" }, trace: [], ...over }) as Project;

test("the first project read is taken as it is", () => {
  const next = project({ waiting: ["add a page"] });
  expect(keepWaiting(undefined, next)).toBe(next);
});

test("a read that brought nothing new keeps the project shown", () => {
  const shown = project();
  expect(keepWaiting(shown, project())).toBe(shown);
});

test("a changed read keeps the waiting requests shown and the parts that did not change", () => {
  const shown = project({ waiting: ["add a page"] });
  const kept = keepWaiting(shown, project({ revision: "r2", waiting: [] }));
  expect(kept).not.toBe(shown);
  expect(kept.revision).toBe("r2");
  expect(kept.waiting).toBe(shown.waiting);
  expect(kept.files).toBe(shown.files);
});
