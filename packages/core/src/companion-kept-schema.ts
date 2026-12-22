import { DAY, FINGERPRINT, KEPT_ABOUT, KEPT_ANSWERS, SAYS_MAX } from "./kept-rules.js";
import type { JsonSchema } from "./section.js";
import { FIELD_NAME_PATTERN } from "./sections/names.js";

/** smithable.kept.yml (docs/design/keep-checking.md §3); the operations write it. */
export const KEPT_SCHEMA: JsonSchema = {
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: "https://docs.smithable.ai/schema/smithable-kept-0.1.json",
  title: "smithable.kept.yml",
  description:
    "The rules the owner asked to keep checked, in their own words, with their answer for each moment. What the owner expects, whatever the app does.",
  type: "object",
  required: ["smithableKept"],
  additionalProperties: false,
  properties: {
    smithableKept: { enum: [0.1], description: "The file format version." },
    rules: {
      type: "object",
      description: "Each kept rule, by its name.",
      propertyNames: { pattern: FIELD_NAME_PATTERN.source },
      additionalProperties: {
        type: "object",
        required: ["says", "about", "as", "examples"],
        additionalProperties: false,
        properties: {
          says: {
            type: "string",
            minLength: 1,
            maxLength: SAYS_MAX,
            description: "The rule in the owner's words, one sentence. Shown, never read.",
          },
          about: {
            type: "string",
            pattern: KEPT_ABOUT.source,
            description:
              "The rule in smithable.yml it is about: a model's deadline for cancelling, like Booking.capacity.cancelUntil.",
          },
          as: { type: "string", description: "The role of the person it is about." },
          examples: {
            type: "array",
            minItems: 1,
            description: "Moments, each with the owner's answer.",
            items: {
              type: "object",
              required: ["at", "then"],
              additionalProperties: false,
              properties: {
                at: {
                  type: "string",
                  description:
                    "The moment, from the record's own date: session.startsAt, or 10 minutes before (or after) it.",
                },
                // biome-ignore lint/suspicious/noThenProperty: the file's own word, a schema and never called.
                then: {
                  enum: [...KEPT_ANSWERS],
                  description: "What the owner said: allowed or refused.",
                },
              },
            },
          },
          confirmed: {
            type: "object",
            required: ["of", "on"],
            additionalProperties: false,
            description:
              "The owner's yes, written by confirmRule. Any other edit of the rule asks them again.",
            properties: {
              of: {
                type: "string",
                pattern: FINGERPRINT.source,
                description: "The fingerprint of the rule they confirmed.",
              },
              on: { type: "string", pattern: DAY.source, description: "The day, UTC." },
            },
          },
        },
      },
    },
  },
};
