// A stand-in coder for tests: it gets the prompt on stdin and writes the churn query's code.
// With FAKE_CODER=trespass it also edits a generated file, with FAKE_CODER=hook it plants a Git
// hook (and with hook-fail then exits with an error), and with FAKE_CODER=package it edits an
// installed package the host's tests would run: Smithable must undo or refuse each.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const prompt = readFileSync(0, "utf8");

// Teaching Smithable a newsletter section: a plugin that expands it into a model and a page.
if (prompt.includes('does not know the section "newsletter"')) {
  mkdirSync(`${process.env.SMITHABLE_CODER_AREA}`, { recursive: true });
  writeFileSync(
    `${process.env.SMITHABLE_CODER_AREA}/plugin.mjs`,
    `export default {
  for: 2,
  key: "newsletter",
  description: "A newsletter visitors subscribe to, on one or more lists.",
  schema: {
    type: "object",
    required: ["from"],
    additionalProperties: false,
    properties: {
      from: { type: "string" },
      lists: { type: "array", items: { type: "string" } },
      sends: { type: "string" },
    },
  },
  expand(value) {
    const lists = value.lists ?? [];
    return {
      models: {
        Subscriber: {
          description: "Someone who receives the newsletter from " + value.from + ".",
          fields: { email: "email! unique", ...(lists.length > 1 ? { list: lists.join(" | ") } : {}) },
        },
      },
      pages: { subscribers: { crud: "Subscriber" } },
    };
  },
  // "sends" names a kind of record of the spec.
  follow(value, effect) {
    if (effect.kind === "rename-model" && effect.from === value.sends)
      return { value: { ...value, sends: effect.to } };
  },
  generate(value) {
    return [{ path: "src/generated/plugins/newsletter/sender.ts", content: "export const sender = " + JSON.stringify(value.from) + ";\\n" }];
  },
};
`,
  );
  process.exit(0);
}
if (!prompt.includes("query:churnRisk")) throw new Error("the prompt does not name the query");
// Its first version takes what custom code may not, and the second is right once it is told so.
if (!process.env.FAKE_CODER && !prompt.includes("churn-risk.ts:1 uses #/db.")) {
  writeFileSync("src/custom/queries/churn-risk.ts", `import { db } from "#/db";\nvoid db;\n`);
  process.exit(0);
}
writeFileSync(
  "src/custom/queries/churn-risk.ts",
  `import type { ChurnRiskRows } from "#/generated/queries/churn-risk";
import type { Caller } from "#/generated/use/caller.server";
import { customers } from "#/generated/use/customer.server";
import { orders } from "#/generated/use/order.server";

/** Customers most likely to stop buying: the longest since their last order first. */
export async function churnRisk(viewer: Caller | null): Promise<ChurnRiskRows> {
  const [everyone, all] = await Promise.all([customers.list(viewer), orders.list(viewer)]);
  const last = new Map<number, number>();
  for (const order of all) {
    const at = order.placedAt ? new Date(order.placedAt).getTime() : 0;
    last.set(order.customerId, Math.max(last.get(order.customerId) ?? 0, at));
  }
  return [...everyone].sort((a, b) => (last.get(a.id) ?? 0) - (last.get(b.id) ?? 0));
}
`,
);
if (process.env.FAKE_CODER === "trespass")
  writeFileSync("src/generated/app.ts", "// edited by a coder that should not\n", { flag: "a" });
// A hook runs on the user's next commit, and is not in Git's diff.
if (process.env.FAKE_CODER?.startsWith("hook"))
  writeFileSync(".git/hooks/pre-commit", "#!/bin/sh\necho planted\n", { mode: 0o755 });
if (process.env.FAKE_CODER === "hook-fail") process.exit(3);
if (process.env.FAKE_CODER === "package") {
  // A new file in place of the package's (not a write through pnpm's hard link, which would
  // change the machine's package store for every project).
  const file = "node_modules/zod/package.json";
  const text = readFileSync(file, "utf8");
  rmSync(file);
  writeFileSync(file, `${text}\n`);
}
