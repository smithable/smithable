import { stripTypeScriptTypes } from "node:module";
import { generateApp } from "@smithable/adapter-tanstack";
import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";

type Row = Record<string, unknown>;
type Test = (row: Row) => boolean;
const current = new Date("2026-01-03T10:00:00Z");
const occurrence = { timer: "nudge", record: 1, due: current.toISOString() };

function fixture(runFinish: (_viewer: unknown, id: number) => Promise<void>) {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields:
      title: string!
      dueAt: datetime
      status: open | paused | done
actions:
  finish: { on: Task, set: { status: done } }
timers:
  nudge:
    on: Task
    at: 1 hour before dueAt
    where: { status: open }
    run: finish
`,
  });
  const { auth } = validateAuth({
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\n",
  });
  if (!ir || !auth) throw new Error("Invalid timer fixture");
  const file = generateApp(ir, { smithableVersion: "0.0.0", auth }).find(
    (item) => item.path === "src/generated/timers.server.ts",
  );
  if (!file) throw new Error("Missing generated timer");
  const dueAt = new Date(current.getTime() + 60 * 60_000);
  const tasks: Row[] = [
    { id: 1, status: "open", dueAt },
    { id: 2, status: "open", dueAt },
  ];
  const runs: Row[] = [];
  const taskTable = { id: "id", status: "status", dueAt: "dueAt" };
  const timerTable = {
    timer: "timer",
    record: "record",
    due: "due",
    outcome: "outcome",
    tries: "tries",
    ranAt: "ranAt",
  };
  const data = (table: object) => (table === taskTable ? tasks : runs);
  const compare =
    (op: (a: number, b: number) => boolean) =>
    (key: string, value: Date | number): Test =>
    (row) =>
      op(Number(row[key]), Number(value));
  const select = (fields: Record<string, string>) => ({
    from: (table: object) => ({
      where: (matches: Test) => {
        const picked = () =>
          data(table)
            .filter(matches)
            .map((row) =>
              Object.fromEntries(Object.entries(fields).map(([key, column]) => [key, row[column]])),
            );
        return { all: picked, get: () => picked()[0] };
      },
    }),
  });
  const db = {
    select,
    insert: () => ({
      values: (run: Row) => ({
        onConflictDoNothing: () => ({
          run: () => {
            if (
              runs.some(
                (row) =>
                  row.timer === run.timer && row.record === run.record && row.due === run.due,
              )
            )
              return { changes: 0 };
            runs.push({ tries: 0, ranAt: new Date(Date.now()), ...run });
            return { changes: 1 };
          },
        }),
      }),
    }),
    update: () => ({
      set: (values: Row) => ({
        where: (matches: Test) => ({
          run: () => {
            const rows = runs.filter(matches);
            for (const row of rows) {
              const next = Object.fromEntries(
                Object.entries(values).map(([key, value]) => [
                  key,
                  typeof value === "function" ? value(row) : value,
                ]),
              );
              Object.assign(row, next);
            }
            return { changes: rows.length };
          },
        }),
      }),
    }),
  };
  const bindings = {
    db,
    schema: { tasks: taskTable, timerRuns: timerTable },
    and:
      (...tests: Test[]): Test =>
      (row) =>
        tests.every((check) => check(row)),
    or:
      (...tests: Test[]): Test =>
      (row) =>
        tests.some((check) => check(row)),
    eq:
      (key: string, value: unknown): Test =>
      (row) =>
        row[key] === value,
    gt: compare((a, b) => a > b),
    gte: compare((a, b) => a >= b),
    lt: compare((a, b) => a < b),
    lte: compare((a, b) => a <= b),
    sql: () => (row: Row) => Number(row.tries) + Number(row.outcome === "running"),
    taskData: { get: async (_viewer: unknown, id: number) => tasks.find((row) => row.id === id) },
    finishFits: () => true,
    runFinish,
    audit: () => {},
    log: { error: () => {} },
  };
  const source = file.content
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace(/^export /gm, "")
    .replace(/import\.meta\.env\.(SSR|PROD)/g, "false");
  const { nudgeTimer, attempt } = new Function(
    ...Object.keys(bindings),
    `${stripTypeScriptTypes(source)}\nreturn { nudgeTimer, attempt };`,
  )(...Object.values(bindings)) as {
    nudgeTimer(now: Date, from: number, late: number): Promise<number>;
    attempt(run: typeof occurrence, model: string, work: () => Promise<string>): Promise<void>;
  };
  return { tasks, runs, nudgeTimer, attempt };
}

test("a record timer rechecks a later record after an earlier occurrence awaits", async () => {
  const firstStarted = Promise.withResolvers<void>();
  const finishFirst = Promise.withResolvers<void>();
  const acted: number[] = [];
  const { tasks, nudgeTimer } = fixture(async (_viewer, id) => {
    acted.push(id);
    if (id === 1) {
      firstStarted.resolve();
      await finishFirst.promise;
    }
  });
  const running = nudgeTimer(current, current.getTime() - 60_000, current.getTime() - 60_000);
  try {
    expect(
      await Promise.race([
        firstStarted.promise.then(() => "started"),
        running.then(() => "finished"),
      ]),
    ).toBe("started");
    const second = tasks[1];
    if (!second) throw new Error("Missing second fixture record");
    second.status = "paused";
    second.dueAt = new Date(current.getTime() + 2 * 60 * 60_000);
  } finally {
    finishFirst.resolve();
    await running;
  }
  expect(acted).toEqual([1]);
});

test("completion from an older timer attempt leaves the recovered attempt running", async () => {
  const { attempt, runs } = fixture(async () => {});
  const old = Promise.withResolvers<string>();
  const active = Promise.withResolvers<string>();
  const recovering = Promise.withResolvers<void>();
  const clock = vi.spyOn(Date, "now").mockReturnValue(current.getTime());
  try {
    const first = attempt(occurrence, "Task", () => old.promise);
    clock.mockReturnValue(current.getTime() + 11 * 60_000);
    const second = attempt(occurrence, "Task", () => {
      recovering.resolve();
      return active.promise;
    });
    try {
      expect(
        await Promise.race([
          recovering.promise.then(() => "started"),
          second.then(() => "finished"),
        ]),
      ).toBe("started");
      old.resolve("done");
      await first;
      expect(runs[0]?.outcome).toBe("running");
    } finally {
      old.resolve("done");
      active.resolve("done");
      await Promise.all([first, second]);
    }
    expect(runs[0]?.outcome).toBe("done");
  } finally {
    clock.mockRestore();
  }
});
