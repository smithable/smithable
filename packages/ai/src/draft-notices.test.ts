import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { missingNotices } from "./draft-notices.js";

test("a starter's own mail, added again, is not missing; on another trigger or channel it is", () => {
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
pages:
  bookings:
    crud: Booking
outgoing:
  bookingMade:
    when: Booking created
    to: mail
    recipient: email
`,
  });
  expect(ir?.outgoing).toHaveLength(1);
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
  expect(missing({ when: "Booking created", recipient: "owner" })).toEqual([]);
  expect(missing({ when: "Booking changed", recipient: "email" })).toHaveLength(1);
  expect(missing({ when: "Booking created", to: "mail,push", recipient: "owner" })).toHaveLength(1);
});
