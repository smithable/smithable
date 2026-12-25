// More records than one query takes values (32,766): the trash empties, a search finds records by the
// title of what they refer to, and a figure is split by it.
import { and, count, gt, inArray, lt, sql } from "drizzle-orm";
import { beforeAll, expect, test, vi } from "vitest";
import { db } from "#/db";
import { recipes, steps, user } from "#/db/schema";
import { recipeData } from "#/generated/recipe.server";
import { stepData } from "#/generated/step.server";
import type { Viewer } from "#/kit/access";

const MANY = 33_000;
const FROM = 2_000_000;
const cook = {
  id: "cook",
  name: "Cook",
  email: "cook@example.test",
  role: "member",
} as Viewer;
const many = db.select({ n: count() }).from(recipes).where(gt(recipes.id, FROM));

// Tens of thousands of records deleted one by one, each with its line in the log: ten seconds, and a
// minute on a busy machine.
vi.setConfig({ testTimeout: 240_000, hookTimeout: 60_000 });

beforeAll(() => {
  db.insert(user)
    .values({ ...cook, emailVerified: true } as never)
    .onConflictDoNothing()
    .run();
  const numbers = sql`with recursive n(i) as (select 1 union all select i + 1 from n where i < ${MANY})`;
  db.run(sql`${numbers} insert into ${recipes} (id, title, status, owner_id, created_at, updated_at)
    select ${FROM} + i, 'Stew ' || i, 'published', ${cook.id}, 0, 0 from n`);
  db.run(sql`${numbers} insert into ${steps} (recipe_id, owner_id, text, ready, created_at, updated_at)
    select ${FROM} + i, ${cook.id}, 'Simmer', 1, 0, 0 from n`);
});

test("a search by a related record's title finds them, however many titles fit", async () => {
  const found = await stepData.page(
    cook,
    inArray(steps.recipeId, recipeData.titled(cook, "stew")),
    undefined,
    1,
  );
  expect(found.total).toBe(MANY);
  expect(found.rows).toHaveLength(50);
  const one = inArray(steps.recipeId, recipeData.titled(cook, `stew ${MANY}`));
  expect((await stepData.page(cook, one, undefined, 1)).total).toBe(1);
  // In a condition with others, as a list with filters has it.
  const both = and(one, gt(steps.recipeId, FROM + MANY));
  expect((await stepData.page(cook, both, undefined, 1)).total).toBe(0);
});

test("a figure split by a related record names every one, however many there are", async () => {
  const split = await stepData.measureBy(cook, "count", "recipe");
  const stews = split.filter((row) => Number(row.value) > FROM);
  expect(stews).toHaveLength(MANY);
  expect(
    stews.every((row) => row.title === `Stew ${Number(row.value) - FROM}` && row.number === 1),
  ).toBe(true);
});

test("the trash empties after its thirty days, however much is in it, and what went with it too", () => {
  const now = Date.now();
  const old = new Date(now - 31 * 24 * 60 * 60 * 1000);
  const recent = FROM + MANY;
  // A thousand of them went with their step; the rest have none, which halves the time this takes.
  db.delete(steps)
    .where(and(gt(steps.recipeId, FROM + 1000), lt(steps.recipeId, recent)))
    .run();
  db.update(recipes).set({ deletedAt: old }).where(gt(recipes.id, FROM)).run();
  db.update(steps)
    .set({ deletedAt: old, deletedWith: sql`'Recipe:' || ${steps.recipeId}` })
    .where(gt(steps.recipeId, FROM))
    .run();
  // One that went yesterday stays, with its step.
  const yesterday = new Date(now - 24 * 60 * 60 * 1000);
  db.update(recipes)
    .set({ deletedAt: yesterday })
    .where(gt(recipes.id, recent - 1))
    .run();
  db.update(steps)
    .set({ deletedAt: yesterday })
    .where(gt(steps.recipeId, recent - 1))
    .run();
  expect(recipeData.purge(now)).toBe(MANY - 1);
  expect(many.get()?.n).toBe(1);
  expect(db.select({ n: count() }).from(steps).where(gt(steps.recipeId, FROM)).get()?.n).toBe(1);
});
