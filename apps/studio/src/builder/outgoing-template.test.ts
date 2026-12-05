import type { ModelIR, OutgoingIR } from "@smithable/core";
import { expect, test } from "vitest";
import { defaultWords, saveSteps } from "./OutgoingTemplate";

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
  // A show setting saved before keeps its fields; after "none", Reset gives them all back.
  expect(defaultWords(entry({ show: ["date", "guest"] }), model).text).toBe(
    "Date: {date}\nGuest: {guest}",
  );
  expect(defaultWords(entry({ show: "none" }), model).text).toBe(
    "Guest: {guest}\nDate: {date}\nNotes: {notes}",
  );
  // A custom action's or a list mail's template has no record: its name as subject, no text.
  expect(defaultWords(entry({ name: "weekly_note" }), undefined)).toEqual({
    subject: "Weekly note",
    text: "",
  });
});

test("Save turns the list off once the text carries the details, and again on a retry (T2367)", () => {
  // First save from the generated text: the text, then the list off.
  expect(
    saveSteps({
      entry: "reminder",
      texts: { text: "Guest: {guest}" },
      dropList: true,
      show: undefined,
    }),
  ).toEqual([
    ["setTexts", { texts: { "outgoing.reminder.text": "Guest: {guest}" } }],
    ["setOutgoingBody", { outgoing: "reminder", show: ["none"] }],
  ]);
  // The list's step failed after the text was saved: the retry has no text left to save, but
  // still turns the list off.
  expect(saveSteps({ entry: "reminder", texts: {}, dropList: true, show: ["guest"] })).toEqual([
    ["setOutgoingBody", { outgoing: "reminder", show: ["none"] }],
  ]);
  // An edit to a template that keeps its show setting leaves the setting alone.
  expect(
    saveSteps({
      entry: "reminder",
      texts: { subject: "Hi" },
      dropList: false,
      show: ["guest"],
      previous: true,
    }),
  ).toEqual([
    ["setTexts", { texts: { "outgoing.reminder.subject": "Hi" } }],
    ["setOutgoingBody", { outgoing: "reminder", previous: true }],
  ]);
});
