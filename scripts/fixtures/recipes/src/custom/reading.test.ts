// The records around one in its list (docs/design/reading-view.md §5): the list's own order, filter,
// search and rule, whichever record is asked about.
import { and, eq, like, type SQL, sql } from "drizzle-orm";
import { beforeAll, expect, test } from "vitest";
import { db } from "#/db";
import { recipes, steps, user } from "#/db/schema";
import { stepData } from "#/generated/step.server";
import type { Viewer } from "#/kit/access";

const member = {
  id: "reader",
  name: "Reader",
  email: "reader@example.test",
  role: "member",
} as Viewer;
/** The order the list has with `sort: place`: the empty ones last. */
const byPlace = sql`${steps.place} is null, ${steps.place}`;

beforeAll(() => {
  db.insert(user)
    .values({ ...member, emailVerified: true } as never)
    .onConflictDoNothing()
    .run();
  const { id: recipeId } = db
    .insert(recipes)
    .values({ title: "Bread", status: "published", ownerId: member.id } as never)
    .returning({ id: recipes.id })
    .get();
  // Seventy: more than a page of the list. Each place twice, every tenth none, every seventh not ready.
  db.insert(steps)
    .values(
      Array.from({ length: 70 }, (_, i) => ({
        recipeId,
        ownerId: member.id,
        text: `Step ${i} ${i % 3 ? "stir" : "wait"}`,
        place: i % 10 === 9 ? null : Math.floor(i / 2),
        ready: i % 7 !== 6,
        read: i % 2 === 0,
      })) as never,
    )
    .run();
});

/** The whole list, page by page, as the list page shows it. */
async function whole(viewer: Viewer | null, where?: SQL, order?: SQL) {
  const ids: number[] = [];
  for (let page = 1; ; page++) {
    const found = await stepData.page(viewer, where, order, page);
    ids.push(...found.rows.map((row) => row.id));
    if (ids.length >= found.total) return ids;
  }
}

/** The list read from its first record to its last, by whatever is around the one last reached. */
async function walked(viewer: Viewer | null, where?: SQL, order?: SQL) {
  const ids: number[] = [];
  let found = await stepData.around(viewer, undefined, where, order);
  while (found) {
    expect(found.from).toBeLessThanOrEqual(ids.length);
    ids.push(...found.rows.slice(ids.length - found.from).map((row) => row.id));
    if (ids.length >= found.total) return ids;
    found = await stepData.around(viewer, ids.at(-1), where, order);
  }
  return ids;
}

test("the view goes on as the list does, across its pages, in every order and filter", async () => {
  for (const viewer of [member, null])
    for (const where of [
      undefined,
      eq(steps.read, true),
      like(steps.text, "%stir%"),
      and(eq(steps.read, false), like(steps.text, "%wait%")),
    ])
      for (const order of [undefined, byPlace, sql`${steps.place} desc`]) {
        const list = await whole(viewer, where, order);
        expect(list.length).toBeGreaterThan(5);
        expect(await walked(viewer, where, order)).toEqual(list);
        // From any record, and back: its neighbours are the list's.
        for (const at of [0, 1, Math.floor(list.length / 2), list.length - 1]) {
          const found = await stepData.around(viewer, list[at], where, order);
          expect(found?.total).toBe(list.length);
          const from = found?.from ?? -1;
          expect(found?.rows.map((row) => row.id)).toEqual(list.slice(from, from + 21));
          expect(found?.rows[at - from]?.id).toBe(list[at]);
        }
      }
});

test("a record that is hidden, outside the filter or not there gives the same nothing", async () => {
  const all = db.select().from(steps).all();
  const hidden = all.find((step) => !step.ready);
  const unread = all.find((step) => step.ready && !step.read);
  expect(await stepData.around(null, hidden?.id)).toBeUndefined();
  expect(await stepData.around(null, unread?.id, eq(steps.read, true))).toBeUndefined();
  expect(await stepData.around(null, 999_999)).toBeUndefined();
  // The member reads the hidden one; the visitor's list neither shows nor counts it.
  expect((await stepData.around(member, hidden?.id))?.total).toBe(all.length);
  const visitors = await stepData.around(null, undefined);
  expect(visitors?.total).toBe(all.filter((step) => step.ready).length);
  expect(visitors?.rows.every((row) => row.ready)).toBe(true);
});

test("one record added and one removed: the one being read keeps its place in what is left", async () => {
  const before = await whole(member, undefined, byPlace);
  const [gone, reading] = [before[10], before[11]];
  await stepData.remove(member, gone as number);
  const { recipeId } = db.select().from(steps).get() ?? {};
  db.insert(steps)
    .values({ recipeId, ownerId: member.id, text: "First", place: -1 } as never)
    .run();
  expect(await stepData.around(member, gone, undefined, byPlace)).toBeUndefined();
  const found = await stepData.around(member, reading, undefined, byPlace);
  expect(found?.rows.findIndex((row) => row.id === reading)).toBe(11 - (found?.from ?? 0));
  expect(found?.total).toBe(before.length);
});
