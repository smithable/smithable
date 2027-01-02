// The outgoing section's schemas (../outgoing.ts): its keys, and the operations' arguments.
import { refTo } from "../../operation.js";
import { FIELD_NAME_PATTERN } from "../names.js";
import { EMPTY } from "./list.js";

export const toArgSchema = {
  type: "string",
  description:
    '"mail" (the default), push or sms, or several separated by commas (mail,push); or the name of a target whose address is a setting.',
};
export const recipientArgSchema = {
  type: "string",
  description:
    'For mail, push and sms: "owner", a role (admin), a field that refers to User (assignee), an email field of the record (email, for mail) or a phone field (phone, for sms), one reference away (customer.email), or a list field and then the owner or an address of each of its records (bookings.owner). An address or number that a visitor types is not sent to when the visitor adds the record. For a list mail: a role that reads every record of the model.',
};

export const named = refTo(
  { ref: "outgoing", label: "Which" },
  { description: "The name, e.g. bookingMade." },
);

export const whenSchema = {
  type: "string",
  description:
    'What happens: "<Model> created", "<Model> changed" or "<Model> deleted", or the name of an action (a custom one too: after it returns), e.g. "Booking created" or "resolve".',
};
export const whereSchema = {
  type: "object",
  propertyNames: { pattern: FIELD_NAME_PATTERN.source },
  additionalProperties: { type: ["string", "boolean", "array"], items: { type: "string" } },
  description:
    "Only for records with these values, e.g. { status: confirmed }; a change counts when the record comes to fit them.",
};

export const fieldsSchema = {
  type: "array",
  items: { type: "string", pattern: FIELD_NAME_PATTERN.source },
  minItems: 1,
  description:
    'For "<Model> changed": only a change of one of these fields counts, e.g. [startsAt].',
};

export const showSchema = {
  anyOf: [
    {
      type: "array",
      items: { type: "string", pattern: FIELD_NAME_PATTERN.source },
      minItems: 1,
    },
    { const: "none" },
  ],
  description:
    "The fields the mail lists under its text and a call's record carries, in this order, e.g. [number, wanted]; none for the text alone. Without it, the fields as the record page shows them.",
};
export const showArgSchema = {
  type: "array",
  items: { type: "string" },
  minItems: 1,
  description: `${showSchema.description} "none" for the text alone.`,
};
export const previousSchema = {
  type: "boolean",
  description:
    'For "<Model> changed": the mail and the call also say what the changed fields were before the change.',
};

/** The arguments a list mail's `list` takes, on addOutgoing and setOutgoingList. */
export const LIST_ARGS = {
  list: refTo(
    { ref: "model", label: "Records" },
    {
      description:
        "A list mail (when names a clock timer): the model whose records the mail's table shows, e.g. Booking; or --query.",
    },
  ),
  query: {
    type: "string",
    description: "A list mail: a query whose records the table shows, instead of a model's.",
  },
  date: {
    type: "string",
    description:
      'A list mail: the date field that puts a record in the list, on the model (dueOn) or one reference away (session.startsAt); the list\'s "when".',
  },
  within: {
    type: "string",
    description:
      'A list mail, with --date: how far the list reaches from the timer\'s time: today, tomorrow, "7 days" or "2 weeks" (7 days unsaid).',
  },
  columns: {
    type: "array",
    items: { type: "string" },
    minItems: 1,
    description:
      "A list mail: the fields the mail's table shows, in this order, e.g. session,attendee,status; each one the record page could show.",
  },
  limit: {
    type: ["integer", "string"],
    description: "A list mail: at most this many records; none for no limit.",
  },
  empty: {
    type: "string",
    enum: [...EMPTY],
    description:
      "A list mail with nothing to show: skip (no mail; unsaid) or send (a mail that says so).",
  },
} as const;

export type ListArgs = {
  list?: string;
  query?: string;
  where?: Record<string, string | boolean | string[]>;
  date?: string;
  within?: string;
  columns?: string[];
  limit?: number | string;
  empty?: string;
};
