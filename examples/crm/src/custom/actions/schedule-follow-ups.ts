// Your implementation of the "scheduleFollowUps" action in smithable.yml. Smithable created this file
// once and never changes it. The input and output types are generated from the spec, so a change
// to the action's input or output shows up here as a type error.
// `viewer` is the signed-in user (null for a visitor), handed on as it is: the functions in
// src/generated/use check what they may do.
import type {
  ScheduleFollowUpsInput,
  ScheduleFollowUpsOutput,
} from "#/generated/actions/schedule-follow-ups";
import type { Caller } from "#/generated/use/caller.server";
import { together } from "#/generated/use/together.server";

/** A date as the app stores one, "2026-10-29", so many days after another. */
function daysAfter(start: Date, days: number): string {
  const day = new Date(start);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

/**
 * Plan a series of follow-up notes for a customer, one every so many days.
 *
 * Rules (from smithable.yml):
 * - The first note is due today; each next one everyDays later.
 */
export async function scheduleFollowUps(
  { customer, count, everyDays }: ScheduleFollowUpsInput,
  viewer: Caller | null,
): Promise<ScheduleFollowUpsOutput> {
  if (count < 1 || count > 52) throw new Error("Plan between 1 and 52 follow-ups at a time.");
  if (everyDays < 1) throw new Error("Follow-ups are at least a day apart.");
  const today = new Date();
  // All at once or not at all.
  await together(viewer, (use) => {
    for (let i = 0; i < count; i++)
      use.followUps.create({
        customerId: customer,
        dueOn: daysAfter(today, i * everyDays),
        note: null,
      });
  });
  return { created: count };
}
