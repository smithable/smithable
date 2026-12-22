import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { missingNotices } from "./draft-notices.js";

test("a starter's own mail, added again, is not missing; to someone else, on another trigger or channel it is", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app:
  name: Lessons
models:
  Booking:
    fields:
      title: string!
      email: email!
      paid: bool
pages:
  bookings:
    crud: Booking
outgoing:
  bookingMade:
    when: Booking created
    to: mail
    recipient: email
  bookingPaid:
    when: Booking changed
    where: { paid: true }
    to: mail
    recipient: email
`,
  });
  expect(ir?.outgoing).toHaveLength(2);
  const missing = (args: object) =>
    missingNotices(
      [],
      [],
      0,
      [
        {
          step: { op: "addOutgoing", args: { outgoing: "bookingMade", ...args } },
          message: '"bookingMade" exists already under outgoing.',
        },
      ],
      ir,
    );
  expect(missing({ when: "Booking created", recipient: "email" })).toEqual([]);
  expect(missing({ when: "Booking created", recipient: "admin" })).toHaveLength(1);
  expect(missing({ when: "Booking created", recipient: "owner" })).toHaveLength(1);
  expect(missing({ when: "Booking created" })).toHaveLength(1);
  const paid = { outgoing: "bookingPaid", when: "Booking changed", recipient: "email" };
  expect(missing({ ...paid, where: { paid: true } })).toEqual([]);
  expect(missing(paid)).toHaveLength(1);
  expect(missing({ ...paid, where: { paid: true }, fields: ["title"] })).toHaveLength(1);
  expect(missing({ when: "Booking changed", recipient: "email" })).toHaveLength(1);
  expect(missing({ when: "Booking created", to: "mail,push", recipient: "email" })).toHaveLength(1);
});
