import type { AnyOperation } from "@smithable/core";
import { plainSchema } from "./propose.js";

/** How the landing page's texts are written: the source's own, or the draft's words. */
export const SOURCE_COPY =
  "use setText for source headings, labels and descriptions verbatim in their original language, including the hero and section copy; use addSection with kind features and setItems for public menus, portfolios and other lists, with each source entry, its description and its stated price as text; split longer lists into sections of at most 12 items, preserving order";
export const OWN_WORDS =
  "setItems gives a features, faq or testimonials section its items, three to six written for this app, or the page's own items when the description is a page's, each rewritten in your own words, never its sentences";

/** What a round about a valid draft's flaws for visitors asks for. */
export const REMEDY =
  "Answer with only the operations that put this right for what the description wants (usually setPublic with the whole list; removeSection for a landing section that shows what visitors may not read), or with no operations if it is as intended.";

/** What a round only about what the app promises and lacks asks for. */
export const ADD =
  "Answer with only the operations that add what is missing, or with no operations if it is there. Who may see, read or add what stays as it is: an operation that changes it is left out.";

/** The landing page's notes in the request, one of which a website draft gets. */
export const FULL_LANDING =
  "\nThe result needs a landing page with the source home page's content. Start it with addLandingPage.";
export const HERO_TARGET =
  "\nGive the home hero an explicit local target for the primary visitor action. Use setHeroButtons to point to a public page that serves that purpose.";

/**
 * The operations a draft is given with their whole arguments: those the guidance, the landing
 * notes and the remedy round name, and those it cannot do without (T2499). The others are listed by name and
 * summary only: their argument schemas were most of the ~42k tokens every draft's first call
 * wrote to the prompt cache. One the model uses and gets refused is sent again with its
 * arguments. The list is fixed for every draft, so a draft's calls share one cached prefix, and so
 * do the drafts that word the landing page's texts alike.
 */
export function detailedOperations(operations: AnyOperation[], guidance: string): Set<string> {
  const text = `${guidance}${FULL_LANDING}${HERO_TARGET}${REMEDY}`;
  return new Set(
    operations
      .map((op) => op.name)
      .filter((name) => ESSENTIAL.has(name) || new RegExp(`\\b${name}\\b`).test(text)),
  );
}

export const argumentsOf = (op: AnyOperation) => JSON.stringify(plainSchema(op.schema));

export function describeOperations(operations: AnyOperation[], detailed: Set<string>): string {
  const others = operations.filter((op) => !detailed.has(op.name));
  return [
    ...operations
      .filter((op) => detailed.has(op.name))
      .map((op) => `- ${op.name}: ${op.summary}\n  arguments: ${argumentsOf(op)}`),
    ...(others.length
      ? [
          "\nMore operations, for what the description asks that the ones above cannot do (if one is refused, its arguments are sent with the reason):",
          ...others.map((op) => `- ${op.name}: ${op.summary}`),
        ]
      : []),
  ].join("\n");
}

export function answerSchema(operations: AnyOperation[], detailed: Set<string>): object {
  const others = operations.filter((op) => !detailed.has(op.name)).map((op) => op.name);
  return {
    type: "object",
    required: ["operations"],
    additionalProperties: false,
    properties: {
      businessSubject: { type: "string" },
      operations: {
        type: "array",
        items: {
          anyOf: [
            ...operations
              .filter((op) => detailed.has(op.name))
              .map((op) => ({
                type: "object",
                required: ["op", "args"],
                additionalProperties: false,
                properties: { op: { const: op.name }, args: plainSchema(op.schema) },
              })),
            // The others by name: their arguments are checked when they are applied.
            ...(others.length
              ? [
                  {
                    type: "object",
                    required: ["op", "args"],
                    additionalProperties: false,
                    properties: { op: { enum: others }, args: { type: "object" } },
                  },
                ]
              : []),
          ],
        },
      },
      // The choices made where the description left the shape open (smith-first.md §4).
      assumptions: {
        type: "array",
        maxItems: 4,
        items: {
          type: "object",
          required: ["part", "question", "chosen", "options"],
          additionalProperties: false,
          properties: {
            part: { enum: ["app", "pages", "roles", "visitors", "signedIn"] },
            question: { type: "string" },
            chosen: { type: "string" },
            options: { type: "array", items: { type: "string" }, maxItems: 4 },
          },
        },
      },
    },
  };
}

/** Operations a draft cannot do without; the others are extras a draft may drop. */
export const ESSENTIAL = new Set([
  "setApp",
  // A starter's actions are its flow (the status page's resolve): refused, they are corrected;
  // still refused after the last round, they are dropped and named (see lastRoundDrops).
  "addAction",
  // A booking's places: refused (one that could never fill), corrected rather than lost.
  "setCapacity",
  "addModel",
  "addField",
  "addPage",
  "addLandingPage",
  // The only page customers order on, and its hours and closed days (T7364).
  "addOrderPage",
  "setOrder",
  "setRoles",
  "setPublic",
  "setSignUp",
]);
