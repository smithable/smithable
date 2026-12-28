import { kebab } from "@smithable/core";
import { incomingRoute, incomingStub } from "../../incoming.js";
import type { SectionGenerator } from "../../shared.js";
import { custom, generated } from "../file.js";

export const incoming: SectionGenerator = {
  // An address other services call; a custom one gets a stub to implement, once.
  files: ({ ir, t }) =>
    ir.incoming.flatMap((incoming) => [
      generated(`src/routes/incoming/${incoming.name}.ts`, incomingRoute(incoming, ir, t)),
      ...(incoming.custom
        ? [custom(`src/custom/incoming/${kebab(incoming.name)}.ts`, incomingStub(incoming))]
        : []),
    ]),
};
