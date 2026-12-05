import type { ModelIR, OutgoingIR } from "@smithable/core";
import { expect, test } from "vitest";
import { defaultWords } from "./OutgoingTemplate";

const model = {
  name: "Booking",
  fields: [
    { name: "guest", type: { kind: "text" } },
    { name: "date", type: { kind: "date" } },
    { name: "notes", type: { kind: "text" } },
  ],
} as unknown as ModelIR;
const entry = (more: Partial<OutgoingIR> = {}) =>
  ({ name: "reminder", when: { model: "Booking", event: "created" }, ...more }) as OutgoingIR;

test("a template starts from a text with the record's details as placeholders (T2367)", () => {
  expect(defaultWords(entry(), model)).toEqual({
    subject: "Booking: {title}",
    text: "Guest: {guest}\nDate: {date}\nNotes: {notes}",
  });
  // A show setting saved before keeps its fields; "none" keeps the text alone.
  expect(defaultWords(entry({ show: ["date", "guest"] }), model).text).toBe(
    "Date: {date}\nGuest: {guest}",
  );
  expect(defaultWords(entry({ show: "none" }), model).text).toBe("");
  // A custom action's template has no record: its name as subject, no text.
  expect(defaultWords(entry({ name: "weekly_note" }), undefined)).toEqual({
    subject: "Weekly note",
    text: "",
  });
});
