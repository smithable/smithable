// The old way and the new one beside each other: a hook that takes a Viewer, a daily job that
// takes nothing, and a hook that hands its caller on to a use module.
import type { Hooks, Rows } from "#/generated/hooks";
import type { Caller } from "#/generated/use/caller.server";
import { customers } from "#/generated/use/customer.server";
import type { Viewer } from "#/kit/access";

export const greeted: string[] = [];
export const days: string[] = [];
/** What the hooks were called for, in order. */
export const followed: string[] = [];
/** The orders the hooks were given, as they were then. */
export const seen: Rows["Order"][] = [];
/** The customer whose delete has a hook that fails. */
export const fails: { onDelete?: number } = {};
/** The daily job that takes its caller, and what a test has it do. */
export const job: { run?: (caller: Caller) => Promise<void> } = {};

export const hooks: Hooks = {
  afterCreate: {
    Customer: (customer, viewer: Viewer | null) => {
      greeted.push(`${customer.name} by ${viewer?.name}`);
      followed.push(`made ${customer.name}`);
    },
    Order: (order) => {
      followed.push(`made ${order.number}`);
      seen.push(structuredClone(order));
      if (order.number.startsWith("FAILS")) throw new Error(`The hook of ${order.number} failed.`);
      // One that never answers: the app is stopped before what called it goes on.
      if (order.number.startsWith("HANGS")) return new Promise<void>(() => {});
    },
  },
  afterUpdate: {
    Order: async (order, caller) => {
      seen.push(structuredClone(order));
      if (order.number === "FAILS-CHANGED") throw new Error("The hook of a change failed.");
      if (order.status === "closed")
        await customers.update(caller, order.customerId, { note: `${order.number} is closed` });
    },
  },
  afterDelete: {
    Customer: ({ id }) => {
      followed.push(`deleted ${id}`);
      if (id === fails.onDelete) throw new Error("The hook of a delete failed.");
    },
  },
  daily: [
    (caller) => job.run?.(caller),
    async () => {
      days.push("ran");
    },
  ],
};
