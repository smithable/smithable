// The old way and the new one beside each other: a hook that takes a Viewer, a daily job that
// takes nothing, and a hook that hands its caller on to a use module.
import type { Hooks } from "#/generated/hooks";
import { customers } from "#/generated/use/customer.server";
import type { Viewer } from "#/kit/access";

export const greeted: string[] = [];
export const days: string[] = [];

export const hooks: Hooks = {
  afterCreate: {
    Customer: (customer, viewer: Viewer | null) => {
      greeted.push(`${customer.name} by ${viewer?.name}`);
    },
  },
  afterUpdate: {
    Order: async (order, caller) => {
      if (order.status === "closed")
        await customers.update(caller, order.customerId, { note: `${order.number} is closed` });
    },
  },
  daily: [
    async () => {
      days.push("ran");
    },
  ],
};
