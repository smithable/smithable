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
    let checked = (data: unknown) => data;
    const made = {
      validator: (check: unknown) => {
        if (typeof check === "function") checked = check as typeof checked;
        return made;
      },
      handler: (run: (args: unknown) => unknown) => (args?: { data?: unknown }) => {
        now.read++;
        return run({ ...args, data: checked(args?.data) });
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

// A page of the project's own: what its load file gives for an address, after the page's own rule.
const own = async (viewer: Viewer | null, address: object = {}) => {
  now.viewer = viewer;
  const { validateSearch, loaderDeps, loader } = report.options as unknown as {
    validateSearch: (search: object) => object;
    loaderDeps: (args: { search: object }) => object;
    loader: (args: { deps: object }) => Promise<{ data: { day?: string; titles: string[] } }>;
  };
  return loader({ deps: loaderDeps({ search: validateSearch(address) }) });
};
const today = new Date().toISOString().slice(0, 10);

test("a page's own load gives a role what it may read, for the day in the address", async () => {
  expect((await own(member)).data.titles).toContain("Members only");
  const shown = await own(member, { day: today });
  expect(shown.data).toMatchObject({ day: today });
  expect(shown.data.titles).toContain("Members only");
  expect((await own(member, { day: "2001-01-01" })).data).toEqual({
    day: "2001-01-01",
    titles: [],
  });
});

test("a value that is not of its kind counts as not given", async () => {
  for (const day of ["2026-02-31", "0000-01-01", "tomorrow", 7, ["2026-01-01"], { a: 1 }])
    expect((await own(member, { day })).data.day).toBeUndefined();
  const check = report.options.validateSearch as unknown as (search: object) => object;
  const kept = (address: object) => JSON.parse(JSON.stringify(check(address)));
  expect(
    kept({ search: "x".repeat(201), status: "gone", people: "1.5", part: "a", mine: "1" }),
  ).toEqual({});
  // A list of one is no value of its own, whatever it holds.
  for (const one of [true, "false", 1, "2", "open", "2026-01-01"])
    expect(
      kept({ search: [one], status: [one], people: [one], part: [one], mine: [one], day: [one] }),
    ).toEqual({});
  expect([kept({ mine: true }), kept({ mine: "true" }), kept({ mine: false })]).toEqual([
    { mine: true },
    { mine: true },
    { mine: false },
  ]);
  expect(
    kept({ search: " ada ", status: "open", people: "-2", part: "1.5", mine: "false" }),
  ).toEqual({
    search: "ada",
    status: "open",
    people: -2,
    part: 1.5,
    mine: false,
  });
});

test("a page's own load gives another role nothing of theirs, and a visitor is refused", async () => {
  expect((await own(guest, { day: today })).data.titles).toEqual([]);
  await expect(own(null, { day: today })).rejects.toMatchObject({ status: 401 });
});
