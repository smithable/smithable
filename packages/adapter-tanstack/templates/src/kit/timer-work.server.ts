import { AsyncLocalStorage } from "node:async_hooks";

type Message = [
  kind: "mail" | "sms" | "call",
  to: string,
  model: string | null,
  record: number | null,
];

export interface TimerWork {
  step<T>(name: string, run: () => T | Promise<T>): Promise<T>;
  message(message: Message, enqueue: () => void): boolean;
}

const work = new AsyncLocalStorage<TimerWork>();

export function withTimerWork<T>(timer: TimerWork, run: () => T): T {
  return work.run(timer, run);
}

/** Keep a completed block's result across retries of the same timer run. */
export async function step<T>(name: string, run: () => T | Promise<T>): Promise<T> {
  const timer = work.getStore();
  return timer ? timer.step(name, run) : run();
}

/** In a timer, keep the queue entry and its receipt in the same transaction. */
export function timerMessage(message: Message, enqueue: () => void): boolean {
  const timer = work.getStore();
  if (timer) return timer.message(message, enqueue);
  enqueue();
  return true;
}
