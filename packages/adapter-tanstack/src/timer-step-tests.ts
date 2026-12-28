import type { SpecIR } from "@smithable/core";
import { actionNames } from "./actions.js";
import { HEADER } from "./shared.js";

export function timerStepsTestModule(ir: SpecIR, timer: string, mail: boolean): string {
  const run = ir.timers.find((entry) => entry.name === timer)?.run;
  const action = ir.actions.find((entry) => entry.name === run);
  if (!action) throw new Error("Missing custom timer action");
  const names = actionNames(action);
  return `${HEADER}import { and, eq } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { db } from "#/db";
import { auditLog, timerRuns, _timerSteps as timerSteps${mail ? ", outgoingMail" : ""} } from "#/db/schema";
import { step } from "#/kit/timer-work.server";
import { wallTime } from "#/kit/zoned";
import { app } from "./app";
import { attempt, canContinueTimer, continueTimer, leftActing, tick } from "./timers.server";
${mail ? 'import { queueMail } from "#/kit/outgoing.server";\n' : ""}
const delivery = vi.hoisted(() => vi.fn());
vi.mock("${names.module}.server", async (original) => ({
  ...await original<typeof import("${names.module}.server")>(),
  ${names.run}: async () => { await step("delivery", delivery); },
}));

const timer = ${JSON.stringify(timer)};
const suite = \`steps-\${Date.now()}-\${Math.random().toString(36).slice(2)}\`;
const runOf = (due: string) => ({ timer, record: 0, due: suite + due });
const read = (due: string) => db.select().from(timerRuns).where(and(eq(timerRuns.timer, timer), eq(timerRuns.due, runOf(due).due))).get();

test("a named step stays finished and returns its original value on every try", async () => {
  const run = runOf("-named");
  const made = new Date("2026-01-01");
  let first = 0, second = 0;
  for (let i = 0; i < 3; i++)
    await attempt(run, undefined, async (_owned, once) => {
      await once(async () => {
        expect(await step("first", () => { first++; return made; })).toEqual(made);
        await step("second", () => {
          if (++second < 3) throw new Error("not yet");
        });
      });
      return "done";
    });
  expect([first, second]).toEqual([1, 3]);
  expect(read("-named")?.outcome).toBe("done");
});

test("tick resumes an interrupted step only while its due time belongs to the current rule", async () => {
  const marker = (name: string, due: string) =>
    and(eq(timerRuns.timer, name), eq(timerRuns.record, 0), eq(timerRuns.due, due));
  const seen = marker(timer, "seen");
  const last = marker("", "tick");
  const saved = [seen, last].flatMap((where) => db.select().from(timerRuns).where(where).all());
  const before = new Date("2001-02-01T10:00:00Z");
  const after = new Date("2001-02-01T10:05:00Z");
  const start = (date: string) => {
    const started = new Date(date);
    const due = wallTime(started, app.timeZone);
    const { id } = db.insert(timerRuns).values({
      timer, record: 0, due, outcome: "acting", ranAt: started,
    }).returning({ id: timerRuns.id }).get();
    db.insert(timerSteps).values({ runId: id, key: "step:delivery", status: "started", startedAt: started }).run();
    leftActing(timer);
    return { id, started: started.toISOString() };
  };
  const state = (id: number) => db.select().from(timerRuns).where(eq(timerRuns.id, id)).get()?.outcome;
  const runTick = async (now: Date) => {
    db.insert(timerRuns).values({ timer: "", record: 0, due: "tick", outcome: "done", ranAt: now })
      .onConflictDoUpdate({ target: [timerRuns.timer, timerRuns.record, timerRuns.due], set: { ranAt: now } }).run();
    await tick(now);
  };
  const changeRule = () => {
    db.update(timerRuns).set({ outcome: "previous clock rule" }).where(seen).run();
  };
  try {
    changeRule();
    await runTick(before);
    const current = start("2001-02-01T10:01:00Z");
    expect(state(current.id)).toBe("unknown");
    expect(db.select().from(auditLog).where(eq(auditLog.action, "timer stopped at a step")).all())
      .toContainEqual(expect.objectContaining({ details: expect.objectContaining({ ids: [current.id], step: "delivery", started: current.started }) }));
    expect(canContinueTimer(current.id, "delivery", current.started)).toBe(true);
    expect(() => continueTimer(current.id, "anything else", current.started)).toThrow();
    continueTimer(current.id, "delivery", current.started);
    expect(canContinueTimer(current.id, "delivery", current.started)).toBe(false);
    await runTick(after);
    expect(state(current.id)).toBe("done");
    expect(delivery).toHaveBeenCalledTimes(1);

    const obsolete = start("2001-02-01T10:02:00Z");
    changeRule();
    expect(canContinueTimer(obsolete.id, "delivery", obsolete.started)).toBe(false);
    await runTick(after);
    expect(canContinueTimer(obsolete.id, "delivery", obsolete.started)).toBe(false);
    expect(() => continueTimer(obsolete.id, "delivery", obsolete.started)).toThrow("current timer rule");
    await runTick(after);
    expect(state(obsolete.id)).toBe("unknown");
    expect(db.select().from(timerSteps).where(eq(timerSteps.runId, obsolete.id)).get()?.status).toBe("started");
    expect(delivery).toHaveBeenCalledTimes(1);
  } finally {
    db.delete(timerRuns).where(seen).run();
    db.delete(timerRuns).where(last).run();
    if (saved.length) db.insert(timerRuns).values(saved).run();
  }
});
${
  mail
    ? `
test("a failed fourth message retries without queueing the first three again", async () => {
  const run = runOf("-mail");
  const addresses = Array.from({ length: 4 }, (_, i) => \`customer-\${i}@example.invalid\`);
  const viewer = { id: "timer:test", email: "", name: "", role: "", system: true as const };
  const entry = run.due;
  let tried = 0;
  const work = async (_owned: unknown, once: (action: () => Promise<unknown>) => Promise<void>) => {
    await once(async () => {
      const firstTry = ++tried === 1;
      for (const [i, email] of addresses.entries()) {
        db.transaction((tx) => {
          if (i === 3 && firstTry) throw new Error("fourth could not be queued");
          expect(queueMail(tx, viewer, { entry, model: "Customer", record: i, subject: "Reminder", fields: [] }, [{ email }])).toBe(1);
        });
      }
    });
    return "done";
  };
  // Do not deliver anything. The queue is the transaction boundary a timer owns.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await attempt(run, undefined, work);
    expect(db.select().from(outgoingMail).where(eq(outgoingMail.entry, entry)).all()).toHaveLength(3);
    await attempt(run, undefined, work);
    const queued = db.select({ to: outgoingMail.to }).from(outgoingMail).where(eq(outgoingMail.entry, entry)).all();
    expect(queued.map((row) => row.to).sort()).toEqual(addresses);
    expect(read("-mail")?.outcome).toBe("done");
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
  }
});
`
    : ""
}`;
}
