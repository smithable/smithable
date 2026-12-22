// A project's plugin with hooks of its own, written before callers were handed out.
export default {
  key: "ledger",
  description: "Keeps the numbers of the orders made.",
  schema: {
    type: "object",
    properties: { on: { type: "string" } },
    required: ["on"],
    additionalProperties: false,
  },
  generate: () => [
    {
      path: "src/generated/plugins/ledger/hooks.ts",
      content: `import type { Hook, Hooks, Rows } from "#/generated/hooks";
import type { Viewer } from "#/kit/access";

/** The orders made, and by whom. */
export const ledger: { number: string; by: string | undefined }[] = [];

const enter: Hook<Rows["Order"]> = (order, viewer: Viewer | null) => {
  ledger.push({ number: order.number, by: viewer?.id });
};

export const hooks: Hooks = { afterCreate: { Order: enter } };
`,
    },
  ],
};
