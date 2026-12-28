// The parts beside a page's own section, loaded by its route as each viewer (T5880): the guard
// comes first, and a viewer gets no record they may not read.
import { expect, test, vi } from "vitest";
import { db } from "#/db";
import { persons, visits } from "#/db/schema";
import type { Viewer } from "#/kit/access";
import { caller } from "#/kit/testing";
import { Route as week } from "#/routes/calendarpage/index";
import { Route as crud } from "#/routes/crudpage/index";

const now = vi.hoisted(() => ({ viewer: null as unknown }));
vi.mock("#/lib/viewer.server", () => ({ currentViewer: async () => now.viewer }));
// A server function is its handler here: what it reads is what the test is about.
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  createIsomorphicFn: () => ({ server: () => () => {} }),
  createServerFn: () => {
    const made = {
      validator: () => made,
      handler: (run: (args: unknown) => unknown) => (args?: unknown) => run(args ?? {}),
    };
    return made;
  },
}));

const member = caller("member");
const guest = caller("guest");
db.insert(persons).values({ name: "Ada" }).run();
db.insert(visits)
  .values({
    title: "Members only",
    startsAt: new Date(),
    photo: "a.jpg" as never,
    ownerId: member.id,
  })
  .run();

const load = async (route: typeof crud | typeof week, viewer: Viewer | null) => {
  now.viewer = viewer;
  const before = route.options.beforeLoad as (args: unknown) => Promise<unknown>;
  return JSON.stringify(
    await before({ context: { viewer }, location: { href: "/x" }, search: {} }),
  );
};

test("a visitor is sent away before any part is loaded", async () => {
  for (const route of [crud, week]) await expect(load(route, null)).rejects.toBeDefined();
});

test("a role that may read visits gets them beside the page's own", async () => {
  for (const route of [crud, week]) {
    const loaded = await load(route, member);
    expect(loaded).toContain("Ada");
    expect(loaded).toContain("Members only");
  }
});

test("a role that may not opens the page without them", async () => {
  for (const route of [crud, week]) {
    const loaded = await load(route, guest);
    expect(loaded).toContain("Ada");
    expect(loaded).not.toContain("Members only");
  }
});
