// The records around one in its list (docs/design/reading-view.md §5): the list's own order, filter,
// search and rule, whichever record is asked about.
import { and, eq, gt, isNull, like, type SQL, sql } from "drizzle-orm";
import { beforeAll, expect, onTestFinished, test, vi } from "vitest";
import { db } from "#/db";
import { fileReviews, recipes, steps, user } from "#/db/schema";
import { recipeData } from "#/generated/recipe.server";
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

// Hundreds of reads in one test, and five of 33,000 records at a second or two each: more than the
// usual five seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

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
  const all = db.select().from(steps).where(isNull(steps.deletedAt)).all();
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

test("a list by a text: the table and the view in one order, as people sort it, over every page", async () => {
  // A hundred and twenty parts, two of each name, written in capitals now and then; some have no cook.
  db.insert(recipes)
    .values(
      Array.from({ length: 120 }, (_, i) => ({
        title: `${i % 4 ? "Part" : "PART"} ${((i * 37) % 60) + 1}`,
        cook: i % 5 ? `Cook ${i % 12}` : null,
        status: i % 3 ? "published" : "draft",
        ownerId: member.id,
      })) as never,
    )
    .run();
  const parts = like(recipes.title, "part %");
  const numbers = (titles: string[]) => titles.map((title) => Number(title.split(" ")[1]));
  for (const viewer of [member, null])
    for (const where of [parts, and(parts, eq(recipes.status, "published"))])
      for (const order of [
        { by: "title" },
        { by: "title", descending: true },
        { by: "cook" },
        { by: "cook", descending: true },
      ]) {
        const table: { id: number; title: string; cook: string | null }[] = [];
        for (let page = 1; ; page++) {
          const found = await recipeData.page(viewer, where, order, page);
          table.push(...found.rows);
          if (table.length >= found.total) break;
        }
        const ids = table.map((row) => row.id);
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.length).toBeGreaterThan(50);
        // The view, from the first to the last, and from the middle of it.
        const view: number[] = [];
        let found = await recipeData.around(viewer, undefined, where, order);
        while (found) {
          view.push(...found.rows.slice(view.length - found.from).map((row) => row.id));
          if (view.length >= found.total) break;
          found = await recipeData.around(viewer, view.at(-1), where, order);
        }
        expect(view).toEqual(ids);
        const middle = await recipeData.around(viewer, ids[49], where, order);
        expect(middle?.rows.map((row) => row.id)).toEqual(
          ids.slice(middle?.from, (middle?.from ?? 0) + 21),
        );
        if (order.by === "title") {
          // Part 2 before Part 10, across the pages too; of two alike, the newest first.
          const said = numbers(table.map((row) => row.title));
          expect(said).toEqual([...said].sort((a, b) => (order.descending ? b - a : a - b)));
          for (const [i, row] of table.entries())
            if (i && said[i] === said[i - 1])
              expect(row.id).toBeLessThan(table[i - 1]?.id as number);
        } else {
          const first = table.findIndex((row) => !row.cook);
          expect(first).toBeGreaterThan(0);
          expect(table.slice(first).every((row) => !row.cook)).toBe(true);
        }
      }
  const draft = db
    .select()
    .from(recipes)
    .where(and(parts, eq(recipes.status, "draft")))
    .get();
  const order = { by: "title" };
  expect(await recipeData.around(null, draft?.id, parts, order)).toBeUndefined();
  expect(await recipeData.around(null, 999_999, parts, order)).toBeUndefined();
  expect(
    await recipeData.around(member, draft?.id, eq(recipes.status, "published"), order),
  ).toBeUndefined();
  // With the list's own filter off, as Read on its page has it: there for the member, not a visitor.
  const theirs = await recipeData.around(member, draft?.id, undefined, order);
  expect(theirs?.rows.some((row) => row.id === draft?.id)).toBe(true);
});

test("a long list by a text, each record of another recipe: a visitor's page and view, one order", async () => {
  // More records than a query takes ids (32,766): each names its own recipe, every third a draft.
  const many = 33_000;
  // The other tests share the database.
  onTestFinished(() => {
    db.delete(steps).where(gt(steps.recipeId, 1_000_000)).run();
    db.delete(recipes).where(gt(recipes.id, 1_000_000)).run();
  });
  db.run(sql`with recursive n(i) as (select 1 union all select i + 1 from n where i < ${many})
    insert into ${recipes} (id, title, status, owner_id, created_at, updated_at) select 1000000 + i, 'Long ' || i, iif(i % 3, 'published', 'draft'), ${member.id}, 0, 0 from n`);
  db.run(sql`with recursive n(i) as (select 1 union all select i + 1 from n where i < ${many})
    insert into ${steps} (recipe_id, owner_id, text, ready, created_at, updated_at) select 1000000 + i, ${member.id}, 'Word ' || cast(${many} - i as integer), 1, 0, 0 from n`);
  const words = like(steps.text, "Word %");
  const order = { by: "text" };
  const first = await stepData.page(null, words, order);
  expect(first.total).toBe(many);
  expect(first.rows.map((row) => row.text)).toEqual(
    Array.from({ length: 50 }, (_, i) => `Word ${i}`),
  );
  const view = await stepData.around(null, undefined, words, order);
  expect(view?.total).toBe(many);
  expect(view?.rows.map((row) => row.id)).toEqual(first.rows.slice(0, 21).map((row) => row.id));
  // The last page is of the last batch: a draft's title is hidden there as on the first.
  const last = await stepData.page(null, words, order, many / 50);
  for (const row of [...first.rows, ...last.rows]) {
    const published = (row.recipeId - 1_000_000) % 3 !== 0;
    expect(Boolean(row.recipe)).toBe(published);
  }
  // The whole list, with no page: the same titles hidden.
  const all = (await stepData.list(null)).filter((row) => row.recipeId > 1_000_000);
  expect(all.length).toBe(many);
  expect(all.every((row) => Boolean(row.recipe) === ((row.recipeId - 1_000_000) % 3 !== 0))).toBe(
    true,
  );
  const named = await stepData.around(null, last.rows.at(-1)?.id, words, order);
  expect(named?.rows.at(-1)?.text).toBe(`Word ${many - 1}`);
});

test("a list by a text whose records have many files waiting for a reviewer: each file still hidden", async () => {
  // 35,000 files on five hundred records: more than a query takes values, in one batch.
  onTestFinished(() => {
    db.delete(fileReviews).where(like(fileReviews.file, "wait-%")).run();
    db.delete(steps).where(like(steps.text, "Paper %")).run();
  });
  const { id: recipeId } = db.select().from(recipes).get() as { id: number };
  const files = (i: number) =>
    ["wait", "seen"].map((kind) => ({ file: `${kind}-${i}-1`, name: kind }));
  db.insert(steps)
    .values(
      Array.from({ length: 500 }, (_, i) => ({
        recipeId,
        ownerId: member.id,
        text: `Paper ${i}`,
        papers: files(i),
      })) as never,
    )
    .run();
  db.run(sql`with recursive n(i) as (select 1 union all select i + 1 from n where i < 70)
    insert into ${fileReviews} (model, record_id, field, file, state, uploaded_at)
    select 'Step', id, 'papers', 'wait-' || substr(text, 7) || '-' || i, 'pending', 0 from ${steps}, n where text like 'Paper %'`);
  const papers = like(steps.text, "Paper %");
  const order = { by: "text" };
  const shown = (rows: { papers: { file: string }[] | null }[]) =>
    rows.map((row) => row.papers?.map((paper) => paper.file));
  const { rows } = await stepData.page(null, papers, order);
  expect(shown(rows)).toEqual(Array.from({ length: 50 }, (_, i) => [`seen-${i}-1`]));
  const view = await stepData.around(null, undefined, papers, order);
  expect(shown(view?.rows ?? [])).toEqual(shown(rows).slice(0, 21));
  const all = (await stepData.list(null)).filter((row) => row.text?.startsWith("Paper "));
  expect(all.length).toBe(500);
  expect(
    shown(all)
      .flat()
      .every((file) => file?.startsWith("seen-")),
  ).toBe(true);
  // Whose files they are sees them all.
  const own = await stepData.around(member, undefined, papers, order);
  expect(own?.rows[0]?.papers?.map((paper) => paper.file)).toEqual(["wait-0-1", "seen-0-1"]);
});
