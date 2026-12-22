// Tests for planning follow-ups (schedule-follow-ups.ts): custom logic needs its own tests.
import { expect, test } from "vitest";
import { customers } from "#/generated/use/customer.server";
import { followUps } from "#/generated/use/follow-up.server";
import { caller } from "#/kit/testing";
import { scheduleFollowUps } from "./schedule-follow-ups";

const admin = caller("admin");
const customer = (name: string) =>
  customers.create(admin, { name, phone: null, creditLimit: null, notes: null });
const due = async (id: number) =>
  (await followUps.list(admin, { where: { customer: id }, order: "dueOn" })).map((f) => f.dueOn);

test("the first is due today, each next one so many days later", async () => {
  const { id } = await customer("Follow Oy");
  const plan = { customer: id, count: 3, everyDays: 7 };
  expect(await scheduleFollowUps(plan, admin)).toEqual({ created: 3 });
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  expect(await due(id)).toEqual([day(0), day(7), day(14)]);
});

test("at least one, at most a year of weeks", async () => {
  const { id } = await customer("None Oy");
  const plan = { customer: id, count: 0, everyDays: 7 };
  await expect(scheduleFollowUps(plan, admin)).rejects.toThrow("between 1 and 52");
});

test("a visitor plans none", async () => {
  const { id } = await customer("Closed Oy");
  const plan = { customer: id, count: 2, everyDays: 7 };
  await expect(scheduleFollowUps(plan, null)).rejects.toThrow();
  expect(await due(id)).toEqual([]);
});
