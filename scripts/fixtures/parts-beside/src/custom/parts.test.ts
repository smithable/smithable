// The parts beside a page's own section, loaded by its route as each viewer (T5880): the guard
// comes first, and a viewer gets no record they may not read.
import { expect, test, vi } from "vitest";
import { db } from "#/db";
import { persons, visits } from "#/db/schema";
import type { Viewer } from "#/kit/access";
import { caller } from "#/kit/testing";
import { Route as week } from "#/routes/calendarpage/index";
import { Route as crud } from "#/routes/crudpage/index";
import { Route as report } from "#/routes/custompage/index";

const now = vi.hoisted(() => ({ viewer: null as unknown, read: 0 }));
vi.mock("#/lib/viewer.server", () => ({ currentViewer: async () => now.viewer }));
// A server function is its handler here: what it reads is what the test is about.
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  createIsomorphicFn: () => ({ server: () => () => {} }),
  createServerFn: () => {
    const made = {
      validator: () => made,
      handler: (run: (args: unknown) => unknown) => (args?: unknown) => {
        now.read++;
        return run(args ?? {});
      },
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
  for (const route of [crud, week]) {
    now.read = 0;
    // The guard's own redirect to sign in, not some later fault, and nothing read before it.
    await expect(load(route, null)).rejects.toMatchObject({
      options: { href: "/sign-in?redirect=%2Fx" },
    });
    expect(now.read).toBe(0);
  }
});

test("a role that may read visits gets them beside the page's own", async () => {
  for (const route of [crud, week]) {
    now.read = 0;
    const loaded = await load(route, member);
    // The count is of real reads: a member's load makes them.
    expect(now.read).toBeGreaterThan(0);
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

// A page of the project's own: what its load file gives, after the page's own rule.
const own = async (viewer: Viewer | null) => {
  now.viewer = viewer;
  return JSON.stringify(await (report.options.loader as unknown as () => Promise<unknown>)());
};

test("a page's own load gives a role what it may read", async () => {
  expect(await own(member)).toContain('"Members only"');
});

test("a page's own load gives another role nothing of theirs, and a visitor is refused", async () => {
  expect(await own(guest)).toBe('{"data":{"titles":[]}}');
  await expect(own(null)).rejects.toMatchObject({ status: 401 });
});
