import type { ModelIR, OutgoingIR, SpecIR } from "@smithable/core";
import { expect, test } from "vitest";
import {
  appSubject,
  defaultWords,
  labelsOf,
  resetChanges,
  resetWords,
  saveSteps,
  startWords,
} from "./OutgoingTemplate";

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
    subject: "",
    text: "Guest: {guest}\nDate: {date}\nNotes: {notes}",
  });
  // A show setting saved before keeps its fields; after "none", Reset gives them all back.
  expect(defaultWords(entry({ show: ["date", "guest"] }), model).text).toBe(
    "Date: {date}\nGuest: {guest}",
  );
  expect(defaultWords(entry({ show: "none" }), model).text).toBe(
    "Guest: {guest}\nDate: {date}\nNotes: {notes}",
  );
  // A custom action's or a list mail's template has no record: no text, and the app's subject.
  expect(defaultWords(entry({ name: "weekly_note" }), undefined)).toEqual({
    subject: "",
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

test("Reset gives every field back, and is open while a field is missing (T2367)", () => {
  const partial = entry({ show: ["guest"] });
  const shown = { subject: "", text: defaultWords(partial, model).text };
  expect(shown.text).toBe("Guest: {guest}");
  const all = resetWords(partial, model);
  expect(all.text).toBe("Guest: {guest}\nDate: {date}\nNotes: {notes}");
  expect(resetChanges(shown, all)).toBe(true);
  expect(resetChanges(all, all)).toBe(false);
  // A list mail on a model: no record placeholder, and the app's subject.
  expect(
    defaultWords(
      entry({ name: "daily_bookings", list: { columns: ["guest"] } } as Partial<OutgoingIR>),
      model,
    ),
  ).toEqual({ subject: "", text: "" });
});

test("Reset on a list mail leaves its settings alone; on a record it turns the list off on Save (T2367)", () => {
  const listMail = entry({
    name: "daily_bookings",
    list: { columns: ["guest"] },
  } as Partial<OutgoingIR>);
  const words = resetWords(listMail, model);
  expect(
    saveSteps({
      entry: "daily_bookings",
      texts: { subject: words.subject },
      dropList: words.text !== "",
      show: undefined,
    }),
  ).toEqual([["setTexts", { texts: { "outgoing.daily_bookings.subject": "" } }]]);
  const record = resetWords(entry({ show: ["guest"] }), model);
  expect(record.text !== "").toBe(true);
});

test("a record template opens with the generated text where it has none, never a subject (T2367)", () => {
  expect(startWords({}, entry(), model)).toEqual({
    text: "Guest: {guest}\nDate: {date}\nNotes: {notes}",
  });
  expect(resetChanges(startWords({}, entry(), model), resetWords(entry(), model))).toBe(false);
  expect(startWords({ subject: "Hi", text: "Own" }, entry(), model)).toEqual({
    subject: "Hi",
    text: "Own",
  });
  expect(startWords({}, entry({ show: "none" }), model)).toEqual({});
});

test("the subject hint follows the app's rule: a mail thread's title, else the label (T2367)", () => {
  const labels = labelsOf({
    models: { Booking: { label: "Reservation", fields: { guest: { label: "Guest name" } } } },
  });
  const plain = { incoming: [] } as unknown as SpecIR;
  expect(appSubject(entry(), model, plain, labels)).toEqual({
    subject: "Reservation: {title}",
    thread: false,
  });
  expect(defaultWords(entry(), model, labels).text).toBe(
    "Guest name: {guest}\nDate: {date}\nNotes: {notes}",
  );
  // A model a mail thread's replies are made in: the thread's title, and Reset saves no subject.
  const threaded = {
    incoming: [
      {
        name: "support",
        create: "Ticket",
        reply: { create: "Booking", ref: "ticket", mail: { body: "body" } },
      },
    ],
  } as unknown as SpecIR;
  expect(appSubject(entry(), model, threaded)).toEqual({
    subject: "The ticket's title",
    thread: true,
  });
  expect(resetWords(entry(), model).subject).toBe("");
});

test("the subject hint for a custom action's mail is the action's label, else its name (T2383)", () => {
  const custom = entry({ name: "summary_mail", when: { custom: "sendSummary" } });
  const ir = { incoming: [] } as unknown as SpecIR;
  const labels = labelsOf({ actions: { sendSummary: { label: "Send the week's summary" } } });
  expect(appSubject(custom, undefined, ir, labels)).toEqual({
    subject: "Send the week's summary",
    thread: false,
  });
  expect(appSubject(custom, undefined, ir).subject).toBe("Send summary");
});

test("an order's template starts with what was ordered, and Reset gives it back (T7337)", () => {
  const order = {
    name: "Order",
    fields: [
      { name: "guest", type: { kind: "scalar", name: "string" } },
      { name: "lines", type: { kind: "relation", model: "OrderLine", many: true } },
    ],
  } as unknown as ModelIR;
  const placed = entry({ when: { model: "Order", event: "created" } });
  expect(startWords({}, placed, order, undefined, "lines").text).toBe(
    "Guest: {guest}\nLines: {lines}",
  );
  expect(
    resetWords(entry({ ...placed, show: ["guest"] }), order, undefined, "lines").text,
  ).toContain("{lines}");
  expect(defaultWords(placed, order).text).toBe("Guest: {guest}");
});
