import type { SpecIR } from "@smithable/core";
import { HEADER } from "./shared.js";

export const customTimers = (ir: SpecIR): string[] =>
  ir.timers
    .filter((t) => !t.on && ir.actions.some((action) => action.custom && action.name === t.run))
    .map((t) => t.name);

export const hasTimerSteps = (ir: SpecIR): boolean => customTimers(ir).length > 0;

export const TIMER_STEPS_TABLE = `export const _timerSteps = sqliteTable(
  "_smithable_timer_steps",
  {
    runId: integer().notNull().references(() => timerRuns.id, { onDelete: "cascade" }),
    key: text().notNull(),
    // A failed step returned an error; a started step has no known result yet.
    status: text().notNull(),
    startedAt: integer({ mode: "timestamp_ms" }).notNull(),
    finishedAt: integer({ mode: "timestamp_ms" }),
    result: text(),
  },
  (t) => [uniqueIndex("timer_steps_once").on(t.runId, t.key)],
);`;

/** The generated run owns step storage, while the kit only propagates its scope. */
export function timerStepsModule(): string {
  return `${HEADER}import { createHash } from "node:crypto";
import { deserialize, serialize } from "node:v8";
import { and, eq } from "drizzle-orm";
import { db } from "#/db";
import { _timerSteps as timerSteps } from "#/db/schema";
import { type TimerWork } from "#/kit/timer-work.server";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type OwnRun = (tx: Pick<Tx, "update">) => void;

const named = (name: string) => "step:" + name;
const forRun = (runId: number) => eq(timerSteps.runId, runId);
const openIn = (runId: number) => and(forRun(runId), eq(timerSteps.status, "started"));
export const openStep = (runId: number, tx: Pick<Tx, "select"> = db) =>
  tx.select().from(timerSteps).where(openIn(runId)).orderBy(timerSteps.startedAt, timerSteps.key).get();

export function allowStepRetry(tx: Tx, runId: number, key: string): void {
  tx.update(timerSteps).set({ status: "failed", finishedAt: new Date() })
    .where(and(openIn(runId), eq(timerSteps.key, key))).run();
}

export class UnfinishedStep extends Error {}

export function timerWork(runId: number, own: OwnRun): TimerWork {
  const at = (key: string) => and(forRun(runId), eq(timerSteps.key, key));
  const pending = new Map<string, Promise<unknown>>();
  const runStep = async <T>(key: string, run: () => T | Promise<T>): Promise<T> => {
    const row = db.transaction((tx) => {
      own(tx);
      const old = tx.select().from(timerSteps).where(at(key)).get();
      if (old?.status === "done") return old;
      if (old?.status === "started") throw new UnfinishedStep();
      const starting = { status: "started", startedAt: new Date(), finishedAt: null, result: null };
      if (old) tx.update(timerSteps).set(starting).where(at(key)).run();
      else tx.insert(timerSteps).values({ runId, key, ...starting }).run();
      return undefined;
    });
    if (row?.result != null) return deserialize(Buffer.from(row.result, "base64")) as T;

    const finish = (status: "done" | "failed", result?: string) =>
      db.transaction((tx) => {
        own(tx);
        tx.update(timerSteps).set({ status, finishedAt: new Date(), result }).where(at(key)).run();
      });
    let result: T;
    try {
      result = await run();
    } catch (error) {
      finish("failed");
      throw error;
    }
    // A block already ran even if its value cannot be saved. Leave the start for review.
    finish("done", serialize(result).toString("base64"));
    return result;
  };
  return {
    step<T>(name: string, run: () => T | Promise<T>): Promise<T> {
      const key = named(name);
      const running = pending.get(key);
      if (running) return running as Promise<T>;
      const result = runStep(key, run).finally(() => pending.delete(key));
      pending.set(key, result);
      return result;
    },
    message(message, enqueue) {
      // The kit calls this in the queue insert's transaction on this same connection.
      own(db);
      const key = "message:" + createHash("sha256").update(JSON.stringify(message)).digest("hex");
      if (db.select({ key: timerSteps.key }).from(timerSteps).where(at(key)).get()) return false;
      enqueue();
      const now = new Date();
      db.insert(timerSteps).values({ runId, key, status: "done", startedAt: now, finishedAt: now }).run();
      return true;
    },
  };
}
`;
}
