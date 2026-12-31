// Where a record opens for each who is told or shown of it, on a real database.
import { and, eq } from "drizzle-orm";
import { beforeAll, expect, test, vi } from "vitest";
import { db } from "#/db";
import { fileReviews, halls, outgoingMail, outgoingPush } from "#/db/schema";
import { listMail } from "#/generated/outgoing.server";
import { pageFor } from "#/generated/pages";
import { requestData } from "#/generated/request.server";
import { reviewList } from "#/generated/review.server";
import { caller } from "#/kit/testing";

beforeAll(() => {
  vi.stubEnv("BETTER_AUTH_URL", "https://hall.example.test");
});
const guest = caller("guest");
const desk = caller("desk");
const auditor = caller("auditor");
const hallId = db.insert(halls).values({ name: "North" }).returning().get().id;

/** Each address in what one entry mailed to someone. */
const linked = (entry: string, to: string) =>
  db
    .select()
    .from(outgoingMail)
    .where(and(eq(outgoingMail.entry, entry), eq(outgoingMail.to, to)))
    .all()
    .map((mail) => [...new Set(mail.text.match(/https:\/\/hall\.example\.test\S*/g))]);
const at = (path: string) => [`https://hall.example.test${path}`];

test("a page's links go to the page the viewer may open, or the one they come from", () => {
  expect(pageFor("Request", desk)).toBe("/requests/");
  expect(pageFor("Request", guest)).toBe("/my-requests/");
  expect(pageFor("Request", guest, "requests")).toBe("/my-requests/");
  expect(pageFor("Request", caller("admin"), "myRequests")).toBe("/my-requests/");
  expect(pageFor("Request", auditor)).toBeUndefined();
  expect(pageFor("Request", null)).toBeUndefined();
});

test("each is mailed the link to a page of theirs", async () => {
  const make = (title: string, email: string) =>
    requestData.create(guest, { title, hallId, dueOn: null, email });
  const first = await make("Lamp", "new@example.test");
  // The role's page, and an address nobody signs in with yet: the page a newcomer gets.
  expect(linked("newRequest", desk.email)).toEqual([at(`/requests/${first.id}`)]);
  expect(linked("receipt", "new@example.test")).toEqual([at(`/my-requests/${first.id}`)]);
  // An address that is a user's has the user's role, whatever its letters.
  const second = await make("Door", desk.email.toUpperCase());
  expect(linked("receipt", desk.email.toUpperCase())).toEqual([at(`/requests/${second.id}`)]);
  // One who opens no page of them is told without a link.
  await make("Key", auditor.email);
  expect(linked("receipt", auditor.email)).toEqual([[]]);
});

test("the owner is mailed and pushed their own page", async () => {
  const made = await requestData.create(guest, { title: "Chair", hallId, dueOn: null });
  await requestData.update(desk, made.id, { title: "Two chairs" });
  expect(linked("changed", guest.email)).toEqual([at(`/my-requests/${made.id}`)]);
  const pushed = db.select().from(outgoingPush).where(eq(outgoingPush.recordId, made.id)).all();
  expect(pushed.map((p) => p.link)).toEqual([`/my-requests/${made.id}`]);
});

test("a list mail links its rows for the role it goes to, or not at all", async () => {
  const made = await requestData.create(guest, { title: "Stairs", hallId, dueOn: null });
  const rows = [{ ...made }];
  db.transaction((tx) => {
    listMail(tx, "deskList", rows, "2026-12-31");
    listMail(tx, "auditList", rows, "2026-12-31");
  });
  expect(linked("deskList", desk.email)).toEqual([at(`/requests/${made.id}`)]);
  expect(linked("auditList", auditor.email)).toEqual([[]]);
});

test("the review page links a waiting file's record for the reviewer who asks", async () => {
  const made = await requestData.create(guest, { title: "Window", hallId, dueOn: null });
  db.insert(fileReviews)
    .values({
      model: "Request",
      recordId: made.id,
      field: "photo",
      file: "a.jpg",
      state: "pending",
    })
    .run();
  const seen = (viewer: typeof desk) =>
    reviewList(viewer, ["Request"]).waiting.map((item) => [item.title, item.href]);
  expect(seen(desk)).toEqual([["Window", `/requests/${made.id}`]]);
  expect(seen(auditor)).toEqual([["Window", undefined]]);
});
