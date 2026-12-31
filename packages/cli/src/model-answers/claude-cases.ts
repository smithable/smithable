import { claudeCode } from "../claude-code.js";
import { coderFromEnv } from "../code.js";
import { model } from "./cases.js";

export type ProcessAnswer = {
  request: string;
  code: number;
  // The result fields Smithable reads, with no machine paths or session metadata.
  result: Record<string, unknown>;
};

export const claudeCases = {
  assistant: () => {
    return claudeCode(model).complete({
      system: "Respond with the requested JSON. Take no actions.",
      user: 'Return {"status":"ready"}.',
      schema: {
        type: "object",
        properties: { status: { type: "string", enum: ["ready"] } },
        required: ["status"],
        additionalProperties: false,
      },
    });
  },
  coder: (dir: string) => {
    const coder = coderFromEnv({ SMITHABLE_CODER: "claude-code", SMITHABLE_CODER_MODEL: model });
    if (!coder) throw new Error("Claude Code coder was not configured.");
    return coder.run(
      dir,
      "Reply Ready after reading src/custom/example.txt. Do not edit any files.",
      "src/custom",
    );
  },
};
