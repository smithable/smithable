// T5503: a save sent again after a lost answer is answered with what the first one made.
import { beforeEach, expect, test, vi } from "vitest";

const header = vi.hoisted(() => ({ id: undefined as string | undefined }));
vi.mock("@tanstack/react-start/server", () => ({ getRequestHeader: () => header.id }));
const path: string = "../templates/src/kit/once.server.ts";
type Viewer = { id: string } | null;
const load = async () =>
  (await import(path)) as {
    once<T>(viewer: Viewer, what: string, values: unknown, make: () => Promise<T>): Promise<T>;
    onceRecord<T extends { id: number }>(
      viewer: Viewer,
      what: string,
      values: unknown,
      create: () => Promise<T>,
      read: (id: number) => Promise<unknown>,
    ): Promise<T>;
  };

const worker = { id: "worker" };
let made = 0;
const make = async () => ++made;
beforeEach(() => {
  vi.resetModules();
  vi.useRealTimers();
  made = 0;
  header.id = "form-1";
});

test("the same submission is made once, at the same moment too", async () => {
  const { once } = await load();
  const send = () => once(worker, "create Day", { hours: 8 }, make);
  expect(await Promise.all([send(), send()])).toEqual([1, 1]);
  expect(await send()).toBe(1);
});

test("another id, person, kind or value is another submission; without an id each one is", async () => {
  const { once } = await load();
  await once(worker, "create Day", { hours: 8 }, make);
  await once({ id: "other" }, "create Day", { hours: 8 }, make);
  await once(null, "create Day", { hours: 8 }, make);
  await once(worker, "create Trip", { hours: 8 }, make);
  await once(worker, "create Day", { hours: 7 }, make);
  header.id = "form-2";
  await once(worker, "create Day", { hours: 8 }, make);
  expect(made).toBe(6);
  header.id = undefined;
  await once(worker, "create Day", { hours: 8 }, make);
  await once(worker, "create Day", { hours: 8 }, make);
  expect(made).toBe(8);
});

test("a refused one may be sent again, and one is forgotten after an hour", async () => {
  vi.useFakeTimers();
  const { once } = await load();
  const refused = () => Promise.reject(new Error("taken:name"));
  await expect(once(worker, "create Day", {}, refused)).rejects.toThrow("taken:name");
  expect(await once(worker, "create Day", {}, make)).toBe(1);
  vi.advanceTimersByTime(59 * 60_000);
  expect(await once(worker, "create Day", {}, make)).toBe(1);
  vi.advanceTimersByTime(2 * 60_000);
  expect(await once(worker, "create Day", {}, make)).toBe(2);
});

test("no more than ten thousand are kept: the oldest goes first", async () => {
  const { once } = await load();
  for (let n = 0; n <= 10_000; n++) await once(worker, "create Day", n, make);
  await once(worker, "create Day", 10_000, make);
  expect(made).toBe(10_001);
  await once(worker, "create Day", 0, make);
  expect(made).toBe(10_002);
});

test("a repeat reads the record again as the viewer may, else says its id alone", async () => {
  const { onceRecord } = await load();
  const create = async () => ({ id: ++made, note: "as made" });
  const read = vi.fn(async (id: number): Promise<unknown> => ({ id, note: "as stored" }));
  const send = () => onceRecord(worker, "create Day", {}, create, read);
  expect(await send()).toEqual({ id: 1, note: "as made" });
  expect(read).not.toHaveBeenCalled();
  expect(await send()).toEqual({ id: 1, note: "as stored" });
  read.mockResolvedValueOnce(null);
  expect(await send()).toEqual({ id: 1 });
  expect(made).toBe(1);
});
