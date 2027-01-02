// A drawing of the project's own (drawings/<name>.yml, ../../drawing.ts), added as a theme is.
import { formatDiagnostic } from "../../diagnostics.js";
import { DRAWING_NAME, drawingPath, parseDrawing } from "../../drawing.js";
import { type Operation, OperationError } from "../../operation.js";
import { called } from "../../plain.js";

export const addDrawing: Operation<{ name: string; text: string }> = {
  name: "addDrawing",
  summary:
    "Add a drawing to the project (drawings/<name>.yml): how a section's records are laid out and what is drawn around them. setSectionLook PAGE SECTION drawing NAME then draws a section with it.",
  schema: {
    type: "object",
    required: ["name", "text"],
    additionalProperties: false,
    properties: {
      name: {
        type: "string",
        description: 'The drawing\'s name, kebab-case, like "pinned-cards-v1".',
      },
      text: {
        type: "string",
        description:
          "The drawing file's text: smithableDrawing: 0.1 (see the spec, Drawings). On the command line, --text @path reads a file.",
      },
    },
  },
  positional: ["name"],
  describe: ({ name }) => `Add drawing ${name}`,
  destructive: () => false,
  apply(editors, { name, text }) {
    // The file is named by it: a folder in it would be another file than the one looked for below.
    if (!DRAWING_NAME.test(name))
      throw new OperationError(
        `"${name}" is no drawing's name: small letters, digits and single hyphens, like "pinned-cards-v1".`,
      );
    const path = drawingPath(name);
    const { drawing, diagnostics } = parseDrawing({ path, text });
    if (!drawing)
      throw new OperationError(
        `The drawing is refused:\n${diagnostics.map((d) => `  ${formatDiagnostic(d)}`).join("\n")}`,
      );
    // A drawing in use is never changed under its sections: a new one has a new name.
    if (editors.drawings.get(name))
      throw new OperationError(
        `There is already a drawing "${name}" (${path}): give a changed one a name of its own, like ${next(name)}.`,
        { plain: `There is already a drawing called ${called(name)}.` },
      );
    editors.drawings.add(drawing, text.endsWith("\n") ? text : `${text}\n`);
    return [];
  },
};

/** pinned-cards-v1, then pinned-cards-v2. */
const next = (name: string) => {
  const last = /^(.*-v)(\d+)$/.exec(name);
  return last ? `${last[1]}${Number(last[2]) + 1}` : `${name}-v2`;
};
