import { LOGO_SRC } from "../content.js";
import { initialsForm } from "../initials.js";
import { type Operation, OperationError } from "../operation.js";

/**
 * The app's mark (docs/design/app-logo.md §1): a file under public/images/, shown before the
 * name in the shell and the landing header and linked as the tab icon. An empty src removes it.
 */
export const setLogo: Operation<{ src?: string; alt?: string }> = {
  name: "setLogo",
  summary:
    'The app\'s mark, a file under public/images/ shown before its name and as its tab icon ("" removes it).',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      src: {
        type: "string",
        description:
          "The file, e.g. images/logo.webp (webp, avif, jpg, png or svg); none removes it.",
      },
      alt: {
        type: "string",
        description: "What the mark shows; without it, the one it has, else the app's name.",
      },
    },
  },
  positional: ["src"],
  describe: ({ src }) => (src ? `Use ${src} as the app's logo` : "Remove the app's logo"),
  destructive: () => false,
  apply({ content }, { src, alt }, ir) {
    if (!src) {
      if (!content.has(["logo"])) throw new OperationError("The app has no logo.");
      content.remove(["logo"]);
      return [];
    }
    if (!LOGO_SRC.test(src))
      throw new OperationError(
        `"${src}" is not a file under public/images/: give it as images/<file> (webp, avif, jpg, png or svg).`,
      );
    const had = content.get(["logo", "alt"]);
    const text = alt?.trim() || (typeof had === "string" ? had : `The ${ir.app.name} logo`);
    content.put(["logo"], { src, alt: text });
    return [];
  },
};

/**
 * The one or two letters on the app's tile, its favicon (docs/design/app-logo.md §0), when not the
 * ones by rule. None goes back to the rule.
 */
export const setInitials: Operation<{ initials?: string }> = {
  name: "setInitials",
  summary:
    'The one or two letters on the app\'s tile, its tab icon ("" goes back to the first letters of its first two words).',
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      initials: {
        type: "string",
        description: "One or two letters or digits, e.g. SY; none goes back to the rule.",
      },
    },
  },
  positional: ["initials"],
  describe: ({ initials }) =>
    initials ? `Put ${initials} on the app's tile` : "Put the app's initials by rule on its tile",
  destructive: () => false,
  apply({ content }, { initials }) {
    const given = initials?.trim();
    if (!given) {
      if (!content.has(["initials"]))
        throw new OperationError("The app's initials are by rule already.");
      content.remove(["initials"]);
      return [];
    }
    if (!initialsForm(given))
      throw new OperationError(
        `"${given}" is not one or two letters or digits: give the initials, e.g. SY.`,
      );
    content.put(["initials"], given);
    return [];
  },
};
