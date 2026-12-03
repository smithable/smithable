import { stripTypeScriptTypes } from "node:module";
import { generateApp } from "@smithable/adapter-tanstack";
import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";

const { ir } = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields:
      title: string!
      status: open | paused | done
actions:
  finish: { on: Task, when: { status: open }, set: { status: done } }
pages:
  tasks: { crud: Task, actions: [finish] }
`,
});
if (!ir) throw new Error("The action fixture spec is invalid");

const { auth } = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  },
  ir,
);
if (!auth) throw new Error("The action fixture auth is invalid");

test("a bulk action leaves a record alone when its status changes before the batch writes", async () => {
  const action = generateApp(ir, { smithableVersion: "0.0.0", auth }).find(
    (file) => file.path === "src/generated/actions/finish.server.ts",
  );
  if (!action) throw new Error("Missing generated action");
  const source = action.content.replace(/^import[\s\S]*?;\n/gm, "").replace(/^export /gm, "");
  const rows = new Map([
    [1, { id: 1, title: "First task", status: "open" }],
    [2, { id: 2, title: "Second task", status: "open" }],
  ]);
  const rowOf = (id: number) => {
    const row = rows.get(id);
    return row && { ...row };
  };
  const taskData = {
    async get(_viewer: unknown, id: number) {
      return rowOf(id);
    },
    getIn(_tx: unknown, _viewer: unknown, id: number) {
      return rowOf(id);
    },
    checkUpdate(_tx: unknown, _viewer: unknown, _id: number, values: object) {
      return values;
    },
  };
  const tx = {
    select: () => ({ from: () => ({ where: (id: number) => ({ get: () => rowOf(id) }) }) }),
    update: () => ({
      set: (values: object) => ({
        where: (id: number) => ({
          returning: () => ({
            get: () => {
              const row = rows.get(id);
              if (!row) throw new Error("Missing task in fixture");
              Object.assign(row, values);
              return { ...row };
            },
          }),
        }),
      }),
    }),
  };
  const binding = {
    db: {
      transaction(work: (handle: typeof tx) => unknown) {
        // Another editor's change lands just before the batch takes the write transaction.
        const first = rows.get(1);
        if (!first) throw new Error("Missing first task in fixture");
        first.status = "paused";
        const before = [...rows].map(([id, row]) => [id, { ...row }] as const);
        try {
          return work(tx);
        } catch (error) {
          for (const [id, row] of before) rows.set(id, row);
          throw error;
        }
      },
    },
    eq: (_column: unknown, id: number) => id,
    schema: { tasks: { id: "id" } },
    taskData,
    taskSettable: { partial: () => ({ parse: (values: object) => values }) },
    finishAccess: {},
    finishFits: (row: { status: string }) => row.status === "open",
    allows: () => true,
    audit: () => {},
    afterChange: async () => {},
  };
  const run = new Function(
    ...Object.keys(binding),
    `${stripTypeScriptTypes(source)}\nreturn runFinishMany;`,
  )(...Object.values(binding)) as (viewer: { id: string }, ids: number[]) => Promise<unknown>;
  await run({ id: "staff" }, [1, 2]).catch((error: unknown) => {
    expect(error).toEqual(new Error("This cannot be done now."));
  });
  expect(rows.get(1)?.status).toBe("paused");
});
