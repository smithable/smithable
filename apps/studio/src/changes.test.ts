import { expect, test } from "vitest";
import { anyway, inTurn, withRecovery } from "./changes";

const later = () => {
  let settle!: () => void;
  const promise = new Promise<void>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
};

test("a change made while another is applied starts when that one has finished", async () => {
  const queue = { current: Promise.resolve() as Promise<unknown> };
  const log: string[] = [];
  const first = later();
  const change = inTurn(queue, async (name: string, wait?: Promise<void>) => {
    log.push(`start ${name}`);
    await wait;
    log.push(`end ${name}`);
    return name;
  });
  const a = change("a", first.promise);
  const b = change("b");
  await Promise.resolve();
  await Promise.resolve();
  expect(log).toEqual(["start a"]);
  first.settle();
  expect(await Promise.all([a, b])).toEqual(["a", "b"]);
  expect(log).toEqual(["start a", "end a", "start b", "end b"]);
});

test("a change that fails is reported to its caller and does not hold up the next", async () => {
  const queue = { current: Promise.resolve() as Promise<unknown> };
  const failing = inTurn(queue, async () => {
    throw new Error("refused");
  });
  const next = inTurn(queue, async (n: number) => n + 1);
  const failed = failing();
  const after = next(1);
  await expect(failed).rejects.toThrow("refused");
  expect(await after).toBe(2);
});

test("tasks wrapped separately with one queue share it", async () => {
  const queue = { current: Promise.resolve() as Promise<unknown> };
  const log: string[] = [];
  const first = later();
  const undo = inTurn(queue, async () => {
    await first.promise;
    log.push("undo");
  });
  const redo = inTurn(queue, async () => {
    log.push("redo");
  });
  const done = Promise.all([undo(), redo()]);
  first.settle();
  await done;
  expect(log).toEqual(["undo", "redo"]);
});

test("what an earlier interrupted change left is said below what this one did", () => {
  const message = { ok: true, text: "Renamed the app." };
  expect(withRecovery(message, "It went back.")).toEqual({
    ok: true,
    text: "Renamed the app.\nIt went back.",
  });
  expect(withRecovery(message)).toBe(message);
});

test("the yes to an update names the update", () => {
  const pending = { name: "update", args: {}, impact: "" };
  expect(anyway({ ...pending, update: "d1" })).toBe("Update anyway");
  expect(anyway(pending)).toBe("Apply anyway");
});
