import { eq, inArray } from "drizzle-orm";
import { expect, test } from "vitest";
import { db } from "#/db";
import { bills, extras, lines, orders, parcels, payments } from "#/db/schema";
import { runJoinOrders } from "#/generated/actions/join-orders.server";
import { runReprice } from "#/generated/actions/reprice.server";
import { runSplitOrder, undoSplitOrder } from "#/generated/actions/split-order.server";
import { billData } from "#/generated/bill.server";
import { extraData } from "#/generated/extra.server";
import { lineData } from "#/generated/line.server";
import { orderData } from "#/generated/order.server";
import type { Viewer } from "#/kit/access";
import { caller } from "#/kit/testing";
import { w } from "#/kit/words";

// What a payer may not change once a record is paid, by any way to it, and who may.
const payer = caller("worker");
const admin = caller("admin");
const ownerId = payer.id;

const order = (name = "Order") =>
  db.insert(orders).values({ name, fee: 500, ownerId }).returning().get().id;
const line = (orderId: number, price = 1000) =>
  db.insert(lines).values({ name: "Line", price, orderId, ownerId }).returning().get().id;
const bill = () =>
  db
    .insert(bills)
    .values({ name: "Bill", total: 1000, start: new Date(), ownerId })
    .returning()
    .get().id;
const pay = (entry: string, record: number, status: "paid" | "refunding" | "refunded" = "paid") =>
  db
    .insert(payments)
    .values({
      entry,
      record,
      amount: 1000,
      currency: "EUR",
      status,
      provider: "fake",
      providerMode: "test",
    })
    .returning()
    .get().id;
const paidOrder = () => {
  const id = order("Paid");
  const its = line(id);
  pay("orderPaid", id);
  return { id, its };
};
const LINE = { name: "More", note: null, price: 1, count: 1 };
/** What a change was refused with, or nothing. */
const said = async (run: () => unknown) => {
  try {
    await run();
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
};
const refused = async (run: () => unknown) => expect(await said(run)).toBe(w.paidKept);
const done = async (run: () => unknown) => expect(await said(run)).toBeUndefined();
const total = async (id: number) => (await orderData.get(admin, id))?.total;

test("a paid record's own amount: refused to its payer, by a form and by an action, and done by staff", async () => {
  const id = bill();
  pay("billPaid", id);
  await refused(() => billData.update(payer, id, { total: 1 }));
  await refused(() => runReprice(payer, id));
  await refused(() => billData.remove(payer, id));
  const kept = bill();
  await refused(() => billData.removeMany(payer, [kept, id]));
  expect(await billData.get(admin, kept)).toBeTruthy();
  // The rest of it stays theirs, the amount sent back as it is too.
  await done(() => billData.update(payer, id, { name: "Mine", total: 1000 }));
  const app: Viewer = { id: "app", name: "", email: "", role: "", system: true };
  await done(() => billData.update(app, id, { total: 1100 }));
  await done(() => billData.update(admin, id, { total: 1200 }));
  await done(() => billData.remove(admin, id));
});

test("one whose money is on its way back is held, one paid back in full or never paid is not", async () => {
  const [back, gone, never] = [bill(), bill(), bill()];
  pay("billPaid", back, "refunding");
  pay("billPaid", gone, "refunded");
  await refused(() => billData.update(payer, back, { total: 1 }));
  for (const id of [gone, never]) {
    await done(() => billData.update(payer, id, { total: 1 }));
    await done(() => billData.remove(payer, id));
  }
  // Paid back once and paid again.
  const again = bill();
  pay("billPaid", again, "refunded");
  pay("billPaid", again);
  await refused(() => billData.remove(payer, again));
  // Another entry's payment of a record with the same number is not its.
  const other = bill();
  const elsewhere = pay("orderPaid", other);
  await done(() => billData.remove(payer, other));
  // Not left for an order made later with that number.
  db.delete(payments).where(eq(payments.id, elsewhere)).run();
});

test("the lines a paid amount adds up: added, changed, moved, deleted and put back only by staff", async () => {
  const { id, its } = paidOrder();
  const open = order("Open");
  const loose = line(open);
  const trashed = line(id);
  await done(() => lineData.remove(admin, trashed));
  const before = await total(id);
  await refused(() => orderData.update(payer, id, { fee: 1 }));
  // The same total from other numbers is another purchase.
  await refused(() => orderData.update(payer, id, { fee: 250, seats: 2 }));
  await refused(() =>
    lineData.create(payer, { name: "More", note: null, price: 1, count: 1, orderId: id }),
  );
  await refused(() => lineData.update(payer, its, { price: 1 }));
  await refused(() => lineData.update(payer, its, { count: 2 }));
  // Both ways of a move: out of the paid one, and into it.
  await refused(() => lineData.update(payer, its, { orderId: open }));
  await refused(() => lineData.update(payer, loose, { orderId: id }));
  await refused(() => lineData.remove(payer, its));
  await refused(() => lineData.removeMany(payer, [loose, its]));
  expect(await lineData.get(admin, loose)).toBeTruthy();
  await refused(() => lineData.update(payer, its, { price: 500, count: 2 }));
  await refused(() => lineData.restore(payer, [trashed]));
  await refused(() => orderData.remove(payer, id, true));
  expect(await total(id)).toBe(before);
  // What the amount does not read stays theirs.
  await done(() => lineData.update(payer, its, { note: "By the door", price: 1000 }));
  await done(() => orderData.update(payer, id, { note: "Ring twice" }));
  await done(() => lineData.update(payer, loose, { price: 1 }));
  await done(() =>
    lineData.create(admin, { name: "More", note: null, price: 1, count: 1, orderId: id }),
  );
  await done(() => lineData.update(admin, its, { price: 900 }));
});

test("a paid record is not merged away or split by its payer, nor what it adds up moved", async () => {
  const { id, its } = paidOrder();
  line(id);
  const open = order("Open");
  line(open);
  for (const ids of [
    [open, id],
    [id, open],
  ])
    await refused(() =>
      runJoinOrders(payer, ids, {
        name: ids[0] as number,
        note: ids[0] as number,
        state: ids[0] as number,
        fee: ids[0] as number,
      }),
    );
  // One with nothing to move is kept for itself.
  const alone = order("Alone");
  pay("orderPaid", alone);
  await refused(() =>
    runJoinOrders(payer, [open, alone], { name: open, note: open, state: open, fee: open }),
  );
  await refused(() => runSplitOrder(payer, id, [its]));
  expect(db.select().from(lines).where(eq(lines.orderId, id)).all()).toHaveLength(2);
  // A split whose new record has been paid since is not undone by them.
  const two = order("Two");
  const [first] = [line(two), line(two)];
  const made = await runSplitOrder(payer, two, [first as number]);
  pay("orderPaid", made);
  await refused(() => undoSplitOrder(payer, made));
  await done(() => undoSplitOrder(admin, made));
  // Nor where none of its lines is there to go back.
  const three = order("Three");
  const [gone] = [line(three), line(three)];
  const bare = await runSplitOrder(payer, three, [gone as number]);
  db.update(lines)
    .set({ orderId: open })
    .where(eq(lines.id, gone as number))
    .run();
  pay("orderPaid", bare);
  await refused(() => undoSplitOrder(payer, bare));
});

test("a line that two records add up is held by the paid one alone, for what that one reads", async () => {
  const parcel = db.insert(parcels).values({ name: "Parcel", ownerId }).returning().get().id;
  const { its } = paidOrder();
  const open = line(order("Open"));
  for (const id of [its, open])
    db.update(lines).set({ parcelId: parcel, freight: 100 }).where(eq(lines.id, id)).run();
  await refused(() => lineData.update(payer, its, { price: 1 }));
  await done(() => lineData.update(payer, its, { freight: 200 }));
  pay("parcelPaid", parcel);
  await refused(() => lineData.update(payer, open, { freight: 300 }));
  await done(() => lineData.update(payer, open, { price: 1 }));
});

test("what a line itself adds up is held with it, and not once the line had gone before the payment", async () => {
  const id = order("Nested");
  const [its, went] = [line(id), line(id)];
  const extra = (lineId: number) =>
    db.insert(extras).values({ name: "Extra", price: 100, lineId, ownerId }).returning().get().id;
  const [on, off] = [extra(its), extra(went)];
  await done(() => lineData.remove(payer, went, true));
  pay("orderPaid", id);
  const before = await total(id);
  await refused(() => extraData.update(payer, on, { price: 1 }));
  await refused(() => extraData.remove(payer, on));
  await refused(() => lineData.restore(payer, [went]));
  await done(() => lineData.erase(payer, [went]));
  expect(db.select().from(extras).where(eq(extras.id, off)).get()).toBeUndefined();
  expect(await total(id)).toBe(before);
  // Gone with the paid order, it comes back with it, so it stays.
  await done(() => orderData.remove(admin, id, true));
  await refused(() => extraData.erase(payer, [on]));
});

test("whether another person's record is paid is not told by a refusal", async () => {
  const [open, paid] = [order("Theirs"), order("Theirs")];
  db.update(orders)
    .set({ ownerId: admin.id })
    .where(inArray(orders.id, [open, paid]))
    .run();
  pay("orderPaid", paid);
  const mine = line(order("Mine"));
  const into = (orderId: number) => said(() => lineData.update(payer, mine, { orderId }));
  const added = (orderId: number) => said(() => lineData.create(payer, { ...LINE, orderId }));
  expect(await into(paid)).toBeDefined();
  expect(await into(paid)).toBe(await into(open));
  expect(await added(paid)).toBeDefined();
  expect(await added(paid)).toBe(await added(open));
  // A line of their own in it is kept, in the words for whatever they may not change.
  const [its, gone] = [line(paid), line(paid)];
  await done(() => lineData.remove(admin, gone));
  for (const run of [
    () => lineData.update(payer, its, { price: 1 }),
    () => lineData.update(payer, its, { orderId: order("Mine") }),
    () => lineData.remove(payer, its),
    () => lineData.removeMany(payer, [its]),
    () => lineData.restore(payer, [gone]),
  ])
    expect(await said(run)).toBe(w.notAllowed);
  await done(() => lineData.update(payer, its, { note: "Mine" }));
  // Beside one of a paid order they may read, the other's is not told either.
  for (const theirs of [open, paid]) {
    const { id, its: known } = paidOrder();
    const other = line(theirs);
    await refused(() => lineData.removeMany(payer, [other, known]));
    await refused(() => lineData.removeMany(payer, [known, other]));
    const trashed = [line(id), line(theirs)];
    await done(() => lineData.removeMany(admin, trashed));
    await refused(() => lineData.restore(payer, trashed));
    await refused(() => lineData.restore(payer, [...trashed].reverse()));
  }
});

test("what a paid record in the trash adds up stays as it was paid", async () => {
  const { id, its } = paidOrder();
  await done(() => orderData.remove(admin, id, true));
  await refused(() => lineData.erase(payer, [its]));
  // A line still there while its order is not.
  db.update(lines).set({ deletedAt: null, deletedWith: null }).where(eq(lines.id, its)).run();
  await refused(() => lineData.update(payer, its, { price: 1 }));
  await refused(() => lineData.remove(payer, its));
  await done(() => lineData.update(admin, its, { price: 1 }));
});

test("what comes back with a record does not come back into another that is paid", async () => {
  const parcel = db.insert(parcels).values({ name: "Parcel", ownerId }).returning().get().id;
  const id = order("Open");
  const its = line(id);
  db.update(lines).set({ parcelId: parcel, freight: 100 }).where(eq(lines.id, its)).run();
  await done(() => orderData.remove(payer, id, true));
  pay("parcelPaid", parcel);
  await refused(() => orderData.restore(payer, [id]));
  await done(() => orderData.restore(admin, [id]));
  // Gone for good it changes nothing there: the parcel adds up none of it.
  await done(() => orderData.remove(admin, id, true));
  await done(() => orderData.erase(payer, [id]));
});

test("another person's line that comes back with a record does not tell whether theirs is paid", async () => {
  const back = (whose: string, parcelOf: string, isPaid: boolean) => {
    const parcel = db
      .insert(parcels)
      .values({ name: "Parcel", ownerId: parcelOf })
      .returning()
      .get().id;
    const id = order("Mine");
    const its = line(id);
    db.update(lines)
      .set({ parcelId: parcel, freight: 100, ownerId: whose })
      .where(eq(lines.id, its))
      .run();
    orderData.remove(admin, id, true);
    if (isPaid) pay("parcelPaid", parcel);
    return id;
  };
  const trashed = (id: number) =>
    !!db.select().from(orders).where(eq(orders.id, id)).get()?.deletedAt &&
    db
      .select()
      .from(lines)
      .where(eq(lines.orderId, id))
      .all()
      .every((row) => row.deletedAt);
  for (const isPaid of [true, false]) {
    const id = back(admin.id, admin.id, isPaid);
    expect(await said(() => orderData.restore(payer, [id]))).toBe(w.notAllowed);
    expect(trashed(id)).toBe(true);
    // Beside a paid parcel they may read, in either order.
    const known = back(ownerId, ownerId, true);
    await refused(() => orderData.restore(payer, [id, known]));
    await refused(() => orderData.restore(payer, [known, id]));
    expect(trashed(id) && trashed(known)).toBe(true);
    await done(() => orderData.restore(admin, [id]));
    expect(trashed(id)).toBe(false);
  }
  // One they may read is as before, and so is a line of their own, whose own change tells as much.
  await refused(() => orderData.restore(payer, [back(admin.id, ownerId, true)]));
  await done(() => orderData.restore(payer, [back(admin.id, ownerId, false)]));
  await done(() => orderData.restore(payer, [back(ownerId, admin.id, false)]));
});

// Every way back from the trash, each into the list of a paid record and of one that is not, which the
// payer may read or not, of a line that is theirs or another person's. All go through `restore`.
const inParcel = (whose: string, parcel: number, orderId = order("Mine")) => {
  const id = line(orderId);
  db.update(lines)
    .set({ parcelId: parcel, freight: 100, ownerId: whose })
    .where(eq(lines.id, id))
    .run();
  return id;
};
const WAYS: Record<string, (whose: string, parcel: number) => Promise<() => unknown>> = {
  one: async (whose, parcel) => {
    const id = inParcel(whose, parcel);
    await done(() => lineData.remove(admin, id));
    return () => lineData.restore(payer, [id]);
  },
  many: async (whose, parcel) => {
    const both = [line(order("Mine")), inParcel(whose, parcel)];
    await done(() => lineData.removeMany(admin, both));
    return () => lineData.restore(payer, both);
  },
  nested: async (whose, parcel) => {
    // An extra of a line whose cost an order adds up: here the order is what is paid for.
    const id = line(parcel);
    const extra = db
      .insert(extras)
      .values({ name: "Extra", price: 5, lineId: id, ownerId: whose })
      .returning()
      .get().id;
    await done(() => extraData.remove(admin, extra));
    return () => extraData.restore(payer, [extra]);
  },
  "with its record": async (whose, parcel) => {
    const id = order("Mine");
    inParcel(whose, parcel, id);
    await done(() => orderData.remove(admin, id, true));
    return () => orderData.restore(payer, [id]);
  },
  "with one of several": async (whose, parcel) => {
    const [id, other] = [order("Mine"), order("Mine")];
    inParcel(whose, parcel, id);
    line(other);
    for (const each of [id, other]) await done(() => orderData.remove(admin, each, true));
    return () => orderData.restore(payer, [other, id]);
  },
  "a merge undone": async (whose, kept) => {
    const other = order("Order");
    db.update(lines)
      .set({ ownerId: whose })
      .where(eq(lines.id, line(other)))
      .run();
    await runJoinOrders(admin, [kept, other]);
    return () => orderData.restore(payer, [other]);
  },
};
test.each(Object.keys(WAYS))(
  "back from the trash, %s: paid or not is told only by what the payer may read",
  async (way) => {
    const byOrder = way === "nested" || way === "a merge undone";
    // Another person's record is not the payer's to restore, and an undone merge leaves it: it stays, paid or not.
    const leaves = ["one", "many", "nested", "a merge undone"].includes(way);
    for (const readable of [true, false])
      for (const whose of [ownerId, admin.id]) {
        const answers: unknown[] = [];
        for (const isPaid of [true, false]) {
          const into = byOrder
            ? order("Order")
            : db.insert(parcels).values({ name: "Parcel", ownerId }).returning().get().id;
          const run = await (WAYS[way] as (typeof WAYS)[string])(whose, into);
          const table = byOrder ? orders : parcels;
          if (!readable)
            db.update(table).set({ ownerId: admin.id }).where(eq(table.id, into)).run();
          if (isPaid) pay(byOrder ? "orderPaid" : "parcelPaid", into);
          const now = () => [db.select().from(lines).all(), db.select().from(extras).all()];
          const [before, answer] = [now(), await said(run)];
          // Refused as a whole: nothing has come back or moved.
          if (answer !== undefined) expect(now()).toEqual(before);
          // Done, but not with what the payer may not restore or move.
          else if (whose !== ownerId && leaves) {
            const theirs = (all: { ownerId: string | null }[][]) =>
              all.flat().filter((row) => row.ownerId === whose);
            expect(theirs(before)).not.toEqual([]);
            expect(theirs(now())).toEqual(theirs(before));
          }
          answers.push(answer);
        }
        const expected =
          whose !== ownerId && leaves
            ? [undefined, undefined]
            : readable
              ? [w.paidKept, undefined]
              : whose === ownerId
                ? [w.notAllowed, undefined]
                : [w.notAllowed, w.notAllowed];
        expect([readable, whose === ownerId, ...answers]).toEqual([
          readable,
          whose === ownerId,
          ...expected,
        ]);
      }
  },
);

test("a merge undone leaves a line the payer may not change with the paid record", async () => {
  const [kept, other] = [order("Same"), order("Same")];
  const theirs = line(other);
  db.update(lines).set({ ownerId: admin.id }).where(eq(lines.id, theirs)).run();
  await runJoinOrders(admin, [kept, other]);
  pay("orderPaid", kept);
  await done(() => orderData.restore(payer, [other]));
  expect(db.select().from(lines).where(eq(lines.id, theirs)).get()?.orderId).toBe(kept);
});

test("a merge is not undone by the payer once the kept record is paid, but by staff", async () => {
  const [kept, other] = [order("Same"), order("Same")];
  line(kept);
  const moved = line(other);
  await runJoinOrders(payer, [kept, other]);
  pay("orderPaid", kept);
  await refused(() => orderData.restore(payer, [other]));
  expect(db.select().from(lines).where(eq(lines.id, moved)).get()?.orderId).toBe(kept);
  await done(() => orderData.restore(admin, [other]));
  expect(db.select().from(lines).where(eq(lines.id, moved)).get()?.orderId).toBe(other);
});

test("a paid record merged away comes back without a line that went to the trash since, which then stays its own", async () => {
  const [kept, paid] = [order("Same"), order("Same")];
  const its = line(paid);
  pay("orderPaid", paid);
  await runJoinOrders(admin, [kept, paid]);
  await done(() => orderData.remove(admin, kept, true));
  // The line is in the trash with the kept one, so it adds nothing to the paid one's amount yet.
  await done(() => orderData.restore(payer, [paid]));
  const row = () => db.select().from(lines).where(eq(lines.id, its)).get();
  expect(row()).toMatchObject({ orderId: paid, deletedAt: expect.any(Date) });
  // It would with the kept one's restore.
  await refused(() => orderData.restore(payer, [kept]));
  expect(row()?.deletedAt).toBeTruthy();
  await done(() => orderData.restore(admin, [kept]));
  expect(row()).toMatchObject({ orderId: paid, deletedAt: null });
});

test("a merge undone holds the values the paid record was given, and leaves out a line gone before", async () => {
  // Nothing to move: only the fee the kept one took.
  const [kept, other] = [order("Same"), order("Same")];
  db.update(orders).set({ fee: 700 }).where(eq(orders.id, other)).run();
  await runJoinOrders(payer, [kept, other], { fee: other });
  expect(await total(kept)).toBe(700);
  pay("orderPaid", kept);
  await refused(() => orderData.restore(payer, [other]));
  expect(await total(kept)).toBe(700);
  await done(() => orderData.restore(admin, [other]));
  expect(await total(kept)).toBe(500);
  // A line in the trash when the kept one was paid is no part of its amount.
  const [into, away] = [order("Same"), order("Same")];
  const moved = line(away);
  await runJoinOrders(payer, [into, away]);
  await done(() => lineData.remove(payer, moved));
  pay("orderPaid", into);
  await done(() => orderData.restore(payer, [away]));
  expect(db.select().from(lines).where(eq(lines.id, moved)).get()?.orderId).toBe(away);
});

test("merges undone together do not tell whether another person's record is paid", async () => {
  const merged = async (hidden: boolean, isPaid: boolean) => {
    const [kept, other] = [order("Same"), order("Same")];
    line(other);
    await runJoinOrders(payer, [kept, other]);
    if (hidden) db.update(orders).set({ ownerId: admin.id }).where(eq(orders.id, kept)).run();
    if (isPaid) pay("orderPaid", kept);
    return other;
  };
  for (const theirs of [false, true]) {
    const both = [await merged(true, theirs), await merged(false, true)];
    await refused(() => orderData.restore(payer, both));
    await refused(() => orderData.restore(payer, [...both].reverse()));
    // Refused as a whole: nothing of it has come back.
    const trashed = db.select().from(orders).where(inArray(orders.id, both)).all();
    expect(trashed.every((row) => row.deletedAt)).toBe(true);
  }
  expect(await said(async () => orderData.restore(payer, [await merged(true, true)]))).toBe(
    w.notAllowed,
  );
});

test("a paid record in the trash is not removed for good by its payer, and may come back", async () => {
  const { id } = paidOrder();
  await done(() => orderData.remove(admin, id, true));
  expect(await said(() => orderData.erase(payer, [id]))).toBe(w.paidKept);
  await done(() => orderData.restore(payer, [id]));
  await done(() => orderData.remove(admin, id, true));
  // One with no lines, which would refuse for it.
  const bare = order("Bare");
  pay("orderPaid", bare);
  await done(() => orderData.remove(admin, bare));
  await refused(() => orderData.erase(payer, [bare]));
  // The daily emptying is the app's own.
  await done(() => orderData.erase(null, [bare], true));
  expect(db.select().from(orders).where(eq(orders.id, bare)).get()).toBeUndefined();
  await done(() => orderData.erase(null, [id], true));
});
