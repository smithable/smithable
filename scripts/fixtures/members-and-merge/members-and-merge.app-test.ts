// Run in a copy of the generated Support example that also has the kinds of models.yml
// (scripts/test-apps.mjs, the support app).
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { db } from "#/db";
import { bills, desks, folders, lockers, messages, supportCases, user } from "#/db/schema";
import { caller } from "#/kit/testing";
import { runJoin } from "./actions/join.server";
import { removeUser, usesOf } from "./users.server";

const admin = caller("admin");
const agent = () => caller("agent");
beforeEach(() => {
  for (const table of [desks, lockers, bills, messages, supportCases]) db.delete(table).run();
  db.update(folders).set({ parentId: null }).run();
  db.delete(folders).run();
});

const caseOf = (assigneeId: string, status: string) =>
  db
    .insert(supportCases)
    .values({ subject: "S", customerEmail: "c@example.test", status, assigneeId } as never)
    .returning()
    .get().id;
const assignee = (id: number) =>
  db.select().from(supportCases).where(eq(supportCases.id, id)).get()?.assigneeId;
const there = (id: string) => db.select().from(user).where(eq(user.id, id)).get() !== undefined;

test("a member named by open cases alone is removed, and the cases have no assignee", async () => {
  const leaves = agent();
  const id = caseOf(leaves.id, "open");
  expect(usesOf(admin, leaves.id).map((u) => u.required)).toEqual([false]);
  await removeUser(admin, leaves.id);
  expect([there(leaves.id), assignee(id)]).toEqual([false, null]);
});

test.each(["inProgress", "closed"])(
  "a member a case that is %s needs is not removed, and nothing changes",
  async (status) => {
    const leaves = agent();
    const [open, held] = [caseOf(leaves.id, "open"), caseOf(leaves.id, status)];
    expect(usesOf(admin, leaves.id)).toMatchObject([
      { field: "assignee", required: true, count: 2 },
    ]);
    await expect(removeUser(admin, leaves.id)).rejects.toThrow("choose someone to give them to");
    expect([there(leaves.id), assignee(open), assignee(held)]).toEqual([
      true,
      leaves.id,
      leaves.id,
    ]);
  },
);

test("with someone to take over, the cases are theirs and the member is gone", async () => {
  const [leaves, stays] = [agent(), agent()];
  const ids = [caseOf(leaves.id, "open"), caseOf(leaves.id, "closed")];
  await removeUser(admin, leaves.id, stays.id);
  expect([there(leaves.id), ...ids.map(assignee)]).toEqual([false, stays.id, stays.id]);
});

test("someone who already has a desk or a locker cannot take over another, in words", async () => {
  const [leaves, stays] = [agent(), agent()];
  const refused = () =>
    removeUser(admin, leaves.id, stays.id).then(
      () => undefined,
      (error: Error) => error.message,
    );
  for (const p of [leaves, stays])
    db.insert(desks)
      .values({ name: p.name, personId: p.id } as never)
      .run();
  expect(await refused()).toContain(`${stays.name} cannot take over the desks`);
  expect(db.select().from(desks).all()).toHaveLength(2);
  db.delete(desks).run();
  for (const p of [leaves, stays])
    db.insert(lockers)
      .values({ name: p.name, holderId: p.id } as never)
      .run();
  expect(await refused()).toContain(`${stays.name} cannot take over the lockers`);
  expect(db.select().from(lockers).all()).toHaveLength(2);
  expect(there(leaves.id)).toBe(true);
});

test("nor someone who has a record with the same code of their own", async () => {
  const [leaves, stays] = [agent(), agent()];
  for (const p of [leaves, stays])
    db.insert(bills)
      .values({ name: p.name, code: "A1", ownerId: p.id } as never)
      .run();
  await expect(removeUser(admin, leaves.id, stays.id)).rejects.toThrow(
    "cannot take over the bills",
  );
  await removeUser(admin, leaves.id, agent().id);
  expect(db.select().from(bills).all()).toHaveLength(2);
});

const folder = (values: object) =>
  db
    .insert(folders)
    .values({ name: "F", ownerId: admin.id, ...values } as never)
    .returning()
    .get().id;
const all = () =>
  db
    .select()
    .from(folders)
    .all()
    .map(({ id, state, parentId }) => ({ id, state, parentId }));
const keep = { name: "keep", state: "keep" };

test("a merge that would leave the kept folder without the parent its state requires is refused", async () => {
  const parent = folder({ name: "P" });
  const child = folder({ name: "K", state: "linked", parentId: parent });
  const before = all();
  await expect(runJoin(admin, [child, parent], keep)).rejects.toThrow("Parent is required now.");
  expect(all()).toEqual(before);
});

test("the same merge the other way, and one that leaves nothing missing, go through", async () => {
  const parent = folder({ name: "P" });
  const child = folder({ name: "K", state: "linked", parentId: parent });
  await runJoin(admin, [parent, child], keep);
  expect(all()).toEqual([{ id: parent, state: "open", parentId: null }]);
  const open = folder({ name: "O", parentId: parent });
  await runJoin(admin, [open, parent], keep);
  expect(all()).toEqual([{ id: open, state: "open", parentId: null }]);
});

test("who may not delete can still merge: the other stays, emptied of what moved", async () => {
  const parent = folder({ name: "P" });
  const child = folder({ name: "K", state: "linked", parentId: parent });
  await runJoin(agent(), [parent, child], keep);
  expect(all()).toEqual([
    { id: parent, state: "open", parentId: null },
    { id: child, state: "linked", parentId: null },
  ]);
});

test("a value the kept folder lacked before, of another rule, does not stop a merge", async () => {
  const parent = folder({ name: "P" });
  const odd = folder({ name: "O", state: "odd", parentId: parent });
  await runJoin(admin, [odd, parent], keep);
  expect(all()).toEqual([{ id: odd, state: "odd", parentId: null }]);
});
