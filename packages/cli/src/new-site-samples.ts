import { replaceSitePersonalText } from "./site-personal.js";

/** A site's IR for its sample request: no `description`, and its people replaced in the rest. */
export const sampleSpec = <T>(ir: T, map: Parameters<typeof replaceSitePersonalText>[1]): T =>
  JSON.parse(
    JSON.stringify(ir, (key, value) =>
      key === "description"
        ? undefined
        : typeof value === "string"
          ? replaceSitePersonalText(value, map, { context: "value" })
          : value,
    ),
  );
