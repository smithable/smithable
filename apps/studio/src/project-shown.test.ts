import { expect, test } from "vitest";
import type { Making, Project } from "./api";
import { projectShown } from "./project-shown";

const project = (stage?: Making["stage"]) =>
  ({
    name: stage ? "waiting" : "shop",
    ...(stage ? { making: { stage, description: "A shop", since: "2026-12-15T08:00:00Z" } } : {}),
  }) as Project;

const building = project("building");
const done = project();

test("with the box closed, the latest project shows", () => {
  expect(projectShown(undefined, undefined, false)).toBeUndefined();
  expect(projectShown(undefined, building, false)).toBe(building);
  expect(projectShown(building, done, false)).toBe(done);
});

test("with the box open, an app that is done waits, through every read of it", () => {
  const held = projectShown(building, done, true);
  expect(held).toBe(building);
  expect(projectShown(held, project(), true)).toBe(building);
});

// Studio's walk (test-studio) holds this for a box closed with its Close button. A box unmounted
// while open tells so too (ChatNotice's effect clean-up); no test covers that.
test("the box closed lets the app open", () => {
  const held = projectShown(building, done, true);
  expect(projectShown(held, done, false)).toBe(done);
});

test("the making's own steps show while the box is open", () => {
  const arriving = project("arriving");
  expect(projectShown(building, arriving, true)).toBe(arriving);
});

test("a build that failed while the box was open shows, then and after it closes", () => {
  const failed = project("failed");
  expect(projectShown(building, failed, true)).toBe(failed);
  expect(projectShown(failed, failed, false)).toBe(failed);
});

test("the box opened over an app that is there holds nothing", () => {
  const changed = project();
  expect(projectShown(done, changed, true)).toBe(changed);
});
