import { type Operation, OperationError, refTo } from "../operation.js";
import { called, noSuch } from "../plain.js";
import { put } from "./content-edit.js";

/**
 * The owner's review of a privacy page (legal-page.md §6.4): records that they read its
 * description of the app as it is now. The host computes the facts' fingerprint and the day; the
 * record names nobody, and undo takes it back like any change.
 */
export const reviewPrivacyPage: Operation<{ page: string; facts: string; on: string }> = {
  name: "reviewPrivacyPage",
  sets: ["smithable.content.yml:pages.*.reviewed", "smithable.content.yml:pages.*.reviewed.*"],
  summary:
    "Record that the owner reviewed the privacy page's description of the app as it is now: the fingerprint of its facts and the day (UTC). It asks again when the facts change.",
  schema: {
    type: "object",
    required: ["page", "facts", "on"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Privacy page" }),
      facts: {
        type: "string",
        pattern: "^[0-9a-f]{16}$",
        description: "The fingerprint of the page's facts, as the host computes it.",
      },
      on: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "The day, UTC." },
    },
  },
  positional: ["page", "facts", "on"],
  describe: ({ page }) => `Reviewed the ${page} page's description of the app`,
  destructive: () => false,
  apply(editors, { page, facts, on }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    const message = `"${page}" is not a privacy page.`;
    if (!found) throw noSuch("page", page, ir, message);
    if (found.pattern.kind !== "legal")
      throw new OperationError(message, {
        plain: `${called(page)} is no privacy page. Choose the app's privacy page.`,
      });
    if (!/^[0-9a-f]{16}$/.test(facts))
      throw new OperationError("The facts' fingerprint is sixteen hexadecimal digits.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new OperationError("The day is written 2026-11-13.");
    put(editors.content, ["pages", page, "reviewed", "facts"], facts);
    put(editors.content, ["pages", page, "reviewed", "on"], on);
    return [];
  },
};
