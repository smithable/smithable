// What the Payments page calls the record a payment is for, by who looks, on a real database.
import { expect, test, vi } from "vitest";
import { db } from "#/db";
import { halls, payments, requests } from "#/db/schema";
import { listPayments } from "#/generated/payments";
import { caller } from "#/kit/testing";

const now = vi.hoisted(() => ({ viewer: null as unknown }));
vi.mock("#/lib/viewer.server", () => ({ currentViewer: async () => now.viewer }));
// A server function is its handler here.
vi.mock("@tanstack/react-start", async (original) => ({
  ...(await original<object>()),
  createServerFn: () => {
    const made = {
      validator: () => made,
      handler: (run: (args: unknown) => unknown) => (args?: unknown) => run(args ?? {}),
    };
    return made;
  },
}));

const hallId = db.insert(halls).values({ name: "North" }).returning().get().id;
const record = db
  .insert(requests)
  .values({ title: "Lamp", hallId, fee: 500, charged: true, ownerId: caller("guest").id })
  .returning()
  .get().id;
const pay = (id: number) =>
  db
    .insert(payments)
    .values({
      entry: "requestFee",
      record: id,
      amount: 500,
      currency: "EUR",
      status: "paid",
      provider: "fake",
      providerMode: "test",
      description: "Hall fee",
    })
    .run();
pay(record);
// One whose record is gone.
pay(record + 1);

const seen = async (role: string) => {
  now.viewer = caller(role);
  const rows = await listPayments();
  // The sample records have payments of their own.
  return rows
    .filter((p) => p.record >= record)
    .sort((a, b) => a.record - b.record)
    .map(({ title, href, description }) => [title, href, description]);
};
const gone = [undefined, undefined, "Hall fee"];

test("a payment is named by its record, and opens it on a page of the viewer's", async () => {
  for (const role of ["admin", "desk"])
    expect(await seen(role)).toEqual([["Lamp", `/requests/${record}`, "Hall fee"], gone]);
});

test("without a page of them there is no link, and without reading them no title", async () => {
  expect(await seen("auditor")).toEqual([["Lamp", undefined, "Hall fee"], gone]);
  expect(await seen("cashier")).toEqual([gone, gone]);
});

test("a role that refunds nothing is refused", async () => {
  await expect(seen("guest")).rejects.toThrow();
});
