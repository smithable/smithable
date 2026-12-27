import { HEADER } from "./shared.js";

export function timerStepsTestModule(timer: string, mail: boolean): string {
  return `${HEADER}import { and, eq } from "drizzle-orm";
import { expect, test${mail ? ", vi" : ""} } from "vitest";
import { db } from "#/db";
import { auditLog, timerRuns, _timerSteps as timerSteps${mail ? ", outgoingMail" : ""} } from "#/db/schema";
import { step } from "#/kit/timer-work.server";
import { attempt, canContinueTimer, continueTimer, leftActing } from "./timers.server";
${mail ? 'import { queueMail } from "#/kit/outgoing.server";\n' : ""}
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

test("an interrupted step needs an explicit continuation for the current stop", async () => {
  const run = runOf("-interrupted");
  const started = new Date(Date.now() - 3_600_000);
  const { id } = db.insert(timerRuns).values({ ...run, outcome: "acting", ranAt: started }).returning({ id: timerRuns.id }).get();
  db.insert(timerSteps).values({ runId: id, key: "step:delivery", status: "started", startedAt: started }).run();
  leftActing(timer);
  let calls = 0;
  const work = async (_owned: unknown, once: (action: () => Promise<unknown>) => Promise<void>) => {
    await once(() => step("delivery", () => { calls++; }));
    return "done";
  };
  await attempt(run, undefined, work);
  expect(read("-interrupted")?.outcome).toBe("unknown");
  expect(calls).toBe(0);
  expect(db.select().from(auditLog).where(eq(auditLog.action, "timer stopped at a step")).all())
    .toContainEqual(expect.objectContaining({ details: expect.objectContaining({ ids: [id], step: "delivery", started: started.toISOString() }) }));
  expect(canContinueTimer(id, "delivery", started.toISOString())).toBe(true);
  expect(() => continueTimer(id, "anything else", started.toISOString())).toThrow();
  continueTimer(id, "delivery", started.toISOString());
  expect(canContinueTimer(id, "delivery", started.toISOString())).toBe(false);
  await attempt(run, undefined, work);
  expect(calls).toBe(1);
  expect(read("-interrupted")?.outcome).toBe("done");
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
